#!/usr/bin/env bash
# Fails if first-party agent code imports packages that can execute code.
# The one exception is internal/agent/plugins, which runs plugins that the
# host administrator trusted locally; nothing else may start programs.
# Note: gopsutil's internal/common links os/exec for a few platform
# fallbacks; ACAgent code itself never calls it.
set -euo pipefail

forbidden='^(os/exec|plugin|syscall/js)$'
module=$(go list -m)

bad=$(go list -deps -f '{{.ImportPath}} {{join .Imports " "}}' ./cmd/acagent |
	awk -v m="$module" '$1 ~ "^"m { for (i = 2; i <= NF; i++) print $1 " -> " $i }' |
	grep -v "^$module/internal/agent/plugins -> os/exec$" |
	grep -E " -> (os/exec|plugin|syscall/js)$" || true)

if [ -n "$bad" ]; then
	echo "acagent code must not import $forbidden:" >&2
	echo "$bad" >&2
	exit 1
fi
echo "acagent import check passed"
