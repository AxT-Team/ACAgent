import { createContext, useContext, type ReactNode } from "react";
import type { Plugin } from "../api/types";
import { useApi } from "./useApi";

interface PluginsValue {
  plugins: Plugin[];
  loading: boolean;
  reload: () => Promise<void>;
}

const PluginsContext = createContext<PluginsValue>({ plugins: [], loading: true, reload: async () => undefined });

// PluginsProvider keeps the installed plugins for the sidebar and the
// plugin pages, refreshed often enough to follow hosts trusting a plugin.
export function PluginsProvider({ children }: { children: ReactNode }) {
  const { data, loading, reload } = useApi<Plugin[]>("/api/plugins", 10_000);
  return <PluginsContext.Provider value={{ plugins: data ?? [], loading, reload }}>{children}</PluginsContext.Provider>;
}

export function usePlugins() {
  return useContext(PluginsContext);
}
