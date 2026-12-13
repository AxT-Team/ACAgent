import { Navigate, Route, Routes } from "react-router-dom";
import { ConfirmProvider } from "./components/feedback/Confirm";
import { ToastProvider } from "./components/feedback/Toast";
import { Layout } from "./components/layout/Layout";
import { Logo } from "./components/ui/Logo";
import { TipLayer } from "./components/ui/TipLayer";
import { AuthProvider, useAuth } from "./hooks/useAuth";
import { LiveProvider } from "./hooks/useLive";
import { PluginsProvider } from "./hooks/usePlugins";
import { AlertsPage } from "./pages/Alerts";
import { ChannelsPage } from "./pages/Channels";
import { FilesPage } from "./pages/Files";
import { GroupsPage } from "./pages/Groups";
import { HostDetailPage } from "./pages/HostDetail";
import { HostsPage } from "./pages/Hosts";
import { LoginPage } from "./pages/Login";
import { MonitorsPage } from "./pages/Monitors";
import { OverviewPage } from "./pages/Overview";
import { PluginPage, PluginSettingsPage } from "./pages/Plugin";
import { PluginsPage } from "./pages/Plugins";
import { ProcessesPage } from "./pages/Processes";
import { MonitorDetailPage } from "./pages/MonitorDetail";
import { SettingsPage } from "./pages/Settings";
import { StatusPage } from "./pages/Status";

function Protected() {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="boot">
        <Logo size={28} word={false} />
      </div>
    );
  }
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  return (
    <LiveProvider>
      <PluginsProvider>
        <Layout />
      </PluginsProvider>
    </LiveProvider>
  );
}

export function App() {
  return (
    <AuthProvider>
      <ToastProvider>
        <ConfirmProvider>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/status" element={<StatusPage />} />
            <Route path="/status/:slug" element={<StatusPage />} />
            <Route element={<Protected />}>
              <Route index element={<OverviewPage />} />
              <Route path="hosts" element={<HostsPage />} />
              <Route path="hosts/:id" element={<HostDetailPage />} />
              <Route path="monitors" element={<MonitorsPage />} />
              <Route path="monitors/:id" element={<MonitorDetailPage />} />
              <Route path="files" element={<FilesPage />} />
              <Route path="processes" element={<ProcessesPage />} />
              <Route path="plugins" element={<PluginsPage />} />
              <Route path="plugins/:name" element={<PluginPage />} />
              <Route path="plugins/:name/settings" element={<PluginSettingsPage />} />
              <Route path="alerts" element={<AlertsPage />} />
              <Route path="channels" element={<ChannelsPage />} />
              <Route path="groups" element={<GroupsPage />} />
              <Route path="settings" element={<SettingsPage />} />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
          <TipLayer />
        </ConfirmProvider>
      </ToastProvider>
    </AuthProvider>
  );
}
