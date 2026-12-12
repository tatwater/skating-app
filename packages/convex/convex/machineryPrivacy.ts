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
 * **What it doesn't count: held back.** An item a decision or an open flag holds has its clock
 * cleared (`lib/eraseClock`), and nothing indexes "withdrawn and held" across the corpus: the
 * withdrawals mirror (`contentWithdrawals`) knows only a standing decision, and only per person. The
 * count needs the mirror widened with the clock (an open question for the founder), so the page draws
 * none rather than one that undercounts.
 *
 * **The bounds.** Each range is a capped `take` (one past the cap says *N+*). The kinds whose rows are
 * small (a comment, a flag, an access alert) are counted to {@link PRIVACY_COUNT_CAP}; the four whose
 * rows can be large (a Report, a Post, a hazard, a request) to {@link PRIVACY_HEAVY_CAP}, as
 * Retention's waiting read counts profiles. The queue's rows hold at most a chunk of photo ids each.
 * Both reads take Machinery's ten-minute clock (core's `callerNow`) and are paced on the web.
 */

import { callerNow, MACHINERY_READ_AHEAD_MS, MACHINERY_READ_SLACK_MS } from '@skating/core';
import { v } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import { type QueryCtx, query } from './_generated/server';
import { READING_TTL_MS } from './consent';
import { MAX_ATTEMPTS } from './lib/attempts';
import { requireCapability } from './lib/auth';
import { ERASABLE, type Erasable } from './lib/eraseClock';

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
};

export type PrivacyHeadView = {
  answeredAt: number;
  kinds: PrivacyKindView[];
  /** The kinds summed (capped when any kind is). */
  waiting: CappedCount;
  due: CappedCount;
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

/** One kind's clock ranges. Typed as one table: every erasable table has the same `by_erase_at`. */
async function kindOf(
  ctx: QueryCtx,
  kind: Erasable,
  cap: number,
  now: number,
): Promise<PrivacyKindView> {
  const table = ERASABLE[kind] as 'reports';
  // Not yet due: after now. `eraseAt` is optional, but a range above a number never holds the
  // missing value (it sorts first).
  const waiting = await ctx.db
    .query(table)
    .withIndex('by_erase_at', (q) => q.gt('eraseAt', now))
    .take(cap + 1);
  // Due: the sweep's own range, bounded below (the index is not sparse).
  const due = await ctx.db
    .query(table)
    .withIndex('by_erase_at', (q) => q.gt('eraseAt', 0).lte('eraseAt', now))
    .take(cap + 1);
  return {
    kind,
    waiting: cappedOf(waiting.length, cap),
    due: cappedOf(due.length, cap),
    nextDueAt: waiting[0]?.eraseAt ?? null,
  };
}

export const head = query({
  args: nowArg,
  handler: async (ctx, args): Promise<PrivacyHeadView> => {
    await requireCapability(ctx, 'machinery.read');
    const now = nowOf(args.now);
    const kinds: PrivacyKindView[] = [];
    for (const { kind, cap } of PRIVACY_KINDS) kinds.push(await kindOf(ctx, kind, cap, now));
    const dues = kinds.flatMap((k) => (k.nextDueAt === null ? [] : [k.nextDueAt]));
    // The purge's own range: `purgeAt >= 1`, never the live records' missing value.
    const purges = await ctx.db
      .query('consentRecords')
      .withIndex('by_purge', (q) => q.gte('purgeAt', 1).lte('purgeAt', now))
      .take(PRIVACY_COUNT_CAP + 1);
    const firstPurge = await ctx.db
      .query('consentRecords')
      .withIndex('by_purge', (q) => q.gte('purgeAt', 1))
      .first();
    const readings = await ctx.db
      .query('termsReadings')
      .withIndex('by_opened', (q) => q.lt('openedAt', now - READING_TTL_MS))
      .take(PRIVACY_COUNT_CAP + 1);
    return {
      answeredAt: now,
      kinds,
      waiting: sumCapped(kinds.map((k) => k.waiting)),
      due: sumCapped(kinds.map((k) => k.due)),
      firstDueAt: dues.length === 0 ? null : Math.min(...dues),
      consent: {
        due: cappedOf(purges.length, PRIVACY_COUNT_CAP),
        firstPurgeAt: firstPurge?.purgeAt ?? null,
        readingsDue: cappedOf(readings.length, PRIVACY_COUNT_CAP),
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
