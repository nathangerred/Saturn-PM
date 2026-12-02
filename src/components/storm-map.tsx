"use client";
import { useEffect, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import type { GeoJSONSource, StyleSpecification } from "maplibre-gl";
import { fmtRelative, fmtTime } from "@/lib/format";

export interface MapData {
  alerts: GeoJSON.FeatureCollection;
  storms: GeoJSON.FeatureCollection;
  dealers: GeoJSON.FeatureCollection;
  signals?: GeoJSON.FeatureCollection;
  generatedAt: string;
}

const STYLE_URL = process.env.NEXT_PUBLIC_MAP_STYLE_URL;
if (typeof window !== "undefined") maplibregl.setWorkerUrl("/vendor/maplibre-gl-worker.mjs");
// Fallback when no basemap is configured: plain background so data layers still render.
const BLANK_STYLE: StyleSpecification = {
  version: 8,
  sources: {},
  layers: [{ id: "bg", type: "background", paint: { "background-color": "#e9edf2" } }],
};

const LAYERS = [
  { key: "warnings", label: "Warnings", color: "var(--wx-warning)", available: true },
  { key: "watches", label: "Watches", color: "var(--wx-watch)", available: true },
  { key: "advisories", label: "Advisories", color: "var(--wx-advisory)", available: true },
  { key: "storms", label: "Storm footprints", color: "#1d2733", available: true },
  { key: "signals", label: "Early signals (NWS outlooks)", color: "#7a3fb0", available: true },
  { key: "dealers", label: "Dealers", color: "#0f766e", available: true },
  { key: "snow", label: "Forecast snowfall", color: "#94a3b8", available: false, note: "Phase 3: WPC" },
  { key: "ice", label: "Forecast ice", color: "#94a3b8", available: false, note: "Phase 3: WPC" },
  { key: "territories", label: "Brand territories", color: "#94a3b8", available: false, note: "Phase 4" },
  { key: "markets", label: "Campaign markets", color: "#94a3b8", available: false, note: "Phase 4" },
] as const;
type LayerKey = (typeof LAYERS)[number]["key"];

const LEVEL_FILTER: Record<string, string> = { warnings: "warning", watches: "watch", advisories: "advisory" };

export function StormMap({ data, height = 460, focusStormId, onSelectStorm }: {
  data: MapData; height?: number; focusStormId?: string | null; onSelectStorm?: (id: string) => void;
}) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const [ready, setReady] = useState(false);
  const [basemapError, setBasemapError] = useState(false);
  const [visible, setVisible] = useState<Record<LayerKey, boolean>>({
    warnings: true, watches: true, advisories: true, storms: true, signals: true, dealers: true, snow: false, ice: false, territories: false, markets: false,
  });

  useEffect(() => {
    if (!el.current) return;
    const m = new maplibregl.Map({
      container: el.current,
      style: STYLE_URL || BLANK_STYLE,
      center: [-96, 46],
      zoom: 2.8,
      attributionControl: { compact: true },
    });
    map.current = m;
    if (process.env.NODE_ENV !== "production") (window as unknown as { __stormMap?: unknown }).__stormMap = m;
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    m.on("error", (e) => { if (String(e.error?.message ?? "").match(/style|tile|source/i)) setBasemapError(true); });
    m.on("load", () => {
      m.addSource("alerts", { type: "geojson", data: data.alerts });
      m.addSource("storms", { type: "geojson", data: data.storms });
      m.addSource("dealers", { type: "geojson", data: data.dealers });
      m.addSource("signals", { type: "geojson", data: data.signals ?? { type: "FeatureCollection", features: [] } });
      m.addLayer({ id: "signals-fill", type: "fill", source: "signals", paint: { "fill-color": "#7a3fb0", "fill-opacity": 0.08 } });
      m.addLayer({ id: "signals-line", type: "line", source: "signals", paint: { "line-color": "#7a3fb0", "line-width": 1.2, "line-dasharray": [1, 1.5] } });
      const css = getComputedStyle(document.documentElement);
      const c = (v: string) => css.getPropertyValue(v).trim() || "#888";
      const colorExpr = ["match", ["get", "level"], "warning", c("--wx-warning"), "watch", c("--wx-watch"), c("--wx-advisory")] as unknown as string;
      for (const [key, level] of Object.entries(LEVEL_FILTER)) {
        m.addLayer({ id: `alerts-${key}-fill`, type: "fill", source: "alerts", filter: ["==", ["get", "level"], level],
          paint: { "fill-color": colorExpr, "fill-opacity": ["case", ["==", ["get", "category"], "ice_storm"], 0.35, 0.25] } });
        m.addLayer({ id: `alerts-${key}-line`, type: "line", source: "alerts", filter: ["==", ["get", "level"], level],
          paint: { "line-color": colorExpr, "line-width": 1 } });
      }
      m.addLayer({ id: "storms-line", type: "line", source: "storms", paint: { "line-color": "#1d2733", "line-width": 2, "line-dasharray": [2, 1.5] } });
      m.addLayer({ id: "storms-focus", type: "line", source: "storms", filter: ["==", ["get", "id"], ""], paint: { "line-color": "#1f5fbf", "line-width": 3.5 } });
      m.addLayer({ id: "dealers", type: "circle", source: "dealers",
        paint: { "circle-radius": 4.5, "circle-color": "#0f766e", "circle-stroke-color": "#fff", "circle-stroke-width": 1.5 } });

      const popup = (lngLat: maplibregl.LngLatLike, html: string) => new maplibregl.Popup({ maxWidth: "300px" }).setLngLat(lngLat).setHTML(html).addTo(m);
      const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
      m.on("click", "signals-fill", (e) => {
        const p = e.features?.[0]?.properties ?? {};
        popup(e.lngLat, `<div style="font:12px system-ui"><b>Early signal: ${esc(p.hazard).replace(/_/g, " ")}</b> (${esc(p.days)})<br/>NWS ${esc(String(p.office ?? "").replace(/^K/, ""))} outlook<br/><i>“${esc(p.excerpt)}”</i></div>`);
      });
      m.on("click", "dealers", (e) => {
        const p = e.features?.[0]?.properties ?? {};
        popup(e.lngLat, `<div style="font:12px system-ui"><b>${esc(p.name)}</b>${p.synthetic ? ' <span style="color:#7a3fb0">[SYNTHETIC]</span>' : ""}<br/>${esc(p.city)}<br/>Brands: ${esc(p.brands ?? "none recorded")}</div>`);
      });
      for (const key of Object.keys(LEVEL_FILTER)) {
        m.on("click", `alerts-${key}-fill`, (e) => {
          const p = e.features?.[0]?.properties ?? {};
          const snow = p.snowMax != null && p.snowMax !== "null" ? `${esc(p.snowMax)}" max snow (from alert text)` : "Snow amount not stated";
          const ice = p.iceMax != null && p.iceMax !== "null" ? `<br/>${esc(p.iceMax)}" max ice` : "";
          popup(e.lngLat, `<div style="font:12px system-ui"><b>${esc(p.event)}</b>${p.synthetic === true || p.synthetic === "true" ? ' <span style="color:#7a3fb0">[SYNTHETIC]</span>' : ""}<br/>${esc(p.area)}<br/>${snow}${ice}<br/>Onset: ${esc(fmtTime(p.onset))}<br/>Ends: ${esc(fmtTime(p.ends))}<br/><span style="color:#5b6472">Geometry: ${esc(p.geomSource)}</span>${p.stormId && p.stormId !== "null" ? `<br/><a href="/storms/${esc(p.stormId)}" style="color:#1f5fbf">Open storm</a>` : ""}</div>`);
          if (p.stormId && p.stormId !== "null") onSelectStorm?.(String(p.stormId));
        });
        m.on("mouseenter", `alerts-${key}-fill`, () => (m.getCanvas().style.cursor = "pointer"));
        m.on("mouseleave", `alerts-${key}-fill`, () => (m.getCanvas().style.cursor = ""));
      }
      setReady(true);
    });
    return () => { m.remove(); map.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    (m.getSource("alerts") as GeoJSONSource).setData(data.alerts);
    (m.getSource("storms") as GeoJSONSource).setData(data.storms);
    (m.getSource("dealers") as GeoJSONSource).setData(data.dealers);
    (m.getSource("signals") as GeoJSONSource).setData(data.signals ?? { type: "FeatureCollection", features: [] });
  }, [data, ready]);

  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    for (const key of Object.keys(LEVEL_FILTER)) {
      for (const s of ["fill", "line"]) m.setLayoutProperty(`alerts-${key}-${s}`, "visibility", visible[key as LayerKey] ? "visible" : "none");
    }
    m.setLayoutProperty("storms-line", "visibility", visible.storms ? "visible" : "none");
    m.setLayoutProperty("dealers", "visibility", visible.dealers ? "visible" : "none");
    for (const l of ["signals-fill", "signals-line"]) m.setLayoutProperty(l, "visibility", visible.signals ? "visible" : "none");
  }, [visible, ready]);

  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    m.setFilter("storms-focus", ["==", ["get", "id"], focusStormId ?? ""]);
    const f = focusStormId ? data.storms.features.find((x) => x.properties?.id === focusStormId) : undefined;
    const target = f ? [f] : focusStormId ? [] : data.alerts.features;
    if (!target.length) return;
    const b = new maplibregl.LngLatBounds();
    for (const feat of target) walk(feat.geometry, (x, y) => b.extend([x, y]));
    if (!b.isEmpty()) m.fitBounds(b, { padding: 50, maxZoom: 7, duration: 500 });
  }, [focusStormId, ready, data]);

  return (
    <div className="relative overflow-hidden rounded-b-lg" style={{ height }}>
      {/* Inline style: maplibre's unlayered CSS would override Tailwind's layered position utilities. */}
      <div ref={el} style={{ position: "absolute", inset: 0 }} />
      <div className="absolute left-2 top-2 z-10 w-44 rounded-md border border-border bg-surface/95 p-2 text-xs shadow-sm">
        <div className="mb-1 font-medium">Layers</div>
        {LAYERS.filter((l) => l.available).map((l) => (
          <label key={l.key} className="flex items-center gap-2 py-0.5">
            <input type="checkbox" checked={visible[l.key]} onChange={(e) => setVisible((v) => ({ ...v, [l.key]: e.target.checked }))} />
            <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: l.color }} />
            <span className="truncate">{l.label}</span>
          </label>
        ))}
        <div className="mt-1.5 border-t border-border pt-1.5 text-[10px] leading-snug text-muted">
          Coming: forecast snow and ice grids (Phase 3); brand territories and campaign markets (Phase 4).
        </div>
      </div>
      <div className="absolute bottom-2 left-2 z-10 rounded-md border border-border bg-surface/95 px-2 py-1 text-[11px] text-muted">
        Alert polygons are NWS-issued areas, not snowfall contours. Layers generated {fmtRelative(data.generatedAt)}.
        {!STYLE_URL && " Basemap not configured."}
        {basemapError && " Basemap failed to load."}
      </div>
    </div>
  );
}

function walk(g: GeoJSON.Geometry | null, fn: (x: number, y: number) => void) {
  if (!g) return;
  const rec = (c: unknown): void => {
    if (Array.isArray(c) && typeof c[0] === "number") fn(c[0] as number, c[1] as number);
    else if (Array.isArray(c)) c.forEach(rec);
  };
  if (g.type === "GeometryCollection") g.geometries.forEach((x) => walk(x, fn));
  else rec((g as { coordinates: unknown }).coordinates);
}
