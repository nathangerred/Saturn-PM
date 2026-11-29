import { z } from "zod";

/**
 * Server-side configuration. Never import this from a client component.
 * Secrets are read from the process environment only; they are never stored
 * in system_settings and never returned by any API route.
 */
const EnvSchema = z.object({
  DATABASE_URL: z.string().url(),
  APP_BASE_URL: z.string().url().default("http://localhost:3000"),
  NWS_USER_AGENT_APP: z.string().default("StormIntelligence/0.1"),
  NWS_CONTACT_EMAIL: z.string().email().optional(),
  HTTP_TIMEOUT_MS: z.coerce.number().int().positive().default(20_000),
  LOG_LEVEL: z.enum(["trace", "debug", "info", "warn", "error"]).default("info"),
  PUSHOVER_APP_TOKEN: z.string().optional(),
  PUSHOVER_USER_KEY: z.string().optional(),
  RESEND_API_KEY: z.string().optional(),
  EMAIL_FROM: z.string().optional(),
  ADMIN_ALERT_EMAIL: z.string().email().optional(),
  ALLOW_SYNTHETIC_DATA: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
});

export type Env = z.infer<typeof EnvSchema>;

let cached: Env | undefined;
export function env(): Env {
  if (!cached) cached = EnvSchema.parse(process.env);
  return cached;
}

/** NWS asks for a User-Agent that identifies the app and a contact. */
export function nwsUserAgent(e: Env = env()): string {
  return e.NWS_CONTACT_EMAIL
    ? `${e.NWS_USER_AGENT_APP} (${e.NWS_CONTACT_EMAIL})`
    : e.NWS_USER_AGENT_APP;
}
