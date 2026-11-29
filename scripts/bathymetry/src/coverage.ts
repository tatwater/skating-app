/**
 * Push contour coverage into Convex (A06c-1 / A06c §4.2) — which bodies the tileset actually draws.
 *
 *   pnpm --filter @skating/bathymetry coverage [--prod] [--dry-run] [--allow-empty]
 *     [--searched=NAME:VT,NH …]   (each contour dataset searched, for the Water tab; B01-3c)
 *
 * Reads the **built** contour features (`.scratch/build/contours.geojsonl`) rather than the join
 * cache, and the distinction is the whole point: the join matched 2,437 source lakes, but only
 * **2,022** produced a line anyone can see. A lake whose survey was matched and then gated out is
 * not a lake with contours, and scoring it as one (A06c §4.2) would claim a state survey we do not draw.
 *
 * Streams the file line by line and extracts `bodyId` — it is ~800 MB, so `readFileSync` would
 * blow the heap and `JSON.parse` per line is wasted work when the field is a fixed string key.
 *
 * **Replaces the set rather than adding to it**, so a re-tile that drops a lake drops its coverage.
 * Run this after every `build-contours` + `tile`, and before the A06c re-score.
 *
 * A build that yields *zero* bodies refuses rather than replacing, because at that point the two
 * readings — "the tileset genuinely draws nothing" and "the build truncated" — are indistinguishable
 * from here, and one of them costs 2,022 rows. `--allow-empty` is how you say you meant it.
 *
 * Subprocess + stream glue; `coverage.test.ts` drives it against a stand-in deployment (B01-8d-2).
 */

import { createReadStream, existsSync, statSync } from 'node:fs';
import process from 'node:process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { convexRun, RunLogger, resolveDeployment } from '@skating/run-log';

/** The built contours. A test points it at a fixture through `loadCoverage`'s second argument. */
export const CONTOURS_FILE = fileURLToPath(
  new URL('../.scratch/build/contours.geojsonl', import.meta.url),
);

/** Rows per mutation. Each is an index probe plus at most one insert, so this sits well inside budget. */
const BATCH = 400;

/** `"bodyId":"way/123"` — a fixed key, so a substring scan beats parsing 800 MB of JSON. */
const KEY = '"bodyId":"';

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

/**
 * The coverage push, from its arguments (the CLI's `argv` after the script) and the built contours'
 * path. Exported for its test.
 */
export async function loadCoverage(
  args: string[],
  contoursFile: string = CONTOURS_FILE,
): Promise<void> {
  const allowNonDev = args.includes('--prod');
  const dryRun = args.includes('--dry-run');
  const allowEmpty = args.includes('--allow-empty');
  const campaignId = args.find((a) => a.startsWith('--campaign='))?.slice('--campaign='.length);
  // What this run searched, for the Water tab's *Searched* (B01-3c): `--searched=NAME:VT,NH`, once
  // per contour dataset the tileset was built from. Checked here, before anything is read or
  // written (a dry run included): a malformed one refuses the run rather than failing its first
  // batch on the server, where the loader would report a partial replacement that never happened.
  const searchedArgs = args.filter((a) => a.startsWith('--searched='));
  const searched = searchedArgs.map((a) => {
    const value = a.slice('--searched='.length);
    const at = value.lastIndexOf(':');
    const label = at < 0 ? '' : value.slice(0, at).trim();
    const states =
      at < 0
        ? []
        : value
            .slice(at + 1)
            .split(',')
            .map((s) => s.trim());
    return { label, states };
  });
  const malformed = searchedArgs.filter((_, i) => {
    const s = searched[i];
    return (
      s === undefined ||
      s.label === '' ||
      s.states.length === 0 ||
      s.states.length > 10 ||
      s.label.length > 120 ||
      s.states.some((c) => !/^[A-Za-z]{2}$/.test(c))
    );
  });
  if (searched.length > 20) {
    process.stderr.write('[coverage] refusing: a run records at most 20 --searched datasets.\n');
    process.exit(1);
  }
  if (malformed.length > 0) {
    process.stderr.write(
      `[coverage] refusing: ${malformed.join(' ')} — each --searched is NAME:ST[,ST…] with two-letter state codes.\n`,
    );
    process.exit(1);
  }

  if (!existsSync(contoursFile)) {
    process.stderr.write(
      `[coverage] no built contours at ${contoursFile}\n` +
        '[coverage] run `pnpm --filter @skating/bathymetry build-contours` first.\n',
    );
    process.exit(1);
  }

  const ids = await contouredIds(contoursFile);
  process.stderr.write(`[coverage] ${ids.length} bodies carry at least one contour line\n`);
  if (ids.length === 0 && !allowEmpty) {
    process.stderr.write(
      '[coverage] refusing: the built contours name no body at all.\n' +
        '[coverage] That is a truncated or failed build far more often than it is a real tileset,\n' +
        '[coverage] and writing it would clear every coverage row. Re-run `build-contours`, or pass\n' +
        '[coverage] --allow-empty if an empty set is genuinely what the tileset now draws.\n',
    );
    process.exit(1);
  }
  if (dryRun) {
    process.stderr.write('[coverage] --dry-run: nothing written.\n');
    return;
  }

  const target = resolveDeployment();
  process.stderr.write(`[coverage] target deployment: ${target.label}\n`);
  if (!target.isDev && !allowNonDev) {
    process.stderr.write(
      '[coverage] refusing: target is not a dev deployment. Confirm, then re-run with --prod.\n',
    );
    process.exit(1);
  }

  // At least one call always goes out, even with nothing to stamp: the clear is the replacement, and
  // a loop bounded by `ids.length` would skip it entirely and leave the old set standing.
  const batches: string[][] = [];
  for (let i = 0; i < ids.length; i += BATCH) batches.push(ids.slice(i, i + BATCH));
  if (batches.length === 0) batches.push([]);

  // Run history (A06c §6.2). This run is a *replacement* — the first batch clears the old set — so a
  // pass that dies halfway leaves coverage genuinely truncated, and a row saying so is the only
  // thing standing between that and a silently smaller `hasContours` population.
  const logger = new RunLogger({
    kind: 'bathymetry_coverage',
    label: 'bathymetry coverage (A06c §4.2 hasContours)',
    campaignId,
    target,
    call: convexRun,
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

  let cleared = 0;
  let inserted = 0;
  try {
    for (const [i, batch] of batches.entries()) {
      const parsed = convexRun<{ cleared?: number; inserted?: number }>(
        'waterBodies:importContourCoverage',
        {
          source: 'osm',
          externalIds: batch,
          // Only the first batch clears, which is what makes the whole run a replacement.
          ...(i === 0 ? { clearFirst: true } : {}),
          // Recorded with the last batch, so a replacement that dies partway records no search.
          ...(i === batches.length - 1 && searched.length > 0 ? { searched } : {}),
        },
      );
      cleared += parsed.cleared ?? 0;
      inserted += parsed.inserted ?? 0;
      // A beat a batch (B01-8d-2, the corpus loaders' mechanic from B01-8a), with the counts so
      // far: this pass reported nothing between its start and its close, and a replacement that
      // died halfway is the one run whose row most needs to read late, then stalled. The beat
      // reaches Convex at most once a minute; a failed one never fails the load.
      logger.count('inserted', inserted);
      logger.count('cleared', cleared);
      logger.beat(`batch ${i + 1} of ${batches.length}`);
    }
  } catch (err) {
    // No continue-on-error here, unlike the other loaders: a replacement that skips a batch leaves
    // the corpus in a state no re-run can distinguish from a smaller tileset. Fail loudly instead.
    logger.fail({
      stage: 'write',
      reason: err instanceof Error ? err.message : String(err),
    });
    logger.count('inserted', inserted);
    logger.count('cleared', cleared);
    logger.failed(err, [
      'PARTIAL REPLACEMENT — the old coverage set was cleared and not fully rewritten. Re-run before trusting hasContours.',
    ]);
    throw err;
  }

  process.stderr.write(
    `[coverage] complete: ${inserted} bodies stamped, ${cleared} stale rows cleared\n` +
      '[coverage] re-run the A06c re-score (waterBodies:backfillCells) for this to reach the map.\n',
  );

  logger.count('contouredBodies', ids.length);
  logger.count('inserted', inserted);
  logger.count('cleared', cleared);
  logger.stage({
    name: 'write',
    detail:
      'waterBodies:importContourCoverage — a full replacement; the first batch clears the previous set',
    output: target.label,
    counts: [
      { name: 'inserted', value: inserted },
      { name: 'cleared', value: cleared },
    ],
  });
  // A contoured body the corpus has no row for is the interesting omission here: it means the
  // tileset draws a lake we do not have, which is a join or an id-scheme problem, not a gap.
  logger.coverage({
    unit: 'contoured bodies',
    eligible: ids.length,
    covered: inserted,
    omissions: [
      {
        reason: 'named by the tileset but matched no body in the corpus',
        count: ids.length - inserted,
      },
    ].filter((o) => o.count > 0),
  });
  logger.succeed([
    'hasContours does not reach the map until the A06c re-score (waterBodies:backfillCells) runs.',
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
