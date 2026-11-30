/**
 * Push contour coverage into Convex (A06c-1 / A06c §4.2; the refresh is D371) — which bodies the
 * tileset actually draws.
 *
 *   pnpm --filter @skating/bathymetry coverage [--prod] [--dry-run] [--allow-empty] [--campaign=ID]
 *     [--searched=NAME:VT,NH[@YYYY-MM-DD] …]   (each contour dataset searched, for the Water tab)
 *
 * Reads the **built** contour features (`.scratch/build/contours.geojsonl`) rather than the join
 * cache, and the distinction is the whole point: the join matched 2,437 source lakes, but only
 * **2,022** produced a line anyone can see. A lake whose survey was matched and then gated out is
 * not a lake with contours, and scoring it as one (A06c §4.2) would claim a state survey we do not draw.
 *
 * Streams the file line by line and extracts `bodyId` — it is ~800 MB, so `readFileSync` would
 * blow the heap and `JSON.parse` per line is wasted work when the field is a fixed string key.
 *
 * **Each row is filed under its lake's own catalog** (D371). The tiles carry an external id alone,
 * and an NHD and a 3DHP id can both look like a GUID, so the run asks the corpus which catalog holds
 * each id (`contourCoverage:catalogs`, 50 ids a call) and writes one row per catalog that does. An
 * id no catalog holds is counted *unmatched*, named in the run's log, and written nowhere — never
 * under a guessed catalog. (Until D371 every row went in under `osm`, so the 36 contoured lakes the
 * corpus holds from NHD read as having no contours.)
 *
 * **The refresh is a difference, adds first** (D371): it reads the rows the table holds, adds the
 * ones it lacks, then clears the ones the tiles no longer draw. Readers never see the table emptied,
 * a run that dies leaves the old coverage standing (plus whatever it added), and a re-run finishes
 * the job from wherever it stopped. A re-tile that drops a lake still drops its coverage.
 *
 * **What was searched, with the day each dataset was captured** — the `.raw` manifest's `fetchedAt`
 * for the sources of the dataset's states (`sources.ts`), or `@YYYY-MM-DD` on the flag, which wins.
 * Without either the run refuses rather than stamping today. Recorded before any coverage write:
 * the capture day is true whether or not this run finishes, and the record is idempotent.
 *
 * A build that yields *zero* bodies refuses, and so does one whose bodies the corpus holds none of,
 * because at that point "the tileset genuinely draws nothing" and "the build truncated" (or the
 * wrong deployment) are indistinguishable from here, and one of them costs every coverage row.
 * `--allow-empty` is how you say you meant it.
 *
 * `--dry-run` reads the deployment (the catalog lookup and the rows it holds) and writes nothing
 * but its run row, labeled a dry run: it reports the per-catalog counts, the unmatched ids, what
 * would be added and cleared, and the searches with their days.
 *
 * Subprocess + stream glue; `coverage.test.ts` drives it against a stand-in deployment.
 */

import { createReadStream, existsSync, statSync } from 'node:fs';
import process from 'node:process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import {
  CONTOUR_CATALOG_LOOKUP_MAX,
  CONTOUR_CATALOGS,
  CONTOUR_COVERAGE_WRITE_MAX,
  type ContourCatalog,
  type CoverageRef,
  inBatches,
  planCoverageRefresh,
  searchDayOf,
  searchDayProblem,
} from '@skating/core';
import { convexRun, RunLogger, resolveDeployment } from '@skating/run-log';
import { readManifest } from './cache';
import { sourcesForState } from './sources';
import type { RawManifest } from './types';

/** The built contours. A test points it at a fixture through `loadCoverage`'s second argument. */
export const CONTOURS_FILE = fileURLToPath(
  new URL('../.scratch/build/contours.geojsonl', import.meta.url),
);

/** `"bodyId":"way/123"` — a fixed key, so a substring scan beats parsing 800 MB of JSON. */
const KEY = '"bodyId":"';

/** Ids, rows and lines a report prints in full before it says "and N more". */
const LISTED = 50;

async function contouredIds(contoursFile: string): Promise<string[]> {
  const ids = new Set<string>();
  const rl = createInterface({
    input: createReadStream(contoursFile, { encoding: 'utf8' }),
    crlfDelay: Number.POSITIVE_INFINITY,
  });
  for await (const line of rl) {
    const start = line.indexOf(KEY);
    if (start < 0) continue;
    const from = start + KEY.length;
    const end = line.indexOf('"', from);
    if (end > from) ids.add(line.slice(from, end));
  }
  return [...ids].sort();
}

/** One `--searched`, as given. */
interface SearchedArg {
  arg: string;
  label: string;
  states: string[];
  day: string | undefined;
}

/** One search to record: the dataset, its states, and the day it was captured. */
export interface SearchRecord {
  label: string;
  states: string[];
  day: string;
}

/** `NAME:ST[,ST…][@YYYY-MM-DD]` — the name is everything before the last colon. */
function parseSearched(arg: string): SearchedArg {
  const value = arg.slice('--searched='.length);
  const at = value.lastIndexOf(':');
  if (at < 0) return { arg, label: '', states: [], day: undefined };
  const tail = value.slice(at + 1);
  const dayAt = tail.indexOf('@');
  return {
    arg,
    label: value.slice(0, at).trim(),
    states: (dayAt < 0 ? tail : tail.slice(0, dayAt)).split(',').map((s) => s.trim()),
    day: dayAt < 0 ? undefined : tail.slice(dayAt + 1).trim(),
  };
}

function malformed(s: SearchedArg): boolean {
  return (
    s.label === '' ||
    s.states.length === 0 ||
    s.states.length > 10 ||
    s.label.length > 120 ||
    s.states.some((c) => !/^[A-Za-z]{2}$/.test(c))
  );
}

/**
 * **The day a searched dataset was captured**: the flag's `@YYYY-MM-DD` when given, else the one
 * UTC day the `.raw` manifests of its states' sources were fetched on. Refuses — with what to do —
 * when no source covers its states, a manifest is missing, can't be read or its `fetchedAt` isn't a
 * time, or they were captured on different days.
 */
export function captureDay(
  s: Pick<SearchedArg, 'label' | 'states' | 'day'>,
  manifestOf: (key: string) => Pick<RawManifest, 'fetchedAt'> | undefined,
): { day: string; note?: string } | { problem: string } {
  const sources = s.states.flatMap((st) => sourcesForState(st));
  const manifests = sources.map((src) => {
    // A manifest that can't be read (truncated, not JSON) or whose `fetchedAt` isn't a time reads
    // as no day — never a throw, so the flag's day still stands and, without one, the run refuses
    // by name.
    let manifest: Pick<RawManifest, 'fetchedAt'> | undefined | null;
    try {
      manifest = manifestOf(src.key);
    } catch {
      manifest = null;
    }
    const at = manifest == null ? Number.NaN : Date.parse(String(manifest.fetchedAt));
    return { key: src.key, manifest, day: Number.isFinite(at) ? searchDayOf(at) : undefined };
  });
  const days = new Set(manifests.flatMap((m) => (m.day === undefined ? [] : [m.day])));
  const fix = `give its day: --searched='${s.label}:${s.states.join(',')}@YYYY-MM-DD'`;
  if (s.day !== undefined) {
    const fromManifest = days.size === 1 ? [...days][0] : undefined;
    return fromManifest !== undefined && fromManifest !== s.day
      ? {
          day: s.day,
          note: `${s.label}: the flag's ${s.day} wins over the manifests' ${fromManifest}`,
        }
      : { day: s.day };
  }
  if (sources.length === 0) {
    return { problem: `${s.label}: no source in sources.ts covers ${s.states.join(',')} — ${fix}` };
  }
  const missing = manifests.filter((m) => m.manifest === undefined).map((m) => m.key);
  if (missing.length > 0) {
    return {
      problem: `${s.label}: no .raw manifest for ${missing.join(', ')} on this machine (scripts/bathymetry/mirror-r2.sh pull) — or ${fix}`,
    };
  }
  const unreadable = manifests.filter((m) => m.day === undefined).map((m) => m.key);
  if (unreadable.length > 0) {
    return {
      problem: `${s.label}: the .raw manifest for ${unreadable.join(', ')} can't be read or has no readable fetchedAt — ${fix}`,
    };
  }
  if (days.size > 1) {
    return {
      problem: `${s.label}: its sources were captured on different days (${[...days].sort().join(', ')}) — ${fix}`,
    };
  }
  return { day: [...days][0] as string };
}

/** What the catalog lookup made of the tiles' ids. */
interface Resolved {
  wanted: CoverageRef[];
  unmatched: string[];
  perCatalog: Record<ContourCatalog, number>;
  inTwoCatalogs: number;
  mergedAway: number;
  calls: number;
}

type CatalogsAnswer = {
  found: { externalId: string; catalogs: { source: ContourCatalog; mergedAway: boolean }[] }[];
  rest: string[];
};

function resolveCatalogs(ids: readonly string[], beat: (label: string) => void): Resolved {
  const out: Resolved = {
    wanted: [],
    unmatched: [],
    perCatalog: { osm: 0, nhd: 0, '3dhp': 0 },
    inTwoCatalogs: 0,
    mergedAway: 0,
    calls: 0,
  };
  let done = 0;
  for (const chunk of inBatches(ids, CONTOUR_CATALOG_LOOKUP_MAX)) {
    let pending = chunk;
    while (pending.length > 0) {
      const answer = convexRun<CatalogsAnswer>('contourCoverage:catalogs', {
        externalIds: pending,
      });
      out.calls++;
      // The query always reads its first id; an answer that moved nothing would loop forever.
      if (answer.found.length === 0) {
        throw new Error('contourCoverage:catalogs answered no id — refusing to loop');
      }
      for (const { externalId, catalogs } of answer.found) {
        if (catalogs.length === 0) out.unmatched.push(externalId);
        if (catalogs.length > 1) out.inTwoCatalogs++;
        for (const c of catalogs) {
          out.wanted.push({ source: c.source, externalId });
          out.perCatalog[c.source]++;
          if (c.mergedAway) out.mergedAway++;
        }
      }
      done += answer.found.length;
      pending = answer.rest;
      beat(
        `catalogs · ${done.toLocaleString('en-US')} of ${ids.length.toLocaleString('en-US')} ids`,
      );
    }
  }
  return out;
}

type PageAnswer = { rows: CoverageRef[]; isDone: boolean; continueCursor: string };

function currentRows(): CoverageRef[] {
  const rows: CoverageRef[] = [];
  let cursor: string | null = null;
  for (;;) {
    const page: PageAnswer = convexRun<PageAnswer>('contourCoverage:page', { cursor });
    rows.push(...page.rows);
    if (page.isDone) return rows;
    cursor = page.continueCursor;
  }
}

const byCatalog = (refs: readonly CoverageRef[]) =>
  CONTOUR_CATALOGS.map((c) => `${c} ${refs.filter((r) => r.source === c).length}`).join(', ');

function listed(items: readonly string[]): string {
  const shown = items.slice(0, LISTED).join(' ');
  return items.length > LISTED ? `${shown} … and ${items.length - LISTED} more` : shown;
}

const say = (line: string) => process.stderr.write(`[coverage] ${line}\n`);

/**
 * The coverage push, from its arguments (the CLI's `argv` after the script), the built contours'
 * path and the `.raw` manifest reader. Exported for its test.
 */
export async function loadCoverage(
  args: string[],
  contoursFile: string = CONTOURS_FILE,
  manifestOf: (key: string) => Pick<RawManifest, 'fetchedAt'> | undefined = readManifest,
): Promise<void> {
  const allowNonDev = args.includes('--prod');
  const dryRun = args.includes('--dry-run');
  const allowEmpty = args.includes('--allow-empty');
  const campaignId = args.find((a) => a.startsWith('--campaign='))?.slice('--campaign='.length);
  // What this run searched, for the Water tab's *Searched* (B01-3c): checked here, before anything
  // is read or written (a dry run included), so a malformed one refuses the run rather than
  // failing on the server.
  const searchedArgs = args.filter((a) => a.startsWith('--searched=')).map(parseSearched);
  if (searchedArgs.length > 20) {
    say('refusing: a run records at most 20 --searched datasets.');
    process.exit(1);
  }
  const bad = searchedArgs.filter(malformed);
  if (bad.length > 0) {
    say(
      `refusing: ${bad.map((s) => s.arg).join(' ')} — each --searched is NAME:ST[,ST…][@YYYY-MM-DD] with two-letter state codes.`,
    );
    process.exit(1);
  }
  const searches: SearchRecord[] = [];
  const dayProblems: string[] = [];
  for (const s of searchedArgs) {
    const got = captureDay(s, manifestOf);
    if ('problem' in got) {
      dayProblems.push(got.problem);
      continue;
    }
    const problem = searchDayProblem(got.day, Date.now());
    if (problem !== null) {
      dayProblems.push(`${s.label}: ${problem}`);
      continue;
    }
    if (got.note !== undefined) say(got.note);
    searches.push({ label: s.label, states: s.states.map((c) => c.toUpperCase()), day: got.day });
  }
  if (dayProblems.length > 0) {
    say('refusing: a search is recorded with the day its dataset was captured, never today.');
    for (const p of dayProblems) say(`  ${p}`);
    process.exit(1);
  }

  if (!existsSync(contoursFile)) {
    say(`no built contours at ${contoursFile}`);
    say('run `pnpm --filter @skating/bathymetry build-contours` first.');
    process.exit(1);
  }

  const ids = await contouredIds(contoursFile);
  say(`${ids.length} bodies carry at least one contour line`);
  if (ids.length === 0 && !allowEmpty) {
    say('refusing: the built contours name no body at all.');
    say('That is a truncated or failed build far more often than it is a real tileset,');
    say('and writing it would clear every coverage row. Re-run `build-contours`, or pass');
    say('--allow-empty if an empty set is genuinely what the tileset now draws.');
    process.exit(1);
  }

  const target = resolveDeployment();
  say(`target deployment: ${target.label}${dryRun ? ' (dry run: reads only)' : ''}`);
  if (!target.isDev && !allowNonDev) {
    say('refusing: target is not a dev deployment. Confirm, then re-run with --prod.');
    process.exit(1);
  }

  // Run history (A06c §6.2).
  const logger = new RunLogger({
    kind: 'bathymetry_coverage',
    label: 'bathymetry coverage (A06c §4.2 hasContours)',
    campaignId,
    target,
    call: convexRun,
    ...(dryRun ? { dryRun: true } : {}),
    stages: [
      {
        name: 'scan',
        detail: 'distinct bodyIds named by the built contour tileset',
        input: contoursFile,
        bytes: statSync(contoursFile).size,
        counts: [{ name: 'contouredBodies', value: ids.length }],
      },
    ],
  });
  logger.start();
  logger.count('contouredBodies', ids.length);

  /** Where the run is, for the failure note: what a reader sees if it stops here. */
  let phase: 'read' | 'searches' | 'add' | 'clear' = 'read';
  let inserted = 0;
  let cleared = 0;
  let toInsert = 0;
  let toClear = 0;
  try {
    // 1. Which catalog holds each id.
    const resolved = resolveCatalogs(ids, (label) => logger.beat(label));
    const matched = ids.length - resolved.unmatched.length;
    logger.count('matchedOsm', resolved.perCatalog.osm);
    logger.count('matchedNhd', resolved.perCatalog.nhd);
    logger.count('matched3dhp', resolved.perCatalog['3dhp']);
    logger.count('inTwoCatalogs', resolved.inTwoCatalogs);
    logger.count('mergedAway', resolved.mergedAway);
    logger.count('unmatched', resolved.unmatched.length);
    for (const id of resolved.unmatched) {
      logger.fail({
        stage: 'catalogs',
        key: id,
        reason:
          'named by the tiles, but no water body in any catalog holds this id: no row written',
      });
    }
    logger.stage({
      name: 'catalogs',
      detail: `contourCoverage:catalogs — each id's catalog(s) in the corpus, ${CONTOUR_CATALOG_LOOKUP_MAX} ids a call`,
      counts: [
        { name: 'matchedOsm', value: resolved.perCatalog.osm },
        { name: 'matchedNhd', value: resolved.perCatalog.nhd },
        { name: 'matched3dhp', value: resolved.perCatalog['3dhp'] },
        { name: 'inTwoCatalogs', value: resolved.inTwoCatalogs },
        { name: 'mergedAway', value: resolved.mergedAway },
        { name: 'unmatched', value: resolved.unmatched.length },
      ],
    });
    say(
      `catalogs: ${matched} of ${ids.length} ids matched (${resolved.calls} lookups) — rows by catalog: ${byCatalog(resolved.wanted)}`,
    );
    if (resolved.inTwoCatalogs > 0) {
      say(
        `${resolved.inTwoCatalogs} ids are held in two catalogs: a row is written under each, as the tiles draw both`,
      );
    }
    if (resolved.mergedAway > 0) {
      say(
        `${resolved.mergedAway} rows are for bodies merged away: kept, as the merge guards read them`,
      );
    }
    if (resolved.unmatched.length > 0) {
      say(
        `${resolved.unmatched.length} ids match no water body in any catalog — no row: ${listed(resolved.unmatched)}`,
      );
    }
    if (resolved.wanted.length === 0 && !allowEmpty) {
      say(
        'refusing: the corpus holds none of the tiles’ bodies, and writing that clears every row.',
      );
      say('Check the target deployment; pass --allow-empty if it is genuinely what you mean.');
      throw new Error('no contoured body matched the corpus');
    }

    // 2. The difference from what the table holds.
    const current = currentRows();
    const plan = planCoverageRefresh(current, resolved.wanted);
    toInsert = plan.insert.length;
    toClear = plan.clear.length;
    logger.count('unchanged', plan.unchanged);
    logger.count('toAdd', toInsert);
    logger.count('toClear', toClear);
    say(
      `the table holds ${current.length} rows; ${plan.unchanged} stay, ${toInsert} to add (${byCatalog(plan.insert)}), ${toClear} to clear (${byCatalog(plan.clear)})`,
    );
    if (toInsert > 0)
      say(`  add: ${listed(plan.insert.map((r) => `${r.source}:${r.externalId}`))}`);
    if (toClear > 0)
      say(`  clear: ${listed(plan.clear.map((r) => `${r.source}:${r.externalId}`))}`);
    for (const s of searches)
      say(`searched: ${s.label} — ${s.states.join(', ')} — captured ${s.day}`);

    // What the run covers once its writes land — stated only then (or as a dry run's forecast), so a
    // run that stops partway never reports the rows it didn't write.
    const coverage = {
      unit: 'contoured bodies',
      eligible: ids.length,
      covered: matched,
      omissions: [
        {
          reason: 'named by the tileset but matched no body in any catalog',
          count: resolved.unmatched.length,
        },
      ].filter((o) => o.count > 0),
    };

    if (dryRun) {
      say('--dry-run: nothing written.');
      logger.coverage(coverage);
      logger.succeed([
        `Would add ${toInsert} rows and clear ${toClear}; ${plan.unchanged} already match.`,
      ]);
      return;
    }

    // 3. What was searched: true whatever happens next, and recorded once.
    phase = 'searches';
    if (searches.length > 0) {
      const r = convexRun<{ recorded: number; already: number }>('contourCoverage:recordSearches', {
        searched: searches,
      });
      logger.count('searchesRecorded', r.recorded);
    }

    // 4. Every add, then every clear (D371).
    phase = 'add';
    logger.count('inserted', 0);
    logger.count('cleared', 0);
    const adds = inBatches(plan.insert, CONTOUR_COVERAGE_WRITE_MAX);
    const clears = inBatches(plan.clear, CONTOUR_COVERAGE_WRITE_MAX);
    const total = adds.length + clears.length;
    let n = 0;
    for (const rows of adds) {
      inserted += convexRun<{ inserted: number }>('contourCoverage:add', { rows }).inserted;
      logger.count('inserted', inserted);
      logger.beat(`batch ${++n} of ${total} (adds)`);
    }
    phase = 'clear';
    for (const rows of clears) {
      cleared += convexRun<{ cleared: number }>('contourCoverage:clear', { rows }).cleared;
      logger.count('cleared', cleared);
      logger.beat(`batch ${++n} of ${total} (clears)`);
    }
    logger.coverage(coverage);
  } catch (err) {
    // No continue-on-error, unlike the other loaders: a refresh that skipped a batch would leave a
    // state no re-run could tell from a smaller tileset. Fail loudly; a re-run finishes it.
    logger.fail({ stage: phase, reason: err instanceof Error ? err.message : String(err) });
    logger.count('inserted', inserted);
    logger.count('cleared', cleared);
    const note =
      phase === 'read'
        ? 'Nothing written: the coverage is as it was.'
        : phase === 'searches'
          ? 'No coverage row written: the coverage is as it was.'
          : phase === 'add'
            ? `STOPPED WHILE ADDING — the old coverage is intact; ${inserted} of ${toInsert} rows added, none cleared. Re-run to finish.`
            : `STOPPED WHILE CLEARING — every row is added; ${cleared} of ${toClear} stale rows cleared, and the rest still read as covered. Re-run to finish.`;
    logger.failed(err, [note]);
    throw err;
  }

  say(`complete: ${inserted} rows added, ${cleared} cleared`);
  logger.stage({
    name: 'write',
    detail: 'contourCoverage:add, then contourCoverage:clear — the difference, adds first',
    output: target.label,
    counts: [
      { name: 'inserted', value: inserted },
      { name: 'cleared', value: cleared },
    ],
  });
  logger.succeed([
    'The Bathy switch and the Bodies library read the rows now; the ranking’s hasContours term moves on each body’s next re-score.',
  ]);
}

if (import.meta.main) {
  loadCoverage(process.argv.slice(2)).catch((err: unknown) => {
    process.stderr.write(
      `[coverage] FAILED: ${err instanceof Error ? err.message : String(err)}\n`,
    );
    process.exit(1);
  });
}
