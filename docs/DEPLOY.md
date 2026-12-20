# 部署指南

本文介绍如何部署 acserver 和 acagent、如何配置反向代理与 CDN，以及日常的数据维护、备份和升级。

- [下载](#下载)
- [安装、更新与卸载](#安装更新与卸载)
- [部署 Server](#部署-server)
- [反向代理与 HTTPS](#反向代理与-https)
- [通过 CDN 接入](#通过-cdn-接入)
- [安装 Agent](#安装-agent)
- [Server 配置](#server-配置)
- [Agent 配置](#agent-配置)
- [数据保留与数据库维护](#数据保留与数据库维护)
- [备份与恢复](#备份与恢复)
- [升级](#升级)
- [常见问题](#常见问题)

## 下载

[Releases](https://github.com/AxT-Team/ACAgent/releases) 页面提供：

| 文件 | 内容 |
| --- | --- |
| `acserver_<版本>_<系统>_<架构>.tar.gz` / `.zip` | `acserver`、配置模板，Linux 版附带 `acserver.service` |
| `acagent_<版本>_<系统>_<架构>.tar.gz` / `.zip` | `acagent`、配置模板，Linux 版附带 `acagent.service` |
| `install.sh`、`install.ps1` | 安装、更新、卸载脚本，见下一节 |
| `acagent-<系统>-<架构>`、`acserver-<系统>-<架构>`、`.sha256` | 脚本下载的二进制（Linux、macOS；Windows 为 `acagent-windows-<架构>.exe`） |
| `SHA256SUMS` | 所有文件的校验和 |

架构名称：`amd64`、`arm64`、`armv7`、`386`。Docker 镜像为 `ghcr.io/axt-team/acserver`，支持 linux/amd64、arm64、arm/v7。

## 安装、更新与卸载

Agent 和 Server 用同一个脚本安装、更新和卸载：Linux 和 macOS 是 `install.sh`，Windows 是 `install.ps1`。
两个脚本只有一份，放在仓库根目录；每个 Release 都附带它们，acserver 也在 `/install.sh`、`/install.ps1` 提供
同一份。没有面板、或者面板已经删掉时，直接用仓库里的脚本：

```bash
curl -fsSL https://raw.githubusercontent.com/AxT-Team/ACAgent/main/install.sh -o install.sh && sudo sh install.sh
```

不带参数在终端里运行会显示菜单，可以选择安装、升级或卸载 Agent 和 Server，并显示两者当前的版本：

```text
  1) Install agent     安装 Agent       4) Install server    安装 Server
  2) Upgrade agent     升级 Agent       5) Upgrade server    升级 Server
  3) Uninstall agent   卸载 Agent       6) Uninstall server  卸载 Server
  0) Exit              退出
```

脚本化或批量操作时带参数运行：

```text
install.sh [agent|server] [install|upgrade|uninstall] [参数]
```

- 第一个词选对象，默认 `agent`；第二个词选动作，默认 `install`。
- `install`：下载、校验 SHA-256、写配置、注册并启动服务。已经装过时会替换二进制，配置按下文规则保留。
- `upgrade`：只替换二进制并重启服务，不需要 token，配置不变。`--version v1.2.3` 装指定版本，也可用来降级。
- `uninstall`：停止并删除服务和二进制，**保留**配置和数据；加 `--purge` 才一并删除。
- 服务管理：Linux 自动识别 systemd 或 OpenRC（Alpine），macOS 用 launchd。

下面的 `<脚本>` 指 `curl -fsSL https://raw.githubusercontent.com/AxT-Team/ACAgent/main/install.sh | sudo sh -s --`。
**国内下载**：脚本先连 GitHub，连不上或速度低于 20 KB/s 时，依次改用公共 GitHub 代理 `hk.gh-proxy.com`、
`edgeone.gh-proxy.com`、`gh.catmak.name`，不用加参数。用代理下载时，SHA-256 校验值优先从 GitHub 获取，否则从另一个代理获取，
拿不到校验值就拒绝安装。`--mirror <代理地址>` 指定代理，`--mirror none` 只连 GitHub。
`raw.githubusercontent.com` 本身访问不了时，脚本地址也加上代理前缀：
`curl -fsSL https://hk.gh-proxy.com/https://raw.githubusercontent.com/AxT-Team/ACAgent/main/install.sh -o install.sh && sudo sh install.sh`。
公共代理由第三方运营，可能随时失效；需要稳定时，用自己的面板地址（如 `https://probe.example.com/install.sh`）下载脚本，
再用 `--download` 指向自己的镜像目录。

**兼容性**：动作、参数、安装路径、Release 文件名（`acagent-<系统>-<架构>`、`<程序>_<版本>_<系统>_<架构>.tar.gz`、
`SHA256SUMS`）和程序的 `-version`、`-config` 参数都是固定约定，以后只增不改。所以旧面板提供的旧脚本也能装新版本，
新脚本用 `--version` 也能装旧版本：Release 里没有单独二进制时，脚本按 `SHA256SUMS` 找到压缩包，校验后从中取出。
每次提交，CI 都会在 systemd 上用本仓库的脚本跑一遍安装、升级、卸载，并安装一次最新的 Release，
对应 [`scripts/test-install.sh`](../scripts/test-install.sh)。

| 对象 | 安装 | 更新 | 卸载（加 `--purge` 删除配置和数据） |
| --- | --- | --- | --- |
| Agent（Linux / macOS） | 面板 **主机 → 添加主机** 生成 | `<脚本> upgrade` | `<脚本> uninstall` |
| Agent（Windows） | 面板生成 | `<ps1> -Upgrade` | `<ps1> -Uninstall`（`-Purge`） |
| Server（Linux / macOS） | `<脚本> server` | `<脚本> server upgrade` | `<脚本> server uninstall` |
| Server（Docker） | 见 [Docker](#docker) | `docker compose pull && docker compose up -d` | `docker compose down`（加 `-v` 删除数据卷） |
| FreeBSD | 见 [手动安装](#手动安装) | 替换二进制后重启服务 | 见 [手动安装](#手动安装) |

`<ps1>` 指在以管理员身份打开的 PowerShell 中执行
`& ([scriptblock]::Create((irm https://raw.githubusercontent.com/AxT-Team/ACAgent/main/install.ps1)))`。
主机详情页的 **更新与卸载** 按钮会按主机的系统给出这些命令。在面板里删除主机不会卸载主机上的 Agent。

| | Linux | macOS | Windows |
| --- | --- | --- | --- |
| 程序 | `/usr/local/bin/acagent`、`acserver` | 同 Linux | `C:\Program Files\ACAgent\acagent.exe` |
| 配置 | `/etc/acagent/`、`/etc/acserver/` | 同 Linux | `C:\ProgramData\acagent\` |
| 数据 | `/var/lib/acagent/`、`/var/lib/acserver/` | 同 Linux | `C:\ProgramData\acagent\` |
| 服务 | `acagent`、`acserver` | `com.axt-team.acagent`、`com.axt-team.acserver` | `acagent` |
| 日志 | `journalctl -u acagent`；OpenRC 为 `/var/log/acagent.log` | `/var/log/acagent.log` | `C:\ProgramData\acagent\acagent.log` |

通用参数：

| 参数 | 说明 |
| --- | --- |
| `--version <tag>` | 安装或更新到指定版本，默认最新版 |
| `--download <url>` | 从其他目录下载二进制（下面放 `acagent-<系统>-<架构>` 等文件），用于内网镜像 |
| `--mirror auto\|none\|<url>` | GitHub 代理。`auto`（默认）GitHub 连不上或太慢时依次换公共代理，`none` 只连 GitHub，也可以指定代理地址 |
| `--purge` | 卸载时同时删除配置和数据 |

## 部署 Server

### Docker

```bash
docker run -d --name acserver --restart unless-stopped \
  -p 8080:8080 \
  -v acserver-data:/data \
  ghcr.io/axt-team/acserver:latest
```

首次启动时数据库为空，acserver 创建管理员 `admin` 并把随机密码打印到日志：`docker logs acserver`。
删除容器不会删除数据卷，重新创建的容器沿用原来的数据库，不会再生成密码。忘记密码时执行
`docker exec acserver acserver passwd admin` 生成新密码；要从空库开始，先执行 `docker volume rm acserver-data`。

`-p` 的格式是“宿主机端口:容器端口”。容器内默认监听 8080，只想换宿主机端口时改左边即可，例如
`-p 3100:8080`。要改容器内的监听端口，设置环境变量 `ACSERVER_LISTEN`，并让右边与它一致，例如
`-e ACSERVER_LISTEN=:3100 -p 3100:3100`。

| 环境变量 | 对应配置项 |
| --- | --- |
| `ACSERVER_LISTEN` | `listen` |
| `ACSERVER_DATA_DIR` | `data_dir` |
| `ACSERVER_PUBLIC_URL` | `public_url` |

环境变量优先于配置文件，二进制部署同样适用。

镜像内置的配置是 [`deploy/server.docker.yaml`](../deploy/server.docker.yaml)。要自定义，挂载自己的文件到
`/etc/acserver/config.yaml`，并保持 `data_dir: "/data"`：

```bash
-v /opt/acserver/config.yaml:/etc/acserver/config.yaml:ro
```

容器以 uid 10001 运行。数据目录用宿主机路径挂载时，先执行 `chown -R 10001:10001 <目录>`。

使用 Compose：

```bash
curl -fsSLO https://raw.githubusercontent.com/AxT-Team/ACAgent/main/deploy/docker-compose.yml
docker compose up -d
```

在 `docker-compose.yml` 所在目录执行：

| 操作 | Compose | docker run |
| --- | --- | --- |
| 更新 | `docker compose pull && docker compose up -d` | `docker pull ghcr.io/axt-team/acserver:latest`，`docker rm -f acserver` 后用原命令重新创建 |
| 卸载，保留数据 | `docker compose down` | `docker rm -f acserver` |
| 卸载，删除数据 | `docker compose down -v` | `docker rm -f acserver && docker volume rm acserver-data` |

### 单文件（脚本）

```bash
curl -fsSL https://raw.githubusercontent.com/AxT-Team/ACAgent/main/install.sh | sudo sh -s -- server \
  --public-url https://probe.example.com
```

脚本支持 Linux（systemd、OpenRC）和 macOS（launchd），会写入 `/etc/acserver/config.yaml` 并启动服务，
首次安装时把随机生成的 admin 密码打印出来。`--listen` 改监听地址（默认 `:8080`），`--public-url` 是生成
Agent 安装命令用的外部地址，也可以之后在配置文件里改。已有配置文件时不会覆盖。

systemd 下服务使用 `DynamicUser`，OpenRC 和 launchd 下使用专门的 `acserver` 用户，数据都在 `/var/lib/acserver`。
更新用 `server upgrade`，卸载用 `server uninstall`，见 [安装、更新与卸载](#安装更新与卸载)。

### 二进制 + systemd（手动）

```bash
tar xzf acserver_*_linux_amd64.tar.gz && cd acserver_*_linux_amd64
sudo install -m 0755 acserver /usr/local/bin/acserver
sudo install -d /etc/acserver
sudo cp config.example.yaml /etc/acserver/config.yaml
sudo cp acserver.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now acserver
```

启动前修改 `/etc/acserver/config.yaml` 里的 `public_url` 和 `admin.password`。`admin.password` 只在数据库为空、
创建第一个管理员时使用；留空则随机生成并打印到日志（`journalctl -u acserver`）。

### 重置密码

```bash
sudo acserver passwd admin            # 生成随机密码并打印出来
sudo acserver passwd admin '新密码'    # 或指定密码，至少 8 个字符
# Docker
docker exec acserver acserver passwd admin
```

重置后该用户已登录的会话全部失效。用户不存在时会创建为管理员。

## 反向代理与 HTTPS

acserver 只提供 HTTP，HTTPS 交给前面的反向代理或 CDN。需要转发 WebSocket 的路径有两个：
`/agent/ws`（Agent 连接）和 `/api/ws`（浏览器实时数据）。

**Caddy**

```caddyfile
probe.example.com {
    reverse_proxy 127.0.0.1:8080
}
```

**Nginx**

```nginx
map $http_upgrade $connection_upgrade {
    default upgrade;
    ''      close;
}

server {
    listen 443 ssl http2;
    server_name probe.example.com;
    # ssl_certificate / ssl_certificate_key ...

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 120s;
    }
}
```

把代理的地址写进 `trusted_proxies`（例如 `127.0.0.1/32`），面板才会采用 `X-Forwarded-For` 中的访客地址，
登录限速也才能按访客计数。代理改写了 `Host` 头时，把浏览器访问的域名加入 `allowed_origins`。

### 状态页独立域名

Server 按请求的 `Host` 判断访问的是面板还是某个分组的状态页，所以状态页域名必须**直接**转发到 Server，并保留原来的 `Host`：

- **nginx**：在上面的 `server_name` 里加上状态页域名（例如 `server_name probe.example.com status.example.com;`），证书要包含这个域名。也可以另写一个 `server` 块，`proxy_pass` 同样指向 `http://127.0.0.1:8080`，并保留 `proxy_set_header Host $host;`。
- **宝塔面板**：在面板站点的“域名管理”里加上状态页域名；或者单独建一个站点，反向代理的目标 URL 填 `http://127.0.0.1:8080`，“发送域名”填 `$host`。
- **不要把状态页域名反代到面板域名**。这样第二层代理会把 `Host` 改成面板域名，Server 只会显示面板登录页。

然后在分组设置里把“自定义域名”填成这个域名。该域名下只提供状态页和公开接口，控制台和管理 API 返回 404。

## 通过 CDN 接入

- CDN 需要开启 WebSocket（Cloudflare 默认开启）。
- Agent 每 25 秒发送一次心跳，能够穿过 CDN 的空闲连接超时（Cloudflare 约 100 秒）。
- 在 `trusted_proxies` 中填写 CDN 的回源 IP 段，面板才能显示 Agent 和访客的真实 IP。
- 建议给 Agent 同时配置直连入口和 CDN 入口，`selection: auto` 会在连接前测速并选择延迟更低的入口，
  连接失败时依次尝试其他入口。
- 可以把面板和 Agent 入口拆成两个域名，面板域名再加 IP 白名单。

## 安装 Agent

### 一键安装（Linux / macOS）

在面板 **主机 → 添加主机** 生成命令：

```bash
curl -fsSL https://probe.example.com/install.sh | sudo sh -s -- \
  --endpoint wss://probe.example.com/agent/ws \
  --token aca_xxxxxxxxxxxxxxxxxxxxxxxx
```

脚本会从 GitHub Release 下载 `acagent-<系统>-<架构>`（GitHub 不通时换公共代理），存在 `.sha256` 时校验，写入
`/etc/acagent/config.yaml`，注册并启动服务：systemd、OpenRC（Alpine）或 macOS 的 launchd。
systemd 下 Agent 以 `DynamicUser` 运行，OpenRC 和 launchd 下以专门的 `acagent` 用户运行，配置文件只有 root
和这个用户能读。更新和卸载见 [安装、更新与卸载](#安装更新与卸载)。

| 参数 | 说明 |
| --- | --- |
| `--endpoint <url>` | Agent 连接的地址，必填。可以重复，例如再加一个经过 CDN 的备用地址 |
| `--token <token>` | 面板生成的主机 token，必填 |
| `--selection auto\|ordered` | 有多个地址时：`auto` 按延迟择优（默认），`ordered` 按顺序使用 |
| `--interval <秒>` | 上报间隔，1～60 秒，默认 5 秒 |
| `--no-probes` | 不执行面板下发的 Ping / TCP / HTTP 探测 |
| `--download <url>` | 从其他地址下载二进制（目录地址，下面放 `acagent-<系统>-<架构>`），用于内网镜像 |
| `--version <tag>` | 安装指定版本，默认最新版 |
| `--deep-files /var/log,/var/cache` | 开启文件统计，并允许统计这些目录 |
| `--deep-processes` | 开启进程监控 |
| `--deep-cmdline` | 进程监控同时上报命令行（自动脱敏） |
| `--plugins` | 开启插件（每个插件仍要在主机上信任） |
| `--trust-official` | 开启插件，并信任 AxT-Team 签名的官方插件（`acagent plugin trust --official`） |
| `--docker` | 把 Agent 加入 `docker` 组，供 Docker 监控插件访问 `docker.sock`。docker 组相当于 root 权限 |

用新的地址或 token 重新执行安装命令时，没有带对应参数的部分沿用已有配置：`report:`、`probes:`、`deep:`、
`plugins:` 部分和 docker 组设置；`collect:` 和 `buffer:` 总是保留。只换版本用 `upgrade`，不需要 token。

**主机 → 添加主机** 里可以用开关选择这些参数，命令会随之更新；“手动配置”页生成的配置文件也一样。

### 一键安装（Windows）

在 **主机 → 添加主机** 里把系统选为 Windows，生成的命令在以管理员身份打开的 PowerShell 中执行（Windows 10 /
Server 2016 及以上，amd64 或 arm64）：

```powershell
& ([scriptblock]::Create((irm https://probe.example.com/install.ps1))) `
  -Endpoint 'wss://probe.example.com/agent/ws' `
  -Token 'aca_xxxxxxxxxxxxxxxxxxxxxxxx'
```

脚本会下载 `acagent-windows-<架构>.exe` 并校验 SHA-256，安装到 `C:\Program Files\ACAgent`，把配置写入
`C:\ProgramData\acagent\config.yaml`，注册开机自启的 `acagent` 服务（失败后自动重启），并把安装目录加入系统
`PATH`，之后可以直接执行 `acagent plugin trust <sha256>`。`C:\ProgramData\acagent` 只有 Administrators 和
SYSTEM 能访问，日志写在其中的 `acagent.log`。服务以 LocalSystem 运行。

| 参数 | 说明 |
| --- | --- |
| `-Endpoint <url>` | Agent 连接的地址，必填。多个地址用逗号分隔：`-Endpoint 'wss://a/agent/ws','wss://b/agent/ws'` |
| `-Token <token>` | 面板生成的主机 token，必填 |
| `-Selection auto\|ordered` | 有多个地址时：`auto` 按延迟择优（默认），`ordered` 按顺序使用 |
| `-Interval <秒>` | 上报间隔，1～60 秒，默认 5 秒 |
| `-NoProbes` | 不执行面板下发的 Ping / TCP / HTTP 探测 |
| `-Download <url>` | 从其他地址下载二进制（目录地址，下面放 `acagent-windows-<架构>.exe`） |
| `-Mirror auto\|none\|<url>` | GitHub 代理，用法同 `--mirror` |
| `-Version <tag>` | 安装或更新到指定版本，默认最新版 |
| `-DeepFiles 'C:\logs,D:\data'` | 开启文件统计，并允许统计这些目录 |
| `-DeepProcesses` | 开启进程监控 |
| `-DeepCmdline` | 进程监控同时上报命令行（自动脱敏） |
| `-Plugins` | 开启插件（每个插件仍要在主机上信任） |
| `-TrustOfficial` | 开启插件，并信任 AxT-Team 签名的官方插件（`acagent plugin trust --official`） |
| `-Upgrade` | 只更新二进制并重启服务，不需要 token |
| `-Uninstall` | 卸载服务和程序，保留 `C:\ProgramData\acagent`；加 `-Purge` 一并删除 |

用新的地址或 token 重新执行安装命令时，没有带对应参数的部分沿用已有配置：`report:`、`probes:`、`deep:` 和
`plugins:` 部分；`collect:` 和 `buffer:` 总是保留。

### 手动安装

```bash
tar xzf acagent_*_linux_amd64.tar.gz && cd acagent_*_linux_amd64
sudo install -m 0755 acagent /usr/local/bin/acagent
sudo install -d /etc/acagent
sudo cp config.example.yaml /etc/acagent/config.yaml   # 填写 endpoints 和 token
sudo cp acagent.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now acagent
```

FreeBSD 没有安装脚本，用 rc.d 管理（Server 同理，把 `acagent` 换成 `acserver`）：

```sh
tar xzf acagent_*_freebsd_amd64.tar.gz && cd acagent_*_freebsd_amd64
install -m 0755 acagent /usr/local/bin/acagent
install -d -m 0700 /usr/local/etc/acagent
install -m 0600 config.example.yaml /usr/local/etc/acagent/config.yaml   # 填写 endpoints 和 token
cat > /usr/local/etc/rc.d/acagent <<'EOF'
#!/bin/sh
# PROVIDE: acagent
# REQUIRE: NETWORKING
# KEYWORD: shutdown
. /etc/rc.subr
name=acagent
rcvar=acagent_enable
pidfile=/var/run/${name}.pid
command=/usr/sbin/daemon
command_args="-r -P ${pidfile} -o /var/log/${name}.log /usr/local/bin/acagent -config /usr/local/etc/acagent/config.yaml"
load_rc_config $name
run_rc_command "$1"
EOF
chmod 0755 /usr/local/etc/rc.d/acagent
sysrc acagent_enable=YES
service acagent start
```

- **更新**：下载新版本的压缩包，替换 `/usr/local/bin/acagent` 后执行 `service acagent restart`。
- **卸载**：`service acagent stop && sysrc -x acagent_enable`，删除 `/usr/local/etc/rc.d/acagent` 和
  `/usr/local/bin/acagent`；要删除配置和数据，再删除 `/usr/local/etc/acagent` 和 `/var/lib/acagent`。

在 FreeBSD 上 Agent 以 root 运行。

## Server 配置

`/etc/acserver/config.yaml`：

```yaml
listen: 127.0.0.1:8080           # 前面有反向代理时只监听本地
data_dir: /var/lib/acserver       # 数据库和插件包
public_url: https://probe.example.com   # 用于生成 Agent 安装命令

# allowed_origins:                # 代理改写 Host 头时，额外允许的浏览器来源
#   - panel.example.com

trusted_proxies:                  # 只有来自这些地址的请求才读取 X-Forwarded-* / CF-Connecting-IP / X-Real-IP
  - 127.0.0.1/32

admin:
  username: admin
  password: change-me             # 只在数据库为空时用来创建第一个管理员

agent:
  report_interval_s: 5            # 默认上报间隔
  offline_after: 30s              # 超过该时间没有数据视为离线

probes:                           # Server 执行的监控不能访问的网段
  deny_cidrs:                     # 不写时默认屏蔽云厂商元数据地址；[] 表示不限制
    - 169.254.169.254/32

retention:                        # 数据保留时长，可在面板里覆盖
  raw: 24h                        # 原始精度指标
  minute: 336h                    # 1 分钟聚合指标，14 天
  results: 2160h                  # 监控结果和插件上报，90 天
  files: 720h                     # 文件统计结果，30 天
  events: 4320h                   # 告警、进程事件和已发送的通知，180 天
```

`trust_proxy: true` 是旧的写法，等同于信任本机和内网地址，建议改用 `trusted_proxies`。

## Agent 配置

`/etc/acagent/config.yaml`：

```yaml
server:
  endpoints:
    - wss://probe.example.com/agent/ws
    - wss://probe-cdn.example.com/agent/ws
  selection: auto                 # auto：按延迟择优；ordered：按顺序使用
  token: aca_xxxxxxxxxxxxxxxxxxxxxxxx

report:
  interval: 5s                    # 1s～60s

collect:
  exclude_interfaces: ["lo", "docker*", "veth*", "br-*"]
  exclude_mountpoints: ["/boot*", "/snap/*"]

probes:
  enabled: true                   # false：拒绝 Server 下发的所有探测任务
  deny_cidrs: [169.254.0.0/16]    # 禁止探测的网段，Server 无法覆盖
  max_tasks: 50

buffer:                           # 断线期间的本地缓存
  max_age: 30m
  max_items: 4000

deep:                             # 深入监控，默认全部关闭
  files:
    enabled: false
    allow_paths: [/var/log, /var/cache]   # 只能统计这些目录及其子目录
    deny_paths: []                # 始终跳过的路径，即使在 allow_paths 内，面板无法覆盖
    max_entries: 200000
  processes:
    enabled: false
    include_cmdline: false        # 上报命令行，自动脱敏
    min_interval: 30s             # Server 请求的上报间隔不会低于该值

plugins:                          # 插件，默认关闭，见 PLUGINS.md
  enabled: false
```

修改后执行 `sudo systemctl restart acagent`。

## 数据保留与数据库维护

Server 每分钟把原始指标聚合为 1 分钟数据，每小时按保留时长删除过期数据。

在面板 **设置 → 数据库** 中可以：

- 查看数据库大小、可回收空间，以及每类数据的行数和最早一条的时间；
- 修改各类数据的保留时长。保存后以面板设置为准，配置文件里的 `retention` 不再生效，
  点击“恢复配置文件的值”可改回；
- 立即清理过期数据；
- 压缩数据库（`VACUUM`），把删除数据后空出的空间还给磁盘。压缩期间其他读写会等待，
  需要大约与数据库同样大小的空闲磁盘空间。

这些操作只有管理员可以执行。

## 备份与恢复

所有数据都在 `data_dir` 下：`acserver.db`（SQLite，WAL 模式）和插件包目录。

在线备份（不停服务）：

```bash
sqlite3 /var/lib/acserver/acserver.db ".backup '/backup/acserver-$(date +%F).db'"
```

或者停止服务后复制整个数据目录。恢复时停止服务，把备份文件放回 `data_dir/acserver.db`，
删除同目录下的 `acserver.db-wal` 和 `acserver.db-shm`，再启动。

数据库中保存了通知渠道的凭据（明文），备份文件请按机密数据保管。

## 升级

命令见 [安装、更新与卸载](#安装更新与卸载)。数据库结构在 Server 启动时自动迁移，升级前建议先[备份](#备份与恢复)。
面板不能远程升级 Agent。

## 常见问题

**Agent 显示离线**：查看 Agent 日志（位置见 [安装、更新与卸载](#安装更新与卸载)）；确认 `endpoints` 的路径是 `/agent/ws`、反向代理或 CDN 转发了 WebSocket、
token 没有被重置。

**面板里看到的 IP 都是代理地址**：把代理或 CDN 的回源地址加入 `trusted_proxies`。

**主机的地区不对或没有显示**：地区由 Server 用 Agent 连接时的 IP 在内置的 GeoIP 库（[DB-IP](https://db-ip.com)
IP to Country Lite，CC BY 4.0）里查，查询在本地完成，不会把 IP 发给第三方。内网 IP 查不到；经过 CDN 或反向代理时，
先把回源地址加入 `trusted_proxies`。仍然不对时，在主机的“编辑”里手动指定地区。没有识别结果时，会按分组名和主机名里的
地名（如“香港”“tokyo”）显示。维护者可以用 `scripts/update-geoip.sh` 更新数据库。
