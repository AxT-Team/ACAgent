# ACAgent 插件

插件用来扩展监控项目：Docker 容器、某个接口的用量、磁盘 SMART……任何能用一个程序采集、用 JSON 表达的东西。
基础 Agent 保持轻量，需要的主机再装需要的插件。

> **插件是第三方程序。** ACAgent 官方不审核、不担保任何插件。被信任的插件在主机上以 Agent 服务的权限运行，
> 没有独立的沙箱。安装和信任插件的人自行承担风险。安全模型见 [SECURITY.md](./SECURITY.md) 3.6 节。

## 1. 工作方式

```text
插件仓库 / 本地 zip ──安装──▶ 面板 ──下发──▶ Agent（下载，校验 sha256，待信任）
                                                │
                              主机管理员在本机： sudo acagent plugin trust <sha256>
                                                ▼
                                   Agent 以子进程运行插件 ──JSON──▶ 面板里的插件页面
```

- **插件 ID 就是插件包的 sha256。** 改动任何一个字节都是另一个插件。
- **面板只能下发，不能让插件运行。** 每台主机都要由管理员在本机信任一次；插件更新后要重新信任。
- 所有主机用同一个 Agent 程序，`plugins.enabled` 默认关闭，不开启就和没有这个功能一样。
- **插件也可以只有页面**，不在主机上运行任何东西：读取面板里已有的数据做分析和展示（见 2.5、3.4）。

## 2. 使用

### 2.1 在主机上开启插件

`/etc/acagent/config.yaml`：

```yaml
plugins:
  enabled: true
```

重启 Agent（`systemctl restart acagent`）。随附的 systemd 单元已经带有 `StateDirectory=acagent`，
插件包保存在 `/var/lib/acagent/plugins`。

| 配置项 | 默认值 | 说明 |
| --- | --- | --- |
| `enabled` | `false` | 是否接受 Server 下发的插件 |
| `dir` | `/var/lib/acagent/plugins` | 插件包、解包后的文件、插件数据 |
| `trust_file` | `/etc/acagent/trusted-plugins` | 信任记录，应归 root 所有，Agent 用户不可写 |
| `max_plugins` | `20` | 最多接受多少个插件 |
| `max_package_mb` | `64` | 单个插件包的大小上限 |

### 2.2 在面板里安装和下发

1. **插件商店**：从插件仓库安装，或上传一个 zip 包。安装只是把包保存在面板上。
2. 安装后侧边栏 **Plugins** 分类下出现这个插件的页面。在"下发与设置"里选择主机并下发。
3. "主机"页会显示每台主机的状态和要执行的信任命令。

安装、上传、下发都只有管理员可以操作，每一步都会提示风险。

插件仓库是一个 JSON 文件的地址，在插件商店的"插件仓库"里设置：

```json
{
  "plugins": [
    {
      "name": "hello",
      "title": "示例插件",
      "version": "1.0.0",
      "description": "……",
      "author": "……",
      "homepage": "https://example.com/hello",
      "url": "hello-1.0.0.zip",
      "sha256": "<插件包的 sha256>",
      "size": 1829
    }
  ]
}
```

`url` 可以是相对于索引文件的地址。面板下载后会核对 `sha256`，不一致就拒绝安装。
任何人都可以维护仓库；仓库里的名称、作者、描述没有经过验证。

### 2.3 在主机上信任

```console
$ sudo acagent plugin list
ccdfad949a95…d47007  NOT TRUSTED  hello 1.0.0

$ sudo acagent plugin trust ccdfad949a95a912b2d6e0832beaf1b95a356beed7001156865e464db3d47007
Plugin   示例插件 (hello) 1.0.0
ID       ccdfad949a95a912b2d6e0832beaf1b95a356beed7001156865e464db3d47007
Author   AxT-Team (as written by the package; not verified)
Runs     sh run.sh
Mode     every 30s
Files    3, 2 KB packed
...
Type yes to trust this plugin:
```

命令打印的内容读自主机上已下载的包。**以这里显示的为准，而不是面板上的描述**；ID 或内容和预期不符就不要信任。
Agent 会在 15 秒内启动插件，不需要重启。

| 命令 | 作用 |
| --- | --- |
| `acagent plugin list` | 已下载的插件包和信任状态 |
| `acagent plugin info <id>` | 查看包的清单、命令和文件列表 |
| `acagent plugin trust [-y] <id>` | 信任一个已下载的包；ID 可以只写前 12 位以上 |
| `acagent plugin trust [-y] <file.zip>` | 预先信任一个本地文件的内容（面板下发前就可以做） |
| `acagent plugin untrust <id>` | 撤销信任，Agent 在 15 秒内停止插件 |

配置文件不在默认位置时加 `-config`：`acagent plugin -config /path/config.yaml list`。

### 2.4 插件需要更多权限时

插件是 Agent 的子进程，继承 Agent 服务的全部限制（`deploy/acagent.service`）：非 root 的动态用户、
文件系统只读、`MemoryDenyWriteExecute`、`MemoryMax=128M` 等。常见情况：

- **要访问 `docker.sock`**：`SupplementaryGroups=docker`
- **用 Node、Java 等带 JIT 的运行时**：`MemoryDenyWriteExecute=no`，并调大 `MemoryMax`
- **要读某个目录**：确保 Agent 用户可读；要写则加 `ReadWritePaths=`

用 `sudo systemctl edit acagent` 写成 drop-in。注意放宽的是整个 Agent 服务，对所有插件都生效。
官方不替插件放宽任何限制，这一步由主机管理员决定。

### 2.5 允许插件读取面板数据

插件可以在清单里声明它的页面要读取哪些面板数据（主机、指标、监控、告警等）。安装后默认**不允许**；
管理员在插件的"设置"里看到它要读的内容，确认后才生效，随时可以撤销。更新插件后需要重新允许。

- 只读，按声明的范围放行；通知渠道凭据、API Key、用户、设置、插件管理和一切写操作都不在可声明的范围内。
- 数据由面板替页面读取，用的是**当前打开页面的用户**的身份，所以只读用户看到的也不会超出他本来能看到的。
- 页面不能联网，读到的数据留在浏览器里的这个页面中。

## 3. 开发插件

一个插件是一个 zip 包，根目录有 `plugin.json`，加上要运行的程序（脚本或二进制，语言不限）。
完整例子见 [`examples/plugins/hello`](../examples/plugins/hello)。

```sh
cd examples/plugins/hello
zip -X ../hello.zip plugin.json run.sh page.html
sha256sum ../hello.zip   # 这就是插件 ID
```

### 3.1 `plugin.json`

```json
{
  "name": "hello",
  "title": "示例插件",
  "version": "1.0.0",
  "description": "每 30 秒上报登录用户数和负载。",
  "author": "you",
  "homepage": "https://example.com/hello",
  "mode": "interval",
  "interval_s": 30,
  "timeout_s": 10,
  "command": {
    "linux/amd64": ["./hello-linux-amd64"],
    "linux": ["sh", "run.sh"],
    "*": ["python3", "run.py"]
  },
  "page": "page.html"
}
```

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `name` | 是 | 小写字母、数字、连字符，1～40 个字符。面板上同名插件只保留一个版本，也是页面地址 `/plugins/<name>` |
| `version` | 是 | 最长 32 个字符 |
| `command` | 有 `page` 时可省略 | 要执行的命令（argv 数组，不经过 shell）。按 `os/arch`、`os`、`*` 的顺序匹配当前平台 |
| `title` `description` `author` `homepage` | 否 | 显示用。`homepage` 必须是 http(s) 地址 |
| `mode` | 否 | `interval`（默认）或 `daemon` |
| `interval_s` | 否 | `interval` 模式的运行间隔，5～86400，默认 60 |
| `timeout_s` | 否 | 单次运行的超时，1～600，默认 30（不超过间隔） |
| `page` | 否 | 包内一个 HTML 文件，作为插件在面板里的页面，最大 2 MB |
| `permissions` | 否 | 页面要读取的面板数据，见 3.4。需要有 `page` |

`command` 和 `page` 至少要有一个。没有 `command` 的插件只有页面：不会下发到主机，也不需要在主机上信任。

包的限制：zip 最大 64 MB，解包后最大 256 MB，最多 2000 个文件；不能有符号链接、绝对路径或 `..`。
解包出的文件都带可执行权限，不依赖 zip 里记录的权限位。

### 3.2 运行约定

- 工作目录是解包后的插件目录（每次启动都会从包重新解出，不要往里写东西）。
- **`interval`**：每个间隔运行一次命令，stdout 必须是**一个 JSON 文档**，退出码 0。
- **`daemon`**：命令一直运行，stdout **每行一个 JSON 文档**；最多每秒转发一条。进程退出后会被重新启动。
- 非 0 退出、超时、输出不是 JSON，都会作为一次失败上报，附带 stderr 的最后 1 KB。
- 单条数据最大 256 KB。Agent 停止插件时会结束它的整个进程组。

环境变量：

| 变量 | 内容 |
| --- | --- |
| `ACAGENT_PLUGIN_ID` | 插件包的 sha256 |
| `ACAGENT_PLUGIN_NAME` / `ACAGENT_PLUGIN_VERSION` | 清单里的名称和版本 |
| `ACAGENT_PLUGIN_DIR` | 解包后的插件目录 |
| `ACAGENT_PLUGIN_DATA` | 可写的数据目录，按插件名区分，更新版本后保留 |
| `ACAGENT_PLUGIN_CONFIG` | 一个 JSON 文件的路径，内容是面板里填写的插件配置（一个 JSON 对象，最大 16 KB，默认 `{}`） |

配置来自面板，也就是来自 Server。**不要把配置里的值当作命令或路径直接执行**，否则信任你插件的主机
就等于把执行权交给了面板。

### 3.3 插件页面

没有 `page` 的插件，面板用通用视图显示每台主机最新的一条 JSON。

有 `page` 时，面板在沙箱 iframe 里显示这个 HTML。页面**没有网络访问**：不能加载外部脚本、样式、图片，
不能调用任何接口，所有东西都要内联在这一个文件里（图片可以用 `data:`）。数据通过 `postMessage` 得到：

```html
<script>
  window.addEventListener("message", (ev) => {
    const msg = ev.data;
    if (!msg || msg.type !== "acagent:data") return;
    // msg.theme   "dark" | "light"
    // msg.plugin  { id, name, title, version }
    // msg.permissions  当前已被允许的权限，未允许时是 []
    // msg.hosts   [{ agent_id, agent_name, online, state,
    //                report: { ts, ok, data, error } | null }]
    render(msg);
  });
  // 页面高度变化时告诉面板
  new ResizeObserver(() => {
    parent.postMessage({ type: "acagent:height", height: document.body.scrollHeight }, "*");
  }).observe(document.body);
  // 准备好接收数据
  parent.postMessage({ type: "acagent:ready" }, "*");
</script>
```

`state` 是 `pending`、`disabled`、`rejected`、`downloading`、`untrusted`、`running`、`error` 之一。
数据变化时面板会再次发送 `acagent:data`。把插件上报的内容写进页面时请用 `textContent`，不要拼 HTML。

### 3.4 读取面板数据

在 `plugin.json` 里声明权限，页面就可以请面板替它读取数据。完整例子见
[`examples/plugins/fleet-report`](../examples/plugins/fleet-report)（只有页面的插件，汇总各主机 24 小时的负载）。

| 权限 | 可以读取（都是 GET） |
| --- | --- |
| `hosts` | `/api/agents`、`/api/agents/{id}`、`/api/overview` |
| `metrics` | `/api/agents/{id}/metrics?range=15m\|1h\|6h\|24h\|7d` |
| `monitors` | `/api/monitors`、`/api/monitors/{id}/results`、`/api/monitors/{id}/latency` |
| `alerts` | `/api/alerts`、`/api/alert-rules` |
| `files` | `/api/files`、`/api/files/{id}/results` |
| `processes` | `/api/processes/hosts`、`/api/processes/hosts/{id}`、`/api/processes/events`、`/api/processes/whitelist` |
| `groups` | `/api/groups` |

```js
const pending = new Map();
let seq = 0;
function api(path) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    parent.postMessage({ type: "acagent:api", id, path }, "*");
  });
}
window.addEventListener("message", (ev) => {
  const msg = ev.data;
  if (msg && msg.type === "acagent:api:result") {
    const p = pending.get(msg.id);
    pending.delete(msg.id);
    if (p) msg.ok ? p.resolve(msg.data) : p.reject(new Error(msg.error));
  }
});

const hosts = await api("/api/agents");
```

- 返回的内容与面板自己的 API 相同，字段见 `web/src/api/types.ts`。
- 权限未被允许、路径不在声明范围内时，结果是 `{ ok: false, error: "not permitted" }`。
  先看 `acagent:data` 里的 `permissions` 再决定请求什么。
- 同时最多 8 个进行中的请求。
- 只声明真正用到的权限：管理员在允许前会看到完整列表。

### 3.5 发布

把 zip 放到任何能下载的地方，在仓库索引里写上地址和 sha256（见 2.2）。
建议同时公开源码和构建方式，让使用者可以自己核对 sha256。
