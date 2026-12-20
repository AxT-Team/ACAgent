<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/acagent-white.svg">
    <img src="docs/assets/acagent-black.svg" alt="ACAgent" width="72">
  </picture>
</p>

<h1 align="center">ACAgent</h1>

<p align="center">
  <b>自托管的服务器探针、可用性监控与状态页。</b><br>
</p>

<p align="center">
  <a href="https://github.com/AxT-Team/ACAgent/actions/workflows/ci.yml"><img src="https://github.com/AxT-Team/ACAgent/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/AxT-Team/ACAgent/releases"><img src="https://img.shields.io/github/v/release/AxT-Team/ACAgent?include_prereleases&label=release" alt="Release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/AxT-Team/ACAgent" alt="License"></a>
  <img src="https://img.shields.io/github/go-mod/go-version/AxT-Team/ACAgent?logo=go&logoColor=white" alt="Go">
  <img src="https://img.shields.io/badge/storage-SQLite-003B57?logo=sqlite&logoColor=white" alt="SQLite">
</p>

<p align="center">
  <a href="#快速开始">快速开始</a> ·
  <a href="docs/DEPLOY.md">部署指南</a> ·
  <a href="docs/SECURITY.md">安全模型</a> ·
  <a href="docs/PLUGINS.md">插件</a> ·
  <a href="README.md">English</a> · <b>简体中文</b>
</p>

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshots/hero-zh-CN-dark.webp">
  <img src="docs/assets/screenshots/hero-zh-CN-light.webp" alt="ACAgent 面板的桌面端和手机端">
</picture>

<br>

- **轻量**：Agent 常驻内存目标低于 20 MB，无 CGO。Server 是内嵌前端和 SQLite 的单个 Go 程序，不需要另装数据库或运行环境。
- **默认安全**：Agent 只做出站连接，没有远程命令、终端、文件管理和远程升级。即使面板被攻破，也无法借它在主机上执行代码。
- **可扩展**：插件可以增加监控项目和页面，配置在面板里用表单填写。插件必须由主机管理员在本机执行 `acagent plugin trust <sha256>` 后才会运行；AxT-Team 签名的官方插件可以执行一次 `acagent plugin trust --official` 统一信任。

## 工作方式

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshots/architecture-zh-CN-dark.webp">
  <img src="docs/assets/screenshots/architecture-zh-CN-light.webp" alt="ACAgent 架构">
</picture>

- **传输**：一条 WSS 长连接加 Protobuf 二进制帧，兼容 CDN 和反向代理
- **上报**：默认每 5 秒一次，打开主机详情页时每秒一次
- **断线缓存**：断线期间 Agent 本地缓存，重连后补发，Server 按序号去重
- **存储**：SQLite（WAL 模式），原始指标自动汇总为分钟数据，保留时长在面板里设置
- **平台**：Linux、Windows、macOS、FreeBSD；Docker 镜像支持 amd64、arm64、arm/v7

## 截图

<table>
  <tr>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshots/host-zh-CN-dark.webp">
        <img src="docs/assets/screenshots/host-zh-CN-light.webp" alt="主机详情">
      </picture>
      <p align="center"><b>主机详情</b> · CPU、内存、磁盘、网络实时曲线和历史</p>
    </td>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshots/monitors-zh-CN-dark.webp">
        <img src="docs/assets/screenshots/monitors-zh-CN-light.webp" alt="可用性监控">
      </picture>
      <p align="center"><b>可用性监控</b> · HTTP、TCP、Ping、DNS、TLS 和心跳</p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshots/status-zh-CN-dark.webp">
        <img src="docs/assets/screenshots/status-zh-CN-light.webp" alt="公开状态页">
      </picture>
      <p align="center"><b>状态页</b> · 每个分组一个，可绑定域名和换主题</p>
    </td>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshots/plugins-zh-CN-dark.webp">
        <img src="docs/assets/screenshots/plugins-zh-CN-light.webp" alt="插件商店">
      </picture>
      <p align="center"><b>插件</b> · 在商店安装，在主机上信任</p>
    </td>
  </tr>
</table>

## 特性

### 主机监控

- CPU、负载、内存与 Swap、各挂载点用量与 IO、网络速率与累计流量、TCP / UDP 连接数、进程数、在线时长、温度
- 按 IP 显示主机所在国家或地区的国旗，使用内置的离线 GeoIP 库，也可以手动指定
- Linux 上以非 root 用户在 systemd 沙箱中运行

### 可用性监控与状态页

- HTTP(S)（状态码、关键字）、TCP、ICMP Ping、DNS、TLS 证书到期、Push 心跳
- 可由 Server 执行，也可指派给某台 Agent 执行，用来探测内网或从特定地区访问
- 连续失败达到重试次数才判定故障
- 每个分组一个公开状态页，可绑定独立域名；9 套预设主题，支持在沙箱中运行的自定义 CSS、HTML 和 JavaScript

### 深入监控（默认关闭）

- 文件统计：目录大小、文件数、增长速度和最大的文件；只读元数据，只能统计主机本地允许的目录
- 进程监控：自动建立白名单，记录新程序、从临时目录运行的程序、可执行文件已删除的程序和持续高占用的进程
- 只能在主机本地开启，Server 无法替主机开启或扩大范围

### 告警

- 主机离线、CPU / 内存 / 磁盘 / 负载阈值、监控故障与恢复、证书将过期、文件超限、可疑进程、进程高占用
- 规则可作用于全部或单个主机 / 监控，条件持续满足一段时间才触发
- Telegram、邮件（SMTP）、企业微信、钉钉、飞书 / Lark 机器人、Webhook（可选 HMAC 签名、自定义请求头和请求体模板），发送失败自动重试

### 插件

- 在面板的插件商店安装社区插件，每个插件可以有自己的页面
- 面板只负责下发插件包。插件按包内容的 SHA-256 标识，必须由主机管理员在本机信任后才会运行
- 插件页面在沙箱中运行，只能读取监控数据，不能修改任何东西，也读不到凭据、API Key 和账户信息

### 面板

- 管理员和只读成员两种权限组，API Key 继承创建者的权限
- 数据保留时长可调，可手动清理过期数据和压缩数据库
- 桌面和手机布局，明暗两种配色，简体中文和 English

## 快速开始

### 1. 部署 Server

**Docker**

```bash
docker run -d --name acserver --restart unless-stopped \
  -p 8080:8080 -v acserver-data:/data \
  ghcr.io/axt-team/acserver:latest

docker logs acserver   # 首次启动时打印随机生成的 admin 密码
docker exec acserver acserver passwd admin   # 随时生成并打印新的随机密码
```

也可以用 [`deploy/docker-compose.yml`](deploy/docker-compose.yml)：`docker compose -f deploy/docker-compose.yml up -d`。

**二进制**

Linux（systemd、OpenRC）和 macOS 上用安装脚本注册服务，首次安装会打印 admin 密码：

```bash
curl -fsSL https://raw.githubusercontent.com/AxT-Team/ACAgent/main/install.sh | sudo sh -s -- server \
  --public-url https://probe.example.com
```

之后用 `server upgrade` 更新、`server uninstall` 卸载。手动安装用的压缩包在
[Releases](https://github.com/AxT-Team/ACAgent/releases)。

Server 本身不处理 TLS。用 Caddy、Nginx 或 CDN 为它提供 HTTPS，然后打开面板登录。
反向代理、CDN 和完整配置见 [部署指南](docs/DEPLOY.md)。

### 2. 安装 Agent

在面板 **主机 → 添加主机** 生成安装命令，在目标服务器上执行：

```bash
curl -fsSL https://probe.example.com/install.sh | sudo sh -s -- \
  --endpoint wss://probe.example.com/agent/ws \
  --token aca_xxxxxxxxxxxxxxxxxxxxxxxx
```

脚本支持 Linux（systemd、OpenRC）和 macOS（launchd），会下载 Agent、校验 SHA-256、写入配置并启动服务。
更新和卸载用同一个脚本，Agent 和 Server 写法一样：

```bash
curl -fsSL https://probe.example.com/install.sh | sudo sh -s -- upgrade
curl -fsSL https://probe.example.com/install.sh | sudo sh -s -- uninstall          # 加 --purge 删除配置和数据
```

没有面板或面板已删除时，直接用仓库里的脚本，不带参数运行会显示菜单：

```bash
curl -fsSL https://raw.githubusercontent.com/AxT-Team/ACAgent/main/install.sh -o install.sh && sudo sh install.sh
```

GitHub 连不上或太慢时（比如国内机器），脚本会自动改用公共 GitHub 代理下载，`--mirror none|<代理地址>` 可以改这个行为。
如果 `raw.githubusercontent.com` 本身打不开，在地址前加上 `https://hk.gh-proxy.com/`。详见 [部署指南](docs/DEPLOY.md)。

主机详情页的 **更新与卸载** 按钮会按主机的系统给出这些命令。各平台（含 Docker、FreeBSD）的完整说明见
[安装、更新与卸载](docs/DEPLOY.md#安装更新与卸载)。

Windows 在同一个弹窗里把系统选为 Windows，在以管理员身份打开的 PowerShell 中执行生成的命令，Agent 会注册为 Windows 服务：

```powershell
& ([scriptblock]::Create((irm https://probe.example.com/install.ps1))) `
  -Endpoint 'wss://probe.example.com/agent/ws' `
  -Token 'aca_xxxxxxxxxxxxxxxxxxxxxxxx'
```

### 3. 配置告警

在 **通知渠道** 添加 Telegram、邮件、企业微信、钉钉、飞书或 Webhook 并发送测试消息，然后在 **告警规则** 中关联渠道。

## 支持的平台

| 程序 | 平台 |
| --- | --- |
| `acserver` | Linux（amd64、arm64、armv7、386）、Windows、macOS、FreeBSD；Docker 镜像支持 linux/amd64、arm64、arm/v7 |
| `acagent` | 一键安装脚本支持 Linux（amd64、arm64、armv7、386）和 Windows（amd64、arm64）；macOS、FreeBSD 提供二进制，需手动运行 |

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

Server 内置了 [DB-IP](https://db-ip.com) 的 IP to Country Lite 数据库，以
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 授权。
