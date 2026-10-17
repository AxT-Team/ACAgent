# ACAgent

轻量、自托管的服务器探针与可用性监控系统。

ACAgent 把 **主机探针**（类似 Nezha Agent：CPU / 内存 / 磁盘 / 网络 / 负载实时监控）和
**可用性监控**（类似 Uptime Kuma：HTTP / TCP / Ping / DNS / TLS 证书探测）合在一起，
面向 10～20 台服务器的中小规模场景，后端使用 Go，前端使用 React。

> **项目状态：设计阶段。** 当前仓库包含设计文档，代码按 [里程碑](#路线图) 逐步实现。
> 当前为 MVP（M1–M4 主体已实现），接口和配置在 1.0 前可能调整。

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
- 可选公开状态页（只读、脱敏）

**告警通知**

- 主机离线、指标阈值、月流量、监控故障 / 恢复、证书将过期、主机重启
- 告警状态机（PENDING → FIRING → RESOLVED），合并突发告警，避免刷屏
- 通知渠道：**Telegram**、**邮件（SMTP）**；带发件箱和失败重试

**传输**

- Agent 只做出站连接，单条 **WSS（443）长连接 + Protobuf** 二进制帧
- 兼容 CDN 与反向代理；支持配置多个入口（直连 + CDN），自动测速择优、故障切换
- 序列号 + 确认机制，断线期间本地缓冲，重连补发、服务端幂等去重

**部署**

- Server 单二进制（内嵌前端与 SQLite），也提供 Docker 镜像
- Agent 一键安装脚本 + systemd，非 root 运行

## 设计原则：没有远程执行

Nezha 等探针的 Agent 自带远程命令、Web 终端、文件管理和远程升级，面板一旦出现漏洞，
所有服务器都会被一起控制。ACAgent 从设计上去掉这一整块能力：

- Agent **不包含**任何命令执行、终端、文件管理、脚本、插件、自我更新代码，CI 用 lint 规则禁止 Agent 引入 `os/exec` 等包。
- Server → Agent 只有 5 种固定结构的消息（配置、确认、探测任务列表、上报间隔、心跳），没有"执行"类消息。
- 探测任务只有固定的几种类型，参数严格校验；Agent 本地可以关闭探测或禁止探测某些网段，Server 无法覆盖。
- Agent 以非 root 用户运行，并启用 systemd 沙箱加固。

**目标：即使 Server 被完全攻破，也无法在任何一台 Agent 上执行代码。** 详见 [docs/SECURITY.md](docs/SECURITY.md)。

## 不做什么

- 远程命令 / Web 终端 / 文件管理 / 面板远程升级 Agent
- SSO / OAuth / LDAP（只有本地账号 + 可选 TOTP）
- Nezha 协议兼容、多租户
- Telegram 和邮件以外的通知渠道（保留扩展接口）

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
    N["Telegram / SMTP"]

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
# 下载对应架构的 release 并解压后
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
# 推送到 main 或打 v* tag 后，GitHub Actions 会构建 linux/amd64 + linux/arm64 镜像
docker pull ghcr.io/axt-team/acserver:latest
docker run -d --name acserver \
  -p 8080:8080 \
  -v acserver-data:/data \
  ghcr.io/axt-team/acserver:latest
# 首次启动会在日志中打印随机生成的 admin 密码：docker logs acserver

# 自定义配置：挂载到 /etc/acserver/config.yaml（需保持 listen: ":8080"、data_dir: "/data"）
#   -v /opt/acserver/config.yaml:/etc/acserver/config.yaml:ro
# 容器以 uid 10001 运行，若数据目录用宿主机路径挂载，需先 chown -R 10001:10001 该目录

# 本地构建
docker build -f deploy/Dockerfile -t acserver .
```

每次 CI 运行（push / PR / 手动触发）都会把 Linux 版 `acserver`（amd64、arm64）上传为工件，
可在 Actions 运行详情页底部的 Artifacts 中下载。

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

## 配置示例

### Server：`/etc/acserver/config.yaml`

```yaml
listen: 127.0.0.1:8080          # 前置反代时监听本地
data_dir: /var/lib/acserver
public_url: https://probe.example.com

tls:                             # 不使用反代时可直接配置证书
  enabled: false
  cert_file: ""
  key_file: ""

trusted_proxies:                 # 只有来自这些地址的请求才信任 X-Forwarded-For / CF-Connecting-IP
  - 127.0.0.1/32

retention:
  metrics_raw: 24h
  metrics_1m: 336h               # 14 天
  metrics_1h: 8760h              # 365 天
  monitor_results: 2160h         # 90 天（公开状态页 90 天可用率）

backup:
  enabled: true
  interval: 24h
  keep: 7

status_page:
  enabled: false
```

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
  max_size: 8MB
```

## 通过 CDN 部署

- CDN 需开启 WebSocket（Cloudflare 默认开启）。
- Agent 每 25 秒发送应用层心跳，可以穿过 CDN 的空闲连接超时（如 Cloudflare 约 100 秒）。
- 建议给 Agent 同时配置一个直连入口和一个 CDN 入口，`selection: auto` 会自动选择更快的那条，并在故障时切换。
- 在 `trusted_proxies` 中配置 CDN 回源 IP 段，面板才能正确显示 Agent 的真实 IP。
- 可以把管理后台和 Agent 入口拆成不同域名，管理后台额外加 IP 白名单。

## 安全

- Agent 无执行面，Server → Agent 消息白名单，探测任务参数校验 + Agent 本地开关
- 每台主机独立 token，Server 只存哈希，可一键重置
- 管理后台：argon2id 密码、可选 TOTP、登录限速、安全 Cookie、CSRF 防护、CSP、审计日志
- 通知凭据加密存储、接口不回显
- Agent 非 root + systemd 沙箱

完整威胁模型与措施见 [docs/SECURITY.md](docs/SECURITY.md)。发现安全问题请通过 GitHub 私密漏洞报告联系维护者，不要提交公开 Issue。

## 仓库结构

目录布局：

```text
cmd/acagent/        Agent 入口
cmd/acserver/       Server 入口
internal/agent/     采集、探测执行、本地缓冲、传输
internal/server/    网关、实时 Hub、存储、监控调度、告警、通知、API、认证
internal/probe/     Agent 与 Server 共用的探测实现与参数校验
proto/              Protobuf 协议定义
web/                React 前端
deploy/             systemd 单元、Dockerfile、安装脚本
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

## 路线图

| 阶段 | 内容 | 状态 |
| --- | --- | --- |
| M0 设计 | 设计文档、协议草案、安全模型 | 完成 |
| M1 骨架 | Agent 采集 + WSS 上报，Server 网关 + 实时 Hub，最简概览页 | 完成 |
| M2 存储与面板 | SQLite、降采样、历史曲线、登录 / TOTP、Agent 管理与一键安装 | 完成（TOTP 未做） |
| M3 可用性监控 | HTTP / TCP / ICMP / DNS / TLS / Push，Server 与 Agent 执行 | 完成 |
| M4 告警通知 | 规则引擎、Telegram / 邮件、维护窗口、月流量 | 规则与通知完成，维护窗口 / 月流量未做 |
| M5 打磨 | 状态页、多入口择优、备用 HTTPS 通道、备份、Docker、文档 | 状态页 / 多入口 / Docker 完成，其余未做 |
| v2 | 多地监控仲裁、更多平台、PostgreSQL 存储 | 待定 |

## 文档

| 文档 | 内容 |
| --- | --- |
| [docs/DESIGN.md](docs/DESIGN.md) | 整体设计：目标边界、架构、组件、传输、存储、监控、告警、前端、可靠性、部署、选型、里程碑 |
| [docs/PROTOCOL.md](docs/PROTOCOL.md) | Agent ↔ Server 通信协议与 Protobuf 定义 |
| [docs/SECURITY.md](docs/SECURITY.md) | 威胁模型与安全措施 |

## 许可证

暂未确定。开源前会补充 `LICENSE` 文件。
