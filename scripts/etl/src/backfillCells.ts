/**
 * The prominence restore (glue) — `run-corpus.sh`'s last pass (B01-7b, D332).
 *
 *   pnpm --filter @skating/etl backfill-cells                      # walk the corpus once
 *   pnpm --filter @skating/etl backfill-cells --campaign=<id>      # the campaign its row joins
 *   pnpm --filter @skating/etl backfill-cells --prod               # on production, confirmed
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
 * repairing any that don't (`corpusTaskJobs:repairOne`), and warns — never fails — if one still
 * doesn't (`rankVerdict`: the drift repair reaches it; nothing a re-run would change).
 *
 * **Which deployment** (B07-5): without `--prod`, wherever the key or `packages/convex/.env.local`
 * points, and never production. With `--prod`, every call (the run row's among them) goes to
 * `convex run --prod`, the project's production deployment. Either way, before any write it asks
 * the deployment that answers what it is (`deployment:current`) and stops on a mismatch, and its
 * first line names the tier that answered. (`--prod` once only lifted the guard: the calls still
 * went to dev.)
 *
 * Thin subprocess + loop; excluded from coverage. The rule is `waterBodies.backfillCells`', tested
 * there; the target's, `@skating/run-log`'s `deploymentTier.ts`.
 */

import process from 'node:process';
import {
  type ConvexCaller,
  callerFor,
  confirmTier,
  convexRun,
  prodTarget,
  RunLogger,
  resolveDeployment,
} from '@skating/run-log';
import { rankVerdict } from './rankCheck';
import { BACKFILL_CELLS_SCOPE } from './runScopes';

/** One page's return from `waterBodies:backfillCells`. */
interface CellsPage {
  reindexed: number;
  rescored?: number;
  cursor: string;
  isDone: boolean;
}

/**
 * Bodies per call: the mutation's largest page (`BACKFILL_CELLS_MAX_PAGE`). A body whose score moves re-syncs its open Corpus
 * tasks in the same transaction; a 200-body page with every body moving and holding four reason
 * tasks read 2,690 of 4,096 index ranges on a local backend, and a body's pairs read more, so 100
 * keeps the worst page well inside (a corpus is ~250 calls, minutes).
 */
const BATCH_SIZE = 100;
/** Pages between progress lines and flushes (a corpus is ~250 pages); every other page beats. */
const PROGRESS_EVERY = 10;

function main(): void {
  const args = process.argv.slice(2);
  const prod = args.includes('--prod');
  const target = prod ? prodTarget() : resolveDeployment();
  process.stderr.write(`[cells] target deployment: ${target.label}\n`);
  if (!target.isDev && !prod) {
    process.stderr.write(
      '[cells] refusing: target is not a dev deployment. Confirm, then re-run with --prod.\n',
    );
    process.exit(1);
  }
  // Every call goes where `--prod` says; the deployment that answers must agree before any write.
  const call = callerFor(convexRun, prod);
  const refusal = confirmTier(call, prod);
  if (refusal !== null) {
    process.stderr.write(`[cells] ${refusal}.\n`);
    process.exit(1);
  }
  process.stderr.write(
    `[cells] the deployment that answered says it is ${prod ? 'production' : 'not production'}.\n`,
  );
  const logger = new RunLogger({
    kind: 'prominence_backfill',
    label: 'prominence and map cells, re-derived after the load',
    campaignId: args.find((a) => a.startsWith('--campaign='))?.slice('--campaign='.length),
    target,
    scope: BACKFILL_CELLS_SCOPE,
    call,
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
      page = call<CellsPage>('waterBodies:backfillCells', {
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
    } else {
      // A beat every page (D341): Machinery's heartbeat moves at the logger's cadence.
      tally();
      logger.beat(`page ${pages.toLocaleString()}`);
    }
  }
  tally();

  // **The queues in order** (B01-7b): every open Corpus task ranks by its body's score. The pass's
  // own writes keep them so; a task left from before (n7-4 left 499) is repaired here, body by body,
  // and the log says how many — a campaign ends with its lanes sorted right, not three hours later.
  // Anything still drifting is left to the drift repair with a warning, never a failed campaign
  // (`rankVerdict`): the merge and the load have landed, and a re-run wouldn't change it. Each call
  // beats, so hundreds of repairs never read as a stalled pass.
  const stale = staleBodies(call, () => logger.beat('checking the Corpus queues’ rank'));
  for (const [index, waterBodyId] of (stale ?? []).entries()) {
    try {
      call('corpusTaskJobs:repairOne', { waterBodyId });
    } catch (error) {
      process.stderr.write(`[cells] repair of ${waterBodyId} failed: ${String(error)}\n`);
    }
    logger.beat(
      `re-ranking ${(index + 1).toLocaleString()} of ${(stale ?? []).length.toLocaleString()}`,
    );
  }
  const before = stale?.length ?? null;
  const left =
    before === null
      ? null
      : before > 0
        ? (staleBodies(call, () => logger.beat('checking the Corpus queues’ rank again'))?.length ??
          null)
        : 0;
  if (before !== null) logger.count('rankStale', before);
  if (left !== null) logger.count('rankStaleLeft', left);
  const verdict = rankVerdict({ before, left });
  process.stderr.write(`${verdict.line}\n`);
  logger.succeed([
    `${scanned.toLocaleString()} bodies walked in ${pages.toLocaleString()} pages; ` +
      `${rescored.toLocaleString()} scores or zooms changed`,
    verdict.note,
  ]);
}

/**
 * Every body with an open task ranked by an old score (`corpusTaskJobs:rankDrift`), or `null`;
 * `onPage` after each page read (the pass's beat).
 */
function staleBodies(call: ConvexCaller, onPage: () => void): string[] | null {
  const out: string[] = [];
  let cursor: string | undefined;
  for (;;) {
    let page: { stale: string[]; cursor: string; isDone: boolean };
    try {
      page = call('corpusTaskJobs:rankDrift', cursor !== undefined ? { cursor } : {});
    } catch {
      return null;
    }
    onPage();
    for (const id of page.stale) if (!out.includes(id)) out.push(id);
    if (page.isDone) return out;
    cursor = page.cursor;
  }
}

main();
