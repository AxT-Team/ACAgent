package plugin

import (
	"crypto/ed25519"
	"encoding/base64"
)

// SignaturePrefix is prepended to a package ID to form the message an
// official signature signs: "acagent-plugin-v1:" + the lowercase hex
// SHA-256 of the zip. The ID covers every byte of the package.
const SignaturePrefix = "acagent-plugin-v1:"

// officialKeys are the Ed25519 public keys AxT-Team signs official plugins
// with. Only the plugin store's CI holds the private keys; acserver never
// does, so the panel cannot make a package official.
var officialKeys = mustKeys(
	"Yl4biMx5zy41JBH5RyBagFhHD6Fie1AOGufp1ybKGFg=",
)

func mustKeys(list ...string) []ed25519.PublicKey {
	out := make([]ed25519.PublicKey, 0, len(list))
	for _, s := range list {
		b, err := base64.StdEncoding.DecodeString(s)
		if err != nil || len(b) != ed25519.PublicKeySize {
			panic("plugin: bad official key " + s)
		}
		out = append(out, ed25519.PublicKey(b))
	}
	return out
}

// VerifyOfficial reports whether sig (standard base64) is an official
// signature of the package with this ID.
func VerifyOfficial(id, sig string) bool {
	if !ValidID(id) || sig == "" {
		return false
	}
	raw, err := base64.StdEncoding.DecodeString(sig)
	if err != nil || len(raw) != ed25519.SignatureSize {
		return false
	}
	msg := []byte(SignaturePrefix + id)
	for _, k := range officialKeys {
		if ed25519.Verify(k, msg, raw) {
			return true
		}
	}
	return false
}

// Sign returns the official-format signature of a package ID.
func Sign(key ed25519.PrivateKey, id string) string {
	return base64.StdEncoding.EncodeToString(ed25519.Sign(key, []byte(SignaturePrefix+id)))
}

// UseOfficialKeysForTest replaces the official keys until the returned
// function is called. Tests only.
func UseOfficialKeysForTest(keys ...ed25519.PublicKey) (restore func()) {
	old := officialKeys
	officialKeys = keys
	return func() { officialKeys = old }
}
