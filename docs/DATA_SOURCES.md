# Data Sources

Status key:

- **Implemented, tested offline**: code exists and is covered by tests using synthetic fixtures built from the provider's documented format.
- **Live-verified**: tested against the real provider. Nothing is in this state yet.
- **Researched**: documented below, not built.

> **Update (Dec 1, 2026): NWS alerts are now live-verified.** Network access was granted. `pnpm smoke:nws` and a full worker run against api.weather.gov succeeded: 10/10 live winter alerts passed validation and normalization, 10 inserted, 0 rejected, 7 storms consolidated. Recorded responses are in `tests/fixtures/recorded/` and run in the unit suite. Findings are listed in section 1. ECCC, WPC and the other sources below are still unverified.
>
> **Original limitation (Nov 29, 2026):** the development session that produced this code had no network access to any weather provider (api.weather.gov, weather.gc.ca, NOAA WPC, Census and the rest were all blocked by the sandbox egress policy). Every provider detail below comes from the providers' published documentation as known to the engineer, **not** from a live response. Each item marked "VERIFY" must be checked with `pnpm smoke:nws` (and equivalents) before the related MVP criterion is treated as complete.

## 1. NWS API (United States): alerts

| | |
|---|---|
| Status | Implemented and **live-verified** (Dec 1, 2026) |
| Endpoint | `GET https://api.weather.gov/alerts/active?status=actual&event=<comma list>` |
| Format | GeoJSON (`application/geo+json`), CAP-derived properties |
| Auth | None. A `User-Agent` identifying the app and a contact is required (`NWS_USER_AGENT_APP`, `NWS_CONTACT_EMAIL`). |
| Licence | US Government work, public domain |
| Rate limit | Not published as a number. NWS asks for "reasonable" use and returns 429/503 when exceeded. Every 30 minutes is far below any plausible limit. |
| Caching | Verified: weak `ETag` (`W/"..."`), no `Last-Modified`, `Cache-Control: public, max-age=5`. The client sends `If-None-Match` and handles 304. |

Fields captured: `id`, `event`, `messageType` (Alert/Update/Cancel), `status`, `headline`, `description`, `instruction`, `senderName`, `sent`, `effective`, `onset`, `expires`, `ends`, `severity`, `urgency`, `certainty`, `areaDesc`, `geocode.UGC`, `geocode.SAME`, `references[]`, `parameters.VTEC`, `parameters.NWSheadline`, geometry, plus our retrieval timestamp and a raw payload copy.

Live findings (Dec 1, 2026 sample of 10 alerts, mostly western mountains and Alaska):

- **0 of 10 alerts had a polygon.** All were zone-based, so the NWS zone shapefile loader is a prerequisite for showing real alerts on the map. Until it exists, real storms appear in lists without geometry.
- Snow amounts were found in all alert texts. Two wording patterns needed parser changes: "around 1 to 3 inches", and **elevation tiers** ("14 to 20 inches above 9000 feet; ... up to 4 inches above 7000 feet"). The representative amount is now the unqualified or lowest-elevation tier; the mountain maximum is kept separately and flagged.
- Some alerts give **different amounts per place** ("For Portage, 10 to 15 inches"). These are flagged `locationVaries`; the stated maximum is not a market-level amount. Market-level amounts should come from gridpoint sampling (section 2).
- `/alerts/types` (verified) no longer lists Blizzard Watch, Lake Effect Snow Watch/Advisory, Freezing Rain Advisory or any Wind Chill product. Those names stay in the map only for archived data.
- Node's built-in `fetch` ignores `HTTPS_PROXY`. In proxied environments set `NODE_USE_ENV_PROXY=1` (and `NODE_EXTRA_CA_CERTS` if the proxy re-signs TLS).

Known behaviors the code handles:

- **Geometry is often null.** Zone-based alerts carry UGC codes instead of a polygon. We resolve them against loaded NWS zone/county shapefiles (`geographic_boundaries`). If the zones are not loaded, the alert is stored with `geom_source = 'unresolved'` and is never placed on the map by guesswork.
- `expires` is when the *message* expires; `ends` is when the *hazard* ends. Both are stored separately.
- `Update` messages reference what they replace; we mark the referenced alert superseded. `Cancel` messages deactivate their references.
- Absence from a complete, successful feed deactivates an alert. A failed, partial or malformed fetch never does.
- `/alerts/active` is documented as unpaginated. If a `pagination.next` link ever appears, the run is marked `partial` and absence-based expiry is skipped.

Event names used for filtering are in `src/lib/weather/event-types.ts`. **VERIFY** them against `GET /alerts/types`: NWS consolidated several winter products in recent years (e.g. Wind Chill products were renamed to Extreme Cold / Cold Weather Advisory), and legacy names are kept only so archived data still classifies.

Snow and ice amounts are extracted from alert text by a deliberately conservative parser (`accumulation-parser.ts`). It only reads explicit numeric statements ("between 8 and 12 inches") and returns null otherwise. Null means *unknown* and is never scored as zero or as a favorable value. The sentence each amount came from is stored and shown in the UI.

## 2. NWS API: zones, points, gridpoints (researched)

- **Zone and county boundaries: implemented and live-verified (Dec 1, 2026).** Source: NWS GIS shapefiles at `https://www.weather.gov/gis/PublicZones` and `/gis/Counties`. Current versions `z_16ap26` (4,157 rows, 4,080 zone codes) and `c_16ap26` (3,352 rows, 3,269 county codes), both valid from April 16, 2026. Loaded with `pnpm geo:nws-zones`, which checks the MD5 that NWS publishes, reprojects NAD83 to WGS84, unions multi-part rows per UGC code, and removes codes retired by a new version. NWS updates these roughly yearly: when the page lists a new file, update `NWS_BOUNDARY_DATASETS` in `src/lib/geo/nws-zones.ts` with the new name and MD5. After loading, all 10 sampled live alerts resolved to geometry. Fire zones and marine zones are not loaded (not relevant to snow equipment).
- `/zones/{type}/{zoneId}` returns zone geometry one at a time; not used for bulk loading.
- `/points/{lat},{lon}` maps a location to its forecast office and grid cell.
- `/gridpoints/{wfo}/{x},{y}` returns raw NDFD forecast layers including `snowfallAmount` and `iceAccumulation` as time series (unit given per layer, typically `wmoUnit:mm`). **This is the recommended first snowfall/ice forecast source**: sample the grid at each market centroid and dealer location. It uses the API we already integrate, needs no raster processing, and gives quantitative amounts with valid periods.

## 3. NOAA Weather Prediction Center (researched)

| Product | Likely format | Use |
|---|---|---|
| Probabilistic Winter Precipitation Forecast (PWPF): snow/ice exceedance probabilities and percentiles | GRIB2; graphics; possibly KML/shapefile | Confidence factor; "chance of 4+/8+ inches" |
| Winter Storm Severity Index (WSSI), Probabilistic WSSI | GIS downloads (KML/shapefile) per the WSSI page | Impact severity polygons |
| Heavy snow / winter weather discussions | Text products | AI summaries only, never as structured data |

Not every WPC graphic has a machine-readable equivalent. GRIB2 ingestion needs a raster toolchain (GDAL or `eccodes`) in the worker image, which is a material addition. Recommendation: ship gridpoint sampling (section 2) first, then add WSSI polygons (vector, simpler), then PWPF GRIB2 if probability bands prove valuable. VERIFY all paths and formats; the NOAA ArcGIS REST services at `mapservices.weather.noaa.gov` may expose some of these as queryable layers, which would avoid GRIB2 entirely.

## 4. Environment and Climate Change Canada (researched)

| | |
|---|---|
| Alerts | CAP XML on MSC Datamart (`dd.weather.gc.ca`), organized by date/office/hour; also exposed through MSC GeoMet OGC API (`api.weather.gc.ca`) as a weather alerts collection. VERIFY current paths: the Datamart directory layout has changed before. |
| Format | CAP 1.2 XML with paired English and French `info` blocks; polygons in CAP `area` elements |
| Licence | Environment and Climate Change Canada Data Servers End-use Licence (Open Government Licence terms). Attribution required. |
| Auth | None |

Normalization: same `NormalizedAlert` shape as NWS, `country_code = 'CA'`, original language preserved, English used for display with French stored. Canadian warning types (e.g. Snowfall Warning, Freezing Rain Warning, Winter Storm Warning, Blizzard Warning, Snow Squall Warning) need their own entries in the event map. Snowfall thresholds in Canadian alerts are in centimetres; values are stored in original units and converted to inches internally.

## 5. Named winter storms (The Weather Channel)

| | |
|---|---|
| Status | Implemented and **live-verified** (Dec 2, 2026); runs every 30 minutes |
| Source | Google News RSS search: `"Winter Storm" site:weather.com when:14d` (confirming) and `"Winter Storm" "Weather Channel" when:7d` (corroboration only) |
| What we read | Headline, link, date and publisher only. We never fetch weather.com pages. |
| TWC detection | Google News tags each item `<source url="https://weather.com">The Weather Channel</source>` |

How a name is applied (product decision Dec 2, 2026: names from TWC headlines apply automatically):

1. Extract `Winter Storm <Name>` from headlines, ignoring title-case words that are not names ("Winter Storm Slams ...").
2. Confirm when the name is in a Weather Channel headline AND either it is on the season list an admin pasted into Settings, or it appears in two or more TWC headlines. Other outlets alone never confirm a name. The season list never assigns a name by itself.
3. On confirmation, emit a high-priority "Weather Channel named Winter Storm X" event immediately, even if no NWS alert exists yet (TWC often names storms days ahead).
4. Link the name to NWS-based storms that share a state/region and whose timing falls within 1 day before to 7 days after the first headline. A named system can span several of our storms, so the name may apply to more than one. A storm that already has a different verified name is never overwritten.

Verified on real data: last winter's Weather Channel headlines (Jan to mid-Mar 2026) yield Fern, Gianna and Hernando with no false names; that feed is a recorded test fixture. As of Dec 2, 2026 no 2026-27 storm has been named.

Risks: Google News RSS is not a contracted API and its terms for automated use are a gray area at this low volume; weather.com's terms page (trust.weather.com) was not readable from this environment. GDELT was evaluated and rejected (shared cloud IPs hit its rate limit). Fallback: manual entry with audit trail.

## 5b. Early signals: NWS Hazardous Weather Outlooks

| | |
|---|---|
| Status | Implemented and **live-verified** (Dec 2, 2026); hourly |
| Endpoints | `/products/types/HWO` (list), `/products/{id}` (text) |
| Coverage | NWS currently lists **41 offices** publishing HWOs through the API, not all ~120. Offices without an HWO are not covered by this signal. |

Each outlook's "Days Two Through Seven" section often mentions a coming winter storm before any watch. We store only strong mentions (winter storm, heavy/significant snow, blizzard, significant ice, lake-effect snow), skip negated and light-snow sentences, keep the sentence as evidence, and map it using the outlook's own zone list. A newer outlook from the same office retires the older signals.

Next early-signal sources to add: NWS Area Forecast Discussions (every office, noisier), WPC Days 4-7 winter outlooks, NDFD gridpoint snowfall.

## 6. Observed snowfall (researched)

| Source | Notes |
|---|---|
| NWS Local Storm Reports (LSR) | Official spotter/observer reports with location, time and amount. Available as text products via `api.weather.gov/products/types/LSR`; parsing required. |
| NWS Public Information Statements (PNS) | Storm-total snowfall summaries; free text, harder to parse reliably |
| NOAA NOHRSC National Snowfall Analysis | Gridded observed snowfall (24/48/72h), GIS downloads. Best for post-storm area coverage. VERIFY formats. |
| ECCC observations (SWOB, climate daily) | Station data with snowfall/snow-on-ground where reported |

Post-storm opportunities use observed values only. A stale forecast is not evidence that snow fell (enforced in `score.ts`).

## 7. Geographic boundaries (researched)

| Dataset | Source | Licence |
|---|---|---|
| States, counties, CBSAs (metro areas), ZCTAs | US Census TIGER/Line or Cartographic Boundary Files | Public domain |
| NWS forecast/county/fire zones | weather.gov GIS | Public domain |
| Provinces, census divisions, CMAs, FSAs | Statistics Canada boundary files (2021 Census) | Statistics Canada Open Licence |

Limitations shown in exports and UI:

- ZCTAs approximate USPS ZIP delivery areas; they are not the same thing.
- Canadian FSAs are the first three characters of a postal code; targeting below FSA level is not supported.
- **Nielsen DMAs are proprietary.** If the DSP targets by DMA, we need a licensed DMA boundary file or the DSP's own mapping. Do not substitute CBSAs and call them DMAs.

## 8. Notification and support services (researched)

| Service | Cost model (VERIFY current pricing) | Notes |
|---|---|---|
| Pushover | One-time license per user per platform; app message allowance per month | Simple REST POST to `api.pushover.net/1/messages.json` with app token + user/group key |
| Resend | Free tier with daily/monthly caps; paid above | Domain verification (DNS) required for the sender |
| Twilio SMS | Per-message; US A2P 10DLC brand/campaign registration required | Existing registrations may not cover this use case |
| Basemap tiles | OpenFreeMap: free, no key, no SLA. Alternatives: MapTiler/Stadia (paid tiers), or self-hosted Protomaps PMTiles (one file on object storage) | See DECISIONS.md D-009 |
