/**
 * The one call that asks the deployment to match lakes (A06b).
 *
 * Split from `joinQuery.ts` so the batching logic — the part that decides whether a failure means
 * "split" or "give up" — stays pure and fully tested, while this stays untestable glue.
 */

import type { ConvexCaller } from '@skating/run-log';
import type { JoinCandidate, JoinResult } from './joinQuery';

/**
 * A generous buffer, not a guess: a batch each carrying a full OSM shoreline polygon back is
 * megabytes of JSON on one stdout, and the default truncates it into a parse error that reads like a
 * query failure.
 */
const JOIN_ANSWER_BYTES = 256 * 1024 * 1024;

/**
 * The concrete runner: one `convex run` through the deployment its command opened and proved
 * (`openTarget`), so every batch, a split one's halves included, reaches the same deployment.
 *
 * **It must throw** on failure rather than returning an error shape — `joinInBatches` decides
 * whether a failure means "split" or "give up", and it can only do that if the failure reaches it.
 */
export async function runJoinQuery(
  call: ConvexCaller,
  batch: readonly JoinCandidate[],
): Promise<JoinResult> {
  return call<JoinResult>(
    'waterBodies:matchBathymetryLakes',
    { lakes: batch },
    { maxBufferBytes: JOIN_ANSWER_BYTES },
  );
}
