/**
 * **The email mention counts' loader** (B01-7c, GR29, D325) — reads the inventory (`mentions.jsonl`,
 * gitignored design input) **in memory**, aggregates it to counts by spelling, parent, state and
 * winter (`mentionAggregate.ts`), and sends only those rows to `mentionCounts:importBatch` in batches,
 * then `mentionCounts:pruneLoad` deletes the rows the load didn't write. **Dry unless `--apply`.**
 *
 *   pnpm --filter @skating/etl load-mentions <path/to/mentions.jsonl> [--apply] [--prod]
 *
 * **Counts only (L5a):** nothing of a message — its text, subject, sender, id or date finer than the
 * winter — is sent, logged, or written to disk; its report is counts. A derived run by hand (run kind
 * `mention_counts`, scope `derived`), never a campaign pass: it ignores `run-corpus.sh`'s pass
 * environment, and the founder runs it (D340's rule for real triggers).
 */

import { readFileSync } from 'node:fs';
import process from 'node:process';
import { convexRun, RunLogger, resolveDeployment } from '@skating/run-log';
import { aggregateMentions, batchesOf, loadIdOf, toPayload } from './mentionAggregate';

type ImportCounts = { written: number; unchanged: number };
type PruneAnswer = { deleted: number; isDone: boolean; cursor?: string };

/** The most prune pages one run walks (each a few thousand rows): a loop gone wrong past this. */
const PRUNE_PAGES = 1_000;

export function main(): void {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const inputPath = args.find((a) => !a.startsWith('--'));
  if (inputPath === undefined) {
    process.stderr.write(
      '[mentions] usage: load-mentions <path/to/mentions.jsonl> [--apply] [--prod]\n',
    );
    process.exitCode = 1;
    return;
  }
  const target = resolveDeployment();
  process.stderr.write(`[mentions] target deployment: ${target.label}\n`);
  // Dev first, as every loader here: a non-dev target needs the operator to say so.
  if (!target.isDev && !args.includes('--prod')) {
    process.stderr.write(
      '[mentions] refusing: target is not a dev deployment. Confirm, then re-run with --prod.\n',
    );
    process.exitCode = 1;
    return;
  }
  // In memory only: the inventory is read here and never written anywhere.
  const { rows, report } = aggregateMentions(readFileSync(inputPath, 'utf8').split('\n'));
  const loadId = loadIdOf(rows);
  const batches = batchesOf(rows.map(toPayload));

  const logger = new RunLogger({
    kind: 'mention_counts',
    label: 'The email mention counts — counts only, by spelling, parent, state and winter',
    target,
    call: convexRun,
    stages: [],
    scope: { pass: 'derived', complete: true },
    dryRun: !apply,
    // Never a campaign pass (GR29): `RUN_CORPUS_PASS` / `RUN_CORPUS_PARENT` are not read.
    env: {},
  });
  logger.start();
  logger.count('linesRead', report.lines);
  logger.count('mentionsCounted', report.mentions);
  logger.count('rows', report.rows);
  logger.count('batchesTotal', batches.length);
  // The span Name conflicts reads (*Never, in the 3 winters the emails cover*).
  if (report.firstWinter !== null) logger.count('firstWinter', report.firstWinter);
  if (report.lastWinter !== null) logger.count('lastWinter', report.lastWinter);
  const totals: ImportCounts = { written: 0, unchanged: 0 };
  let pruned = 0;
  try {
    batches.forEach((batch, i) => {
      const counts = convexRun<ImportCounts>('mentionCounts:importBatch', {
        loadId,
        rows: batch,
        dryRun: !apply,
      });
      totals.written += counts.written;
      totals.unchanged += counts.unchanged;
      logger.count('written', totals.written);
      logger.count('unchanged', totals.unchanged);
      logger.beat(`batch ${i + 1} of ${batches.length}`);
    });
    // Dry, the prune counts the rows other loads hold (an apply re-stamps the ones this load keeps).
    let cursor: string | undefined;
    for (let page = 0; page < PRUNE_PAGES; page++) {
      const answer = convexRun<PruneAnswer>('mentionCounts:pruneLoad', {
        loadId,
        ...(cursor !== undefined ? { cursor } : {}),
        dryRun: !apply,
      });
      pruned += answer.deleted;
      logger.count(apply ? 'pruned' : 'heldByOtherLoads', pruned);
      logger.beat(`prune page ${page + 1}`);
      if (answer.isDone) break;
      cursor = answer.cursor;
    }
  } catch (error) {
    logger.failed(error);
    throw error;
  }
  logger.succeed();
  process.stdout.write(
    `${JSON.stringify(
      {
        apply,
        loadId,
        ...report,
        batches: batches.length,
        ...totals,
        [apply ? 'pruned' : 'heldByOtherLoads']: pruned,
      },
      null,
      2,
    )}\n`,
  );
  if (!apply) process.stderr.write('[mentions] DRY RUN — re-run with --apply to write.\n');
}

// Behind `import.meta.main` so a test can import the loader and drive `main` against a fake.
if (import.meta.main) main();
