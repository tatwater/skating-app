/**
 * **Machinery › Privacy's own reads** (B01-8i, board 6.11), beside the family scaffold's
 * (`machineryFamily.ts`), Health's one summary and the erasure's parked list (`erasure.parked`, read
 * by the page as it is). Counts, kinds, short ids and times only — **never a person's name or handle**
 * (the founder's ruling for this page); an uploader is an id.
 *
 * - **`head({ now })`** — per erasable kind, what is waiting out its 30 days (`eraseAt` after now) and
 *   what is due now (`gt(0).lte(now)`: the index is on an optional field, so the lower bound keeps
 *   every item without a clock out), each capped, and when the next falls due; the consent record's
 *   due purges and its first purge, and the terms readings past their 30 days.
 * - **`settlements({ now })`** — the photo settlements owed: each uploader's place in the queue (its
 *   step, the photos it is working through, its tries, since when), parked or not, capped.
 *
 * **Held back** (Ma284, D463): per kind, the withdrawn items a decision or an open flag keeps from
 * their erasure — their clock is cleared, so the count reads the small rows the clock's writer keeps
 * beside it (`erasureHolds`, `lib/eraseClock`), one range a kind a hold can keep back; a flag or a
 * request is never held back and reads 0 unread. Until the rows' backfill has run to its end
 * (`erasureHolds:backfill`, its one row's `done`) the rows of what was held before them may be
 * missing, so `held` is `null` — the page says it isn't counted yet — never a number short of the
 * truth.
 *
 * **The bounds.** Each range is counted to a cap and one past it (*N+*). The kinds whose rows are small
 * (a comment, a flag, an access alert) are counted to {@link PRIVACY_COUNT_CAP}; the four whose rows
 * can be large (a Report, a Post, a hazard, a request) to {@link PRIVACY_HEAVY_CAP}. A row count is not
 * a byte bound, though: a withdrawn request keeps its catalog polygon, and 26 of them near a MiB each
 * would pass the 16 MiB a query may read on their own. So `head` reads every range as a
 * `lib/readBudget` {@link RangeWalk} against one budget for the whole query
 * ({@link CHARGED_QUERY_BUDGET}: 11 MiB, the caller's profile already read), each chunk's worst case
 * reserved before it is read and its rows then charged what they weigh, and in an order no kind can
 * starve another by:
 *
 * 1. **every range's first row** — which the plan has room for even at the document limit each
 *    ({@link PRIVACY_FIRST_ROWS_WORST}, ~10 MiB): so no range ever reads as empty for want of budget,
 *    and each kind's next due is always its own;
 * 2. **the small-rowed ranges to their caps**, the consent purge's, the terms readings' and the
 *    held-back rows' with them;
 * 3. **the large-rowed ranges a row at a time in turn** (`inTurn`), with what is left.
 *
 * A range the budget stopped is capped, a floor (*N+*, with N at least its first row), as a range past
 * its cap is; the page draws both alike. The worst the query reads is the budget and the caller's
 * profile, 12 MiB. The queue's rows hold at most a chunk of photo ids each. Both reads take
 * Machinery's ten-minute clock (core's `callerNow`) and are paced on the web.
 */

import { callerNow, MACHINERY_READ_AHEAD_MS, MACHINERY_READ_SLACK_MS } from '@skating/core';
import { v } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import { type QueryCtx, query } from './_generated/server';
import { READING_TTL_MS } from './consent';
import { runRowOf } from './erasureHolds';
import { MAX_ATTEMPTS } from './lib/attempts';
import { requireCapability } from './lib/auth';
import { ERASABLE, type Erasable, HOLDABLE, type Holdable, isHoldable } from './lib/eraseClock';
import {
  CHARGED_QUERY_BUDGET,
  inTurn,
  RangeWalk,
  ReadBudget,
  ROW_MAX,
  readAfterTie,
} from './lib/readBudget';

/** Rows a range of a small-rowed kind counts at most, plus one to say *100+*. */
export const PRIVACY_COUNT_CAP = 100;
/** Rows a range of a kind whose rows can be large counts at most, plus one. */
export const PRIVACY_HEAVY_CAP = 25;
/** Owed uploaders the settlements read lists at most, in each of its two ranges. */
export const PRIVACY_OWED_LISTED = 25;

/** A count read with one past its cap. */
export type CappedCount = { n: number; capped: boolean };

/** The kinds in the page's order (*By kind*), each with its cap. */
export const PRIVACY_KINDS: readonly { kind: Erasable; cap: number }[] = [
  { kind: 'report', cap: PRIVACY_HEAVY_CAP },
  { kind: 'post', cap: PRIVACY_HEAVY_CAP },
  { kind: 'comment', cap: PRIVACY_COUNT_CAP },
  { kind: 'hazard', cap: PRIVACY_HEAVY_CAP },
  { kind: 'contentFlag', cap: PRIVACY_COUNT_CAP },
  { kind: 'waterBodyRequest', cap: PRIVACY_HEAVY_CAP },
  { kind: 'accessAlert', cap: PRIVACY_COUNT_CAP },
];

export type PrivacyKindView = {
  kind: Erasable;
  /** Withdrawn, on the clock, not yet due. */
  waiting: CappedCount;
  /** Due now: the next hourly run takes them, unless a hold is found at the moment of erasure. */
  due: CappedCount;
  /** When the first waiting item falls due, or `null` with none waiting. */
  nextDueAt: number | null;
  /**
   * Withdrawn, its clock stopped by a decision or an open flag — `null` until the held-back rows'
   * backfill has finished (not counted yet). Always 0 for a kind nothing can hold (a flag, a request).
   */
  held: CappedCount | null;
};

export type PrivacyHeadView = {
  answeredAt: number;
  kinds: PrivacyKindView[];
  /** The kinds summed (capped when any kind is). */
  waiting: CappedCount;
  due: CappedCount;
  /** The kinds' held back, summed; `null` while not counted yet. */
  held: CappedCount | null;
  /** The earliest of the kinds' next dues. */
  firstDueAt: number | null;
  consent: {
    /** Severed records whose six years are up (the purge's range). */
    due: CappedCount;
    /** The earliest purge on any record, due or not; `null` with none severed. */
    firstPurgeAt: number | null;
    /** Terms readings opened more than 30 days ago (the prune's range). */
    readingsDue: CappedCount;
  };
};

export type OwedSettlementView = {
  uploaderId: Id<'profiles'>;
  phase: Doc<'photoSettlementQueue'>['phase'];
  /**
   * The photos the settlement is working through, in its reports and hazards steps; `null` in `take`
   * (its debts not read yet) and `clear` (done with them), where the row holds none to count.
   */
  photos: number | null;
  attempts: number;
  maxAttempts: number;
  /** When they were first owed a settlement (their place's creation). */
  since: number;
  /** When it parked (or was last tried, once parked); `null` while it moves. */
  parkedAt: number | null;
};

export type PrivacySettlementsView = {
  answeredAt: number;
  /** Moving, then parked, each oldest first; at most {@link PRIVACY_OWED_LISTED} of each. */
  owed: OwedSettlementView[];
  moving: CappedCount;
  parked: CappedCount;
};

const nowArg = { now: v.optional(v.number()) };

/** The read's instant: the caller's clock within Machinery's slack (core's `callerNow`). */
const nowOf = (sent: number | undefined): number =>
  callerNow(sent, Date.now(), MACHINERY_READ_SLACK_MS, MACHINERY_READ_AHEAD_MS);

/** `read` rows of a range taken with one past `cap`, as a count. */
export function cappedOf(read: number, cap: number): CappedCount {
  return { n: Math.min(read, cap), capped: read > cap };
}

/** Counts summed: capped when any is. */
export function sumCapped(counts: readonly CappedCount[]): CappedCount {
  return {
    n: counts.reduce((n, c) => n + c.n, 0),
    capped: counts.some((c) => c.capped),
  };
}

/**
 * What `head`'s first rows weigh at worst: each kind's two ranges, the consent purge's range and its
 * first purge, the terms readings' range, the held-back backfill's row and each holdable kind's
 * held-back range. Under {@link CHARGED_QUERY_BUDGET}, so the first pass never throws (a test holds
 * it).
 */
export const PRIVACY_FIRST_ROWS_WORST =
  PRIVACY_KINDS.reduce((sum, { kind }) => sum + 2 * ROW_MAX[kind], 0) +
  2 * ROW_MAX.consentRecord +
  ROW_MAX.termsReading +
  ROW_MAX.small +
  HOLDABLE.length * ROW_MAX.erasureHold;

/** One holdable kind's held-back rows, as a walk (`targetId` is unique within a kind). */
function heldWalk(ctx: QueryCtx, kind: Holdable) {
  const rows = () => ctx.db.query('erasureHolds');
  return new RangeWalk<Doc<'erasureHolds'>>('erasureHold', PRIVACY_COUNT_CAP + 1, (last, n) =>
    (last === undefined
      ? rows().withIndex('by_target', (q) => q.eq('targetType', kind))
      : rows().withIndex('by_target', (q) => q.eq('targetType', kind).gt('targetId', last.targetId))
    ).take(n),
  );
}

/** An erasable row, typed as one table: every erasable table has the same `by_erase_at`. */
type Clocked = Doc<'reports'>;
/** A row's clock, set on every row in either range. */
const clockOf = (row: Clocked): number => row.eraseAt ?? 0;

/** One kind's two clock ranges, as walks: waiting (after now), then due. */
function kindWalks(ctx: QueryCtx, kind: Erasable, cap: number, now: number) {
  const table = ERASABLE[kind] as 'reports';
  const byClock = () => ctx.db.query(table);
  // The tie on one clock, created after the last row: one withdrawal stamps its items alike.
  const tied = (last: Clocked) =>
    byClock().withIndex('by_erase_at', (q) =>
      q.eq('eraseAt', last.eraseAt).gt('_creationTime', last._creationTime),
    );
  // Not yet due: after now. `eraseAt` is optional, but a range above a number never holds the
  // missing value (it sorts first).
  const waiting = new RangeWalk<Clocked>(kind, cap + 1, (last, n) =>
    readAfterTie(
      n,
      last,
      () => byClock().withIndex('by_erase_at', (q) => q.gt('eraseAt', now)),
      tied,
      (l) => byClock().withIndex('by_erase_at', (q) => q.gt('eraseAt', clockOf(l))),
    ),
  );
  // Due: the sweep's own range, bounded below (the index is not sparse).
  const due = new RangeWalk<Clocked>(kind, cap + 1, (last, n) =>
    readAfterTie(
      n,
      last,
      () => byClock().withIndex('by_erase_at', (q) => q.gt('eraseAt', 0).lte('eraseAt', now)),
      tied,
      (l) =>
        byClock().withIndex('by_erase_at', (q) => q.gt('eraseAt', clockOf(l)).lte('eraseAt', now)),
    ),
  );
  return { waiting, due };
}

export const head = query({
  args: nowArg,
  handler: async (ctx, args): Promise<PrivacyHeadView> => {
    await requireCapability(ctx, 'machinery.read');
    const now = nowOf(args.now);
    const budget = new ReadBudget(CHARGED_QUERY_BUDGET);
    // Held back is counted only once the backfill has filled in what was held before its rows.
    const counted = (await budget.one('small', () => runRowOf(ctx)))?.done === true;
    const walked = PRIVACY_KINDS.map(({ kind, cap }) => ({
      kind,
      cap,
      ...kindWalks(ctx, kind, cap, now),
      held: counted && isHoldable(kind) ? heldWalk(ctx, kind) : null,
    }));
    const consent = () => ctx.db.query('consentRecords');
    const purgeTied = (last: Doc<'consentRecords'>) =>
      consent().withIndex('by_purge', (q) =>
        q.eq('purgeAt', last.purgeAt).gt('_creationTime', last._creationTime),
      );
    // The purge's own range: `purgeAt >= 1`, never the live records' missing value.
    const purges = new RangeWalk<Doc<'consentRecords'>>(
      'consentRecord',
      PRIVACY_COUNT_CAP + 1,
      (last, n) =>
        readAfterTie(
          n,
          last,
          () => consent().withIndex('by_purge', (q) => q.gte('purgeAt', 1).lte('purgeAt', now)),
          purgeTied,
          (l) =>
            consent().withIndex('by_purge', (q) =>
              q.gt('purgeAt', l.purgeAt ?? 0).lte('purgeAt', now),
            ),
        ),
    );
    // The first purge, due or not: the due range's first row, or with none due the first after now.
    const later = new RangeWalk<Doc<'consentRecords'>>('consentRecord', 1, (_last, n) =>
      consent()
        .withIndex('by_purge', (q) => q.gt('purgeAt', now))
        .take(n),
    );
    const cutoff = now - READING_TTL_MS;
    const terms = () => ctx.db.query('termsReadings');
    const readings = new RangeWalk<Doc<'termsReadings'>>(
      'termsReading',
      PRIVACY_COUNT_CAP + 1,
      (last, n) =>
        readAfterTie(
          n,
          last,
          () => terms().withIndex('by_opened', (q) => q.lt('openedAt', cutoff)),
          (l) =>
            terms().withIndex('by_opened', (q) =>
              q.eq('openedAt', l.openedAt).gt('_creationTime', l._creationTime),
            ),
          (l) =>
            terms().withIndex('by_opened', (q) =>
              q.gt('openedAt', l.openedAt).lt('openedAt', cutoff),
            ),
        ),
    );
    const heavy = walked.filter((k) => k.cap === PRIVACY_HEAVY_CAP);
    const small = [
      ...walked.filter((k) => k.cap !== PRIVACY_HEAVY_CAP).flatMap((k) => [k.waiting, k.due]),
      purges,
      readings,
      // Every kind's held-back rows are small, a heavy kind's too.
      ...walked.flatMap((k) => (k.held === null ? [] : [k.held])),
    ];
    // 1. Every range's first row, which the plan holds room for (`PRIVACY_FIRST_ROWS_WORST`).
    for (const walk of small) await walk.first(budget);
    if (purges.rows.length === 0) await later.first(budget);
    for (const k of heavy) {
      await k.waiting.first(budget);
      await k.due.first(budget);
    }
    // 2. The small-rowed ranges to their caps; 3. the large-rowed ones a row at a time in turn.
    for (const walk of small) await walk.drain(budget);
    await inTurn(
      budget,
      heavy.flatMap((k) => [k.waiting, k.due]),
    );
    const kinds: PrivacyKindView[] = walked.map(({ kind, cap, waiting, due, held }) => ({
      kind,
      waiting: waiting.counted(cap),
      due: due.counted(cap),
      nextDueAt: waiting.rows[0]?.eraseAt ?? null,
      // Nothing holds a flag or a request: none, without a read.
      held: !counted
        ? null
        : held === null
          ? { n: 0, capped: false }
          : held.counted(PRIVACY_COUNT_CAP),
    }));
    const dues = kinds.flatMap((k) => (k.nextDueAt === null ? [] : [k.nextDueAt]));
    const firstPurge = purges.rows[0] ?? later.rows[0] ?? null;
    return {
      answeredAt: now,
      kinds,
      waiting: sumCapped(kinds.map((k) => k.waiting)),
      due: sumCapped(kinds.map((k) => k.due)),
      held: counted ? sumCapped(kinds.map((k) => k.held ?? { n: 0, capped: false })) : null,
      firstDueAt: dues.length === 0 ? null : Math.min(...dues),
      consent: {
        due: purges.counted(PRIVACY_COUNT_CAP),
        firstPurgeAt: firstPurge?.purgeAt ?? null,
        readingsDue: readings.counted(PRIVACY_COUNT_CAP),
      },
    };
  },
});

function owedOf(row: Doc<'photoSettlementQueue'>): OwedSettlementView {
  return {
    uploaderId: row.uploaderId,
    phase: row.phase,
    // Only the reports and hazards steps hold the photos they are working through: `take` hasn't read
    // its debts yet, and `clear` has finished with them (`erasure.settleStep`) — unknown, never 0.
    photos: row.phase === 'reports' || row.phase === 'hazards' ? (row.photoIds?.length ?? 0) : null,
    attempts: row.attempts ?? 0,
    maxAttempts: MAX_ATTEMPTS,
    since: row._creationTime,
    parkedAt: row.parkedAt ?? null,
  };
}

export const settlements = query({
  args: nowArg,
  handler: async (ctx, args): Promise<PrivacySettlementsView> => {
    await requireCapability(ctx, 'machinery.read');
    const now = nowOf(args.now);
    // Moving: not parked (`eq(undefined)`: an exact match, never a range over the missing value).
    const moving = await ctx.db
      .query('photoSettlementQueue')
      .withIndex('by_parked_queued', (q) => q.eq('parkedAt', undefined))
      .take(PRIVACY_OWED_LISTED + 1);
    // Parked: bounded below, the field being optional.
    const parked = await ctx.db
      .query('photoSettlementQueue')
      .withIndex('by_parked_queued', (q) => q.gt('parkedAt', 0))
      .take(PRIVACY_OWED_LISTED + 1);
    // Oldest owed first within each: the queue orders by turn, the page by when they were owed.
    const oldest = (a: Doc<'photoSettlementQueue'>, b: Doc<'photoSettlementQueue'>) =>
      a._creationTime - b._creationTime;
    return {
      answeredAt: now,
      owed: [
        ...moving.slice(0, PRIVACY_OWED_LISTED).sort(oldest).map(owedOf),
        ...parked.slice(0, PRIVACY_OWED_LISTED).sort(oldest).map(owedOf),
      ],
      moving: cappedOf(moving.length, PRIVACY_OWED_LISTED),
      parked: cappedOf(parked.length, PRIVACY_OWED_LISTED),
    };
  },
});
