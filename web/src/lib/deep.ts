import type { AgentFeatures, FileState, ProcessFlag } from "../api/types";
import type { Tone } from "../components/ui/Badge";
import type { StatusKind } from "../components/ui/StatusIcon";

export const KB = 1024;
export const MB = 1024 ** 2;
export const GB = 1024 ** 3;

// Fixed error codes reported by the agent's file scanner.
const fileErrors: Record<string, string> = {
  rejected_by_agent: "该主机没有开启文件统计",
  path_not_allowed: "路径不在该主机允许统计的目录内",
  not_found: "路径不存在",
  permission_denied: "Agent 没有权限读取该路径",
  unsupported_file_type: "路径不是普通文件或目录",
  scan_failed: "统计失败",
  invalid_task: "参数无效",
};

export function fileError(code: string | undefined): string {
  if (!code) {
    return "统计失败";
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
  breach: "超限",
  error: "异常",
  pending: "等待",
  ok: "正常",
};

export const processFlagMeta: Record<ProcessFlag, { label: string; tone: Tone; desc: string }> = {
  deleted_exe: { label: "文件已删除", tone: "red", desc: "可执行文件已被删除，常见于挖矿和木马程序" },
  temp_exec: { label: "临时目录", tone: "red", desc: "从 /tmp、/dev/shm 等临时目录运行" },
  new: { label: "新程序", tone: "amber", desc: "不在白名单中" },
  high_cpu: { label: "CPU 高", tone: "amber", desc: "CPU 占用持续超过阈值" },
  high_mem: { label: "内存高", tone: "amber", desc: "内存占用持续超过阈值" },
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
    return "未开启文件统计";
  }
  if (path && !pathAllowed(path, features.file_roots)) {
    return "路径不在允许的目录内";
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

export const processesSnippet = `deep:
  processes:
    enabled: true
    # include_cmdline: true   # 上报命令行（会自动脱敏）`;
