/**
 * **Machinery › People's own reads** (B01-8i, board 6.13), beside the family scaffold's
 * (`machineryFamily.ts`) and Health's one summary. Every read is small rows — People's light rows
 * (`peopleRows`), the `jobFailures` mirrors, one run row, never a profile (a profile can weigh a whole
 * document, its cached drive-time polygons) — but the person audit rows: an audit row's reason and
 * metadata are uncapped, so *Reset this week* reads them as a `lib/readBudget` {@link RangeWalk}
 * against one budget for the query, each charged what it weighs, and a scan the budget stopped is a
 * floor, as one past its cap is.
 *
 * - **`facts({ now })`** — the head's and the details' counts: who is suspended now and whose ends
 *   next (`peopleRows.by_suspended_until`, ≤ 51), whose suspension has run its course but whose stored
 *   status the sweep hasn't reset yet (the same index, ≤ 51), the rows older than a day
 *   (`by_refreshed_at`, ≤ 101), the drift repair's failing rows (`peopleDrift`, ≤ 51), and the Clerk
 *   check's state: its unfinished row (why, where, which try, and when the next is due) and its last
 *   run (its counts are its tally: no new read, the reconcile records counts only).
 * - **`resets({ now })`** — *Reset this week*: the sweep's history rows of the last seven days (the
 *   person audit rows, `moderationActions.by_target_type_time`, newest first, at most
 *   {@link PEOPLE_AUDIT_SCAN} read — an `unban` with no actor that says the suspension lapsed), each
 *   with the person's name and photo from their People row.
 * - **`parked({ now })`** — the sweep's parked resets: the `lapses` mirrors (`by_job_parked`, `gt(0)`:
 *   the field is optional and the index not sparse), each with its person's People row.
 *
 * **Who is named** (the founder's ruling for this page): people appear only on the suspension resets
 * — *Reset this week* and *Parked* — and only for a viewer who also holds `people.read` (every admin
 * does; the second gate keeps names off this page if Machinery ever opens wider). The Clerk check and
 * the rows drift are counts only. Every read is `machinery.read` (admin) and answers on the caller's
 * clock (core's `callerNow` with Machinery's slack), so a paced read re-runs only when asked again.
 */

import {
  callerNow,
  MACHINERY_READ_AHEAD_MS,
  MACHINERY_READ_SLACK_MS,
  PEOPLE_CLERK_RETRY_MS,
} from '@skating/core';
import { v } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import { type QueryCtx, query } from './_generated/server';
import { MAX_ATTEMPTS } from './lib/attempts';
import { hasCapability, requireCapability } from './lib/auth';
import { CLERK_UNFINISHED_KEY as RUN_KEY } from './lib/cronJobState';
import { OPEN_ENDED } from './lib/peopleRows';
import {
  CHARGED_QUERY_BUDGET,
  RangeWalk,
  ReadBudget,
  ROW_MAX,
  readAfterTie,
} from './lib/readBudget';

const DAY = 86_400_000;

/** Suspended People rows a read counts at most (one more read says *50+*). */
export const PEOPLE_SUSPENDED_CAP = 50;
/** Rows older than a day a read counts at most. */
export const PEOPLE_STALE_CAP = 100;
/** Person audit rows the resets read looks at, at most, newest first. */
export const PEOPLE_AUDIT_SCAN = 200;
/** Resets *Reset this week* lists at most. */
export const PEOPLE_RESETS_LISTED = 20;
/** Parked resets the parked read lists at most. */
export const PEOPLE_PARKED_LISTED = 50;
/** The window *Reset this week* reads: the last seven days. */
export const PEOPLE_RESETS_WINDOW_MS = 7 * DAY;

const JOB = 'reconcile clerk ban locks';

const nowArg = { now: v.optional(v.number()) };

/** The read's instant: the caller's clock within Machinery's slack (core's `callerNow`). */
const nowOf = (sent: number | undefined): number =>
  callerNow(sent, Date.now(), MACHINERY_READ_SLACK_MS, MACHINERY_READ_AHEAD_MS);

/** A count read with one past its cap. */
export type CappedCount = { n: number; capped: boolean };

const cappedOf = (read: number, cap: number): CappedCount => ({
  n: Math.min(read, cap),
  capped: read > cap,
});

// ── facts ───────────────────────────────────────────────────────────────────────────────────────

/** The Clerk check's unfinished row, as the page draws it (never Clerk's words, never a person). */
export type ClerkUnfinishedView = {
  /** Why: a `PeopleClerkCause`, `Unfinished` (a Convex error), `Capped` or `OverRepairCap`. */
  cause: string;
  /** Where: waiting on a retry, stopped, or stopped at a limit (`null`: a row from before scopes). */
  scope: 'retrying' | 'stopped' | 'limit' | null;
  /** The retry it waits on (1–3), or the tries it made before it stopped. */
  tries: number;
  /** When the trouble began, and when it last failed. */
  since: number;
  at: number;
  /** When the waiting retry is due (`retrying` only). */
  retryAt: number | null;
};

/** The Clerk check's last run (its counts are its tally), or `null` with none kept. */
export type ClerkRunView = {
  startedAt: number;
  finishedAt: number;
  outcome: Doc<'cronRuns'>['outcome'];
  counts: Record<string, number>;
  detail: string | null;
};

export type PeopleFactsView = {
  answeredAt: number;
  /** Suspended with an end still ahead (an open-ended one counted too). */
  suspended: CappedCount;
  /** The soonest end ahead, or `null` with none. */
  nextEndsAt: number | null;
  /** Run their course, the stored status not reset yet (the sweep's next tick, or parked). */
  lapsed: CappedCount;
  /** People rows not refreshed for a day or more: the drift repair's backlog. */
  stale: CappedCount;
  /** Rows whose refresh threw, waiting on the drift repair's next look. */
  driftFailing: CappedCount;
  clerk: { unfinished: ClerkUnfinishedView | null; lastRun: ClerkRunView | null };
};

/** The unfinished row as the page draws it (pure). */
export function clerkUnfinishedOf(row: Doc<'jobFailures'> | null): ClerkUnfinishedView | null {
  if (row === null) return null;
  const scope =
    row.scope === 'retrying' || row.scope === 'stopped' || row.scope === 'limit' ? row.scope : null;
  const delay = PEOPLE_CLERK_RETRY_MS[row.attempts - 1];
  return {
    cause: row.errorClass,
    scope,
    tries: row.attempts,
    since: row.firstFailedAt,
    at: row.lastFailedAt,
    retryAt: scope === 'retrying' && delay !== undefined ? row.lastFailedAt + delay : null,
  };
}

export const facts = query({
  args: nowArg,
  handler: async (ctx, args): Promise<PeopleFactsView> => {
    await requireCapability(ctx, 'machinery.read');
    const now = nowOf(args.now);
    const ahead = await ctx.db
      .query('peopleRows')
      .withIndex('by_suspended_until', (q) => q.gt('suspendedUntil', now))
      .take(PEOPLE_SUSPENDED_CAP + 1);
    const next = ahead.find((r) => r.suspendedUntil < OPEN_ENDED);
    // `suspendedUntil` is 0 on every row not suspended: the range starts above it.
    const lapsed = await ctx.db
      .query('peopleRows')
      .withIndex('by_suspended_until', (q) => q.gt('suspendedUntil', 0).lte('suspendedUntil', now))
      .take(PEOPLE_SUSPENDED_CAP + 1);
    const stale = await ctx.db
      .query('peopleRows')
      .withIndex('by_refreshed_at', (q) => q.lt('refreshedAt', now - DAY))
      .take(PEOPLE_STALE_CAP + 1);
    const failing = await ctx.db
      .query('jobFailures')
      .withIndex('by_job_parked', (q) => q.eq('job', 'peopleDrift'))
      .take(PEOPLE_SUSPENDED_CAP + 1);
    const unfinished = await ctx.db
      .query('jobFailures')
      .withIndex('by_job_key', (q) => q.eq('job', 'clerkMirror').eq('key', RUN_KEY))
      .first();
    const run = await ctx.db
      .query('cronRuns')
      .withIndex('by_job_started', (q) => q.eq('job', JOB))
      .order('desc')
      .first();
    return {
      answeredAt: now,
      suspended: cappedOf(ahead.length, PEOPLE_SUSPENDED_CAP),
      nextEndsAt: next?.suspendedUntil ?? null,
      lapsed: cappedOf(lapsed.length, PEOPLE_SUSPENDED_CAP),
      stale: cappedOf(stale.length, PEOPLE_STALE_CAP),
      driftFailing: cappedOf(failing.length, PEOPLE_SUSPENDED_CAP),
      clerk: {
        unfinished: clerkUnfinishedOf(unfinished),
        lastRun:
          run === null
            ? null
            : {
                startedAt: run.startedAt,
                finishedAt: run.finishedAt,
                outcome: run.outcome,
                counts: run.counts ?? {},
                detail: run.detail ?? null,
              },
      },
    };
  },
});

// ── The people the resets name ──────────────────────────────────────────────────────────────────

/** A person as the resets draw them: their name and photo, or nothing for a viewer who can't see. */
export type PeoplePersonView = {
  /** `null` for a viewer without `people.read`, or a key that names no profile. */
  userId: Id<'profiles'> | null;
  /** Their name, handle and photo from their People row; `null` unseen or the row gone. */
  name: string | null;
  handle: string | null;
  imageUrl: string | null;
};

/** A person's view from their People row (pure): nothing at all for a viewer who can't see people. */
export function personViewOf(
  userId: Id<'profiles'> | null,
  row: Pick<Doc<'peopleRows'>, 'displayName' | 'username' | 'profileImageUrl'> | null,
  seesPeople: boolean,
): PeoplePersonView {
  if (!seesPeople || userId === null) {
    return { userId: null, name: null, handle: null, imageUrl: null };
  }
  return {
    userId,
    name: row?.displayName ?? null,
    handle: row === null ? null : row.username,
    imageUrl: row?.profileImageUrl ?? null,
  };
}

const rowOf = (ctx: QueryCtx, userId: Id<'profiles'>) =>
  ctx.db
    .query('peopleRows')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .first();

// ── resets ──────────────────────────────────────────────────────────────────────────────────────

export type PeopleResetView = PeoplePersonView & {
  /** The history row's id: the list's key. */
  key: string;
  /** When the suspension was to end, from the history row's record of it. */
  suspendedUntil: number | null;
  /** When the sweep reset it. */
  resetAt: number;
};

export type PeopleResetsView = {
  answeredAt: number;
  seesPeople: boolean;
  /** The week's resets, to {@link PEOPLE_RESETS_LISTED}. */
  count: CappedCount;
  /** The week held more history rows than the read looks at: the count is a floor. */
  scanCapped: boolean;
  people: PeopleResetView[];
};

/**
 * Whether a history row is the sweep's reset (pure): an `unban` of a person, with no actor, that
 * records the suspension as having lapsed (`peopleJobs.lapseOne`).
 */
export function isLapseReset(
  row: Pick<Doc<'moderationActions'>, 'action' | 'actorId' | 'targetType' | 'metadata'>,
): boolean {
  const meta = row.metadata as { lapsed?: unknown } | undefined;
  return (
    row.action === 'unban' &&
    row.actorId === undefined &&
    row.targetType === 'user' &&
    meta?.lapsed === true
  );
}

export const resets = query({
  args: nowArg,
  handler: async (ctx, args): Promise<PeopleResetsView> => {
    const viewer = await requireCapability(ctx, 'machinery.read');
    const seesPeople = hasCapability(viewer, 'people.read');
    const now = nowOf(args.now);
    const since = now - PEOPLE_RESETS_WINDOW_MS;
    // The listed people's rows, read after the scan, are held back from its budget (each small).
    const budget = new ReadBudget(CHARGED_QUERY_BUDGET - PEOPLE_RESETS_LISTED * ROW_MAX.personRow);
    const audit = () => ctx.db.query('moderationActions');
    // Newest first; a row after `last` is older, or as old and created before it.
    const scan = new RangeWalk<Doc<'moderationActions'>>(
      'moderationAction',
      PEOPLE_AUDIT_SCAN + 1,
      (last, n) =>
        readAfterTie(
          n,
          last,
          () =>
            audit()
              .withIndex('by_target_type_time', (q) =>
                q.eq('targetType', 'user').gt('createdAt', since),
              )
              .order('desc'),
          (l) =>
            audit()
              .withIndex('by_target_type_time', (q) =>
                q
                  .eq('targetType', 'user')
                  .eq('createdAt', l.createdAt)
                  .lt('_creationTime', l._creationTime),
              )
              .order('desc'),
          (l) =>
            audit()
              .withIndex('by_target_type_time', (q) =>
                q.eq('targetType', 'user').gt('createdAt', since).lt('createdAt', l.createdAt),
              )
              .order('desc'),
        ),
    );
    await scan.first(budget);
    await scan.drain(budget);
    const rows = scan.rows;
    const scanCapped = scan.counted(PEOPLE_AUDIT_SCAN).capped;
    const found = rows.slice(0, PEOPLE_AUDIT_SCAN).filter(isLapseReset);
    const people: PeopleResetView[] = [];
    for (const row of found.slice(0, PEOPLE_RESETS_LISTED)) {
      const userId = ctx.db.normalizeId('profiles', row.targetId);
      const person = seesPeople && userId !== null ? await rowOf(ctx, userId) : null;
      const prev = (row.metadata as { prev?: { suspendedUntil?: unknown } } | undefined)?.prev;
      people.push({
        key: row._id,
        ...personViewOf(userId, person, seesPeople),
        suspendedUntil: typeof prev?.suspendedUntil === 'number' ? prev.suspendedUntil : null,
        resetAt: row.createdAt,
      });
    }
    return {
      answeredAt: now,
      seesPeople,
      count: cappedOf(found.length, PEOPLE_RESETS_LISTED),
      scanCapped,
      people,
    };
  },
});

// ── parked ──────────────────────────────────────────────────────────────────────────────────────

export type PeopleParkedView = PeoplePersonView & {
  /**
   * The mirror row's own id: the list's key. Never the mirror's `key` (the profile's id), which would
   * carry the person past the `people.read` gate that nulls `userId`.
   */
  key: string;
  /** When the suspension ended, from the person's People row (`null`: unseen, or the row gone). */
  suspendedUntil: number | null;
  tries: number;
  errorClass: string;
  /** When it first failed, when it was parked, and when the daily retry last tried it. */
  firstFailedAt: number;
  parkedAt: number;
  retriedAt: number | null;
};

export type PeopleParkedListView = {
  answeredAt: number;
  seesPeople: boolean;
  count: CappedCount;
  /** The tries a reset gets before it parks (`lib/attempts`' `MAX_ATTEMPTS`): the table's *3 / 3*. */
  maxTries: number;
  people: PeopleParkedView[];
};

export const parked = query({
  args: nowArg,
  handler: async (ctx, args): Promise<PeopleParkedListView> => {
    const viewer = await requireCapability(ctx, 'machinery.read');
    const seesPeople = hasCapability(viewer, 'people.read');
    const now = nowOf(args.now);
    const rows = await ctx.db
      .query('jobFailures')
      .withIndex('by_job_parked', (q) => q.eq('job', 'lapses').gt('parkedAt', 0))
      .take(PEOPLE_PARKED_LISTED + 1);
    const people: PeopleParkedView[] = [];
    for (const row of rows.slice(0, PEOPLE_PARKED_LISTED)) {
      const userId = ctx.db.normalizeId('profiles', row.key);
      const person = seesPeople && userId !== null ? await rowOf(ctx, userId) : null;
      const until = person?.suspendedUntil;
      people.push({
        key: row._id,
        ...personViewOf(userId, person, seesPeople),
        suspendedUntil: until !== undefined && until > 0 && until < OPEN_ENDED ? until : null,
        tries: row.attempts,
        errorClass: row.errorClass,
        firstFailedAt: row.firstFailedAt,
        parkedAt: row.parkedAt ?? row.lastFailedAt,
        retriedAt: row.retriedAt ?? null,
      });
    }
    return {
      answeredAt: now,
      seesPeople,
      count: cappedOf(rows.length, PEOPLE_PARKED_LISTED),
      maxTries: MAX_ATTEMPTS,
      people,
    };
  },
});
