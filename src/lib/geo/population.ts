/**
 * US Census Bureau county population estimates (Vintage 2025, co-est2025-alldata.csv).
 * Joined to NWS county zones by state + county FIPS (NWS county UGC = state abbr + "C" + county FIPS).
 */
export const POPULATION_DATASET = {
  vintage: 2025,
  url: "https://www2.census.gov/programs-surveys/popest/datasets/2020-2025/counties/totals/co-est2025-alldata.csv",
  column: "POPESTIMATE2025",
};

/**
 * Fallback for NWS counties absent from the current vintage. Census replaced Connecticut's
 * 8 counties with planning regions from Vintage 2022 on, but NWS zones still use the
 * legacy counties; Vintage 2021 is the latest release that has them.
 */
export const POPULATION_FALLBACK = {
  vintage: 2021,
  url: "https://www2.census.gov/programs-surveys/popest/datasets/2020-2021/counties/totals/co-est2021-alldata.csv",
  column: "POPESTIMATE2021",
};

/** 2020 Census tract centers of population: one point per tract with its population. */
export const TRACT_CENTERS = {
  url: "https://www2.census.gov/geo/docs/reference/cenpop2020/tract/CenPop2020_Mean_TR.txt",
};

export interface TractCenter { geoid: string; population: number; lat: number; lon: number }

export function parseTractCenters(text: string): TractCenter[] {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter(Boolean);
  const h = lines[0].split(",");
  const ix = (k: string) => { const i = h.indexOf(k); if (i < 0) throw new Error(`Tract file missing ${k}`); return i; };
  const [s, c, t, p, la, lo] = ["STATEFP", "COUNTYFP", "TRACTCE", "POPULATION", "LATITUDE", "LONGITUDE"].map(ix);
  const out: TractCenter[] = [];
  for (const line of lines.slice(1)) {
    const f = line.split(",");
    const population = Number(f[p]), lat = Number(f[la]), lon = Number(f[lo]);
    if (!Number.isFinite(population) || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    out.push({ geoid: `${f[s]}${f[c]}${f[t]}`, population, lat, lon });
  }
  return out;
}

export const STATE_FIPS: Record<string, string> = {
  "01": "AL", "02": "AK", "04": "AZ", "05": "AR", "06": "CA", "08": "CO", "09": "CT", "10": "DE", "11": "DC", "12": "FL",
  "13": "GA", "15": "HI", "16": "ID", "17": "IL", "18": "IN", "19": "IA", "20": "KS", "21": "KY", "22": "LA", "23": "ME",
  "24": "MD", "25": "MA", "26": "MI", "27": "MN", "28": "MS", "29": "MO", "30": "MT", "31": "NE", "32": "NV", "33": "NH",
  "34": "NJ", "35": "NM", "36": "NY", "37": "NC", "38": "ND", "39": "OH", "40": "OK", "41": "OR", "42": "PA", "44": "RI",
  "45": "SC", "46": "SD", "47": "TN", "48": "TX", "49": "UT", "50": "VT", "51": "VA", "53": "WA", "54": "WV", "55": "WI",
  "56": "WY", "72": "PR",
};

/** Parse the Census CSV into NWS county codes -> population. County rows only (SUMLEV 050). */
export function parseCountyPopulation(csv: string, column = POPULATION_DATASET.column): Map<string, number> {
  const lines = csv.split(/\r?\n/).filter(Boolean);
  const header = lines[0].split(",");
  const idx = (k: string) => {
    const i = header.indexOf(k);
    if (i < 0) throw new Error(`Census CSV missing column ${k}`);
    return i;
  };
  const [iSum, iState, iCounty, iPop] = [idx("SUMLEV"), idx("STATE"), idx("COUNTY"), idx(column)];
  const out = new Map<string, number>();
  for (const line of lines.slice(1)) {
    // County names can contain commas inside quotes; the numeric columns we need come before/after
    // them positionally only if unquoted. Parse quoted fields properly.
    const f = splitCsv(line);
    if (f[iSum] !== "050") continue;
    const st = STATE_FIPS[f[iState]];
    const pop = Number(f[iPop]);
    if (!st || !Number.isFinite(pop)) continue;
    out.set(`${st}C${f[iCounty]}`, pop);
  }
  return out;
}

function splitCsv(line: string): string[] {
  const out: string[] = [];
  let cur = "", q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) { if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"') q = true;
    else if (ch === ",") { out.push(cur); cur = ""; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}
