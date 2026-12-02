/**
 * **The one writer of `deletionRecords`** (B01-8g-1, D403; the founder's R3): an account deletion's
 * chain, as it ran — each of the seven stages' times, pages and counts — so an operator can confirm a
 * deletion did what it should, or catch one that didn't.
 *
 * Called only from `accountDeletion.finalizeAccount`, inside each stage's own transaction:
 *
 * - {@link openDeletionRecord} at `lock`'s first page (idempotent: a re-driven chain finds its open
 *   record by `by_profile` and goes on with it);
 * - {@link recordDeletionStage} at the end of every page of every stage (a stage's `pages` + 1, its
 *   counts summed, `finishedAt` when the stage reports no more);
 * - {@link sealDeletionRecord} in the `tombstone` stage, beside the profile's own scrub: `finishedAt`,
 *   `keepUntil` = + `DELETION_RECORD_KEEP_MS`, and **`profileId` cleared** — after it, nothing in the
 *   record points at the account or names it (it never held a handle, name, email or Clerk subject);
 * - {@link pruneDeletionRecords} from the finalize cron's own tick: sealed records past `keepUntil`
 *   (`gt(0)`, the field is optional), a few a tick.
 *
 * A deletion canceled before its lock has no record (a record opens at the lock, and nothing can be
 * canceled after it). A seed person (D287) never reaches the lock, so has none. S-B builds the bodies
 * and their tests; the seams land the contract.
 */

import type { DeletionStage, DeletionStageRecord } from '@skating/core';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';

/** Sealed records the finalize tick deletes at most. */
export const DELETION_RECORDS_PRUNED_PER_TICK = 20;

/** What one page of one stage did, as its record keeps it (counts only). */
export type DeletionStagePage = Pick<
  DeletionStageRecord,
  'deleted' | 'redacted' | 'severed' | 'kept'
>;

/** Open (or find) the account's record at the lock. `askedAt` is the profile's `deletionRequestedAt`. */
export async function openDeletionRecord(
  _ctx: MutationCtx,
  profile: Pick<Doc<'profiles'>, '_id' | 'deletionRequestedAt'>,
  _now: number,
): Promise<Id<'deletionRecords'>> {
  throw new Error(`deletionRecords.open: not built yet (${profile._id})`);
}

/** Add one page of one stage to the account's open record; `done` when the stage has no more. */
export async function recordDeletionStage(
  _ctx: MutationCtx,
  profileId: Id<'profiles'>,
  stage: DeletionStage,
  _page: DeletionStagePage,
  _done: boolean,
  _now: number,
): Promise<void> {
  throw new Error(`deletionRecords.stage: not built yet (${profileId}, ${stage})`);
}

/** Seal the record at the tombstone: finished, kept 30 days, its pointer to the account cleared. */
export async function sealDeletionRecord(
  _ctx: MutationCtx,
  profileId: Id<'profiles'>,
  _now: number,
): Promise<void> {
  throw new Error(`deletionRecords.seal: not built yet (${profileId})`);
}

/** Delete sealed records past `keepUntil`, at most {@link DELETION_RECORDS_PRUNED_PER_TICK}. */
export async function pruneDeletionRecords(_ctx: MutationCtx, _now: number): Promise<number> {
  throw new Error('deletionRecords.prune: not built yet');
}
