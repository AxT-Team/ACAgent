# ACAgent 设计文档

> 状态：设计阶段（v0.1 草案）
> 适用规模：10～20 台服务器、几十到上百个可用性监控项
> 技术栈：Go（Agent / Server）+ React（Web）+ SQLite

本文描述 ACAgent 的整体设计：目标与边界、架构、各组件职责、传输与协议、数据存储、
监控与告警、安全模型、部署方式和开发里程碑。协议细节见 [PROTOCOL.md](./PROTOCOL.md)，
安全模型见 [SECURITY.md](./SECURITY.md)。

---

## 目录

1. [背景与目标](#1-背景与目标)
2. [明确不做的事](#2-明确不做的事)
3. [总体架构](#3-总体架构)
4. [组件设计](#4-组件设计)
5. [传输设计](#5-传输设计)
6. [数据存储](#6-数据存储)
7. [可用性监控](#7-可用性监控)
8. [告警与通知](#8-告警与通知)
9. [Web 前端](#9-web-前端)
10. [安全设计摘要](#10-安全设计摘要)
11. [可靠性设计](#11-可靠性设计)
12. [部署形态](#12-部署形态)
13. [仓库结构规划](#13-仓库结构规划)
14. [技术选型](#14-技术选型)
15. [里程碑](#15-里程碑)
16. [取舍与风险](#16-取舍与风险)

---

## 1. 背景与目标

需要一个自研的轻量探针系统，覆盖两类需求：

- **主机探针**：采集 CPU、内存、磁盘、网络、负载、连接数、在线时长等主机指标，
  实时展示，并按阈值告警。
- **可用性监控**：对 HTTP(S)、TCP、Ping、DNS、TLS 证书等目标做周期探测，
  记录可用率和延迟，故障/恢复时通知。

设计目标（按优先级）：

| 优先级 | 目标 | 说明 |
| --- | --- | --- |
| P0 | 没有远程执行面 | Agent 不具备任何执行命令、打开终端、读写文件的能力，从根上杜绝这类 0day 导致的全线沦陷 |
| P0 | 可靠 | 断线自动重连、断线期间数据不丢（有上限）、服务重启不影响 Agent、告警不漏不刷屏 |
| P1 | 传输高效、可过 CDN | Agent 只做出站连接，单条 WSS（443）长连接 + Protobuf 二进制帧，支持多入口择优 |
| P1 | 部署简单 | Server 单二进制（内嵌前端 + SQLite），Agent 单二进制 + systemd |
| P2 | 资源占用低 | Agent 目标常驻内存 < 20 MB、CPU < 1%；Server 在 20 台规模下 < 100 MB |
| P2 | 适合后续开源 | 代码结构清晰、配置无硬编码、文档完整、无内部依赖 |

## 2. 明确不做的事

这些是**设计上的边界**，不是"暂时没做"：

- **不做远程命令 / Web 终端 / 文件管理 / 远程脚本**。Agent 代码中不引入 `os/exec`、
  `syscall.Exec` 等能力，并由 CI 静态检查强制（见 [SECURITY.md](./SECURITY.md)）。
- **不做服务端触发的 Agent 自动升级**。服务端无法向 Agent 下发二进制或下载地址；升级由运维手动执行安装脚本完成。
- **不做 SSO / OAuth / LDAP**。只有本地账号（可选 TOTP 二次验证）。
- **不兼容其他探针的私有协议**，不做多租户。
- **通知渠道只做 Telegram、邮件（SMTP）和 Webhook**，类型通过注册表扩展，其他渠道按需增加。
- **不追求高安全等级**（不做双向签名协议、硬件密钥、远程证明等），以"常规认证 + 严格输入校验 + 无执行面"为准。

## 3. 总体架构

```mermaid
flowchart LR
    subgraph Hosts["被监控服务器（10～20 台）"]
        A1["acagent"]
        A2["acagent"]
        A3["acagent"]
    end

    subgraph Edge["可选：CDN / 反向代理"]
        CDN["CDN (WSS 443)"]
    end

    subgraph ServerBox["acserver（单二进制）"]
        GW["Agent 网关<br/>WSS + Protobuf"]
        API["HTTP API<br/>JSON"]
        SCH["监控调度器"]
        ALT["告警引擎"]
        NTF["通知发送器<br/>Telegram / SMTP"]
        HUB["实时数据 Hub"]
        DB[("SQLite (WAL)")]
        WEB["内嵌 React 静态资源"]
    end

    Browser["浏览器<br/>管理后台 / 状态页"]
    Targets["监控目标<br/>HTTP / TCP / DNS / Ping / TLS"]
    TG["Telegram Bot API"]
    SMTP["SMTP 服务器"]

    A1 -- "出站 WSS" --> CDN
    A2 -- "出站 WSS（直连）" --> GW
    A3 -- "出站 WSS" --> CDN
    CDN --> GW

    GW --> HUB
    GW --> DB
    SCH --> GW
    SCH --> Targets
    A1 -. "执行分配的探测任务" .-> Targets
    HUB --> API
    API --> DB
    ALT --> DB
    ALT --> NTF
    NTF --> TG
    NTF --> SMTP
    Browser --> API
    Browser --> WEB
```

核心思路：

1. **单向信任**：Agent 只主动连接 Server，不监听任何端口；Server 只能向 Agent 下发"声明式配置"
   （上报间隔、探测任务列表），这些配置是固定 schema 的数据，不是代码或命令。
2. **单一传输通道**：Agent 与 Server 之间只有一条 WSS 长连接，所有消息（注册、指标、探测结果、配置同步、心跳）
   复用它，天然兼容 CDN 和反向代理。
3. **热数据在内存，冷数据在 SQLite**：实时面板读内存中的最新状态，历史曲线读 SQLite 中的聚合表。
4. **Server 也能探测**：可用性监控可以由 Server 本机执行，也可以指派给某台 Agent 执行（用于内网目标或多地视角）。

## 4. 组件设计

### 4.1 acagent（探针）

```mermaid
flowchart TB
    CFG["本地配置<br/>/etc/acagent/config.yaml"] --> CORE
    subgraph CORE["acagent 进程"]
        COL["采集器 Collectors<br/>cpu / mem / disk / net / load / conn / temp"]
        PRB["探测执行器 Prober<br/>http / tcp / icmp / dns / tls"]
        BUF["本地缓冲<br/>环形队列（未确认数据）"]
        TR["传输层<br/>多入口择优 + 重连 + 心跳"]
    end
    COL --> BUF
    PRB --> BUF
    BUF --> TR
    TR -- "TaskSync / SetInterval" --> PRB
    TR -- "SetInterval" --> COL
```

**职责：**

- 周期采集主机指标并上报。
- 连接时上报一次主机静态信息（OS、内核、CPU 型号、核数、内存总量、磁盘总量、虚拟化类型、Agent 版本），
  之后仅在变化时重报。
- 执行 Server 分配的**固定类型**探测任务并上报结果。
- 断线期间把数据存在本地环形缓冲中，重连后补发。

**采集项（v1）：**

| 类别 | 指标 | 说明 |
| --- | --- | --- |
| CPU | 使用率（总） | 两次采样差值计算 |
| 负载 | load1 / load5 / load15 | Linux 下读取 `/proc/loadavg` |
| 内存 | used / total、swap used / total | |
| 磁盘 | 各挂载点 used / total（过滤 tmpfs、overlay 等） | 汇总值 + 明细 |
| 磁盘 IO | 读写速率 | |
| 网络 | 上下行速率、累计流量（自启动起） | 排除 lo、docker、veth 等虚拟网卡（可配置） |
| 连接 | TCP / UDP 连接数 | |
| 进程 | 进程总数 | 默认只上报数量；进程列表属于可选的深入监控（§4.4），命令行需本地单独开启 |
| 系统 | uptime、boot time | 用于判断重启和流量计数归零 |
| 温度 | 可选 | 取不到则不报 |

**探测执行器** 只实现以下几种固定类型，参数全部经过结构化校验（详见 §7）：
`http`、`tcp`、`icmp`、`dns`、`tls`。不支持任何形式的脚本、命令或自定义插件。

**本地开关**：Agent 本地配置中有 `probes.enabled`（默认 `true`）和 `probes.deny_cidrs`，
即使 Server 被攻破，管理员也可以在 Agent 端关闭探测任务或禁止探测某些内网段。

**资源目标**：常驻内存 < 20 MB、CPU < 1%，单二进制无 CGO，支持 linux/amd64、linux/arm64，
后续可扩展到 FreeBSD、Windows（采集部分用 gopsutil 跨平台）。

### 4.2 acserver（服务端）

单进程、单二进制，内部模块：

| 模块 | 职责 |
| --- | --- |
| Agent 网关 | 接受 WSS 连接，鉴权，解码 Protobuf，限流，写入 Hub 与存储队列，下发配置 |
| 实时 Hub | 内存中保存每台主机的最新指标、在线状态、最近 N 分钟的高精度数据；向浏览器推送 |
| 存储写入器 | 批量写入 SQLite（攒批事务），定时聚合降采样，定时清理过期数据 |
| 监控调度器 | 管理可用性监控任务：Server 本地执行的直接调度；指派给 Agent 的通过网关下发 |
| 告警引擎 | 评估主机离线、指标阈值、监控故障、证书过期、流量配额等规则，维护告警状态机 |
| 通知发送器 | 基于持久化发件箱（outbox）发送 Telegram / 邮件 / Webhook，失败重试 |
| HTTP API | 给前端使用的 JSON API + 浏览器实时 WebSocket |
| 静态资源 | 通过 `go:embed` 内嵌 React 构建产物 |

### 4.3 Web 前端

React + TypeScript + Vite，构建产物内嵌进 acserver。分为**管理后台**（需登录）和**公开状态页**
（可选、只读、脱敏）两部分。详见 §9。

### 4.4 深入监控（可选）

文件统计和进程监控比基础指标更接近主机内部，因此**默认关闭**，在 Agent 本地配置 `deep:` 中逐项开启。
遵循同一个原则：Server 只能声明"需要什么数据"，Agent 本地决定"允不允许"，Server 无法开启或扩大范围。

| 项 | Agent 做什么 | Server 做什么 |
| --- | --- | --- |
| 文件统计 `deep.files` | 按 `FileTask` 统计目录 / 文件的总大小、文件数、最大的若干文件；只读取元数据，路径必须位于本地 `allow_paths` 内 | 保存规则（路径、文件名通配符、深度、最小文件年龄、阈值），保留 30 天历史，计算每小时增长，判断超限 |
| 进程监控 `deep.processes` | 按 `ProcessWatch` 的间隔上报进程列表（按可执行文件 + 用户合并），命令行需 `include_cmdline` 单独开启并自动脱敏 | 维护白名单（首次上报自动建立快照），记录不在白名单的新程序、从临时目录运行的程序、可执行文件已删除的程序，以及 CPU / 内存持续超过阈值的进程 |

- 文件统计通过 `os.Root` 打开允许的目录，`..` 和符号链接都无法离开该目录；遍历时跳过符号链接、不跨越挂载点，
  每次统计有条目上限和超时，并且同一时间只运行一个统计任务。
- 两项都只读：Agent 不删除文件、不结束进程，也不提供"自动清理"之类的写操作。
- 告警引擎新增"文件超限""可疑进程""进程高占用"三种规则，可疑进程按事件逐条通知，标记已处理或加入白名单后恢复。

## 5. 传输设计

### 5.1 为什么是 WSS + Protobuf

| 方案 | 过 CDN | 双向推送 | 开销 | 结论 |
| --- | --- | --- | --- | --- |
| gRPC | 依赖 CDN 的 gRPC 支持，配置较麻烦，部分 CDN 不支持 | 支持 | 低 | 不选 |
| HTTP 轮询 POST | 完全兼容 | 不支持（只能靠轮询拉配置） | 每次请求都有头部开销 | 作为备用通道 |
| WebSocket + JSON | 主流 CDN 都支持 | 支持 | 文本较大 | 不选 |
| **WebSocket + Protobuf** | 主流 CDN 都支持 | 支持 | 二进制紧凑 | **主通道** |

- 一条连接复用所有消息，Agent 端只需要出站 443。
- Protobuf 定义即接口契约，便于版本演进（字段只增不改）。
- 单条指标帧约 200～400 字节，按 5 秒一次计算，每台主机每天约 5～7 MB 上行，CDN 流量可忽略。

### 5.2 连接生命周期

```mermaid
sequenceDiagram
    participant A as acagent
    participant S as acserver

    A->>S: WSS 握手（Authorization: Bearer <agent token>）
    S-->>A: 101 Switching Protocols（鉴权失败直接 401）
    A->>S: Hello{agent_id, version, host_info, last_acked_seq}
    S-->>A: HelloAck{server_time, report_interval, tasks_version, resume_from_seq}
    A->>S: 补发 resume_from_seq 之后的未确认数据
    loop 正常运行
        A->>S: MetricsReport{seq, samples[]}
        A->>S: ProbeResults{seq, results[]}
        S-->>A: Ack{up_to_seq}
        S-->>A: TaskSync{version, tasks[]}（任务变更时）
        S-->>A: SetReportInterval（有人查看详情页时提速）
        A->>S: Ping / S-->>A: Pong（每 25s）
    end
    Note over A,S: 断线 → 指数退避 + 抖动重连 → 重新 Hello
```

要点：

- **鉴权在握手阶段完成**：token 放在 HTTP 头里，鉴权失败不升级连接，减少无效连接占用。
- **序列号 + 确认**：每条上报带递增 `seq`，Server 落库后回 `Ack`；Agent 只有收到 Ack 才从缓冲中删除。
  Server 端按 `(agent_id, seq)` 幂等去重，重发不会产生重复数据。
- **应用层心跳**：每 25 秒一次 Ping/Pong。常见 CDN 对空闲连接有约 100 秒的超时（如 Cloudflare），
  25 秒心跳可以稳定保持连接；连续 3 次无响应视为断线，主动重连。
- **重连策略**：1s 起步，指数退避到最大 60s，加 ±20% 随机抖动，避免 Server 重启后所有 Agent 同时涌入。
- **时间校准**：`HelloAck` 带服务器时间，Agent 计算时钟偏差；偏差超过 30 秒在面板上提示，
  样本时间戳以 Agent 时间为准、在线判定以 Server 接收时间为准。

### 5.3 "最佳路径"：多入口择优

Agent 配置中可以写多个入口，例如一个直连域名和一个 CDN 域名：

```yaml
server:
  endpoints:
    - wss://probe-direct.example.com/api/agent/ws   # 直连，延迟低但可能被墙/被打
    - wss://probe.example.com/api/agent/ws          # 走 CDN，稳定
  selection: auto   # auto | ordered
```

`auto` 模式的选择逻辑：

1. 启动时并发对所有入口做 TLS 握手测速（不建立业务连接），选 RTT 最小且握手成功的入口。
2. 当前入口断线时，按测速结果依次尝试下一个入口。
3. 每 30 分钟后台重新测速一次；只有新入口比当前入口快 30% 以上且持续两轮，才切换，避免来回抖动。
4. 面板上显示每台 Agent 当前使用的入口和 RTT，方便排查线路。

`ordered` 模式则严格按顺序优先使用第一个，失败才用后面的（适合明确要求"优先直连"的场景）。

### 5.4 按需提速

- 默认每 **5 秒** 采集上报一次（可配置 1～60 秒）。
- 当有浏览器打开某台主机的详情页时，Server 通过 `SetReportInterval` 让该 Agent 临时切换到 **1 秒**，
  页面关闭后 60 秒内恢复默认值。
- 这样平时流量和写入量都很低，需要看实时曲线时又足够灵敏。

### 5.5 备用通道（M4 之后，可选）

部分 CDN 或企业网络可能禁用 WebSocket。备用通道为 HTTPS 短连接：

- `POST /api/agent/push`：批量上报（同样是 Protobuf 编码的 `Envelope` 列表），响应体里带 Ack 和待下发配置。
- Agent 在 WSS 连续失败一定次数后自动降级，每 10 分钟尝试回到 WSS。

该通道复用同一套消息定义和鉴权，只是承载方式不同。

### 5.6 CDN 部署注意事项

- CDN 需开启 WebSocket 支持（Cloudflare 默认开启）。
- 回源建议走 HTTPS，并在 Server 上限制只接受 CDN 回源 IP 段（可选）。
- Server 配置 `trusted_proxies`，只有来自可信代理的请求才读取 `CF-Connecting-IP` / `X-Forwarded-For`，
  否则使用 TCP 对端地址，防止伪造来源 IP。
- 管理后台和 Agent 入口可以用同一个域名，也可以拆开：Agent 走 CDN 域名，管理后台走另一个域名并加 IP 白名单。

## 6. 数据存储

### 6.1 选型

v1 使用 **SQLite（WAL 模式）**，驱动为纯 Go 的 `modernc.org/sqlite`，无需 CGO，便于交叉编译。
20 台规模下 SQLite 的写入能力绰绰有余；存储层通过接口抽象，后续需要时可以替换为 PostgreSQL 或时序库。

### 6.2 数据量估算

| 数据 | 计算 | 每日行数 |
| --- | --- | --- |
| 主机原始指标 | 20 台 × 每 5 秒 1 条 | 约 34.6 万 |
| 监控结果 | 100 个监控 × 每 60 秒 1 条 | 约 14.4 万 |

原始数据只保留短期，长期依赖降采样表，库文件可以长期控制在几百 MB 以内。

### 6.3 保留与降采样策略

| 表 | 精度 | 默认保留 |
| --- | --- | --- |
| `metrics_raw` | 上报原始精度（5s） | 24 小时 |
| `metrics_1m` | 1 分钟聚合（avg / max） | 14 天 |
| `metrics_1h` | 1 小时聚合（avg / max） | 365 天 |
| `monitor_results` | 每次探测 | 90 天 |
| `monitor_results_1h` | 1 小时聚合（成功率、平均/最大延迟） | 365 天 |
| `alert_events` / `notifications` | — | 180 天 |

1 秒精度的"提速"数据只进内存 Hub（保留最近 10 分钟），不落库。

### 6.4 主要表结构（草案）

```text
users               (id, username, password_hash, totp_secret, created_at, last_login_at)
sessions            (id, user_id, token_hash, expires_at, user_agent, ip)
agents              (id, name, token_hash, group, tags, enabled, created_at, last_seen_at, last_ip, endpoint)
agent_host_info     (agent_id, os, kernel, arch, cpu_model, cpu_cores, mem_total, disk_total, virt, version, updated_at)
metrics_raw         (agent_id, ts, cpu, load1, mem_used, swap_used, disk_used, net_in_bps, net_out_bps,
                     net_in_total, net_out_total, tcp_conns, udp_conns, procs)
metrics_1m / metrics_1h (agent_id, ts, 各字段 avg / max)
traffic_monthly     (agent_id, month, in_bytes, out_bytes)          -- 处理计数器归零后的累计月流量
monitors            (id, name, type, target, params_json, interval_s, timeout_s, executor, retries,
                     enabled, public, created_at)
monitor_results     (monitor_id, ts, executor, ok, latency_ms, status_code, error)
monitor_results_1h  (monitor_id, ts, total, ok_count, avg_latency, max_latency)
alert_rules         (id, name, kind, scope_json, condition_json, duration_s, repeat_s, channels, enabled)
alert_states        (rule_id, subject, state, since, last_notified_at)
alert_events        (id, rule_id, subject, from_state, to_state, ts, detail)
channels            (id, kind, name, config_json_encrypted, enabled)
notifications       (id, channel_id, event_id, payload, status, attempts, next_retry_at, last_error)
maintenance_windows (id, scope_json, starts_at, ends_at, reason)
audit_log           (id, user_id, action, target, detail, ip, ts)
settings            (key, value)
```

- 写入通过单独的写协程攒批（每 1 秒或满 500 行提交一次事务），读写分离连接池，避免 SQLite 锁竞争。
- 通知渠道的敏感字段（Bot Token、SMTP 密码）用 Server 的主密钥（AES-GCM）加密后存储。

### 6.5 流量统计

网卡累计流量是计数器，主机重启或网卡重建会归零。Server 按"本次累计值 < 上次累计值即视为重置"处理，
把差值累加到 `traffic_monthly`，支持按自定义账单日统计月流量，并可设置月流量配额告警。

## 7. 可用性监控

### 7.1 监控类型

| 类型 | 主要参数 | 判定成功 |
| --- | --- | --- |
| `http` | URL、方法（GET/HEAD/POST）、请求头、期望状态码范围、关键字（包含/不包含）、是否跟随重定向（最多 5 次）、是否忽略证书错误 | 状态码与关键字均符合 |
| `tcp` | host、port | 在超时内完成连接 |
| `icmp` | host、包数 | 丢包率低于阈值 |
| `dns` | 域名、记录类型、解析服务器、期望值（可选） | 能解析且（可选）结果匹配 |
| `tls` | host、port、SNI、提前告警天数 | 握手成功且证书剩余天数 > 阈值 |
| `push` | 无（Server 生成唯一 Push URL） | 在间隔内收到外部 `GET/POST` 心跳（适合定时任务、备份脚本上报） |
| `agent` | 内置，不需要创建 | Agent 在线 |

参数限制（防止被滥用）：

- 最小间隔 20 秒，超时上限 30 秒；HTTP 响应体最多读取 64 KB（仅用于关键字匹配）。
- URL 只允许 `http` / `https` 协议；重定向同样只允许这两种协议。
- 所有参数在 Server 入库时校验一次，Agent 执行前再校验一次。

### 7.2 执行位置

每个监控项可以选择执行者：

- `server`：由 acserver 本机执行（默认）。
- `agent:<id>`：指派给某台 Agent 执行，适合内网服务或想从特定地区视角探测。

v1 每个监控项只有一个执行者；v2 计划支持多地执行 + 仲裁（例如 3 个节点中 2 个失败才判定故障），减少单点线路抖动误报。

执行者离线时，该监控状态标记为"未知"而不是"故障"，并单独产生"执行节点离线"提示，避免误报。

### 7.3 状态判定

- 连续失败 `retries`（默认 2）次后才判定为 **DOWN**，第一次失败只标记为 **PENDING**。
- 恢复需要连续成功 1 次（可配置）。
- 抖动抑制：10 分钟内状态切换超过 N 次标记为 **FLAPPING**，只发一条汇总通知。
- 维护窗口内的故障不通知、不计入可用率。

### 7.4 状态页

- 可选开启公开状态页（`/status`），只展示管理员勾选为 `public` 的监控项和主机。
- 展示名称、当前状态、近 90 天每日可用率条、平均延迟；**不展示 IP、URL、错误详情等敏感信息**。
- 状态页走只读 API，结果缓存 30 秒，避免被刷。
- 每个分组有自己的状态页（`/status/{slug}`，可绑定独立域名），默认页 `/status` 另有一份外观设置。
- 外观（`theme`）包括预设主题、配色模式、强调色、背景、字体、圆角、宽度、标题 / Logo / 图标 / 页头链接 / 页脚、
  公告、版块顺序、可用率天数、节点样式，以及自定义 CSS、页头 / 页脚 HTML 和 JavaScript。
  分组的外观存在 `status_groups.theme`，默认页存在 `settings.status_theme`，随公开接口一起返回。
- 自定义代码只在 CSP 沙箱文档（不透明源）中运行，见 SECURITY.md §7.1。控制台的外观编辑器把真实状态页
  嵌入 iframe 作为实时预览，草稿和数据通过 `postMessage` 下发，修改 JavaScript 后自动刷新预览。
- 稳定的 DIY 接口：`.sp-*` 类名与 `data-section` / `data-state` 属性、CSS 变量、`window.ACStatus.data`
  和每次刷新触发的 `acstatus:update` 事件。

## 8. 告警与通知

### 8.1 告警规则

| 规则类型 | 示例 |
| --- | --- |
| 主机离线 | Agent 超过 60 秒无数据 |
| 指标阈值 | CPU > 90% 持续 5 分钟；内存 > 95%；任一挂载点磁盘 > 90%；load1 > 核数 × 2 |
| 月流量 | 本月出流量 > 1 TB 或配额的 80% |
| 监控故障 | 任一监控进入 DOWN / 恢复 UP |
| 证书过期 | TLS 证书剩余 < 14 天 |
| 主机重启 | boot time 变化 |
| 文件超限 | /var/log 超过 2 GB；单个日志超过 500 MB；每小时增长超过 200 MB；出现核心转储文件 |
| 可疑进程 | 不在白名单的新程序、从 /tmp 等临时目录运行、可执行文件已被删除 |
| 进程高占用 | 某个程序 CPU 持续超过 90%（单核）或内存超过总内存的 30% |

规则可以作用于全部主机、某个分组或指定主机。

### 8.2 状态机

```mermaid
stateDiagram-v2
    [*] --> OK
    OK --> PENDING: 条件满足
    PENDING --> OK: 持续时间内恢复
    PENDING --> FIRING: 持续满足 duration
    FIRING --> FIRING: 每 repeat 间隔重复提醒（可关闭）
    FIRING --> RESOLVED: 条件不再满足
    RESOLVED --> OK
```

- 只在 `PENDING → FIRING` 和 `FIRING → RESOLVED` 时发送通知，重复提醒间隔可配（默认关闭）。
- 同一时刻多条告警（例如 Server 网络故障导致大量主机同时"离线"）在 30 秒窗口内合并为一条汇总消息。
- 告警状态持久化在 `alert_states`，Server 重启后不会重复发送已发过的告警。
- Server 启动后有 2 分钟"静默期"，等待 Agent 重连完毕再评估离线规则，避免重启即刷屏。

### 8.3 通知渠道

渠道类型在 `internal/server/notify` 中注册：每种类型声明名称、说明、图标和字段（文本、密钥、数字、
下拉、多行文本，可标记必填与默认值），并提供发送函数。`GET /api/channel-types` 返回这些定义，前端据此
生成"添加渠道"的类型选择和表单；保存时服务端按字段定义丢弃未知字段、校验必填项和取值，密钥字段读取时打码。
新增一种渠道只需新增一个文件并加入注册表，前端不用改。

**Webhook**

- 以 JSON（`title`、`body`、`time`、`source`）POST 到指定地址，最多跟随 3 次重定向。
- 可选签名密钥：请求头 `X-ACAgent-Signature: sha256=<HMAC-SHA256(请求体)>`。
- 错误信息去掉请求 URL，避免泄露地址里的 token。

**Telegram**

- 使用 Bot API `sendMessage`，`parse_mode=HTML`，所有动态内容做 HTML 转义。
- 配置项：Bot Token、Chat ID（可多个）、可选 API 反代地址（国内服务器访问 Telegram 时使用）、可选 HTTP 代理。
- 遵守速率限制：收到 429 时按 `retry_after` 等待后重试。

**邮件（SMTP）**

- 支持 SSL（465）与 STARTTLS（587），可选用户名密码认证。
- 收件人、主题模板可配置；所有头部字段做 CRLF 过滤，防止头部注入。
- 同时发送纯文本和简单 HTML 版本。

**发送可靠性**

- 所有通知先写入 `notifications` 表（发件箱），再由发送协程投递。
- 失败按 30s → 2m → 10m → 30m 退避重试，最多 5 次；最终失败的在面板上标红。
- 面板提供"发送测试消息"按钮。

### 8.4 消息模板示例

```text
🔴 [FIRING] 主机离线
主机：hk-01（分组：香港）
持续：2 分钟
时间：2026-10-11 14:20:05 (UTC+8)
```

```text
✅ [RESOLVED] API 健康检查
监控：https://api.example.com/healthz
故障时长：4 分 12 秒
```

### 8.5 Server 自身故障

Server 宕机时无法发出告警。v1 的方案：

- 提供 `/healthz` 接口（无需登录，只返回 200/503，不暴露细节）。
- 文档建议用一个外部免费服务（或另一台机器上的简单 cron）探测 `/healthz`，作为"看门狗的看门狗"。
- Server 每天可选发送一条"日报"消息（在线主机数、故障次数），日报没来就说明 Server 出问题了。

## 9. Web 前端

### 9.1 页面

| 页面 | 内容 |
| --- | --- |
| 概览 | 主机卡片网格（在线状态、CPU / 内存 / 磁盘进度条、实时网速、月流量），监控状态汇总 |
| 主机详情 | 实时曲线（CPU、内存、网络、磁盘 IO、负载、连接数），时间范围 1h / 6h / 24h / 7d / 30d，主机静态信息 |
| 监控列表 | 状态、最近 24h 可用率、平均延迟、心跳条 |
| 监控详情 | 延迟曲线、故障记录、可用率统计 |
| 文件监控 | 规则模板（日志目录、单个日志、缓存、过期临时文件、核心转储），按主机展示大小、文件数、增长和最大的文件 |
| 进程监控 | 进程记录（待处理 / 高占用中 / 历史）、各主机当前进程列表与快照、白名单、检测设置 |
| 告警 | 当前告警、历史事件、规则管理 |
| 通知渠道 | 一个"添加渠道"入口，按服务端注册的类型选择并生成表单（Telegram / 邮件 / Webhook），发送测试 |
| Agent 管理 | 新增主机（生成一键安装命令）、重置 token、禁用、删除、分组 |
| 分组 | 分组与成员、公开状态页和独立域名、状态页外观编辑器（含默认页 `/status`） |
| 设置 | 我的账户、修改密码、账户与权限（管理员 / 只读成员、最近登录、活跃会话、强制退出）、API Key |
| 状态页 | 公开只读页面，外观可自定义 |

只读成员看到同样的页面，但新建、编辑、删除等操作被隐藏，页顶显示只读提示；服务端同样拒绝这些请求。

### 9.2 技术要点

- React 18 + TypeScript + Vite，路由 React Router，数据请求 TanStack Query。
- 时序曲线用 uPlot（轻量、处理大量点性能好），其他小图用简单 SVG。
- 浏览器通过 `/api/ws` 接收实时数据（JSON，2 秒一次合并推送），历史数据走 REST。
- 视觉：扁平深色卡片布局，主要内容居中放大，不做复杂背景和霓虹特效；支持浅色模式切换；适配移动端。
- 构建产物通过 `go:embed` 打包进 acserver，生产环境不需要单独部署前端。

## 10. 安全设计摘要

完整内容见 [SECURITY.md](./SECURITY.md)，这里列核心几条：

1. **Agent 无执行面**：不引入 `os/exec`、不实现 shell / 终端 / 文件内容读写 / 自更新；CI 用 `depguard`
   和自定义检查脚本禁止 Agent 包依赖这些能力。可选的文件统计只读取元数据，进程监控只读取进程信息（§4.4）。
2. **下行消息白名单**：Server → Agent 只有 `HelloAck`、`Ack`、`TaskSync`、`SetReportInterval`、`Pong`
   五种固定结构消息；未知类型直接丢弃并记录日志。文件统计任务和进程上报间隔也通过 `TaskSync` 声明式下发。
3. **探测任务是数据不是代码**：只有固定类型，参数严格校验；Agent 本地可关闭探测或禁止特定网段。
4. **独立 Agent Token**：每台主机一个随机 token（32 字节），Server 只存 SHA-256 哈希；可随时重置/吊销。
5. **管理后台**：argon2id 密码哈希、可选 TOTP、登录限速、HttpOnly + Secure + SameSite=Strict 会话 Cookie、
   写操作校验自定义请求头防 CSRF、审计日志。
6. **最小权限运行**：Agent 以独立非 root 用户运行，systemd 加固（`NoNewPrivileges`、`ProtectSystem=strict` 等），
   ICMP 只授予 `CAP_NET_RAW` 或使用非特权 ping。
7. **输入与资源限制**：WebSocket 单帧上限 1 MB、每连接速率限制、所有 API 参数校验、模板输出转义。
8. **供应链**：依赖精简，CI 跑 `govulncheck`，发布产物附 SHA-256 校验和。

## 11. 可靠性设计

| 场景 | 处理方式 |
| --- | --- |
| Agent 与 Server 网络中断 | Agent 本地环形缓冲（默认保留 30 分钟或 8 MB，先到为准），重连后按 seq 补发；超出部分丢弃最旧数据并计数 |
| Server 重启 / 升级 | Agent 指数退避 + 抖动重连；告警引擎启动静默期；告警状态从 DB 恢复 |
| CDN 抖动 / 入口故障 | 多入口自动切换（§5.3） |
| 重复上报 | `(agent_id, seq)` 幂等去重 |
| SQLite 写入压力 | 单写协程攒批事务；WAL 模式；读写连接分离 |
| 数据库损坏 / 误删 | 每日使用 `VACUUM INTO` 生成一致性快照，保留最近 7 份 |
| 通知发送失败 | 发件箱 + 退避重试 + 面板提示 |
| 优雅退出 | 收到 SIGTERM 后停止接收新连接、刷完写入队列、通知 Agent 关闭（Agent 正常重连） |
| Agent 异常退出 | systemd `Restart=always`；Agent 内部 panic 恢复并记录 |
| 时钟漂移 | HelloAck 校准偏差并在面板提示 |

## 12. 部署形态

### 12.1 Server

- 单二进制 `acserver` 或 Docker 镜像，数据目录默认 `/var/lib/acserver`（SQLite、备份、主密钥）。
- 推荐前置 Caddy / Nginx 处理 TLS，或直接接入 CDN。acserver 也可自带 TLS（指定证书文件）。
- 配置文件 `config.yaml` + 环境变量覆盖。首次启动时通过命令行创建管理员：
  `acserver admin create --username admin`（交互式输入密码）。

### 12.2 Agent

- 后台"新增主机"后生成一键安装命令，脚本只做：下载对应架构的 release 二进制 → 校验 SHA-256 →
  创建 `acagent` 用户 → 写配置 → 安装 systemd 单元 → 启动。
- 升级同样执行安装脚本（检测到已安装则只替换二进制并重启），**不支持面板远程升级**。
- 卸载脚本删除二进制、配置、用户和服务。

## 13. 仓库结构规划

```text
ACAgent/
├── cmd/
│   ├── acagent/            # Agent 入口
│   └── acserver/           # Server 入口
├── internal/
│   ├── agent/
│   │   ├── collector/      # 指标采集
│   │   ├── prober/         # 探测执行（http/tcp/icmp/dns/tls）
│   │   ├── buffer/         # 本地环形缓冲
│   │   └── transport/      # 多入口择优、WSS、重连、心跳
│   ├── server/
│   │   ├── gateway/        # Agent 网关
│   │   ├── hub/            # 实时数据
│   │   ├── store/          # SQLite 存储、迁移、降采样
│   │   ├── monitor/        # 可用性监控调度
│   │   ├── alert/          # 告警引擎
│   │   ├── notify/         # telegram / smtp
│   │   ├── api/            # HTTP API
│   │   └── auth/           # 登录、会话、TOTP
│   └── probe/              # Agent 与 Server 共用的探测实现与参数校验
├── proto/                  # Protobuf 定义
├── web/                    # React 前端
├── deploy/
│   ├── systemd/
│   ├── docker/
│   └── install.sh
├── docs/
│   ├── DESIGN.md
│   ├── PROTOCOL.md
│   └── SECURITY.md
├── Makefile                # build / test / lint / fmt-check / proto
└── README.md
```

Agent 只依赖 `internal/agent`、`internal/probe` 和 `proto`，不能依赖 `internal/server`，由 lint 规则约束。

## 14. 技术选型

| 领域 | 选型 | 理由 |
| --- | --- | --- |
| Go 版本 | 最新稳定版 | |
| 主机指标 | `github.com/shirou/gopsutil/v4` | 跨平台、成熟 |
| WebSocket | `github.com/coder/websocket` | API 简洁、支持 context、维护活跃 |
| 序列化 | `google.golang.org/protobuf` | 官方实现 |
| ICMP | `github.com/prometheus-community/pro-bing` | 支持非特权 UDP ping |
| DNS | `github.com/miekg/dns` | 可指定解析服务器和记录类型 |
| SQLite | `modernc.org/sqlite` | 纯 Go，无 CGO |
| 数据库迁移 | 内置简单版本化 SQL 迁移 | 避免引入重依赖 |
| HTTP 路由 | 标准库 `net/http`（Go 1.22+ 路由） | 够用、无依赖 |
| 密码哈希 | `golang.org/x/crypto/argon2` | |
| TOTP | `github.com/pquerna/otp` | |
| 邮件 | `github.com/wneessen/go-mail` | 支持 STARTTLS/SSL，维护活跃 |
| 日志 | 标准库 `log/slog` | |
| 配置 | YAML + 环境变量 | |
| 前端 | React 18、TypeScript、Vite、React Router、TanStack Query、uPlot | |
| Lint | `golangci-lint`（含 depguard）、ESLint、Prettier | |

## 15. 里程碑

| 阶段 | 内容 | 产出 |
| --- | --- | --- |
| M0 设计 | 本文档、协议草案、安全模型 | docs/ |
| M1 骨架 | 仓库结构、proto、Agent 采集 + WSS 上报、Server 网关 + 内存 Hub、最简概览页 | 能看到实时主机数据 |
| M2 存储与面板 | SQLite、降采样、历史曲线、登录 / TOTP、Agent 管理与一键安装 | 可内部试用 |
| M3 可用性监控 | http/tcp/icmp/dns/tls/push、Server 与 Agent 执行、监控页面 | 覆盖常用的探测类型 |
| M4 告警通知 | 规则引擎、状态机、Telegram / 邮件、维护窗口、月流量 | 可正式内部使用 |
| M5 打磨 | 状态页、多入口择优、备用 HTTPS 通道、备份、Docker、文档完善 | 达到开源条件 |
| v2（可选） | 多地监控仲裁、更多平台、PostgreSQL 存储 | |

## 16. 取舍与风险

| 取舍 / 风险 | 说明与应对 |
| --- | --- |
| 不做远程命令 | 失去"批量执行"便利；运维操作用 Ansible / SSH 等专业工具完成 |
| 不做远程升级 | 升级需要逐台执行脚本；20 台规模可接受，也可用 Ansible 批量执行 |
| SQLite 单机 | 无高可用；靠每日备份 + 快速恢复，20 台规模足够 |
| Server 被攻破 | 攻击者能看到监控数据、修改探测任务（让 Agent 发起 HTTP/TCP 等探测请求），但**无法在 Agent 上执行代码**；可通过 Agent 本地 `probes.enabled=false` 或 `deny_cidrs` 限制 |
| Agent token 泄露 | 只能冒充该主机上报假数据；面板一键重置 token |
| 单执行节点误报 | v1 用重试次数缓解，v2 做多地仲裁 |
| CDN 禁用 WebSocket | 备用 HTTPS 通道（M5） |
