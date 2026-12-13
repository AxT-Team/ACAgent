#!/usr/bin/env bash
# Replaces the embedded GeoIP database with the latest DB-IP IP to Country
# Lite release (CC BY 4.0, https://db-ip.com). DB-IP publishes monthly.
set -euo pipefail
cd "$(dirname "$0")/.."
out=internal/server/geoip/dbip-country-lite.mmdb.gz
for month in "$(date -u +%Y-%m)" "$(date -u -d 'last month' +%Y-%m 2>/dev/null || date -u -v-1m +%Y-%m)"; do
	if curl -fsSL -o "$out.tmp" "https://download.db-ip.com/free/dbip-country-lite-$month.mmdb.gz"; then
		gzip -t "$out.tmp"
		mv "$out.tmp" "$out"
		echo "updated $out to $month"
		exit 0
	fi
done
rm -f "$out.tmp"
echo "download failed" >&2
exit 1
