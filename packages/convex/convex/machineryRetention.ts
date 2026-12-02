/**
 * **Machinery › Retention's own reads** (B01-8g-1, D402, D403), beside the family scaffold's
 * (`machineryFamily.ts`) and Health's one summary.
 *
 * - **`waiting({ now })`** — what each cron has waiting, where a bounded read can say: expired exports
 *   due (`dataExports.by_expires_at`, `lt(now)`, ≤ 101), removed photos due (`photos.by_purge_at`,
 *   `gt(0).lte(now)`, ≤ 101), departed accounts not yet swept this season
 *   (`profiles.by_status_photos_expired`, ≤ 26). Every other cron's backlog is its last run's
 *   (`more`), never a read of the heavy rows (a weather cache row is kilobytes). Paced at ten minutes.
 * - **`deletions({ now })`** — *Account deletions* as the founder ruled it (R2, D403): the people
 *   waiting out their 30 days (handle, asked, due), those whose chain is running (handle, the stage
 *   reached), the overdue count (`jobFailures` `finalizeDeletions`), and the chains finalized in the
 *   last 30 days (`deletionRecords`, sealed: dates and counts, no person). Paced at ten minutes.
 *
 * **Who sees a handle.** Both reads are `machinery.read` (admin). A handle is drawn only when the
 * viewer also holds `people.read` (every admin does; the second gate keeps handles off this page if
 * Machinery ever opens to moderators), and only while the account isn't finalized: the handle is read
 * live from the profile, never stored (`deletionRecords` holds none). The People link (*Leaving →*)
 * is drawn on the same `people.read`.
 *
 * S-B builds the bodies and their tests; the seams land the shapes and the gates.
 */

import type { DeletionStage, DeletionStageRecord, RetentionJob } from '@skating/core';
import { v } from 'convex/values';
import type { Id } from './_generated/dataModel';
import { query } from './_generated/server';
import { hasCapability, requireCapability } from './lib/auth';

/** Waiting rows a read counts at most, plus one to say *100+*. */
export const RETENTION_WAITING_CAP = 100;
/** Departed accounts the waiting read counts at most (one `sweepDepartedPhotos` page). */
export const RETENTION_DEPARTED_CAP = 25;
/** People the deletions read lists per state at most (pending, running); the rest are counted. */
export const RETENTION_DELETIONS_LISTED = 50;

/** A count read with one past its cap. */
export type CappedCount = { n: number; capped: boolean };

export type RetentionWaitingView = {
  answeredAt: number;
  /** Per cron a bounded read can count; a cron absent here has no cheap count. */
  waiting: Partial<Record<RetentionJob, CappedCount>>;
};

/** A person in the deletion window or mid-chain: a handle only for a viewer with `people.read`. */
export type DeletionPersonView = {
  profileId: Id<'profiles'>;
  /** `@handle`; `null` when the viewer may not see it. */
  handle: string | null;
  askedAt: number;
  /** `askedAt` + 30 days. */
  dueAt: number;
};

export type DeletionRunningView = DeletionPersonView & {
  startedAt: number;
  /** The stage the chain has reached (its record's last), or `null` with no record yet. */
  stage: DeletionStage | null;
};

/** A finalized chain: no person, ever (D403). */
export type DeletionFinalizedView = {
  recordId: Id<'deletionRecords'>;
  askedAt: number;
  startedAt: number;
  finishedAt: number;
  stages: DeletionStageRecord[];
};

export type RetentionDeletionsView = {
  answeredAt: number;
  /** Whether the viewer may see handles and the People link (`people.read`). */
  seesPeople: boolean;
  waiting: { count: CappedCount; firstDueAt: number | null; people: DeletionPersonView[] };
  running: { count: CappedCount; people: DeletionRunningView[] };
  /** More than a day past due and not finalized (`jobFailures` `finalizeDeletions`). */
  overdue: CappedCount;
  /** Sealed in the last 30 days, newest first. */
  finalized: { count: CappedCount; records: DeletionFinalizedView[] };
};

const nowArg = { now: v.optional(v.number()) };

export const waiting = query({
  args: nowArg,
  handler: async (ctx, args): Promise<RetentionWaitingView> => {
    await requireCapability(ctx, 'machinery.read');
    // S-B: the reads named above, on the caller's clock (core's `callerNow` with Machinery's slack).
    return { answeredAt: args.now ?? Date.now(), waiting: {} };
  },
});

export const deletions = query({
  args: nowArg,
  handler: async (ctx, args): Promise<RetentionDeletionsView> => {
    const viewer = await requireCapability(ctx, 'machinery.read');
    const seesPeople = hasCapability(viewer, 'people.read');
    // S-B: pending from `profiles.by_deletion_requested_at` (`gt(0)`, ≤ RETENTION_DELETIONS_LISTED + 1)
    // and `peopleCounts` `leaving`; running from `profiles.by_status` `eq('deleting')` with each one's
    // record (`deletionRecords.by_profile`); overdue from `jobFailures` `finalizeDeletions`; finalized
    // from `deletionRecords.by_finished` (`gt(now − 30 days)`). Handles only when `seesPeople`.
    const none = { n: 0, capped: false };
    return {
      answeredAt: args.now ?? Date.now(),
      seesPeople,
      waiting: { count: none, firstDueAt: null, people: [] },
      running: { count: none, people: [] },
      overdue: none,
      finalized: { count: none, records: [] },
    };
  },
});
