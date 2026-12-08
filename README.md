<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/acagent-white.svg">
    <img src="docs/assets/acagent-black.svg" alt="ACAgent" width="96">
  </picture>
</p>

# ACAgent

轻量、自托管的服务器探针与可用性监控系统。

ACAgent 把 **主机探针**（CPU / 内存 / 磁盘 / 网络 / 负载实时监控）和
**可用性监控**（HTTP / TCP / Ping / DNS / TLS 证书探测）合在一起，
面向 10～20 台服务器的中小规模场景，后端使用 Go，前端使用 React。

> **项目状态：可用。** 里程碑 M1–M6 主体已实现，接口和配置在 1.0 前可能调整。

---

## 目录

- [特性](#特性)
- [设计原则：没有远程执行](#设计原则没有远程执行)
- [不做什么](#不做什么)
- [架构](#架构)
- [快速开始](#快速开始)
- [配置示例](#配置示例)
- [通过 CDN 部署](#通过-cdn-部署)
- [安全](#安全)
- [仓库结构](#仓库结构)
- [开发](#开发)
- [路线图](#路线图)
- [文档](#文档)
- [许可证](#许可证)

## 特性

**主机探针**

- CPU、负载、内存 / Swap、磁盘用量与 IO、网络速率与累计流量、TCP / UDP 连接数、进程数、在线时长、温度（可选）
- 默认 5 秒上报，有人查看详情页时自动提速到 1 秒
- 月流量统计（支持自定义账单日）与流量配额告警
- 单二进制、无 CGO，目标常驻内存 < 20 MB

**可用性监控**

- HTTP(S)（状态码、关键字）、TCP 端口、ICMP Ping、DNS 解析、TLS 证书到期、Push 心跳
- 可由 Server 执行，也可指派给某台 Agent 执行（探测内网或从特定地区视角探测）
- 失败重试确认、抖动抑制、维护窗口
- 可选公开状态页（只读、脱敏），每个分组一个，可绑定独立域名

**状态页外观**

- 9 套预设主题，可调配色模式（含访客切换）、强调色、背景、字体、圆角、页面宽度
- 品牌：标题、Logo、网站图标、页头链接、页脚文字；布局：公告、版块显隐与排序、可用率天数、节点样式
- 自定义 CSS、页头 / 页脚 HTML、JavaScript（可读 `window.ACStatus`、监听 `acstatus:update`），
  在沙箱中运行，拿不到控制台登录态；编辑器带实时预览和桌面 / 平板 / 手机视图

**深入监控（可选，默认关闭，在 Agent 本地逐项开启）**

- 文件统计：目录 / 文件的总大小、文件数、最大的文件和每小时增长，内置日志目录过大、单个日志过大、
  缓存过大、过期临时文件、核心转储等规则模板；只读取元数据，只能统计 Agent 本地允许的目录
- 进程监控：首次上报自动保存为白名单，之后记录新程序、从临时目录运行的程序、可执行文件已被删除的程序，
  以及 CPU / 内存持续过高的进程；命令行需本地单独开启并自动脱敏
- 只读：不删除文件、不结束进程，Server 无法替主机开启或扩大范围

**告警通知**

- 主机离线、指标阈值、月流量、监控故障 / 恢复、证书将过期、主机重启、文件超限、可疑进程、进程高占用
- 告警状态机（PENDING → FIRING → RESOLVED），合并突发告警，避免刷屏
- 通知渠道：**Telegram**、**邮件（SMTP）**、**Webhook**（JSON，可选 HMAC 签名）；带发件箱和失败重试。
  渠道类型在服务端注册，表单由字段定义自动生成，新增渠道只需在 `internal/server/notify` 加一个文件

**账户与权限**

- 管理员 / 只读成员两个权限组；只读成员可查看全部数据，不能修改配置，看不到渠道凭据和推送 Token
- 账户列表显示最近登录和活跃会话，可强制退出；API Key 继承创建者的权限组

**传输**

- Agent 只做出站连接，单条 **WSS（443）长连接 + Protobuf** 二进制帧
- 兼容 CDN 与反向代理；支持配置多个入口（直连 + CDN），自动测速择优、故障切换
- 序列号 + 确认机制，断线期间本地缓冲，重连补发、服务端幂等去重

**部署**

**插件**

- 用社区插件扩展监控项目（Docker、接口用量等）：面板里的插件商店安装，侧边栏每个插件一个页面
- 默认关闭；面板只能把插件包发给主机，主机管理员在本机执行 `acagent plugin trust <sha256>` 后才会运行
- 插件可以自带页面（也可以只有页面）：页面自己决定布局、可以联网，只读地读取面板的监控数据做分析和展示
- 插件是第三方程序，官方不审核，详见 [docs/PLUGINS.md](docs/PLUGINS.md)

**部署**

- Server 单二进制（内嵌前端与 SQLite），也提供 Docker 镜像
- Agent 一键安装脚本 + systemd，非 root 运行

## 设计原则：没有远程执行

很多探针的 Agent 自带远程命令、Web 终端、文件管理和远程升级，面板一旦出现漏洞，
所有服务器都会被一起控制。ACAgent 从设计上去掉这一整块能力：

- Agent **不包含**任何远程命令、终端、文件管理、自我更新代码，CI 用 lint 规则禁止 Agent 引入 `os/exec` 等包
  （唯一的例外是下面的插件模块）。
- Server → Agent 只有 5 种固定结构的消息（配置、确认、探测任务列表、上报间隔、心跳），没有"执行"类消息。
- 探测任务只有固定的几种类型，参数严格校验；Agent 本地可以关闭探测或禁止探测某些网段，Server 无法覆盖。
- 文件统计和进程监控默认关闭，只能在主机本地开启；文件统计限定在本地白名单目录内（`os.Root` 防止
  `..` 和符号链接逃逸），只读元数据；进程监控只读，命令行默认不上报。
- 插件默认关闭。开启后 Server 只能下发插件包，插件 ID 是包内容的 sha256；主机管理员在本机执行
  `acagent plugin trust <sha256>` 之前不会运行任何东西，Agent 自己也写不了信任记录。
- Agent 以非 root 用户运行，并启用 systemd 沙箱加固。

**目标：即使 Server 被完全攻破，没有主机管理员在本机的操作，也无法在任何一台 Agent 上执行代码。**
被信任的插件是例外：它是在主机上运行的第三方程序，风险由信任它的人承担。 详见 [docs/SECURITY.md](docs/SECURITY.md)。

## 不做什么

- 远程命令 / Web 终端 / 文件管理 / 面板远程升级 Agent
- SSO / OAuth / LDAP（只有本地账号）
- 兼容其他探针的私有协议、多租户
- 细粒度 RBAC（只有管理员 / 只读两级）

## 架构

```mermaid
flowchart LR
    subgraph Hosts["被监控服务器"]
        A1["acagent"]
        A2["acagent"]
    end
    CDN["CDN / 反向代理（可选）"]
    subgraph S["acserver"]
        GW["Agent 网关<br/>WSS + Protobuf"]
        CORE["实时 Hub / 监控调度 / 告警引擎"]
        DB[("SQLite")]
        WEB["HTTP API + 内嵌 React"]
    end
    U["浏览器"]
    N["Telegram / SMTP / Webhook"]

    A1 -- "出站 WSS 443" --> CDN --> GW
    A2 -- "出站 WSS 443（直连）" --> GW
    GW --> CORE --> DB
    CORE --> N
    U --> WEB --> CORE
```

| 组件 | 说明 |
| --- | --- |
| `acagent` | 部署在每台服务器上，采集指标、执行分配的探测任务，通过 WSS 上报 |
| `acserver` | 接收数据、存储、调度监控、评估告警、发送通知、提供 Web 界面 |
| Web | React + TypeScript + Vite，管理后台 + 公开状态页，构建后内嵌到 `acserver` |

完整设计见 [docs/DESIGN.md](docs/DESIGN.md)。

## 快速开始

### 1. 部署 Server

二进制方式：

```bash
# 从 Releases 或 Actions 工件下载 acserver_<版本>_linux_<架构>.tar.gz 并解压后
sudo install -m 0755 acserver /usr/local/bin/acserver
sudo mkdir -p /etc/acserver /var/lib/acserver

# 配置模板见 deploy/server.example.yaml，首次启动时用 admin.password 创建管理员
sudo cp deploy/server.example.yaml /etc/acserver/config.yaml

# 启动（建议使用 deploy/acserver.service）
sudo acserver -config /etc/acserver/config.yaml

# 忘记密码时重置
sudo acserver passwd -config /etc/acserver/config.yaml admin
```

Docker 方式：

```bash
# 手动运行 release 工作流或打 v* tag 后，会构建 linux/amd64、arm64、arm/v7 镜像
docker pull ghcr.io/axt-team/acserver:latest
docker run -d --name acserver \
  -p 8080:8080 \
  -v acserver-data:/data \
  ghcr.io/axt-team/acserver:latest
# 首次启动会在日志中打印随机生成的 admin 密码：docker logs acserver

# 自定义配置：挂载到 /etc/acserver/config.yaml（需保持 listen: ":8080"、data_dir: "/data"）
#   -v /opt/acserver/config.yaml:/etc/acserver/config.yaml:ro
# 容器以 uid 10001 运行，若数据目录用宿主机路径挂载，需先 chown -R 10001:10001 该目录

# 或者用 compose：docker compose -f deploy/docker-compose.yml up -d

# 本地构建
docker build -f deploy/Dockerfile -t acserver .
```

构建产物：

| 工作流 | 触发 | 内容 |
|---|---|---|
| `ci` | 每次 push / PR | 格式、lint、测试，以及 linux/amd64 的 `acserver` 和 `acagent` |
| `release` | 手动运行 `ci` 并勾选“全平台构建”，或手动运行 `release`，或推送 `v*` tag | linux（amd64 / arm64 / armv7 / 386）、windows（amd64 / arm64）、macOS（amd64 / arm64）、freebsd/amd64 的压缩包和 `SHA256SUMS`；可选发布 GitHub Release、推送 Docker 镜像 |

压缩包在 Actions 运行详情页底部的 Artifacts 中下载，`acagent_<版本>_all` 包含全部平台。
本地打包：`make web && make package TARGETS="linux/arm64 windows/amd64"`，产物在 `dist/`。

安装脚本从最新的 GitHub Release 下载 Agent。还没有 Release 时，可以把 `acagent-linux-<架构>`
放到任意 HTTPS 地址，安装命令后加 `--download https://你的地址/目录`。

然后用 Caddy / Nginx 或 CDN 为其提供 HTTPS，访问管理后台。

### 2. 添加主机并安装 Agent

在管理后台 **主机 → 添加主机**，面板会生成一条安装命令，在目标服务器上执行：

```bash
curl -fsSL https://probe.example.com/install.sh | sudo bash -s -- \
  --endpoint wss://probe.example.com/agent/ws \
  --token aca_xxxxxxxxxxxxxxxxxxxxxxxx
```

安装脚本会：下载二进制 →（存在 .sha256 时）校验 SHA-256 → 写入配置 → 安装并启动 systemd 服务（DynamicUser 沙箱，仅保留 CAP_NET_RAW）。

升级：重新执行同一条安装命令。卸载：`curl -fsSL https://probe.example.com/install.sh | sudo bash -s -- --uninstall`。

### 3. 配置通知

在 **通知渠道** 中添加 Telegram Bot 或 SMTP 邮箱，点击"发送测试消息"确认可用，然后在 **告警规则** 中关联渠道。
没有关联渠道的规则只记录告警，不发送通知。

## 配置示例

### Server：`/etc/acserver/config.yaml`

```yaml
listen: 127.0.0.1:8080          # 前置反代时监听本地
data_dir: /var/lib/acserver
public_url: https://probe.example.com

# allowed_origins:              # 反代改写 Host 头时，额外允许的浏览器来源
#   - panel.example.com

trusted_proxies:                 # 反代 / CDN 回源地址；只有来自这些地址的请求才读取
  - 127.0.0.1/32                 # X-Forwarded-* / CF-Connecting-IP / X-Real-IP

admin:
  username: admin
  password: change-me            # 只在数据库为空、创建第一个管理员时使用

agent:
  report_interval_s: 5
  offline_after: 30s             # 超过该时间没有数据视为离线

probes:                          # Server 自己执行的监控不能访问的网段
  deny_cidrs:                    # 不写时默认屏蔽云厂商元数据地址，[] 表示不限制
    - 169.254.169.254/32

retention:
  raw: 24h                       # 原始精度指标
  minute: 336h                   # 1 分钟聚合，14 天
  results: 2160h                 # 监控结果，90 天（公开状态页 90 天可用率）
  files: 720h                    # 文件统计结果，30 天
  events: 4320h                  # 告警与进程事件，180 天
```

保留时长也可以在面板「设置 → 数据库」里修改，保存后以面板为准，配置文件里的 `retention` 不再生效，直到在面板里点「恢复配置文件的值」。
同一处还可以立即清理过期数据、压缩数据库（`VACUUM`，期间面板和主机上报会等待）。

Server 本身不处理 TLS，请用 Caddy / Nginx 或 CDN 提供 HTTPS。旧配置里的 `trust_proxy: true` 仍然有效，
等同于信任本机和内网地址（`127.0.0.0/8`、`10.0.0.0/8`、`172.16.0.0/12`、`192.168.0.0/16`、`::1`、`fc00::/7`），
建议改成明确的 `trusted_proxies`。

### Agent：`/etc/acagent/config.yaml`

```yaml
server:
  endpoints:
    - wss://probe-direct.example.com/api/agent/ws
    - wss://probe.example.com/agent/ws
  selection: auto                # auto：测速择优；ordered：按顺序优先
  token: aca_xxxxxxxxxxxxxxxxxxxxxxxx

report:
  interval: 5s

collect:
  exclude_interfaces: ["lo", "docker*", "veth*", "br-*"]
  exclude_mountpoints: ["/boot*", "/snap/*"]

probes:
  enabled: true                  # 设为 false 则拒绝 Server 下发的所有探测任务
  deny_cidrs: []                 # 禁止探测的网段，Server 无法覆盖
  max_tasks: 50

buffer:
  max_age: 30m
  max_items: 4000                # 断线期间最多缓存的上报条数

deep:                            # 深入监控，默认全部关闭，Server 无法开启或扩大范围
  files:
    enabled: true
    allow_paths: [/var/log, /var/cache]   # 只能统计这些目录及其子目录
    max_entries: 200000          # 单次统计的条目上限
  processes:
    enabled: true
    include_cmdline: false       # 上报命令行（自动脱敏）
    min_interval: 30s            # Server 请求的上报间隔不会低于该值

plugins:                         # 插件，默认关闭，见 docs/PLUGINS.md
  enabled: false                 # 开启后 Server 可以下发插件包；运行前仍需在本机 acagent plugin trust
```

安装时也可以直接开启：`install.sh ... --deep-files /var/log,/var/cache --deep-processes`。
重新执行安装命令升级时会保留已有的 `deep:` 配置。

## 通过 CDN 部署

- CDN 需开启 WebSocket（Cloudflare 默认开启）。
- Agent 每 25 秒发送应用层心跳，可以穿过 CDN 的空闲连接超时（如 Cloudflare 约 100 秒）。
- 建议给 Agent 同时配置一个直连入口和一个 CDN 入口，`selection: auto` 会自动选择更快的那条，并在故障时切换。
- 在 `trusted_proxies` 中配置 CDN 回源 IP 段，面板才能正确显示 Agent 的真实 IP，登录限速也才能按访客 IP 计数。
- 可以把管理后台和 Agent 入口拆成不同域名，管理后台额外加 IP 白名单。

## 安全

- Agent 无执行面，Server → Agent 消息白名单，探测任务参数校验 + Agent 本地开关
- 每台主机独立 token，Server 只存哈希，可一键重置
- 管理后台：argon2id 密码、登录限速、安全 Cookie、CSRF 防护、CSP
- 通知凭据接口不回显，只读成员不可见
- 尚未实现：TOTP 二次验证、审计日志、通知凭据加密存储（目前以明文保存在 SQLite 中，请保护好数据目录）
- Agent 非 root + systemd 沙箱
- 插件默认关闭，按内容 sha256 在主机本地信任后才运行；插件本身是不受官方审核的第三方程序，没有独立沙箱

完整威胁模型与措施见 [docs/SECURITY.md](docs/SECURITY.md)。发现安全问题请通过 GitHub 私密漏洞报告联系维护者，不要提交公开 Issue。

## 仓库结构

目录布局：

```text
cmd/acagent/        Agent 入口
cmd/acserver/       Server 入口
internal/agent/     采集、探测执行、文件统计与进程监控调度、本地缓冲、传输
internal/server/    网关、实时 Hub、存储、监控调度、文件监控、进程监控、告警、通知、API、认证
internal/probe/     Agent 与 Server 共用的探测实现与参数校验
internal/filescan/  Agent 与 Server 共用的文件统计实现与参数校验
internal/plugin/    Agent 与 Server 共用的插件包格式与校验
examples/plugins/   示例插件
proto/              Protobuf 协议定义
web/                React 前端
deploy/             systemd 单元、Dockerfile、docker-compose、安装脚本
docs/               设计文档
```

## 开发

依赖：Go 1.26+、Node.js 22+、`protoc` 与 `protoc-gen-go`（仅修改协议时需要）。

```bash
make proto        # 生成 Protobuf 代码
make web          # 构建前端（输出到 web/dist，供 go:embed 使用）
make build        # 构建 bin/acserver 与 bin/acagent（CGO_ENABLED=0）
make test         # 运行 Go 测试
make lint         # go vet + Agent 禁用 os/exec 检查 + 前端类型检查
make fmt-check    # 检查 gofmt
```

`scripts/check-agent-imports.sh` 会检查 Agent 的一方代码没有引入 `os/exec` / `plugin`。第三方依赖 gopsutil 的内部包链接了 `os/exec`（少数平台兜底逻辑），ACAgent 自身不会调用。

本地联调：

```bash
go run ./cmd/acserver -config ./dev/server.yaml   # 本地 Server，默认 127.0.0.1:8080
cd web && npm run dev                             # 前端开发服务器 :5173，代理 /api 到 ACSERVER_URL
go run ./cmd/acagent -config ./dev/agent.yaml     # 本地 Agent，endpoint 可用 ws://127.0.0.1:8080/agent/ws
go run ./cmd/acserver passwd -config ./dev/server.yaml admin   # 重置管理员密码
```

配置模板见 `deploy/server.example.yaml`、`deploy/agent.example.yaml`。

前端可以脱离后端运行：`VITE_MOCK=1 npm run dev`，加 `VITE_MOCK_ROLE=viewer` 以只读成员身份查看。
自定义 HTML / JavaScript 只在 acserver 提供的沙箱页面中运行，开发服务器上预览时不会执行。

## 路线图

| 阶段 | 内容 | 状态 |
| --- | --- | --- |
| M0 设计 | 设计文档、协议草案、安全模型 | 完成 |
| M1 骨架 | Agent 采集 + WSS 上报，Server 网关 + 实时 Hub，最简概览页 | 完成 |
| M2 存储与面板 | SQLite、降采样、历史曲线、登录 / TOTP、Agent 管理与一键安装 | 完成（TOTP 未做） |
| M3 可用性监控 | HTTP / TCP / ICMP / DNS / TLS / Push，Server 与 Agent 执行 | 完成 |
| M4 告警通知 | 规则引擎、Telegram / 邮件、维护窗口、月流量 | 规则与通知完成，维护窗口 / 月流量未做 |
| M5 打磨 | 状态页、多入口择优、备用 HTTPS 通道、备份、Docker、文档 | 状态页 / 多入口 / Docker 完成，其余未做 |
| M6 深入监控 | 文件统计、进程白名单与可疑进程、高占用进程，Agent 本地逐项开启 | 完成 |
| M7 插件 | 插件包与本地信任、插件商店、每插件页面 | 完成 |
| v2 | 多地监控仲裁、更多平台、PostgreSQL 存储 | 待定 |

## 文档

| 文档 | 内容 |
| --- | --- |
| [docs/DESIGN.md](docs/DESIGN.md) | 整体设计：目标边界、架构、组件、传输、存储、监控、告警、前端、可靠性、部署、选型、里程碑 |
| [docs/PROTOCOL.md](docs/PROTOCOL.md) | Agent ↔ Server 通信协议与 Protobuf 定义 |
| [docs/SECURITY.md](docs/SECURITY.md) | 威胁模型与安全措施 |
| [docs/PLUGINS.md](docs/PLUGINS.md) | 插件：使用、信任模型、插件包格式与开发 |

## 许可证

暂未确定。开源前会补充 `LICENSE` 文件。
