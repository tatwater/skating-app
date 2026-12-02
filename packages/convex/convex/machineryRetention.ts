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
 * Both answer on the caller's clock (core's `callerNow` with Machinery's slack, as
 * `machineryHealth.summary` does), so a paced read re-runs only when the caller asks again.
 */

import {
  callerNow,
  DELETION_GRACE_MS,
  DELETION_RECORD_KEEP_MS,
  type DeletionStage,
  type DeletionStageRecord,
  MACHINERY_READ_AHEAD_MS,
  MACHINERY_READ_SLACK_MS,
  type RetentionJob,
  seasonOf,
} from '@skating/core';
import { v } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import { type QueryCtx, query } from './_generated/server';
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
  /** The chain's lock (its record's start), or `null` for a chain begun before records existed. */
  startedAt: number | null;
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

/** The read's instant: the caller's clock within Machinery's slack (core's `callerNow`). */
const nowOf = (sent: number | undefined): number =>
  callerNow(sent, Date.now(), MACHINERY_READ_SLACK_MS, MACHINERY_READ_AHEAD_MS);

/** `rows` read with one past `cap`, as a count. */
function cappedOf(read: number, cap: number): CappedCount {
  return { n: Math.min(read, cap), capped: read > cap };
}

export const waiting = query({
  args: nowArg,
  handler: async (ctx, args): Promise<RetentionWaitingView> => {
    await requireCapability(ctx, 'machinery.read');
    const now = nowOf(args.now);
    // Expired export bundles: `expiresAt` is required, so the range has no undefined front.
    const exports = await ctx.db
      .query('dataExports')
      .withIndex('by_expires_at', (q) => q.lt('expiresAt', now))
      .take(RETENTION_WAITING_CAP + 1);
    // Removed photos whose purge is due: `purgeAt` is optional, so `gt(0)` keeps every photo without
    // a clock (sorted first) out of the range.
    const removed = await ctx.db
      .query('photos')
      .withIndex('by_purge_at', (q) => q.gt('purgeAt', 0).lte('purgeAt', now))
      .take(RETENTION_WAITING_CAP + 1);
    // Departed accounts not yet swept this season: the sweep's own range (a never-swept tombstone's
    // absent field sorts first, inside `lt(season)` on purpose).
    const departed = await ctx.db
      .query('profiles')
      .withIndex('by_status_photos_expired', (q) =>
        q.eq('status', 'deleted').lt('photosExpiredForSeason', seasonOf(now)),
      )
      .take(RETENTION_DEPARTED_CAP + 1);
    return {
      answeredAt: now,
      waiting: {
        'sweep expired exports': cappedOf(exports.length, RETENTION_WAITING_CAP),
        'purge removed photos': cappedOf(removed.length, RETENTION_WAITING_CAP),
        'expire departed skaters photos': cappedOf(departed.length, RETENTION_DEPARTED_CAP),
      },
    };
  },
});

/** What the deletions read gathers, before it decides what the viewer may see. */
export type DeletionsFacts = {
  now: number;
  /**
   * Accounts that asked, oldest first, from `by_deletion_requested_at` in two ranges — those past
   * their 30 days and those inside them — each read one past {@link RETENTION_DELETIONS_LISTED}, so
   * the running chains (always the oldest asks) can't crowd the waiting out of the read.
   */
  requested: readonly Pick<
    Doc<'profiles'>,
    '_id' | 'username' | 'status' | 'deletionRequestedAt'
  >[];
  /** A range of `requested` came back full: there may be more asks than were read. */
  requestedFull: boolean;
  /** People's stored *Leaving* count (asked, not finalized: waiting and running), when kept. */
  leaving: number | null;
  /** `by_status` `deleting`, one past the listed cap, each with its record when it has one. */
  running: readonly {
    profile: Pick<Doc<'profiles'>, '_id' | 'username' | 'deletionRequestedAt'>;
    record: Pick<Doc<'deletionRecords'>, 'askedAt' | 'startedAt' | 'stages'> | null;
  }[];
  /** `jobFailures` `finalizeDeletions` rows read, one past the cap. */
  overdue: number;
  /** Sealed in the last 30 days, newest first, one past the listed cap. */
  finalized: readonly Doc<'deletionRecords'>[];
};

/**
 * **The deletions view from what was read** (pure): handles only when `seesPeople` (read live from
 * the account, `@handle`), and never on a finalized chain, whose record holds no person at all.
 */
export function deletionsViewOf(
  facts: DeletionsFacts,
  seesPeople: boolean,
): RetentionDeletionsView {
  const cap = RETENTION_DELETIONS_LISTED;
  const handleOf = (p: Pick<Doc<'profiles'>, 'username'>) => (seesPeople ? `@${p.username}` : null);
  const runningCount = cappedOf(facts.running.length, cap);
  const running: DeletionRunningView[] = facts.running.slice(0, cap).map(({ profile, record }) => {
    const askedAt = record?.askedAt ?? profile.deletionRequestedAt ?? 0;
    return {
      profileId: profile._id,
      handle: handleOf(profile),
      askedAt,
      dueAt: askedAt + DELETION_GRACE_MS,
      startedAt: record?.startedAt ?? null,
      stage: record?.stages.at(-1)?.stage ?? null,
    };
  });
  // Waiting: asked, and their chain not begun (a `deleting` account is running, listed above).
  const waitingRows = facts.requested.filter(
    (p) => p.status !== 'deleting' && p.status !== 'deleted' && p.deletionRequestedAt !== undefined,
  );
  const people: DeletionPersonView[] = waitingRows.slice(0, cap).map((p) => {
    const askedAt = p.deletionRequestedAt as number;
    return { profileId: p._id, handle: handleOf(p), askedAt, dueAt: askedAt + DELETION_GRACE_MS };
  });
  // Both ranges read to their end: the count is exact. Past them, People's stored *Leaving* tally
  // less the running accounts says it, when both are whole.
  const waitingCount: CappedCount = !facts.requestedFull
    ? { n: waitingRows.length, capped: false }
    : facts.leaving !== null && !runningCount.capped
      ? { n: Math.max(facts.leaving - runningCount.n, waitingRows.length), capped: false }
      : { n: waitingRows.length, capped: true };
  const first = people[0];
  return {
    answeredAt: facts.now,
    seesPeople,
    waiting: {
      count: waitingCount,
      firstDueAt: first === undefined ? null : first.dueAt,
      people,
    },
    running: { count: runningCount, people: running },
    overdue: cappedOf(facts.overdue, RETENTION_WAITING_CAP),
    finalized: {
      count: cappedOf(facts.finalized.length, cap),
      records: facts.finalized.slice(0, cap).map(finalizedViewOf),
    },
  };
}

/** A sealed record as the page draws it: its dates and stages, never a pointer to anyone. */
function finalizedViewOf(rec: Doc<'deletionRecords'>): DeletionFinalizedView {
  return {
    recordId: rec._id,
    askedAt: rec.askedAt,
    startedAt: rec.startedAt,
    finishedAt: rec.finishedAt ?? rec.startedAt,
    stages: rec.stages.map((s) => ({ ...s })),
  };
}

/** The facts behind {@link deletionsViewOf}: six bounded ranges and a point read a running chain. */
async function deletionsFactsOf(ctx: QueryCtx, now: number): Promise<DeletionsFacts> {
  const cap = RETENTION_DELETIONS_LISTED;
  // `gt(0)`: the field is optional and the index not sparse — every account that never asked sorts
  // first and must never be read as waiting. Past due first (a running chain's, or one the next
  // finalize lap starts), then inside the 30 days: two ranges, so a page of running chains at the
  // front can't hide everyone still waiting behind them.
  const dueBy = now - DELETION_GRACE_MS;
  const pastDue = await ctx.db
    .query('profiles')
    .withIndex('by_deletion_requested_at', (q) =>
      q.gt('deletionRequestedAt', 0).lte('deletionRequestedAt', dueBy),
    )
    .take(cap + 1);
  const inside = await ctx.db
    .query('profiles')
    .withIndex('by_deletion_requested_at', (q) => q.gt('deletionRequestedAt', dueBy))
    .take(cap + 1);
  const requested = [...pastDue, ...inside];
  const requestedFull = pastDue.length > cap || inside.length > cap;
  const leavingRow = await ctx.db
    .query('peopleCounts')
    .withIndex('by_key', (q) => q.eq('key', 'leaving'))
    .first();
  const deleting = await ctx.db
    .query('profiles')
    .withIndex('by_status', (q) => q.eq('status', 'deleting'))
    .take(cap + 1);
  const running: DeletionsFacts['running'][number][] = [];
  for (const [i, profile] of deleting.entries()) {
    const record =
      i < cap
        ? await ctx.db
            .query('deletionRecords')
            .withIndex('by_profile', (q) => q.eq('profileId', profile._id))
            .first()
        : null;
    running.push({ profile, record });
  }
  const overdue = await ctx.db
    .query('jobFailures')
    .withIndex('by_job_key', (q) => q.eq('job', 'finalizeDeletions'))
    .take(RETENTION_WAITING_CAP + 1);
  const finalized = await ctx.db
    .query('deletionRecords')
    .withIndex('by_finished', (q) => q.gt('finishedAt', now - DELETION_RECORD_KEEP_MS))
    .order('desc')
    .take(cap + 1);
  return {
    now,
    requested,
    requestedFull,
    leaving: leavingRow?.count ?? null,
    running,
    overdue: overdue.length,
    finalized,
  };
}

export const deletions = query({
  args: nowArg,
  handler: async (ctx, args): Promise<RetentionDeletionsView> => {
    const viewer = await requireCapability(ctx, 'machinery.read');
    const seesPeople = hasCapability(viewer, 'people.read');
    return deletionsViewOf(await deletionsFactsOf(ctx, nowOf(args.now)), seesPeople);
  },
});
