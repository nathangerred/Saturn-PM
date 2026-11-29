/**
 * HTTP fetch with timeout, bounded exponential backoff with jitter,
 * Retry-After support, and conditional request headers.
 *
 * Returns a discriminated result instead of throwing so callers can record
 * precise ingestion outcomes (timeout vs 5xx vs 304 vs malformed).
 */
export type FetchOutcome =
  | { kind: "ok"; status: number; headers: Headers; text: string; attempts: number; url: string }
  | { kind: "not_modified"; status: 304; headers: Headers; attempts: number; url: string }
  | { kind: "http_error"; status: number; headers: Headers; text: string; attempts: number; url: string }
  | { kind: "network_error"; error: string; attempts: number; url: string };

export interface FetchOptions {
  headers?: Record<string, string>;
  timeoutMs?: number;
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  etag?: string | null;
  lastModified?: string | null;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

const RETRYABLE = new Set([408, 425, 429, 500, 502, 503, 504]);

export function parseRetryAfter(value: string | null, now = Date.now()): number | null {
  if (!value) return null;
  const secs = Number(value);
  if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, date - now);
}

export async function fetchWithRetry(url: string, opts: FetchOptions = {}): Promise<FetchOutcome> {
  const {
    timeoutMs = 20_000,
    maxAttempts = 4,
    baseDelayMs = 1_000,
    maxDelayMs = 30_000,
    fetchImpl = fetch,
    sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  } = opts;
  const headers: Record<string, string> = { ...opts.headers };
  if (opts.etag) headers["If-None-Match"] = opts.etag;
  if (opts.lastModified) headers["If-Modified-Since"] = opts.lastModified;

  let lastError = "unknown";
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url, { headers, signal: ctrl.signal, redirect: "follow" });
      clearTimeout(timer);
      if (res.status === 304) return { kind: "not_modified", status: 304, headers: res.headers, attempts: attempt, url };
      const text = await res.text();
      if (res.ok) return { kind: "ok", status: res.status, headers: res.headers, text, attempts: attempt, url };
      if (!RETRYABLE.has(res.status) || attempt === maxAttempts) {
        return { kind: "http_error", status: res.status, headers: res.headers, text, attempts: attempt, url };
      }
      const ra = parseRetryAfter(res.headers.get("retry-after"));
      await sleep(Math.min(maxDelayMs, ra ?? backoff(attempt, baseDelayMs)));
    } catch (err) {
      clearTimeout(timer);
      lastError = ctrl.signal.aborted ? `timeout after ${timeoutMs}ms` : describeError(err);
      if (attempt === maxAttempts) break;
      await sleep(Math.min(maxDelayMs, backoff(attempt, baseDelayMs)));
    }
  }
  return { kind: "network_error", error: lastError, attempts: maxAttempts, url };
}

function backoff(attempt: number, base: number): number {
  const exp = base * 2 ** (attempt - 1);
  return exp / 2 + Math.random() * (exp / 2);
}

/** undici wraps the useful detail (ENOTFOUND, ECONNRESET, cert errors) in `cause`. */
function describeError(err: unknown): string {
  const e = err as { message?: string; cause?: { code?: string; message?: string } };
  const cause = e?.cause?.code ?? e?.cause?.message;
  return cause ? `${e?.message ?? "error"} (${cause})` : String(e?.message ?? err);
}
