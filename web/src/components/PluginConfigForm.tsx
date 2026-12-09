import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import type { ConfigField } from "../api/types";
import { t } from "../i18n";
import { configText, isMasked, withDefaults } from "../lib/plugins";
import { Field, FieldBlock } from "./ui/Field";
import { NumberInput } from "./ui/NumberInput";
import { Switch } from "./ui/Switch";

type Obj = Record<string, unknown>;

interface FormProps {
  fields: ConfigField[];
  value: Obj;
  onChange: (value: Obj) => void;
}

// PluginConfigForm is the form a plugin declares in config_schema.
export function PluginConfigForm({ fields, value, onChange }: FormProps) {
  const set = (key: string, v: unknown) => {
    const next = { ...value };
    if (v === undefined) {
      delete next[key];
    } else {
      next[key] = v;
    }
    onChange(next);
  };
  return (
    <div className="pcf-grid">
      {fields.map((f) => (
        <ConfigInput key={f.key} field={f} value={value[f.key]} onChange={(v) => set(f.key, v)} />
      ))}
    </div>
  );
}

const wide = new Set(["text", "string_list", "list", "boolean"]);

function ConfigInput({
  field: f,
  value,
  onChange,
}: {
  field: ConfigField;
  value: unknown;
  onChange: (v: unknown) => void;
}) {
  const label = configText(f.label, f.key) + (f.required ? " *" : "");
  const hint = configText(f.help) || undefined;
  const placeholder = configText(f.placeholder) || undefined;
  const full = wide.has(f.type);
  switch (f.type) {
    case "boolean":
      return (
        <div className="pcf-full">
          <Switch checked={value === true} onChange={onChange} label={label} hint={hint} />
        </div>
      );
    case "number":
    case "integer":
      return (
        <Field label={label} hint={hint}>
          <NumberInput
            value={typeof value === "number" ? value : null}
            onChange={(n) => onChange(n === null ? undefined : n)}
            min={f.min}
            max={f.max}
            decimal={f.type === "number"}
            nullable
            placeholder={placeholder}
          />
        </Field>
      );
    case "select":
      return (
        <Field label={label} hint={hint}>
          <select
            className="select"
            value={typeof value === "string" ? value : ""}
            onChange={(e) => onChange(e.target.value || undefined)}
          >
            {!f.required && <option value="">{t("未设置")}</option>}
            {f.required && typeof value !== "string" && <option value="">{t("请选择")}</option>}
            {(f.options ?? []).map((o) => (
              <option key={o.value} value={o.value}>
                {configText(o.label, o.value)}
              </option>
            ))}
          </select>
        </Field>
      );
    case "secret":
      return (
        <FieldBlock label={label} hint={hint ?? t("只发给 Agent，保存后面板和插件页面都看不到。")}>
          <SecretInput value={value} onChange={onChange} placeholder={placeholder} label={label} />
        </FieldBlock>
      );
    case "text":
      return (
        <Field label={label} hint={hint} full>
          <textarea
            className="textarea"
            rows={4}
            value={typeof value === "string" ? value : ""}
            placeholder={placeholder}
            onChange={(e) => onChange(e.target.value || undefined)}
          />
        </Field>
      );
    case "string_list":
      return (
        <div className="pcf-full">
          <Field label={label} hint={hint ?? t("每行一项。")} full>
            <LinesInput value={value} onChange={onChange} placeholder={placeholder} />
          </Field>
        </div>
      );
    case "list":
      return (
        <div className="pcf-full">
          <FieldBlock label={label} hint={hint} full>
            <ListInput field={f} value={value} onChange={onChange} />
          </FieldBlock>
        </div>
      );
    default:
      return (
        <Field label={label} hint={hint} full={full}>
          <input
            className="input"
            value={typeof value === "string" ? value : ""}
            placeholder={placeholder}
            onChange={(e) => onChange(e.target.value || undefined)}
          />
        </Field>
      );
  }
}

// SecretInput never shows a saved secret: it starts empty, keeps the saved
// value while left empty, and can clear it.
function SecretInput({
  value,
  onChange,
  placeholder,
  label,
}: {
  value: unknown;
  onChange: (v: unknown) => void;
  placeholder?: string;
  label: string;
}) {
  const [saved, setSaved] = useState(isMasked(value) ? (value as string) : "");
  const typed = typeof value === "string" && !isMasked(value) ? value : "";
  return (
    <div className="pcf-secret">
      <input
        className="input mono"
        type="password"
        autoComplete="new-password"
        aria-label={label}
        value={typed}
        placeholder={saved ? t("已保存，留空保持不变") : placeholder}
        onChange={(e) => onChange(e.target.value || saved || undefined)}
      />
      {saved && (
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => {
            setSaved("");
            onChange(undefined);
          }}
        >
          {t("清除")}
        </button>
      )}
    </div>
  );
}

function LinesInput({
  value,
  onChange,
  placeholder,
}: {
  value: unknown;
  onChange: (v: unknown) => void;
  placeholder?: string;
}) {
  const [draft, setDraft] = useState(() => (Array.isArray(value) ? value.join("\n") : ""));
  return (
    <textarea
      className="textarea mono"
      rows={3}
      value={draft}
      placeholder={placeholder}
      onChange={(e) => {
        setDraft(e.target.value);
        const lines = e.target.value
          .split("\n")
          .map((l) => l.trim())
          .filter(Boolean);
        onChange(lines);
      }}
    />
  );
}

function ListInput({
  field: f,
  value,
  onChange,
}: {
  field: ConfigField;
  value: unknown;
  onChange: (v: unknown) => void;
}) {
  const items = Array.isArray(value) ? (value as Obj[]) : [];
  const max = f.max_items || 20;
  const sub = f.fields ?? [];
  return (
    <div className="pcf-list">
      {items.map((item, i) => (
        <div className="pcf-item" key={i}>
          <div className="pcf-item-head">
            <span>
              {configText(f.label, f.key)} #{i + 1}
            </span>
            <button
              type="button"
              className="btn btn-ghost btn-icon"
              aria-label={t("删除")}
              onClick={() => onChange(items.filter((_, j) => j !== i))}
            >
              <Trash2 size={14} />
            </button>
          </div>
          <PluginConfigForm
            fields={sub}
            value={item ?? {}}
            onChange={(next) => onChange(items.map((it, j) => (j === i ? next : it)))}
          />
        </div>
      ))}
      {items.length < max && (
        <button
          type="button"
          className="btn btn-ghost btn-sm pcf-add"
          onClick={() => onChange([...items, withDefaults(sub, {})])}
        >
          <Plus size={14} />
          {t("添加")}
        </button>
      )}
    </div>
  );
}
