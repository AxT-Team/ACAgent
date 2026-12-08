import { Check } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import type { Agent, Monitor } from "../api/types";
import { CheckList, type CheckItem } from "../components/ui/CheckList";
import { Segmented } from "../components/ui/Field";
import { Flag } from "../components/ui/Flag";
import { OsIcon } from "../components/ui/Glyphs";
import { Modal } from "../components/ui/Modal";
import { Switch } from "../components/ui/Switch";
import { monitorTypeMeta } from "../lib/monitorTypes";
import {
  defaultOverviewPrefs,
  loadColumnMeta,
  loadColumns,
  MAX_TILES,
  ordered,
  svcColumnMeta,
  svcColumns,
  tileKeys,
  tileMeta,
  type LoadSort,
  type OverviewPrefs,
  type SvcSort,
  type TileKey,
} from "../lib/overviewPrefs";
import { t } from "../i18n";

export type CustomizeTab = "tiles" | "load" | "services";

interface Props {
  tab: CustomizeTab | null;
  prefs: OverviewPrefs;
  hosts: Agent[];
  monitors: Monitor[];
  onTab: (tab: CustomizeTab) => void;
  onClose: () => void;
  onSave: (next: OverviewPrefs) => Promise<void>;
}

const limits = [
  { value: "0", label: t("全部") },
  { value: "5", label: "5" },
  { value: "8", label: "8" },
  { value: "12", label: "12" },
];

function toggle<T>(list: T[], item: T): T[] {
  return list.includes(item) ? list.filter((x) => x !== item) : [...list, item];
}

// ColumnChips toggles visible columns; at least one must stay on.
function ColumnChips<T extends string>({
  all,
  value,
  labels,
  onChange,
}: {
  all: readonly T[];
  value: T[];
  labels: Record<T, string>;
  onChange: (v: T[]) => void;
}) {
  return (
    <div className="cz-chips">
      {all.map((c) => {
        const on = value.includes(c);
        return (
          <button
            key={c}
            type="button"
            className={`chip ${on ? "on" : ""}`}
            disabled={on && value.length === 1}
            onClick={() => onChange(ordered(all, toggle(value, c)))}
          >
            {on && <Check size={12} />}
            {labels[c]}
          </button>
        );
      })}
    </div>
  );
}

function Picker<T extends string | number>({
  allLabel,
  items,
  value,
  onChange,
}: {
  allLabel: string;
  items: CheckItem<T>[];
  value: T[];
  onChange: (v: T[]) => void;
}) {
  const all = value.length === 0;
  return (
    <div className="cz-picker">
      <Switch
        checked={all}
        onChange={(v) => onChange(v ? [] : items.map((i) => i.id))}
        label={allLabel}
        hint={all ? t("新接入的也会自动显示") : t("已选 {0} / {1}", value.length, items.length)}
      />
      {!all && <CheckList items={items} value={value} onChange={onChange} min={1} />}
    </div>
  );
}

// Row is a labelled block; not a <label>, which would forward clicks in its
// empty space to the first chip.
function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="cz-row">
      <div className="field-label">{label}</div>
      {children}
    </div>
  );
}

export function OverviewCustomize({ tab, prefs, hosts, monitors, onTab, onClose, onSave }: Props) {
  const [draft, setDraft] = useState(prefs);
  const [saving, setSaving] = useState(false);
  const open = tab !== null;

  useEffect(() => {
    if (open) {
      setDraft(prefs);
    }
    // reset only when the dialog opens, not on every background refresh
  }, [open]);

  const submit = async () => {
    setSaving(true);
    try {
      await onSave(draft);
    } finally {
      setSaving(false);
    }
  };

  const setTiles = (key: TileKey) => {
    const on = draft.tiles.includes(key);
    if (on && draft.tiles.length === 1) return;
    if (!on && draft.tiles.length >= MAX_TILES) return;
    setDraft({ ...draft, tiles: toggle(draft.tiles, key) });
  };
  const setLoad = (p: Partial<OverviewPrefs["load"]>) => setDraft({ ...draft, load: { ...draft.load, ...p } });
  const setSvc = (p: Partial<OverviewPrefs["services"]>) =>
    setDraft({ ...draft, services: { ...draft.services, ...p } });

  return (
    <Modal
      open={open}
      title={t("自定义概览")}
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            className="btn btn-ghost"
            style={{ marginRight: "auto" }}
            onClick={() => setDraft(defaultOverviewPrefs)}
          >
            {t("恢复默认")}
          </button>
          <button type="button" className="btn" onClick={onClose}>
            {t("取消")}
          </button>
          <button type="button" className="btn btn-primary" disabled={saving} onClick={() => void submit()}>
            {saving ? t("保存中…") : t("保存")}
          </button>
        </>
      }
    >
      <div className="cz">
        <Segmented
          value={tab ?? "tiles"}
          onChange={onTab}
          options={[
            { value: "tiles", label: t("指标卡") },
            { value: "load", label: t("资源负载") },
            { value: "services", label: t("服务状态") },
          ]}
        />

        {tab === "tiles" && (
          <>
            <p className="cz-hint">
              {t("选择 1 – {0} 张指标卡，按点选顺序从左到右排列。已选 {1} / {2}", MAX_TILES, draft.tiles.length, MAX_TILES)}
            </p>
            <div className="cz-tiles">
              {tileKeys.map((k) => {
                const idx = draft.tiles.indexOf(k);
                const full = idx < 0 && draft.tiles.length >= MAX_TILES;
                return (
                  <button
                    key={k}
                    type="button"
                    className={`cz-tile ${idx >= 0 ? "on" : ""}`}
                    disabled={full}
                    onClick={() => setTiles(k)}
                  >
                    <span className="cz-tile-label">{tileMeta[k].label}</span>
                    <span className="cz-tile-hint">{tileMeta[k].hint}</span>
                    {idx >= 0 && <span className="cz-order">{idx + 1}</span>}
                  </button>
                );
              })}
            </div>
          </>
        )}

        {tab === "load" && (
          <div className="cz-form">
            <Row label={t("显示列")}>
              <ColumnChips
                all={loadColumns}
                value={draft.load.columns}
                labels={loadColumnMeta}
                onChange={(columns) => setLoad({ columns })}
              />
            </Row>
            <Row label={t("排序")}>
              <Segmented<LoadSort>
                value={draft.load.sort}
                onChange={(sort) => setLoad({ sort })}
                options={[
                  { value: "cpu", label: "CPU" },
                  { value: "mem", label: t("内存") },
                  { value: "disk", label: t("磁盘") },
                  { value: "net", label: t("网络") },
                  { value: "name", label: t("名称") },
                ]}
              />
            </Row>
            <Row label={t("最多显示")}>
              <Segmented
                value={String(draft.load.limit)}
                onChange={(v) => setLoad({ limit: Number(v) })}
                options={limits}
              />
            </Row>
            <Row label={t("主机")}>
              <Picker
                allLabel={t("显示全部主机")}
                value={draft.load.hosts}
                onChange={(h) => setLoad({ hosts: h })}
                items={hosts.map((a) => ({
                  id: a.id,
                  label: a.name,
                  icon: <OsIcon os={a.host_info.os} platform={a.host_info.platform} size={14} />,
                  meta: a.group && (
                    <>
                      <Flag region={a.group} size={10} />
                      {a.group}
                    </>
                  ),
                }))}
              />
            </Row>
          </div>
        )}

        {tab === "services" && (
          <div className="cz-form">
            <Row label={t("显示列")}>
              <ColumnChips
                all={svcColumns}
                value={draft.services.columns}
                labels={svcColumnMeta}
                onChange={(columns) => setSvc({ columns })}
              />
            </Row>
            <Row label={t("排序")}>
              <Segmented<SvcSort>
                value={draft.services.sort}
                onChange={(sort) => setSvc({ sort })}
                options={[
                  { value: "status", label: t("故障优先") },
                  { value: "name", label: t("名称") },
                  { value: "uptime", label: t("可用率") },
                  { value: "latency", label: t("延迟") },
                ]}
              />
            </Row>
            <Row label={t("最多显示")}>
              <Segmented
                value={String(draft.services.limit)}
                onChange={(v) => setSvc({ limit: Number(v) })}
                options={limits}
              />
            </Row>
            <Row label={t("服务")}>
              <Picker
                allLabel={t("显示全部服务")}
                value={draft.services.monitors}
                onChange={(ids) => setSvc({ monitors: ids })}
                items={monitors.map((m) => {
                  const T = monitorTypeMeta[m.type];
                  return {
                    id: m.id,
                    label: m.name,
                    icon: <T.icon size={14} className="cz-svc-icon" />,
                    meta: T.label,
                  };
                })}
              />
            </Row>
          </div>
        )}
      </div>
    </Modal>
  );
}
