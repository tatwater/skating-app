/**
 * The prominence restore (glue) — `run-corpus.sh`'s last pass (B01-7b, D332).
 *
 *   pnpm --filter @skating/etl backfill-cells                      # walk the corpus once
 *   pnpm --filter @skating/etl backfill-cells --campaign=<id>      # the campaign its row joins
 *   pnpm --filter @skating/etl backfill-cells --prod               # past the dev-only guard
 *
 * `importCanonical` resets every body's score to area + boost — reading put-ins, depths, contours
 * and activity per body would weigh down the heaviest mutation in the app — so only
 * `waterBodies:backfillCells` puts the A06c richness term back, and re-cells each body against its
 * prominence. The n7-4 campaign skipped it (14,199 scores fell, 1,253 bodies drew a zoom or two
 * later), so the campaign now runs it itself.
 *
 * **Safe to re-run, whole**: it writes only a score or a zoom that differs, and the cell rows are
 * synced to what they should be. A killed run is resumed by running it again (it walks from the
 * start; the pages it already did write nothing the second time). It leaves a run row
 * (`prominence_backfill`), and a failed page fails the pass with the row closed failed.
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

/** Bodies per call: the mutation's own default (a richness read and up to four cell writes each). */
const BATCH_SIZE = 200;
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
  logger.succeed([
    `${scanned.toLocaleString()} bodies walked in ${pages.toLocaleString()} pages; ` +
      `${rescored.toLocaleString()} scores or zooms changed`,
  ]);
}

main();
