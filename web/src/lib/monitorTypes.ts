import { Globe, Plug, Radio, ShieldCheck, Signpost, Webhook } from "lucide-react";
import type { Monitor, MonitorType } from "../api/types";
import { t } from "../i18n";

export const monitorTypeMeta: Record<MonitorType, { label: string; icon: typeof Globe }> = {
  http: { label: "HTTP", icon: Globe },
  tcp: { label: "TCP", icon: Plug },
  icmp: { label: "Ping", icon: Radio },
  dns: { label: "DNS", icon: Signpost },
  tls: { label: "TLS", icon: ShieldCheck },
  push: { label: "Push", icon: Webhook },
};

export function monitorTarget(m: Pick<Monitor, "type" | "spec">): string {
  const s = m.spec ?? {};
  switch (m.type) {
    case "http":
      return (s.url ?? "").replace(/^https?:\/\//, "");
    case "tcp":
    case "tls":
      return `${s.host}:${s.port ?? 443}`;
    case "icmp":
      return s.host ?? "";
    case "dns":
      return `${s.record_type ?? "A"} ${s.name}`;
    default:
      return t("被动心跳");
  }
}
