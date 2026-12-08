<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/acagent-white.svg">
    <img src="docs/assets/acagent-black.svg" alt="ACAgent" width="72">
  </picture>
</p>

<h1 align="center">ACAgent</h1>

<p align="center">
  <b>Self-hosted server monitoring, uptime checks and status pages.</b><br>
  One binary for the server, one for the agent, and an agent that cannot run remote commands.
</p>

<p align="center">
  <a href="https://github.com/AxT-Team/ACAgent/actions/workflows/ci.yml"><img src="https://github.com/AxT-Team/ACAgent/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/AxT-Team/ACAgent/releases"><img src="https://img.shields.io/github/v/release/AxT-Team/ACAgent?include_prereleases&label=release" alt="Release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/AxT-Team/ACAgent" alt="License"></a>
  <img src="https://img.shields.io/github/go-mod/go-version/AxT-Team/ACAgent?logo=go&logoColor=white" alt="Go">
  <img src="https://img.shields.io/badge/storage-SQLite-003B57?logo=sqlite&logoColor=white" alt="SQLite">
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="docs/DEPLOY.md">Deployment</a> ·
  <a href="docs/SECURITY.md">Security model</a> ·
  <a href="docs/PLUGINS.md">Plugins</a> ·
  <b>English</b> · <a href="README.zh-CN.md">简体中文</a>
</p>

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshots/hero-en-US-dark.webp">
  <img src="docs/assets/screenshots/hero-en-US-light.webp" alt="ACAgent dashboard on desktop and mobile">
</picture>

<br>

<table>
  <tr>
    <td width="33%" valign="top">
      <h3>Lightweight</h3>
      The agent targets under 20 MB of memory and has no CGO. The server is one Go binary with the web UI and
      SQLite built in, so there is no database or runtime to install.
    </td>
    <td width="33%" valign="top">
      <h3>Secure by design</h3>
      The agent only dials out and has no remote commands, terminal, file manager or remote upgrade. A compromised
      dashboard cannot run code on your hosts.
    </td>
    <td width="33%" valign="top">
      <h3>Extensible</h3>
      Community plugins add new metrics and pages. A plugin runs on a host only after its administrator runs
      <code>acagent plugin trust &lt;sha256&gt;</code> there.
    </td>
  </tr>
</table>

## How it works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshots/architecture-en-US-dark.webp">
  <img src="docs/assets/screenshots/architecture-en-US-light.webp" alt="ACAgent architecture">
</picture>

| Topic | Details |
| --- | --- |
| **Transport** | One WSS connection with Protobuf frames; works behind CDNs and reverse proxies |
| **Reporting** | Every 5 s by default, every second while a host's detail page is open |
| **Offline buffering** | The agent buffers data while disconnected and resends it; the server deduplicates by sequence number |
| **Storage** | SQLite in WAL mode; raw metrics are rolled up into per-minute data, retention is set in the dashboard |
| **Platforms** | Linux, Windows, macOS, FreeBSD; Docker image for amd64, arm64 and arm/v7 |

## Screenshots

<table>
  <tr>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshots/host-en-US-dark.webp">
        <img src="docs/assets/screenshots/host-en-US-light.webp" alt="Host detail">
      </picture>
      <p align="center"><b>Host detail</b> · live CPU, memory, disk and network history</p>
    </td>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshots/monitors-en-US-dark.webp">
        <img src="docs/assets/screenshots/monitors-en-US-light.webp" alt="Uptime monitors">
      </picture>
      <p align="center"><b>Uptime</b> · HTTP, TCP, Ping, DNS, TLS and heartbeats</p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshots/status-en-US-dark.webp">
        <img src="docs/assets/screenshots/status-en-US-light.webp" alt="Public status page">
      </picture>
      <p align="center"><b>Status pages</b> · one per group, custom domain and theme</p>
    </td>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshots/plugins-en-US-dark.webp">
        <img src="docs/assets/screenshots/plugins-en-US-light.webp" alt="Plugin store">
      </picture>
      <p align="center"><b>Plugins</b> · install from the store, trust on the host</p>
    </td>
  </tr>
</table>

## Features

### Host monitoring

- CPU, load, memory and swap, usage and IO per mount point, network throughput and totals, TCP / UDP connection
  counts, process count, uptime, temperatures
- Runs as a non-root user in a systemd sandbox on Linux

### Uptime monitoring and status pages

- HTTP(S) (status code, keyword), TCP, ICMP Ping, DNS, TLS certificate expiry, push heartbeats
- Checks run on the server or on a chosen agent, to reach private networks or test from a specific region
- A monitor is marked down only after the configured number of consecutive failures
- One public status page per group, each with its own domain; 9 built-in themes, plus custom CSS, HTML and
  JavaScript run in a sandbox

### Deep monitoring (off by default)

- File statistics: directory size, file count, growth rate and largest files; metadata only, and only in
  directories allowed on the host
- Process monitoring: learns a baseline and records new programs, programs started from temporary directories,
  programs whose executable was deleted, and processes with sustained high usage
- Enabled only on the host itself; the server cannot turn it on or widen its scope

### Alerts

- Host offline, CPU / memory / disk / load thresholds, monitor down and recovered, certificate expiring, file
  limits exceeded, suspicious processes, process high usage
- Rules apply to everything or to a single host / monitor, and fire once the condition has held for a set time
- Telegram, email (SMTP) and webhook (optional HMAC signature), with automatic retries

### Plugins

- Install community plugins from the store in the dashboard; each plugin can add its own page
- The dashboard only delivers the package. A plugin is identified by the SHA-256 of its package and runs only
  after the host administrator trusts it on that host
- Plugin pages run in a sandbox: they can read monitoring data, but cannot change anything and cannot read
  credentials, API keys or account information

### Dashboard

- Administrator and read-only roles; API keys inherit their creator's role
- Adjustable data retention, manual cleanup and database compaction
- Desktop and mobile layouts, light and dark themes, English and 简体中文

## Quick start

### 1. Run the server

**Docker**

```bash
docker run -d --name acserver --restart unless-stopped \
  -p 8080:8080 -v acserver-data:/data \
  ghcr.io/axt-team/acserver:latest

docker logs acserver   # prints the generated admin password on first start
docker exec acserver acserver passwd admin   # prints a new random password at any time
```

Or use [`deploy/docker-compose.yml`](deploy/docker-compose.yml): `docker compose -f deploy/docker-compose.yml up -d`.

**Binary**

Download `acserver_<version>_linux_<arch>.tar.gz` from [Releases](https://github.com/AxT-Team/ACAgent/releases):

```bash
tar xzf acserver_*_linux_amd64.tar.gz && cd acserver_*_linux_amd64
sudo install -m 0755 acserver /usr/local/bin/acserver
sudo install -d /etc/acserver
sudo cp config.example.yaml /etc/acserver/config.yaml   # set public_url and admin.password
sudo cp acserver.service /etc/systemd/system/
sudo systemctl enable --now acserver
```

The server does not terminate TLS. Put Caddy, Nginx or a CDN in front of it for HTTPS, then open the dashboard and
sign in. See the [deployment guide](docs/DEPLOY.md) for reverse proxies, CDNs and the full configuration.

### 2. Install the agent

In the dashboard, go to **Hosts → Add host** to generate an install command, then run it on the target server:

```bash
curl -fsSL https://probe.example.com/install.sh | sudo bash -s -- \
  --endpoint wss://probe.example.com/agent/ws \
  --token aca_xxxxxxxxxxxxxxxxxxxxxxxx
```

The script downloads the agent, verifies its SHA-256, writes the configuration and starts the systemd service.
Run the same command again to upgrade. To uninstall, run
`curl -fsSL https://probe.example.com/install.sh | sudo bash -s -- --uninstall`.

On Windows, choose **Windows** in the same dialog and run the generated command in PowerShell as Administrator. It
installs the agent as a Windows service:

```powershell
& ([scriptblock]::Create((irm https://probe.example.com/install.ps1))) `
  -Endpoint 'wss://probe.example.com/agent/ws' `
  -Token 'aca_xxxxxxxxxxxxxxxxxxxxxxxx'
```

### 3. Set up alerts

Add a Telegram, email or webhook channel under **Notification channels** and send a test message, then attach the
channel to rules under **Alert rules**.

## Supported platforms

| Program | Platforms |
| --- | --- |
| `acserver` | Linux (amd64, arm64, armv7, 386), Windows, macOS, FreeBSD; Docker image for linux/amd64, arm64, arm/v7 |
| `acagent` | Install scripts for Linux (amd64, arm64, armv7, 386) and Windows (amd64, arm64); binaries for macOS and FreeBSD are run manually |

Every release includes `SHA256SUMS`.

## Documentation

| Document | Contents |
| --- | --- |
| [Deployment](docs/DEPLOY.md) | Installing and configuring the server and agent, reverse proxies, CDNs, data maintenance, backup and upgrades |
| [Architecture](docs/ARCHITECTURE.md) | Components, data flow, storage, and how monitoring and alerting work |
| [Protocol](docs/PROTOCOL.md) | Messages and delivery rules between the agent and the server |
| [Security](docs/SECURITY.md) | Threat model, agent constraints, dashboard and status page protections |
| [Plugins](docs/PLUGINS.md) | Using plugins, the trust model, writing and publishing plugins |
| [Contributing](CONTRIBUTING.md) | Local development, builds and contribution guidelines |

## Reporting security issues

Please do not report security vulnerabilities in public issues. Use GitHub's
[private vulnerability reporting](https://github.com/AxT-Team/ACAgent/security/advisories/new) instead.
See [Security](docs/SECURITY.md#10-漏洞报告) for details.

## License

ACAgent is licensed under the [Apache License 2.0](LICENSE).
