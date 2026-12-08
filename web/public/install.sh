#!/usr/bin/env bash
# ACAgent installer. Served by acserver at /install.sh.
# Usage: install.sh --endpoint wss://host/agent/ws --token TOKEN [--download URL]
#          [--deep-files /var/log,/var/cache] [--deep-processes] [--deep-cmdline]
#        install.sh --uninstall
#
# Deep monitoring is off unless enabled here or in /etc/acagent/config.yaml.
# Re-running the installer without --deep-* flags keeps an existing deep:
# section.
set -euo pipefail

ENDPOINT=""
TOKEN=""
DOWNLOAD="https://github.com/AxT-Team/ACAgent/releases/latest/download"
UNINSTALL=0
DEEP_FILES=""
DEEP_PROCESSES=0
DEEP_CMDLINE=0

while [ $# -gt 0 ]; do
	case "$1" in
		--endpoint)
			ENDPOINT="$2"
			shift 2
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

if [ -z "$ENDPOINT" ] || [ -z "$TOKEN" ]; then
	echo "--endpoint and --token are required" >&2
	exit 1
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
elif [ -f /etc/acagent/config.yaml ]; then
	# keep a locally edited deep: section when upgrading
	deep=$(awk '/^deep:/ { f = 1; print; next } f && /^[^[:space:]#]/ { f = 0 } f' /etc/acagent/config.yaml)
fi

install -d -m 0755 /etc/acagent
cat >/etc/acagent/config.yaml <<CFG
server:
  endpoints:
    - $ENDPOINT
  token: $TOKEN
$deep
CFG
chmod 0644 /etc/acagent/config.yaml

cat >/etc/systemd/system/acagent.service <<'UNIT'
[Unit]
Description=ACAgent probe
After=network-online.target
Wants=network-online.target

[Service]
ExecStart=/usr/local/bin/acagent -config /etc/acagent/config.yaml
Restart=always
RestartSec=5
DynamicUser=yes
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
