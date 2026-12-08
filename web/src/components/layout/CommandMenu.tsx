import { CornerDownLeft, ExternalLink, Plus, Search } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../../api/client";
import type { Agent, Monitor } from "../../api/types";
import { useAuth } from "../../hooks/useAuth";
import { useScrollLock } from "../../hooks/useMediaQuery";
import { monitorKind } from "../../lib/status";
import { Kbd } from "../ui/Kbd";
import { StatusIcon } from "../ui/StatusIcon";
import { usePlugins } from "../../hooks/usePlugins";
import { navItems } from "./nav";
import { t } from "../../i18n";

const OPEN_EVENT = "acagent:command-menu";

export function openCommandMenu() {
  window.dispatchEvent(new Event(OPEN_EVENT));
}

interface Command {
  id: string;
  group: string;
  label: string;
  hint?: string;
  icon: ReactNode;
  run: () => void;
}

// CommandMenu is a Ctrl+K palette for jumping to pages, hosts and monitors.
export function CommandMenu() {
  const navigate = useNavigate();
  const { isAdmin } = useAuth();
  const { plugins } = usePlugins();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [monitors, setMonitors] = useState<Monitor[]>([]);
  const selectedRef = useRef<HTMLButtonElement>(null);
  useScrollLock(open);

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    const onOpen = () => setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(OPEN_EVENT, onOpen);
    };
  }, []);

  useEffect(() => {
    if (!open) {
      return;
    }
    setQuery("");
    setSelected(0);
    api
      .get<Agent[]>("/api/agents")
      .then(setAgents)
      .catch(() => undefined);
    api
      .get<Monitor[]>("/api/monitors")
      .then(setMonitors)
      .catch(() => undefined);
  }, [open]);

  useEffect(() => {
    selectedRef.current?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  if (!open) {
    return null;
  }

  const go = (to: string) => () => navigate(to);
  const commands: Command[] = [
    ...navItems(plugins).map((n) => ({
      id: `page:${n.to}`,
      group: t("跳转"),
      label: n.label,
      icon: <n.icon size={15} />,
      run: go(n.to),
    })),
    { id: "new:host", group: t("操作"), label: t("添加主机"), icon: <Plus size={15} />, run: go("/hosts?new=1") },
    { id: "new:monitor", group: t("操作"), label: t("新建监控"), icon: <Plus size={15} />, run: go("/monitors?new=1") },
    { id: "new:files", group: t("操作"), label: t("新建文件监控"), icon: <Plus size={15} />, run: go("/files?new=1") },
    { id: "new:rule", group: t("操作"), label: t("新建告警规则"), icon: <Plus size={15} />, run: go("/alerts?new=1") },
    {
      id: "open:status",
      group: t("操作"),
      label: t("打开公开状态页"),
      icon: <ExternalLink size={15} />,
      run: () => window.open("/status", "_blank"),
    },
    ...agents.map((a) => ({
      id: `host:${a.id}`,
      group: t("主机"),
      label: a.name,
      hint: a.group || a.host_info.platform,
      icon: <StatusIcon state={a.state.online ? "up" : "offline"} />,
      run: go(`/hosts/${a.id}`),
    })),
    ...monitors.map((m) => ({
      id: `monitor:${m.id}`,
      group: t("监控"),
      label: m.name,
      hint: m.type.toUpperCase(),
      icon: <StatusIcon state={monitorKind(m, m.status)} />,
      run: go(`/monitors?q=${encodeURIComponent(m.name)}`),
    })),
  ].filter((c) => isAdmin || !c.id.startsWith("new:"));

  const needle = query.trim().toLowerCase();
  const items = needle
    ? commands.filter((c) => c.label.toLowerCase().includes(needle) || (c.hint ?? "").toLowerCase().includes(needle))
    : commands;

  const choose = (c: Command) => {
    setOpen(false);
    c.run();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelected((s) => Math.min(s + 1, items.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelected((s) => Math.max(s - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (items[selected]) {
        choose(items[selected]);
      }
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  };

  return (
    <div className="modal-backdrop cmdk-backdrop" onMouseDown={() => setOpen(false)}>
      <div className="cmdk" onMouseDown={(e) => e.stopPropagation()}>
        <div className="cmdk-input">
          <Search size={16} />
          <input
            autoFocus
            value={query}
            placeholder={t("搜索页面、主机、监控…")}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelected(0);
            }}
            onKeyDown={onKeyDown}
          />
          <Kbd>Esc</Kbd>
        </div>
        <div className="cmdk-list">
          {items.length === 0 && (
            <div className="empty-hint" style={{ padding: 18 }}>
              {t("没有匹配的结果")}
            </div>
          )}
          {items.map((c, i) => (
            <div key={c.id}>
              {(i === 0 || items[i - 1].group !== c.group) && <div className="cmdk-group">{c.group}</div>}
              <button
                type="button"
                ref={i === selected ? selectedRef : undefined}
                className={`cmdk-item ${i === selected ? "sel" : ""}`}
                onMouseMove={() => setSelected(i)}
                onClick={() => choose(c)}
              >
                {c.icon}
                <span className="ellipsis">{c.label}</span>
                {c.hint && <span className="hint">{c.hint}</span>}
              </button>
            </div>
          ))}
        </div>
        <div className="cmdk-foot">
          <span>
            <Kbd>↑</Kbd>
            <Kbd>↓</Kbd>
            {t("选择")}
          </span>
          <span>
            <Kbd>
              <CornerDownLeft size={10} />
            </Kbd>
            {t("打开")}
          </span>
          <span className="spacer" />
          <span>ACAgent</span>
        </div>
      </div>
    </div>
  );
}
