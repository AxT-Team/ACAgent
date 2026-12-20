#!/usr/bin/env bash
# Builds acserver and acagent for TARGETS (space separated os/arch, armv7
# for 32-bit ARM) into dist/: one archive per program and platform, plus
# the bare Linux agent binaries install.sh downloads. web/dist must be
# built first, it is embedded into acserver.
set -euo pipefail

cd "$(dirname "$0")/.."
VERSION=${VERSION:-$(git describe --tags --always --dirty 2>/dev/null || echo dev)}
TARGETS=${TARGETS:-linux/amd64}
OUT=dist
mkdir -p "$OUT"

if [ ! -f web/dist/index.html ]; then
	echo "web/dist/index.html is missing, run make web first" >&2
	exit 1
fi

cp web/public/install.sh web/public/install.ps1 "$OUT/"

sum() { (cd "$(dirname "$1")" && sha256sum "$(basename "$1")" >"$(basename "$1").sha256"); }

for target in $TARGETS; do
	os=${target%/*}
	arch=${target#*/}
	goarch=$arch
	goarm=
	if [ "$arch" = armv7 ]; then
		goarch=arm
		goarm=7
	fi
	ext=
	[ "$os" = windows ] && ext=.exe

	for prog in acserver acagent; do
		name="${prog}_${VERSION}_${os}_${arch}"
		stage=$(mktemp -d)
		mkdir -p "$stage/$name"
		CGO_ENABLED=0 GOOS=$os GOARCH=$goarch GOARM=$goarm \
			go build -trimpath -ldflags "-s -w -X main.version=${VERSION}" \
			-o "$stage/$name/$prog$ext" "./cmd/$prog"

		if [ "$prog" = acserver ]; then
			cp deploy/server.example.yaml "$stage/$name/config.example.yaml"
		else
			cp deploy/agent.example.yaml "$stage/$name/config.example.yaml"
		fi
		[ "$os" = linux ] && cp "deploy/$prog.service" "$stage/$name/"
		cp README.md LICENSE "$stage/$name/"

		# install.sh fetches these bare binaries
		if [ "$os" = linux ] || [ "$os" = darwin ]; then
			cp "$stage/$name/$prog" "$OUT/$prog-$os-$arch"
			sum "$OUT/$prog-$os-$arch"
		fi

		if [ "$os" = windows ] && [ "$prog" = acagent ]; then
			cp "$stage/$name/acagent.exe" "$OUT/acagent-windows-$arch.exe"
			sum "$OUT/acagent-windows-$arch.exe"
		fi

		if [ "$os" = windows ]; then
			(cd "$stage" && zip -qr - "$name") >"$OUT/$name.zip"
		else
			tar -C "$stage" -czf "$OUT/$name.tar.gz" "$name"
		fi
		rm -rf "$stage"
		echo "built $name"
	done
done
