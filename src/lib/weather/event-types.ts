/**
 * Normalized winter hazard taxonomy shared by all providers.
 * Provider wording is always preserved separately in weather_alerts.event_type.
 */
export const EVENT_CATEGORIES = [
  "blizzard",
  "winter_storm",
  "ice_storm",
  "lake_effect_snow",
  "snow_squall",
  "winter_weather",
  "freezing_rain",
  "extreme_cold",
  "other",
] as const;
export type EventCategory = (typeof EVENT_CATEGORIES)[number];

export type AlertLevel = "warning" | "watch" | "advisory" | "statement";

/** Categories that can, on their own, justify a snow/ice equipment opportunity. */
export const COMMERCIAL_CATEGORIES: ReadonlySet<EventCategory> = new Set([
  "blizzard",
  "winter_storm",
  "ice_storm",
  "lake_effect_snow",
  "snow_squall",
  "winter_weather",
  "freezing_rain",
]);

/**
 * NWS event names relevant to snow and ice. Some legacy names (e.g. "Lake Effect
 * Snow Advisory", "Blizzard Watch") were consolidated by NWS in past seasons;
 * they are kept so archived or regional products still classify correctly.
 * VERIFY against https://api.weather.gov/alerts/types once network access exists.
 */
export const NWS_EVENT_MAP: Record<string, { category: EventCategory; level: AlertLevel }> = {
  "Blizzard Warning": { category: "blizzard", level: "warning" },
  "Blizzard Watch": { category: "blizzard", level: "watch" },
  "Winter Storm Warning": { category: "winter_storm", level: "warning" },
  "Winter Storm Watch": { category: "winter_storm", level: "watch" },
  "Ice Storm Warning": { category: "ice_storm", level: "warning" },
  "Lake Effect Snow Warning": { category: "lake_effect_snow", level: "warning" },
  "Lake Effect Snow Watch": { category: "lake_effect_snow", level: "watch" },
  "Lake Effect Snow Advisory": { category: "lake_effect_snow", level: "advisory" },
  "Snow Squall Warning": { category: "snow_squall", level: "warning" },
  "Winter Weather Advisory": { category: "winter_weather", level: "advisory" },
  "Freezing Rain Advisory": { category: "freezing_rain", level: "advisory" },
  "Extreme Cold Warning": { category: "extreme_cold", level: "warning" },
  "Extreme Cold Watch": { category: "extreme_cold", level: "watch" },
  "Cold Weather Advisory": { category: "extreme_cold", level: "advisory" },
  "Wind Chill Warning": { category: "extreme_cold", level: "warning" },
  "Wind Chill Watch": { category: "extreme_cold", level: "watch" },
  "Wind Chill Advisory": { category: "extreme_cold", level: "advisory" },
};

export const NWS_WINTER_EVENTS = Object.keys(NWS_EVENT_MAP);

export function classifyNwsEvent(event: string): { category: EventCategory; level: AlertLevel } {
  return NWS_EVENT_MAP[event] ?? { category: "other", level: "statement" };
}

export const LEVEL_RANK: Record<AlertLevel, number> = { warning: 3, watch: 2, advisory: 1, statement: 0 };
