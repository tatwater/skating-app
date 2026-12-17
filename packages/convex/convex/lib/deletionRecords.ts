/**
 * **The one writer of `deletionRecords`** (B01-8g-1, D378; the founder's R3): an account deletion's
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
 * canceled after it). A seed person (D287) never reaches the lock, so has none.
 */

import {
  DELETION_RECORD_KEEP_MS,
  DELETION_STAGES,
  type DeletionStage,
  type DeletionStageRecord,
} from '@skating/core';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';

/** Sealed records the finalize tick deletes at most. */
export const DELETION_RECORDS_PRUNED_PER_TICK = 20;

/** What one page of one stage did, as its record keeps it (counts only). */
export type DeletionStagePage = Pick<
  DeletionStageRecord,
  'deleted' | 'redacted' | 'severed' | 'kept'
>;

const COUNT_KEYS = ['deleted', 'redacted', 'severed', 'kept'] as const;

/**
 * **One page added to a chain's stages** (pure): the stage's entry gains a page and the page's counts
 * (a count the page doesn't carry stays as it was); `done` stamps its `finishedAt`. A stage reached
 * again — a re-driven chain re-runs from the lock, every stage idempotent — goes on adding to the one
 * entry it already has, its `finishedAt` the latest finish, so the record keeps at most one entry a
 * stage (seven), in the chain's order.
 */
export function stagesWithPage(
  stages: readonly DeletionStageRecord[],
  stage: DeletionStage,
  page: DeletionStagePage,
  done: boolean,
  now: number,
): DeletionStageRecord[] {
  const prior = stages.find((s) => s.stage === stage);
  const next: DeletionStageRecord = prior
    ? { ...prior, pages: prior.pages + 1 }
    : { stage, startedAt: now, pages: 1 };
  for (const key of COUNT_KEYS) {
    const n = page[key];
    if (n !== undefined) next[key] = (next[key] ?? 0) + n;
  }
  if (done) next.finishedAt = now;
  const others = stages.filter((s) => s.stage !== stage);
  return [...others, next].sort(
    (a, b) => DELETION_STAGES.indexOf(a.stage) - DELETION_STAGES.indexOf(b.stage),
  );
}

/**
 * The stages whose `kept` counts what a run *changed*, so a re-run never counts it again: `erase`
 * keeps a conversation held for a legal reason (D458) by stamping it past its account, which moves it
 * out of the range that read it. Their `kept` sums across a re-drive, as `deleted` does.
 */
const KEPT_BY_CHANGE: ReadonlySet<DeletionStage> = new Set<DeletionStage>(['erase']);

/** A stage's entry without its `kept` count (a re-driven chain counts its kept rows again). */
function withoutKept(entry: DeletionStageRecord): DeletionStageRecord {
  if (KEPT_BY_CHANGE.has(entry.stage)) return entry;
  const { kept: _kept, ...rest } = entry;
  return rest;
}

/** The account's open record (`by_profile`: an `eq` on an id never meets a sealed, cleared row). */
async function openRecordOf(
  ctx: MutationCtx,
  profileId: Id<'profiles'>,
): Promise<Doc<'deletionRecords'> | null> {
  return await ctx.db
    .query('deletionRecords')
    .withIndex('by_profile', (q) => q.eq('profileId', profileId))
    .first();
}

/**
 * Open (or find) the account's record at the lock. `askedAt` is the profile's `deletionRequestedAt`.
 * A re-driven chain (the finalize tick hands a `deleting` account out again; it re-runs from the
 * lock) finds its open record, and each stage's `kept` starts again from nothing: kept rows stay
 * where they were, so the re-run counts them again, and the record keeps the last run's count rather
 * than the sum (B01-8g-1a). What a run changed — `deleted`, `redacted`, `severed`, and `erase`'s
 * `kept` (its legal holds, stamped once; {@link KEPT_BY_CHANGE}) — a re-run finds already done, so
 * those go on summing.
 */
export async function openDeletionRecord(
  ctx: MutationCtx,
  profile: Pick<Doc<'profiles'>, '_id' | 'deletionRequestedAt'>,
  now: number,
): Promise<Id<'deletionRecords'>> {
  const open = await openRecordOf(ctx, profile._id);
  if (open !== null) {
    if (open.stages.some((s) => s.kept !== undefined && !KEPT_BY_CHANGE.has(s.stage))) {
      await ctx.db.patch(open._id, { stages: open.stages.map(withoutKept) });
    }
    return open._id;
  }
  return await ctx.db.insert('deletionRecords', {
    profileId: profile._id,
    askedAt: profile.deletionRequestedAt ?? now,
    startedAt: now,
    stages: [],
  });
}

/**
 * Add one page of one stage to the account's open record; `done` when the stage has no more. A chain
 * started before records existed has none, and stays unrecorded (it reads as running with no stage).
 */
export async function recordDeletionStage(
  ctx: MutationCtx,
  profileId: Id<'profiles'>,
  stage: DeletionStage,
  page: DeletionStagePage,
  done: boolean,
  now: number,
): Promise<void> {
  const open = await openRecordOf(ctx, profileId);
  if (open === null) return;
  await ctx.db.patch(open._id, { stages: stagesWithPage(open.stages, stage, page, done, now) });
}

/**
 * Seal the record at the tombstone: finished, kept {@link DELETION_RECORD_KEEP_MS}, and **its pointer
 * to the account cleared** — after this nothing in it leads back to the person (D378).
 */
export async function sealDeletionRecord(
  ctx: MutationCtx,
  profileId: Id<'profiles'>,
  now: number,
): Promise<void> {
  const open = await openRecordOf(ctx, profileId);
  if (open === null) return;
  await ctx.db.patch(open._id, {
    profileId: undefined,
    finishedAt: now,
    keepUntil: now + DELETION_RECORD_KEEP_MS,
  });
}

/**
 * Delete sealed records past `keepUntil`, at most {@link DELETION_RECORDS_PRUNED_PER_TICK} (`gt(0)`:
 * the field is optional and the index not sparse, so an open record sorts first and must never match).
 */
export async function pruneDeletionRecords(ctx: MutationCtx, now: number): Promise<number> {
  const due = await ctx.db
    .query('deletionRecords')
    .withIndex('by_keep_until', (q) => q.gt('keepUntil', 0).lt('keepUntil', now))
    .take(DELETION_RECORDS_PRUNED_PER_TICK);
  for (const row of due) await ctx.db.delete(row._id);
  return due.length;
}
