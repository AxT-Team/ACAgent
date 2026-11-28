# ACAgent 通信协议

> 状态：草案（v1）。正式定义以 `proto/` 目录下的 `.proto` 文件为准。

本文描述 acagent 与 acserver 之间的通信协议。浏览器与 acserver 之间使用普通的 JSON REST API
和 JSON WebSocket，不在本文范围内。

## 1. 传输层

| 项 | 约定 |
| --- | --- |
| 主通道 | `wss://<host>/api/agent/ws`，WebSocket 二进制帧，每帧一个 `Envelope` |
| 备用通道（M5） | `POST https://<host>/api/agent/push`，请求体为 `EnvelopeBatch`，响应体为 `EnvelopeBatch` |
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

## 5. Protobuf 定义草案

```protobuf
syntax = "proto3";

package acagent.v1;

option go_package = "github.com/AxT-Team/ACAgent/proto/acagentv1";

// ---------- 外层封装 ----------

message Envelope {
  oneof body {
    // Agent -> Server
    Hello hello = 1;
    HostInfo host_info = 2;
    MetricsReport metrics = 3;
    ProbeResults probe_results = 4;
    Ping ping = 5;
    FileReports file_reports = 6;
    ProcessSnapshot processes = 7;

    // Server -> Agent
    HelloAck hello_ack = 16;
    Ack ack = 17;
    TaskSync task_sync = 18;
    SetReportInterval set_report_interval = 19;
    Pong pong = 20;
  }
}

message EnvelopeBatch {
  repeated Envelope items = 1;
}

// ---------- Agent -> Server ----------

message Hello {
  string agent_version = 1;
  uint64 last_acked_seq = 2;
  uint64 tasks_version = 3;
  int64 agent_time_unix_ms = 4;
  HostInfo host_info = 5;
  string endpoint = 6;          // 当前使用的入口，便于面板展示
  uint32 endpoint_rtt_ms = 7;
}

message HostInfo {
  uint64 seq = 1;
  string hostname = 2;
  string os = 3;                // linux / freebsd / windows
  string platform = 4;          // ubuntu 24.04 等
  string kernel = 5;
  string arch = 6;
  string cpu_model = 7;
  uint32 cpu_cores = 8;
  uint64 mem_total = 9;
  uint64 swap_total = 10;
  uint64 disk_total = 11;
  string virtualization = 12;
  int64 boot_time_unix = 13;
  AgentFeatures features = 14;  // 本地开启的深入监控项
}

// Agent 本地配置中开启的深入监控项，只能在主机上修改，Server 只能读取。
message AgentFeatures {
  bool files = 1;
  repeated string file_roots = 2;  // 允许统计的目录（deep.files.allow_paths）
  bool processes = 3;
  bool process_cmdline = 4;        // 是否上报命令行
}

message MetricsReport {
  uint64 seq = 1;
  repeated MetricSample samples = 2;
  uint64 dropped_count = 3;
}

message MetricSample {
  int64 ts_unix_ms = 1;
  float cpu_percent = 2;
  float load1 = 3;
  float load5 = 4;
  float load15 = 5;
  uint64 mem_used = 6;
  uint64 swap_used = 7;
  uint64 disk_used = 8;
  repeated DiskUsage disks = 9;
  uint64 disk_read_bps = 10;
  uint64 disk_write_bps = 11;
  uint64 net_in_bps = 12;
  uint64 net_out_bps = 13;
  uint64 net_in_total = 14;     // 自开机以来累计
  uint64 net_out_total = 15;
  uint32 tcp_conns = 16;
  uint32 udp_conns = 17;
  uint32 process_count = 18;
  uint64 uptime_seconds = 19;
  repeated Temperature temperatures = 20;
}

message DiskUsage {
  string mountpoint = 1;
  uint64 used = 2;
  uint64 total = 3;
}

message Temperature {
  string sensor = 1;
  float celsius = 2;
}

message ProbeResults {
  uint64 seq = 1;
  repeated ProbeResult results = 2;
}

message ProbeResult {
  string task_id = 1;
  int64 ts_unix_ms = 2;
  bool ok = 3;
  uint32 latency_ms = 4;
  uint32 status_code = 5;       // http 状态码
  float packet_loss = 6;        // icmp 丢包率 0~1
  int64 cert_expire_unix = 7;   // tls 证书到期时间
  string error = 8;             // 截断到 256 字节
}

message Ping {
  int64 agent_time_unix_ms = 1;
}

message FileReports {
  uint64 seq = 1;
  repeated FileReport reports = 2;
}

// 只包含文件元数据（大小、数量、修改时间），不包含任何文件内容。
message FileReport {
  string task_id = 1;
  int64 ts_unix_ms = 2;
  bool ok = 3;
  uint64 total_bytes = 4;
  uint64 file_count = 5;
  uint64 dir_count = 6;
  repeated FileEntry top_files = 7;  // 最大的若干个文件
  bool truncated = 8;                // 达到条目上限或超时，结果偏小
  uint32 denied_count = 9;           // 无权限读取的目录数
  uint32 duration_ms = 10;
  string error = 11;                 // 固定的错误代码，见 filescan 包
}

message FileEntry {
  string path = 1;                   // 相对于任务路径，截断到 256 字节
  uint64 size = 2;
  int64 mtime_unix = 3;
}

message ProcessSnapshot {
  uint64 seq = 1;
  int64 ts_unix_ms = 2;
  uint32 total = 3;                  // 进程总数（不含内核线程）
  repeated ProcessGroup groups = 4;  // 按 可执行文件 + 用户 合并
  bool truncated = 5;
}

message ProcessGroup {
  string name = 1;
  string exe = 2;                    // 可执行文件路径；无权限时取 argv[0]（仅绝对路径），否则为空
  bool exe_deleted = 3;              // 可执行文件已被删除
  string user = 4;
  uint32 count = 5;                  // 实例数
  float cpu_percent = 6;             // 合计，单核满载为 100
  uint64 rss = 7;                    // 合计
  int32 pid = 8;                     // 最新启动的实例
  int32 ppid = 9;
  string parent = 10;                // 父进程名
  int64 start_unix_ms = 11;
  string cmdline = 12;               // 仅本地开启 include_cmdline 时上报，已脱敏并截断
}

// ---------- Server -> Agent ----------

message HelloAck {
  int64 server_time_unix_ms = 1;
  uint32 report_interval_s = 2;
  uint64 resume_from_seq = 3;
  uint64 tasks_version = 4;
}

message Ack {
  uint64 up_to_seq = 1;
}

message TaskSync {
  uint64 version = 1;
  repeated ProbeTask tasks = 2;
  repeated FileTask file_tasks = 3;
  ProcessWatch process_watch = 4;    // 为空表示 Server 不需要进程列表
}

// 统计一个文件或目录的大小和数量。只读取元数据，不打开文件内容，
// 路径必须位于 Agent 本地 deep.files.allow_paths 之内。
message FileTask {
  string id = 1;
  uint32 interval_s = 2;             // >= 60
  uint32 timeout_s = 3;              // 1 ~ 60
  string path = 4;                   // 绝对路径
  repeated string patterns = 5;      // 可选，按文件名匹配的通配符，最多 8 个
  uint32 max_depth = 6;              // 0 不限（仍受 Agent 本地上限约束），<= 64
  uint32 min_age_s = 7;              // 只统计修改时间早于该秒数的文件
  uint32 top_n = 8;                  // 回传最大的前 N 个文件，0 ~ 10
}

message ProcessWatch {
  uint32 interval_s = 1;             // 15 ~ 3600，不低于 Agent 本地下限
}

message ProbeTask {
  string id = 1;
  uint32 interval_s = 2;        // >= 20
  uint32 timeout_s = 3;         // 1 ~ 30

  oneof spec {
    HttpSpec http = 10;
    TcpSpec tcp = 11;
    IcmpSpec icmp = 12;
    DnsSpec dns = 13;
    TlsSpec tls = 14;
  }
}

message HttpSpec {
  string url = 1;               // 仅 http / https
  string method = 2;            // GET / HEAD / POST
  map<string, string> headers = 3;
  string body = 4;              // POST 时可选，<= 4 KB
  uint32 expect_status_min = 5;
  uint32 expect_status_max = 6;
  string keyword = 7;
  bool keyword_invert = 8;
  bool follow_redirects = 9;    // 最多 5 次，且仅 http / https
  bool ignore_tls_error = 10;
}

message TcpSpec {
  string host = 1;
  uint32 port = 2;
}

message IcmpSpec {
  string host = 1;
  uint32 count = 2;             // 1 ~ 10
  float max_loss = 3;
}

message DnsSpec {
  string name = 1;
  string record_type = 2;       // A / AAAA / CNAME / MX / TXT / NS
  string resolver = 3;          // 可选，host:port
  string expect = 4;            // 可选
}

message TlsSpec {
  string host = 1;
  uint32 port = 2;
  string sni = 3;
  uint32 warn_days = 4;
}

message SetReportInterval {
  uint32 interval_s = 1;        // 1 ~ 60
  uint32 duration_s = 2;        // 生效时长，到期恢复默认；<= 600
}

message Pong {
  int64 server_time_unix_ms = 1;
}
```

## 6. 版本演进规则

- 只新增字段，不修改或复用已有字段编号；废弃字段用 `reserved` 标记。
- 新增消息类型时，老版本 Agent 会按"未知消息"丢弃，因此新功能必须在老版本上可降级。
- 协议大版本变化（不兼容）时提升 `X-ACAgent-Protocol`，Server 在一段时间内同时支持新旧两个版本。
