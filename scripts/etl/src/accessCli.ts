/**
 * The access ETL's transform stage (A06d §2.1/§2.2) — glue, so it is excluded from coverage; every rule it
 * applies lives in `./accessTransform` and `@skating/core`.
 *
 *   pnpm --filter @skating/etl access-transform                       # all five states
 *   pnpm --filter @skating/etl access-transform VT                    # one
 *   pnpm --filter @skating/etl access-transform --refresh             # re-run osmium
 *   pnpm --filter @skating/etl access-transform --no-route            # skip ORS entirely
 *   pnpm --filter @skating/etl access-transform --no-trails           # skip the connectivity pass
 *   pnpm --filter @skating/etl access-transform --parking-radius=400  # eyeball a different radius
 *
 * Writes `.scratch/access/parking.ndjson` and `.scratch/access/put-ins.ndjson`, plus a
 * `summary.json` for the loader to fold into its `importRuns` row (A06c §6.2). **Two files rather than
 * one**, because a put-in references its lot by OSM id and the loader has to have inserted the lot
 * before it can resolve that — a mixed stream would work only until a pair straddled a batch
 * boundary, which is a bug that shows up once at scale and never in a fixture.
 *
 * ## The islands (D788)
 *
 * Before anything is paired, a launch on an island with no road, bridge or causeway to shore is
 * marked `refused`, and the loader takes it off. It reads the same archived extracts, and the states'
 * outlines from `merge`'s `boundaries.ndjson`; `./islandAccess` has the rule.
 *
 * ## The ORS stage, and why it is here rather than in the loader
 *
 * D87 routes the approach with `foot-hiking` on Phase 04's existing key. The quota is a non-issue
 * **because of when we call it**: once per paired put-in, at ETL time, cached on disk and then on the
 * row. Never from a request path — that is the one rule worth writing at the call site, and it is
 * written at this one.
 *
 * The routing runs *here* because the pairs exist here: parking-to-put-in is an OSM-to-OSM question
 * that needs no corpus (kickoff correction 3). Doing it after the load would mean querying the pairs
 * back out of Convex to route them and patching the rows afterwards — three round trips for a number
 * we already had everything to compute.
 *
 * **The response cache is the resumability story.** A full pass is thousands of serialized requests
 * against a free tier; a crash at request 3,000 must not re-spend the first 2,999. Keyed on the
 * coordinate pair, so it survives a re-run at a different `--parking-radius` for every pair the change
 * did not affect.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import {
  type ApproachLeg,
  approachPathWanted,
  type LatLng,
  PARKING_INFER_RADIUS_M,
  plausibleApproach,
  pointInPolygon,
} from '@skating/core';
import { Effect } from 'effect';
import type { Feature, Geometry, MultiPolygon, Polygon } from 'geojson';
import {
  type AccessFeature,
  applyTrailPairings,
  type OsmAccessFeature,
  pairAccessFeatures,
  parseAccessFeature,
} from './accessTransform';
import { readBoundaries } from './boundariesFile';
import {
  osmAccessExportArgs,
  osmAccessFilterArgs,
  osmExportArgs,
  osmIslandWaterFilterArgs,
  osmLinkFilterArgs,
  osmLinksInLakesArgs,
  osmTrailExportArgs,
  osmTrailFilterArgs,
} from './extract';
import { readGeoJsonSequence } from './geojsonSequence';
import {
  type IslandLake,
  islandLakesOf,
  judgeIslandLaunches,
  type LinkWay,
  lakesToRead,
  landingsOnIslands,
  linkWayOf,
  refuseCutOff,
} from './islandAccess';
import { createApproachRouter } from './orsApproach';
import { createTrailGraphBuilder, pairByTrailConnectivity } from './trailGraph';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OSM_DIR = join(ROOT, '.raw');
const SCRATCH = join(ROOT, '.scratch', 'access');
const ROUTE_CACHE = join(SCRATCH, 'ors-cache.json');

const ALL_STATES = ['vt', 'nh', 'me', 'ma', 'ny'] as const;

function log(message: string): void {
  process.stderr.write(`[access] ${message}\n`);
}

/**
 * ORS's free tier caps **directions at 40 requests per minute**, and the first real run found that
 * out the hard way: at a 700 ms gap (~85/min) exactly 40 legs succeeded and the next 1,963 came back
 * `429`. 1,600 ms sits just under the ceiling.
 *
 * Serialized with a gap rather than parallelized with a retry: this pass has no deadline, and the
 * failure mode of hammering a free endpoint is losing the key for everything else Phase 04 depends on.
 */
const ORS_GAP_MS = 1_600;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Read `.env.local` beside this package, the `wind-climate` pattern. Real env wins. */
function readEnvFile(url: URL): Record<string, string> {
  if (!existsSync(fileURLToPath(url))) return {};
  const out: Record<string, string> = {};
  for (const line of readFileSync(fileURLToPath(url), 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    out[trimmed.slice(0, eq).trim()] = trimmed
      .slice(eq + 1)
      .trim()
      .replace(/^["']|["']$/g, '');
  }
  return out;
}

/** Extract one state's access features, cached in `.scratch`. */
function accessFeatureFile(state: string, refresh: boolean): string {
  const out = join(SCRATCH, `osm-access-${state}.geojsonseq`);
  if (existsSync(out) && !refresh) return out;

  const filtered = join(SCRATCH, `osm-access-${state}.pbf`);
  log(`${state}: filtering access features…`);
  const step1 = spawnSync('osmium', osmAccessFilterArgs(archivedExtract(state), filtered), {
    encoding: 'utf8',
  });
  if (step1.status !== 0) throw new Error(`${state}: osmium tags-filter exited ${step1.status}`);

  const step2 = spawnSync('osmium', osmAccessExportArgs(filtered, out), { encoding: 'utf8' });
  if (step2.status !== 0) throw new Error(`${state}: osmium export exited ${step2.status}`);
  return out;
}

/** Extract one state's trail lines, cached in `.scratch` (A06e Workstream 0). */
function trailFile(state: string, refresh: boolean): string {
  const out = join(SCRATCH, `osm-trails-${state}.geojsonseq`);
  if (existsSync(out) && !refresh) return out;

  const filtered = join(SCRATCH, `osm-trails-${state}.pbf`);
  log(`${state}: filtering trails…`);
  const step1 = spawnSync('osmium', osmTrailFilterArgs(archivedExtract(state), filtered), {
    encoding: 'utf8',
  });
  if (step1.status !== 0) throw new Error(`${state}: osmium tags-filter exited ${step1.status}`);

  const step2 = spawnSync('osmium', osmTrailExportArgs(filtered, out), { encoding: 'utf8' });
  if (step2.status !== 0) throw new Error(`${state}: osmium export exited ${step2.status}`);
  return out;
}

interface OsmTrailFeature {
  // `osmium export -a type,id` writes these as `@type` and `@id`. Without the id, cross-border
  // deduplication would silently fold unrelated ways together.
  properties?: { '@type'?: string; '@id'?: string | number };
  geometry?: { type?: string; coordinates?: number[][] };
}

/**
 * Stream every state's trail lines into one graph.
 *
 * **Streamed, one way at a time, and this is not a style preference.** Vermont alone is 40,840 ways
 * and 642k vertices; five states is on the order of 600–900k ways. Parsing them into an array of
 * GeoJSON features before building the graph would materialise the loose representation the compact
 * one exists to avoid, and the builder's whole point is that a way's coordinates are copied into a
 * `Float64Array` and the parsed object is left for the collector immediately.
 */
async function buildTrails(states: readonly string[], refresh: boolean) {
  const builder = createTrailGraphBuilder();
  let refusedLines = 0;

  for (const state of states) {
    const file = trailFile(state, refresh);
    let kept = 0;
    for await (const record of readGeoJsonSequence<OsmTrailFeature>(file)) {
      if (!record.ok) {
        refusedLines++;
        continue;
      }
      const { feature } = record;
      const coordinates = feature.geometry?.coordinates;
      if (feature.geometry?.type !== 'LineString' || !coordinates) continue;
      const rawId = feature.properties?.['@id'];
      if (rawId === undefined) {
        refusedLines++;
        continue;
      }
      const id = `${feature.properties?.['@type'] ?? 'way'}/${rawId}`;
      builder.addWay({
        id,
        coords: coordinates.map(([lng, lat]) => ({ lat: lat as number, lng: lng as number })),
      });
      kept++;
    }
    log(`${state}: ${kept} trail ways`);
  }

  const graph = builder.build();
  log(
    `trail graph: ${graph.stats.ways} ways, ${graph.stats.nodes} nodes, ${graph.stats.duplicates} cross-border duplicates, ${graph.stats.degenerate} degenerate`,
  );
  return { graph, refusedLines };
}

async function readAccessFeatures(states: readonly string[], refresh: boolean) {
  // The five extracts overlap at every border, so the same OSM id appears in two files. Deduped on
  // the id rather than the coordinate: the two copies are the same feature and may carry different
  // tag completeness, and taking the first is as good as any rule so long as it is one rule.
  const seen = new Set<string>();
  const features: AccessFeature[] = [];
  let refusedLines = 0;

  for (const state of states) {
    const file = accessFeatureFile(state, refresh);
    let kept = 0;
    for await (const record of readGeoJsonSequence<OsmAccessFeature>(file)) {
      if (!record.ok) {
        refusedLines++;
        continue;
      }
      const parsed = parseAccessFeature(record.feature);
      if (!parsed || seen.has(parsed.externalId)) continue;
      seen.add(parsed.externalId);
      features.push(parsed);
      kept++;
    }
    log(`${state}: ${kept} access features`);
  }
  return { features, refusedLines };
}

/** A state's archived extract, as the water pass pinned it. */
function archivedExtract(state: string): string {
  const dir = join(OSM_DIR, state);
  const manifestPath = join(dir, 'manifest.json');
  if (!existsSync(manifestPath)) {
    throw new Error(
      `${state}: no archived extract at ${dir}. Run \`pnpm --filter @skating/etl archive ${state.toUpperCase()}\` first.`,
    );
  }
  const { filename } = JSON.parse(readFileSync(manifestPath, 'utf8')) as { filename: string };
  return join(dir, filename);
}

function osmium(state: string, args: string[]): void {
  const run = spawnSync('osmium', args, { encoding: 'utf8' });
  if (run.status !== 0) {
    throw new Error(`${state}: osmium ${args[0]} exited ${run.status}: ${run.stderr ?? run.error}`);
  }
}

/**
 * A cached osmium output. Written under a `.partial` name and renamed when it is whole: read short, a
 * file of ways would take every launch on Grand Isle off the map.
 */
function cached(name: string, refresh: boolean, make: (partial: string) => void): string {
  const out = join(SCRATCH, name);
  if (existsSync(out) && !refresh) return out;
  const partial = join(SCRATCH, `partial-${name}`);
  make(partial);
  renameSync(partial, out);
  return out;
}

const STATE_NAMES: Record<string, string> = {
  vt: 'Vermont',
  nh: 'New Hampshire',
  me: 'Maine',
  ma: 'Massachusetts',
  ny: 'New York',
};

/** Every feature of an export, and an error for a line that can't be read: see {@link cached}. */
async function readWhole(file: string, each: (feature: OsmAnyFeature) => void): Promise<void> {
  for await (const record of readGeoJsonSequence<OsmAnyFeature>(file)) {
    if (!record.ok) throw new Error(`${file} has a line that can't be read: run with --refresh`);
    each(record.feature);
  }
}
type OsmAnyFeature = Feature<Geometry, Record<string, unknown>>;

/** Refuse the launches on islands no road leads to (D788). Every rule is in `./islandAccess`. */
async function refuseOnIslands(
  features: readonly AccessFeature[],
  states: readonly string[],
  refresh: boolean,
) {
  // The outlines first: without them every island would read as somewhere we hold no roads.
  const outlines = readBoundaries<{
    name: string;
    level: string;
    polygon: Polygon | MultiPolygon;
  }>()
    .filter((b) => b.level === 'state' && states.some((s) => STATE_NAMES[s] === b.name))
    .map((b) => b.polygon);
  if (outlines.length !== states.length) {
    throw new Error(
      `the boundaries file has ${outlines.length} of ${states.length} states' outlines`,
    );
  }

  const lakes: IslandLake[] = [];
  const seen = new Set<unknown>();
  for (const state of states) {
    const water = cached(`osm-island-water-${state}.pbf`, refresh, (partial) =>
      osmium(state, osmIslandWaterFilterArgs(archivedExtract(state), partial)),
    );
    const shapes = cached(`osm-island-water-${state}.geojsonseq`, refresh, (partial) =>
      osmium(state, osmExportArgs(water, partial)),
    );
    await readWhole(shapes, (feature) => {
      // A border lake is in two extracts.
      const id = feature.properties['@id'];
      if (seen.has(id)) return;
      seen.add(id);
      lakes.push(...islandLakesOf(feature));
    });
  }

  const landings = landingsOnIslands(features, lakes);
  const area = lakesToRead(landings);
  const ways: LinkWay[] = [];
  if (area !== null) {
    const areaFile = join(SCRATCH, 'island-lakes.geojson');
    writeFileSync(areaFile, JSON.stringify({ type: 'Feature', properties: {}, geometry: area }));
    for (const state of states) {
      const links = cached(`osm-links-${state}.pbf`, refresh, (partial) =>
        osmium(state, osmLinkFilterArgs(archivedExtract(state), partial)),
      );
      // Cut afresh every run: which lakes it covers comes from the launches.
      const inLakes = join(SCRATCH, `osm-island-links-${state}.pbf`);
      const lines = join(SCRATCH, `osm-island-links-${state}.geojsonseq`);
      osmium(state, osmLinksInLakesArgs(links, areaFile, inLakes));
      osmium(state, osmTrailExportArgs(inLakes, lines));
      await readWhole(lines, (feature) => {
        const way = linkWayOf(feature);
        if (way !== null) ways.push(way);
      });
    }
  }
  // No road at all in lakes this size is a broken read, and would take every island's launches off.
  if (landings.length > 0 && ways.length === 0) {
    throw new Error('no roads were read around the islands; run again with --refresh');
  }
  const verdict = judgeIslandLaunches(features, landings, ways, (point) =>
    outlines.some((outline) => pointInPolygon(point, outline)),
  );
  log(
    `islands: ${landings.length} launches on ${new Set(landings.map((l) => l.lake)).size} lakes' islands, ${ways.length} ways read, ${verdict.cutOff.size} cut off, ${verdict.unsure.length} left alone as unsure`,
  );
  for (const { externalId, why } of verdict.unsure) log(`  unsure ${externalId}: ${why}`);
  return { features: refuseCutOff(features, verdict.cutOff), verdict };
}

/**
 * A cached leg, plus **whether we have already asked for its line** (A06e Workstream 0).
 *
 * The flag exists because the geometry backfill has to be able to finish. A06d's parser read distance
 * and ascent off the ORS response and dropped `features[0].geometry`, so 4,945 legs were archived
 * without a line and the zero-cost window closed with the routing pass on 2026-08-13 — recovering
 * them means re-spending the quota, once, and never again.
 *
 * `pathAsked` is what makes "never again" true. A routed leg whose line came back unusable — over
 * `APPROACH_PATH_MAX_VERTICES` after simplification, or a response with no geometry at all — is a
 * **real answer**, so it is remembered, exactly like the 404 that says there is no path between two
 * points. Without the flag those legs would be re-requested on every run for ever, which is the
 * mirror image of the 429-cached-as-an-answer bug the first run found: that one cached a failure as
 * an answer, this one would refuse to cache an answer at all.
 */
type CachedLeg = ApproachLeg & { pathAsked?: boolean };

/**
 * Is this leg still owed a line? Said once, because the backfill and the operator's "run it again"
 * counter are the same question asked before and after the request, and two copies of a four-term
 * predicate is how they drift.
 */
const owesPath = (leg: CachedLeg): boolean =>
  Boolean(leg.routed) && approachPathWanted(leg.meters) && !leg.path && !leg.pathAsked;

type RouteCache = Record<string, CachedLeg>;

function cacheKey(from: LatLng, to: LatLng): string {
  const r = (n: number) => n.toFixed(5);
  return `${r(from.lat)},${r(from.lng)}|${r(to.lat)},${r(to.lng)}`;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const refresh = args.includes('--refresh');
  const noRoute = args.includes('--no-route');
  const noTrails = args.includes('--no-trails');
  const radiusArg = args.find((a) => a.startsWith('--parking-radius='));
  const parkingRadius = radiusArg
    ? Number.parseFloat(radiusArg.slice('--parking-radius='.length))
    : PARKING_INFER_RADIUS_M;
  const states = args.filter((a) => !a.startsWith('--')).map((s) => s.toLowerCase());
  const selected = states.length > 0 ? states : [...ALL_STATES];

  mkdirSync(SCRATCH, { recursive: true });

  const { features: parsed, refusedLines } = await readAccessFeatures(selected, refresh);
  const { features, verdict } = await refuseOnIslands(parsed, selected, refresh);
  let pairing = pairAccessFeatures(features, parkingRadius);
  log(
    `paired at ${parkingRadius} m: ${pairing.putIns.length} put-ins (${pairing.stats.putInsWithParking} with parking), ${pairing.parking.length} lots (${pairing.stats.parkingWithoutPutIn} unpaired)`,
  );

  /**
   * The trail pass (A06e Workstream 0) — connectivity where proximity has already given up.
   *
   * Run **before** routing, deliberately: a pairing found here is indistinguishable downstream from
   * one found by proximity, so it goes through the same ORS leg and comes back with the same
   * distance, ascent and line. Running it after would leave exactly the longest approaches in the
   * corpus — the ones this pass exists to find — as the only unrouted ones.
   */
  let trailStats: Record<string, number> | undefined;
  if (!noTrails) {
    const { graph, refusedLines: refusedTrailLines } = await buildTrails(selected, refresh);
    const unpairedPutIns = pairing.putIns
      .filter((p) => !p.parkingExternalId && !p.refused)
      .map((p) => ({ externalId: p.externalId, point: p.point }));
    const unpairedLots = pairing.parking
      .filter((p) => !p.paired)
      .map((p) => ({ externalId: p.externalId, point: p.point }));

    const trails = pairByTrailConnectivity(graph, unpairedPutIns, unpairedLots);
    pairing = applyTrailPairings(pairing, trails.pairings);
    trailStats = {
      ...graph.stats,
      ...trails.stats,
      refusedTrailLines,
      trailPairings: trails.pairings.length,
    };
    log(
      `trails: ${trails.pairings.length} new pairings from ${trails.stats.putInsOnTrail}/${unpairedPutIns.length} unpaired launches on a trail and ${trails.stats.lotsOnTrail}/${unpairedLots.length} unpaired lots`,
    );
  }

  const env = { ...readEnvFile(new URL('../.env.local', import.meta.url)), ...process.env };
  const apiKey = noRoute ? undefined : env.ORS_API_KEY;
  const { route: routeApproach, quotaExhausted } = createApproachRouter(apiKey, log);
  if (!noRoute && !apiKey) {
    log('ORS_API_KEY not set — every approach falls back to straight-line, flagged as such (D87)');
  }

  const cache: RouteCache = existsSync(ROUTE_CACHE)
    ? (JSON.parse(readFileSync(ROUTE_CACHE, 'utf8')) as RouteCache)
    : {};
  const parkingById = new Map(pairing.parking.map((p) => [p.externalId, p]));
  const trailAt = new Set<string>();
  let routed = 0;
  let fellBack = 0;
  let cacheHits = 0;
  /** Legs that flew straight for a *transient* reason — the number a re-run will retry. */
  let uncached = 0;
  /** Hike-in legs re-requested purely to recover the line A06d's parser discarded. */
  let pathBackfills = 0;
  /** …of which came back with a usable line. */
  let pathsRecovered = 0;
  /** Hike-in legs still owed a line when this run ended — the operator's "run it again" number. */
  let awaitingPath = 0;
  /** Legs ORS routed the long way round the water, demoted to straight-line (D87 rung 2). */
  let implausible = 0;

  for (const putIn of pairing.putIns) {
    if (!putIn.parkingExternalId) continue;
    const lot = parkingById.get(putIn.parkingExternalId);
    if (!lot) continue;

    const key = cacheKey(lot.point, putIn.point);
    let leg = cache[key];
    if (leg) {
      cacheHits++;
      // The geometry backfill (A06e Workstream 0). Only hike-in legs, because only they will be drawn
      // or buffered — `approachPathWanted` is the *same* predicate the parser keeps a line by, so a
      // leg can never be re-routed against the quota and then have its geometry thrown away.
      if (owesPath(leg)) {
        pathBackfills++;
        const refreshed = await Effect.runPromise(routeApproach(lot.point, putIn.point, key));
        if (refreshed.leg.routed) {
          // Replaced only on a routed answer. A transient straight-line fallback must never
          // overwrite a distance we already paid for — that would spend the quota to make the row
          // worse, and `approachRouted: false` would then render "at least" on a leg ORS had walked.
          leg = { ...refreshed.leg, pathAsked: true };
          cache[key] = leg;
          writeFileSync(ROUTE_CACHE, `${JSON.stringify(cache)}\n`);
          if (leg.path) pathsRecovered++;
        }
        if (apiKey) await sleep(ORS_GAP_MS);
      }
      // Retryable only. A leg already asked will never gain a line however many times we run, so
      // counting it here would leave the operator waiting on a number that cannot reach zero.
      if (owesPath(leg)) awaitingPath++;
    } else {
      const routedLeg = await Effect.runPromise(routeApproach(lot.point, putIn.point, key));
      // A leg routed *now* has been asked about its line by construction — the parser kept whatever
      // came back. Marking it here is what stops a fresh hike-in leg with an unusable line from
      // joining the backfill queue on the very next run.
      leg = routedLeg.leg.routed ? { ...routedLeg.leg, pathAsked: true } : routedLeg.leg;
      // **Only real answers are archived.** A rate-limited fallback is a fact about our request rate,
      // not about this lake, and storing it would make the next run skip the leg for ever.
      if (routedLeg.cacheable) {
        cache[key] = leg;
        // Written every time rather than at the end: the whole value of the cache is surviving a
        // crash partway through a pass that costs thousands of requests.
        writeFileSync(ROUTE_CACHE, `${JSON.stringify(cache)}\n`);
      } else {
        uncached++;
      }
      if (apiKey) await sleep(ORS_GAP_MS);
    }

    // A leg ORS routed the long way round the water is not an approach (A06e Workstream 0). Applied
    // here rather than at the request, so the 30 already sitting in the cache from A06d's pass are
    // demoted too — the cache keeps ORS's true answer and the row gets the usable one.
    const applied = plausibleApproach(leg, lot.point, putIn.point);
    if (applied !== leg) implausible++;
    leg = applied;

    putIn.approachMeters = Math.round(leg.meters);
    putIn.approachAscentM = leg.ascentM === undefined ? undefined : Math.round(leg.ascentM);
    putIn.approachRouted = leg.routed;
    putIn.approachPath = leg.path;
    if (leg.routed) {
      routed++;
      // The trail amenity, derived rather than extracted (correction 9): ORS routes over the same
      // `highway=path` / `route=hiking` ways a second extract would have pulled, so a successful
      // foot-hiking leg IS the evidence a trail exists. A drive-up ramp routes over the car park's
      // own service road, so only a walk worth the name counts.
      if (leg.meters > 150) trailAt.add(lot.externalId);
    } else {
      fellBack++;
    }
  }

  for (const lot of pairing.parking) {
    if (trailAt.has(lot.externalId) && !lot.amenities.includes('trail')) {
      lot.amenities = [...lot.amenities, 'trail' as const].sort();
    }
  }

  const write = (name: string, rows: unknown[]) => {
    const path = join(SCRATCH, name);
    writeFileSync(path, rows.length ? `${rows.map((r) => JSON.stringify(r)).join('\n')}\n` : '');
    log(`wrote ${rows.length} → ${path}`);
  };
  write('parking.ndjson', pairing.parking);
  write('put-ins.ndjson', pairing.putIns);

  const summary = {
    states: selected,
    parkingRadiusM: parkingRadius,
    features: features.length,
    refusedLines,
    ...pairing.stats,
    islandLaunchesUnsure: verdict.unsure.length,
    routed,
    fellBackToStraightLine: fellBack,
    // Named apart from `fellBackToStraightLine`: this is the retryable half, and it is the number
    // that says whether re-running tomorrow is worth anything.
    retryableFallbacks: uncached,
    cacheHits,
    // The A06e Workstream 0 lane, reported apart from the routing counters because it is a different
    // question: routing asks "how far is the walk", this asks "do we have the line to draw it".
    pathBackfills,
    pathsRecovered,
    // Named rather than folded into `fellBackToStraightLine`: these are legs ORS *did* route, and
    // the number says how often a lot and its launch are on opposite sides of the water.
    implausibleRoutes: implausible,
    ...(trailStats ? { trails: trailStats } : {}),
    // Not a ratio (D137): the legs a re-run tomorrow would still pick up, named.
    legsAwaitingPath: awaitingPath,
    routingEnabled: Boolean(apiKey),
    // The operator's "come back tomorrow" signal, stated rather than inferred from a ratio.
    quotaExhausted: quotaExhausted(),
  };
  writeFileSync(join(SCRATCH, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
  log(JSON.stringify(summary));
}

main().catch((err) => {
  process.stderr.write(`[access] ${String(err)}\n`);
  process.exit(1);
});
