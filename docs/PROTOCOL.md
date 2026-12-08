# ACAgent 通信协议

消息定义以 [`proto/acagent.proto`](../proto/acagent.proto) 为准，本文说明它们怎么配合使用。

本文描述 acagent 与 acserver 之间的通信协议。浏览器与 acserver 之间使用普通的 JSON REST API
和 JSON WebSocket，不在本文范围内。

## 1. 传输层

| 项 | 约定 |
| --- | --- |
| 通道 | `wss://<host>/agent/ws`，WebSocket 二进制帧，每帧一个 `Envelope` |
| 鉴权 | HTTP 头 `Authorization: Bearer <agent_token>`，握手阶段校验，失败返回 401 且不升级 |
| 协议版本 | HTTP 头 `X-ACAgent-Protocol: 1`，Server 不支持时返回 426 |
| 单帧上限 | 1 MB，超出直接断开连接 |
| 压缩 | 不启用 permessage-deflate（Protobuf 已足够紧凑，且部分 CDN 对扩展协商支持不一） |
| 心跳 | Agent 每 25 秒发送 `Ping`，Server 回 `Pong`；连续 3 次无响应视为断线 |

## 2. 消息方向

| 方向 | 消息 | 用途 |
| --- | --- | --- |
| Agent → Server | `Hello` | 建连后第一条消息，报告身份、版本、主机信息、本地最后确认的 seq |
| Agent → Server | `HostInfo` | 主机静态信息变化时重报 |
| Agent → Server | `MetricsReport` | 周期指标（可批量） |
| Agent → Server | `ProbeResults` | 探测结果（可批量） |
| Agent → Server | `FileReports` | 文件统计结果（可批量，仅本地开启 `deep.files` 时） |
| Agent → Server | `ProcessSnapshot` | 进程列表（仅本地开启 `deep.processes` 时） |
| Agent → Server | `PluginStatus` | 每个下发插件在本机的状态（未开启、待信任、运行中等） |
| Agent → Server | `PluginReport` | 已信任插件输出的一条 JSON 数据 |
| Agent → Server | `Ping` | 心跳 |
| Server → Agent | `HelloAck` | 返回服务器时间、上报间隔、任务版本、续传起点 |
| Server → Agent | `Ack` | 确认已持久化到某个 seq |
| Server → Agent | `TaskSync` | 全量下发该 Agent 需要执行的探测任务、文件统计任务、进程上报间隔和插件列表 |
| Server → Agent | `SetReportInterval` | 临时调整上报间隔 |
| Server → Agent | `Pong` | 心跳响应 |

**Server → Agent 方向只有上面 5 种消息**，都是固定结构的数据。协议中不存在、以后也不会加入
"执行命令""打开终端""传输文件""升级程序"之类的消息类型。Agent 收到未知类型的消息直接丢弃并记录日志。

插件不改变这一点：`TaskSync.plugins` 只列出插件包的 sha256、名称、大小和配置。插件包由 Agent 用自己的 token
从 `GET /agent/plugins/{sha256}` 下载（Server 只向被分配了该插件的 Agent 提供），校验 sha256 后保存；
是否运行由主机本地的信任文件决定，协议里没有能让它运行的消息。见 [PLUGINS.md](./PLUGINS.md)。

## 3. 可靠投递

- Agent 为每条需要确认的上报（`MetricsReport`、`ProbeResults`、`FileReports`、`ProcessSnapshot`、`HostInfo`）分配单调递增的 `seq`，
  `seq` 持久化在本地状态文件中，重启后不回退。
- Server 落库后发送 `Ack{up_to_seq}`，表示 `<= up_to_seq` 的数据均已持久化。
- Agent 收到 Ack 后从本地环形缓冲中移除对应数据；未确认的数据在重连后补发。
- `HelloAck.resume_from_seq` 告诉 Agent 从哪里开始补发（Server 已有的最大 seq + 1）。
- Server 按 `(agent_id, seq)` 去重，重复数据直接确认、不重复写入。
- 环形缓冲满时丢弃最旧数据，并在下一次 `MetricsReport` 中通过 `dropped_count` 告知 Server，面板展示数据缺口。

## 4. 任务同步

- `TaskSync` 每次都是**全量**任务列表 + 版本号，Agent 用新列表整体替换旧列表，避免增量同步出错。
- Agent 在 `Hello` 中带上本地任务版本号，版本一致时 Server 不重发。
- Agent 在执行前对每个任务做本地校验（类型白名单、参数范围、本地 `deny_cidrs`），不合法的任务跳过，
  并在 `ProbeResults` 中以 `error="rejected_by_agent"` 返回，便于在面板上发现。
- 文件统计任务同理：本地未开启 `deep.files` 时以 `rejected_by_agent` 返回，路径不在 `allow_paths` 内时以
  `path_not_allowed` 返回。`FileReport.error` 只会是固定的错误代码。
- `process_watch` 为空表示 Server 不需要进程列表；本地未开启 `deep.processes` 时 Agent 忽略该字段。
- Agent 在 `HostInfo.features` 中报告本地开启了哪些深入监控项，Server 只用它在面板上提示，不能修改。

## 5. 消息定义

所有消息都包在 `Envelope` 的 `oneof body` 里，每个 WebSocket 帧一个 `Envelope`。主要结构：

| 消息 | 主要字段 |
| --- | --- |
| `Hello` | Agent 版本、主机信息、本地任务版本、当前入口的 RTT |
| `HostInfo` | 系统、内核、架构、CPU 型号与核数、内存与磁盘总量、虚拟化类型、`AgentFeatures`（本地开启的深入监控项） |
| `MetricsReport` | `seq`、`MetricSample[]`（CPU、负载、内存、各挂载点、网络、连接数、进程数、温度等）、`dropped_count` |
| `ProbeResults` | `seq`、`ProbeResult[]`（任务 ID、是否成功、延迟、状态码、错误） |
| `FileReports` / `ProcessSnapshot` | 文件统计结果；按程序合并的进程列表 |
| `PluginStatus` / `PluginReport` | 每个插件的状态；插件输出的一条 JSON |
| `HelloAck` | 服务器时间、上报间隔、任务版本、`resume_from_seq` |
| `TaskSync` | 版本号、`ProbeTask[]`（`HttpSpec` / `TcpSpec` / `IcmpSpec` / `DnsSpec` / `TlsSpec`）、`FileTask[]`、`ProcessWatch`、`PluginTask[]` |
| `SetReportInterval` | 临时上报间隔和持续时间 |
| `Ack` / `Ping` / `Pong` | 确认序号；心跳 |

修改协议后执行 `make proto` 重新生成 Go 代码。

## 6. 版本演进规则

- 只新增字段，不修改或复用已有字段编号；废弃字段用 `reserved` 标记。
- 新增消息类型时，老版本 Agent 会按"未知消息"丢弃，因此新功能必须在老版本上可降级。
- 协议大版本变化（不兼容）时提升 `X-ACAgent-Protocol`，Server 在一段时间内同时支持新旧两个版本。
