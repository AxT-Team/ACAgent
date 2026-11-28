import { ArrowRight, Eye, EyeOff, LockKeyhole, UserRound } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { LogoMark } from "../components/ui/Logo";
import { useAuth } from "../hooks/useAuth";

export function LoginPage() {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const [username, setUsername] = useState("admin");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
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
        <LogoMark size={40} className="auth-side-mark" />
        <h2>
          服务器的一举一动，
          <br />
          <span className="muted">尽收眼底。</span>
        </h2>
      </aside>

      <main className="auth-main">
        <form className="auth-card" onSubmit={submit}>
          <div className="auth-head">
            <LogoMark size={26} className="auth-mark" />
            <h1>登录 ACAgent</h1>
            <p>使用管理员账号继续</p>
          </div>

          <div className="auth-fields">
            <label className="auth-field">
              <UserRound size={16} strokeWidth={1.75} />
              <span className="auth-field-body">
                <span className="auth-field-label">用户名</span>
                <input
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  autoComplete="username"
                  spellCheck={false}
                />
              </span>
            </label>
            <label className="auth-field">
              <LockKeyhole size={16} strokeWidth={1.75} />
              <span className="auth-field-body">
                <span className="auth-field-label">密码</span>
                <input
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  placeholder="••••••••"
                  autoFocus
                />
              </span>
              <button
                type="button"
                className="auth-reveal"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? "隐藏密码" : "显示密码"}
                title={showPassword ? "隐藏密码" : "显示密码"}
              >
                {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </label>
          </div>

          {error && <div className="auth-error">{error}</div>}

          <button className="auth-submit" disabled={busy || !password}>
            {busy ? "登录中…" : "登录"}
            {!busy && <ArrowRight size={15} />}
          </button>

          <a className="auth-link" href="/status">
            查看公开状态页
          </a>
        </form>
      </main>
    </div>
  );
}
