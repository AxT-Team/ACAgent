# 参与开发

欢迎提交 Issue 和 Pull Request。安全漏洞请不要公开提交，见 [安全模型](docs/SECURITY.md#10-漏洞报告)。

## 环境

- Go 1.26 或更新版本
- Node.js 22 或更新版本
- `protoc` 和 `protoc-gen-go`（只在修改 `proto/acagent.proto` 时需要）

## 目录结构

```text
cmd/acserver/       Server 入口
cmd/acagent/        Agent 入口
internal/agent/     采集、探测执行、文件统计、进程监控、插件运行、本地缓冲、传输
internal/server/    Agent 网关、实时数据、存储、监控调度、告警、通知、插件服务、HTTP API、认证
internal/probe/     Agent 与 Server 共用的探测实现与参数校验
internal/filescan/  Agent 与 Server 共用的文件统计实现与参数校验
internal/plugin/    Agent 与 Server 共用的插件包格式与校验
proto/              Protobuf 协议定义
web/                React + TypeScript + Vite 前端，构建后嵌入 acserver
examples/plugins/   示例插件
deploy/             systemd 单元、Dockerfile、docker-compose、配置模板
scripts/            检查与打包脚本
docs/               文档
```

## 本地运行

```bash
mkdir -p dev && cp deploy/server.example.yaml dev/server.yaml && cp deploy/agent.example.yaml dev/agent.yaml
# 把 dev/server.yaml 的 data_dir 改成 ./dev/data，agent.yaml 的 endpoints 改成 ws://127.0.0.1:8080/agent/ws，
# token 填在面板里添加主机时生成的值

make web                                          # 构建前端到 web/dist（acserver 通过 go:embed 内嵌）
go run ./cmd/acserver -config ./dev/server.yaml   # 默认监听 127.0.0.1:8080
go run ./cmd/acagent -config ./dev/agent.yaml     
cd web && npm run dev                             # 前端开发服务器 :5173，/api 代理到 ACSERVER_URL
```

配置模板见 `deploy/server.example.yaml` 和 `deploy/agent.example.yaml`。

前端可以不连后端运行：`VITE_MOCK=1 npm run dev`，加 `VITE_MOCK_ROLE=viewer` 以只读成员身份查看。
状态页的自定义 HTML 和 JavaScript 只在 acserver 返回的沙箱页面中运行，开发服务器上不会执行。

## 检查与构建

```bash
make fmt-check    # gofmt
make lint         # go vet、Agent 依赖检查、前端类型检查
make test         # Go 测试
make build        # bin/acserver、bin/acagent
make package TARGETS="linux/arm64 windows/amd64"   # 打包到 dist/，架构可用 amd64 arm64 armv7 386
make proto        # 重新生成 Protobuf 代码
```

提交前请确保 `make fmt-check lint test` 通过，前端改动另外执行 `cd web && npm run build`。

`scripts/check-agent-imports.sh` 检查 Agent 的代码没有引入 `os/exec`、`plugin` 等包（插件模块
`internal/agent/plugins` 除外）。这是项目安全模型的一部分，请不要为了实现功能绕过它，原因见
[安全模型](docs/SECURITY.md)。

## CI

| 工作流 | 触发 | 内容 |
| --- | --- | --- |
| `ci` | push 到 main、Pull Request | 格式、lint、测试，以及 linux/amd64 的打包，产物上传为工件 |
| `ci`（手动运行并勾选“全平台构建”） | Actions 页面 | 额外执行 `release` 的全平台构建，可选推送 Docker 镜像 |
| `release` | 手动运行，或推送 `v*` tag | 全部平台的压缩包与 `SHA256SUMS`；tag 或勾选后发布 GitHub Release，并推送 Docker 镜像 |

## Pull Request

- 一个 PR 只做一件事，说明改了什么、为什么改。
- 新功能和修复请附带测试。
- 修改协议时遵守 [通信协议](docs/PROTOCOL.md#6-版本演进规则) 里的兼容规则。
- 不接受为 Agent 增加远程命令、终端、文件读写或远程升级之类能力的改动。
