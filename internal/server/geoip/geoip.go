// Package geoip maps public IP addresses to ISO 3166-1 country codes using
// the embedded DB-IP IP to Country Lite database (CC BY 4.0,
// https://db-ip.com). Lookups are local: no address leaves the server.
//
// Refresh the database with scripts/update-geoip.sh.
package geoip

import (
	"bytes"
	"compress/gzip"
	_ "embed"
	"io"
	"net/netip"
	"sync"

	"github.com/oschwald/maxminddb-golang/v2"
)

//go:embed dbip-country-lite.mmdb.gz
var packed []byte

var (
	once   sync.Once
	reader *maxminddb.Reader
)

// open decompresses the database on first use, so a server that never
// looks up an address does not pay for it.
func open() *maxminddb.Reader {
	once.Do(func() {
		zr, err := gzip.NewReader(bytes.NewReader(packed))
		if err != nil {
			return
		}
		data, err := io.ReadAll(zr)
		if err != nil {
			return
		}
		reader, _ = maxminddb.OpenBytes(data)
	})
	return reader
}

type record struct {
	Country struct {
		ISOCode string `maxminddb:"iso_code"`
	} `maxminddb:"country"`
}

// Country returns the upper-case country code of ip, or "" when ip is not a
// public address or is not in the database.
func Country(ip string) string {
	addr, err := netip.ParseAddr(ip)
	if err != nil {
		return ""
	}
	addr = addr.Unmap()
	if !addr.IsGlobalUnicast() || addr.IsPrivate() {
		return ""
	}
	db := open()
	if db == nil {
		return ""
	}
	var rec record
	if err := db.Lookup(addr).Decode(&rec); err != nil {
		return ""
	}
	return rec.Country.ISOCode
}
