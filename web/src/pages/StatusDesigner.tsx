import {
  ChevronDown,
  ChevronUp,
  Code,
  ExternalLink,
  Eye,
  LayoutTemplate,
  Monitor,
  Paintbrush,
  Plus,
  RotateCcw,
  Smartphone,
  Tablet,
  Type,
  Upload,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "../api/client";
import type { PublicStatus, StatusGroup, StatusSection, StatusTheme } from "../api/types";
import { useConfirm } from "../components/feedback/Confirm";
import { useToast } from "../components/feedback/Toast";
import { Badge } from "../components/ui/Badge";
import { Field, FieldBlock, Segmented } from "../components/ui/Field";
import { Switch } from "../components/ui/Switch";
import { useScrollLock } from "../hooks/useMediaQuery";
import { defaultSections, presets, resolveTheme, sectionMeta, themeExamples } from "../lib/statusTheme";

export type DesignTarget = { kind: "group"; group: StatusGroup } | { kind: "default" };

type Tab = "theme" | "brand" | "layout" | "code";
type Device = "desktop" | "tablet" | "mobile";

const deviceWidth: Record<Device, string> = { desktop: "100%", tablet: "820px", mobile: "390px" };
const accents = ["#3b82f6", "#0ea5e9", "#14b8a6", "#22c55e", "#eab308", "#f97316", "#f43f5e", "#a855f7"];
const maxImage = 200 * 1024;

function readImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (file.size > maxImage) {
      reject(new Error("图片不能超过 200 KB，更大的图片请填写图片地址"));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("读取图片失败"));
    reader.readAsDataURL(file);
  });
}

function bytesText(s: string | undefined): string {
  const n = new TextEncoder().encode(s ?? "").length;
  return n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} KB`;
}

// StatusDesigner edits a status page's theme next to a live preview. The
// preview is the real status page (sandboxed when served by acserver); the
// draft and the data to show are sent to it with postMessage.
export function StatusDesigner({
  target,
  onClose,
  onSaved,
}: {
  target: DesignTarget;
  onClose: () => void;
  onSaved: () => void;
}) {
  const confirm = useConfirm();
  const toast = useToast();
  const group = target.kind === "group" ? target.group : null;
  const [saved, setSaved] = useState<StatusTheme | null>(group ? (group.theme ?? {}) : null);
  const [draft, setDraft] = useState<StatusTheme>(group?.theme ?? {});
  const [tab, setTab] = useState<Tab>("theme");
  const [device, setDevice] = useState<Device>("desktop");
  const [view, setView] = useState<"edit" | "preview">("edit");
  useScrollLock(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [data, setData] = useState<PublicStatus | null>(null);
  const [frameKey, setFrameKey] = useState(0);
  const [frameJS, setFrameJS] = useState<string | undefined>(group?.theme?.js);
  const frame = useRef<HTMLIFrameElement>(null);
  const ready = useRef(false);

  const dirty = saved !== null && JSON.stringify(saved) !== JSON.stringify(draft);
  const set = (patch: Partial<StatusTheme>) => setDraft((d) => ({ ...d, ...patch }));
  const resolved = resolveTheme(draft);
  const name = group?.name ?? "默认状态页";
  const src = group ? `/status/${group.slug}?preview=1` : "/status?preview=1";
  const publicURL = group ? (group.public ? `/status/${group.slug}` : null) : "/status";

  useEffect(() => {
    if (target.kind === "default") {
      api
        .get<StatusTheme>("/api/status-theme")
        .then((t) => {
          setSaved(t ?? {});
          setDraft(t ?? {});
          setFrameJS(t?.js);
        })
        .catch((err) => setError((err as Error).message));
    }
  }, [target.kind]);

  // the preview cannot fetch a private group's data itself, so the console does
  useEffect(() => {
    const path = group ? `/api/groups/${group.id}/status` : "/api/public/status";
    const load = () =>
      api
        .get<PublicStatus>(path)
        .then(setData)
        .catch(() => undefined);
    void load();
    const timer = window.setInterval(load, 15000);
    return () => window.clearInterval(timer);
  }, [group]);

  const post = useCallback(() => {
    const win = frame.current?.contentWindow;
    if (win && ready.current && data) {
      // the sandboxed preview has an opaque origin, so "*" is the only target;
      // the message carries nothing secret
      win.postMessage({ type: "acstatus:preview", data, theme: draft }, "*");
    }
  }, [data, draft]);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source === frame.current?.contentWindow && (e.data as { type?: string })?.type === "acstatus:ready") {
        ready.current = true;
        post();
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [post]);

  useEffect(() => {
    post();
  }, [post]);

  // custom JavaScript runs once per page load, so reload the preview when it changes
  useEffect(() => {
    if (draft.js === frameJS) {
      return;
    }
    const timer = window.setTimeout(() => {
      ready.current = false;
      setFrameJS(draft.js);
      setFrameKey((k) => k + 1);
    }, 900);
    return () => window.clearTimeout(timer);
  }, [draft.js, frameJS]);

  const close = useCallback(async () => {
    if (dirty && !(await confirm({ title: "放弃未保存的修改？", confirm: "放弃", danger: true }))) {
      return;
    }
    onClose();
  }, [dirty, confirm, onClose]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        void close();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);

  const save = async () => {
    setSaving(true);
    setError("");
    try {
      if (group) {
        const g = await api.put<StatusGroup>(`/api/groups/${group.id}`, { ...group, theme: draft });
        setSaved(g.theme);
        setDraft(g.theme);
      } else {
        const t = await api.put<StatusTheme>("/api/status-theme", draft);
        setSaved(t);
        setDraft(t);
      }
      toast(`已保存 ${name} 的外观`);
      onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const reset = async () => {
    if (
      await confirm({
        title: "恢复默认外观？",
        message: "清除所有主题、品牌、布局和自定义代码设置，保存后生效。",
        confirm: "恢复默认",
      })
    ) {
      setDraft({});
    }
  };

  return (
    <div className="designer" role="dialog" aria-label="状态页设计" data-view={view}>
      <header className="designer-top">
        <div className="designer-title">
          <span className="muted designer-crumb">状态页设计</span>
          <span className="muted designer-crumb">/</span>
          <b className="ellipsis">{name}</b>
          {dirty && <Badge tone="amber">未保存</Badge>}
        </div>
        <div className="designer-device">
          <Segmented
            value={device}
            onChange={setDevice}
            options={[
              { value: "desktop", icon: <Monitor size={14} />, title: "桌面" },
              { value: "tablet", icon: <Tablet size={14} />, title: "平板" },
              { value: "mobile", icon: <Smartphone size={14} />, title: "手机" },
            ]}
          />
        </div>
        {/* narrow screens have room for either the settings or the preview */}
        <div className="designer-view">
          <Segmented
            value={view}
            onChange={setView}
            options={[
              { value: "edit", label: "编辑", icon: <Paintbrush size={13} /> },
              { value: "preview", label: "预览", icon: <Eye size={13} /> },
            ]}
          />
        </div>
        <div className="row designer-actions" style={{ gap: 8 }}>
          {publicURL && (
            <a className="btn btn-ghost" href={publicURL} target="_blank" rel="noreferrer" aria-label="打开">
              <ExternalLink size={13} />
              <span className="btn-label">打开</span>
            </a>
          )}
          <button type="button" className="btn btn-ghost" onClick={reset} aria-label="恢复默认">
            <RotateCcw size={13} />
            <span className="btn-label">恢复默认</span>
          </button>
          <button type="button" className="btn" onClick={() => void close()}>
            关闭
          </button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={saving || !dirty}>
            {saving ? "保存中…" : "保存"}
          </button>
        </div>
      </header>

      <div className="designer-body">
        <aside className="designer-panel">
          <Segmented
            value={tab}
            onChange={setTab}
            options={[
              { value: "theme", label: "主题", icon: <Paintbrush size={13} /> },
              { value: "brand", label: "品牌", icon: <Type size={13} /> },
              { value: "layout", label: "布局", icon: <LayoutTemplate size={13} /> },
              { value: "code", label: "代码", icon: <Code size={13} /> },
            ]}
          />
          {error && <div className="error-text">{error}</div>}
          {tab === "theme" && <ThemeTab draft={draft} set={set} />}
          {tab === "brand" && <BrandTab draft={draft} set={set} placeholder={name} onError={setError} />}
          {tab === "layout" && <LayoutTab draft={draft} set={set} sections={resolved.sections} />}
          {tab === "code" && <CodeTab draft={draft} set={set} />}
        </aside>
        <div className="designer-stage">
          <div className="designer-frame" style={{ width: deviceWidth[device] }}>
            {/* the page announces itself with acstatus:ready once its script runs */}
            <iframe key={frameKey} ref={frame} src={src} title="状态页预览" />
          </div>
        </div>
      </div>
    </div>
  );
}

interface TabProps {
  draft: StatusTheme;
  set: (patch: Partial<StatusTheme>) => void;
}

function ThemeTab({ draft, set }: TabProps) {
  const r = resolveTheme(draft);
  const p = r.preset;
  return (
    <div className="designer-form">
      <FieldBlock label="预设主题" hint="选择预设会清除下面的单项调整">
        <div className="preset-grid">
          {Object.entries(presets).map(([key, preset]) => (
            <button
              key={key}
              type="button"
              className={`preset-card ${r.presetKey === key ? "on" : ""}`}
              onClick={() => set({ preset: key, mode: "", accent: "", font: "", radius: "", background: "" })}
            >
              <span className="preset-swatch">
                {preset.swatch.map((c) => (
                  <span key={c} style={{ background: c }} />
                ))}
              </span>
              <span className="t">{preset.label}</span>
            </button>
          ))}
        </div>
      </FieldBlock>

      <FieldBlock label="配色">
        <Segmented
          value={draft.mode || p.mode || "auto"}
          onChange={(v) => set({ mode: v })}
          options={[
            { value: "auto", label: "跟随访客系统" },
            { value: "light", label: "浅色" },
            { value: "dark", label: "深色" },
          ]}
        />
      </FieldBlock>
      <Switch
        checked={!!draft.mode_toggle}
        onChange={(v) => set({ mode_toggle: v })}
        label="访客可切换浅色 / 深色"
        hint="在页头显示切换按钮"
      />

      <FieldBlock label="强调色" hint={draft.accent ? undefined : "当前跟随预设"}>
        <div className="color-row">
          <input
            type="color"
            value={draft.accent || p.accent.dark}
            onChange={(e) => set({ accent: e.target.value })}
            aria-label="选择强调色"
          />
          <input
            className="input mono"
            value={draft.accent ?? ""}
            placeholder={p.accent.dark}
            maxLength={7}
            onChange={(e) => set({ accent: e.target.value.trim() })}
          />
          {draft.accent && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => set({ accent: "" })}>
              跟随预设
            </button>
          )}
        </div>
        <div className="swatches">
          {accents.map((c) => (
            <button
              key={c}
              type="button"
              className={`swatch-dot ${draft.accent === c ? "on" : ""}`}
              style={{ background: c }}
              onClick={() => set({ accent: c })}
              aria-label={c}
            />
          ))}
        </div>
      </FieldBlock>

      <FieldBlock label="背景">
        <Segmented
          value={draft.background || p.background || "plain"}
          onChange={(v) => set({ background: v })}
          options={[
            { value: "plain", label: "纯色" },
            { value: "gradient", label: "渐变" },
            { value: "grid", label: "网格" },
            { value: "dots", label: "圆点" },
          ]}
        />
      </FieldBlock>
      <FieldBlock label="字体">
        <Segmented
          value={draft.font || p.font || "sans"}
          onChange={(v) => set({ font: v })}
          options={[
            { value: "sans", label: "默认" },
            { value: "system", label: "系统" },
            { value: "serif", label: "衬线" },
            { value: "mono", label: "等宽" },
          ]}
        />
      </FieldBlock>
      <FieldBlock label="圆角">
        <Segmented
          value={draft.radius || p.radius || "normal"}
          onChange={(v) => set({ radius: v })}
          options={[
            { value: "sharp", label: "直角" },
            { value: "normal", label: "标准" },
            { value: "round", label: "圆润" },
          ]}
        />
      </FieldBlock>
      <FieldBlock label="页面宽度">
        <Segmented
          value={draft.width || "normal"}
          onChange={(v) => set({ width: v })}
          options={[
            { value: "narrow", label: "窄" },
            { value: "normal", label: "标准" },
            { value: "wide", label: "宽" },
          ]}
        />
      </FieldBlock>
    </div>
  );
}

function ImageField({
  label,
  hint,
  value,
  onChange,
  onError,
}: {
  label: string;
  hint: string;
  value: string | undefined;
  onChange: (v: string) => void;
  onError: (msg: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <FieldBlock label={label} hint={hint}>
      <div className="color-row">
        {value && <img className="image-thumb" src={value} alt="" />}
        <input
          className="input mono"
          value={value?.startsWith("data:") ? "（已上传的图片）" : (value ?? "")}
          readOnly={value?.startsWith("data:")}
          placeholder="https://example.com/logo.svg"
          onChange={(e) => onChange(e.target.value)}
        />
        <button type="button" className="btn btn-icon" onClick={() => input.current?.click()} data-tip="上传">
          <Upload size={14} />
        </button>
        {value && (
          <button type="button" className="btn btn-ghost btn-icon" onClick={() => onChange("")} data-tip="清除">
            <X size={14} />
          </button>
        )}
        <input
          ref={input}
          type="file"
          accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml,image/x-icon"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) {
              readImage(file).then(onChange, (err: Error) => onError(err.message));
            }
          }}
        />
      </div>
    </FieldBlock>
  );
}

function BrandTab({
  draft,
  set,
  placeholder,
  onError,
}: TabProps & { placeholder: string; onError: (m: string) => void }) {
  const links = draft.links ?? [];
  const setLink = (i: number, patch: Partial<{ label: string; url: string }>) =>
    set({ links: links.map((l, j) => (j === i ? { ...l, ...patch } : l)) });
  return (
    <div className="designer-form">
      <Field label="标题" hint="显示在页头和浏览器标签页上，留空使用分组名称">
        <input
          className="input"
          value={draft.title ?? ""}
          placeholder={placeholder}
          maxLength={64}
          onChange={(e) => set({ title: e.target.value })}
        />
      </Field>
      <ImageField
        label="Logo"
        hint="显示在标题左侧，建议高度 56px 的 SVG 或 PNG"
        value={draft.logo_url}
        onChange={(v) => set({ logo_url: v })}
        onError={onError}
      />
      <ImageField
        label="网站图标"
        hint="浏览器标签页上的图标"
        value={draft.favicon_url}
        onChange={(v) => set({ favicon_url: v })}
        onError={onError}
      />
      <FieldBlock label={`页头链接 · ${links.length}/8`} hint="例如官网、帮助中心、联系邮箱（mailto:）">
        <div className="link-list">
          {links.map((l, i) => (
            <div key={i} className="link-row">
              <input
                className="input"
                value={l.label}
                placeholder="文字"
                maxLength={32}
                onChange={(e) => setLink(i, { label: e.target.value })}
              />
              <input
                className="input mono"
                value={l.url}
                placeholder="https://"
                onChange={(e) => setLink(i, { url: e.target.value })}
              />
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                onClick={() => set({ links: links.filter((_, j) => j !== i) })}
                aria-label="删除链接"
              >
                <X size={14} />
              </button>
            </div>
          ))}
          {links.length < 8 && (
            <button
              type="button"
              className="btn btn-sm"
              style={{ alignSelf: "flex-start" }}
              onClick={() => set({ links: [...links, { label: "", url: "" }] })}
            >
              <Plus size={13} />
              添加链接
            </button>
          )}
        </div>
      </FieldBlock>
      <Field label="页脚文字" hint="例如版权信息或备案号">
        <input
          className="input"
          value={draft.footer ?? ""}
          maxLength={300}
          placeholder="© 2026 Example Inc."
          onChange={(e) => set({ footer: e.target.value })}
        />
      </Field>
      <Switch
        checked={!!draft.hide_powered}
        onChange={(v) => set({ hide_powered: v })}
        label="隐藏 Powered by ACAgent"
      />
      <Switch
        checked={!!draft.hide_console}
        onChange={(v) => set({ hide_console: v })}
        label="隐藏“控制台”入口"
        hint="绑定独立域名时不会显示该入口"
      />
    </div>
  );
}

function LayoutTab({ draft, set, sections }: TabProps & { sections: StatusSection[] }) {
  const order = [...sections, ...defaultSections.filter((s) => !sections.includes(s))];
  const move = (i: number, d: -1 | 1) => {
    const next = [...order];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    set({ sections: next.filter((s) => sections.includes(s)) });
  };
  const toggle = (s: StatusSection) => {
    const visible = sections.includes(s)
      ? sections.filter((x) => x !== s)
      : order.filter((x) => x === s || sections.includes(x));
    if (visible.length > 0) {
      set({ sections: visible });
    }
  };
  return (
    <div className="designer-form">
      <Field label="公告" hint="显示在页面顶部，可写维护计划或故障说明；留空不显示">
        <textarea
          className="textarea"
          rows={3}
          maxLength={1000}
          value={draft.announcement ?? ""}
          placeholder="11 月 20 日 02:00–04:00 进行数据库例行维护，期间支付接口可能短暂不可用。"
          onChange={(e) => set({ announcement: e.target.value })}
        />
      </Field>
      <FieldBlock label="公告样式">
        <Segmented
          value={draft.announcement_tone || "info"}
          onChange={(v) => set({ announcement_tone: v })}
          options={[
            { value: "info", label: "通知" },
            { value: "success", label: "已恢复" },
            { value: "warning", label: "维护" },
            { value: "danger", label: "故障" },
          ]}
        />
      </FieldBlock>
      <FieldBlock label="版块" hint="勾选要显示的版块并调整顺序，至少保留一个">
        <div className="section-order">
          {order.map((s, i) => (
            <div key={s} className={`section-order-row ${sections.includes(s) ? "" : "off"}`}>
              <input
                type="checkbox"
                checked={sections.includes(s)}
                onChange={() => toggle(s)}
                aria-label={sectionMeta[s]}
              />
              <span style={{ flex: 1 }}>{sectionMeta[s]}</span>
              <button
                type="button"
                className="btn btn-ghost btn-icon btn-sm"
                disabled={i === 0}
                onClick={() => move(i, -1)}
              >
                <ChevronUp size={13} />
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-icon btn-sm"
                disabled={i === order.length - 1}
                onClick={() => move(i, 1)}
              >
                <ChevronDown size={13} />
              </button>
            </div>
          ))}
        </div>
      </FieldBlock>
      <FieldBlock label="可用率天数">
        <Segmented
          value={String(draft.uptime_days || 90)}
          onChange={(v) => set({ uptime_days: Number(v) })}
          options={[
            { value: "30", label: "30 天" },
            { value: "60", label: "60 天" },
            { value: "90", label: "90 天" },
          ]}
        />
      </FieldBlock>
      <FieldBlock label="节点样式">
        <Segmented
          value={draft.node_style || "detail"}
          onChange={(v) => set({ node_style: v })}
          options={[
            { value: "detail", label: "详细（CPU / 内存 / 磁盘）" },
            { value: "compact", label: "简洁卡片" },
          ]}
        />
      </FieldBlock>
    </div>
  );
}

function CodeField({
  label,
  hint,
  value,
  example,
  rows = 8,
  onChange,
}: {
  label: string;
  hint: ReactNode;
  value: string | undefined;
  example: string;
  rows?: number;
  onChange: (v: string) => void;
}) {
  return (
    <FieldBlock label={label} hint={hint}>
      <textarea
        className="textarea code-input"
        rows={rows}
        spellCheck={false}
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Tab" && !e.shiftKey) {
            e.preventDefault();
            const el = e.currentTarget;
            const { selectionStart: a, selectionEnd: b } = el;
            onChange(el.value.slice(0, a) + "  " + el.value.slice(b));
            requestAnimationFrame(() => el.setSelectionRange(a + 2, a + 2));
          }
        }}
      />
      <div className="code-foot">
        <span className="muted small mono">{bytesText(value)}</span>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => onChange(value ? `${value}\n\n${example}` : example)}
        >
          插入示例
        </button>
      </div>
    </FieldBlock>
  );
}

function CodeTab({ draft, set }: TabProps) {
  return (
    <div className="designer-form">
      <div className="notice">
        <Code size={14} />
        <span>
          状态页由 acserver 在沙箱中提供：自定义 HTML 和 JavaScript 没有控制台的登录状态，读不到控制台的 Cookie
          和本地存储，也无法调用管理 API，可以放心接入统计代码或做页面改造。
          {import.meta.env.DEV && " 当前是开发服务器，预览中不会运行 HTML 和 JavaScript。"}
        </span>
      </div>
      <CodeField
        label="自定义 CSS"
        hint="可覆盖 CSS 变量（--accent、--bg、--surface 等）或任何 .sp-* 类"
        value={draft.css}
        example={themeExamples.css}
        onChange={(v) => set({ css: v })}
      />
      <CodeField
        label="页头 HTML"
        hint="插入在页头下方，最多 16 KB"
        rows={4}
        value={draft.header_html}
        example={themeExamples.header}
        onChange={(v) => set({ header_html: v })}
      />
      <CodeField
        label="页脚 HTML"
        hint="插入在页脚上方，最多 16 KB"
        rows={4}
        value={draft.footer_html}
        example={themeExamples.header}
        onChange={(v) => set({ footer_html: v })}
      />
      <CodeField
        label="自定义 JavaScript"
        hint="页面加载后运行一次；修改后预览会自动刷新"
        rows={10}
        value={draft.js}
        example={themeExamples.js}
        onChange={(v) => set({ js: v })}
      />
      <details className="code-ref">
        <summary>可用的选择器和接口</summary>
        <dl className="kv">
          <dt>根元素</dt>
          <dd className="mono">.sp[data-preset][data-bg][data-mode]</dd>
          <dt>页头</dt>
          <dd className="mono">.sp-header .sp-brand .sp-logo .sp-title .sp-links</dd>
          <dt>版块</dt>
          <dd className="mono">.sp-section[data-section=summary|uptime|services|nodes]</dd>
          <dt>条目</dt>
          <dd className="mono">.sp-hero .sp-service[data-state] .sp-node[data-online] .sp-announcement</dd>
          <dt>数据</dt>
          <dd className="mono">window.ACStatus.data</dd>
          <dt>刷新事件</dt>
          <dd className="mono">addEventListener("acstatus:update", e =&gt; e.detail)</dd>
        </dl>
      </details>
    </div>
  );
}
