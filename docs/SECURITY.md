# ACAgent 安全模型

本文说明 ACAgent 的威胁模型、核心防线和具体措施。ACAgent 不追求高安全等级的设计（例如双向签名协议、
硬件密钥），但保证 Agent 上不存在远程代码执行、远程终端这类能力。

## 1. 背景

很多探针的 Agent 内置了远程命令、Web 终端、文件管理、远程升级等能力。一旦面板出现漏洞
（或凭据泄露），攻击者就能通过面板在**所有** Agent 上以高权限执行任意命令，造成"一处被破、全线沦陷"。

ACAgent 的核心原则：**即使 Server 被完全攻破，攻击者也无法在任何一台 Agent 上执行代码。**

## 2. 威胁模型

| 资产 | 威胁 | 应对 |
| --- | --- | --- |
| 被监控服务器 | 通过面板 / Agent 在主机上执行命令 | Agent 不具备执行能力（§3） |
| 管理后台 | 弱口令、撞库、会话劫持、CSRF | argon2id、登录限速、安全 Cookie、CSRF 防护（§5） |
| Agent token | 泄露后冒充主机上报假数据 | 每主机独立 token、仅存哈希、可一键重置（§4） |
| 通知凭据 | Bot Token / SMTP 密码泄露 | 接口不回显、只读成员不可见；数据目录需按机密保管（§6） |
| 监控数据 | 状态页泄露内网信息 | 状态页只读、显式勾选公开、脱敏（§7） |
| 内网 | 利用 Agent 做 SSRF 探测内网 | Agent 本地开关和网段黑名单（§3.3） |
| 主机文件 / 进程信息 | 通过深入监控枚举文件、窥探进程参数 | 默认关闭、本地逐项开启、目录白名单、只读元数据、命令行默认不上报并脱敏（§3.4） |

**不在范围内**：主机本身被 root 入侵后对 Agent 的篡改、CDN 服务商作恶、物理攻击。

## 3. 核心防线：Agent 无执行面

### 3.1 代码层面

- Agent 不实现任何命令执行、终端、文件内容读写（除自身配置与状态文件）、自我更新功能。
  可选的文件统计只调用 `readdir` / `lstat` 读取元数据，从不打开文件内容；进程监控只读取进程信息，
  没有发送信号或结束进程的代码。
- 唯一的例外是插件模块（`internal/agent/plugins`，见 3.6）：它可以启动子进程，默认关闭，
  并且只运行主机管理员在本机信任过的插件包。
- Agent 相关包（`cmd/acagent`、`internal/agent/...`、`internal/probe`）禁止导入（`os/exec` 只允许插件模块使用）：
  - `os/exec`
  - `syscall` 中的 `Exec` / `ForkExec`
  - `plugin`
  - 任何脚本解释器（Lua、JS、Starlark 等）
- CI 中的 [`scripts/check-agent-imports.sh`](../scripts/check-agent-imports.sh) 用 `go list -deps` 检查 Agent
  一方代码的全部导入，出现 `os/exec`、`plugin`、`syscall/js`（插件模块的 `os/exec` 除外）即失败。
  第三方依赖 gopsutil 的内部包为少数平台的兜底逻辑链接了 `os/exec`，ACAgent 自身的代码不调用它。

### 3.2 协议层面

- Server → Agent 只有 `HelloAck`、`Ack`、`TaskSync`、`SetReportInterval`、`Pong` 五种消息，
  全部为固定字段的结构化数据（见 [PROTOCOL.md](./PROTOCOL.md)）。
- Agent 对未知消息类型直接丢弃。
- 所有数值字段在 Agent 侧做范围校验（例如上报间隔 1～60 秒、超时 1～30 秒、ICMP 包数 1～10）。
- 文件统计任务（`TaskSync.file_tasks`）和进程上报间隔（`TaskSync.process_watch`）同样是纯数据，
  没有新增下行消息类型。
- 插件列表（`TaskSync.plugins`）也是纯数据：插件包的 sha256、名称、大小和一段配置。
  它本身不会让 Agent 运行任何东西（见 3.6）。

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

由 Server 执行的监控同样经过网段黑名单，配置在 Server 的 `probes.deny_cidrs`。不配置时默认拦截各家云的
实例元数据地址（`169.254.169.254`、`169.254.170.2`、`169.254.0.23`、`100.100.100.200`、`fd00:ec2::254`），
避免管理员账户或 API Key 泄露后，被人借关键字检查逐位试探云主机的临时凭据；写成 `[]` 表示不限制。

删除主机时，由它执行的监控会被暂停而不是改由 Server 执行：这些目标往往只在该主机所在网络可达，
悄悄换成 Server 去探测会改变监控的含义，也会让 Server 去访问原本不该访问的地址。

### 3.4 深入监控（文件统计、进程监控）

这两项让 Server 能看到主机内部更多信息，因此单独约束：

- **默认关闭，本地逐项开启**。只有 Agent 配置里写了 `deep.files.enabled: true` / `deep.processes.enabled: true`
  才会工作，Server 无法开启；关闭时文件任务一律以 `rejected_by_agent` 拒绝，进程列表不会上报。
- **文件统计只在白名单目录内**：任务路径必须位于本地 `deep.files.allow_paths` 之内（逐级比较，`/var/log2`
  不算在 `/var/log` 内），并通过 Go 的 `os.Root` 打开，`..`、符号链接都无法离开该目录；遍历时跳过符号链接、
  不跨越挂载点。Server 侧再拒绝相对路径、含 `..` 的路径和 UNC 路径（避免 Windows 主机去连接远程共享）。
- **主机侧黑名单**：`deep.files.deny_paths` 中的路径及其子路径始终跳过，任务路径落在其中时直接拒绝，面板无法覆盖。
  面板上每个文件监控项的“排除”规则（名称通配符或路径）只能进一步缩小范围。
- **只读元数据**：只统计大小、数量、修改时间和最大的若干文件名，不读取、不回传任何文件内容，也不能删除文件。
  文件名统一转为合法 UTF-8、去掉控制字符并截断；错误只回传固定的错误代码，不回传系统错误原文。
- **资源上限**：每次统计有条目上限（默认 20 万，本地可调，最多 200 万）和 1～60 秒超时，统计间隔至少 60 秒，
  同一时间只运行一个统计任务，大目录分批读取，内存占用有上界。
- **进程监控只读**：只上报进程名、可执行文件路径、用户、CPU、内存、PID 和父进程名，按程序合并；
  命令行需要本地单独开启 `include_cmdline`，开启后对 `--password=`、`--token`、`DB_PASSWORD=`、URL 中的
  `user:pass@` 等形式自动打码（尽力而为）。上报间隔由 Server 请求，但不会低于本地 `min_interval`（默认 30 秒）。
- **以非 root 运行时的限制**：读取其他用户进程的可执行文件路径需要 ptrace 权限，Agent 不申请该权限，
  此时退而使用绝对路径形式的 `argv[0]`（可被伪造）。需要更可靠的可执行文件路径时，应在主机上用专门的 HIDS。

**残余风险**：Server 被攻破后，攻击者可以知道白名单目录下的文件名和大小、开启了进程监控的主机上运行了哪些程序；
仍然无法读取文件内容、无法写入或删除文件、无法影响任何进程，也无法在 Agent 上执行代码。

### 3.5 运行权限

Agent 以 systemd 动态分配的非 root 用户运行，随附的单元（[`deploy/acagent.service`](../deploy/acagent.service)）：

```ini
[Service]
ExecStart=/usr/local/bin/acagent -config /etc/acagent/config.yaml
Restart=always
RestartSec=5
DynamicUser=yes
StateDirectory=acagent
AmbientCapabilities=CAP_NET_RAW
CapabilityBoundingSet=CAP_NET_RAW
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=read-only
PrivateTmp=yes
PrivateDevices=yes
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectControlGroups=yes
RestrictNamespaces=yes
LockPersonality=yes
MemoryDenyWriteExecute=yes
SystemCallArchitectures=native
MemoryMax=128M
```

`StateDirectory` 提供唯一可写的目录 `/var/lib/acagent`，只在开启插件时用于保存插件包和插件数据。

不需要 ICMP 探测时可以去掉 `CAP_NET_RAW`（或使用 Linux 的非特权 ping，配置 `net.ipv4.ping_group_range`）。
深入监控不需要额外权限：文件统计只能看到该用户可读的目录，`PrivateTmp` 下 Agent 看到的是自己的空 `/tmp`。
即使 Agent 自身存在内存安全以外的逻辑漏洞，攻击面也被限制在一个无特权、文件系统只读的进程内。

### 3.6 插件

插件是对"Agent 无执行面"的一个明确的、需要主机本地同意的例外。完整说明见 [PLUGINS.md](./PLUGINS.md)。

**保证的是什么**

- `plugins.enabled` 默认 `false`。关闭时 Agent 忽略下发的插件，不下载、不运行。
- 插件 ID 是插件包（zip）全部字节的 sha256。Agent 下载后重新计算，不一致就丢弃；每次启动插件前
  还会对磁盘上的包再算一次，并从包重新解出文件。
- Server 只能让 Agent **下载**一个包。包处于"待信任"状态时不解包、不运行。
- 只有 `acagent plugin trust <sha256>` 和 `acagent plugin trust --official` 能写信任文件（默认 `/etc/acagent/trusted-plugins`）。
  这条命令由主机管理员用 root 执行；Agent 进程里没有写这个文件的代码，在随附的 systemd 单元下
  它也没有写权限（`ProtectSystem=strict`、非属主）。自行部署时请保持该文件归 root 所有、Agent 用户不可写。
- 信任命令显示的名称、作者、要执行的命令和文件列表都读自**主机上的那个包**，不是面板传来的描述。
- 信任针对内容：插件更新后是另一个 sha256，必须重新信任。
- 例外是主机管理员执行过 `acagent plugin trust --official` 的主机：带有效 AxT-Team 官方签名的包不用逐个信任。
  签名是对 `acagent-plugin-v1:<sha256>` 的 Ed25519 签名，Agent 用内置的公钥自己校验，并且校验的是它下载后
  重新计算出的 sha256。私钥只在官方插件仓库的 CI 里，Server 上没有，Server 无法把任何包变成官方包。

所以 Server 被完全攻破后，攻击者能做的是：向开启了插件的主机投递任意包（占用磁盘，受数量和大小上限限制）、
修改已信任插件的配置、停止插件；在信任了官方插件的主机上，还能让任意一个带官方签名的版本运行（包括旧版本）。
没有主机管理员在本机执行信任命令，仍然无法在 Agent 上执行非官方签名的代码。

**不保证的是什么**

- **sha256 只说明内容没变，不说明内容是好的。** 官方不审核插件，清单里的作者没有经过验证。
  面板被攻破时，它可以把一个恶意包显示成任何名字；请以主机上信任命令打印的信息为准。
- **被信任的插件没有独立沙箱。** 它是 Agent 的子进程，拥有 Agent 服务的全部权限：能读 Agent 能读的文件
  （包括 Agent 的配置和 token）、访问网络、向 Server 上报任意数据。随附 systemd 单元的限制（非 root、
  文件系统只读、无新权限等）对它同样有效，这是唯一的约束；管理员为某个插件放宽单元限制
  （例如加入 `docker` 组）时，放宽的是整个 Agent 服务。
- 插件的配置由 Server 下发，被信任的插件如果把配置当命令执行，Server 就能通过它执行命令。
  这取决于插件怎么写，信任前请看清楚。

**面板一侧**

- 安装、上传、下发到主机都只有管理员可以操作，接口要求显式的 `accept_risk`，界面上每一步都会再次提示。
- 新安装的插件不会发给任何主机；Agent 只能下载当前分配给它的包。
- 插件自带的页面是第三方网页，在沙箱 iframe 里显示（不含 `allow-same-origin`），包里的每个文件
  都带 `Content-Security-Policy: sandbox …` 返回：页面的来源是不透明的，没有后台的 Cookie，
  不能直接调用 API，直接在地址栏打开这些文件也一样。
- 页面文件的地址带一个每次启动都会变的随机令牌，不需要登录即可读取（沙箱里的页面没有会话）；
  令牌只出现在登录后才能读的插件列表里。包里的文件因此不应包含机密。
- 面板自己的 CSP 带 `frame-src 'self'`：面板只嵌入自己提供的页面。
- 插件上报的数据只当作 JSON 保存和显示，单条上限 256 KB。
- 插件在 `config_schema` 里声明为 `secret` 的配置项只下发给 Agent：面板接口对所有账户（包括管理员）
  返回掩码，插件页面收到的配置里没有这些字段。它们和通知渠道的凭据一样明文保存在 Server 的数据库里。

**插件页面读取面板数据**

- 页面通过 `postMessage` 向面板提出请求，面板核对路径后用当前用户的会话发起 **GET** 请求并把结果交回。
- 这些请求带有 `X-Acagent-Plugin-Page` 标记，Server 一律按只读账户应答：非 GET 直接拒绝；即使打开页面的是管理员，监控的请求头、请求体和推送令牌也已隐去。消息里带 `method`（GET 以外）或 `body` 的请求在面板一侧就被拒绝。
  面板不替页面发其他方法的请求，所以插件页面**不能修改面板里的任何东西**。
- 可读的范围是固定的白名单（主机、指标、监控、告警、文件、进程、分组、状态页、本插件的上报记录），
  不需要逐项授权。不包含：通知渠道（含凭据）、API Key、用户与会话、偏好设置、其他插件。
- **页面可以联网。** 它能读到的监控数据（主机名、IP、进程名、监控地址等）可以被它发到外部，
  这是安装带页面的插件时要接受的风险，安装时会提示。凭据类数据不在可读范围内，不会经由插件页面泄露。
- 这道边界依赖浏览器对 iframe 沙箱的实现。
- 这与主机上的信任无关：插件页面不会让任何东西在主机上运行。

## 4. Agent 鉴权

- 管理员在面板上新增主机时生成 token：32 字节随机数，格式 `aca_<base64url>`，只在创建时显示一次。
- Server 只存储 token 的 SHA-256 哈希（高熵随机值无需慢哈希），比较使用常量时间比较。
- token 通过 HTTPS / WSS 的 `Authorization` 头传输，不出现在 URL 中，避免被 CDN / 代理日志记录。
- Agent 本地配置文件权限 `0600`，属主 `acagent`。
- 面板支持重置 token（旧 token 立即失效并断开连接）和禁用主机。
- 同一 token 同时只允许一个连接，新连接会踢掉旧连接并写入服务日志（可用于发现 token 被盗用）。

## 5. 管理后台

| 项 | 措施 |
| --- | --- |
| 账号 | 本地账号，无 SSO；第一个管理员在数据库为空时按配置文件的 `admin` 段创建（未设置密码则随机生成并打印到日志），之后可用 `acserver passwd <user> [password]` 重置（省略密码时随机生成），Web 端不存在"初始化"接口 |
| 密码 | argon2id 哈希，最小长度 8 |
| 二次验证 | 暂不支持 TOTP 等二次验证，建议给面板域名加 IP 白名单或放在 VPN 后 |
| 登录保护 | 按 IP 和用户名双维度计数：同一 IP 前 5 次、同一账户前 10 次失败不受限，之后每次失败都要等待一段时间才能再试，等待时间从 1 秒起逐次翻倍，IP 最长 15 分钟、账户最长 5 分钟（账户上限较低，避免他人借此长时间锁住管理员）；登录成功或 1 小时内没有新的失败后清零。等待期间的请求直接返回 429，不做密码校验。修改密码时校验当前密码也计入同一限制。不存在的账户同样执行一次 argon2 校验，响应时间与密码错误一致 |
| 会话 | 随机 session token，Cookie 设置 `HttpOnly`、`Secure`、`SameSite=Strict`，服务端存哈希，可在设置页查看和注销所有会话 |
| CSRF | `SameSite=Strict` + 所有写请求必须带 `X-Requested-With` 自定义头并校验 `Origin` |
| 权限组 | 管理员 / 只读成员两级。路由统一注册：GET 对所有登录账户开放，其余方法默认只允许管理员，只读成员只能改自己的密码、偏好和自己的 API Key；新增的写接口不显式放行就只有管理员能用。只读成员看不到通知渠道设置、推送 Token 和 HTTP 请求头 / 请求体。API Key 继承创建者的权限组；不能修改自己的权限组，因此始终至少有一位管理员 |
| XSS | React 默认转义；控制台不渲染任何自定义 HTML；设置 CSP `default-src 'self'`。状态页自定义代码见 §7 |
| 安全响应头 | `Content-Security-Policy`、`X-Content-Type-Options: nosniff`、`Referrer-Policy: same-origin`、`X-Frame-Options: DENY` |
| 来源 IP | 仅在请求的 TCP 对端属于 `trusted_proxies` 时才读取 `CF-Connecting-IP` / `X-Real-IP` / `X-Forwarded-For` / `X-Forwarded-Host`；`X-Forwarded-For` 从右向左取第一个不是可信代理的地址，客户端自己填写的前缀不会被采用 |

## 6. 敏感配置

- Telegram Bot Token、SMTP 密码等通知凭据以明文保存在 SQLite 中，数据目录和备份需要按机密对待。
- API 返回这些字段时只返回是否已设置，不回显明文；修改时留空表示不变。
- 日志中不打印 token、密码、Cookie。

## 7. 状态页

- 默认关闭；开启后只展示显式标记为 `public` 的监控项和主机。
- 只展示名称、状态、可用率、延迟；不展示 IP、URL、端口、错误详情、主机配置。
- 独立只读接口，带缓存和限速。

### 7.1 自定义外观与代码

状态页支持主题、品牌、布局，以及自定义 CSS、页头 / 页脚 HTML 和 JavaScript，只有管理员可以修改。
自定义代码和控制台同源，如果直接运行，会继承访问者（往往是已登录的管理员）的权限，因此做了隔离：

- **沙箱文档**：acserver 返回状态页时带 `Content-Security-Policy: sandbox allow-scripts allow-forms allow-popups …`
  （不含 `allow-same-origin`）。文档的源是不透明的 `null`：脚本读不到控制台的 Cookie、localStorage，
  发往 `/api/` 的请求是跨源请求、不带凭据，管理 API 的响应也因没有 CORS 头而读不到。
- **失败即关闭**：前端只在 `window.origin === "null"`（确实处于沙箱中）时才渲染自定义 HTML、运行自定义
  JavaScript。开发服务器或剥掉了响应头的反向代理下，这两项不会生效，CSS 与主题仍然生效。
- **只放开需要的跨源访问**：`/assets/*` 和 `/api/public/*` 返回 `Access-Control-Allow-Origin: *`（公开数据、
  不带凭据）；私有 API 不变。GET 请求不再带自定义头，避免预检。
- **嵌入限制**：状态页只允许被控制台自身嵌入（`frame-ancestors 'self'`），用于外观编辑器的实时预览；
  预览数据和草稿通过 `postMessage` 下发，只接受来自父窗口的消息。控制台本身仍是 `X-Frame-Options: DENY`。
- **输入校验**：链接只接受 `http(s)://`、`mailto:` 和站内路径，Logo / 图标只接受图片地址或 `data:image/*;base64`，
  预设、颜色等都是枚举或固定格式；CSS / JS 上限 64 KB，HTML 上限 16 KB。

**残余风险**：自定义脚本可以修改状态页上显示的内容、加载外部资源或统计代码，这属于管理员有意为之的能力；
它无法读取控制台数据，也无法以访问者身份调用管理 API。

## 8. 输入与资源限制

- WebSocket 单帧上限 1 MB，每 Agent 消息速率限制，超限断开。
- REST API 请求体上限 1 MB；所有参数做类型、长度、范围校验。
- Telegram 消息中的动态内容做 HTML 转义；邮件头部过滤 CR/LF，防止头部注入。
- SQL 全部使用参数化查询。

## 9. 供应链与发布

- 依赖保持精简，版本锁定在 `go.mod` / `go.sum` 和 `web/package-lock.json` 中。
- 发布产物由 GitHub Actions 从公开的工作流构建，附带 `SHA256SUMS`。
- 安装脚本在 Release 中存在 `.sha256` 文件时校验下载的 Agent 二进制。

## 10. 漏洞报告

发现安全问题时，请不要提交公开 Issue，通过 GitHub 的
[私密漏洞报告](https://github.com/AxT-Team/ACAgent/security/advisories/new) 联系维护者。
请附上受影响的版本、复现步骤和影响范围。我们会在确认后修复并发布公告。
