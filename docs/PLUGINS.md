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
                                 （官方插件也可以一次性：sudo acagent plugin trust --official）
                                                ▼
                                   Agent 以子进程运行插件 ──JSON──▶ 面板里的插件页面
```

- **插件 ID 就是插件包的 sha256。** 改动任何一个字节都是另一个插件。
- **面板只能下发，不能让插件运行。** 每台主机都要由管理员在本机信任：第三方插件按包逐个信任，更新后要重新信任；
  AxT-Team 签名的官方插件可以在主机上一次性信任，之后官方插件和它们的更新直接运行（见 2.3）。
- **插件的配置都在面板里填写。** 插件在 `plugin.json` 里声明配置项，面板据此生成表单；密钥类配置项只发给 Agent（见 3.1.1）。
- 所有主机用同一个 Agent 程序，`plugins.enabled` 默认关闭，不开启就和没有这个功能一样。
- **插件也可以只有页面**，不在主机上运行任何东西：读取面板里已有的数据做分析和展示（见 2.5、3.4）。

## 2. 使用

### 2.1 在主机上开启插件

`/etc/acagent/config.yaml`：

```yaml
plugins:
  enabled: true
```

重启 Agent（`systemctl restart acagent`）。随附的 systemd 单元和安装脚本写入的单元都带有 `StateDirectory=acagent`，
插件包保存在 `/var/lib/acagent/plugins`。

也可以在安装时就开启：**主机 → 添加主机** 里打开“开启插件”，安装命令会带上下面的参数，不用再到主机上改配置。

| Linux（install.sh） | Windows（install.ps1） | 作用 |
| --- | --- | --- |
| `--plugins` | `-Plugins` | 写入 `plugins: enabled: true` |
| `--trust-official` | `-TrustOfficial` | 同上，并执行 `acagent plugin trust -y --official`（见 2.3） |
| `--docker` | 无 | 在 systemd 单元里加 `SupplementaryGroups=docker`，让插件能访问 `docker.sock`（见 2.4） |

重新执行安装命令时不带这些参数，已有的 `plugins:` 配置和 docker 组设置会保留。

| 配置项 | 默认值 | 说明 |
| --- | --- | --- |
| `enabled` | `false` | 是否接受 Server 下发的插件 |
| `dir` | `/var/lib/acagent/plugins` | 插件包、解包后的文件、插件数据 |
| `trust_file` | `/etc/acagent/trusted-plugins` | 信任记录，应归 root 所有，Agent 用户不可写 |
| `max_plugins` | `20` | 最多接受多少个插件 |
| `max_package_mb` | `64` | 单个插件包的大小上限 |

### 2.2 在面板里安装和下发

1. **插件商店**：从插件仓库安装，或上传一个 zip 包。安装只是把包保存在面板上。
2. 在 **已安装** 列表里点插件的设置按钮，进入插件配置页：选择下发范围（不下发 / 指定主机 / 全部主机）、填写配置、卸载。
   插件声明了 `config_schema` 时，配置是一张表单；没有声明的插件仍然直接编辑 JSON。
3. 配置页的 **主机状态** 显示每台主机的状态，**在主机上信任** 给出要在主机上执行的命令。
4. 侧边栏 **插件** 分类下是这个插件自己的页面，整个内容区都交给插件。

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
      "icon": "hand",
      "url": "hello-1.0.0.zip",
      "sha256": "<插件包的 sha256>",
      "size": 1829,
      "signature": "<官方签名，可省略>"
    }
  ]
}
```

`url` 可以是相对于索引文件的地址。面板下载后会核对 `sha256`，不一致就拒绝安装。
任何人都可以维护仓库；仓库里的名称、作者、描述没有经过验证。
`signature` 是官方签名（格式见 3.5.1）。面板用 ACAgent 内置的 AxT-Team 公钥校验它：校验通过的显示“官方”标签，
没有签名的显示“第三方”；写了签名但校验不通过的拒绝安装。标签只看签名，不看下载地址，也不看包里填写的作者。
官方插件仓库是 [AxT-Team/acagent-plugins-store](https://github.com/AxT-Team/acagent-plugins-store)。
手动上传的包可以在上传接口加 `?signature=<签名>` 保留官方身份。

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

**官方插件一次性信任。** 在主机上执行一次：

```console
$ sudo acagent plugin trust --official
```

之后，面板下发的包只要带有有效的 AxT-Team 官方签名就会运行，包括以后的更新，不用逐个信任。
签名的私钥只在官方插件仓库的 CI 里，面板没有，所以面板被攻破也只能下发 AxT-Team 签过名的包。
第三方插件不受影响，仍要用 `acagent plugin trust <sha256>` 逐个信任。撤销用 `acagent plugin untrust --official`。
`acagent plugin list` 会把带官方签名的包标成 `signed by AxT-Team`，按官方信任运行的显示 `official`。

| 命令 | 作用 |
| --- | --- |
| `acagent plugin list` | 已下载的插件包和信任状态 |
| `acagent plugin info <id>` | 查看包的清单、命令和文件列表 |
| `acagent plugin trust [-y] <id>` | 信任一个已下载的包；ID 可以只写前 12 位以上 |
| `acagent plugin trust [-y] <file.zip>` | 预先信任一个本地文件的内容（面板下发前就可以做） |
| `acagent plugin trust [-y] --official` | 信任所有带官方签名的包，包括以后的更新 |
| `acagent plugin untrust <id>` | 撤销信任，Agent 在 15 秒内停止插件 |
| `acagent plugin untrust --official` | 撤销官方信任；没有逐个信任过的官方插件在 15 秒内停止 |

配置文件不在默认位置时加 `-config`：`acagent plugin -config /path/config.yaml list`。

### 2.4 插件需要更多权限时

插件是 Agent 的子进程，继承 Agent 服务的全部限制（`deploy/acagent.service`）：非 root 的动态用户、
文件系统只读、`MemoryDenyWriteExecute`、`MemoryMax=128M` 等。常见情况：

- **要访问 `docker.sock`**：`SupplementaryGroups=docker`。用安装脚本安装的主机可以直接重新执行安装命令并加上 `--docker`。
  注意 docker 组能控制 Docker，相当于这台主机的 root 权限
- **用 Node、Java 等带 JIT 的运行时**：`MemoryDenyWriteExecute=no`，并调大 `MemoryMax`
- **要读某个目录**：确保 Agent 用户可读；要写则加 `ReadWritePaths=`

用 `sudo systemctl edit acagent` 写成 drop-in。注意放宽的是整个 Agent 服务，对所有插件都生效。
官方不替插件放宽任何限制，这一步由主机管理员决定。

### 2.5 插件页面能做什么

带页面的插件装上后，它的页面占据面板的整个内容区，布局和内容都由插件自己决定。

- 页面可以**联网**：加载外部的脚本、样式、图片，调用外部接口。
- 页面可以**读取面板里的监控数据**（主机、指标、监控、告警、文件、进程、分组、状态页），不需要逐项授权。
  用的是当前打开页面的用户的身份。
- 页面**不能写**：不能调用面板的任何修改接口，也拿不到登录会话。
- 页面**读不到**通知渠道（含凭据）、API Key、用户、偏好设置和其他插件。

也就是说，一个带页面的插件可以把它读到的监控数据发到外部。主机名、进程名、监控地址对你来说敏感时，
只安装你信得过的插件。

## 3. 开发插件

一个插件是一个 zip 包，根目录有 `plugin.json`，加上要运行的程序（脚本或二进制，语言不限）。
完整的例子见插件仓库 [AxT-Team/acagent-plugins-store](https://github.com/AxT-Team/acagent-plugins-store/tree/main/plugins) 里的官方插件。

```sh
cd hello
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
  "icon": "hand",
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
| `config_schema` | 否 | 配置项的声明，面板据此生成配置表单，见 3.1.1 |
| `icon` | 否 | 面板里显示的图标，填 [Lucide](https://lucide.dev/icons) 的图标名，例如 `container`、`bot`。不填或名称不存在时显示拼图图标 |

`command` 和 `page` 至少要有一个。没有 `command` 的插件只有页面：不会下发到主机，也不需要在主机上信任。

包的限制：zip 最大 64 MB，解包后最大 256 MB，最多 2000 个文件；不能有符号链接、绝对路径或 `..`。
解包出的文件都带可执行权限，不依赖 zip 里记录的权限位。

#### 3.1.1 `config_schema`：配置表单

```json
"config_schema": {
  "fields": [
    { "key": "include_stopped", "type": "boolean", "label": { "zh-CN": "包含已停止的容器", "en-US": "Include stopped containers" }, "default": true },
    { "key": "max_containers", "type": "integer", "label": "Max containers", "min": 1, "max": 500, "default": 100 },
    { "key": "exclude_names", "type": "string_list", "label": "Excluded containers" },
    {
      "key": "endpoints", "type": "list", "label": "Endpoints", "required": true, "max_items": 10,
      "fields": [
        { "key": "base_url", "type": "string", "label": "Base URL", "required": true, "placeholder": "https://api.openai.com/v1" },
        { "key": "api_key", "type": "secret", "label": "API Key" },
        { "key": "probe_mode", "type": "select", "default": "models",
          "options": [{ "value": "models", "label": "List models" }, { "value": "chat", "label": "Chat" }] }
      ]
    }
  ]
}
```

面板按 `fields` 的顺序生成表单，保存的结果就是交给插件的配置对象（`ACAGENT_PLUGIN_CONFIG` 指向的文件），
键名就是 `key`。上面的声明保存出来是：

```json
{ "include_stopped": true, "max_containers": 100, "exclude_names": ["watchtower"],
  "endpoints": [{ "base_url": "https://api.openai.com/v1", "api_key": "sk-…", "probe_mode": "models" }] }
```

| 字段 | 说明 |
| --- | --- |
| `key` | 必填。小写字母开头，小写字母、数字、`_`，最长 40 个字符；同一层内不能重复 |
| `type` | 必填，见下表 |
| `label` `help` `placeholder` | 显示用。一个字符串，或按语言写的对象 `{"zh-CN": "…", "en-US": "…"}`；没有 `label` 时显示 `key` |
| `required` | 为空时不能保存 |
| `default` | 配置里还没有这一项时表单填入的值，类型必须符合 `type` |
| `min` `max` | `number` 和 `integer` 的范围 |
| `options` | `select` 的选项：`[{"value": "…", "label": …}]`，1～64 个，`value` 不能重复 |
| `fields` `max_items` | `list` 每一项的字段，和每项最多几条（默认 20，最大 100） |

| `type` | 表单控件 | 配置里的值 |
| --- | --- | --- |
| `string` | 单行输入 | 字符串，最长 2048 字节 |
| `text` | 多行输入 | 字符串，最长 8192 字节 |
| `secret` | 密码输入 | 字符串，最长 2048 字节，见下文 |
| `number` / `integer` | 数字输入 | 数字 / 整数 |
| `boolean` | 开关 | `true` / `false` |
| `select` | 下拉选择 | 选中项的 `value` |
| `string_list` | 每行一项 | 字符串数组，最多 100 项 |
| `list` | 可增删的一组子表单 | 对象数组；`list` 里不能再嵌套 `list` |

一个层级最多 64 个字段。清单里的 `config_schema` 不合法时整个包会被拒绝。面板保存时按声明校验，
声明以外的键保持原样。没有设置的项不会出现在配置里，插件要自己处理缺省值。

**密钥（`secret`）**

- 配置原样保存在面板的数据库里，原样下发给 Agent，插件读到的是真实的值。
- 面板接口返回配置时，每个已保存的密钥都换成 `********@<路径>`（例如 `********@api_key`、
  `********@endpoints.0.api_key`），管理员也看不到原值。表单里显示“已保存，留空保持不变”。
- 保存时，以 `********` 开头的值换回它所指的已保存的密钥；只能换回同名的密钥字段，指不到的就删掉。
  所以删除或调整 `list` 里的项不会让密钥错位。
- 插件页面收到的 `acagent:data` 里**没有**任何 `secret` 字段（连掩码也删掉）。
- `secret` 不能有 `default`。

所以插件不需要再从主机的环境变量或文件读取 API Key 一类的凭据，直接声明一个 `secret` 字段即可。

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
| `ACAGENT_PLUGIN_CONFIG` | 一个 JSON 文件的路径，内容是面板里填写的插件配置（一个 JSON 对象，最大 16 KB，默认 `{}`），`secret` 字段是真实的值。文件只有 Agent 用户可读 |

配置来自面板，也就是来自 Server。**不要把配置里的值当作命令或路径直接执行**，否则信任你插件的主机
就等于把执行权交给了面板。

### 3.3 插件页面

没有 `page` 的插件，面板用通用视图显示每台主机最新的一条 JSON。

有 `page` 时，侧边栏里这个插件的页面就是你的 HTML，占据整个内容区，面板不加标题和边距。
它就是一个普通网页：

- 包里的其他文件用相对地址引用（`<script src="app.js">`、`<link href="css/style.css">`、图片、字体），
  可以分目录，单个文件上限 16 MB。
- 可以联网：用 CDN 上的库、调用外部接口都可以。
- 可以用表单、弹窗、下载，可以打开新窗口。

唯一的边界是：页面在一个沙箱 iframe 里，没有面板的登录会话，不能直接请求面板的 API，
`localStorage`、Cookie 这类按来源保存的存储也不可用。面板的数据通过下面的 `window.acagent` 读取，只能读。

```html
<script src="/api/public/plugin-sdk.js"></script>
<script>
  // 面板推送的数据，变化时会再次调用
  acagent.onData((msg) => {
    // msg.theme   "dark" | "light"
    // msg.plugin  { id, name, title, version, config }
    // msg.hosts   [{ agent_id, agent_name, online, state,
    //                report: { ts, ok, data, error } | null }]
    render(msg);
  });
</script>
```

`state` 是 `pending`、`disabled`、`rejected`、`downloading`、`untrusted`、`running`、`error` 之一。
`config` 是管理员在面板里填的配置。把上报的内容写进页面时请用 `textContent`，不要拼 HTML。

#### 官方样式与组件（可选）

想让页面和面板长得一样、并且自动跟随明暗主题，引入面板提供的样式表即可，不需要自己写配色：

```html
<link rel="stylesheet" href="/api/public/plugin-ui.css">
<script src="/api/public/plugin-sdk.js"></script>

<div class="ac-page">
  <div class="ac-header">
    <div><h1 class="ac-title">我的插件</h1><p class="ac-sub">一句话说明</p></div>
    <div class="ac-actions"><button class="ac-btn">刷新</button></div>
  </div>
  <div class="ac-grid ac-grid-3">
    <div class="ac-card"><div class="ac-stat-label">主机</div><div class="ac-stat-value">12</div></div>
  </div>
  <div class="ac-section ac-table-wrap">
    <table class="ac-table">…</table>
  </div>
</div>
```

`plugin-sdk.js` 会把面板当前的主题写到 `<html data-theme="light|dark">` 上并在切换时更新，样式表据此换色。

| 类别 | 类名 |
| --- | --- |
| 布局 | `ac-page`、`ac-header`、`ac-title`、`ac-sub`、`ac-actions`、`ac-section`、`ac-section-title`、`ac-stack`、`ac-row`、`ac-grid`（自适应列）、`ac-grid-2` / `-3` / `-4` |
| 卡片与指标 | `ac-card`、`ac-card-title`、`ac-stat-label`、`ac-stat-value`、`ac-stat-hint` |
| 表格 | `ac-table-wrap`、`ac-table`、`ac-num`（右对齐的数字列） |
| 状态 | `ac-badge`、`ac-dot`、`ac-bar`（进度条，内放 `<i style="width:42%">`），都可加 `ac-ok` / `ac-warn` / `ac-err`，`ac-badge` 另有 `ac-info` |
| 控件 | `ac-btn`（加 `ac-primary` 为主按钮）、`ac-input`、`ac-select`、`ac-tabs` + `ac-tab`（当前项加 `ac-active`） |
| 文字与提示 | `ac-muted`、`ac-mono`、`ac-ok-text`、`ac-warn-text`、`ac-err-text`、`ac-off`、`ac-note`、`ac-empty` |

自己画的部分（图表、自定义组件）可以直接用颜色变量，它们同样随主题变化：
`--ac-text`、`--ac-muted`、`--ac-faint`、`--ac-surface`、`--ac-hover`、`--ac-border`、`--ac-border-strong`、
`--ac-accent`、`--ac-green`、`--ac-red`、`--ac-amber`（后四种各有 `-soft` 的浅底色）、`--ac-tint`、`--ac-radius`、`--ac-sans`、`--ac-mono`。

`window.acagent` 上另有几个小工具：

```js
acagent.theme;                    // "light" | "dark"
acagent.onTheme((t) => redraw()); // 立即调用一次，主题切换时再调用，适合重画图表
acagent.h("td", { class: "ac-num" }, 42); // 创建元素，文字按文本写入，不会被当成 HTML
```

这套样式是可选的：不引入它，页面的布局和配色完全由你决定，只是需要自己根据 `acagent.theme` 处理暗色模式。
完整的例子见插件仓库里的 [`docker-monitor`](https://github.com/AxT-Team/acagent-plugins-store/tree/main/plugins/docker-monitor) 和 [`openai-monitor`](https://github.com/AxT-Team/acagent-plugins-store/tree/main/plugins/openai-monitor)。

### 3.4 读取面板数据

`acagent.get(path)` 请面板替页面发一个 GET 请求，返回 Promise。完整例子见
[`docker-monitor`](https://github.com/AxT-Team/acagent-plugins-store/tree/main/plugins/docker-monitor) 的 `app.js`。

```js
const hosts = await acagent.get("/api/agents");
const points = await acagent.get("/api/agents/" + hosts[0].id + "/metrics?range=24h");
```

可以读的路径：

| 数据 | 路径 |
| --- | --- |
| 主机与概览 | `/api/overview`、`/api/agents`、`/api/agents/{id}`、`/api/agents/{id}/metrics?range=15m\|1h\|6h\|24h\|7d` |
| 监控 | `/api/monitors`、`/api/monitors/{id}/results`、`/api/monitors/{id}/latency` |
| 告警 | `/api/alerts`、`/api/alert-rules` |
| 文件 | `/api/files`、`/api/files/{id}/results` |
| 进程 | `/api/processes/config`、`/api/processes/hosts`、`/api/processes/hosts/{id}`、`/api/processes/events`、`/api/processes/whitelist` |
| 分组与状态页 | `/api/groups`、`/api/groups/{id}/status`、`/api/groups/{id}/latency`、`/api/status-theme` |
| 本插件的上报记录 | `/api/plugins/{本插件 id}/reports?agent_id=…` |

- 返回的内容与面板自己的 API 相同，字段见 `web/src/api/types.ts`。
- 只有 GET。通知渠道、API Key、用户、偏好设置、其他插件不能读，结果是 `not permitted`。
- 读到的内容与只读账户看到的一致：监控的请求头、请求体和推送令牌不会出现在结果里。
- 用的是当前打开页面的用户的身份。
- 同时最多 16 个进行中的请求。

不想用这个脚本也可以直接用 `postMessage`：向 `parent` 发 `{type: "acagent:ready"}` 后会收到
`{type: "acagent:data", …}`；发 `{type: "acagent:api", id, path}` 会收到
`{type: "acagent:api:result", id, ok, data | error}`。

### 3.5 发布

把 zip 放到任何能下载的地方，在仓库索引里写上地址和 sha256（见 2.2）。
建议同时公开源码和构建方式，让使用者可以自己核对 sha256。

#### 3.5.1 官方签名

官方插件仓库的 CI 给每个包签名，写进索引的 `signature`：

- 算法：Ed25519。
- 签名的内容：ASCII 字符串 `acagent-plugin-v1:` 加上 zip 的 sha256（64 位小写十六进制），不带换行。
  sha256 覆盖包的每个字节，所以签名只对这一个包有效。
- `signature`：64 字节签名的标准 Base64（带 `=` 填充）。
- 公钥内置在 `acagent` 和 `acserver` 里（`internal/plugin/official.go`），可以有多把，用来轮换。
- 私钥是 32 字节 Ed25519 种子的 Base64，只放在插件仓库 CI 的机密变量里。

仓库自带的工具：

```sh
go run ./scripts/plugin-sign keygen signing.key        # 生成私钥，打印公钥
go run ./scripts/plugin-sign sign signing.key pkg.zip   # 打印 "sha256 签名"；KEYFILE 写 - 时读环境变量 ACAGENT_SIGNING_KEY
go run ./scripts/plugin-sign verify pkg.zip <签名>      # 用内置公钥校验
```

在 CI 里用 Python 签名：

```python
import base64, hashlib, os
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

key = Ed25519PrivateKey.from_private_bytes(base64.b64decode(os.environ["ACAGENT_SIGNING_KEY"]))
sha = hashlib.sha256(open(path, "rb").read()).hexdigest()
signature = base64.b64encode(key.sign(f"acagent-plugin-v1:{sha}".encode())).decode()
```

第三方插件不需要也不能签官方签名，正常发布即可。
