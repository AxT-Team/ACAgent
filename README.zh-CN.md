<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/acagent-white.svg">
    <img src="docs/assets/acagent-black.svg" alt="ACAgent" width="96">
  </picture>
</p>

<h1 align="center">ACAgent</h1>

<p align="center">轻量、自托管的服务器探针与可用性监控</p>

<p align="center"><a href="README.md">English</a> · <b>简体中文</b></p>

<p align="center">
  <a href="https://github.com/AxT-Team/ACAgent/actions/workflows/ci.yml"><img src="https://github.com/AxT-Team/ACAgent/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/AxT-Team/ACAgent/releases"><img src="https://img.shields.io/github/v/release/AxT-Team/ACAgent?include_prereleases" alt="Release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/AxT-Team/ACAgent" alt="License"></a>
</p>

ACAgent 把主机监控（CPU、内存、磁盘、网络、负载）和可用性监控（HTTP、TCP、Ping、DNS、TLS 证书、心跳）
放在同一个面板里。Server 是一个内嵌前端和 SQLite 的单文件程序，Agent 是一个只做出站连接的单文件程序。

**Agent 没有远程执行能力**：没有远程命令、终端、文件管理和远程升级。即使面板被攻破，
也无法借它在任何一台主机上执行代码。

## 特性

**主机监控**

- CPU、负载、内存与 Swap、各挂载点用量与 IO、网络速率与累计流量、TCP / UDP 连接数、进程数、在线时长、温度
- 默认每 5 秒上报；打开主机详情页时临时提速到每秒一次
- Agent 常驻内存目标低于 20 MB，无 CGO，Linux 上以非 root 的 systemd 沙箱运行

**可用性监控**

- HTTP(S)（状态码、关键字）、TCP、ICMP Ping、DNS、TLS 证书到期、Push 心跳
- 可由 Server 执行，也可指派给某台 Agent 执行，用来探测内网或从特定地区访问
- 连续失败达到重试次数才判定故障
- 公开状态页：每个分组一个，可绑定独立域名；9 套预设主题，支持自定义 CSS、HTML 和 JavaScript（在沙箱中运行）

**深入监控（可选，默认关闭）**

- 文件统计：目录大小、文件数、增长速度和最大的文件，只读元数据，只能统计主机本地允许的目录
- 进程监控：自动建立白名单，记录新程序、从临时目录运行的程序、可执行文件已删除的程序和持续高占用的进程
- 只能在主机本地开启，Server 无法替主机开启或扩大范围

**告警与通知**

- 主机离线、CPU / 内存 / 磁盘 / 负载阈值、监控故障与恢复、证书将过期、文件超限、可疑进程、进程高占用
- 规则可作用于全部或单个主机 / 监控，条件持续满足一段时间才触发
- Telegram、邮件（SMTP）、Webhook（可选 HMAC 签名），发送失败自动重试

**插件**

- 社区插件扩展监控项目（例如 Docker 容器、接口用量），在面板的插件商店安装，每个插件可以有自己的页面
- 面板只能把插件包发给主机；插件按内容的 SHA-256 标识，必须由主机管理员在本机执行
  `acagent plugin trust <sha256>` 后才会运行
- 插件页面在沙箱中运行，只能读取监控数据，不能修改面板，也读不到凭据、API Key 和账户信息

**面板**

- 管理员和只读成员两种权限组，API Key 继承创建者的权限
- 数据保留时长可在面板里调整，可手动清理过期数据和压缩数据库
- 桌面和手机都可使用，支持明暗两种配色
- 界面支持简体中文和英文，告警通知的语言可单独设置

**传输**

- 一条 WSS 长连接加 Protobuf 二进制帧，Agent 只需要出站访问 443 端口
- 兼容 CDN 和反向代理；可配置多个入口，按延迟择优，故障时自动切换
- 断线期间本地缓存，重连后补发，Server 按序号去重

## 快速开始

### 1. 部署 Server

**Docker**

```bash
docker run -d --name acserver --restart unless-stopped \
  -p 8080:8080 -v acserver-data:/data \
  ghcr.io/axt-team/acserver:latest

docker logs acserver   # 首次启动时打印随机生成的 admin 密码
```

也可以用 [`deploy/docker-compose.yml`](deploy/docker-compose.yml)：`docker compose -f deploy/docker-compose.yml up -d`。

**二进制**

从 [Releases](https://github.com/AxT-Team/ACAgent/releases) 下载 `acserver_<版本>_linux_<架构>.tar.gz`：

```bash
tar xzf acserver_*_linux_amd64.tar.gz && cd acserver_*_linux_amd64
sudo install -m 0755 acserver /usr/local/bin/acserver
sudo install -d /etc/acserver
sudo cp config.example.yaml /etc/acserver/config.yaml   # 修改 public_url 和 admin.password
sudo cp acserver.service /etc/systemd/system/
sudo systemctl enable --now acserver
```

Server 本身不处理 TLS。用 Caddy、Nginx 或 CDN 为它提供 HTTPS，然后打开面板登录。
反向代理、CDN 和完整配置见 [部署指南](docs/DEPLOY.md)。

### 2. 安装 Agent

在面板 **主机 → 添加主机** 生成安装命令，在目标服务器上执行：

```bash
curl -fsSL https://probe.example.com/install.sh | sudo bash -s -- \
  --endpoint wss://probe.example.com/agent/ws \
  --token aca_xxxxxxxxxxxxxxxxxxxxxxxx
```

脚本会下载 Agent、校验 SHA-256、写入配置并启动 systemd 服务。升级时重新执行同一条命令，
卸载时执行 `curl -fsSL https://probe.example.com/install.sh | sudo bash -s -- --uninstall`。

### 3. 配置告警

在 **通知渠道** 添加 Telegram、邮件或 Webhook 并发送测试消息，然后在 **告警规则** 中关联渠道。

## 支持的平台

| 程序 | 平台 |
| --- | --- |
| `acserver` | Linux（amd64、arm64、armv7、386）、Windows、macOS、FreeBSD；Docker 镜像支持 linux/amd64、arm64、arm/v7 |
| `acagent` | 一键安装脚本支持 Linux（amd64、arm64、armv7、386）；Windows、macOS、FreeBSD 提供二进制，需手动运行 |

每个 Release 都附带 `SHA256SUMS`。

## 文档

| 文档 | 内容 |
| --- | --- |
| [部署指南](docs/DEPLOY.md) | Server 与 Agent 的安装、配置、反向代理、CDN、数据维护、备份与升级 |
| [架构](docs/ARCHITECTURE.md) | 组件、数据流、存储、监控与告警的工作方式 |
| [通信协议](docs/PROTOCOL.md) | Agent 与 Server 之间的消息与投递规则 |
| [安全模型](docs/SECURITY.md) | 威胁模型、Agent 的约束、面板与状态页的防护 |
| [插件](docs/PLUGINS.md) | 使用插件、信任模型、开发与发布插件 |
| [参与开发](CONTRIBUTING.md) | 本地开发、构建与提交规范 |

## 安全问题

请不要在公开 Issue 中报告安全漏洞，使用 GitHub 的 [私密漏洞报告](https://github.com/AxT-Team/ACAgent/security/advisories/new)。
详见 [安全模型](docs/SECURITY.md#10-漏洞报告)。

## 许可证

ACAgent 基于 [Apache License 2.0](LICENSE) 开源。
