import type { AgentFeatures, FileState, ProcessFlag } from "../api/types";
import type { Tone } from "../components/ui/Badge";
import type { StatusKind } from "../components/ui/StatusIcon";
import { t } from "../i18n";

export const KB = 1024;
export const MB = 1024 ** 2;
export const GB = 1024 ** 3;

// Fixed error codes reported by the agent's file scanner.
const fileErrors: Record<string, string> = {
  rejected_by_agent: t("该主机没有开启文件统计"),
  path_not_allowed: t("路径不在该主机允许统计的目录内"),
  not_found: t("路径不存在"),
  permission_denied: t("Agent 没有权限读取该路径"),
  unsupported_file_type: t("路径不是普通文件或目录"),
  scan_failed: t("统计失败"),
  invalid_task: t("参数无效"),
};

export function fileError(code: string | undefined): string {
  if (!code) {
    return t("统计失败");
  }
  return fileErrors[code] ?? code;
}

export const fileStateKind: Record<FileState, StatusKind> = {
  breach: "down",
  error: "offline",
  pending: "pending",
  ok: "up",
};

export const fileStateLabel: Record<FileState, string> = {
  breach: t("超限"),
  error: t("异常"),
  pending: t("等待"),
  ok: t("正常"),
};

export const processFlagMeta: Record<ProcessFlag, { label: string; tone: Tone; desc: string }> = {
  deleted_exe: { label: t("文件已删除"), tone: "red", desc: t("可执行文件已被删除，常见于挖矿和木马程序") },
  temp_exec: { label: t("临时目录"), tone: "red", desc: t("从 /tmp、/dev/shm 等临时目录运行") },
  new: { label: t("新程序"), tone: "amber", desc: t("不在白名单中") },
  high_cpu: { label: t("CPU 高"), tone: "amber", desc: t("CPU 占用持续超过阈值") },
  high_mem: { label: t("内存高"), tone: "amber", desc: t("内存占用持续超过阈值") },
};

export function isSuspicious(flag: ProcessFlag): boolean {
  return flag === "new" || flag === "temp_exec" || flag === "deleted_exe";
}

function normPath(p: string): string {
  let s = p.replace(/\\/g, "/");
  if (/^[a-zA-Z]:/.test(s)) {
    s = s.toLowerCase();
  }
  return s.length > 1 ? s.replace(/\/+$/, "") : s;
}

// pathAllowed mirrors the agent's check: the path must be one of the
// allowed roots or lie below one.
export function pathAllowed(path: string, roots: string[] | null | undefined): boolean {
  const p = normPath(path.trim());
  return (roots ?? []).some((r) => {
    const root = normPath(r);
    return p === root || p.startsWith(root === "/" ? "/" : `${root}/`);
  });
}

// fileAccess explains whether a host can run a file watch on a path.
export function fileAccess(features: AgentFeatures | undefined, path: string): string | null {
  if (!features?.files) {
    return t("未开启文件统计");
  }
  if (path && !pathAllowed(path, features.file_roots)) {
    return t("路径不在允许的目录内");
  }
  return null;
}

// literal escapes glob characters so an exact path can be a whitelist pattern.
export function literal(s: string): string {
  return s.replace(/[*?[]/g, (c) => `[${c}]`);
}

export const filesSnippet = `deep:
  files:
    enabled: true
    allow_paths:
      - /var/log
      - /var/cache`;

export const processesSnippet = t("deep:\n  processes:\n    enabled: true\n    # include_cmdline: true   # 上报命令行（会自动脱敏）");
