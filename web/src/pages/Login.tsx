import { ArrowRight } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { Field } from "../components/ui/Field";
import { Logo } from "../components/ui/Logo";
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
      <aside className="auth-side">
        <Logo />
        <svg className="signal" viewBox="0 0 520 520" aria-hidden>
          <circle cx="260" cy="260" r="80" />
          <circle cx="260" cy="260" r="160" />
          <circle cx="260" cy="260" r="240" />
          <circle className="wave" cx="260" cy="260" r="250" strokeWidth="1.5" />
          <circle className="wave w2" cx="260" cy="260" r="250" strokeWidth="1.5" />
          <circle className="wave w3" cx="260" cy="260" r="250" strokeWidth="1.5" />
          <circle className="core" cx="260" cy="260" r="7" />
        </svg>
        <h2>
          看清每一台服务器，
          <br />
          <span className="muted">但从不替它执行命令。</span>
        </h2>
        <div className="auth-facts">
          <div>
            <b>6</b>
            固定探测类型
          </div>
          <div>
            <b>0</b>
            远程执行入口
          </div>
          <div>
            <b>1</b>WSS 长连接
          </div>
        </div>
      </aside>

      <main className="auth-main">
        <form className="auth-card stack" onSubmit={submit}>
          <div style={{ marginBottom: 8 }}>
            <h1 className="page-title" style={{ fontSize: 24 }}>
              登录 ACAgent
            </h1>
            <p className="page-sub">使用管理员账号继续</p>
          </div>
          <Field label="用户名">
            <input
              className="input"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="username"
            />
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
          <button className="btn btn-primary" disabled={busy}>
            {busy ? "登录中…" : "登录"}
            {!busy && <ArrowRight size={14} />}
          </button>
          <a className="small muted" href="/status" style={{ textAlign: "center" }}>
            查看公开状态页
          </a>
        </form>
      </main>
    </div>
  );
}
