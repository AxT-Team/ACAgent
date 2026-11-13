// Mock data for channel types and status page themes, mirroring the server.
import type { ChannelKind, StatusTheme } from "../api/types";
import { themeExamples } from "../lib/statusTheme";

export const channelKinds: ChannelKind[] = [
  {
    type: "telegram",
    label: "Telegram",
    description: "通过 Bot 发送到个人或群组",
    icon: "telegram",
    summary: "chat_id",
    fields: [
      { key: "bot_token", label: "Bot Token", type: "secret", required: true, placeholder: "123456:ABC-DEF…" },
      { key: "chat_id", label: "Chat ID", type: "text", required: true, placeholder: "-1001234567890" },
      {
        key: "api_base",
        label: "API 地址",
        type: "text",
        full: true,
        hint: "可选，默认 https://api.telegram.org；服务器无法直连时可填反代地址",
        placeholder: "https://api.telegram.org",
      },
    ],
  },
  {
    type: "email",
    label: "邮件",
    description: "通过 SMTP 发送",
    icon: "mail",
    summary: "to",
    fields: [
      { key: "host", label: "SMTP 服务器", type: "text", required: true, placeholder: "smtp.example.com" },
      {
        key: "security",
        label: "加密方式",
        type: "select",
        default: "starttls",
        options: [
          { value: "starttls", label: "STARTTLS (587)" },
          { value: "tls", label: "SSL/TLS (465)" },
          { value: "none", label: "不加密 (25)" },
        ],
      },
      { key: "port", label: "端口", type: "number", hint: "留空按加密方式自动选择" },
      { key: "username", label: "用户名", type: "text" },
      { key: "password", label: "密码", type: "secret" },
      { key: "from", label: "发件人", type: "text", required: true, placeholder: "ACAgent <alert@example.com>" },
      { key: "to", label: "收件人", type: "text", required: true, hint: "多个用逗号分隔", full: true },
    ],
  },
  {
    type: "webhook",
    label: "Webhook",
    description: "以 JSON 推送到任意 HTTP 地址，对接自建机器人或其他系统",
    icon: "webhook",
    summary: "url",
    fields: [
      {
        key: "url",
        label: "地址",
        type: "text",
        required: true,
        full: true,
        placeholder: "https://example.com/hooks/acagent",
      },
      {
        key: "secret",
        label: "签名密钥",
        type: "secret",
        full: true,
        hint: "可选。设置后请求头带 X-ACAgent-Signature: sha256=<HMAC-SHA256(请求体)>，接收方可据此校验来源",
      },
    ],
  },
];

export const groupThemes: Record<string, StatusTheme> = {
  apac: {
    preset: "ocean",
    mode_toggle: true,
    links: [
      { label: "官网", url: "https://example.com" },
      { label: "联系我们", url: "mailto:ops@example.com" },
    ],
    announcement: "11 月 20 日 02:00–04:00（UTC+8）新加坡机房网络割接，期间 sg-proxy-01 可能短暂离线。",
    announcement_tone: "warning",
  },
  payments: {
    preset: "paper",
    title: "支付平台 · 服务状态",
    sections: ["summary", "services", "uptime", "nodes"],
    node_style: "compact",
    uptime_days: 30,
    footer: "© 2026 Example Pay. 如有疑问请联系 support@example.com",
  },
  internal: {
    preset: "terminal",
    css: themeExamples.css,
    js: themeExamples.js,
    header_html: themeExamples.header,
    hide_powered: true,
  },
};

let defaultTheme: StatusTheme = {};

export function getDefaultTheme(): StatusTheme {
  return defaultTheme;
}

export function setDefaultTheme(t: StatusTheme): StatusTheme {
  defaultTheme = t;
  return t;
}
