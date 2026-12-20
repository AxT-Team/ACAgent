// Package acagent holds the install scripts at the repository root so that
// acserver serves the same files people download from GitHub.
package acagent

import _ "embed"

// InstallSh installs, upgrades and uninstalls acagent and acserver on Linux and macOS.
//
//go:embed install.sh
var InstallSh []byte

// InstallPs1 installs, upgrades and uninstalls acagent on Windows.
//
//go:embed install.ps1
var InstallPs1 []byte
