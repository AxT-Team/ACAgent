import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api } from "../api/client";
import type { Role, User } from "../api/types";
import { t } from "../i18n";

interface AuthValue {
  user: User | null;
  loading: boolean;
  // isAdmin is false for read-only accounts; the server enforces the same.
  isAdmin: boolean;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthValue | null>(null);

export const roleMeta: Record<Role, { label: string; desc: string }> = {
  admin: {
    label: t("管理员"),
    desc: t("全部权限：主机、监控、告警、分组和状态页、通知渠道、账户与 API Key"),
  },
  viewer: {
    label: t("只读成员"),
    desc: t("可以查看全部监控数据，不能修改配置，看不到通知渠道设置、推送 Token 和请求头"),
  },
};

function isStatusRoute(): boolean {
  const p = window.location.pathname;
  return p === "/status" || p.startsWith("/status/");
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // public status pages never need the session (and, sandboxed, cannot use it)
    if (isStatusRoute()) {
      setLoading(false);
      return;
    }
    api
      .get<User>("/api/auth/me")
      .then(setUser)
      .catch(() => setUser(null))
      .finally(() => setLoading(false));
  }, []);

  const login = useCallback(async (username: string, password: string) => {
    const u = await api.post<User>("/api/auth/login", { username, password });
    setUser(u);
  }, []);

  const logout = useCallback(async () => {
    await api.post("/api/auth/logout");
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider value={{ user, loading, isAdmin: user?.role === "admin", login, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside AuthProvider");
  }
  return ctx;
}
