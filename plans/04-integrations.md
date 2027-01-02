# Data sources & integrations

What the app **reads from and writes to**: every third-party dataset and API, grouped by what it
feeds, with the license, the quota, where the raw copy is archived, and the alternatives that were
considered beside it. The stack itself (frameworks, vendors we run on) is
[`03-tech-stack-options.md`](./03-tech-stack-options.md); account setup and keys are
[`05-accounts-and-credentials.md`](./05-accounts-and-credentials.md); the story of how the sources
become one record per water body is [`docs/water-body-data.md`](../docs/water-body-data.md); the
runbooks are each `scripts/*/README.md`.

One idea governs the whole register: **a source makes a claim; the record is ours.** We mint the
identifier, every catalog attaches a claim to it, and every claim carries its provenance — which is
why the drawer can say "state survey" or "estimated" next to a number instead of just the number.

---

## Attribution register

Attribution is a build-time acceptance criterion, the same class of obligation as a test. Each row
is rendered where the data appears; the legal side is `08-legal-feasibility-checklist.md` (L7, L10,
L13, L21).

| Source | Obligation | Rendered |
| --- | --- | --- |
| OpenStreetMap (outlines, boundaries, access features, the basemap) | **ODbL** — "© OpenStreetMap contributors", linked; share-alike bites only if we *publish* the derived database (L10) | every map view, as plain text — the copyright link is owed (register: *Data credits the apps don't render*) |
| Open-Meteo | attribution; free tier is **non-commercial** (L13, D158) | every weather strip and panel |
| Copernicus Sentinel data | free, full and open **with attribution** ("Contains modified Copernicus Sentinel data") | the imagery reveal and scrubber |
| Each bathymetry agency | the credit line in its service descriptor (`copyrightText`), captured in the manifest and re-verified by `bathymetry verify`; VCGI's "Soundings digitised from NOAA nautical charts…" is an agreed wording | the contour layer's credit |
| ALSC, NYSDEC CSLAP | **no published terms** — credited, never assumed permissive (L16) | the depth line's source |
| Strava | brand guidelines wherever Strava is named: "Powered by Strava", the official "Connect with Strava" asset, approved marks (L7) | the connect / push surfaces |
| US federal (NHD, 3DHP, GNIS, 3DEP, NAIP, NWS, TIGER), Natural Earth, GLOBathy (CC0) | public domain — credit as courtesy | NAIP and NWS rendered; GLOBathy as the depth label; NHD / 3DHP / GNIS / TIGER / Natural Earth / 3DEP not yet (courtesy; register) |
| HydroLAKES, LAGOS-US | CC-BY 4.0 | the depth line names the dataset; the CC BY credit (`requiredDepthCredits`) is not rendered yet (register) |
| NREL WIND Toolkit | open data, API key; credit as courtesy | not yet — the wind rose names the grid cell, not NREL (register) |
| YouTube (lake cameras, Phase B10) | its own player, uncovered, with YouTube's marks as it draws them; the channel's name and a link; our terms and privacy notice name YouTube (L21) | not yet — building, B10: beside the player, never over it |
| New England road cameras (lake cameras, B10) | credit to the Maine, New Hampshire and Vermont transportation departments as the provider; none of their logos; revocable (L21) | not yet — building, B10: "Picture from the Vermont Agency of Transportation, through New England Compass" under the picture |
| USGS river and lake cameras (B10) | federal, published for public use — credit as courtesy | not yet — building, B10: "Picture from the U.S. Geological Survey" |
| Owners' own cameras (B10) | no license: shown until the owner says no (D731, L21) | not yet — building, B10: "Picture from <owner>", linked to their site |

---

## What feeds what

### Water body outlines, names, classification

| Source | Role | Refresh | Archive |
| --- | --- | --- | --- |
| **OpenStreetMap** via per-state [Geofabrik](https://download.geofabrik.de/) extracts | outlines (draws the body by default), local names, tags → our `type` | any time; `osmium` + GDAL, `scripts/etl` | `.scratch/` + R2 mirror |
| **USGS NHD** (National Hydrography Dataset) | authoritative classification, federal IDs, completeness | **frozen since 2023** — never refreshed | `prd-tnm.s3.amazonaws.com` snapshots, mirrored |
| **USGS 3DHP** | NHD's successor; measured as *the same data* (7,878 lakes, zero disagreements) so it gets one vote, not two | annual | as NHD; also queried **live** (`hydro.nationalmap.gov`) to resolve an A07b *admit* request against the catalog |
| **USGS GNIS** | the official name and the ID that ties spellings together; points, not shapes | annual | as NHD |

Merged by `scripts/etl` into one record per body with our own key (D93), best-of-both per field (D94),
one admission floor applied once (D109/D110); every loader replays the merge's path from
`merge-manifest.json` (provenance is the default). Refused bodies are logged, never silently dropped.

The same two archives name the **landmarks** a body is steered by (D202): OSM's islands, capes,
beaches, bay nodes, straits, waterways, bridges, marinas, lighthouses, dams, villages and shore
businesses, and GNIS's Island, Cape, Beach, Bay, Harbor, Gut, Channel, Bar, Pillar and Populated
Place rows — matched to bodies offline, no new source and no new archive
([`scripts/etl` § The landmark pass](../scripts/etl/README.md)).

*Considered:* **Overpass API** for OSM — rejected for extracts, which are reproducible, archivable
and don't rate-limit a five-state pull. **NHD as the outline** — the D92 bake-off against OSM over
2,359 lakes with real depth soundings was a dead heat (63% ties); OSM stays by the cheaper-pipeline
tie-break, chosen *per lake* where one catalog contains a named bay the other excludes.

### Boundaries, the region, and the basemap

| Source | Role |
| --- | --- |
| **OpenStreetMap** `boundary=administrative` relations (same Geofabrik extracts) | `adminAreas` — the town / county / state a report's point resolves to (`scripts/admin-areas`) |
| **US Census TIGER** state polygons (`www2.census.gov`) | the five-state region polygon the basemap is clipped to, and the out-of-region mask |
| **Natural Earth** 10 m countries + lakes (`naciscdn.org`) | the sea / land / big-lake layers of the mask, so the map has an ocean beyond the region |
| **Protomaps** whole-planet builds (`build.protomaps.com`, dated) | the two self-extracted `.pmtiles` archives — world z0–6 and the region at full detail (`scripts/basemap`) |

*Considered:* the Protomaps hosted demo bucket — dev-only, rotates and 404s; never in production.

### Elevation

| Source | Role | Coverage |
| --- | --- | --- |
| **USGS 3DEP** via the Elevation Point Query Service (`epqs.nationalmap.gov`) | one reading per body at its interior point; keyed on the rounded coordinate so it survives a corpus rebuild | 99.5% of the corpus, **98.2% at 1 m LiDAR**; no key, no documented cap, ~1.5 h for the corpus |

*Replaced (D127):* **Open-Meteo's elevation endpoint** (Copernicus GLO-90, 90 m) — it shared a
quota with the app's own weather calls, and it was 90× coarser. The archive on R2 means re-deriving
anything from it costs minutes and zero requests.

### Depth — a ranked ladder (D68)

Every depth carries its source, and the drawer says *measured* or *estimated* accordingly.
`scripts/lake-depth` is the runbook; 81% of the depths shown are measured.

| Rung | Source | Basis | Gives | License |
| --- | --- | --- | --- | --- |
| 1 | operator entry (`/admin/water/:id`) | a published chart or local knowledge | mean + max | — |
| 2 | **state agency surveys** (the bathymetry sources below, read as soundings) | a boat and a depth sounder — 3,033 measurements | max (+ mean where surveyed) | per agency |
| 3 | **NYSDEC CSLAP** (Citizens Statewide Lake Assessment Program) | volunteer sampling through 2024; 278 lakes | mean only | no published terms |
| 4 | **LAGOS-US DEPTH v1.0** (EDI) | ~65 compiled monitoring programs; > 1 ha | 17,675 max · 6,137 mean | CC BY 4.0 — the fetcher refuses to run if the served rights statement differs (L16) |
| 5 | **Adirondack Lakes Survey** 1984–87 | one survey, 1,345 ponds, pre-GPS coordinates (depth only — the coordinates are ±340 m) | max + mean | no published terms; scraped once, serially, archived |
| 6 | **HydroLAKES v1.0** `Depth_avg` | volume / area; ≥ 10 ha | mean | CC-BY 4.0 |
| 7 | **GLOBathy** `Dmax` | a random forest over shoreline / area / elevation; validated on 1,503 lakes globally | max | CC0 |

**The floor is the sources', not ours.** Every global dataset stops near 25 acres; below that nobody
surveyed the pond, and our stored coverage tracks the sources to within 1–2 points per size band.

### Bathymetry contours (A06b)

Five agency sources across four states, archived byte-for-byte with a manifest each
(`scripts/bathymetry`, [`PROVENANCE.md`](../scripts/bathymetry/PROVENANCE.md) is the committed
record). Published isobaths are drawn as the agency's; where only soundings exist we interpolate,
and those render and are labeled as ours.

| State | Source | Lane |
| --- | --- | --- |
| MA | MassGIS / MassWildlife inland bathymetry (FeatureServer) | contours |
| ME | Maine DEP / IF&W lake soundings (MapServer) — two datasets in one schema, and a 3.3 ft/m unit trap | soundings |
| NH | NH GRANIT | contours |
| VT | VCGI / NOAA Lake Champlain soundings (covers the whole lake, New York shore included) | soundings |
| VT | VT ANR BioBase soundings | soundings |
| NY | **no statewide source exists** — a checked finding, not a gap to close by working harder | — |

*Considered:* contours from **GLOBathy rasters** — ruled out; the modeled surface has no bottom
detail to contour. Massachusetts' archive turned out to hold 265 lakes, all already used.

### Wind (A06c)

| Source | Role |
| --- | --- |
| **NREL WIND Toolkit** (2 km WRF, hourly, 10 m) — Dec–Mar of 2010–2014, five winters, `developer.nlr.gov` API key | a 16-sector winter rose per body plus strong-wind hours per sector; 47,765 cell-years archived on R2, 11,114 roses |

*Considered:* the **Global Wind Atlas** — 250 m and sees more terrain, but its public API paths
return the site's HTML shell, its climatology is annual (December wind is not July wind), and its
downloadable layers are combined *across* sectors — there is no directional layer to build a rose
from.

### Access — put-ins, parking, the walk in (A06d)

| Source | Role |
| --- | --- |
| **OpenStreetMap** `leisure=slipway` / `waterway=slipway`, `amenity=parking` (+ `parking=*`, `access=*`, `fee=*`, `capacity=*`), `highway=path` / `route=hiking` — a second `osmium` pass over the same extracts | put-in candidates, parking areas, trails; 3,588 put-ins, 11,375 lots |
| **OpenRouteService** `foot-hiking` (the Phase 04 account; ETL-time, once per put-in, cached on the row with geometry since A06e §0) | routed distance and ascent from the lot to the water; straight-line is the flagged fallback |
| **Operator-drawn approaches** | where routing can't reach |

*Considered:* **GraphHopper** (a second vendor and key for nothing ORS lacks), **Valhalla**
self-hosted (a server), **Mapbox Directions** (`walking` only, tuned for sidewalks), **AllTrails /
Gaia** (licensed trail content, no point-to-point API). A **NYSDEC** scrape of posted rules was sized
and not built (A06e).

### Weather

| Source | Role | Boundary |
| --- | --- | --- |
| **Open-Meteo** forecast API with `past_days` (up to 92 back), hourly; two-tier grid cache key (D152), durable past-weather archive (D153); a corpus-wide daily cron on 3,043 cells | the weather-since strip, the D56 decay multiplier, the bounty gate, the past panel, the hourly timeline, the seven-day planner, weather-first discovery (D159); the short forward forecast rides the same call (D140) | **the single source for anything that feeds a calculation** — one deterministic, re-fetchable input |
| **NWS** `api.weather.gov` active alerts, polled per state every 15 min | the advisory strip — winter-storm, ice-storm, wind-chill warnings | **informs, never computes** (D74); never blended with Open-Meteo. US-only |

The *past_days* endpoint, not the historical archive: the archive is ERA5-backed with a ~5-day lag,
and every window we need is recent. The hourly variable set and the reducer that both consumers read
are in [`phases/10-weather.md`](./phases/10-weather.md) § 2 and
[`docs/weather-since.md`](../docs/weather-since.md).

*Considered:* **OpenWeatherMap**, **Tomorrow.io** — keyed and paid-leaning for data Open-Meteo gives
away. **MerrySky** — a frontend over Pirate Weather and Open-Meteo; the same data with no API to buy.
**Windy** — its Map Forecast API is Leaflet-only and can't overlay MapLibre, so we open
`windy.com/?lat,lng,zoom` in the in-app browser (D75/D76) for €0. **Radar** — MRMS with its Radar
Quality Index, cut on the Fly→R2 pattern (D157), is A06h's deferred Workstream 6; RainViewer and the
Iowa Environmental Mesonet were evaluated for it (their terms are in L13). **Paying Open-Meteo** is a
season-two decision with a written trigger (D158).

### Imagery (A06e)

| Source | Role | Terms |
| --- | --- | --- |
| **Sentinel-2 L2A** and **Sentinel-1 GRD** via **AWS Earth Search** (`earth-search.aws.element84.com`, anonymous STAC; S1 from the AWS open-data bucket) | a season of passes per body, cut to its outline on Fly, published as masked raster PMTiles on R2; the freeze-up scrubber. Each optical pass is published as true color, false color and shortwave infrared (D750) | Copernicus: free, full, open, with attribution; AWS open data: no account |
| **USGS / The National Map — NAIP** (`imagery.nationalmap.gov`, `USGSNAIPPlus` `exportImage`, behind CloudFront) — *retired, B05-2* | was 0.3 m summer orthoimagery (D147), for reading *access*, never ice: the admin console drew it unmasked for staff, dated by the service's identify call (D312), and so did the old lake editor; the skater web's per-lake reveal went with the old map in B03-4, and mobile never had an aerial tier. **Retired by Phase B05** (D314): B05-2 moved the console to our own archive below and deleted this path's code (the live fetch, its grid, cache, canvas and identify call); the old lake editor lost its aerial (B05 §10.10, G-25) and a guard (`packages/guards`' `summerAerialSurfaces.test.ts`) keeps the host out of `apps/` and `packages/` | public domain, no key, no quota |
| **Microsoft Planetary Computer — NAIP** (`planetarycomputer.microsoft.com/api/stac/v1`, collection `naip`; lossless 4-band COGs in Azure West Europe, read with a short-lived SAS token from the anonymous token endpoint) — *building, Phase B05* | the source of **our own region-wide summer aerial** (D314), console staff only (D316): every quarter-quad of NY, VT, NH, ME, MA, CT and RI, the frame picked by D315, cut on Fly (`ams`/`fra`, beside the blobs) into one raster PMTiles on R2 at a dated immutable key (`dev/naip/naip-summer-<YYYYMMDD>.pmtiles`, z18, D317), with a manifest and a per-cell date index (D318); a July Convex check re-reads the catalog and stores any rebuild it would offer | NAIP is public domain; Planetary Computer needs no account. The catalog has **no cloud property** (NAIP's ≤10% is an acceptance allowance), so clouds are struck by a reviewed list (D315), and so are September frames already in autumn color, scored from the catalog's thumbnails and confirmed by flight day (D319); its "Maine 2025" items are mislabeled Massachusetts quarter-quads, dropped by geometry |

*Considered:* **Copernicus Data Space (CDSE)** — serves both missions from one place, but needs an
account, sits in Europe, and Earth Search needed neither; the Sentinel Hub–compatible API's 10k
requests/month only works with server-side caching, which is what R2 is. **Planet** — same free
catalog; only PlanetScope (~3 m, near-daily) is new. **Its price is not public** — quote-based via
sales, scoped per area of interest as an annual subscription, not per capture; the smallest
commercial tiers are understood to start in the low thousands of dollars a year (⚠ unverified —
get the quote before treating that as a number). The case for it is real (a body can go from open
water to skateable in 48 h, and a 5-day revisit can miss the whole onset), so it's *deferred*, not
rejected: the trigger is the free imagery seeing real use **and** a freeze event the revisit
demonstrably missed. Full entry: [`research/imagery-and-weather-vendors.md`](./research/imagery-and-weather-vendors.md)
§ 16. **Esri World Imagery**
(off-platform use restricted), **Mapbox / Maxar** (metered per tile), **state orthoimagery** (five
integrations for a marginal gain over 0.3 m), **tasked commercial imagery** (~$200–400 per body per
capture). Looked at 2027-01-01 (full entries: the same research doc, § 17): **NISAR** (NASA/ISRO radar, free,
10 or 20 m) — *the one to watch*, a longer wavelength than Sentinel-1's and untried on lake ice; **NASA's HLS**
(Landsat and Sentinel-2 blended) — 30 m against our 10 m, skipped; **NASA's commercial data program** (Planet,
Vantor) — government-funded users only, no revenue use; **Vantor** — Maxar's new name; **TerraColor** — a
2014–2020 mosaic. The physics is the real limit (D147): NAIP is never evidence about ice, and 10 m Sentinel can't show
a 1–3 m ridge.

### Lake cameras (Phase B10, building)

Public cameras that look at a lake. Staff add each one by hand (D741); no source is imported. The plan and the
launch list are [`phases/B10-lake-cams.md`](./phases/B10-lake-cams.md).

| Source | Role | Terms and limits |
| --- | --- | --- |
| **YouTube** — the embedded player, and the Data API v3 (`YOUTUBE_API_KEY`). Never a channel's public feed, which YouTube's `robots.txt` disallows | live video, and whether a stream is live and may be embedded. We keep the channel, since a stream's address changes when it restarts: a stream we hold is asked about by its id, and a channel with one missing is searched, within a daily budget | free: 10,000 units a day, one unit for 50 streams; search apart, 100 calls a day. The player and data rules are in L21 |
| **New England Compass** road cameras ([portal](http://nec-por.ne-compass.com/DeveloperPortal)) | still pictures, a hand-picked few in Vermont | no key; use and redistribution allowed with credit, revocable (L21). A whole state comes at once, 15.6 MB for Vermont |
| **USGS** river and lake cameras ([NIMS API](https://api.waterdata.usgs.gov/docs/nims)) | still pictures, every 15 minutes to an hour: Lake Champlain at Port Henry and Rouses Point | federal, public. A free api.data.gov key raises the hourly limit; we don't plan on one |
| **Owners' own sites** — marinas, a resort, community webcam pages | still pictures | no terms found either way; shown until the owner says no (D731) |

Still pictures are fetched and cleaned by a Convex action, and the newest is kept with the 24 hours before it (D738, D754).

*Considered:* **Windy webcams** — the largest catalog, but free pictures are small and may carry its ads;
useful for finding cameras, and waits on a key. **New York and Massachusetts road cameras** — not read yet.
**Skyline, EarthCam, maine-webcams.com** — directories of other people's cameras; used to find the owner.
**Lists of unsecured cameras** — never: being listed isn't permission.

### Drive time (Phase 04)

**OpenRouteService** isochrones, hosted, cached per user (D18) — three bands, with 60 → 90 min as a
radius because hosted ORS caps the isochrone. Quotas are per endpoint (~2,000 directions/day, 40/min;
isochrones published as 500/day, 20/min; out-of-quota is a 403), so an ETL can't starve the app. A failed
one keeps what was drawn from the same place, is recorded and tried again (D514). Self-hosting is a backlog item
(`backlog/self-hosted-ors.md`).

### Geocoding — Geoapify, for the typed home address

One thing geocodes: a typed home address in Settings (B03 §11, board 7.18), through Geoapify; home
can still be set from device geolocation, and report location comes from the map or the GPS path. The **location anchor** ([`backlog/location-anchor.md`](./backlog/location-anchor.md),
Q17) — search from home, from an address you'll be at, or from here — is the first feature that
needs an address → coordinate step, and the volume is tiny: once per anchor a skater sets, never per
view.

| Option | Shape | Terms / notes |
| --- | --- | --- |
| **Photon** (komoot's public instance) | OSM-backed, typo-tolerant, no key | public instance asks for fair use, no hard published quota; self-hostable if it ever matters |
| **Nominatim** (OSM public) | OSM-backed, no key | usage policy: ≤ 1 req/s, identifying User-Agent, **no autocomplete** against the public instance — fine for "geocode this address once" |
| **MapTiler / Stadia** geocoding | hosted, keyed | a key in the client; the same vendors we declined for tiles |
| **Geoapify** autocomplete — **chosen** for the typed home address (founder, 2026-11-07) | hosted, keyed; **its own free account**, no card; `GEOAPIFY_API_KEY` on Convex, called only from the `geocode.suggest` action | **Free plan: 3,000 credits/day, 5 req/s, one credit per autocomplete request**; the limits are "soft" (no throttling promised either way; repeated overage may suspend the account or bill it). Commercial use, production included, allowed on the free plan. Attribution: OSM always, and "Powered by Geoapify" on the free plan — shown as "Powered by Geoapify \| © OpenStreetMap contributors" under the suggestions (its pricing page suggests a follow-link to geoapify.com; ours is text). Its terms (read 2026-11-07) forbid neither storing a result nor sending an address and say nothing explicit about either; splitting traffic across accounts to stay on a lower plan is prohibited. Feeds the Settings address field only: suggestions as the skater types (debounced, three characters or more, at most five, US only, no bias toward any place), the chosen coordinate saved through `profiles.setHome`, the text never stored or logged |
| **Mapbox / Google** | hosted, keyed | metered and proprietary; Google's terms also restrict displaying results on a non-Google map |
| **OpenRouteService** `/geocode/autocomplete` (Pelias) | the account we already have, no new credential | **100/min, 1,000/day** in its own pool (HeiGIT's plan policy, read 2026-11-07; live `x-ratelimit-limit: 100`), free for everyone; 403 when the day is out, 429 for the minute. Type-ahead is its purpose; no clause restricts storing a result. Sources: OSM (ODbL), OpenAddresses, GeoNames, Who's On First; "© openrouteservice by HeiGIT \| Data from OpenStreetMap" owed where results show. **Its terms prohibit "Transmit personal data (apart from the data required by the HeiGIT account management)"**, and repeat limit-breaking risks the account |

**For the anchor:** a Pelias/Photon-class OSM geocoder, keyed, called from a Convex action (never
the client), result cached on the anchor; the Geoapify account the home address uses is the obvious
start, its quota shared with the address field. Autocomplete-as-you-type is a different product (and a different quota) from
geocode-on-submit; the anchor needs the latter. *Considered and out:* Google Places (terms +
metering).

**The typed home address (B03 §11, board 7.18) — Geoapify (founder, 2026-11-07).** It needs
autocomplete and a stored coordinate, which rules out public Nominatim (no autocomplete) and Google
and Mapbox (permanent storage restricted). Photon has no quota or availability promise and no address
data beyond OSM's. That left ORS and Geoapify, and the choice turned on HeiGIT's personal-data clause:
a home address is personal data on its plain reading, even sent from our server with no name on it,
and the account at stake also feeds the drive-time bands. Geoapify is a new vendor, but its terms carry
no such clause and its account risks nothing else. `geocode.suggest` runs behind one adapter in
`lib/geocoder.ts`; with no `GEOAPIFY_API_KEY` on the deployment it answers `off` and the field offers
"Use my current location" instead. A 403 or 429 is `quota` (the client stops asking for the session),
anything else `error`. The server never logs the text and never answers from a cache. *Alternatives if
Geoapify's terms or quota stop fitting:* ORS (the clause above), or a self-hosted Photon/Pelias — no
third party at all, at the cost of running one.

### Community references (D70/D71)

Not data we ingest — links we generate at render time, so every body has them: the **Nordic Skater**
and **Lake Ice** sites, the **Catamount Hardware atlas**, and a pre-canned search into the regional
community's own archive for the body you're looking at. The skater lands on their site under their
terms; we store nothing.

---

## Outbound and user-facing integrations

### Strava — push only (`activity:write`), D24 as amended, L7

The Strava API Agreement was read on 2026-07-24 and settled the shape: **displaying one athlete's
data to any other user is forbidden, even public data, and AI/ML use is banned.** So Strava can never
feed the map. What it can do is receive: a skater records here (or imports a GPX), the track is ours
to draw and aggregate under our own privacy model (D58), and the app **pushes** it to the skater's own
Strava so recording here costs them nothing they already had. Built in Phase 08 — OAuth via
`convex/http.ts` and `oauthStates`, the upload action, a sandbox upload still owed.

**Brand checklist** (build-time acceptance criteria; re-verify against current guidelines before launch):
- [ ] "Connect with Strava" uses Strava's official button asset — never hand-rolled. *(Still a
      text button in brand orange; register: *Data credits the apps don't render*.)*
- [x] "Powered by Strava" wherever Strava is named as the destination (`StravaConnect.tsx`).
- [x] Marks in approved colors and clear space; no implied endorsement (`STRAVA_BRAND_COLOR`).
- [x] No competing segment / leaderboard features; respect storage and retention limits; delete on
      termination — N/A by construction (no Strava data is displayed); tokens are deleted on
      disconnect, though `/oauth/deauthorize` is not yet called (register).

**Cross-user display, the stance:** display comes from tracks *we own* — the native recorder, a GPX
the skater imported, or (later) a watch provider whose terms permit it — gated by D58
(publish-is-consent, minors out, put-in-gated endpoint clipping, opt-out; *not* k-anonymity, L14).
A native report never requires a path at all, so a missing one never stops anyone posting. Full
reasoning: [`research/native-track-capture-and-strava-push.md`](./research/native-track-capture-and-strava-push.md).

### GPX import

A skater who already records with a watch or another app picks the file and files the report from
it. Live since A10-7 (`TrackImport` on both surfaces, through `gpsActivities.ingestTrack`); stored as
`provider: 'native'` until B03 gave it its own `gpx` label (with a backfill for the old rows) and the
web sheet's GPX door. It ships **fully trusted** — a temporary D24 exception, to be reverted to
seed-and-author-only once Garmin or another native import path lands (D239). It's clean under L7
because the *file* is the skater's own export, not a platform's API.

### Watch and health-platform adapters — deferred behind partner applications

Garmin, COROS, Polar, Apple HealthKit, Google Health Connect: all v1-scoped in principle (D24),
each an input adapter into the same track store, each integrated individually once its approval
lands — HealthKit first, since it needs none. The applications haven't been confirmed submitted; the
reminder, the per-provider setup notes, and the activity-type mapping are in
[`backlog/partnerships.md`](./backlog/partnerships.md). Fitbit is not a provider (Health Connect
doesn't reliably expose its routes; many Fitbit users already sync to Strava).

*Amended 2026-12-20 (founder):* Fitbit and Pixel Watch are reopened through Health Connect on the
Android app only, and the ship order above is superseded by a build order that is still a proposal.
See [D24's amendment](./01-decisions.md#amendment-2026-12-20-founder--fitbit-reopened-through-health-connect-no-activity-type-filter-the-ship-order-superseded) and
[`backlog/partnerships.md`](./backlog/partnerships.md#founder-rulings-2026-12-20).

### Forum / Facebook bridging — Q8, L5

Turning the community's Google Group and Facebook posts into in-app reports is the most heavily
gated idea in the plan (no clean APIs, members-only groups, and a consent question before an access
one). The data model holds `imported` as a source; nothing is built. What *did* happen: a one-time
private corpus extraction as design input (L5a — vocabulary, the boost seed, the access and sub-area
signals), and the D71 search link above. Status and direction: [`02-open-questions.md`](./02-open-questions.md) § Q8.

**The bridge runs both ways.** The *outbound* half is Gli posting back to the email group(s) the
lake's region belongs to on behalf of the skater – so they keep contributing to the members of the
community who haven't switched, without writing it twice. It's a different legal shape: the skater's
own words, sent with their consent, under their name, to a list they're a member of. It's also the
network-effect lever: the most detailed, best-organized reports on the list arrive with *"posted from
Gli"* and a link to the water body, and people come to see where they came from. Unbuilt; belongs with
the inbound half in Q8 so the two are designed as one bridge. The mechanics are sketched in
[`backlog/email-group-bridge.md`](./backlog/email-group-bridge.md).

---

## Beyond the US

Almost every row above stops at the border: NHD, 3DHP, GNIS, 3DEP, NAIP, NWS and TIGER are US
federal. OSM, Open-Meteo, Sentinel and HydroLAKES are global. What a Québec expansion needs, and the
leaning, is [`02-open-questions.md`](./02-open-questions.md) § Q16.
