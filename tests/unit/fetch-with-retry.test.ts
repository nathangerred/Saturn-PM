import { describe, expect, it, vi } from "vitest";
import { fetchWithRetry, parseRetryAfter } from "@/lib/http/fetch-with-retry";

const noSleep = async () => {};
const resp = (status: number, body = "{}", headers: Record<string, string> = {}) => new Response(status === 304 ? null : body, { status, headers });

describe("fetchWithRetry", () => {
  it("returns ok on first success", async () => {
    const f = vi.fn().mockResolvedValue(resp(200, '{"a":1}'));
    const r = await fetchWithRetry("https://x", { fetchImpl: f, sleep: noSleep });
    expect(r).toMatchObject({ kind: "ok", attempts: 1, text: '{"a":1}' });
  });
  it("retries 503 then succeeds", async () => {
    const f = vi.fn().mockResolvedValueOnce(resp(503)).mockResolvedValueOnce(resp(200));
    const r = await fetchWithRetry("https://x", { fetchImpl: f, sleep: noSleep });
    expect(r).toMatchObject({ kind: "ok", attempts: 2 });
  });
  it("honors Retry-After on 429", async () => {
    const sleep = vi.fn(noSleep);
    const f = vi.fn().mockResolvedValueOnce(resp(429, "", { "retry-after": "7" })).mockResolvedValueOnce(resp(200));
    await fetchWithRetry("https://x", { fetchImpl: f, sleep });
    expect(sleep).toHaveBeenCalledWith(7000);
  });
  it("does not retry 404", async () => {
    const f = vi.fn().mockResolvedValue(resp(404, "nope"));
    const r = await fetchWithRetry("https://x", { fetchImpl: f, sleep: noSleep });
    expect(r).toMatchObject({ kind: "http_error", status: 404, attempts: 1 });
    expect(f).toHaveBeenCalledTimes(1);
  });
  it("gives up after maxAttempts on persistent 500", async () => {
    const f = vi.fn(async () => resp(500));
    const r = await fetchWithRetry("https://x", { fetchImpl: f, sleep: noSleep, maxAttempts: 3 });
    expect(r).toMatchObject({ kind: "http_error", status: 500, attempts: 3 });
  });
  it("reports timeouts as network errors", async () => {
    const f = vi.fn((_u: string, init?: RequestInit) => new Promise<Response>((_, rej) => {
      init?.signal?.addEventListener("abort", () => rej(new Error("aborted")));
    }));
    const r = await fetchWithRetry("https://x", { fetchImpl: f as typeof fetch, sleep: noSleep, timeoutMs: 5, maxAttempts: 2 });
    expect(r).toMatchObject({ kind: "network_error", error: "timeout after 5ms", attempts: 2 });
  });
  it("sends conditional headers and handles 304", async () => {
    const f = vi.fn().mockResolvedValue(resp(304));
    const r = await fetchWithRetry("https://x", { fetchImpl: f, sleep: noSleep, etag: '"abc"' });
    expect(r.kind).toBe("not_modified");
    expect(f.mock.calls[0][1].headers["If-None-Match"]).toBe('"abc"');
  });
  it("parses Retry-After dates", () => {
    expect(parseRetryAfter(new Date(10_000).toUTCString(), 0)).toBe(10_000);
    expect(parseRetryAfter(null)).toBeNull();
  });
});
