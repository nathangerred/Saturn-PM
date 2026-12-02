/**
 * Notification channel adapters. Each turns on when its server-side settings exist.
 * Secrets come from environment variables only and are never stored in the database;
 * the outbox records a masked label instead.
 *
 *   ntfy      NTFY_TOPIC_URL (e.g. https://ntfy.sh/<long-random-topic>), optional NTFY_TOKEN
 *   pushover  PUSHOVER_APP_TOKEN + PUSHOVER_USER_KEY (user or group key)
 *   email     RESEND_API_KEY + EMAIL_FROM + NOTIFY_EMAIL_TO (comma-separated)
 *   webhook   NOTIFY_WEBHOOK_URL (Slack incoming webhook or any endpoint accepting {"text": ...})
 *
 * Minimum priority per channel: NOTIFY_MIN_PRIORITY_<CHANNEL> = high | normal | low
 * Defaults: push channels (ntfy, pushover) = high; email and webhook = normal.
 */
export type Channel = "ntfy" | "pushover" | "email" | "webhook";
export type Priority = "high" | "normal" | "low";

export interface Message {
  title: string;
  body: string;
  url: string | null;
  priority: Priority;
}

export interface SendResult { ok: boolean; status?: number; detail?: string; retryable: boolean }

export interface ChannelConfig {
  channel: Channel;
  label: string; // masked, safe to store and display
  minPriority: Priority;
  send: (m: Message, fetchImpl?: typeof fetch) => Promise<SendResult>;
}

const RANK: Record<Priority, number> = { low: 0, normal: 1, high: 2 };
export const meetsPriority = (p: Priority, min: Priority) => RANK[p] >= RANK[min];

function mask(s: string, keep = 4): string {
  return s.length <= keep ? "****" : `…${s.slice(-keep)}`;
}

async function post(url: string, init: RequestInit, fetchImpl: typeof fetch = fetch): Promise<SendResult> {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 15_000);
    const res = await fetchImpl(url, { ...init, method: "POST", signal: ctrl.signal });
    clearTimeout(t);
    const text = (await res.text()).slice(0, 500);
    return { ok: res.ok, status: res.status, detail: text, retryable: res.status === 429 || res.status >= 500 };
  } catch (e) {
    return { ok: false, detail: String((e as Error).message ?? e), retryable: true };
  }
}

function minFor(channel: Channel, env: Record<string, string | undefined>): Priority {
  const v = env[`NOTIFY_MIN_PRIORITY_${channel.toUpperCase()}`];
  if (v === "high" || v === "normal" || v === "low") return v;
  return channel === "ntfy" || channel === "pushover" ? "high" : "normal";
}

type Env = Record<string, string | undefined>;
export function configuredChannels(env: Env = process.env): ChannelConfig[] {
  const out: ChannelConfig[] = [];

  if (env.NTFY_TOPIC_URL) {
    const url = env.NTFY_TOPIC_URL;
    out.push({
      channel: "ntfy", label: `ntfy topic ${mask(url, 6)}`, minPriority: minFor("ntfy", env),
      send: (m, f) => post(url, {
        headers: {
          // ntfy headers must be ASCII; titles are ours, but strip anything else defensively.
          Title: m.title.replace(/[^\x20-\x7E]/g, ""),
          Priority: m.priority === "high" ? "high" : m.priority === "normal" ? "default" : "low",
          Tags: m.priority === "high" ? "snowflake,warning" : "snowflake",
          ...(m.url ? { Click: m.url } : {}),
          ...(env.NTFY_TOKEN ? { Authorization: `Bearer ${env.NTFY_TOKEN}` } : {}),
        },
        body: m.body,
      }, f),
    });
  }

  if (env.PUSHOVER_APP_TOKEN && env.PUSHOVER_USER_KEY) {
    const token = env.PUSHOVER_APP_TOKEN, user = env.PUSHOVER_USER_KEY;
    out.push({
      channel: "pushover", label: `Pushover ${mask(user)}`, minPriority: minFor("pushover", env),
      send: (m, f) => post("https://api.pushover.net/1/messages.json", {
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          token, user, title: m.title.slice(0, 250), message: m.body.slice(0, 1024),
          priority: m.priority === "high" ? "1" : m.priority === "low" ? "-1" : "0",
          ...(m.url ? { url: m.url, url_title: "Open in Storm Intelligence" } : {}),
        }).toString(),
      }, f),
    });
  }

  if (env.RESEND_API_KEY && env.EMAIL_FROM && env.NOTIFY_EMAIL_TO) {
    const key = env.RESEND_API_KEY, from = env.EMAIL_FROM;
    const to = env.NOTIFY_EMAIL_TO.split(",").map((s) => s.trim()).filter(Boolean);
    out.push({
      channel: "email", label: `email to ${to.length} recipient${to.length === 1 ? "" : "s"}`, minPriority: minFor("email", env),
      send: (m, f) => post("https://api.resend.com/emails", {
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from, to, subject: m.title,
          text: `${m.body}${m.url ? `\n\n${m.url}` : ""}\n\nStorm Intelligence`,
          html: `<p>${escapeHtml(m.body)}</p>${m.url ? `<p><a href="${escapeHtml(m.url)}">Open in Storm Intelligence</a></p>` : ""}`,
        }),
      }, f),
    });
  }

  if (env.NOTIFY_WEBHOOK_URL) {
    const url = env.NOTIFY_WEBHOOK_URL;
    out.push({
      channel: "webhook", label: `webhook ${mask(url, 6)}`, minPriority: minFor("webhook", env),
      send: (m, f) => post(url, {
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: `*${m.title}*\n${m.body}${m.url ? `\n${m.url}` : ""}` }),
      }, f),
    });
  }
  return out;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}
