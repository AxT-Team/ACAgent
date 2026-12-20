# Installs, upgrades and uninstalls acagent on Windows. This file at the root
# of the repository is the only copy: acserver serves it at /install.ps1 and
# every GitHub release carries it. The Linux and macOS counterpart is
# install.sh with the same actions; both keep their options and the release
# file names they use stable, so old copies keep working with new releases.
# Run in PowerShell as Administrator:
#   & ([scriptblock]::Create((irm https://probe.example.com/install.ps1))) -Endpoint wss://host/agent/ws -Token TOKEN
#     [-Selection auto|ordered] [-Interval SECONDS] [-NoProbes] [-Download URL] [-Version vX.Y.Z]
#     [-DeepFiles 'C:\logs,D:\data'] [-DeepProcesses] [-DeepCmdline] [-Plugins] [-TrustOfficial]
#   & ([scriptblock]::Create((irm https://probe.example.com/install.ps1))) -Upgrade [-Version vX.Y.Z]
#   & ([scriptblock]::Create((irm https://probe.example.com/install.ps1))) -Uninstall [-Purge]
#
# Deep monitoring and plugins are off unless enabled here or in the config
# file. Re-running the installer keeps the report:, probes:, deep: and
# plugins: sections of an existing config unless the matching options are
# given, and always keeps collect: and buffer:. -Upgrade only replaces the
# binary; -Uninstall keeps the config and data unless -Purge is given.
#   -Endpoint       one or more addresses: -Endpoint 'wss://a/agent/ws','wss://b/agent/ws'
#   -Selection      auto picks the fastest endpoint, ordered the first that works
#   -Interval       report interval in seconds, 1-60 (default 5)
#   -NoProbes       refuse ping / TCP / HTTP probes sent by the panel
#   -Plugins        accept plugins sent by the panel (each still has to be
#                   trusted on this host)
#   -TrustOfficial  also run plugins signed by AxT-Team without trusting each
#                   one (acagent plugin trust --official)
#   -Version        install or upgrade to this release instead of the latest
#   -Download       directory holding acagent-windows-<arch>.exe, e.g. a mirror
#   -Mirror         auto (default) tries github.com first and falls back to
#                   public GitHub proxies; none disables them; or a proxy URL
param(
	[string[]]$Endpoint = @(),
	[string]$Token = "",
	[ValidateSet("", "auto", "ordered")][string]$Selection = "",
	[ValidateRange(0, 60)][int]$Interval = 0,
	[switch]$NoProbes,
	[string]$Download = "",
	[string]$Mirror = "auto",
	[ValidatePattern('^[A-Za-z0-9._+-]*$')][string]$Version = "",
	[string]$DeepFiles = "",
	[switch]$DeepProcesses,
	[switch]$DeepCmdline,
	[switch]$Plugins,
	[switch]$TrustOfficial,
	[switch]$Upgrade,
	[switch]$Uninstall,
	[switch]$Purge
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

$admin = [Security.Principal.WindowsBuiltInRole]::Administrator
if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole($admin)) {
	throw "run this in PowerShell as Administrator"
}

$name = "acagent"
$binDir = Join-Path $env:ProgramFiles "ACAgent"
$exe = Join-Path $binDir "acagent.exe"
$dataDir = Join-Path $env:ProgramData "acagent"
$config = Join-Path $dataDir "config.yaml"
$svcKey = "HKLM:\SYSTEM\CurrentControlSet\Services\$name"

function Set-MachinePath([bool]$add) {
	$parts = @([Environment]::GetEnvironmentVariable("Path", "Machine") -split ";" | Where-Object { $_ -and $_ -ne $binDir })
	if ($add) { $parts += $binDir }
	[Environment]::SetEnvironmentVariable("Path", ($parts -join ";"), "Machine")
}

$repo = "https://github.com/AxT-Team/ACAgent"
$docs = "$repo/blob/main/docs/DEPLOY.md"
$script = "& ([scriptblock]::Create((irm https://raw.githubusercontent.com/AxT-Team/ACAgent/main/install.ps1)))"
# Public GitHub proxies, tried in order when github.com is unreachable or
# slow (e.g. in mainland China); the same list as install.sh.
$mirrors = @("https://hk.gh-proxy.com", "https://edgeone.gh-proxy.com", "https://gh.catmak.name")
$Mirror = $Mirror.TrimEnd("/")
if ($Mirror -notmatch '^(auto|none|https?://\S+)$') { throw "-Mirror must be auto, none or an http(s):// URL" }
# "" is github.com (or -Download) itself, anything else a proxy prefix
$sources = if ($Download -or $Mirror -eq "none") { @("") } elseif ($Mirror -eq "auto") { @("") + $mirrors } else { @($Mirror) }
$src = $null
if (-not $Download) {
	$Download = if ($Version) { "$repo/releases/download/$Version" } else { "$repo/releases/latest/download" }
}
$Download = $Download.TrimEnd("/")
if ($Download -notmatch '^https?://\S+$') { throw "-Download must be an http:// or https:// URL" }

$svc = Get-Service -Name $name -ErrorAction SilentlyContinue

function Stop-Agent {
	if ($svc -and (Get-Service -Name $name).Status -ne "Stopped") {
		Stop-Service -Name $name -Force
	}
}

function Get-InstalledVersion {
	if (-not (Test-Path $exe)) { return "unknown" }
	$v = & $exe -version 2>$null
	if ($LASTEXITCODE -ne 0 -or -not $v) { return "unknown" }
	return "$v".Trim()
}

if ($Uninstall) {
	Stop-Agent
	if ($svc) {
		sc.exe delete $name | Out-Null
		# the service entry is only removed once nothing holds it open
		for ($i = 0; $i -lt 20 -and (Get-Service -Name $name -ErrorAction SilentlyContinue); $i++) { Start-Sleep -Milliseconds 500 }
	}
	Set-MachinePath $false
	Remove-Item -Recurse -Force $binDir -ErrorAction SilentlyContinue
	if (Test-Path $exe) { throw "could not delete $exe, stop the acagent process and run -Uninstall again" }
	if ($Purge) {
		Remove-Item -Recurse -Force $dataDir -ErrorAction SilentlyContinue
		Write-Host "acagent removed, including $dataDir"
	} else {
		Write-Host "acagent removed; kept $dataDir, add -Purge to delete it too"
	}
	return
}

$cpu = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
switch ($cpu) {
	"AMD64" { $arch = "amd64" }
	"ARM64" { $arch = "arm64" }
	default { throw "unsupported arch: $cpu" }
}

# Get-File downloads url from the first of the sources that works and returns
# that source, or $null.
function Get-File([string]$url, [string]$out, [string[]]$from) {
	foreach ($s in $from) {
		$u = if ($s) { "$s/$url" } else { $url }
		if ($s) { Write-Host "  trying $u" }
		try {
			Invoke-WebRequest -UseBasicParsing $u -OutFile $out -TimeoutSec 120
			return $s
		} catch {
			Remove-Item -Force $out -ErrorAction SilentlyContinue
		}
	}
	return $null
}

# Get-Binary downloads and checks acagent for this machine and returns the
# path of the temporary file.
function Get-Binary {
	[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor 3072
	$file = "acagent-windows-$arch.exe"
	$tmp = Join-Path $env:TEMP ("acagent-" + [guid]::NewGuid() + ".exe")
	Write-Host "downloading $Download/$file"
	$script:src = Get-File "$Download/$file" $tmp $sources
	if ($null -eq $script:src) { throw "download failed: $Download/$file (try -Mirror URL or -Download URL)" }
	if ($script:src) { $script:script = $script.Replace("irm https://", "irm $($script:src)/https://") }
	# the checksum comes from github.com or another proxy than the file when possible
	$order = @($sources | Where-Object { -not $_ -or $_ -ne $script:src })
	if ($order -notcontains "") { $order = @("") + $order }
	if ($script:src) { $order += $script:src }
	$want = ""
	if ($null -ne (Get-File "$Download/$file.sha256" "$tmp.sha256" $order)) {
		$want = ((Get-Content "$tmp.sha256" -Raw) -split '\s+')[0].ToLower()
		Remove-Item -Force "$tmp.sha256"
	} elseif ($script:src) {
		Remove-Item -Force $tmp
		throw "no checksum for $file, refusing a file from $($script:src)"
	}
	if ($want -and (Get-FileHash -Algorithm SHA256 $tmp).Hash.ToLower() -ne $want) {
		Remove-Item -Force $tmp
		throw "checksum mismatch for $file"
	}
	return $tmp
}

function Write-Notes {
	Write-Host ""
	Write-Host "  upgrade:   $script -Upgrade"
	Write-Host "  uninstall: $script -Uninstall -Purge"
	Write-Host "  logs:      $(Join-Path $dataDir 'acagent.log')"
	Write-Host "  docs:      $docs"
}

if ($Upgrade) {
	if (-not $svc -or -not (Test-Path $config)) { throw "acagent is not installed here; install it first, see $docs" }
	$old = Get-InstalledVersion
	$tmp = Get-Binary
	Stop-Agent
	New-Item -ItemType Directory -Force $binDir | Out-Null
	Move-Item -Force $tmp $exe
	Start-Service -Name $name
	Write-Host "acagent upgraded: $old -> $(Get-InstalledVersion)"
	return
}

if (-not $Endpoint -or -not $Token) {
	if ($svc) { throw "-Endpoint and -Token are required; to upgrade the installed agent run: $script -Upgrade" }
	throw "-Endpoint and -Token are required"
}
foreach ($e in $Endpoint) {
	if ($e -notmatch '^wss?://[^\s''"\\]+$') { throw "-Endpoint: $e is not a ws:// or wss:// URL" }
}
if ($Token -notmatch '^[A-Za-z0-9_.-]+$') {
	throw "-Token: unexpected characters"
}

# Get-Section returns a top-level section of the existing config.
function Get-Section([string]$section) {
	$out = @()
	if (-not (Test-Path $config)) { return $out }
	$in = $false
	foreach ($line in Get-Content $config) {
		if ($line -match "^${section}:") { $in = $true }
		elseif ($in -and $line -match '^[^\s#]') { $in = $false }
		if ($in) { $out += $line }
	}
	return $out
}

$deep = @()
if ($DeepFiles -or $DeepProcesses -or $DeepCmdline) {
	$deep += "deep:"
	if ($DeepFiles) {
		$deep += "  files:", "    enabled: true", "    allow_paths:"
		foreach ($p in $DeepFiles.Split(",")) {
			$p = $p.Trim()
			if ($p -notmatch '^[A-Za-z]:\\' -or $p -match "['""]") {
				throw "-DeepFiles: $p is not an absolute path like C:\logs"
			}
			$deep += "      - '$p'"
		}
	}
	if ($DeepProcesses -or $DeepCmdline) {
		$cmdline = if ($DeepCmdline) { "true" } else { "false" }
		$deep += "  processes:", "    enabled: true", "    include_cmdline: $cmdline"
	}
} else {
	$deep = @(Get-Section "deep")
}

$pluginLines = @()
if ($Plugins -or $TrustOfficial) {
	$pluginLines += "plugins:", "  enabled: true"
} else {
	$pluginLines = @(Get-Section "plugins")
}
$report = if ($Interval -gt 0) { @("report:", "  interval: ${Interval}s") } else { @(Get-Section "report") }
$probes = if ($NoProbes) { @("probes:", "  enabled: false") } else { @(Get-Section "probes") }
$kept = @(Get-Section "collect") + @(Get-Section "buffer")

$tmp = Get-Binary
Stop-Agent
New-Item -ItemType Directory -Force $binDir, $dataDir | Out-Null
Move-Item -Force $tmp $exe

# The config holds the token and the trust file decides which plugins run:
# only Administrators and SYSTEM may read or change this directory.
icacls $dataDir /inheritance:r /grant:r "*S-1-5-32-544:(OI)(CI)F" "*S-1-5-18:(OI)(CI)F" | Out-Null

$lines = @("server:", "  endpoints:")
foreach ($e in $Endpoint) {
	$lines += "    - '$e'"
}
$sel = if ($Selection) { $Selection } else { "auto" }
$lines += @("  selection: $sel", "  token: '$Token'") + $report + $kept + $probes + $deep + $pluginLines
[IO.File]::WriteAllText($config, (($lines -join "`n") + "`n"), (New-Object Text.UTF8Encoding $false))
if ($TrustOfficial) {
	& $exe plugin -config $config trust -y --official
	if ($LASTEXITCODE -ne 0) { throw "acagent plugin trust --official failed" }
}

$bin = "`"$exe`" -config `"$config`""
if ($svc) {
	Set-ItemProperty -Path $svcKey -Name ImagePath -Value $bin
} else {
	New-Service -Name $name -BinaryPathName $bin -DisplayName "ACAgent" -Description "ACAgent monitoring agent" -StartupType Automatic | Out-Null
}
sc.exe failure $name reset= 86400 actions= restart/5000/restart/5000/restart/60000 | Out-Null
# also restart when the agent exits with an error, not only on a crash
sc.exe failureflag $name 1 | Out-Null
Set-MachinePath $true
Start-Service -Name $name
Write-Host "acagent $(Get-InstalledVersion) installed and started"
Write-Notes
