import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { AgentState, MonitorStatus } from "../api/types";

interface LiveValue {
  connected: boolean;
  agents: Record<string, AgentState>;
  monitors: Record<number, MonitorStatus>;
  alertTick: number;
}

const LiveContext = createContext<LiveValue>({
  connected: false,
  agents: {},
  monitors: {},
  alertTick: 0,
});

// LiveProvider keeps a single browser WebSocket open and exposes the most
// recent agent and monitor states pushed by the server.
export function LiveProvider({ children }: { children: ReactNode }) {
  const [value, setValue] = useState<LiveValue>({
    connected: false,
    agents: {},
    monitors: {},
    alertTick: 0,
  });

  useEffect(() => {
    let ws: WebSocket | null = null;
    let retry = 1000;
    let stopped = false;
    let timer: number | undefined;

    const connect = () => {
      const proto = window.location.protocol === "https:" ? "wss" : "ws";
      ws = new WebSocket(`${proto}://${window.location.host}/api/ws`);
      ws.onopen = () => {
        retry = 1000;
        setValue((v) => ({ ...v, connected: true }));
      };
      ws.onmessage = (msg) => {
        const event = JSON.parse(msg.data as string);
        setValue((v) => {
          switch (event.type) {
            case "agent":
              return {
                ...v,
                agents: { ...v.agents, [event.data.id]: event.data },
              };
            case "monitor":
              return {
                ...v,
                monitors: {
                  ...v.monitors,
                  [event.data.monitor_id]: event.data,
                },
              };
            case "alert":
              return { ...v, alertTick: v.alertTick + 1 };
            default:
              return v;
          }
        });
      };
      ws.onclose = () => {
        setValue((v) => ({ ...v, connected: false }));
        if (!stopped) {
          timer = window.setTimeout(connect, retry);
          retry = Math.min(retry * 2, 15000);
        }
      };
    };

    connect();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      ws?.close();
    };
  }, []);

  return <LiveContext.Provider value={value}>{children}</LiveContext.Provider>;
}

export function useLive() {
  return useContext(LiveContext);
}

export function mergeAgents<T extends { id: string; state: AgentState }>(list: T[] | null, live: LiveValue): T[] {
  return (list ?? []).map((a) => (live.agents[a.id] ? { ...a, state: live.agents[a.id] } : a));
}
