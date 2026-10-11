# ACAgent 安全模型

> 定位：内部使用的轻量探针，**不追求高安全等级**，但必须保证不会出现远程代码执行 / 远程终端类漏洞。
> 本文说明威胁模型、核心防线和具体措施。

## 1. 背景

Nezha 等探针的 Agent 内置了远程命令、Web 终端、文件管理、远程升级等能力。一旦面板出现漏洞
（或凭据泄露），攻击者就能通过面板在**所有** Agent 上以高权限执行任意命令，造成"一处被破、全线沦陷"。

ACAgent 的核心原则：**即使 Server 被完全攻破，攻击者也无法在任何一台 Agent 上执行代码。**

## 2. 威胁模型

| 资产 | 威胁 | 应对 |
| --- | --- | --- |
| 被监控服务器 | 通过面板 / Agent 在主机上执行命令 | Agent 不具备执行能力（§3） |
| 管理后台 | 弱口令、撞库、会话劫持、CSRF | argon2id、TOTP、登录限速、安全 Cookie、CSRF 防护（§5） |
| Agent token | 泄露后冒充主机上报假数据 | 每主机独立 token、仅存哈希、可一键重置（§4） |
| 通知凭据 | Bot Token / SMTP 密码泄露 | 加密存储、接口不回显（§6） |
| 监控数据 | 状态页泄露内网信息 | 状态页只读、显式勾选公开、脱敏（§7） |
| 内网 | 利用 Agent 做 SSRF 探测内网 | Agent 本地开关和网段黑名单（§3.3） |

**不在范围内**：主机本身被 root 入侵后对 Agent 的篡改、CDN 服务商作恶、物理攻击。

## 3. 核心防线：Agent 无执行面

### 3.1 代码层面

- Agent 不实现任何命令执行、终端、文件读写（除自身配置与状态文件）、自我更新功能。
- Agent 相关包（`cmd/acagent`、`internal/agent/...`、`internal/probe`）禁止导入：
  - `os/exec`
  - `syscall` 中的 `Exec` / `ForkExec`
  - `plugin`
  - 任何脚本解释器（Lua、JS、Starlark 等）
- 通过 `golangci-lint` 的 `depguard` 规则和 CI 中的额外检查脚本（扫描编译后的依赖列表）强制执行，
  违反即构建失败。

### 3.2 协议层面

- Server → Agent 只有 `HelloAck`、`Ack`、`TaskSync`、`SetReportInterval`、`Pong` 五种消息，
  全部为固定字段的结构化数据（见 [PROTOCOL.md](./PROTOCOL.md)）。
- Agent 对未知消息类型直接丢弃。
- 所有数值字段在 Agent 侧做范围校验（例如上报间隔 1～60 秒、超时 1～30 秒、ICMP 包数 1～10）。

### 3.3 探测任务

探测任务是 Server 能让 Agent "做事" 的唯一途径，因此单独约束：

- 只支持 `http`、`tcp`、`icmp`、`dns`、`tls` 五种固定类型，由 Go 代码实现，不支持脚本。
- HTTP 只允许 `http` / `https` 协议，重定向最多 5 次且同样限制协议；响应体最多读取 64 KB 且只用于关键字匹配，
  不回传给 Server。
- 错误信息截断到 256 字节回传。
- Agent 本地配置可控制：

  ```yaml
  probes:
    enabled: true                 # false 则拒绝所有探测任务
    deny_cidrs:                   # 禁止探测的网段（解析后的 IP 命中即拒绝）
      - 169.254.0.0/16
      - 10.0.0.0/8
    max_tasks: 50
  ```

  这些设置只能在主机本地修改，Server 无法覆盖。

**残余风险**：Server 被攻破后，攻击者可以让 Agent 对其可达的地址发起 HTTP/TCP/DNS/ICMP 请求（类似 SSRF），
但拿不到响应内容，也无法执行代码。对此敏感的主机可以设置 `probes.enabled: false`。

### 3.4 运行权限

Agent 以独立的非 root 系统用户 `acagent` 运行，systemd 单元示例：

```ini
[Service]
User=acagent
Group=acagent
ExecStart=/usr/local/bin/acagent --config /etc/acagent/config.yaml
Restart=always
RestartSec=5

NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
PrivateDevices=true
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
RestrictSUIDSGID=true
LockPersonality=true
MemoryDenyWriteExecute=true
ReadWritePaths=/var/lib/acagent
CapabilityBoundingSet=CAP_NET_RAW
AmbientCapabilities=CAP_NET_RAW
```

不需要 ICMP 探测时可以去掉 `CAP_NET_RAW`（或使用 Linux 的非特权 ping，配置 `net.ipv4.ping_group_range`）。
即使 Agent 自身存在内存安全以外的逻辑漏洞，攻击面也被限制在一个无特权、文件系统只读的进程内。

## 4. Agent 鉴权

- 管理员在面板上新增主机时生成 token：32 字节随机数，格式 `aca_<base64url>`，只在创建时显示一次。
- Server 只存储 token 的 SHA-256 哈希（高熵随机值无需慢哈希），比较使用常量时间比较。
- token 通过 HTTPS / WSS 的 `Authorization` 头传输，不出现在 URL 中，避免被 CDN / 代理日志记录。
- Agent 本地配置文件权限 `0600`，属主 `acagent`。
- 面板支持重置 token（旧 token 立即失效并断开连接）和禁用主机。
- 同一 token 同时只允许一个连接，新连接会踢掉旧连接并记录审计日志（可用于发现 token 被盗用）。

## 5. 管理后台

| 项 | 措施 |
| --- | --- |
| 账号 | 本地账号，无 SSO；首次通过命令行 `acserver admin create` 创建，Web 端不存在"初始化"接口 |
| 密码 | argon2id 哈希，最小长度 10 |
| 二次验证 | 可选 TOTP（RFC 6238），建议开启 |
| 登录保护 | 按 IP 和用户名双维度限速，连续失败后指数延迟 |
| 会话 | 随机 session token，Cookie 设置 `HttpOnly`、`Secure`、`SameSite=Strict`，服务端存哈希，可在设置页查看和注销所有会话 |
| CSRF | `SameSite=Strict` + 所有写请求必须带 `X-Requested-With` 自定义头并校验 `Origin` |
| XSS | React 默认转义；不使用 `dangerouslySetInnerHTML`；设置 CSP `default-src 'self'` |
| 安全响应头 | `Content-Security-Policy`、`X-Content-Type-Options: nosniff`、`Referrer-Policy: same-origin`、`X-Frame-Options: DENY` |
| 审计 | 登录、配置变更、token 重置、通知渠道修改等写入审计日志 |
| 来源 IP | 仅在请求来自 `trusted_proxies` 时才信任 `X-Forwarded-For` / `CF-Connecting-IP` |

## 6. 敏感配置

- Telegram Bot Token、SMTP 密码等使用 Server 主密钥（AES-256-GCM）加密后存入数据库；
  主密钥首次启动时生成，保存在数据目录下的 `master.key`（权限 `0600`），也可以通过环境变量提供。
- API 返回这些字段时只返回是否已设置，不回显明文；修改时留空表示不变。
- 日志中不打印 token、密码、Cookie。

## 7. 状态页

- 默认关闭；开启后只展示显式标记为 `public` 的监控项和主机。
- 只展示名称、状态、可用率、延迟；不展示 IP、URL、端口、错误详情、主机配置。
- 独立只读接口，带缓存和限速。

## 8. 输入与资源限制

- WebSocket 单帧上限 1 MB，每 Agent 消息速率限制，超限断开。
- REST API 请求体上限 1 MB；所有参数做类型、长度、范围校验。
- Telegram 消息中的动态内容做 HTML 转义；邮件头部过滤 CR/LF，防止头部注入。
- SQL 全部使用参数化查询。

## 9. 供应链与发布

- 依赖尽量少，并在 `go.mod` 中锁定版本；CI 运行 `govulncheck` 和 `npm audit`（仅提示）。
- Release 产物附带 `SHA256SUMS`，安装脚本强制校验。
- 后续开源时可增加签名（如 cosign / minisign），安装脚本校验签名。

## 10. 漏洞报告

项目开源后，如发现安全问题，请不要直接提交公开 Issue，而是通过 GitHub 的 Private Vulnerability Reporting
或邮件联系维护者。
