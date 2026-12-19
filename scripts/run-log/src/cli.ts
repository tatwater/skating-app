/**
 * Write an `importRuns` row from outside TypeScript — a bash script, or a backfill (A06c §6.2).
 *
 * The `RunLogger` class assumes a process that opens a row, works, and closes it. Two things don't
 * fit that shape and both matter:
 *
 *  - **The R2 mirrors are bash.** `scripts/lib/mirror-r2.sh` is shared by the OSM and bathymetry
 *    archives and is the step that makes a raw archive durable. Giving it a Convex client would
 *    mean rewriting it in TypeScript for no other reason.
 *  - **Runs that already happened.** The archives were populated on 2026-07-31, months of provenance
 *    before this table existed, and their manifests record everything a row needs. A history that
 *    starts empty because the feature is new is a history that answers "when did we last populate
 *    this" with silence, which is the same answer it gave before.
 *
 * Both file a receipt for a finished run, rather than observing a process as it runs.
 *
 *   pnpm --filter @skating/run-log record '<json>' [--prod]
 *   echo '<json>' | pnpm --filter @skating/run-log record
 *
 * The JSON is `{ kind, label, status, startedAt?, finishedAt?, campaignId?, counts?, stages?,
 * failures?, failuresTotal?, coverage?, error?, notes? }`. `startedAt`/`finishedAt` are epoch ms and
 * default to now — pass them when recording something that happened in the past, or the row will
 * claim a historical fetch happened this afternoon.
 *
 * **Where the receipt goes** (B07-6, D473): where `--prod` says, opened and proven as every loader's
 * target is (and held to a campaign's `RUN_TARGET_TIER`/`RUN_TARGET_NAME`). **A receipt not filed is
 * loud**: refused, or its write failed, it says why, prints the receipt so it can be filed by hand
 * and exits {@link NOT_RECORDED} (3; through `pnpm --filter … record` a shell sees 1, as pnpm
 * reports any failing script, so a caller reads zero or not). The caller runs it after its work, so
 * the work is never undone by it; the exit says the history is missing a row
 * (`scripts/lib/mirror-r2.sh` exits non-zero on it, after its upload).
 */

import type { ConvexRunner } from './deploymentTier';
import type { RunReceipt } from './runReceipt';

import { readFileSync } from 'node:fs';
import process from 'node:process';
import { convexRun } from './convexRun';
import { resolveTarget } from './deploymentTier';
import { RUN_LOG_CALL_TIMEOUT_MS } from './runLogger';
import { writeRunReceipt } from './runReceipt';

/** The exit status of a receipt that was not filed. */
export const NOT_RECORDED = 3;

export function recordFromCommandLine(
  args: string[],
  run: ConvexRunner = convexRun,
  err: (text: string) => void = (text) => process.stderr.write(text),
  stdin: () => string = readStdin,
): number {
  const inline = args.find((arg) => !arg.startsWith('--'));
  const raw = inline ?? stdin();
  if (!raw.trim()) {
    err("usage: pnpm --filter @skating/run-log record '<json>'   (or pipe the JSON on stdin)\n");
    return 1;
  }

  let payload: RunReceipt;
  try {
    payload = JSON.parse(raw);
  } catch (error) {
    err(`[run-log] not valid JSON: ${(error as Error).message}\n`);
    return 1;
  }

  const { kind, label } = payload;
  try {
    // The receipt goes where `--prod` says, proven first.
    // The proof is bounded as bookkeeping is, so a stalled deployment fails the receipt loudly in
    // one beat rather than holding the shell that called it for ten minutes.
    const opened = resolveTarget(run, args.includes('--prod'), {
      proofTimeoutMs: RUN_LOG_CALL_TIMEOUT_MS,
    });
    if (!opened.ok) throw new Error(opened.why);
    const runId = writeRunReceipt(payload, opened.opened.target, opened.opened.call);
    err(`[run-log] recorded ${kind} "${label}" on ${opened.opened.target.label} (${runId})\n`);
    return 0;
  } catch (error) {
    // Never swallowed: the work it books is done and stays done, but the history is missing a row
    // until someone files it, so say so, give the row, and fail.
    err(
      `[run-log] the run was NOT recorded (the work itself is done): ${
        error instanceof Error ? error.message : String(error)
      }\n[run-log] to record it by hand, once the deployment is right, pass this to \`pnpm --filter @skating/run-log record\` (add --prod for production):\n${JSON.stringify(payload)}\n`,
    );
    return NOT_RECORDED;
  }
}

/** fd 0. Returns '' rather than throwing when nothing is piped in. */
function readStdin(): string {
  try {
    return readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

if (import.meta.main) process.exitCode = recordFromCommandLine(process.argv.slice(2));
