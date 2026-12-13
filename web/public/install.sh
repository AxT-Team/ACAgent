#!/usr/bin/env bash
# ACAgent installer. Served by acserver at /install.sh.
# Usage: install.sh --endpoint wss://host/agent/ws [--endpoint URL...] --token TOKEN
#          [--selection auto|ordered] [--interval SECONDS] [--no-probes] [--download URL]
#          [--deep-files /var/log,/var/cache] [--deep-processes] [--deep-cmdline]
#          [--plugins] [--trust-official] [--docker]
#        install.sh --uninstall
#
# Deep monitoring and plugins are off unless enabled here or in
# /etc/acagent/config.yaml. Re-running the installer keeps the report:,
# probes:, deep: and plugins: sections of an existing config unless the
# matching flags are given, and always keeps collect: and buffer:.
#
#   --endpoint        repeat for backup addresses, e.g. one through a CDN
#   --selection       auto picks the fastest endpoint, ordered the first that works
#   --interval        report interval in seconds, 1-60 (default 5)
#   --no-probes       refuse ping / TCP / HTTP probes sent by the panel
#   --plugins         accept plugins sent by the panel (each still has to be
#                     trusted on this host)
#   --trust-official  also run plugins signed by AxT-Team without trusting
#                     each one (acagent plugin trust --official)
#   --docker          let the agent and its plugins use docker.sock
set -euo pipefail

ENDPOINTS=()
TOKEN=""
SELECTION=""
INTERVAL=""
NO_PROBES=0
DOWNLOAD="https://github.com/AxT-Team/ACAgent/releases/latest/download"
UNINSTALL=0
DEEP_FILES=""
DEEP_PROCESSES=0
DEEP_CMDLINE=0
PLUGINS=0
TRUST_OFFICIAL=0
DOCKER=0

while [ $# -gt 0 ]; do
	case "$1" in
		--endpoint)
			ENDPOINTS+=("$2")
			shift 2
			;;
		--selection)
			SELECTION="$2"
			shift 2
			;;
		--interval)
			INTERVAL="$2"
			shift 2
			;;
		--no-probes)
			NO_PROBES=1
			shift
			;;
		--token)
			TOKEN="$2"
			shift 2
			;;
		--download)
			DOWNLOAD="$2"
			shift 2
			;;
		--uninstall)
			UNINSTALL=1
			shift
			;;
		--deep-files)
			DEEP_FILES="$2"
			shift 2
			;;
		--deep-processes)
			DEEP_PROCESSES=1
			shift
			;;
		--deep-cmdline)
			DEEP_PROCESSES=1
			DEEP_CMDLINE=1
			shift
			;;
		--plugins)
			PLUGINS=1
			shift
			;;
		--trust-official)
			PLUGINS=1
			TRUST_OFFICIAL=1
			shift
			;;
		--docker)
			DOCKER=1
			shift
			;;
		*)
			echo "unknown option: $1" >&2
			exit 1
			;;
	esac
done

if [ "$UNINSTALL" = 1 ]; then
	systemctl disable --now acagent 2>/dev/null || true
	rm -f /etc/systemd/system/acagent.service /usr/local/bin/acagent
	rm -rf /etc/acagent
	systemctl daemon-reload
	echo "acagent removed"
	exit 0
fi

if [ "${#ENDPOINTS[@]}" = 0 ] || [ -z "$TOKEN" ]; then
	echo "--endpoint and --token are required" >&2
	exit 1
fi
for e in "${ENDPOINTS[@]}"; do
	if ! [[ "$e" =~ ^wss?://[^[:space:]\'\"\\]+$ ]]; then
		echo "--endpoint: $e is not a ws:// or wss:// URL" >&2
		exit 1
	fi
done
if ! [[ "$TOKEN" =~ ^[A-Za-z0-9_.-]+$ ]]; then
	echo "--token: unexpected characters" >&2
	exit 1
fi
case "$SELECTION" in
	"" | auto | ordered) ;;
	*)
		echo "--selection must be auto or ordered" >&2
		exit 1
		;;
esac
if [ -n "$INTERVAL" ] && ! { [[ "$INTERVAL" =~ ^[0-9]+$ ]] && [ "$INTERVAL" -ge 1 ] && [ "$INTERVAL" -le 60 ]; }; then
	echo "--interval must be 1 to 60 seconds" >&2
	exit 1
fi

groups=""
if [ "$DOCKER" = 1 ]; then
	if ! getent group docker >/dev/null; then
		echo "--docker: there is no docker group on this host; install Docker first" >&2
		exit 1
	fi
	groups="SupplementaryGroups=docker"
elif grep -qx 'SupplementaryGroups=docker' /etc/systemd/system/acagent.service 2>/dev/null; then
	groups="SupplementaryGroups=docker"
fi

case "$(uname -m)" in
	x86_64) ARCH=amd64 ;;
	aarch64 | arm64) ARCH=arm64 ;;
	armv7l | armv8l) ARCH=armv7 ;;
	i386 | i686) ARCH=386 ;;
	*)
		echo "unsupported arch: $(uname -m)" >&2
		exit 1
		;;
esac

tmp=$(mktemp)
curl -fsSL "$DOWNLOAD/acagent-linux-$ARCH" -o "$tmp"
if curl -fsSL "$DOWNLOAD/acagent-linux-$ARCH.sha256" -o "$tmp.sha256" 2>/dev/null; then
	echo "$(cut -d' ' -f1 "$tmp.sha256")  $tmp" | sha256sum -c - >/dev/null
fi
install -m 0755 "$tmp" /usr/local/bin/acagent
rm -f "$tmp" "$tmp.sha256"

# keep prints a top-level section of the existing config, if there is one
keep() {
	[ -f /etc/acagent/config.yaml ] || return 0
	awk -v s="$1:" '$0 ~ "^" s { f = 1; print; next } f && /^[^[:space:]#]/ { f = 0 } f' /etc/acagent/config.yaml
}

deep=""
if [ -n "$DEEP_FILES" ] || [ "$DEEP_PROCESSES" = 1 ]; then
	deep="deep:"
	if [ -n "$DEEP_FILES" ]; then
		deep="$deep
  files:
    enabled: true
    allow_paths:"
		IFS=',' read -ra paths <<<"$DEEP_FILES"
		for p in "${paths[@]}"; do
			case "$p" in
				/*) ;;
				*)
					echo "--deep-files: $p is not an absolute path" >&2
					exit 1
					;;
			esac
			case "$p" in
				*\"* | *\\*)
					echo "--deep-files: $p contains unsupported characters" >&2
					exit 1
					;;
			esac
			deep="$deep
      - \"$p\""
		done
	fi
	if [ "$DEEP_PROCESSES" = 1 ]; then
		cmdline=false
		[ "$DEEP_CMDLINE" = 1 ] && cmdline=true
		deep="$deep
  processes:
    enabled: true
    include_cmdline: $cmdline"
	fi
else
	deep=$(keep deep)
fi

plugins=""
if [ "$PLUGINS" = 1 ]; then
	plugins="plugins:
  enabled: true"
else
	plugins=$(keep plugins)
fi

report=$(keep report)
if [ -n "$INTERVAL" ]; then
	report="report:
  interval: ${INTERVAL}s"
fi
probes=$(keep probes)
if [ "$NO_PROBES" = 1 ]; then
	probes="probes:
  enabled: false"
fi
collect=$(keep collect)
buffer=$(keep buffer)
endpoints=""
for e in "${ENDPOINTS[@]}"; do
	endpoints="$endpoints
    - $e"
done

install -d -m 0755 /etc/acagent
cat >/etc/acagent/config.yaml <<CFG
server:
  endpoints:$endpoints
  selection: ${SELECTION:-auto}
  token: $TOKEN
$report
$collect
$probes
$buffer
$deep
$plugins
CFG
chmod 0644 /etc/acagent/config.yaml

if [ "$TRUST_OFFICIAL" = 1 ]; then
	/usr/local/bin/acagent plugin -config /etc/acagent/config.yaml trust -y --official
fi

cat >/etc/systemd/system/acagent.service <<UNIT
[Unit]
Description=ACAgent probe
After=network-online.target
Wants=network-online.target

[Service]
ExecStart=/usr/local/bin/acagent -config /etc/acagent/config.yaml
Restart=always
RestartSec=5
DynamicUser=yes
# /var/lib/acagent, writable by the agent: downloaded plugin packages and
# plugin data
StateDirectory=acagent
$groups
AmbientCapabilities=CAP_NET_RAW
CapabilityBoundingSet=CAP_NET_RAW
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=read-only
PrivateTmp=yes
PrivateDevices=yes
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectControlGroups=yes
RestrictNamespaces=yes
LockPersonality=yes
MemoryDenyWriteExecute=yes
SystemCallArchitectures=native
MemoryMax=128M

[Install]
WantedBy=multi-user.target
UNIT

systemctl daemon-reload
systemctl enable --now acagent
systemctl restart acagent
echo "acagent installed and started"
