// English names for the mock data, so previews and screenshots in en-US do
// not show Chinese sample names. Server-side templates are left untouched;
// the UI translates those itself.
const names: Record<string, string> = {
  "11 月 20 日 02:00–04:00（UTC+8）新加坡机房网络割接，期间 sg-proxy-01 可能短暂离线。":
    "Network maintenance in Singapore on Nov 20, 02:00–04:00 (UTC+8); sg-proxy-01 may be briefly offline.",
  "© 2026 Example Pay. 如有疑问请联系 support@example.com": "© 2026 Example Pay. Questions? Contact support@example.com",
  "香港、东京与新加坡的边缘节点和对外入口。": "Edge nodes and public entry points in Hong Kong, Tokyo and Singapore.",
  "列出容器的状态、重启次数和 CPU / 内存占用。需要 Agent 能访问 docker.sock。":
    "Lists container status, restart count and CPU / memory usage. The agent needs access to docker.sock.",
  "只有页面的插件：读取面板里各主机的数据做汇总，不在主机上运行。":
    "Page-only plugin: summarises host data from the dashboard and does not run on hosts.",
  "定期调用兼容 OpenAI 的接口，记录可用性、延迟和账户余额。":
    "Calls an OpenAI-compatible API on a schedule and records availability, latency and balance.",
  "通过 smartctl 读取磁盘健康状态、温度和已用寿命。": "Reads disk health, temperature and wear through smartctl.",
  "读取 stub_status，上报活动连接数和每秒请求数。": "Reads stub_status and reports active connections and requests per second.",
  "手动上传的插件（mock 不解析插件包）。": "Manually uploaded plugin (the mock does not parse packages).",
  "纯页面插件：经面板只读接口读取主机列表": "Page-only plugin: reads the host list through the read-only API",
  "各主机上的容器状态与资源占用": "Container status and resource usage on each host",
  "单个文件超过 500 MB（access.log）": "Single file over 500 MB (access.log)",
  "支付回调、数据库与缓存。": "Payment callbacks, database and cache.",
  "支付平台 · 服务状态": "Example Pay · Service status",
  "PostgreSQL 主库": "PostgreSQL primary",
  "OpenAI 接口用量": "OpenAI API usage",
  "Nginx 访问日志": "Nginx access logs",
  "Grafana 数据源": "Grafana data source",
  "从进程记录加入": "Added from process records",
  "备份任务心跳": "Backup job heartbeat",
  "CI 部署脚本": "CI deploy script",
  "Docker 容器": "Docker containers",
  "CPU 持续过高": "CPU high",
  "Nginx 状态": "Nginx status",
  "磁盘 SMART": "Disk SMART",
  "Java 应用": "Java app",
  "API 网关": "API gateway",
  "DNS 解析": "DNS lookup",
  "CPU 核合计": "CPU cores",
  " 个运行中": " running",
  '"主机"': '"Hosts"',
  '"在线"': '"Online"',
  亚太节点: "APAC nodes",
  支付业务: "Payments",
  内部工具: "Internal tools",
  负载报告: "Load report",
  香港出口: "HK egress",
  支付回调: "Payment callback",
  主站证书: "Main site cert",
  日志目录: "Log directory",
  核心转储: "Core dumps",
  内存不足: "Low memory",
  磁盘将满: "Disk almost full",
  服务故障: "Service down",
  主机离线: "Host offline",
  证书即将过期: "Certificate expiring",
  运维群: "Ops group",
  值班邮箱: "On-call mailbox",
  联系我们: "Contact",
  法兰克福: "Frankfurt",
  新加坡: "Singapore",
  洛杉矶: "Los Angeles",
  官网: "Website",
  控制台: "Console",
  香港: "Hong Kong",
  东京: "Tokyo",
  上海: "Shanghai",
  硅谷: "Silicon Valley",
};

const keys = Object.keys(names).sort((a, b) => b.length - a.length);

function text(s: string): string {
  if (!/[\u4e00-\u9fff]/.test(s)) return s;
  for (const k of keys) if (s.includes(k)) s = s.split(k).join(names[k]);
  return s;
}

export function toEnglish<T>(v: T): T {
  if (typeof v === "string") return text(v) as T;
  if (Array.isArray(v)) return v.map(toEnglish) as T;
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) out[k] = toEnglish(x);
    return out as T;
  }
  return v;
}
