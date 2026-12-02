/**
 * Parse NWS UGC zone lists, e.g.
 *   "NCZ001>006-018>020-VAZ007-009>020-WVZ042>044-507-508-030130-"
 * -> NCZ001..NCZ006, NCZ018..NCZ020, VAZ007, VAZ009..VAZ020, WVZ042..WVZ044, WVZ507, WVZ508.
 * Numbers inherit the most recent state+type prefix; the trailing 6-digit token is the
 * expiration time (ddhhmm) and is ignored.
 */
export function parseUgc(block: string): string[] {
  const out: string[] = [];
  let prefix: string | null = null;
  for (const tok of block.replace(/\s+/g, "").split("-")) {
    if (!tok) continue;
    let m = tok.match(/^([A-Z]{2}[ZC])(\d{3})(?:>(\d{3}))?$/);
    if (m) { prefix = m[1]; push(m[2], m[3]); continue; }
    m = tok.match(/^(\d{3})(?:>(\d{3}))?$/);
    if (m && prefix) { push(m[1], m[2]); continue; }
    // 6-digit expiration or anything else: ignore.
  }
  return [...new Set(out)];
  function push(a: string, b?: string) {
    const from = Number(a), to = b ? Number(b) : from;
    for (let n = from; n <= to && n - from < 1000; n++) out.push(`${prefix}${String(n).padStart(3, "0")}`);
  }
}
