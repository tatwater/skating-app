/**
 * The landmark ETL's transform stage (D202) — glue, excluded from coverage. Every rule it applies is
 * in `landmarkSource.ts` (what a feature is), `landmarkMatch.ts` (which body it belongs to, what is
 * one place) and `landmarkCorpus.ts` (the community's names), all at full coverage.
 *
 *   pnpm --filter @skating/etl landmarks                       # all five states (re-exports the bodies)
 *   pnpm --filter @skating/etl landmarks VT NH                 # some (reuses the cached bodies)
 *   pnpm --filter @skating/etl landmarks VT --refresh-bodies   # some, against fresh outlines
 *   pnpm --filter @skating/etl landmarks --refresh             # re-run osmium
 *   pnpm --filter @skating/etl landmarks --mentions=<mentions.csv>   # required, or --without-corpus
 *   pnpm --filter @skating/etl landmarks --campaign=<id>       # the campaign its run row joins
 *
 * It leaves a run row (`landmark_match`, B01-7a) though it writes nothing else to Convex: a campaign
 * read from what it stored must show this pass, its states and how it ended. `--no-run-log` opts out
 * for a local experiment; a row that cannot be written never fails the match (`RunLogger`).
 *
 * Writes `.scratch/landmarks/landmarks.ndjson` — one line per body, `{ waterBodyId, landmarks }`; a
 * run of every state marks each line `complete` and writes an empty one for a body it placed nothing
 * on, so the loader retires what the catalogs stopped placing (`landmarkLines`) — plus `summary.json`,
 * and the corpus names nothing matched to `corpus-unmatched.csv` (to read) and `corpus-names.ndjson`
 * (to load). Then `load-landmarks` writes the landmarks and `load-landmark-names` the names, each
 * dry unless `--apply`.
 *
 * ## The one deployment read
 *
 * Bodies are matched **here**, against `landmarks:listBodyGeometry` exported once to
 * `.scratch/landmarks/bodies.ndjson` (~45 MB, every listed body's outline), not per point in a
 * mutation. A run of every state always re-exports it, since its lines retire what it does not place
 * and a shore redrawn since the cache would read as landmarks gone (`mustExportBodies`); a partial
 * run reuses the cache unless `--refresh-bodies`.
 */

import { spawnSync } from 'node:child_process';
import {
  createReadStream,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { basename, join } from 'node:path';
import process from 'node:process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import {
  type ConvexCaller,
  convexRun,
  type OpenedTarget,
  openTarget,
  RunLogger,
} from '@skating/run-log';
import type { Feature } from 'geojson';
import { EXTRACT_SOURCES } from './archive';
import { osmLandmarkExportArgs, osmLandmarkFilterArgs } from './extract';
import { gnisColumnIndexes, gnisTextPath } from './gnisSource';
import { applyCorpus, corpusNameRecords, parseMentions } from './landmarkCorpus';
import { landmarkLines, mustExportBodies, runIsComplete } from './landmarkLines';
import { BodyIndex, type MatchBody, placeLandmarks } from './landmarkMatch';
import {
  dedupeOsmById,
  type LandmarkCandidate,
  parseGnisLandmark,
  parseOsmLandmark,
} from './landmarkSource';
import { landmarkMatchScope } from './runScopes';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OSM_DIR = join(ROOT, '.raw');
const SCRATCH = join(ROOT, '.scratch', 'landmarks');
const BODIES = join(SCRATCH, 'bodies.ndjson');
const BODIES_META = join(SCRATCH, 'bodies.meta.json');
/**
 * Every state the corpus covers — the archive list the merge reads, never a copy of it. Adding a
 * region is adding it there (and to GNIS's list, which `archive.test.ts` holds in step); a copy here
 * would leave the new state's lakes without landmarks, and its corpus names queued as unmatched.
 */
const ALL_STATES = EXTRACT_SOURCES.map((s) => s.state.toLowerCase());

/**
 * A line of the match's report — **and a beat** (D341): the match never flushed, so its row was
 * silent for its whole run, the outline export included. The run logger reports at most once a
 * minute and otherwise a beat costs a clock read.
 */
function log(message: string): void {
  process.stderr.write(`[landmarks] ${message}\n`);
  activeLogger?.beat(message);
}

/** Lines between the beats a file read offers — the logger's clock decides whether one reports. */
const BEAT_LINES = 1_000;

function flag(args: string[], name: string): string | undefined {
  return args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
}

async function readLines(path: string, onLine: (line: string) => void): Promise<void> {
  const rl = createInterface({ input: createReadStream(path), crlfDelay: Infinity });
  let n = 0;
  for await (const line of rl) {
    if (++n % BEAT_LINES === 0)
      activeLogger?.beat(`reading ${basename(path)} · ${n.toLocaleString('en-US')} lines`);
    if (line.trim()) onLine(line);
  }
}

/** Page every listed body's outline out of the deployment, once, into the cache. */
function exportBodies(call: ConvexCaller): void {
  mkdirSync(SCRATCH, { recursive: true });
  // When the export *began* reading: a merge after this may have moved a lake's landmarks onto a
  // survivor whose page was already read, so this — not when the file landed — is what the run was
  // matched against (`matchedAt`). Recorded beside the cache, since a file's mtime moves with a copy.
  const startedAt = Date.now();
  const lines: string[] = [];
  let cursor: string | undefined;
  let pages = 0;
  for (;;) {
    const page = call<{ bodies: unknown[]; cursor: string; isDone: boolean }>(
      'landmarks:listBodyGeometry',
      cursor === undefined ? {} : { cursor },
    );
    for (const body of page.bodies) lines.push(JSON.stringify(body));
    pages++;
    // A page is one `convex run` (1–3 s), so the export beats at the logger's cadence, not per page.
    activeLogger?.beat(
      `exporting outlines · ${pages} pages, ${lines.length.toLocaleString('en-US')} bodies`,
    );
    if (pages % 50 === 0) log(`bodies: ${pages} pages, ${lines.length.toLocaleString()} listed`);
    if (page.isDone) break;
    cursor = page.cursor;
  }
  // Renamed into place, so an export cut short never becomes the cache every later run matches against.
  writeFileSync(`${BODIES}.partial`, `${lines.join('\n')}\n`);
  renameSync(`${BODIES}.partial`, BODIES);
  writeFileSync(`${BODIES_META}.partial`, `${JSON.stringify({ startedAt })}\n`);
  renameSync(`${BODIES_META}.partial`, BODIES_META);
  log(`bodies: ${lines.length.toLocaleString()} listed bodies exported`);
}

/** When the cached export began reading — `{}` when the cache predates the record. */
function bodiesExportedAt(): { bodiesExportedAt?: number } {
  if (!existsSync(BODIES_META)) return {};
  const { startedAt } = JSON.parse(readFileSync(BODIES_META, 'utf8')) as { startedAt?: number };
  return typeof startedAt === 'number' ? { bodiesExportedAt: startedAt } : {};
}

async function loadBodies(): Promise<MatchBody[]> {
  const bodies: MatchBody[] = [];
  await readLines(BODIES, (line) => {
    const b = JSON.parse(line) as {
      _id: string;
      name?: string;
      states?: string[];
      polygon: MatchBody['polygon'];
      bbox: MatchBody['bbox'];
      surfaceAreaSqM: number;
    };
    bodies.push({
      id: b._id,
      ...(b.name !== undefined ? { name: b.name } : {}),
      ...(b.states !== undefined ? { states: b.states } : {}),
      polygon: b.polygon,
      bbox: b.bbox,
      surfaceAreaSqM: b.surfaceAreaSqM,
    });
  });
  return bodies;
}

/** One state's landmark features through osmium, cached in `.scratch`. */
function osmFeatureFile(state: string, refresh: boolean): string {
  const out = join(SCRATCH, `osm-${state}.geojsonseq`);
  if (existsSync(out) && !refresh) return out;
  const dir = join(OSM_DIR, state);
  const manifestPath = join(dir, 'manifest.json');
  if (!existsSync(manifestPath)) {
    throw new Error(
      `${state}: no archived extract at ${dir}. Run \`pnpm --filter @skating/etl archive ${state.toUpperCase()}\` first.`,
    );
  }
  const { filename } = JSON.parse(readFileSync(manifestPath, 'utf8')) as { filename: string };
  // Written under a `.partial` name and renamed only on success: the cache is reused on every later
  // run, so an osmium run cut short must never leave a truncated file where a whole one belongs — a
  // complete load would read its missing features as removals (D202).
  const filtered = join(SCRATCH, `osm-${state}.partial.pbf`);
  const partial = join(SCRATCH, `osm-${state}.partial.geojsonseq`);
  log(`${state}: filtering landmark features…`);
  // ⚠ Two synchronous osmium runs: no beat reaches the row until they return (first run or
  // `--refresh` only; a cached extract skips them).
  const step1 = spawnSync('osmium', osmLandmarkFilterArgs(join(dir, filename), filtered), {
    encoding: 'utf8',
  });
  if (step1.status !== 0) throw new Error(`${state}: osmium tags-filter exited ${step1.status}`);
  const step2 = spawnSync('osmium', osmLandmarkExportArgs(filtered, partial), {
    encoding: 'utf8',
  });
  if (step2.status !== 0) throw new Error(`${state}: osmium export exited ${step2.status}`);
  renameSync(filtered, join(SCRATCH, `osm-${state}.pbf`));
  renameSync(partial, out);
  return out;
}

async function osmCandidates(state: string, refresh: boolean): Promise<LandmarkCandidate[]> {
  const found: LandmarkCandidate[] = [];
  await readLines(osmFeatureFile(state, refresh), (line) => {
    const c = parseOsmLandmark(JSON.parse(line) as Feature);
    if (c) found.push(c);
  });
  return dedupeOsmById(found);
}

function gnisCandidates(state: string): LandmarkCandidate[] {
  const path = gnisTextPath(state.toUpperCase());
  if (!existsSync(path)) {
    throw new Error(
      `${state}: no GNIS text at ${path}. Run \`pnpm --filter @skating/etl archive-gnis\`.`,
    );
  }
  const [header, ...rows] = readFileSync(path, 'utf8').replace(/^﻿/, '').split(/\r?\n/);
  const columns = gnisColumnIndexes((header ?? '').split('|'));
  if (!columns) throw new Error(`${state}: the GNIS header lacks a column the pass reads`);
  const found: LandmarkCandidate[] = [];
  for (const [i, row] of rows.entries()) {
    if ((i + 1) % BEAT_LINES === 0) activeLogger?.beat(`reading GNIS ${state} · ${i + 1} rows`);
    const c = parseGnisLandmark(row.split('|'), columns);
    if (c) found.push(c);
  }
  return found;
}

function csvCell(value: string | number | undefined): string {
  const s = String(value ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** The run row, once opened — so a throw anywhere in `main` closes it as failed. */
let activeLogger: RunLogger | undefined;

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const states = args.filter((a) => !a.startsWith('--')).map((s) => s.toLowerCase());
  const selected = states.length > 0 ? states : [...ALL_STATES];
  const refresh = args.includes('--refresh');
  const mentionsPath = flag(args, 'mentions');
  // The corpus is optional input (gitignored) but not an optional *outcome*: the loader replaces a
  // catalog row's corpus count and spellings with this run's, so a run without it must be meant.
  if (!mentionsPath && !args.includes('--without-corpus')) {
    throw new Error(
      'pass --mentions=<mentions.csv> (training_data/google_group/mentions/), or --without-corpus to build without community names',
    );
  }

  // The deployment is opened, and proven, before its first call: at once when the run keeps a row,
  // or only when the outlines must be exported when it doesn't (a cached, row-less match reaches no
  // deployment at all).
  const runLog = !args.includes('--no-run-log');
  let opened: OpenedTarget | undefined;
  const open = () => {
    opened ??= openTarget(convexRun, { prod: args.includes('--prod'), tag: 'landmarks' });
    return opened;
  };
  const logger = new RunLogger({
    kind: 'landmark_match',
    label: `Landmark match — OSM + GNIS onto the listed bodies${mentionsPath ? ', with the corpus' : ''} (D202)`,
    campaignId: flag(args, 'campaign'),
    target: runLog ? open().target : { label: 'none (--no-run-log)', isDev: false, isProd: false },
    scope: landmarkMatchScope(selected, ALL_STATES),
    call: runLog ? open().call : () => undefined as never,
    stages: [
      {
        name: 'match',
        detail:
          'Offline: OSM + GNIS landmark candidates placed on the listed bodies exported from ' +
          'landmarks:listBodyGeometry. Writes only .scratch/landmarks/; `load-landmarks` loads it.',
        output: join(SCRATCH, 'landmarks.ndjson'),
      },
    ],
    notes: ['Read-only against Convex: this pass writes only .scratch/landmarks/.'],
  });
  if (runLog) logger.start();
  activeLogger = logger;

  mkdirSync(SCRATCH, { recursive: true });
  const complete = runIsComplete(selected, ALL_STATES);
  if (
    mustExportBodies({
      cached: existsSync(BODIES),
      refresh: args.includes('--refresh-bodies'),
      complete,
    })
  ) {
    exportBodies(open().call);
  }
  const bodies = await loadBodies();
  const index = new BodyIndex(bodies);
  log(`${bodies.length.toLocaleString()} listed bodies indexed`);

  const candidates: LandmarkCandidate[] = [];
  const bySource: Record<string, number> = {};
  for (const state of selected) {
    const osm = await osmCandidates(state, refresh);
    const gnis = gnisCandidates(state);
    bySource[`${state}.osm`] = osm.length;
    bySource[`${state}.gnis`] = gnis.length;
    log(
      `${state}: ${osm.length.toLocaleString()} OSM + ${gnis.length.toLocaleString()} GNIS candidates`,
    );
    candidates.push(...osm, ...gnis);
  }

  const started = Date.now();
  // ⚠ One synchronous call: no beat reaches the row until it returns (its time is logged below).
  log(`placing ${candidates.length.toLocaleString('en-US')} candidates on the bodies…`);
  const { byBody, counts, overIdTotal } = placeLandmarks(candidates, index);
  log(`placed in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  // Checked at the source: a stitched waterway whose ids pass what a landmark keeps (B01-3j).
  for (const l of overIdTotal) {
    log(
      `ids past the total: "${l.name}" on ${l.waterBodyId} — ${l.ids} ids, ${l.chars} characters (the load keeps the newest that fit)`,
    );
  }

  let corpus: ReturnType<typeof applyCorpus> | undefined;
  if (mentionsPath) {
    const places = parseMentions(readFileSync(mentionsPath, 'utf8'));
    log(`matching ${places.length} corpus places…`);
    corpus = applyCorpus(byBody, new Map(bodies.map((b) => [b.id, b])), places);
    log(
      `corpus: ${places.length} places — ${corpus.matched} matched, ${corpus.ambiguous.length} ambiguous, ${corpus.unmatched.length} unmatched`,
    );
    const header = 'name,kind,messages,skatedMessages,states,parentBody,candidateBodies';
    const rows = [
      ...corpus.unmatched.map((p) => [
        p.name,
        p.kind,
        p.messages,
        p.skatedMessages,
        p.states.join(';'),
        p.parentBody,
        '',
      ]),
      ...corpus.ambiguous.map(({ place: p, bodies: ids }) => [
        p.name,
        p.kind,
        p.messages,
        p.skatedMessages,
        p.states.join(';'),
        p.parentBody,
        ids.join(';'),
      ]),
    ].map((r) => r.map(csvCell).join(','));
    writeFileSync(join(SCRATCH, 'corpus-unmatched.csv'), `${[header, ...rows].join('\n')}\n`);
    // The same leftovers, with their lakes resolved where one answers, for `load-landmark-names` —
    // the moderator's queue on /admin/water/place-names (D202).
    // Only from a run over every state: a name another state's landmarks answer to is not a name
    // "no landmark took", and a one-state run cannot tell.
    if (ALL_STATES.every((st) => selected.includes(st))) {
      const names = corpusNameRecords(corpus, new Map(bodies.map((b) => [b.id, b])));
      writeFileSync(
        join(SCRATCH, 'corpus-names.ndjson'),
        `${names.map((r) => JSON.stringify(r)).join('\n')}\n`,
      );
    } else {
      log(
        'corpus-names.ndjson not written: the queue is built only from a run over all five states',
      );
    }
  }

  const byKind: Record<string, number> = {};
  const perBody: number[] = [];
  for (const landmarks of byBody.values()) {
    perBody.push(landmarks.length);
    for (const l of landmarks) byKind[l.kind] = (byKind[l.kind] ?? 0) + 1;
  }
  // Complete on a run of every state (matched against a fresh export, above); whether its sources
  // vouch for that is the deployment's call, against the last load it accepted
  // (`landmarks.importBatch`, from `summary.bySource`).
  const lines = landmarkLines(
    bodies.map((b) => b.id),
    byBody,
    complete,
  );
  writeFileSync(
    join(SCRATCH, 'landmarks.ndjson'),
    `${lines.map((l) => JSON.stringify(l)).join('\n')}\n`,
  );
  perBody.sort((a, b) => b - a);
  const summary = {
    states: selected,
    corpusApplied: corpus !== undefined,
    complete,
    // Absent for a cache exported before the start was recorded: the importer then never drops a
    // row a merge moved, rather than guess.
    ...bodiesExportedAt(),
    bySource,
    ...counts,
    bodiesWithLandmarks: byBody.size,
    byKind,
    largestBodies: perBody.slice(0, 10),
    ...(corpus
      ? {
          corpus: {
            matched: corpus.matched,
            ambiguous: corpus.ambiguous.length,
            unmatched: corpus.unmatched.length,
          },
        }
      : {}),
  };
  writeFileSync(join(SCRATCH, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);

  // Named tallies, none called `inserted` or `updated`: those are what a campaign sums as loaded.
  logger.count('bodiesIndexed', bodies.length);
  for (const [name, value] of Object.entries(counts)) logger.count(name, value);
  logger.count('bodiesWithLandmarks', byBody.size);
  logger.count('overIdTotal', overIdTotal.length);
  if (corpus) {
    logger.count('corpusMatched', corpus.matched);
    logger.count('corpusAmbiguous', corpus.ambiguous.length);
    logger.count('corpusUnmatched', corpus.unmatched.length);
  }
  logger.succeed([
    'Read-only against Convex: this pass writes only .scratch/landmarks/.',
    `${complete ? 'complete' : 'partial'} run over ${selected.join('/')}${corpus ? '' : ' — without the corpus'}`,
  ]);
}

main().catch((error: unknown) => {
  log(error instanceof Error ? (error.stack ?? error.message) : String(error));
  activeLogger?.failed(error);
  process.exit(1);
});
