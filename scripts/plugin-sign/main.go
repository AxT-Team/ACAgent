// Command plugin-sign makes and checks official plugin signatures.
//
//	go run ./scripts/plugin-sign keygen KEYFILE     write a new private key, print the public key
//	go run ./scripts/plugin-sign sign KEYFILE PKG.zip...   print "sha256 signature" per package
//	go run ./scripts/plugin-sign verify PKG.zip SIGNATURE  check against the keys built into acagent
//
// KEYFILE holds the base64 Ed25519 seed (32 bytes). "-" reads it from the
// ACAGENT_SIGNING_KEY environment variable instead, for CI.
package main

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
	"os"
	"strings"

	"github.com/AxT-Team/ACAgent/internal/plugin"
)

func main() {
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, "plugin-sign:", err)
		os.Exit(1)
	}
}

func run(args []string) error {
	if len(args) < 2 {
		return errors.New("usage: plugin-sign keygen KEYFILE | sign KEYFILE PKG.zip... | verify PKG.zip SIGNATURE")
	}
	switch args[0] {
	case "keygen":
		pub, priv, err := ed25519.GenerateKey(rand.Reader)
		if err != nil {
			return err
		}
		if err := os.WriteFile(args[1], []byte(base64.StdEncoding.EncodeToString(priv.Seed())+"\n"), 0o600); err != nil {
			return err
		}
		fmt.Println(base64.StdEncoding.EncodeToString(pub))
	case "sign":
		key, err := loadKey(args[1])
		if err != nil {
			return err
		}
		for _, path := range args[2:] {
			id, err := plugin.FileID(path)
			if err != nil {
				return err
			}
			fmt.Println(id, plugin.Sign(key, id))
		}
	case "verify":
		if len(args) != 3 {
			return errors.New("usage: plugin-sign verify PKG.zip SIGNATURE")
		}
		id, err := plugin.FileID(args[1])
		if err != nil {
			return err
		}
		if !plugin.VerifyOfficial(id, args[2]) {
			return fmt.Errorf("%s: not a valid official signature", id)
		}
		fmt.Println(id, "ok")
	default:
		return fmt.Errorf("unknown command %q", args[0])
	}
	return nil
}

func loadKey(path string) (ed25519.PrivateKey, error) {
	var text string
	if path == "-" {
		text = os.Getenv("ACAGENT_SIGNING_KEY")
	} else {
		b, err := os.ReadFile(path)
		if err != nil {
			return nil, err
		}
		text = string(b)
	}
	seed, err := base64.StdEncoding.DecodeString(strings.TrimSpace(text))
	if err != nil || len(seed) != ed25519.SeedSize {
		return nil, errors.New("the key must be a base64 Ed25519 seed of 32 bytes")
	}
	return ed25519.NewKeyFromSeed(seed), nil
}
