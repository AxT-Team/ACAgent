import { BookOpen, ChevronRight, KeyRound } from "lucide-react";
import { useState } from "react";
import type { AgentCredentials } from "../api/types";
import { t } from "../i18n";
import { trustOfficialCommand } from "../lib/plugins";
import { CopyBox } from "./ui/CopyBox";
import { Field, FieldBlock, Segmented } from "./ui/Field";
import { NumberInput } from "./ui/NumberInput";
import { Switch } from "./ui/Switch";

export type InstallOs = "linux" | "windows" | "other";

// installOsOf maps the OS an agent reported to the installer to show.
export function installOsOf(os: string): InstallOs {
  if (os === "windows") return "windows";
  if (os === "" || os === "linux" || os === "darwin") return "linux";
  return "other";
}

export const deployDocs = "https://github.com/AxT-Team/ACAgent/blob/main/docs/DEPLOY.md";
const tls12 = "[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor 3072; ";

// scriptCommand runs the installer served by the panel at base with args.
function scriptCommand(base: string, windows: boolean, args: string): string {
  return windows
    ? `${tls12}& ([scriptblock]::Create((irm ${base}/install.ps1))) ${args}`
    : `curl -fsSL ${base}/install.sh | sudo sh -s -- ${args}`;
}

// maintenanceCommands returns the upgrade and uninstall commands for an
// installed agent, or null where there is no installer.
export function maintenanceCommands(base: string, os: InstallOs): { upgrade: string; uninstall: string } | null {
  if (os === "other") return null;
  const windows = os === "windows";
  return {
    upgrade: scriptCommand(base, windows, windows ? "-Upgrade" : "upgrade"),
    uninstall: scriptCommand(base, windows, windows ? "-Uninstall -Purge" : "uninstall --purge"),
  };
}

export function UninstallCommand({ os }: { os: InstallOs }) {
  const cmds = maintenanceCommands(window.location.origin, os);
  if (!cmds) return null;
  return <CopyBox text={cmds.uninstall} prompt={os === "windows" ? "PS>" : "$"} />;
}

// AgentMaintenance shows how to upgrade or remove the agent on a host.
export function AgentMaintenance({ os }: { os: InstallOs }) {
  const cmds = maintenanceCommands(window.location.origin, os);
  const prompt = os === "windows" ? "PS>" : "$";
  return (
    <div className="stack">
      {cmds ? (
        <>
          <p className="text-2 small">
            {os === "windows"
              ? t("在主机上以管理员身份打开 PowerShell 执行。")
              : t("在主机上以 root 执行，支持 systemd、OpenRC 和 macOS launchd。")}
          </p>
          <h4 className="inst-title">{t("升级")}</h4>
          <p className="text-2 small">{t("下载最新版本替换程序并重启服务，配置和插件数据保持不变。")}</p>
          <CopyBox text={cmds.upgrade} prompt={prompt} />
          <h4 className="inst-title">{t("卸载")}</h4>
          <p className="text-2 small">
            {t(
              "停止并删除服务、程序、配置和插件数据。去掉 {0} 会保留配置和数据。",
              os === "windows" ? "-Purge" : "--purge",
            )}
          </p>
          <CopyBox text={cmds.uninstall} prompt={prompt} />
        </>
      ) : (
        <p className="text-2 small">{t("这个系统没有安装脚本，按部署指南手动更新或卸载。")}</p>
      )}
      <div>
        <a className="btn btn-sm" href={deployDocs} target="_blank" rel="noreferrer noopener">
          <BookOpen size={13} />
          {t("部署指南：安装、更新与卸载")}
        </a>
      </div>
    </div>
  );
}

interface Options {
  backups: string;
  selection: "auto" | "ordered";
  interval: number;
  download: string;
  probes: boolean;
  files: boolean;
  paths: string;
  procs: boolean;
  cmdline: boolean;
  plugins: boolean;
  official: boolean;
  docker: boolean;
}

const DEFAULT_INTERVAL = 5;
const WS_RE = /^wss?:\/\/[^\s'"\\]+$/;

const lines = (s: string) =>
  s
    .split(/[\n,]/)
    .map((x) => x.trim())
    .filter(Boolean);

const shq = (v: string) => (/^[\w@%+=:,./-]+$/.test(v) ? v : `'${v.replace(/'/g, `'\\''`)}'`);
const psq = (v: string) => `'${v.replace(/'/g, "''")}'`;

interface Plan {
  endpoints: string[];
  badEndpoints: string[];
  paths: string[];
  badPaths: string[];
  badDownload: boolean;
}

function plan(creds: AgentCredentials, o: Options, windows: boolean): Plan {
  const backups = lines(o.backups).filter((e) => e !== creds.endpoint);
  const pathRE = windows ? /^[A-Za-z]:\\[^'"]*$/ : /^\/[^"\\]*$/;
  const paths = o.files ? lines(o.paths) : [];
  return {
    endpoints: [creds.endpoint, ...backups.filter((e) => WS_RE.test(e))],
    badEndpoints: backups.filter((e) => !WS_RE.test(e)),
    paths: paths.filter((p) => pathRE.test(p)),
    badPaths: paths.filter((p) => !pathRE.test(p)),
    badDownload: o.download.trim() !== "" && !/^https?:\/\/\S+$/.test(o.download.trim()),
  };
}

function linuxCommand(creds: AgentCredentials, o: Options, p: Plan, linux: boolean): string {
  const args = [...p.endpoints.flatMap((e) => ["--endpoint", shq(e)]), "--token", shq(creds.token)];
  if (p.endpoints.length > 1 && o.selection === "ordered") args.push("--selection", "ordered");
  if (o.interval !== DEFAULT_INTERVAL) args.push("--interval", String(o.interval));
  if (o.download.trim() && !p.badDownload) args.push("--download", shq(o.download.trim()));
  if (!o.probes) args.push("--no-probes");
  if (p.paths.length) args.push("--deep-files", shq(p.paths.join(",")));
  if (o.procs) args.push(o.cmdline ? "--deep-cmdline" : "--deep-processes");
  if (o.official) args.push("--trust-official");
  else if (o.plugins) args.push("--plugins");
  if (o.plugins && o.docker && linux) args.push("--docker");
  return scriptCommand(creds.base, false, args.join(" "));
}

function windowsCommand(creds: AgentCredentials, o: Options, p: Plan): string {
  const args = ["-Endpoint", p.endpoints.map(psq).join(","), "-Token", psq(creds.token)];
  if (p.endpoints.length > 1 && o.selection === "ordered") args.push("-Selection", "ordered");
  if (o.interval !== DEFAULT_INTERVAL) args.push("-Interval", String(o.interval));
  if (o.download.trim() && !p.badDownload) args.push("-Download", psq(o.download.trim()));
  if (!o.probes) args.push("-NoProbes");
  if (p.paths.length) args.push("-DeepFiles", psq(p.paths.join(",")));
  if (o.procs) args.push(o.cmdline ? "-DeepCmdline" : "-DeepProcesses");
  if (o.official) args.push("-TrustOfficial");
  else if (o.plugins) args.push("-Plugins");
  return scriptCommand(creds.base, true, args.join(" "));
}

function configYaml(creds: AgentCredentials, o: Options, p: Plan): string {
  const out = ["server:", "  endpoints:", ...p.endpoints.map((e) => `    - ${e}`)];
  out.push(`  selection: ${p.endpoints.length > 1 ? o.selection : "auto"}`, `  token: ${creds.token}`);
  if (o.interval !== DEFAULT_INTERVAL) out.push("report:", `  interval: ${o.interval}s`);
  if (!o.probes) out.push("probes:", "  enabled: false");
  if (p.paths.length || o.procs) out.push("deep:");
  if (p.paths.length) {
    out.push(
      "  files:",
      "    enabled: true",
      "    allow_paths:",
      ...p.paths.map((x) => `      - ${JSON.stringify(x)}`),
    );
  }
  if (o.procs) out.push("  processes:", "    enabled: true", `    include_cmdline: ${o.cmdline}`);
  if (o.plugins) out.push("plugins:", "  enabled: true");
  return out.join("\n") + "\n";
}

type CredTab = "install" | "manual";

export function Credentials({ creds, os = "linux" }: { creds: AgentCredentials; os?: InstallOs }) {
  const windows = os === "windows";
  const linux = os === "linux";
  const [tab, setTab] = useState<CredTab>(os === "other" ? "manual" : "install");
  const [advanced, setAdvanced] = useState(false);
  const [o, setO] = useState<Options>({
    backups: "",
    selection: "auto",
    interval: DEFAULT_INTERVAL,
    download: "",
    probes: true,
    files: false,
    paths: windows ? "" : "/var/log,/var/cache",
    procs: false,
    cmdline: false,
    plugins: false,
    official: false,
    docker: false,
  });
  const set = <K extends keyof Options>(k: K, v: Options[K]) => setO((prev) => ({ ...prev, [k]: v }));
  const p = plan(creds, o, windows);
  const manual = tab === "manual" || os === "other";
  const command = windows ? windowsCommand(creds, o, p) : linuxCommand(creds, o, p, linux);
  const manualHint =
    os === "windows"
      ? t("写入 C:\\ProgramData\\acagent\\config.yaml 后重启 acagent 服务。")
      : os === "other"
        ? t("从 Release 下载对应平台的压缩包，把下面的内容保存为配置文件，然后运行 acagent -config <配置文件>。")
        : t("写入 /etc/acagent/config.yaml 后重启 acagent 服务。");

  return (
    <div className="stack">
      <div className="notice">
        <KeyRound size={14} />
        <span>{t("Token 只显示这一次，关闭后无法再次查看。丢失可以在主机详情页重置。")}</span>
      </div>
      {os !== "other" && (
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: "install", label: t("一键安装") },
            { value: "manual", label: t("手动配置") },
          ]}
        />
      )}
      {manual ? (
        <>
          <p className="text-2 small">{manualHint}</p>
          <CopyBox text={configYaml(creds, o, p)} />
          {o.official && (
            <>
              <p className="text-2 small">{t("然后执行下面的命令信任官方插件：")}</p>
              <CopyBox
                text={windows ? "acagent plugin trust --official" : trustOfficialCommand}
                prompt={windows ? "PS>" : "$"}
              />
            </>
          )}
        </>
      ) : (
        <>
          <p className="text-2 small">
            {windows
              ? t(
                  "在目标服务器上以管理员身份打开 PowerShell 执行，会安装二进制、写入配置并注册为开机自启的 Windows 服务。",
                )
              : t(
                  "在目标服务器上以 root 执行，会安装二进制、写入配置并注册系统服务（systemd、OpenRC 或 macOS launchd）。",
                )}
          </p>
          <CopyBox text={command} prompt={windows ? "PS>" : "$"} />
        </>
      )}

      <section className="inst-group">
        <h4 className="inst-title">{t("监控")}</h4>
        <Switch
          checked={o.probes}
          onChange={(v) => set("probes", v)}
          label={t("执行可用性探测")}
          hint={t("运行面板下发的 Ping、TCP、HTTP 探测任务。关闭后这台主机只上报自身指标")}
        />
        <Switch
          checked={o.files}
          onChange={(v) => set("files", v)}
          label={t("开启文件统计")}
          hint={t("统计指定目录的大小和文件数，只读取元数据")}
        />
        {o.files && (
          <div className="inst-sub">
            <Field
              label={t("允许统计的目录")}
              hint={
                p.badPaths.length
                  ? t("以下目录不是绝对路径，已忽略：{0}", p.badPaths.join("，"))
                  : t("用逗号分隔，面板只能统计这些目录及其子目录")
              }
            >
              <input
                className="input mono"
                value={o.paths}
                onChange={(e) => set("paths", e.target.value)}
                placeholder={windows ? "C:\\logs,D:\\data" : "/var/log,/var/cache"}
              />
            </Field>
          </div>
        )}
        <Switch
          checked={o.procs}
          onChange={(v) => setO((prev) => ({ ...prev, procs: v, cmdline: v && prev.cmdline }))}
          label={t("开启进程监控")}
          hint={t("上报进程列表用于白名单比对")}
        />
        {o.procs && (
          <div className="inst-sub">
            <Switch
              checked={o.cmdline}
              onChange={(v) => set("cmdline", v)}
              label={t("上报命令行")}
              hint={t("命令行里的密码、token 等参数会自动脱敏")}
            />
          </div>
        )}
      </section>

      <section className="inst-group">
        <h4 className="inst-title">{t("插件")}</h4>
        <Switch
          checked={o.plugins}
          onChange={(v) =>
            setO((prev) => ({ ...prev, plugins: v, official: v && prev.official, docker: v && prev.docker }))
          }
          label={t("开启插件")}
          hint={t("接受面板下发的插件，插件的配置都在面板里填写。每个插件仍要在主机上信任后才会运行")}
        />
        {o.plugins && (
          <div className="inst-sub">
            <Switch
              checked={o.official}
              onChange={(v) => set("official", v)}
              label={t("信任官方插件")}
              hint={t("AxT-Team 签名的插件和它们的更新直接运行，不用逐个信任；第三方插件仍要逐个信任")}
            />
            {linux && (
              <Switch
                checked={o.docker}
                onChange={(v) => set("docker", v)}
                label={t("允许插件访问 Docker")}
                hint={t(
                  "把 Agent 加入 docker 组，Docker 监控插件需要。docker 组能控制 Docker，相当于这台主机的 root 权限",
                )}
              />
            )}
          </div>
        )}
      </section>

      <section className="inst-group">
        <button
          type="button"
          className={`inst-toggle ${advanced ? "open" : ""}`}
          aria-expanded={advanced}
          onClick={() => setAdvanced(!advanced)}
        >
          <ChevronRight size={13} />
          {t("连接与上报")}
        </button>
        {advanced && (
          <div className="inst-fields">
            <Field label={t("上报间隔（秒）")} hint={t("1–60 秒，默认 5 秒")}>
              <NumberInput
                value={o.interval}
                onChange={(v) => set("interval", v ?? DEFAULT_INTERVAL)}
                min={1}
                max={60}
              />
            </Field>
            <Field
              label={t("备用连接地址")}
              hint={
                p.badEndpoints.length
                  ? t("以下地址不是 ws:// 或 wss:// 开头，已忽略：{0}", p.badEndpoints.join("，"))
                  : t("可选，每行一个，例如经过 CDN 的地址。主地址：{0}", creds.endpoint)
              }
              full
            >
              <textarea
                className="textarea mono"
                rows={2}
                value={o.backups}
                onChange={(e) => set("backups", e.target.value)}
                placeholder="wss://probe-cdn.example.com/agent/ws"
              />
            </Field>
            {p.endpoints.length > 1 && (
              <FieldBlock label={t("选择方式")} full>
                <Segmented
                  value={o.selection}
                  onChange={(v) => set("selection", v)}
                  options={[
                    { value: "auto", label: t("按延迟自动选择") },
                    { value: "ordered", label: t("按顺序使用") },
                  ]}
                  fill
                />
              </FieldBlock>
            )}
            {!manual && (
              <Field
                label={t("下载地址")}
                hint={
                  p.badDownload
                    ? t("需要以 http:// 或 https:// 开头，已忽略")
                    : t("可选，默认从 GitHub Release 下载。可以填内网镜像的目录地址")
                }
                full
              >
                <input
                  className="input mono"
                  value={o.download}
                  onChange={(e) => set("download", e.target.value)}
                  placeholder="https://github.com/AxT-Team/ACAgent/releases/latest/download"
                />
              </Field>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
