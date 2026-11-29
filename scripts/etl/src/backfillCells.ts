/**
 * The prominence restore (glue) — `run-corpus.sh`'s last pass (B01-7b, D332).
 *
 *   pnpm --filter @skating/etl backfill-cells                      # walk the corpus once
 *   pnpm --filter @skating/etl backfill-cells --campaign=<id>      # the campaign its row joins
 *   pnpm --filter @skating/etl backfill-cells --prod               # past the dev-only guard
 *
 * `importCanonical` can't afford to read a body's richness (put-ins, depths, contours, activity:
 * two index reads a row in the heaviest mutation in the app), so it carries the stored term forward
 * (B01-7b); only `waterBodies:backfillCells` re-reads it, re-cells each body by its prominence and
 * keeps its open Corpus tasks' rank true. n7-4's load still reset the term and the campaign never ran
 * the backfill (14,199 scores fell, 1,253 bodies drew a zoom or two later, 499 tasks sorted low), so
 * the campaign now runs it itself.
 *
 * **Safe to re-run, whole**: it writes only a score or a zoom that differs, and the cell rows are
 * synced to what they should be. A killed run is resumed by running it again (it walks from the
 * start; the pages it already did write nothing the second time). It leaves a run row
 * (`prominence_backfill`), and a failed page fails the pass with the row closed failed. It ends by
 * checking that every open Corpus task ranks by its body's score (`corpusTaskJobs:rankDrift`),
 * repairing any that don't (`corpusTaskJobs:repairOne`), and fails if one still doesn't.
 *
 * Thin subprocess + loop; excluded from coverage. The rule is `waterBodies.backfillCells`', tested
 * there.
 */

import process from 'node:process';
import { convexRun, RunLogger, resolveDeployment } from '@skating/run-log';
import { BACKFILL_CELLS_SCOPE } from './runScopes';

/** One page's return from `waterBodies:backfillCells`. */
interface CellsPage {
  reindexed: number;
  rescored?: number;
  cursor: string;
  isDone: boolean;
}

/**
 * Bodies per call: half the mutation's default. A body whose score moves re-syncs its open Corpus
 * tasks in the same transaction; a 200-body page with every body moving and holding four reason
 * tasks read 2,690 of 4,096 index ranges on a local backend, and a body's pairs read more, so 100
 * keeps the worst page well inside (a corpus is ~250 calls, minutes).
 */
const BATCH_SIZE = 100;
/** Pages between progress lines and beats (a corpus is ~125 pages). */
const PROGRESS_EVERY = 10;

function main(): void {
  const args = process.argv.slice(2);
  const target = resolveDeployment();
  process.stderr.write(`[cells] target deployment: ${target.label}\n`);
  if (!target.isDev && !args.includes('--prod')) {
    process.stderr.write(
      '[cells] refusing: target is not a dev deployment. Confirm, then re-run with --prod.\n',
    );
    process.exit(1);
  }
  const logger = new RunLogger({
    kind: 'prominence_backfill',
    label: 'prominence and map cells, re-derived after the load',
    campaignId: args.find((a) => a.startsWith('--campaign='))?.slice('--campaign='.length),
    target,
    scope: BACKFILL_CELLS_SCOPE,
    call: convexRun,
    stages: [
      {
        name: 'backfill-cells',
        detail:
          'waterBodies:backfillCells — each body’s prominence with its richness term (put-ins, ' +
          'depth, contours, activity), its minimum zoom and its map cells; the load resets the score.',
        output: target.label,
      },
    ],
  });
  logger.start();

  let cursor: string | undefined;
  let done = false;
  let pages = 0;
  let scanned = 0;
  let rescored = 0;
  const tally = () => {
    logger.count('scanned', scanned);
    logger.count('rescored', rescored);
  };
  while (!done) {
    let page: CellsPage;
    try {
      page = convexRun<CellsPage>('waterBodies:backfillCells', {
        ...(cursor !== undefined ? { cursor } : {}),
        batchSize: BATCH_SIZE,
      });
    } catch (error) {
      tally();
      logger.failed(error);
      throw error;
    }
    cursor = page.cursor;
    done = page.isDone;
    pages++;
    scanned += page.reindexed;
    rescored += page.rescored ?? 0;
    if (pages % PROGRESS_EVERY === 0 || done) {
      process.stderr.write(
        `[cells] ${scanned.toLocaleString()} bodies · ${rescored.toLocaleString()} re-scored\n`,
      );
      tally();
      logger.flush();
    }
  }
  tally();

  // **The queues in order** (B01-7b): every open Corpus task ranks by its body's score. The pass's
  // own writes keep them so; a task left from before (n7-4 left 499) is repaired here, body by body,
  // and the log says how many — a campaign ends with its lanes sorted right, not three hours later.
  let stale = staleBodies();
  if (stale === null) {
    const error = new Error('the rank check could not be read');
    logger.failed(error);
    throw error;
  }
  const before = stale.length;
  for (const waterBodyId of stale) {
    try {
      convexRun('corpusTaskJobs:repairOne', { waterBodyId });
    } catch (error) {
      process.stderr.write(`[cells] repair of ${waterBodyId} failed: ${String(error)}\n`);
    }
  }
  stale = before > 0 ? staleBodies() : [];
  const left = stale?.length ?? before;
  logger.count('rankStale', before);
  logger.count('rankStaleLeft', left);
  process.stderr.write(
    left === 0
      ? `[cells] the Corpus queues are in order: ${before.toLocaleString()} task bodies ranked by an old score, repaired\n`
      : `[cells] ${left.toLocaleString()} bodies' tasks still rank by an old score after the repair\n`,
  );
  if (left > 0) {
    const error = new Error(`${left} bodies' Corpus tasks still rank by an old score`);
    logger.failed(error);
    throw error;
  }
  logger.succeed([
    `${scanned.toLocaleString()} bodies walked in ${pages.toLocaleString()} pages; ` +
      `${rescored.toLocaleString()} scores or zooms changed`,
    `Corpus queues in order (${before.toLocaleString()} bodies' tasks re-ranked)`,
  ]);
}

/** Every body with an open task ranked by an old score (`corpusTaskJobs:rankDrift`), or `null`. */
function staleBodies(): string[] | null {
  const out: string[] = [];
  let cursor: string | undefined;
  for (;;) {
    let page: { stale: string[]; cursor: string; isDone: boolean };
    try {
      page = convexRun('corpusTaskJobs:rankDrift', cursor !== undefined ? { cursor } : {});
    } catch {
      return null;
    }
    for (const id of page.stale) if (!out.includes(id)) out.push(id);
    if (page.isDone) return out;
    cursor = page.cursor;
  }
}

main();
