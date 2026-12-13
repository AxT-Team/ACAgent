# 部署指南

本文介绍如何部署 acserver 和 acagent、如何配置反向代理与 CDN，以及日常的数据维护、备份和升级。

- [下载](#下载)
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
| `acagent-linux-<架构>`、`.sha256` | 安装脚本下载的 Agent 二进制 |
| `SHA256SUMS` | 所有文件的校验和 |

架构名称：`amd64`、`arm64`、`armv7`、`386`。Docker 镜像为 `ghcr.io/axt-team/acserver`，支持 linux/amd64、arm64、arm/v7。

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

### 二进制 + systemd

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

随附的 systemd 单元使用 `DynamicUser` 和 `StateDirectory=acserver`，数据保存在 `/var/lib/acserver`。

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

### 一键安装（Linux + systemd）

在面板 **主机 → 添加主机** 生成命令：

```bash
curl -fsSL https://probe.example.com/install.sh | sudo bash -s -- \
  --endpoint wss://probe.example.com/agent/ws \
  --token aca_xxxxxxxxxxxxxxxxxxxxxxxx
```

脚本会从 GitHub Release 下载 `acagent-linux-<架构>`，存在 `.sha256` 时校验，写入
`/etc/acagent/config.yaml`，安装并启动 `acagent.service`。

| 参数 | 说明 |
| --- | --- |
| `--endpoint <url>` | Agent 连接的地址，必填。可以重复，例如再加一个经过 CDN 的备用地址 |
| `--token <token>` | 面板生成的主机 token，必填 |
| `--selection auto\|ordered` | 有多个地址时：`auto` 按延迟择优（默认），`ordered` 按顺序使用 |
| `--interval <秒>` | 上报间隔，1～60 秒，默认 5 秒 |
| `--no-probes` | 不执行面板下发的 Ping / TCP / HTTP 探测 |
| `--download <url>` | 从其他地址下载二进制（目录地址，下面放 `acagent-linux-<架构>`），用于内网镜像 |
| `--deep-files /var/log,/var/cache` | 开启文件统计，并允许统计这些目录 |
| `--deep-processes` | 开启进程监控 |
| `--deep-cmdline` | 进程监控同时上报命令行（自动脱敏） |
| `--plugins` | 开启插件（每个插件仍要在主机上信任） |
| `--trust-official` | 开启插件，并信任 AxT-Team 签名的官方插件（`acagent plugin trust --official`） |
| `--docker` | 把 Agent 加入 `docker` 组，供 Docker 监控插件访问 `docker.sock`。docker 组相当于 root 权限 |
| `--uninstall` | 卸载 |

重新执行安装命令即升级。没有带对应参数时，已有配置里的 `report:`、`probes:`、`deep:`、`plugins:` 部分和 docker
组设置会保留；`collect:` 和 `buffer:` 总是保留。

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
| `-DeepFiles 'C:\logs,D:\data'` | 开启文件统计，并允许统计这些目录 |
| `-DeepProcesses` | 开启进程监控 |
| `-DeepCmdline` | 进程监控同时上报命令行（自动脱敏） |
| `-Plugins` | 开启插件（每个插件仍要在主机上信任） |
| `-TrustOfficial` | 开启插件，并信任 AxT-Team 签名的官方插件（`acagent plugin trust --official`） |
| `-Uninstall` | 卸载 |

重新执行安装命令即升级。没有带对应参数时，已有配置里的 `report:`、`probes:`、`deep:` 和 `plugins:` 部分会保留；
`collect:` 和 `buffer:` 总是保留。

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

macOS 和 FreeBSD 没有安装脚本，解压后运行 `acagent -config <配置文件>`，
用系统自带的服务管理工具设为开机启动。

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

- **Server（Docker）**：`docker pull ghcr.io/axt-team/acserver:latest`，然后重新创建容器。
- **Server（二进制）**：替换 `/usr/local/bin/acserver` 后 `sudo systemctl restart acserver`。
  数据库结构在启动时自动迁移，升级前建议先备份。
- **Agent**：重新执行安装命令。面板不能远程升级 Agent。

## 常见问题

**Agent 显示离线**：检查 `journalctl -u acagent`；确认 `endpoints` 的路径是 `/agent/ws`、反向代理或 CDN 转发了 WebSocket、
token 没有被重置。

**面板里看到的 IP 都是代理地址**：把代理或 CDN 的回源地址加入 `trusted_proxies`。

**主机的地区不对或没有显示**：地区由 Server 用 Agent 连接时的 IP 在内置的 GeoIP 库（[DB-IP](https://db-ip.com)
IP to Country Lite，CC BY 4.0）里查，查询在本地完成，不会把 IP 发给第三方。内网 IP 查不到；经过 CDN 或反向代理时，
先把回源地址加入 `trusted_proxies`。仍然不对时，在主机的“编辑”里手动指定地区。没有识别结果时，会按分组名和主机名里的
地名（如“香港”“tokyo”）显示。维护者可以用 `scripts/update-geoip.sh` 更新数据库。
