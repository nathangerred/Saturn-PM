import pino from "pino";

export const log = pino({
  level: process.env.LOG_LEVEL ?? "info",
  base: { service: process.env.SERVICE_NAME ?? "storm-intelligence" },
  redact: {
    paths: ["*.token", "*.apiKey", "*.user", "*.password", "headers.authorization", "recipient"],
    censor: "[redacted]",
  },
});

export function newCorrelationId(): string {
  return crypto.randomUUID();
}
