import { Plus, Server } from "lucide-react";
import { useState } from "react";
import { api } from "../api/client";
import type { Agent, AgentCredentials } from "../api/types";
import { HostCard } from "../components/HostCard";
import { CopyBox } from "../components/ui/CopyBox";
import { Empty } from "../components/ui/Empty";
import { Field } from "../components/ui/Field";
import { Modal } from "../components/ui/Modal";
import { useApi } from "../hooks/useApi";
import { mergeAgents, useLive } from "../hooks/useLive";

export function HostsPage() {
  const live = useLive();
  const agents = useApi<Agent[]>("/api/agents", 30000);
  const [creating, setCreating] = useState(false);
  const list = mergeAgents(agents.data, live);

  const groups = new Map<string, Agent[]>();
  for (const a of list) {
    const key = a.group || "未分组";
    groups.set(key, [...(groups.get(key) ?? []), a]);
  }

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="eyebrow">(02) — Hosts</div>
          <h1 className="page-title">主机</h1>
          <p className="page-sub">
            共 {list.length} 台，{list.filter((a) => a.state.online).length} 台在线
          </p>
        </div>
        <button className="btn btn-primary" onClick={() => setCreating(true)}>
          <Plus size={16} /> 添加主机
        </button>
      </div>

      {list.length === 0 && (
        <div className="card">
          <Empty
            icon={<Server size={18} />}
            title="还没有接入主机"
            hint="添加后会生成一条安装命令，在目标服务器上执行即可"
            action={
              <button className="btn btn-primary" onClick={() => setCreating(true)}>
                添加主机
              </button>
            }
          />
        </div>
      )}

      {[...groups.entries()].map(([name, items]) => (
        <section key={name} style={{ marginBottom: 24 }}>
          <div className="nav-label" style={{ padding: "0 0 10px" }}>
            {name} · {items.length}
          </div>
          <div className="grid grid-3">
            {items.map((a) => (
              <HostCard key={a.id} agent={a} />
            ))}
          </div>
        </section>
      ))}

      <CreateHostModal open={creating} onClose={() => setCreating(false)} onCreated={() => void agents.reload()} />
    </div>
  );
}

function CreateHostModal({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: () => void }) {
  const [name, setName] = useState("");
  const [group, setGroup] = useState("");
  const [creds, setCreds] = useState<AgentCredentials | null>(null);
  const [error, setError] = useState("");

  const close = () => {
    setCreds(null);
    setName("");
    setGroup("");
    setError("");
    onClose();
  };

  const submit = async () => {
    try {
      const result = await api.post<AgentCredentials>("/api/agents", {
        name,
        group,
      });
      setCreds(result);
      onCreated();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <Modal
      open={open}
      title={creds ? "安装 Agent" : "添加主机"}
      onClose={close}
      footer={
        creds ? (
          <button className="btn btn-primary" onClick={close}>
            完成
          </button>
        ) : (
          <>
            <button className="btn" onClick={close}>
              取消
            </button>
            <button className="btn btn-primary" onClick={submit} disabled={!name.trim()}>
              创建
            </button>
          </>
        )
      }
    >
      {creds ? (
        <Credentials creds={creds} />
      ) : (
        <div className="form">
          <Field label="名称" full>
            <input
              className="input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如 hk-01"
              autoFocus
            />
          </Field>
          <Field label="分组" hint="可选，用于在列表中归类" full>
            <input className="input" value={group} onChange={(e) => setGroup(e.target.value)} placeholder="例如 香港" />
          </Field>
          {error && <div className="error-text full">{error}</div>}
        </div>
      )}
    </Modal>
  );
}

export function Credentials({ creds }: { creds: AgentCredentials }) {
  return (
    <div className="stack">
      <p className="text-2">在目标服务器上以 root 执行下面的命令。Token 只显示这一次，请妥善保存。</p>
      <CopyBox text={creds.install} />
      <p className="small muted">或手动写入 /etc/acagent/config.yaml：</p>
      <CopyBox text={creds.config} />
    </div>
  );
}
