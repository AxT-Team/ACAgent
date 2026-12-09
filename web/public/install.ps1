# ACAgent installer for Windows. Served by acserver at /install.ps1.
# Run in PowerShell as Administrator:
#   & ([scriptblock]::Create((irm https://probe.example.com/install.ps1))) -Endpoint wss://host/agent/ws -Token TOKEN
#     [-Download URL] [-DeepFiles 'C:\logs,D:\data'] [-DeepProcesses] [-DeepCmdline]
#     [-Plugins] [-TrustOfficial]
#   & ([scriptblock]::Create((irm https://probe.example.com/install.ps1))) -Uninstall
#
# Deep monitoring and plugins are off unless enabled here or in the config
# file. Re-running the installer without -Deep* or plugin options keeps an
# existing deep: or plugins: section.
#   -Plugins        accept plugins sent by the panel (each still has to be
#                   trusted on this host)
#   -TrustOfficial  also run plugins signed by AxT-Team without trusting each
#                   one (acagent plugin trust --official)
param(
	[string]$Endpoint = "",
	[string]$Token = "",
	[string]$Download = "https://github.com/AxT-Team/ACAgent/releases/latest/download",
	[string]$DeepFiles = "",
	[switch]$DeepProcesses,
	[switch]$DeepCmdline,
	[switch]$Plugins,
	[switch]$TrustOfficial,
	[switch]$Uninstall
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

$svc = Get-Service -Name $name -ErrorAction SilentlyContinue
if ($svc -and $svc.Status -ne "Stopped") {
	Stop-Service -Name $name -Force
}

if ($Uninstall) {
	if ($svc) { sc.exe delete $name | Out-Null }
	Set-MachinePath $false
	Remove-Item -Recurse -Force $binDir, $dataDir -ErrorAction SilentlyContinue
	Write-Host "acagent removed"
	return
}

if (-not $Endpoint -or -not $Token) {
	throw "-Endpoint and -Token are required"
}

$cpu = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
switch ($cpu) {
	"AMD64" { $arch = "amd64" }
	"ARM64" { $arch = "arm64" }
	default { throw "unsupported arch: $cpu" }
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
} elseif (Test-Path $config) {
	# keep a locally edited deep: section when upgrading
	$in = $false
	foreach ($line in Get-Content $config) {
		if ($line -match '^deep:') { $in = $true }
		elseif ($in -and $line -match '^[^\s#]') { $in = $false }
		if ($in) { $deep += $line }
	}
}

$pluginLines = @()
if ($Plugins -or $TrustOfficial) {
	$pluginLines += "plugins:", "  enabled: true"
} elseif (Test-Path $config) {
	# keep a locally edited plugins: section when upgrading
	$in = $false
	foreach ($line in Get-Content $config) {
		if ($line -match '^plugins:') { $in = $true }
		elseif ($in -and $line -match '^[^\s#]') { $in = $false }
		if ($in) { $pluginLines += $line }
	}
}

[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor 3072
$tmp = Join-Path $env:TEMP ("acagent-" + [guid]::NewGuid() + ".exe")
Invoke-WebRequest -UseBasicParsing "$Download/acagent-windows-$arch.exe" -OutFile $tmp
$want = ""
try {
	Invoke-WebRequest -UseBasicParsing "$Download/acagent-windows-$arch.exe.sha256" -OutFile "$tmp.sha256"
	$want = ((Get-Content "$tmp.sha256" -Raw) -split '\s+')[0].ToLower()
	Remove-Item -Force "$tmp.sha256"
} catch {
	# no checksum file next to the binary
}
if ($want -and (Get-FileHash -Algorithm SHA256 $tmp).Hash.ToLower() -ne $want) {
	Remove-Item -Force $tmp
	throw "checksum mismatch for acagent-windows-$arch.exe"
}

New-Item -ItemType Directory -Force $binDir, $dataDir | Out-Null
Move-Item -Force $tmp $exe

# The config holds the token and the trust file decides which plugins run:
# only Administrators and SYSTEM may read or change this directory.
icacls $dataDir /inheritance:r /grant:r "*S-1-5-32-544:(OI)(CI)F" "*S-1-5-18:(OI)(CI)F" | Out-Null

if ("$Endpoint$Token" -match "['""\s]") {
	throw "-Endpoint and -Token must not contain quotes or spaces"
}
$lines = @("server:", "  endpoints:", "    - '$Endpoint'", "  token: '$Token'") + $deep + $pluginLines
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
Write-Host "acagent installed and started"
