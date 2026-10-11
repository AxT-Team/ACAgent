import { Navigate, Route, Routes } from "react-router-dom";
import { Layout } from "./components/layout/Layout";
import { AuthProvider, useAuth } from "./hooks/useAuth";
import { LiveProvider } from "./hooks/useLive";
import { AlertsPage } from "./pages/Alerts";
import { ChannelsPage } from "./pages/Channels";
import { HostDetailPage } from "./pages/HostDetail";
import { HostsPage } from "./pages/Hosts";
import { LoginPage } from "./pages/Login";
import { MonitorsPage } from "./pages/Monitors";
import { OverviewPage } from "./pages/Overview";
import { StatusPage } from "./pages/Status";

function Protected() {
  const { user, loading } = useAuth();
  if (loading) {
    return <div className="boot">ACAgent</div>;
  }
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  return (
    <LiveProvider>
      <Layout />
    </LiveProvider>
  );
}

export function App() {
  return (
    <AuthProvider>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/status" element={<StatusPage />} />
        <Route element={<Protected />}>
          <Route index element={<OverviewPage />} />
          <Route path="hosts" element={<HostsPage />} />
          <Route path="hosts/:id" element={<HostDetailPage />} />
          <Route path="monitors" element={<MonitorsPage />} />
          <Route path="alerts" element={<AlertsPage />} />
          <Route path="channels" element={<ChannelsPage />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AuthProvider>
  );
}
