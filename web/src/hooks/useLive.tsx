import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { AgentState, MonitorStatus } from "../api/types";

interface LiveValue {
  connected: boolean;
  agents: Record<string, AgentState>;
  monitors: Record<number, MonitorStatus>;
  history: Record<string, number[]>;
  alertTick: number;
}

const HISTORY_SIZE = 48;

const LiveContext = createContext<LiveValue>({
  connected: false,
  agents: {},
  monitors: {},
  history: {},
  alertTick: 0,
});

// LiveProvider keeps a single browser WebSocket open and exposes the most
// recent agent and monitor states pushed by the server.
export function LiveProvider({ children }: { children: ReactNode }) {
  const [value, setValue] = useState<LiveValue>({
    connected: false,
    agents: {},
    monitors: {},
    history: {},
    alertTick: 0,
  });

  useEffect(() => {
    let ws: WebSocket | null = null;
    let retry = 1000;
    let stopped = false;
    let timer: number | undefined;

    const apply = (event: { type: string; data: any }) => {
      setValue((v) => {
        switch (event.type) {
          case "agent": {
            const cpu: number | undefined = event.data.latest?.cpu;
            const previous = v.history[event.data.id] ?? [];
            const history =
              cpu === undefined
                ? v.history
                : { ...v.history, [event.data.id]: [...previous, cpu].slice(-HISTORY_SIZE) };
            return {
              ...v,
              agents: { ...v.agents, [event.data.id]: event.data },
              history,
            };
          }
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

    if (import.meta.env.DEV && import.meta.env.VITE_MOCK === "1") {
      let stopMock: (() => void) | undefined;
      void import("../mock").then(({ startMockLive }) => {
        if (stopped) return;
        setValue((v) => ({ ...v, connected: true }));
        stopMock = startMockLive(apply);
      });
      return () => {
        stopped = true;
        stopMock?.();
      };
    }

    const connect = () => {
      const proto = window.location.protocol === "https:" ? "wss" : "ws";
      ws = new WebSocket(`${proto}://${window.location.host}/api/ws`);
      ws.onopen = () => {
        retry = 1000;
        setValue((v) => ({ ...v, connected: true }));
      };
      ws.onmessage = (msg) => apply(JSON.parse(msg.data as string));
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
