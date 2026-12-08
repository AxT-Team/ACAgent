<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/acagent-white.svg">
    <img src="docs/assets/acagent-black.svg" alt="ACAgent" width="96">
  </picture>
</p>

<h1 align="center">ACAgent</h1>

<p align="center">Lightweight, self-hosted server monitoring and uptime checks</p>

<p align="center"><b>English</b> · <a href="README.zh-CN.md">简体中文</a></p>

<p align="center">
  <a href="https://github.com/AxT-Team/ACAgent/actions/workflows/ci.yml"><img src="https://github.com/AxT-Team/ACAgent/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/AxT-Team/ACAgent/releases"><img src="https://img.shields.io/github/v/release/AxT-Team/ACAgent?include_prereleases" alt="Release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/AxT-Team/ACAgent" alt="License"></a>
</p>

ACAgent puts host monitoring (CPU, memory, disk, network, load) and uptime monitoring (HTTP, TCP, Ping, DNS,
TLS certificates, heartbeats) in one dashboard. The server is a single binary with the web UI and SQLite built in;
the agent is a single binary that only makes outbound connections.

**The agent cannot execute anything remotely**: there are no remote commands, no terminal, no file manager and no
remote upgrades. Even if the dashboard is compromised, it cannot be used to run code on any host.

> The dashboard UI is available in English and Simplified Chinese. The detailed documentation under `docs/` is
> currently in Simplified Chinese.

## Features

**Host monitoring**

- CPU, load, memory and swap, usage and IO per mount point, network throughput and totals, TCP / UDP connection
  counts, process count, uptime, temperatures
- Reports every 5 seconds by default; switches to once per second while a host's detail page is open
- Targets under 20 MB of resident memory, no CGO, runs as a non-root user in a systemd sandbox on Linux

**Uptime monitoring**

- HTTP(S) (status code, keyword), TCP, ICMP Ping, DNS, TLS certificate expiry, push heartbeats
- Checks run on the server or on a chosen agent, to reach private networks or test from a specific region
- A monitor is marked down only after the configured number of consecutive failures
- Public status pages: one per group, each can use its own domain; 9 built-in themes, plus custom CSS, HTML and
  JavaScript (run in a sandbox)

**Deep monitoring (optional, off by default)**

- File statistics: directory size, file count, growth rate and largest files; reads metadata only, and only in
  directories allowed on the host
- Process monitoring: builds a baseline automatically and records new programs, programs started from temporary
  directories, programs whose executable was deleted, and processes with sustained high usage
- Can only be enabled on the host itself; the server cannot enable it or widen its scope

**Alerts and notifications**

- Host offline, CPU / memory / disk / load thresholds, monitor down and recovered, certificate expiring, file
  limits exceeded, suspicious processes, process high usage
- Rules apply to everything or to a single host / monitor, and fire once the condition has held for a set time
- Telegram, email (SMTP), webhook (optional HMAC signature), with automatic retries

**Plugins**

- Community plugins add new metrics (for example Docker containers or API usage). Install them from the plugin
  store in the dashboard; each plugin can have its own page
- The dashboard can only deliver a plugin package to a host. A plugin is identified by the SHA-256 of its package
  and runs only after the host administrator runs `acagent plugin trust <sha256>` on that host
- Plugin pages run in a sandbox: they can read monitoring data, but cannot change anything in the dashboard and
  cannot read credentials, API keys or account information

**Dashboard**

- Two roles, administrator and read-only member; API keys inherit their creator's role
- Data retention is adjustable in the dashboard, with manual cleanup and database compaction
- Works on desktop and mobile, with light and dark themes
- English and Simplified Chinese interface; alert notifications can use either language

**Transport**

- A single WSS connection carrying Protobuf binary frames; the agent only needs outbound access to port 443
- Works behind CDNs and reverse proxies; multiple endpoints with latency-based selection and automatic failover
- Data is buffered locally while disconnected and resent on reconnect; the server deduplicates by sequence number

## Quick start

### 1. Run the server

**Docker**

```bash
docker run -d --name acserver --restart unless-stopped \
  -p 8080:8080 -v acserver-data:/data \
  ghcr.io/axt-team/acserver:latest

docker logs acserver   # prints the generated admin password on first start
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

### 3. Set up alerts

Add a Telegram, email or webhook channel under **Notification channels** and send a test message, then attach the
channel to rules under **Alert rules**.

## Supported platforms

| Program | Platforms |
| --- | --- |
| `acserver` | Linux (amd64, arm64, armv7, 386), Windows, macOS, FreeBSD; Docker image for linux/amd64, arm64, arm/v7 |
| `acagent` | The install script supports Linux (amd64, arm64, armv7, 386); binaries for Windows, macOS and FreeBSD are run manually |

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
