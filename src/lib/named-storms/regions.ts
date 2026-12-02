/**
 * Region words used in news headlines, mapped to US state / Canadian province codes.
 * Used only to match a named storm to NWS-based storms; never to draw geography.
 * Broad regions are approximate by nature and are kept as raw terms too.
 */
const STATES: Record<string, string> = {
  alabama: "AL", alaska: "AK", arizona: "AZ", arkansas: "AR", california: "CA", colorado: "CO", connecticut: "CT",
  delaware: "DE", florida: "FL", georgia: "GA", hawaii: "HI", idaho: "ID", illinois: "IL", indiana: "IN", iowa: "IA",
  kansas: "KS", kentucky: "KY", louisiana: "LA", maine: "ME", maryland: "MD", massachusetts: "MA", michigan: "MI",
  minnesota: "MN", mississippi: "MS", missouri: "MO", montana: "MT", nebraska: "NE", nevada: "NV", "new hampshire": "NH",
  "new jersey": "NJ", "new mexico": "NM", "new york": "NY", "north carolina": "NC", "north dakota": "ND", ohio: "OH",
  oklahoma: "OK", oregon: "OR", pennsylvania: "PA", "rhode island": "RI", "south carolina": "SC", "south dakota": "SD",
  tennessee: "TN", texas: "TX", utah: "UT", vermont: "VT", virginia: "VA", washington: "WA", "west virginia": "WV", wisconsin: "WI", wyoming: "WY",
  ontario: "ON", quebec: "QC", manitoba: "MB", saskatchewan: "SK", alberta: "AB", "british columbia": "BC",
  "nova scotia": "NS", "new brunswick": "NB", newfoundland: "NL", "prince edward island": "PE",
};

const REGIONS: Record<string, string[]> = {
  "new england": ["ME", "NH", "VT", "MA", "RI", "CT"],
  northeast: ["ME", "NH", "VT", "MA", "RI", "CT", "NY", "NJ", "PA"],
  "mid-atlantic": ["NY", "NJ", "PA", "DE", "MD", "DC", "VA", "WV"],
  "i-95": ["VA", "DC", "MD", "DE", "PA", "NJ", "NY", "CT", "RI", "MA"],
  "east coast": ["ME", "NH", "MA", "RI", "CT", "NY", "NJ", "DE", "MD", "DC", "VA", "NC", "SC", "GA"],
  east: ["ME", "NH", "VT", "MA", "RI", "CT", "NY", "NJ", "PA", "DE", "MD", "DC", "VA", "WV", "NC", "SC", "GA"],
  southeast: ["VA", "NC", "SC", "GA", "FL", "AL", "TN", "KY"],
  south: ["TX", "OK", "AR", "LA", "MS", "AL", "TN", "KY", "GA", "SC", "NC"],
  "gulf coast": ["TX", "LA", "MS", "AL", "FL"],
  midwest: ["OH", "IN", "IL", "MI", "WI", "MN", "IA", "MO", "KS", "NE", "SD", "ND"],
  "upper midwest": ["MN", "WI", "MI", "IA", "ND", "SD"],
  "great lakes": ["MN", "WI", "MI", "IL", "IN", "OH", "PA", "NY"],
  "ohio valley": ["OH", "KY", "IN", "IL", "WV", "PA"],
  "tennessee valley": ["TN", "AL", "MS", "KY"],
  appalachians: ["WV", "VA", "KY", "TN", "NC", "PA"],
  plains: ["ND", "SD", "NE", "KS", "OK", "TX"],
  "northern plains": ["ND", "SD", "NE", "MT", "MN"],
  "southern plains": ["KS", "OK", "TX"],
  "central us": ["NE", "KS", "IA", "MO", "OK"],
  heartland: ["NE", "KS", "IA", "MO"],
  rockies: ["MT", "WY", "CO", "UT", "ID", "NM"],
  west: ["WA", "OR", "CA", "NV", "ID", "MT", "WY", "UT", "CO", "AZ", "NM"],
  "pacific northwest": ["WA", "OR", "ID"],
  northwest: ["WA", "OR", "ID", "MT"],
  southwest: ["AZ", "NM", "NV", "UT", "CA"],
  sierra: ["CA", "NV"],
  "four corners": ["AZ", "NM", "CO", "UT"],
};

const CITIES: Record<string, string> = {
  chicago: "IL", "new york city": "NY", nyc: "NY", boston: "MA", denver: "CO", minneapolis: "MN", "twin cities": "MN",
  detroit: "MI", philadelphia: "PA", pittsburgh: "PA", cleveland: "OH", columbus: "OH", cincinnati: "OH", buffalo: "NY",
  milwaukee: "WI", "st. louis": "MO", "kansas city": "MO", omaha: "NE", "des moines": "IA", indianapolis: "IN",
  baltimore: "MD", "washington, d.c.": "DC", "d.c.": "DC", atlanta: "GA", nashville: "TN", memphis: "TN", dallas: "TX",
  houston: "TX", "oklahoma city": "OK", "salt lake": "UT", seattle: "WA", albany: "NY", syracuse: "NY", hartford: "CT",
  providence: "RI", toronto: "ON", montreal: "QC", ottawa: "ON", winnipeg: "MB", calgary: "AB",
};

export interface RegionHit { codes: string[]; terms: string[] }

function escape(s: string) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }

// Longest phrases first so "west virginia" wins over "west", "new york city" over "new york".
const ENTRIES = [
  ...Object.entries(STATES).map(([k, v]) => [k, [v]] as const),
  ...Object.entries(REGIONS),
  ...Object.entries(CITIES).map(([k, v]) => [k, [v]] as const),
].sort((a, b) => b[0].length - a[0].length);
const PATTERN = new RegExp(`(?<![a-z])(${ENTRIES.map(([k]) => escape(k)).join("|")})(?![a-z])`, "gi");
const LOOKUP = new Map<string, readonly string[]>(ENTRIES.map(([k, v]) => [k, v]));

export function extractRegions(text: string): RegionHit {
  const codes = new Set<string>();
  const terms = new Set<string>();
  // "Washington" alone is the state; "Washington, D.C." is handled by the city entry.
  const t = text.replace(/washington,?\s+d\.?c\.?/gi, "d.c.");
  for (const m of t.matchAll(PATTERN)) {
    const key = m[1].toLowerCase();
    const v = LOOKUP.get(key);
    if (!v) continue;
    v.forEach((c) => codes.add(c));
    terms.add(key);
  }
  return { codes: [...codes].sort(), terms: [...terms].sort() };
}
