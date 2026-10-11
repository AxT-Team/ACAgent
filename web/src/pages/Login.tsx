import { LogIn } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { Field } from "../components/ui/Field";
import { useAuth } from "../hooks/useAuth";

export function LoginPage() {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const [username, setUsername] = useState("admin");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  if (user) {
    return <Navigate to="/" replace />;
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await login(username, password);
      navigate("/");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-wrap">
      <form className="card auth-card stack" onSubmit={submit}>
        <div className="brand" style={{ padding: 0 }}>
          <div className="brand-logo">A</div>
          <div>
            <div className="brand-name">ACAgent</div>
            <div className="brand-sub">探针 · 可用性监控</div>
          </div>
        </div>
        <div>
          <h1 className="page-title" style={{ fontSize: 22 }}>
            登录控制台
          </h1>
          <p className="page-sub">使用管理员账号登录</p>
        </div>
        <Field label="用户名">
          <input className="input" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" />
        </Field>
        <Field label="密码">
          <input
            className="input"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            autoFocus
          />
        </Field>
        {error && <div className="error-text">{error}</div>}
        <button className="btn btn-primary" disabled={busy} style={{ height: 38 }}>
          <LogIn size={16} />
          {busy ? "登录中…" : "登录"}
        </button>
      </form>
    </div>
  );
}
