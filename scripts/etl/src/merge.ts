/**
 * **The master list** — three catalogs in, one record per lake out (A07a, D109/D110).
 *
 *   pnpm --filter @skating/etl merge            # read-only; writes .scratch/merge/
 *   pnpm --filter @skating/etl merge --refresh  # re-extract the sources first
 *
 * ## The ordering, and why it is the whole point
 *
 * The campaign as first built filtered each source *before* anything merged, and that is the defect
 * this file exists to remove: OSM tags a body `wetland=marsh`, the floor deletes it as an unnamed
 * wetland, and NHD — which calls the same polygon `LakePond` and gives it a name — never gets a say.
 * It cost **123 measured bodies**, 17 of them GNIS-named.
 *
 * So: **merge first, filter once.** The only rule applied before the merge is the one-acre hard floor
 * (D96 rule 1), because it is the only admission rule no other source can overturn — every other rule
 * reads `name` or `class`, and the merge is precisely the thing that changes those.
 *
 * ## Federal first, then OSM — and all three lanes count
 *
 * NHD and 3DHP are matched to each other before either meets OSM (founder call, 2026-08-04), because
 * it is both the easiest match in the project and the one that keeps the arithmetic honest: 3DHP
 * re-publishes NHD across the whole Northeast, 68% of the polygons byte-identical and the rest
 * differing only by float round-trip through the Albers reprojection. Two sources that are the same
 * data are not two opinions, and collapsing them first means `independentVoices` cannot be fooled.
 *
 * **But no lane is a discarded control.** All three sets of pairs feed the grouping. An earlier draft
 * ran OSM↔3DHP purely as a diagnostic and threw its matches away, which meant a 3DHP feature with no
 * NHD counterpart could never reach OSM at all — evidence paid for and binned. The false-negative
 * measurement needs no sacrificial lane; it is a set difference over what each lane matched.
 *
 * **NHD is nonetheless the identity spine, and the reason is not currency.** Currency points the
 * other way — NHD froze in 2023 and 3DHP improves every year — but 3DHP carries no
 * `Permanent_Identifier` (so it cannot hold the MIDAS bathymetry linkage or collapse the OSM
 * duplicate pairs) and publishes **no wetland class at all**, against NHD's 44,295 SwampMarsh
 * features above an acre. A 3DHP-primary merge would fail to match every wetland in the region.
 * Which catalog draws the better *outline* is a separate question, and `geometrySource` answers it
 * as a field.
 *
 * ## What it does not do
 *
 * Writes nothing to Convex. Chooses geometry by a **provisional** rule pending D92's bake-off — which
 * is safe precisely because `geometrySource` is a field, so changing it later is an update rather
 * than a migration.
 */

import { spawnSync } from 'node:child_process';
import {
  createReadStream,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { polygonBBox } from '@skating/core';
import {
  convexRun,
  DropLedger,
  expectAcceptance,
  formatLedger,
  openTarget,
  RunLogger,
  type RunStage,
} from '@skating/run-log';
import type { MultiPolygon, Polygon } from 'geojson';
import { nhdExtractArgs, osmExportArgs, osmFilterArgs, threeDhpExtractArgs } from './extract';
// **`./gnisSource`, never `./gnisArchive`.** That module runs its `main()` at import, so importing a
// constant from it re-ran the entire five-state GNIS download as a side effect of starting a merge —
// six curls and six unzips before a single lake was read. Same trap `admin-areas/tiger.ts` was split
// out to escape, one package over.
import {
  GNIS_STATE_CODES,
  GNIS_WATER_CLASSES,
  gnisColumnIndexes,
  gnisTextPath,
  isNullIsland,
} from './gnisSource';
import { buildMasterList, emitCanonicalBodies, type LaneStats } from './masterList';
import { buildSourceStages } from './mergeProvenance';
import {
  type Boundary,
  CELL_DEG,
  cellsFor,
  type Feature,
  type GnisPoint,
  LaneLedger,
  parseLine,
  parseNhdFeature,
  parseOsmFeature,
  parseThreeDhpFeature,
  type RawNhdFeature,
  type RawOsmFeature,
  type RawThreeDhpFeature,
  SQ_M_PER_ACRE,
  TIDAL_MAX_ELEVATION_M,
  type TownRow,
  townLayerOf,
} from './mergeRules';
import { NHD_ID_CENSUS, NHD_SOURCES, nhdArchiveKey, normalizeGnisId } from './nhdArchive';
import { mergeScope } from './runScopes';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRATCH = join(HERE, '..', '.scratch', 'merge');
const CLASSIFY_SCRATCH = join(HERE, '..', '.scratch', 'classify');
const OSM_DIR = join(HERE, '..', '.raw');
const NHD_DIR = join(HERE, '..', '.raw-nhd');
const THREE_DHP_DIR = join(HERE, '..', '.raw-3dhp', 'waterbody');

const OSM_STATES = ['me', 'nh', 'vt', 'ma', 'ny'] as const;
const RECORD_SEPARATOR = String.fromCharCode(0x1e);

/**
 * The downstate mask, produced by `@skating/admin-areas build-region` from the same TIGER counties
 * the basemap's mask is cut from — so the line on the map and the line in the corpus cannot drift.
 */
const DOWNSTATE_FILE = join(HERE, '..', '..', 'basemap', '.scratch', 'downstate-ny.geojson');

/**
 * How well-formed `permanent_identifier` has to be before the pass refuses to continue.
 *
 * `NHD_ID_CENSUS` says the archive is **100% accepted** across all five states (44,862 numeric +
 * 8,268 GUID of 53,130, zero malformed), so anything below this is the source having changed shape
 * or the rule having been narrowed — both worth stopping for, and neither worth discovering three
 * passes downstream. Set just under 1 rather than at it so a handful of new rows cannot fail a
 * campaign, which is the failure mode that trains people to remove the floor.
 */
const NHD_ID_ACCEPTANCE_FLOOR = 0.99;

/**
 * A line of the merge's own report — **and a beat** (D341): the merge never flushed, so its row was
 * silent for its whole run (22–45 minutes). Each line it prints between stages now offers the run
 * logger a beat, which reports at most once a minute and otherwise costs a clock read.
 */
function log(message: string): void {
  process.stderr.write(`[merge] ${message}\n`);
  activeLogger?.beat(message.trim());
}

/** Set once `main` has opened its run row, so the top-level catch can close it as failed. */
let activeLogger: RunLogger | undefined;

/** The run logger's beat, for the pure stages (`buildMasterList`, the emit) to offer labels to. */
const beat = (label: string): void => activeLogger?.beat(label);

/** Lines between the beats a catalog read offers — the logger's clock decides whether one reports. */
const BEAT_LINES = 1_000;

/** A counter offering a beat every {@link BEAT_LINES} lines of one catalog file. */
function lineBeat(label: string): () => void {
  let n = 0;
  return () => {
    if (++n % BEAT_LINES === 0) beat(`${label} · ${n.toLocaleString('en-US')} lines read`);
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Sources
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Read an NDJSON / GeoJSONSeq file a line at a time.
 *
 * **Streamed, not slurped.** The NHD and 3DHP lanes used to do
 * `readFileSync(file, 'utf8').split('\n')` on files of several hundred megabytes, materialising the
 * whole thing as one string and then again as an array of them — which is the same shape of problem
 * that already forces `NODE_OPTIONS=--max-old-space-size=8192` on the per-state transform. The OSM
 * lane always streamed; now all three do.
 *
 * Strips `osmium`'s RFC 7464 record separator, which only its output carries and which is harmless
 * to look for everywhere.
 */
async function* readLines(file: string): AsyncGenerator<string> {
  const rl = createInterface({ input: createReadStream(file, 'utf8'), crlfDelay: Infinity });
  for await (const raw of rl) {
    const t = raw.trim();
    const line = t.startsWith(RECORD_SEPARATOR) ? t.slice(1) : t;
    if (line.length > 0) yield line;
  }
}

async function loadOsm(refresh: boolean, ledger: LaneLedger): Promise<Feature[]> {
  const out: Feature[] = [];
  const seen = new Set<string>();
  for (const state of OSM_STATES) {
    const file = join(CLASSIFY_SCRATCH, `osm-${state}.geojsonseq`);
    if (!existsSync(file) || refresh) extractOsm(state, file);
    const read = lineBeat(`reading OSM ${state}`);
    for await (const line of readLines(file)) {
      read();
      const parsed = parseLine<RawOsmFeature>(line);
      // Every exit is counted. `parseLine` failing used to be `catch { continue }` — invisible, and
      // exactly how a truncated extract would report as a region with fewer lakes.
      const feature = parsed.ok
        ? ledger.record(parseOsmFeature(parsed.value, seen))
        : ledger.record(parsed);
      if (feature) out.push(feature);
    }
  }
  return out;
}

function extractOsm(state: string, out: string): void {
  const dir = join(OSM_DIR, state);
  const { filename } = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as {
    filename: string;
  };
  const filtered = join(CLASSIFY_SCRATCH, `osm-${state}.pbf`);
  log(`${state}: filtering…`);
  // ⚠ Two synchronous osmium runs: no beat reaches the row until they return (first run or
  // `--refresh` only; a cached extract skips them).
  // The argv lives in `./extract` so the dry run, the merge and the canonical loader cannot drift
  // apart on which tags an extract keeps — a narrower filter here would not error, it would just
  // produce fewer lakes.
  const a = spawnSync('osmium', osmFilterArgs(join(dir, filename), filtered), { encoding: 'utf8' });
  if (a.status !== 0) throw new Error(`${state}: osmium tags-filter exited ${a.status}`);
  const b = spawnSync('osmium', osmExportArgs(filtered, out), { encoding: 'utf8' });
  if (b.status !== 0) throw new Error(`${state}: osmium export exited ${b.status}`);
}

/**
 * NHD, **at the one-acre floor**.
 *
 * The standalone reconciler exported at five acres, so every corpus body between one and five acres
 * was scored against an empty candidate set — 2,060 of them, measured, indistinguishable in the
 * output from a lake NHD has never heard of.
 */
async function loadNhd(refresh: boolean, ledger: LaneLedger, ids: DropLedger): Promise<Feature[]> {
  const out: Feature[] = [];
  const seen = new Set<string>();
  for (const source of NHD_SOURCES) {
    const key = nhdArchiveKey(source);
    const { filename } = JSON.parse(readFileSync(join(NHD_DIR, key, 'manifest.json'), 'utf8')) as {
      filename: string;
    };
    const geojson = join(SCRATCH, `nhd-${key}.geojsonl`);
    if (!existsSync(geojson) || refresh) {
      rmSync(geojson, { force: true });
      log(`${key}: extracting NHD polygons at the 1-acre floor…`);
      const res = spawnSync(
        'ogr2ogr',
        nhdExtractArgs(`/vsizip/${join(NHD_DIR, key, filename)}`, geojson),
        { encoding: 'utf8' },
      );
      if (res.status !== 0) throw new Error(`${key}: ogr2ogr exited ${res.status}`);
    }
    const read = lineBeat(`reading NHD ${key}`);
    for await (const line of readLines(geojson)) {
      read();
      const parsed = parseLine<RawNhdFeature>(line);
      const feature = parsed.ok
        ? // The id normalizer gets its own `DropLedger` so `expectAcceptance` can assert it against
          // `NHD_ID_CENSUS` — that is a claim about the *rule*, and a different question from where
          // the rows went, which is what the `LaneLedger` answers.
          ledger.record(
            parseNhdFeature(parsed.value, seen, (raw, outcome) => ids.record(outcome, raw)),
          )
        : ledger.record(parsed);
      if (feature) out.push(feature);
    }
  }
  return out;
}

async function loadThreeDhp(refresh: boolean, ledger: LaneLedger): Promise<Feature[]> {
  const { filename } = JSON.parse(readFileSync(join(THREE_DHP_DIR, 'manifest.json'), 'utf8')) as {
    filename: string;
  };
  const geojson = join(SCRATCH, '3dhp.geojsonl');
  if (!existsSync(geojson) || refresh) {
    rmSync(geojson, { force: true });
    log('3dhp: extracting polygons at the 1-acre floor…');
    const res = spawnSync('ogr2ogr', threeDhpExtractArgs(join(THREE_DHP_DIR, filename), geojson), {
      encoding: 'utf8',
    });
    if (res.status !== 0) throw new Error(`3dhp: ogr2ogr exited ${res.status}`);
  }
  const out: Feature[] = [];
  const seen = new Set<string>();
  const read = lineBeat('reading 3DHP');
  for await (const line of readLines(geojson)) {
    read();
    const parsed = parseLine<RawThreeDhpFeature>(line);
    const feature = parsed.ok
      ? ledger.record(parseThreeDhpFeature(parsed.value, seen))
      : ledger.record(parsed);
    if (feature) out.push(feature);
  }
  return out;
}

// ─────────────────────────────────────────────────────────────────────────────
// GNIS — the gazetteer, consulted BEFORE the floor
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The Domestic Names gazetteer, per state — **the only lane whose output can change what is
 * admitted, not just what is displayed.**
 *
 * A name here is not cosmetic. D96 admits a *named* wetland at five acres and refuses an unnamed one
 * under fifty, so a GNIS name is the difference between Cicero Swamp existing and not. That is why
 * this is read before `belongsInCorpus` rather than stamped on afterwards — the same ordering
 * mistake, one level deeper, is what cost 123 LakePond bodies when each source filtered itself.
 *
 * Pipe-delimited text with a BOM, 2.77 MB for five states, public domain.
 */
function loadGnis(): Map<string, GnisPoint[]> {
  const grid = new Map<string, GnisPoint[]>();
  let n = 0;
  for (const code of GNIS_STATE_CODES) {
    const file = gnisTextPath(code);
    if (!existsSync(file)) {
      throw new Error(`missing ${file} — run \`pnpm --filter @skating/etl archive-gnis\` first`);
    }
    const text = readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
    const lines = text.split('\n');
    const header = (lines[0] ?? '').split('|');
    // **D105's other half.** The lane was specified to settle a GNIS id where the catalogs
    // disagree, and read only the name — so the gazetteer could not resolve the one identifier it is
    // the authority for. The id is optional: a missing id costs a bridge, a missing coordinate costs
    // the whole lane, and only the latter is worth refusing to run over.
    const col = gnisColumnIndexes(header);
    if (col === null) {
      throw new Error(`${code}: unexpected GNIS header — ${header.slice(0, 6).join('|')}`);
    }
    if (col.id === undefined) {
      log(`  ⚠ ${code}: no feature_id column — the GNIS id bridge will be empty`);
    }
    for (const line of lines.slice(1)) {
      if (line.trim().length === 0) continue;
      const cells = line.split('|');
      const featureClass = cells[col.class] ?? '';
      if (!GNIS_WATER_CLASSES.has(featureClass)) continue;
      const lat = Number(cells[col.lat]);
      const lng = Number(cells[col.lng]);
      // `0,0` is GNIS's "no coordinate" and it is a real place — see `isNullIsland`.
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || isNullIsland(lat, lng)) continue;
      const cell = `${Math.floor(lng / CELL_DEG)}:${Math.floor(lat / CELL_DEG)}`;
      const bucket = grid.get(cell);
      // Normalized the same way every other lane's is, because NHD zero-pads this id to a string
      // and 3DHP stores it as a bare int — joining them raw over Maine matched 0 of 3,031.
      const rawId = col.id === undefined ? undefined : cells[col.id];
      const featureId = normalizeGnisId(rawId);
      const point = {
        lng,
        lat,
        name: cells[col.name] ?? '',
        featureClass,
        featureId: featureId.ok ? featureId.value : undefined,
      };
      if (bucket) bucket.push(point);
      else grid.set(cell, [point]);
      n++;
    }
  }
  log(`  ${n.toLocaleString()} GNIS water features`);
  return grid;
}

// ─────────────────────────────────────────────────────────────────────────────
// The region mask
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Where the region mask comes from — **`build-region`'s local file first** (A07a second audit).
 *
 * The mask decides tens of thousands of exclusions and used to have **no producer at all**: the only
 * instruction for building it was a sentence inside this file's own error message telling the
 * operator to hand-page `adminAreas:listBoundariesForClip` into a scratch file. That route also cost
 * fidelity twice over — TIGER outlines are simplified on the way *into* Convex to fit the
 * 8,192-element array cap (Maine's is 18,932 vertices raw), so the corpus was being clipped against a
 * coarsened copy of a boundary we already hold verbatim on disk.
 *
 * `pnpm --filter @skating/admin-areas build-region` now writes `boundaries.ndjson` beside the two
 * masks it already produced, from the same TIGER archive, at full fidelity. The Convex export stays
 * as a fallback so an existing scratch file keeps working, and it is the *second* choice on purpose.
 */
function boundariesPath(): string {
  const built = join(dirname(DOWNSTATE_FILE), 'boundaries.ndjson');
  return existsSync(built) ? built : join(SCRATCH, 'boundaries.ndjson');
}

/**
 * The 3DEP archive, by coordinate key — the tidal referee's evidence (D104).
 *
 * Lives in `scripts/lake-depth`, which is where the fetcher that wrote it lives, and is read here
 * rather than re-fetched: the merge is offline by construction and this file is the reason the
 * four-hour pass happens once.
 *
 * **Absent is a legitimate state and reads as a warning, not an error.** A contributor without the
 * archive still gets a merge — one whose salt handling falls back to the spatial veto alone, which
 * is what the pipeline did until 2026-08-08. Refusing to run would make an optional referee a hard
 * dependency on a 5 MB file nobody has yet.
 */
function loadElevationArchive(): Map<string, number> {
  const file = join(HERE, '..', '..', 'lake-depth', '.raw-elevation', 'readings.ndjson');
  const out = new Map<string, number>();
  if (!existsSync(file)) return out;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const t = line.trim();
    if (t.length === 0) continue;
    const e = JSON.parse(t) as { key: string; elevationM: number };
    out.set(e.key, e.elevationM);
  }
  return out;
}

/** The five states, as states and counties — the mask the merged corpus is clipped to. */
function loadBoundaries(): (Boundary & { name: string; level: string })[] {
  const file = boundariesPath();
  if (!existsSync(file)) {
    throw new Error(
      `missing ${file} — build it first:\n` +
        '  pnpm --filter @skating/admin-areas build-region\n' +
        '(legacy fallback: convex run adminAreas:listBoundariesForClip, paged into ' +
        '.scratch/merge/boundaries.ndjson)',
    );
  }
  const out: (Boundary & { name: string; level: string })[] = [];
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const t = line.trim();
    if (t.length === 0) continue;
    out.push(JSON.parse(t) as Boundary & { name: string; level: string });
  }
  return out;
}

/** Where `scripts/admin-areas` writes the rows it loads into `adminAreas` (`fetch-states`). */
const ADMIN_AREAS_RAW = join(HERE, '..', '..', 'admin-areas', '.raw');

/**
 * **The loaded towns** — the county subdivisions of each state, read from the very files
 * `scripts/admin-areas` loads into `adminAreas`, so the region rule here and in the geometry facts
 * tests the same polygons. A state's file missing is an error (`townLayerOf` names it); the rows
 * carry no state field, so it comes from the file they are in.
 */
function loadTowns(): TownRow[] {
  const out: TownRow[] = [];
  for (const code of OSM_STATES) {
    const file = join(ADMIN_AREAS_RAW, `areas-${code}.ndjson`);
    if (!existsSync(file)) continue;
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      const t = line.trim();
      if (t.length === 0) continue;
      const row = JSON.parse(t) as Omit<TownRow, 'state'> & { level: string };
      if (row.level !== 'town') continue;
      out.push({
        externalId: row.externalId,
        name: row.name,
        state: code.toUpperCase(),
        bbox: row.bbox,
        polygon: row.polygon,
      });
    }
  }
  return out;
}

/**
 * New York south of I-84 — in the five states, and deliberately not in the corpus.
 *
 * The map draws downstate New York in full: it is one of our states, Poughkeepsie and Brooklyn are
 * real places, and a user driving north deserves to see where they are starting from. What we do
 * *not* do is claim to know anything about skating on the water down there (founder, 2026-08-05).
 * Coverage and rendering had always been the same question because the basemap was a rectangle that
 * cut them off together; giving the map a world made them two questions, and this is the second one.
 *
 * Generated by `pnpm --filter @skating/admin-areas build-region` — the same TIGER counties the map's
 * mask is cut from, so the line on the map and the line in the corpus cannot drift apart.
 */
function loadDownstate(): Boundary[] {
  const file = DOWNSTATE_FILE;
  if (!existsSync(file)) {
    throw new Error(
      `missing ${file} — generate it first:\n` +
        '  pnpm --filter @skating/admin-areas build-region',
    );
  }
  const fc = JSON.parse(readFileSync(file, 'utf8')) as {
    features: { geometry: Polygon | MultiPolygon }[];
  };
  return fc.features.map((f) => ({ polygon: f.geometry, bbox: polygonBBox(f.geometry) }));
}

async function main(): Promise<void> {
  const refresh = process.argv.includes('--refresh');
  const campaignId = process.argv
    .find((a) => a.startsWith('--campaign='))
    ?.slice('--campaign='.length);
  const runLogEnabled = !process.argv.includes('--no-run-log');
  mkdirSync(SCRATCH, { recursive: true });
  mkdirSync(CLASSIFY_SCRATCH, { recursive: true });

  // **D99: every pass in the campaign is run-logged.** This one was not, and it is the pass that
  // decides all 27,074 rows — `reconcileNhd` and `auditArchives` both carried a logger while the
  // merge, which makes every admission decision in the phase, reported to a terminal that scrolls.
  //
  // It writes nothing else to Convex, so the row is the only trace it leaves there; `--no-run-log`
  // opts out for a local experiment, and a logger whose `start` fails degrades every later call to a
  // no-op rather than taking the run down with it.
  // **The path, assembled before a single lake is read.** Every archive that decides this corpus has
  // a manifest on disk carrying its URL, size, checksum and vintage; until A07a's provenance pass none
  // of it reached the run row, so the pass that made 178,104 admission decisions rendered on
  // the console's run page with an empty Path. Built up-front so a merge that dies mid-load still leaves a
  // row naming exactly which files it was reading — the failure a printed summary can never capture.
  const sourceStages = buildSourceStages({
    osmDir: OSM_DIR,
    osmStates: OSM_STATES,
    nhdDir: NHD_DIR,
    nhdKeys: NHD_SOURCES.map((s) => ({ key: nhdArchiveKey(s), state: s.state })),
    threeDhpDir: join(HERE, '..', '.raw-3dhp'),
    gnisManifest: join(HERE, '..', '.raw-gnis', 'manifest.json'),
    boundariesPath: boundariesPath(),
    downstatePath: DOWNSTATE_FILE,
  });
  const absent = sourceStages.filter((s) => s.detail?.startsWith('MISSING'));
  // Every state, every catalog — or, missing one, a different corpus (D218).
  const scope = mergeScope(
    OSM_STATES,
    absent.map((s) => s.name),
  );

  // The row's deployment, opened and proven only when there is a row: the merge itself is offline.
  const opened = runLogEnabled
    ? openTarget(convexRun, { prod: process.argv.includes('--prod'), tag: 'merge' })
    : null;
  const logger = new RunLogger({
    kind: 'corpus_merge',
    label: 'A07a master list — three catalogs, one filter',
    campaignId,
    target: opened?.target ?? { label: 'none (--no-run-log)', isDev: false, isProd: false },
    stages: sourceStages,
    scope,
    call: opened?.call ?? (() => undefined as never),
    notes: [
      'Read-only against Convex: this pass writes only .scratch/merge/.',
      `sources: OSM ${OSM_STATES.join('/')} · NHD ${NHD_SOURCES.length} states · 3DHP clip · GNIS`,
      // Named on the row, not just in the Path: a corpus built without one of its four catalogs is
      // a different corpus, and it is worth seeing before scrolling.
      ...(absent.length > 0
        ? [`⚠ ${absent.length} source archive(s) had no readable manifest — see the path`]
        : []),
    ],
  });
  if (runLogEnabled) logger.start();
  activeLogger = logger;

  // Every lane keeps its own ledger, so "where did the rows go" is answerable per catalog rather
  // than as one number that could mean anything. See `LaneLedger`.
  const lanes = {
    osm: new LaneLedger(),
    nhd: new LaneLedger(),
    '3dhp': new LaneLedger(),
  } as const;
  const nhdIds = new DropLedger('nhdId');

  log('loading sources at the 1-acre floor…');
  const osm = await loadOsm(refresh, lanes.osm);
  log(`  osm   ${osm.length.toLocaleString()}`);
  const nhd = await loadNhd(refresh, lanes.nhd, nhdIds);
  log(`  nhd   ${nhd.length.toLocaleString()}`);
  const dhp = await loadThreeDhp(refresh, lanes['3dhp']);
  log(`  3dhp  ${dhp.length.toLocaleString()}`);

  // ── The first balance: every raw record is accounted for ──────────────────
  //
  // **This is what the audit found missing.** The report's headline claim has always been that its
  // numbers balance — and they balanced only from the grouping stage onward. Upstream, the one-acre
  // floor (the largest single filter in the pipeline) and four other exits emitted nothing at all, so
  // "we read 400,000 records and grouped 264,000" had no explanation for the difference.
  for (const [label, ledger] of Object.entries(lanes)) {
    if (!ledger.balances()) {
      throw new Error(`${label}: lane ledger does not balance — a drop path is uncounted`);
    }
    log(`  ${label}: ${ledger.kept.toLocaleString()} kept of ${ledger.seen.toLocaleString()}`);
    for (const e of ledger.entries()) {
      log(`      ${e.count.toLocaleString().padStart(9)} ${e.reason}  e.g. ${e.samples[0] ?? ''}`);
    }
  }
  log(`  ${formatLedger(nhdIds.report())}`);
  // The census this rule was derived from, printed beside what the archive actually produced. A
  // drift is either a re-published source or a narrowed rule, and both are worth seeing without
  // going to look — `auditArchives` asserts it, this reports it.
  log(
    `      census expected ${NHD_ID_CENSUS.postFloorRows.toLocaleString()} post-floor rows, ` +
      `${NHD_ID_CENSUS.distinct.toLocaleString()} distinct`,
  );
  // The id rule's own floor, asserted against the census stored beside it. `absent` and `sentinel`
  // are properties of the data and are excluded by default; only `malformed` indicts the rule.
  expectAcceptance(nhdIds.report(), NHD_ID_ACCEPTANCE_FLOOR);

  // ── The decision ──────────────────────────────────────────────────────────
  //
  // Every rule from here to the master list now lives in `masterList.ts`, which takes data and
  // returns data. What is left in this file is the archives, the artifacts and the report — see that
  // module for why the extraction had to go one layer deeper than `mergeRules.ts` did.
  log('loading the GNIS gazetteer…');
  const gnisGrid = loadGnis();

  log('loading the five-state mask…');
  const boundaries = loadBoundaries();
  const boundaryGrid = new Map<string, Boundary[]>();
  for (const b of boundaries) {
    for (const cell of cellsFor(b.bbox)) {
      const bucket = boundaryGrid.get(cell);
      if (bucket) bucket.push(b);
      else boundaryGrid.set(cell, [b]);
    }
  }
  log(`  ${boundaries.length.toLocaleString()} boundary polygons`);
  // **The town layer for `states`** — the loaded county subdivisions, exactly the rows `adminAreas`
  // holds, so the merge and the geometry facts decide region membership by one rule on one layer
  // (D266). A layer that is missing, empty or short of a state throws here, before any body is
  // judged: that is a run without boundaries, never a corpus out of region.
  log('loading the town layer for the region rule…');
  const towns = townLayerOf(loadTowns(), OSM_STATES);
  log(`  ${towns.size.toLocaleString()} towns in ${towns.states.size} states`);
  const downstate = loadDownstate();
  log(`  ${downstate.length} downstate NY counties, refused`);

  const elevation = loadElevationArchive();
  log(
    elevation.size > 0
      ? `  ${elevation.size.toLocaleString()} 3DEP readings for the tidal referee`
      : '  ! no elevation archive — the tidal referee is OFF, spatial salt veto only ' +
          '(build it: pnpm --filter @skating/lake-depth snapshot-elevation)',
  );

  const master = buildMasterList({
    osm,
    nhd,
    dhp,
    gnisGrid,
    boundaryGrid,
    downstate,
    elevation,
    log,
    beat,
  });
  const { bodies: kept, subAreas, dropped, stats } = master;

  // ── The emit stage — the artifact the loader actually consumes (A07a step 5) ────────────────
  const emit = emitCanonicalBodies(kept, towns, beat);
  const failedCount = [...emit.failures.values()].reduce((a, b) => a + b, 0);
  if (emit.emitted.length + failedCount !== kept.length) {
    throw new Error(
      `emit does not balance: ${emit.emitted.length} + ${failedCount} != ${kept.length} kept`,
    );
  }

  // ── Report ────────────────────────────────────────────────────────────────
  const n = (v: number) => v.toLocaleString().padStart(9);
  const lines: string[] = [];
  const lane = (label: string, s: LaneStats) =>
    `  ${label.padEnd(12)} matched ${n(s.matched)}  ambiguous ${n(s.ambiguous)}  none ${n(s.none)}  (near-miss ${s.nearMiss.toLocaleString()})`;
  lines.push('');
  lines.push('══ matching ═══════════════════════════════════════════════════');
  for (const l of stats.lanes) lines.push(lane(l.label, l.stats));
  lines.push(
    `  ${'osm→nhd by NAME'.padEnd(12)} matched ${n(stats.nameLane.pairs)}  ` +
      `(pairs the area-ratio ceiling refused; overlap still required)`,
  );
  for (const sample of stats.nameLane.ambiguous.slice(0, 5)) {
    lines.push(`      ambiguous by name, left unmatched: ${sample}`);
  }
  lines.push('');
  lines.push('  matcher error rate — 3DHP and NHD are the same polygons here, so a');
  lines.push('  body one lane matched and the other missed is OUR error:');
  lines.push(`    matched NHD only   ${n(stats.matcher.onlyNhd)}`);
  lines.push(`    matched 3DHP only  ${n(stats.matcher.onlyDhp)}`);
  lines.push(
    `    disagreement rate  ${(((stats.matcher.onlyNhd + stats.matcher.onlyDhp) / Math.max(1, stats.matcher.nhdHits + stats.matcher.dhpHits)) * 100).toFixed(2)}%`,
  );
  for (const { label, stats: s } of stats.lanes) {
    if (s.ambiguousIds.length === 0) continue;
    lines.push(`  ${label} ambiguous — geometry could not separate these; each stays a SINGLETON,`);
    lines.push('  i.e. a possible duplicate in the corpus that nothing downstream can detect:');
    for (const sample of s.ambiguousIds) lines.push(`    ${sample}`);
  }
  lines.push('');
  lines.push('══ intake ═════════════════════════════════════════════════════');
  lines.push('  every raw record, accounted for (the balance the old report did not have):');
  for (const [label, ledger] of Object.entries(lanes)) {
    lines.push(`    ${label.padEnd(6)} seen ${n(ledger.seen)}  kept ${n(ledger.kept)}`);
    for (const e of ledger.entries()) {
      lines.push(`      ${n(e.count)}  ${e.reason.padEnd(18)} e.g. ${e.samples[0] ?? ''}`);
    }
  }
  lines.push(`    ${formatLedger(nhdIds.report())}`);
  lines.push('');
  lines.push('══ merged ═════════════════════════════════════════════════════');
  lines.push(`  groups            ${n(stats.groups)}`);
  for (const [reason, count] of [...stats.refused.entries()].sort((a, b) => b[1] - a[1])) {
    lines.push(`  refused ${reason.padEnd(21)} ${n(count)}`);
    for (const sample of stats.refusedSamples.get(reason) ?? []) lines.push(`      ${sample}`);
  }
  lines.push(
    `  of which by ELEVATION ${n(stats.tidalByElevation)} — bodies at or under ` +
      `${TIDAL_MAX_ELEVATION_M} m that a catalog called a bay or tagged salt, and that no federal`,
  );
  lines.push(
    '    estuary polygon covers. Zero here means the 3DEP archive is missing, not that the sea is.',
  );
  lines.push(
    `  outside 5 states  ${n(stats.outOfRegion)}  (the geodatabases are not clipped to their states)`,
  );
  lines.push(
    `  NY below I-84     ${n(stats.belowI84)}  (in New York, outside the coverage we claim)`,
  );
  lines.push(
    `  sub-areas         ${n(stats.subAreas)}  (bays with a parent — an arm is not a lake)`,
  );
  lines.push(
    `  named by GNIS     ${n(stats.gnisNamed)}  of which ADMITTED by that name alone: ${stats.gnisRescued.toLocaleString()}`,
  );
  lines.push(`  kept after filter ${n(kept.length)}`);
  lines.push('  dropped by the post-merge filter:');
  for (const [r, c] of [...stats.droppedByFloor.entries()].sort((a, b) => b[1] - a[1])) {
    lines.push(`    ${n(c)}  ${r}`);
  }
  const byClass = new Map<string, number>();
  for (const k of kept) byClass.set(k.cls, (byClass.get(k.cls) ?? 0) + 1);
  lines.push('  by class:');
  for (const [c, v] of [...byClass.entries()].sort((a, b) => b[1] - a[1])) {
    lines.push(`    ${n(v)}  ${c}`);
  }
  const bySrc = new Map<string, number>();
  for (const k of kept) bySrc.set(k.geometrySource, (bySrc.get(k.geometrySource) ?? 0) + 1);
  lines.push('  geometry source:');
  for (const [c, v] of [...bySrc.entries()].sort((a, b) => b[1] - a[1]))
    lines.push(`    ${n(v)}  ${c}`);
  const sizes = new Map<number, number>();
  for (const k of kept) sizes.set(k.members.length, (sizes.get(k.members.length) ?? 0) + 1);
  lines.push('  sources per body:');
  for (const [c, v] of [...sizes.entries()].sort()) lines.push(`    ${n(v)}  ${c} source(s)`);
  lines.push('');
  lines.push('══ confidence ═════════════════════════════════════════════════');
  for (const k of ['cls', 'name', 'polygon'] as const) {
    lines.push(
      `  ${k.padEnd(8)} ${['high', 'medium', 'low', 'none'].map((l) => `${l} ${String(stats.confidence[k].get(l) ?? 0).padStart(6)}`).join('  ')}`,
    );
  }
  lines.push('');
  lines.push(
    `  review queue ${n(stats.queued)}   ${[...stats.queue].map(([k, v]) => `${k}=${v}`).join(' · ')}`,
  );
  lines.push(`  backlog      ${n(stats.backlog)}`);
  lines.push(
    `  overlapping survivors ${n(stats.duplicatePairs)} pairs — flagged duplicate-candidate, never merged`,
  );
  lines.push(
    `  re-drawn lakes ${n(stats.geometryOverridden)}  D92's per-lake override, on evidence: the stored`,
  );
  lines.push("    outline excluded the lake's own named bay and a member outline contained it.");
  for (const sample of stats.geometryOverriddenSamples) lines.push(`      ${sample}`);
  lines.push(
    `  gazetteer ids  ${n(stats.gazetteerIdsAttached)}  attached BEFORE the lanes, which is what makes the`,
  );
  lines.push('    0.3 GNIS matching bar reachable at all. Zero here means it is dead again.');
  lines.push(
    `  great-lake arms ${n(stats.greatLakeArms)}  bays kept as bodies because their parent is Erie or Ontario,`,
  );
  lines.push('    which we render from the basemap and deliberately do not store as bodies.');
  lines.push(
    `  still water    ${n(stats.stillWaterRescued)}  kept bodies with a member a deadwater / flow / logan name`,
  );
  lines.push(
    "    rescued from a catalog's flowing refusal. Zero means the rung is dead and the region's",
  );
  lines.push(
    '    deadwaters are gone again. ⚠ NOT the number of bodies it ADDED — where another member',
  );
  lines.push(
    '    already carried a class the body existed either way (46 fired, +13 corpus, on run 1):',
  );
  for (const sample of stats.stillWaterRescuedSamples) lines.push(`      ${sample}`);
  lines.push(
    `  settled wetland ${n(stats.settledWetland)}  a federal open-water class beating an OSM wetland tag —`,
  );
  lines.push(
    '    resolved, not queued (the 123-body rescue). Watch this number move between runs.',
  );
  lines.push(
    `  class dissent ${n(stats.classDissent)}  one catalog refused this outright, another classed it;`,
  );
  lines.push(
    '    a real class beats a drop (the 123-body rescue), so these resolve SILENTLY today:',
  );
  for (const sample of stats.classDissentSamples) lines.push(`      ${sample}`);
  // **Split by the refusing code, because a total cannot be triaged** (A07a-2). The class-conflict
  // queue was settled exactly this way — joining its 652 rows to the NHD FTYPE behind each split
  // them 520 settled / 132 real. A code that accounts for hundreds of rows is a systematic property
  // of that catalog; one that accounts for three is a body worth looking at.
  lines.push(
    `    settled ${n(stats.classDissentSettled)} (flowing / engineered — our own rules overruling a ` +
      `catalog; ${n(stats.classDissentSettledByName)} of them our name rule's against agreeing ` +
      `catalogs, D330) · UNSETTLED ${n(stats.classDissentUnsettled)} → queued as class-dissent`,
  );
  lines.push('    by refusing code → class kept:');
  for (const [token, count] of [...stats.classDissentByToken].sort((a, b) => b[1] - a[1])) {
    lines.push(`      ${String(count).padStart(6)}  ${token}`);
  }
  // The band the `RECONCILE_MIN_IOU` question lives in, printed rather than left to the artifact —
  // the pairs at 0.30–0.49 are the ones the 0.5 merge bar refuses and this 0.3 sweep catches.
  const band = stats.duplicatePairList.filter((p) => p.iou < 0.5);
  lines.push(
    `  duplicate band  ${n(band.length)} of ${n(stats.duplicatePairs)} pairs sit at IoU 0.30–0.49 — ` +
      `${n(band.filter((p) => p.sameName).length)} of them share a name`,
  );
  process.stdout.write(`${lines.join('\n')}\n`);

  // ── The artifacts ─────────────────────────────────────────────────────────
  writeNdjson(join(SCRATCH, 'bodies.ndjson'), emit.emitted);
  log(
    `canonical bodies → ${join(SCRATCH, 'bodies.ndjson')} (${emit.emitted.length.toLocaleString()})`,
  );
  for (const [reason, count] of [...emit.failures].sort((a, b) => b[1] - a[1])) {
    log(`  ! ${count} body/bodies could not be emitted: ${reason}`);
    // **Itemized on the run row, not just in the terminal.** These are bodies that passed every
    // admission rule and still never reached the map — the most expensive kind of loss here, and the
    // one a totals-only summary hides completely. One row per *reason* rather than per body, because
    // the emitter counts by reason and samples keys separately; the body count rides in the text,
    // and the coverage ledger below carries it as a number.
    logger.fail({
      stage: 'emit',
      key: emit.failureKeys[0],
      reason: `${count.toLocaleString()} body/bodies: ${reason}`,
    });
  }
  if (emit.failureKeys.length > 0) log(`  ! e.g. ${emit.failureKeys.join(', ')}`);

  writeNdjson(join(SCRATCH, 'sub-areas.ndjson'), subAreas);
  log(`sub-areas → ${join(SCRATCH, 'sub-areas.ndjson')} (${subAreas.length.toLocaleString()})`);

  // **Every flagged pair with the score that flagged it** (A07a-2), so `RECONCILE_MIN_IOU` can be
  // decided the way D92 was decided — refereed against evidence — rather than argued. Sorted by IoU
  // so the band under the 0.5 merge bar reads as a block.
  writeNdjson(
    join(SCRATCH, 'duplicate-pairs.ndjson'),
    [...stats.duplicatePairList].sort((a, b) => a.iou - b.iou),
  );
  log(
    `duplicate pairs → ${join(SCRATCH, 'duplicate-pairs.ndjson')} ` +
      `(${stats.duplicatePairList.length.toLocaleString()})`,
  );

  // **Every group that did not become a body, by name** (A07a second audit). The counts always
  // balanced; the *identities* were never written down, so "what happened to Lake X" had no answer
  // and two runs could not be diffed. The largest bucket alone — the post-merge floor — is ~100,000
  // groups, and a rule change that silently moved a thousand of them looked like a slightly
  // different number in a run row.
  writeNdjson(join(SCRATCH, 'dropped.ndjson'), dropped);
  log(`dropped → ${join(SCRATCH, 'dropped.ndjson')} (${dropped.length.toLocaleString()})`);

  // **`absorbed.ndjson` — the rows the corpus must retire** (A07a-3, D136 follow-up).
  //
  // `absorbedIds` was computed here, written into `master.ndjson`, and consumed by nothing. That gap
  // was invisible because `importCanonical` is an UPSERT: it writes what this emits and never deletes
  // a row that stopped being emitted. So the same-source lane collapsed `Mud Pond Swamp` in the
  // artifact and the corpus kept both rows, listed and `clean`.
  //
  // Its own file rather than a field on `bodies.ndjson`, for the same reason `prune-floor` is its own
  // command: this drives a **destructive** pass, and the campaign's rule is that only a deliberate,
  // dry-by-default step deletes. `retire-absorbed` reads this; nothing else does.
  const absorbedPairs = kept.flatMap((k) =>
    k.absorbedIds.map((absorbed) => ({
      survivor: refOf(k.key),
      absorbed: refOf(absorbed),
      name: k.name,
    })),
  );
  writeNdjson(join(SCRATCH, 'absorbed.ndjson'), absorbedPairs);
  // What Machinery reads to mark `retire-absorbed` required after this campaign (D341).
  logger.count('absorbedPairs', absorbedPairs.length);
  log(
    `absorbed → ${join(SCRATCH, 'absorbed.ndjson')} (${absorbedPairs.length.toLocaleString()}) ` +
      '— retire with `pnpm --filter @skating/etl retire-absorbed` (dry by default)',
  );

  // `master.ndjson` is the REPORT half: no geometry, one line per body, readable by eye.
  writeNdjson(
    join(SCRATCH, 'master.ndjson'),
    kept.map((k) => ({
      key: k.key,
      name: k.name,
      cls: k.cls,
      acres: Math.round(k.areaSqM / SQ_M_PER_ACRE),
      geometrySource: k.geometrySource,
      sources: k.members.map((m) => `${m.source}:${m.id}`),
      absorbed: k.absorbedIds,
      confidence: k.confidence,
      reviewReasons: k.reviewReasons,
      duplicateOf: k.duplicateOf,
      inRegionFraction: Number(k.inRegionFraction.toFixed(3)),
      emitted: emit.emittedKeys.has(k.key),
    })),
  );
  log(`master list → ${join(SCRATCH, 'master.ndjson')}`);

  // **The candidate pool for D92's per-lake override**, which until now had no producer at all: the
  // bake-off wrote per-lake scores to a scratch file nothing read, and `GEOMETRY_OVERRIDES` was one
  // hand-typed line. A body whose chosen outline disagrees materially with another catalog's is
  // exactly the Beau Lake shape — OSM merged it at 2,457 acres against NHD's 1,876.6 — and the
  // polygon confidence score already knows, it just summons nobody (D110: no human can adjudicate
  // "these outlines differ by 20%" by eye, but they CAN check a lake against its published acreage).
  const geometryReview = kept
    .filter((k) => k.confidence.polygon === 'low' && k.members.length > 1)
    .map((k) => ({
      key: k.key,
      name: k.name,
      geometrySource: k.geometrySource,
      acres: Math.round(k.areaSqM / SQ_M_PER_ACRE),
      claims: k.members.map((m) => ({
        source: m.source,
        id: m.id,
        acres: Math.round(m.areaSqM / SQ_M_PER_ACRE),
      })),
      spread: Number(
        (
          Math.max(...k.members.map((m) => m.areaSqM)) /
          Math.max(Math.min(...k.members.map((m) => m.areaSqM)), 1)
        ).toFixed(2),
      ),
    }))
    .sort((a, b) => b.spread - a.spread);
  writeNdjson(join(SCRATCH, 'geometry-review.ndjson'), geometryReview);
  log(
    `geometry review → ${join(SCRATCH, 'geometry-review.ndjson')} (${geometryReview.length.toLocaleString()})`,
  );

  // ── The manifest: what produced this corpus ───────────────────────────────
  const manifestPath = join(SCRATCH, 'merge-manifest.json');
  const previous = readManifest(manifestPath);
  const outputs = {
    groups: stats.groups,
    kept: kept.length,
    emitted: emit.emitted.length,
    emitFailures: failedCount,
    subAreas: subAreas.length,
    dropped: dropped.length,
    outOfRegion: stats.outOfRegion,
    belowI84: stats.belowI84,
    saltWater: stats.saltWater,
    reviewQueue: stats.queued,
    duplicatePairs: stats.duplicatePairs,
    classDissent: stats.classDissent,
    settledWetland: stats.settledWetland,
    greatLakeArms: stats.greatLakeArms,
    stillWaterRescued: stats.stillWaterRescued,
    gazetteerIdsAttached: stats.gazetteerIdsAttached,
    geometryOverridden: stats.geometryOverridden,
  };
  // The merge's own step, closing the path the archives opened. Everything before it describes a
  // file we downloaded; this one describes the decision, and its counts are the three numbers the
  // whole pass exists to produce.
  const mergeStage: RunStage = {
    name: 'merge',
    detail:
      'merge first, filter once (D109/D110) — four matching lanes, then the region clip, the ' +
      'gazetteer, and the admission floor applied ONCE to the merged body. Writes nothing to ' +
      'Convex; the loader consumes bodies.ndjson.',
    command: 'pnpm --filter @skating/etl merge',
    input: `${sourceStages.length} archived files (see above)`,
    output: join(SCRATCH, 'bodies.ndjson'),
    counts: [
      { name: 'groups', value: stats.groups },
      { name: 'kept', value: kept.length },
      { name: 'emitted', value: emit.emitted.length },
      { name: 'subAreas', value: subAreas.length },
      { name: 'dropped', value: dropped.length },
      { name: 'reviewQueue', value: stats.queued },
    ],
  };
  logger.stage(mergeStage);

  // ── Coverage: the funnel, as a rate with every exit named ─────────────────
  //
  // **Counted off `dropped` rather than off the stat maps, and that is not a stylistic choice.**
  // `salt-water` is recorded in BOTH `stats.saltWater` and `stats.refused`, so adding the maps
  // together double-counts 941 bodies and drives the page's "unexplained" remainder negative — which
  // would make a ledger built to catch miscounts the thing miscounting. Every dropped group is one
  // row in `dropped` with exactly one reason, and `buildMasterList` asserts
  // `groups == bodies + subAreas + dropped`, so counting there is the only version that cannot drift.
  const floorReasons = new Set(stats.droppedByFloor.keys());
  const GEOGRAPHIC: Record<string, string> = {
    'out-of-region': 'outside the five states — clipped against the TIGER mask',
    'ny-below-i84': 'New York below I-84 — in our states, deliberately not in the corpus (D111)',
    'salt-water': 'salt water — tidal, so never skateable (founder, 2026-08-06)',
  };
  const omissionCounts = new Map<string, number>();
  for (const d of dropped) {
    const reason =
      GEOGRAPHIC[d.reason] ??
      (floorReasons.has(d.reason)
        ? `below the post-merge admission floor — ${d.reason}`
        : `no catalog classed it as still water we carry — ${d.reason}`);
    omissionCounts.set(reason, (omissionCounts.get(reason) ?? 0) + 1);
  }
  const omissions = [...omissionCounts].map(([reason, count]) => ({ reason, count }));
  if (subAreas.length > 0) {
    omissions.push({
      reason: 'kept as a sub-area of a parent body rather than as a body of its own (A02/D60)',
      count: subAreas.length,
    });
  }
  if (failedCount > 0) {
    omissions.push({
      reason: 'passed every rule and still could not be emitted — see failures',
      count: failedCount,
    });
  }
  omissions.sort((a, b) => b.count - a.count);
  logger.coverage({
    unit: 'merged groups',
    eligible: stats.groups,
    covered: emit.emitted.length,
    omissions,
  });

  writeFileSync(
    manifestPath,
    `${JSON.stringify(
      {
        producedAt: new Date().toISOString(),
        campaignId,
        scope,
        // **The path, verbatim, so the loader can replay it.** This replaced a hand-rolled `inputs`
        // block that pulled seven fields per archive and dropped the ones that matter most — OSM's
        // resolved URL and build date, NHD's freeze verdict, GNIS's per-state row counts. One
        // producer, one shape: `load.ts` reads these straight back and its run row carries the same
        // path this one does, rather than a summary of it.
        stages: [...sourceStages, mergeStage],
        outputs,
      },
      null,
      2,
    )}\n`,
  );
  log(`manifest → ${manifestPath}`);

  // ── This run against the last one ─────────────────────────────────────────
  //
  // A campaign is re-run whenever a rule moves, and until now nothing compared the two: a change
  // that removed three thousand lakes and a change that removed three looked identical in the
  // output. The previous manifest is already on disk; reading it costs nothing and turns every
  // re-run into a diff.
  if (previous) {
    const delta: string[] = [];
    for (const [key, value] of Object.entries(outputs)) {
      const before = (previous.outputs as Record<string, number> | undefined)?.[key];
      if (typeof before !== 'number' || before === value) continue;
      const change = value - before;
      const pct = before === 0 ? '—' : `${((change / before) * 100).toFixed(1)}%`;
      delta.push(
        `    ${key.padEnd(16)} ${before.toLocaleString()} → ${value.toLocaleString()}  (${change > 0 ? '+' : ''}${change.toLocaleString()}, ${pct})`,
      );
    }
    process.stdout.write(
      delta.length > 0
        ? `\n══ against the previous run (${String(previous.producedAt ?? 'unknown')}) ═══\n${delta.join('\n')}\n`
        : `\n  identical to the previous run (${String(previous.producedAt ?? 'unknown')})\n`,
    );
  }

  for (const [name, value] of Object.entries(outputs)) logger.count(name, value);
  logger.count('gnisNamed', stats.gnisNamed);
  logger.count('gnisRescued', stats.gnisRescued);
  logger.count('backlog', stats.backlog);
  logger.count('nameLaneMatches', stats.nameLane.pairs);
  for (const [reason, count] of stats.refused) logger.count(`refused.${reason}`, count);
  for (const [reason, count] of stats.droppedByFloor) logger.count(`floor.${reason}`, count);
  for (const [reason, count] of stats.queue) logger.count(`queue.${reason}`, count);
  for (const [label, ledger] of Object.entries(lanes)) {
    for (const c of ledger.counts_(label)) logger.count(c.name, c.value);
  }
  for (const c of nhdIds.counts_()) logger.count(c.name, c.value);
  logger.succeed([
    `master list ${kept.length} bodies; ${emit.emitted.length} loadable; ${subAreas.length} sub-areas`,
  ]);
}

/** One JSON object per line, with a trailing newline — the shape every artifact here uses. */
function writeNdjson(path: string, rows: readonly unknown[]): void {
  writeFileSync(
    path,
    rows.length === 0 ? '' : `${rows.map((r) => JSON.stringify(r)).join('\n')}\n`,
  );
}

/** The previous run's manifest, for the delta. A missing or unreadable one is not an error. */
function readManifest(path: string): { producedAt?: unknown; outputs?: unknown } | undefined {
  if (!existsSync(path)) return undefined;
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as { producedAt?: unknown; outputs?: unknown };
  } catch {
    return undefined;
  }
}

// `manifestOf` and `fingerprint` used to live here, pulling seven fields off each archive manifest
// into the `inputs` block of `merge-manifest.json`. Both are now `mergeProvenance.buildSourceStages`,
// which produces the same evidence in the shape the run row and the loader both already speak — so
// there is one lossless producer instead of a private summary nothing downstream could read.

main().catch((error: unknown) => {
  log(`FAILED: ${error instanceof Error ? error.message : String(error)}`);
  // **The run row must not be left `running`.** D99 records that the abandoned A06c campaign left
  // three rows in that state, which is the signature of a pass that died before it could say so —
  // and a balance assertion throwing is exactly the case where the row is worth having.
  activeLogger?.failed(error);
  process.exitCode = 1;
});

/**
 * `osm:way/123` → `{ source: 'osm', externalId: 'way/123' }`.
 *
 * Split on the FIRST colon only: an OSM id contains a slash, a 3DHP id is opaque, and an NHD
 * `Permanent_Identifier` is a GUID — none may be assumed colon-free. Mirrors `idFromKey`.
 */
function refOf(key: string): { source: string; externalId: string } {
  const at = key.indexOf(':');
  return at < 0
    ? { source: 'osm', externalId: key }
    : { source: key.slice(0, at), externalId: key.slice(at + 1) };
}
