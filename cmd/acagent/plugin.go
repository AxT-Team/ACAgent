package main

import (
	"bufio"
	"flag"
	"fmt"
	"os"
	"runtime"
	"strings"

	"github.com/AxT-Team/ACAgent/internal/agent/config"
	"github.com/AxT-Team/ACAgent/internal/agent/plugins"
	"github.com/AxT-Team/ACAgent/internal/plugin"
)

const pluginUsage = `Usage: acagent plugin [-config FILE] COMMAND

Commands:
  list                 show downloaded and trusted plugins
  info ID              show what a downloaded plugin contains and runs
  trust [-y] ID        allow this host to run the plugin with this ID
  trust [-y] FILE.zip  the same for a package file, before the server sends it
  trust [-y] --official
                       run every package signed by AxT-Team, including updates
  untrust ID           stop running the plugin
  untrust --official   stop trusting packages for their official signature

ID is the SHA-256 of the plugin package. A unique prefix of at least 12
characters is accepted for plugins that have been downloaded.

Trusting a plugin lets it run programs on this host with the privileges of
the agent service. Only trust plugins whose source you have checked.
`

// pluginCommand implements "acagent plugin ...". These commands are the
// only way a plugin becomes trusted; they are meant to be run by an
// administrator on the host.
func pluginCommand(args []string) int {
	fs := flag.NewFlagSet("plugin", flag.ContinueOnError)
	configPath := fs.String("config", config.DefaultPath(), "config file path")
	fs.Usage = func() { fmt.Fprint(os.Stderr, pluginUsage) }
	if err := fs.Parse(args); err != nil {
		return 2
	}
	if fs.NArg() == 0 {
		fs.Usage()
		return 2
	}
	cfg, err := config.Load(*configPath)
	if err != nil {
		fmt.Fprintln(os.Stderr, "load config:", err)
		return 1
	}
	pc := cfg.Plugins
	rest := fs.Args()[1:]
	switch fs.Arg(0) {
	case "list":
		err = pluginList(pc)
	case "info":
		if len(rest) != 1 {
			fs.Usage()
			return 2
		}
		var pkg *plugin.Package
		if pkg, err = findPackage(pc, rest[0]); err == nil {
			describe(pkg)
		}
	case "trust":
		tf := flag.NewFlagSet("trust", flag.ContinueOnError)
		yes := tf.Bool("y", false, "do not ask for confirmation")
		official := tf.Bool("official", false, "run every package signed by AxT-Team")
		if tf.Parse(rest) != nil || tf.NArg() != btoi(!*official) {
			fs.Usage()
			return 2
		}
		if *official {
			err = pluginTrustOfficial(pc, *yes)
		} else {
			err = pluginTrust(pc, tf.Arg(0), *yes)
		}
	case "untrust":
		uf := flag.NewFlagSet("untrust", flag.ContinueOnError)
		official := uf.Bool("official", false, "stop trusting packages for their official signature")
		if uf.Parse(rest) != nil || uf.NArg() != btoi(!*official) {
			fs.Usage()
			return 2
		}
		if *official {
			err = pluginUntrustOfficial(pc)
		} else {
			err = pluginUntrust(pc, uf.Arg(0))
		}
	default:
		fs.Usage()
		return 2
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "error:", err)
		return 1
	}
	return 0
}

func pluginList(pc config.Plugins) error {
	trusted, err := plugins.LoadTrust(pc.TrustFile)
	if err != nil {
		return err
	}
	if !pc.Enabled {
		fmt.Println("plugins.enabled is false: this agent does not run plugins.")
	}
	isTrusted := map[string]bool{}
	for _, t := range trusted {
		isTrusted[t.ID] = true
	}
	if isTrusted[plugins.OfficialTrust] {
		fmt.Println("Official plugins are trusted: packages signed by AxT-Team run without trusting each one.")
	}
	downloaded := map[string]bool{}
	for _, id := range plugins.Downloaded(pc.Dir) {
		downloaded[id] = true
		name := "(unreadable package)"
		if pkg, err := openVerified(pc, id); err == nil {
			name = pkg.Manifest.Name + " " + pkg.Manifest.Version
		}
		signed := plugins.SignedOfficial(pc.Dir, id)
		state := "NOT TRUSTED"
		switch {
		case isTrusted[id]:
			state = "trusted"
		case signed && isTrusted[plugins.OfficialTrust]:
			state = "official"
		}
		if signed {
			name += " (signed by AxT-Team)"
		}
		fmt.Printf("%s  %-12s %s\n", id, state, name)
	}
	for _, t := range trusted {
		if !downloaded[t.ID] && t.ID != plugins.OfficialTrust {
			fmt.Printf("%s  %-12s %s %s (not downloaded)\n", t.ID, "trusted", t.Name, t.Version)
		}
	}
	if len(downloaded) == 0 && len(trusted) == btoi(isTrusted[plugins.OfficialTrust]) {
		fmt.Println("no plugins")
	}
	return nil
}

// openVerified opens a downloaded archive and checks that it still hashes
// to the ID in its file name.
func openVerified(pc config.Plugins, id string) (*plugin.Package, error) {
	pkg, err := plugin.OpenFile(plugins.PackagePath(pc.Dir, id))
	if err != nil {
		return nil, err
	}
	if pkg.ID != id {
		return nil, fmt.Errorf("package on disk hashes to %s, not %s", pkg.ID, id)
	}
	return pkg, nil
}

func findPackage(pc config.Plugins, arg string) (*plugin.Package, error) {
	if strings.HasSuffix(arg, ".zip") {
		return plugin.OpenFile(arg)
	}
	id, err := resolveID(pc, arg)
	if err != nil {
		return nil, err
	}
	pkg, err := openVerified(pc, id)
	if os.IsNotExist(err) {
		return nil, fmt.Errorf("plugin %s has not been downloaded to this host yet; send it to this host from the panel first", id)
	}
	return pkg, err
}

func resolveID(pc config.Plugins, arg string) (string, error) {
	arg = strings.ToLower(strings.TrimSpace(arg))
	if plugin.ValidID(arg) {
		return arg, nil
	}
	if len(arg) < 12 {
		return "", fmt.Errorf("%q is not a plugin ID (64 hex characters, or a prefix of at least 12)", arg)
	}
	var matches []string
	for _, id := range plugins.Downloaded(pc.Dir) {
		if strings.HasPrefix(id, arg) {
			matches = append(matches, id)
		}
	}
	switch len(matches) {
	case 0:
		return "", fmt.Errorf("no downloaded plugin has an ID starting with %s", arg)
	case 1:
		return matches[0], nil
	}
	return "", fmt.Errorf("%s matches more than one plugin", arg)
}

func describe(pkg *plugin.Package) {
	m := pkg.Manifest
	fmt.Printf("Plugin   %s (%s) %s\n", m.Title, m.Name, m.Version)
	fmt.Printf("ID       %s\n", pkg.ID)
	fmt.Printf("Author   %s (as written by the package; not verified)\n", orUnknown(m.Author))
	if m.Homepage != "" {
		fmt.Printf("Homepage %s\n", m.Homepage)
	}
	if m.Description != "" {
		fmt.Printf("About    %s\n", m.Description)
	}
	if argv := m.CommandFor(runtime.GOOS, runtime.GOARCH); argv != nil {
		fmt.Printf("Runs     %s\n", strings.Join(argv, " "))
	} else {
		fmt.Printf("Runs     nothing: no command for %s/%s\n", runtime.GOOS, runtime.GOARCH)
	}
	if m.Mode == plugin.ModeDaemon {
		fmt.Println("Mode     daemon (kept running)")
	} else {
		fmt.Printf("Mode     every %ds\n", m.IntervalS)
	}
	files := pkg.Files()
	fmt.Printf("Files    %d, %d KB packed\n", len(files), (pkg.Size+1023)/1024)
	for i, f := range files {
		if i == 20 {
			fmt.Printf("           ... and %d more\n", len(files)-i)
			break
		}
		fmt.Printf("           %s\n", f)
	}
}

func orUnknown(s string) string {
	if s == "" {
		return "unknown"
	}
	return s
}

func pluginTrust(pc config.Plugins, arg string, yes bool) error {
	pkg, err := findPackage(pc, arg)
	if err != nil {
		return err
	}
	describe(pkg)
	fmt.Print(`
WARNING: plugins are third-party programs. Once trusted, this plugin runs on
this host with the privileges of the acagent service, without a sandbox of
its own. It can read what the agent can read, use the network, and send data
to the server. ACAgent does not review plugins. The details above come from
the package on this host, not from the panel.
`)
	if !pc.Enabled {
		fmt.Println("\nNote: plugins.enabled is false in the agent config, so the plugin will not run until that is turned on and the agent restarted.")
	}
	if !yes {
		fmt.Print("\nType yes to trust this plugin: ")
		line, _ := bufio.NewReader(os.Stdin).ReadString('\n')
		if strings.TrimSpace(strings.ToLower(line)) != "yes" {
			return fmt.Errorf("not trusted")
		}
	}
	if err := plugins.AddTrust(pc.TrustFile, plugins.Trusted{ID: pkg.ID, Name: pkg.Manifest.Name, Version: pkg.Manifest.Version}); err != nil {
		return fmt.Errorf("write %s: %w (run this command as root)", pc.TrustFile, err)
	}
	fmt.Printf("Trusted %s %s. The agent starts it within 15 seconds.\n", pkg.Manifest.Name, pkg.Manifest.Version)
	return nil
}

func btoi(b bool) int {
	if b {
		return 1
	}
	return 0
}

func pluginTrustOfficial(pc config.Plugins, yes bool) error {
	fmt.Print(`Trust official plugins on this host.

Every plugin package signed with the AxT-Team release key, including later
versions, will run here once the panel sends it, without trusting each
package. The key is held by the AxT-Team plugin store, not by your panel, so
a compromised panel can still only send packages AxT-Team signed. Official
plugins run with the privileges of the acagent service, without a sandbox of
their own. Third-party plugins still need "acagent plugin trust <sha256>".
Undo with "acagent plugin untrust --official".
`)
	if !pc.Enabled {
		fmt.Println("\nNote: plugins.enabled is false in the agent config, so no plugin runs until that is turned on and the agent restarted.")
	}
	if !yes {
		fmt.Print("\nType yes to trust official plugins: ")
		line, _ := bufio.NewReader(os.Stdin).ReadString('\n')
		if strings.TrimSpace(strings.ToLower(line)) != "yes" {
			return fmt.Errorf("not trusted")
		}
	}
	if err := plugins.AddTrust(pc.TrustFile, plugins.Trusted{ID: plugins.OfficialTrust}); err != nil {
		return fmt.Errorf("write %s: %w (run this command as root)", pc.TrustFile, err)
	}
	fmt.Println("Official plugins are trusted. The agent starts them within 15 seconds.")
	return nil
}

func pluginUntrustOfficial(pc config.Plugins) error {
	removed, err := plugins.RemoveTrust(pc.TrustFile, plugins.OfficialTrust)
	if err != nil {
		return fmt.Errorf("write %s: %w (run this command as root)", pc.TrustFile, err)
	}
	if !removed {
		return fmt.Errorf("official plugins were not trusted")
	}
	fmt.Println("Removed. Official plugins that are not trusted one by one stop within 15 seconds.")
	return nil
}

func pluginUntrust(pc config.Plugins, arg string) error {
	id := strings.ToLower(strings.TrimSpace(arg))
	if !plugin.ValidID(id) {
		trusted, err := plugins.LoadTrust(pc.TrustFile)
		if err != nil {
			return err
		}
		var matches []string
		for _, t := range trusted {
			if len(id) >= 12 && strings.HasPrefix(t.ID, id) {
				matches = append(matches, t.ID)
			}
		}
		if len(matches) != 1 {
			return fmt.Errorf("%q does not name exactly one trusted plugin", arg)
		}
		id = matches[0]
	}
	removed, err := plugins.RemoveTrust(pc.TrustFile, id)
	if err != nil {
		return fmt.Errorf("write %s: %w (run this command as root)", pc.TrustFile, err)
	}
	if !removed {
		return fmt.Errorf("plugin %s was not trusted", id)
	}
	fmt.Println("Removed. The agent stops the plugin within 15 seconds.")
	return nil
}
