#!/bin/sh
# Runs install.sh through install, upgrade and uninstall of acagent and
# acserver on this host, which must use systemd or OpenRC and allow sudo.
# The binaries come from a local mirror built from this checkout; with
# RELEASE=1 the latest GitHub release is installed as well, so a change to
# install.sh that breaks published releases fails here.
set -eu

cd "$(dirname "$0")/.."
ROOT=$(pwd)
WORK=$(mktemp -d)
PORT=${PORT:-18765}
OS=$(uname -s | tr '[:upper:]' '[:lower:]')
case "$(uname -m)" in
	x86_64) ARCH=amd64 ;;
	aarch64) ARCH=arm64 ;;
	*) ARCH=$(uname -m) ;;
esac

fail() {
	echo "FAIL: $*" >&2
	exit 1
}
step() { echo "== $*"; }
run() { sudo sh "$ROOT/install.sh" "$@"; }
ver() { sudo "/usr/local/bin/$1" -version; }

# mirror DIR VERSION: bare binaries with .sha256 files and, for the archive
# fallback, a release-style tarball of acserver listed in SHA256SUMS.
mirror() {
	mkdir -p "$1"
	for prog in acagent acserver; do
		CGO_ENABLED=0 go build -trimpath -ldflags "-s -w -X main.version=$2" -o "$1/$prog-$OS-$ARCH" "./cmd/$prog"
		(cd "$1" && sha256sum "$prog-$OS-$ARCH" >"$prog-$OS-$ARCH.sha256")
	done
}

cleanup() {
	[ -n "${SERVER_PID:-}" ] && kill "$SERVER_PID" 2>/dev/null
	run uninstall --purge >/dev/null 2>&1 || true
	run server uninstall --purge >/dev/null 2>&1 || true
	rm -rf "$WORK"
}
trap cleanup EXIT

step "build mirrors"
mirror "$WORK/v1" v9.0.0
mirror "$WORK/v2" v9.0.1
mkdir -p "$WORK/bad" "$WORK/archive/acserver_v9.0.2_${OS}_${ARCH}"
cp "$WORK/v2/acagent-$OS-$ARCH" "$WORK/bad/"
echo "0000000000000000000000000000000000000000000000000000000000000000  acagent-$OS-$ARCH" >"$WORK/bad/acagent-$OS-$ARCH.sha256"
CGO_ENABLED=0 go build -trimpath -ldflags "-s -w -X main.version=v9.0.2" -o "$WORK/archive/acserver_v9.0.2_${OS}_${ARCH}/acserver" ./cmd/acserver
(cd "$WORK/archive" && tar -czf "acserver_v9.0.2_${OS}_${ARCH}.tar.gz" "acserver_v9.0.2_${OS}_${ARCH}" &&
	rm -r "acserver_v9.0.2_${OS}_${ARCH}" && sha256sum ./*.tar.gz | sed 's# \./# #' >SHA256SUMS)
python3 -m http.server "$PORT" --bind 127.0.0.1 --directory "$WORK" >/dev/null 2>&1 &
SERVER_PID=$!
sleep 1
M=http://127.0.0.1:$PORT

step "agent install"
run --download "$M/v1" --endpoint ws://127.0.0.1:1/agent/ws --token tok_test --interval 7
[ "$(ver acagent)" = v9.0.0 ] || fail "agent version after install"
sudo grep -q tok_test /etc/acagent/config.yaml || fail "token not written"
case "$(sudo stat -c %a /etc/acagent/config.yaml)" in 640 | 644) ;; *) fail "config mode" ;; esac

step "agent upgrade keeps the config"
before=$(sudo cat /etc/acagent/config.yaml)
run upgrade --download "$M/v2"
[ "$(ver acagent)" = v9.0.1 ] || fail "agent version after upgrade"
[ "$(sudo cat /etc/acagent/config.yaml)" = "$before" ] || fail "upgrade changed the config"

step "checksum mismatch leaves the binary alone"
if run upgrade --download "$M/bad" 2>/dev/null; then fail "bad checksum accepted"; fi
[ "$(ver acagent)" = v9.0.1 ] || fail "binary replaced after a bad checksum"

step "agent reinstall without options keeps the old settings"
run --download "$M/v2" --endpoint ws://127.0.0.1:2/agent/ws --token tok_two
sudo grep -q 'interval: 7' /etc/acagent/config.yaml || fail "report interval lost on reinstall"

step "agent uninstall keeps data, --purge removes it"
run uninstall
[ ! -e /usr/local/bin/acagent ] || fail "binary left after uninstall"
sudo test -f /etc/acagent/config.yaml || fail "config removed without --purge"
run uninstall --purge
sudo test ! -e /etc/acagent || fail "config left after --purge"

step "server install, upgrade, uninstall"
run server --download "$M/v1" --listen 127.0.0.1:18766
for _ in 1 2 3 4 5 6 7 8 9 10; do
	curl -fsS -o /dev/null http://127.0.0.1:18766/ && break
	sleep 1
done
curl -fsS http://127.0.0.1:18766/install.sh | grep -q 'install.sh \[agent|server\]' || fail "server does not serve install.sh"
run server upgrade --download "$M/v2"
[ "$(ver acserver)" = v9.0.1 ] || fail "server version after upgrade"
run server uninstall
sudo test -f /var/lib/acserver/acserver.db || fail "database removed without --purge"

step "server install from a release archive"
run server --download "$M/archive"
[ "$(ver acserver)" = v9.0.2 ] || fail "archive fallback"
run server uninstall --purge
sudo test ! -e /var/lib/acserver || fail "data left after --purge"

if [ "${RELEASE:-0}" = 1 ]; then
	step "latest GitHub release"
	run --endpoint ws://127.0.0.1:1/agent/ws --token tok_test
	run upgrade
	run uninstall --purge
	run server --listen 127.0.0.1:18766
	run server uninstall --purge
fi

echo "all install.sh checks passed"
