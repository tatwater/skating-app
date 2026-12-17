import type { api } from '@skating/convex/api';
import { type CronSchedule, PRIVACY_COUNTS, type PrivacyJob } from '@skating/core';
import type { FunctionReturnType } from 'convex/server';

import { clock, fixedTimeClock, timeParts, weekdayDayMonth } from '../../shell/timeWords';
import { dayWords, shortWhen } from '../crons/cronFormat';
import type {
  FamilyAction,
  FamilyCronContext,
  FamilyCronState,
  FamilyStatView,
} from '../family/familyModel';
import { totalWords } from '../family/familyModel';
import * as F from '../family/familyWords';
import type { HealthCronView } from '../machineryTypes';
import { errorClassLine } from '../words/machineryWords';
import * as P from './privacyWords';

/**
 * **Machinery › Privacy's model** (B01-8i, board 6.11): what the page says about its five crons beyond
 * the scaffold's own — a row's sub-line, the detail's stats, the head's numbers, *By kind*, the parked
 * items and settlements, the error lockups, the settlement's four steps, *Owed*, and each cron's bar.
 * Pure: no clock of its own, no read.
 *
 * **Counts and kinds only**: an item is its kind and a short id, an uploader a short id; no person's
 * name or handle is ever drawn here (the founder's ruling). A count a read stopped short on reads
 * *N+*, a total a day of which wasn't counted reads *at least N*, and a count no read gave is left out
 * or drawn *—*, never zero.
 */

/** `machineryPrivacy.head`, as the server types it. */
export type PrivacyHeadRead = FunctionReturnType<typeof api.machineryPrivacy.head>;
/** `machineryPrivacy.settlements`, as the server types it. */
export type PrivacySettlementsRead = FunctionReturnType<typeof api.machineryPrivacy.settlements>;
/** `erasure.parked`, as the server types it. */
export type PrivacyParkedRead = FunctionReturnType<typeof api.erasure.parked>;

/** The daily retry, from the console's one Health summary: when it runs. */
export type DailyRetry = { schedule: CronSchedule };

/** What the page's own reads hold (each `undefined` while it isn't in, or failed: its toast said). */
export type PrivacyReads = {
  head: PrivacyHeadRead | undefined;
  settlements: PrivacySettlementsRead | undefined;
  parked: PrivacyParkedRead | undefined;
  dailyRetry: DailyRetry | null;
};

/** The daily retry's cron, by its registry name. */
export const RETRY_JOB = 'retry parked erasure work' satisfies PrivacyJob;

/** A piece of erasure work's tries before it parks (the server's `MAX_ATTEMPTS`). */
export const ERASE_MAX_TRIES = 3;

type Stat = FamilyStatView;
type Capped = { n: number; capped: boolean };

const fig = (n: number) => n.toLocaleString('en-US');

/** A count a read may have stopped short on: *100+*. */
export const cappedWords = (c: Capped) => `${fig(c.n)}${c.capped ? '+' : ''}`;

/** A short id (*kd81…r3q*): enough to tell two apart, the whole one behind *Copy id*. */
export const shortId = (id: string) => (id.length <= 8 ? id : `${id.slice(0, 4)}…${id.slice(-3)}`);

/** An instant with its weekday, day, month and time (*Mon 12 Oct 10:58*). */
const fullWhen = (at: number, timeZone?: string) =>
  `${weekdayDayMonth(at, timeZone)} ${clock(at, timeZone)}`;

/** The daily retry from the summary's crons, or `null` when the summary doesn't carry it. */
export function dailyRetryOf(crons: readonly HealthCronView[] | undefined): DailyRetry | null {
  const cron = crons?.find((c) => c.job === RETRY_JOB);
  return cron === undefined ? null : { schedule: cron.schedule };
}

/** The daily retry's time on the viewer's clock (*05:40*), or `null` for a schedule with no one time. */
export function dailyRetryClock(
  retry: DailyRetry | null,
  now: number,
  timeZone?: string,
): string | null {
  if (retry === null || !('daily' in retry.schedule)) return null;
  return fixedTimeClock(retry.schedule.daily, now, timeZone).clock;
}

// ── Each cron's counts ──────────────────────────────────────────────────────────────────────────

/** The count a row's bars and its *Last 30 UTC days* draw: what it erased, deleted or freed. */
export const BAR_COUNT: Readonly<Record<PrivacyJob, string>> = {
  'erase withdrawn content': 'erased',
  'settle photos erasure let go of': 'deleted',
  'retry parked erasure work': 'freed',
  'prune terms readings': 'deleted',
  'purge due consent records': 'deleted',
};

/** Each cron's runs table: the counts worth a column, in the board's order (never a *Took*). */
export const RUN_COLUMNS: Readonly<Record<PrivacyJob, readonly string[]>> = {
  'erase withdrawn content': ['erased', 'held', 'failed', 'parked'],
  'settle photos erasure let go of': ['steps', 'deleted', 'failed', 'parked'],
  'retry parked erasure work': ['tried', 'freed'],
  'prune terms readings': ['deleted'],
  'purge due consent records': ['deleted', 'skipped'],
};

/** A cron's run columns, each a key its report has, in this page's words. */
export function runColumnsOf(job: PrivacyJob): { key: string; label: string }[] {
  const keys = PRIVACY_COUNTS[job].keys as readonly string[];
  return RUN_COLUMNS[job]
    .filter((k) => keys.includes(k))
    .map((key) => ({ key, label: P.COUNT_LABEL[key] ?? key }));
}

/** The erasure's per-kind report keys, by the read's kind names. */
export const ERASED_KEY_OF: Readonly<Record<string, string>> = {
  report: 'erasedReport',
  post: 'erasedPost',
  comment: 'erasedComment',
  hazard: 'erasedHazard',
  contentFlag: 'erasedFlag',
  waterBodyRequest: 'erasedRequest',
  accessAlert: 'erasedAccessAlert',
};

const kindWord = (kind: string, n: number) => {
  const words = P.KIND_WORDS[kind];
  if (words === undefined) return kind;
  return (n === 1 ? words.one : words.many).toLowerCase();
};

/**
 * The erased total's breakdown (*26 comments · 11 reports · 4 more*): its two biggest kinds, then the
 * rest summed. `null` with nothing erased.
 */
export function erasedBreakdown(counts: Readonly<Record<string, number>>): string | null {
  const kinds = Object.entries(ERASED_KEY_OF)
    .map(([kind, key]) => ({ kind, n: counts[key] ?? 0 }))
    .filter((k) => k.n > 0)
    .sort((a, b) => b.n - a.n);
  if (kinds.length === 0) return null;
  const top = kinds.slice(0, 2).map((k) => `${fig(k.n)} ${kindWord(k.kind, k.n)}`);
  const rest = kinds.slice(2).reduce((n, k) => n + k.n, 0);
  return rest > 0 ? [...top, P.moreKinds(fig(rest))].join(' · ') : top.join(' · ');
}

// ── The head ────────────────────────────────────────────────────────────────────────────────────

const unknown = (key: string, label: string, sub?: string): Stat => ({
  key,
  label,
  value: F.UNKNOWN,
  tone: 'dim',
  ...(sub !== undefined && { sub }),
});

/**
 * **The head's numbers.** *Waiting out 30 days*, *Held back* and *Consent records* from
 * `machineryPrivacy.head` (`—` while it isn't in; *Held back* `—`, *Not counted yet*, until the server
 * can count it whole); *Erased* and *Photos settled* from the scaffold's 30-day totals of the erasure
 * and the settlement (*at least N* where a day wasn't counted; `—` while the day reads aren't in).
 */
export function headStatsOf(
  head: PrivacyHeadRead | undefined,
  crons: readonly Pick<FamilyCronState, 'job' | 'month' | 'counted'>[],
  timeZone?: string,
): Stat[] {
  const out: Stat[] = [];
  if (head === undefined) {
    out.push(unknown('waiting', P.HEAD_WAITING));
  } else {
    out.push({
      key: 'waiting',
      label: P.HEAD_WAITING,
      value: cappedWords(head.waiting),
      unit: P.itemsUnit(head.waiting.n, head.waiting.capped),
      sub:
        head.firstDueAt === null
          ? P.NOTHING_WAITING
          : P.firstDue(weekdayDayMonth(head.firstDueAt, timeZone)),
    });
  }
  out.push(heldStatOf(head));
  const erase = crons.find((c) => c.job === 'erase withdrawn content');
  if (erase === undefined || !erase.counted) {
    out.push(unknown('erased', P.HEAD_ERASED));
  } else {
    const n = erase.month.counts.erased ?? 0;
    out.push({
      key: 'erased',
      label: P.HEAD_ERASED,
      value: totalWords(n, erase.month.floor),
      unit: P.itemsUnit(n, erase.month.floor),
      sub: erase.month.floor
        ? P.DAYS_NOT_COUNTED
        : (erasedBreakdown(erase.month.counts) ?? P.NOTHING_ERASED),
    });
  }
  const settle = crons.find((c) => c.job === 'settle photos erasure let go of');
  if (settle === undefined || !settle.counted) {
    out.push(unknown('settled', P.HEAD_SETTLED));
  } else {
    const kept = settle.month.counts.kept ?? 0;
    out.push({
      key: 'settled',
      label: P.HEAD_SETTLED,
      value: totalWords(settle.month.counts.deleted ?? 0, settle.month.floor),
      unit: P.DELETED,
      sub: settle.month.floor ? P.DAYS_NOT_COUNTED : kept > 0 ? P.kept(fig(kept)) : P.NONE_KEPT,
    });
  }
  if (head === undefined) {
    out.push(unknown('consent', P.HEAD_CONSENT));
  } else {
    const { due, firstPurgeAt } = head.consent;
    out.push(
      due.n > 0
        ? {
            key: 'consent',
            label: P.HEAD_CONSENT,
            value: cappedWords(due),
            unit: P.recordsUnit(due.n, due.capped),
            sub: P.PURGE_NEXT_MORNING,
          }
        : {
            key: 'consent',
            label: P.HEAD_CONSENT,
            value: P.NOTHING_DUE,
            sub:
              firstPurgeAt === null
                ? P.NONE_CUT_YET
                : P.firstPurgeIn(timeParts(firstPurgeAt, timeZone).year),
          },
    );
  }
  return out;
}

/**
 * *Held back*: the withdrawn items a decision or an open flag keeps from their erasure, a floor
 * (*100+*) where a kind's count was capped. `—` while the read isn't in, and `—` with *Not counted
 * yet* while the server says it can't count it whole yet — never a number short of the truth.
 */
export function heldStatOf(head: PrivacyHeadRead | undefined): Stat {
  if (head === undefined) return unknown('held', P.HEAD_HELD);
  if (head.held === null) return unknown('held', P.HEAD_HELD, P.NOT_COUNTED_YET);
  return {
    key: 'held',
    label: P.HEAD_HELD,
    value: cappedWords(head.held),
    unit: P.itemsUnit(head.held.n, head.held.capped),
    sub: head.held.n === 0 ? P.NOTHING_HELD : P.HELD_WHY,
  };
}

// ── A row's sub-line ────────────────────────────────────────────────────────────────────────────

/** Everything parked, items and settlements, as the parked read counted it. */
export function parkedTotalOf(parked: PrivacyParkedRead): Capped {
  return { n: parked.items.length + parked.settlements.length, capped: parked.capped };
}

/**
 * **A row's sub-line after its schedule** (the scaffold adds the trouble between): the week's count
 * of what it handled (*3 erased this week*, *none this week*); the daily retry what is parked and, in
 * a week it tried any, what it freed; the purge when its first record falls due (*nothing due until
 * 2032*). A week's count is left out while the day reads aren't in.
 */
export function subLineOf(
  job: PrivacyJob,
  at: Pick<FamilyCronContext, 'week' | 'counted' | 'timeZone'>,
  reads: Pick<PrivacyReads, 'head' | 'parked'>,
): string | null {
  const week = (key: string) => at.week.counts[key] ?? 0;
  const weekWords = (key: string) => totalWords(week(key), at.week.floor);
  const parts: string[] = [];
  switch (job) {
    case 'erase withdrawn content':
      if (at.counted)
        parts.push(week('erased') > 0 ? P.erasedThisWeek(weekWords('erased')) : P.NONE_THIS_WEEK);
      break;
    case 'settle photos erasure let go of':
      if (at.counted)
        parts.push(
          week('deleted') > 0
            ? P.deletedThisWeek(weekWords('deleted'), week('deleted') === 1 && !at.week.floor)
            : P.NONE_THIS_WEEK,
        );
      break;
    case 'retry parked erasure work': {
      if (reads.parked !== undefined) {
        const total = parkedTotalOf(reads.parked);
        parts.push(total.n === 0 ? P.NOTHING_PARKED : P.parked(cappedWords(total)));
      }
      if (at.counted && week('tried') > 0)
        parts.push(P.triedFreed(weekWords('tried'), weekWords('freed')));
      break;
    }
    case 'prune terms readings':
      if (at.counted)
        parts.push(week('deleted') > 0 ? P.thisWeek(weekWords('deleted')) : P.NONE_THIS_WEEK);
      break;
    case 'purge due consent records': {
      const head = reads.head;
      if (head === undefined) break;
      const { due, firstPurgeAt } = head.consent;
      parts.push(
        due.n > 0
          ? P.dueRow(cappedWords(due))
          : firstPurgeAt === null
            ? P.NOTHING_DUE_ROW
            : P.nothingDueUntil(timeParts(firstPurgeAt, at.timeZone).year),
      );
      break;
    }
  }
  return parts.length === 0 ? null : parts.join(' · ');
}

// ── The detail's stats ──────────────────────────────────────────────────────────────────────────

/**
 * When the oldest parked item ran out of tries, or `null` where the daily retry has tried any again
 * (a retry re-stamps the item, so the first time is no longer kept).
 */
function oldestParkedAt(rows: readonly { lastTriedAt: number; dailyRetriedAt: number | null }[]) {
  if (rows.length === 0 || rows.some((r) => r.dailyRetriedAt !== null)) return null;
  return Math.min(...rows.map((r) => r.lastTriedAt));
}

/**
 * **The detail's stats beyond the scaffold's**:
 *
 * - the erasure: *Due now* (what the next hourly run takes); with items parked, *Parked* in red (out
 *   of tries since the oldest);
 * - the settlement: *Owed* (uploaders moving and parked; red while any is parked);
 * - the daily retry: *Parked* (items and settlements);
 * - the readings prune: *Due* (readings past their 30 days);
 * - the purge: *Due now* while records are due, else *First due* (the year of the first purge).
 */
export function statsOf(
  job: PrivacyJob,
  at: Pick<FamilyCronContext, 'cron' | 'now' | 'timeZone'>,
  reads: PrivacyReads,
): Stat[] {
  const { now, timeZone: tz } = at;
  const { head, settlements, parked } = reads;
  const out: Stat[] = [];
  switch (job) {
    case 'erase withdrawn content': {
      if (head !== undefined) {
        out.push({
          key: 'dueNow',
          label: P.STAT_DUE_NOW,
          value: cappedWords(head.due),
          unit: P.itemsUnit(head.due.n, head.due.capped),
          sub: head.due.n === 0 ? P.NOTHING_PAST_30 : P.NEXT_HOURLY_RUN,
        });
      }
      const n = at.cron.facts.parked;
      if (n > 0) {
        const since = parked === undefined ? null : oldestParkedAt(parked.items);
        out.push({
          key: 'parked',
          label: P.STAT_PARKED,
          value: `${fig(n)}${at.cron.capped ? '+' : ''}`,
          unit: P.itemsUnit(n, at.cron.capped),
          tone: 'bad',
          ...(since !== null && { sub: P.outOfTriesSince(dayWords(since, now, tz)) }),
        });
      }
      break;
    }
    case 'settle photos erasure let go of': {
      if (settlements === undefined) break;
      const { moving, parked: stuck } = settlements;
      const total = moving.n + stuck.n;
      const capped = moving.capped || stuck.capped;
      const since = parked === undefined ? null : oldestParkedAt(parked.settlements);
      out.push({
        key: 'owed',
        label: P.STAT_OWED,
        value: `${fig(total)}${capped ? '+' : ''}`,
        unit: P.uploadersUnit(total, capped),
        sub:
          total === 0
            ? P.NOBODY_OWED
            : P.owedSub(
                cappedWords(moving),
                cappedWords(stuck),
                stuck.n > 0 && since !== null ? dayWords(since, now, tz) : null,
              ),
        ...(stuck.n > 0 && { tone: 'bad' as const }),
      });
      break;
    }
    case 'retry parked erasure work': {
      if (parked === undefined) break;
      const total = parkedTotalOf(parked);
      out.push({
        key: 'parked',
        label: P.STAT_PARKED,
        value: cappedWords(total),
        unit: P.itemsUnit(total.n, total.capped),
        sub: P.PARKED_WHAT,
        ...(total.n > 0 && { tone: 'bad' as const }),
      });
      break;
    }
    case 'prune terms readings': {
      if (head === undefined) break;
      const due = head.consent.readingsDue;
      out.push({
        key: 'due',
        label: P.STAT_DUE,
        value: cappedWords(due),
        unit: P.readingsUnit(due.n, due.capped),
        sub: P.READINGS_SUB,
      });
      break;
    }
    case 'purge due consent records': {
      if (head === undefined) break;
      const { due, firstPurgeAt } = head.consent;
      if (due.n > 0) {
        out.push({
          key: 'dueNow',
          label: P.STAT_DUE_NOW,
          value: cappedWords(due),
          unit: P.recordsUnit(due.n, due.capped),
          sub: P.PURGE_NEXT_MORNING,
        });
      } else {
        out.push(
          firstPurgeAt === null
            ? {
                key: 'firstDue',
                label: P.STAT_FIRST_DUE,
                value: F.UNKNOWN,
                tone: 'dim',
                sub: P.NO_RECORD_WAITING,
              }
            : {
                key: 'firstDue',
                label: P.STAT_FIRST_DUE,
                value: String(timeParts(firstPurgeAt, tz).year),
                sub: P.SIX_YEARS_AFTER,
              },
        );
      }
      break;
    }
  }
  return out;
}

// ── By kind ─────────────────────────────────────────────────────────────────────────────────────

export type KindRowView = {
  kind: string;
  label: string;
  waiting: string;
  due: string;
  /** Held back by a decision or a flag; `—` while not counted yet. */
  held: string;
  /** *Tue 20 Oct*, or `''` with none waiting. */
  nextDue: string;
  /** Anything waiting, due or held: the row's name is lit, else dim. */
  lit: boolean;
};

/**
 * *By kind*: every erasable kind in the board's order, its waiting, due and held back, and its next
 * due day.
 */
export function kindRowsOf(head: PrivacyHeadRead, timeZone?: string): KindRowView[] {
  return head.kinds.map((k) => ({
    kind: k.kind,
    label: P.KIND_WORDS[k.kind]?.many ?? k.kind,
    waiting: cappedWords(k.waiting),
    due: cappedWords(k.due),
    held: k.held === null ? F.UNKNOWN : cappedWords(k.held),
    nextDue: k.nextDueAt === null ? '' : weekdayDayMonth(k.nextDueAt, timeZone),
    lit: k.waiting.n > 0 || k.due.n > 0 || (k.held?.n ?? 0) > 0,
  }));
}

// ── Parked ──────────────────────────────────────────────────────────────────────────────────────

/** One parked piece as the shared table draws it (its *Copy id* the section's). */
export type ParkedPieceView = {
  key: string;
  /** The whole id, for *Copy id*. */
  id: string;
  item: string;
  itemSub: string;
  /** The item column in mono (an uploader's short id), not a kind's word. */
  mono: boolean;
  tries: string;
  error: { line: string; cls: string } | null;
  parkedAt: string;
  retry: { when: string; what?: string };
};

type ParkedRow = {
  attempts: number;
  errorClass: string | null;
  lastTriedAt: number;
  dailyRetriedAt: number | null;
};

/**
 * A parked piece's tries, error, when it parked and what the daily retry did: *Not yet*, or when it
 * last failed again — the retry re-stamps a piece it tried, so for one it has tried, when it first
 * parked is *Earlier*.
 */
function parkedCells(r: ParkedRow, now: number, timeZone?: string) {
  const retried = r.dailyRetriedAt !== null;
  return {
    tries: F.triesOf(Math.min(r.attempts, ERASE_MAX_TRIES), ERASE_MAX_TRIES),
    error: r.errorClass === null ? null : { line: errorClassLine(r.errorClass), cls: r.errorClass },
    parkedAt: retried ? P.EARLIER : shortWhen(r.lastTriedAt, now, timeZone),
    retry: retried
      ? { when: shortWhen(r.dailyRetriedAt ?? r.lastTriedAt, now, timeZone), what: F.FAILED_AGAIN }
      : { when: F.NOT_YET_RETRIED },
  };
}

/**
 * Oldest first. A row the daily retry re-stamped parked before it ran, so before any row it never
 * reached; its own time is lost, so the retried rows lead, in the order they were tried.
 */
const oldestFirst = <T extends { lastTriedAt: number; dailyRetriedAt: number | null }>(
  rows: readonly T[],
) =>
  [...rows].sort(
    (a, b) =>
      Number(a.dailyRetriedAt === null) - Number(b.dailyRetriedAt === null) ||
      a.lastTriedAt - b.lastTriedAt,
  );

/** The parked items, oldest first: each its kind and short id. */
export function parkedItemRowsOf(
  parked: PrivacyParkedRead,
  now: number,
  timeZone?: string,
): ParkedPieceView[] {
  return oldestFirst(parked.items).map((r) => ({
    key: `${r.kind}:${r.id}`,
    id: r.id,
    item: P.KIND_WORDS[r.kind]?.one ?? r.kind,
    itemSub: shortId(r.id),
    mono: false,
    ...parkedCells(r, now, timeZone),
  }));
}

/**
 * The parked photo settlements, oldest first: on the settlement's own detail each an uploader's short
 * id over the step it parked at (from the settlements read, where it holds the row); on the daily
 * retry's, *Photo settlement* over the short id.
 */
export function parkedSettlementRowsOf(
  parked: PrivacyParkedRead,
  settlements: PrivacySettlementsRead | undefined,
  now: number,
  timeZone: string | undefined,
  as: 'uploader' | 'piece',
): ParkedPieceView[] {
  return oldestFirst(parked.settlements).map((r) => {
    const phase = settlements?.owed.find((o) => o.uploaderId === r.uploaderId)?.phase;
    const at = phase === undefined ? null : P.atStep(P.PHASE_DOING[phase].toLowerCase());
    return {
      key: `settlement:${r.uploaderId}`,
      id: r.uploaderId,
      ...(as === 'uploader'
        ? { item: shortId(r.uploaderId), itemSub: at ?? '', mono: true }
        : { item: P.PHOTO_SETTLEMENT, itemSub: shortId(r.uploaderId), mono: false }),
      ...parkedCells(r, now, timeZone),
    };
  });
}

// ── The error lockups ───────────────────────────────────────────────────────────────────────────

export type LockupView = {
  title: string;
  aside: string;
  message: string;
  trace: string[];
  note?: string;
};

/**
 * **The oldest parked item's lockup** (board 6.11's *Parked*): when it parked, its tries spent, its
 * error in plain words with its class, kind and short id under it. `null` with nothing parked.
 */
export function parkedLockupOf(parked: PrivacyParkedRead, timeZone?: string): LockupView | null {
  const r = oldestFirst(parked.items)[0];
  if (r === undefined) return null;
  const kind = (P.KIND_WORDS[r.kind]?.one ?? r.kind).toLowerCase();
  return {
    // A retried row's park time is lost, as its row in *Parked* says.
    title: P.parkedTitle(r.dailyRetriedAt !== null ? P.EARLIER : fullWhen(r.lastTriedAt, timeZone)),
    aside: P.triesSpent(Math.min(r.attempts, ERASE_MAX_TRIES), ERASE_MAX_TRIES),
    message: r.errorClass === null ? F.NO_ERROR : errorClassLine(r.errorClass),
    trace: [`${r.errorClass ?? F.NO_ERROR} · ${kind} ${shortId(r.id)}`],
    note: P.NOTHING_HALF_DONE,
  };
}

/**
 * **A failed cron's lockup** (the States board's *Failed three times in a row*): when it last failed,
 * how many in a row, the error as recorded, and what a failure leaves. `null` unless its last tick
 * failed with an error kept.
 */
export function failedLockupOf(
  job: PrivacyJob,
  at: Pick<FamilyCronContext, 'cron' | 'timeZone'>,
): LockupView | null {
  const { cron } = at;
  if (cron.inputs.lastOutcome !== 'failed' || cron.lastError === null) return null;
  const when = cron.facts.lastFailedAt ?? cron.inputs.lastTickAt;
  const note = P.FAILED_NOTE[job];
  return {
    title: typeof when === 'number' ? P.failedTitle(fullWhen(when, at.timeZone)) : F.UNKNOWN,
    aside: P.inARow(Math.max(1, cron.facts.failStreak)),
    message: cron.lastError,
    trace: [],
    ...(note !== undefined && { note }),
  };
}

// ── The settlement ──────────────────────────────────────────────────────────────────────────────

export type FlowStepView = {
  phase: P.Phase;
  title: string;
  state: 'done' | 'now' | 'next';
  sub: string;
};

/**
 * **The four steps of one settlement**, for the oldest owed settlement still moving: the steps behind
 * it done (the first with the photos it took), its own *Now*, the one after *Next*, the last *Last*.
 * `null` with none moving.
 */
export function flowOf(
  settlements: PrivacySettlementsRead,
): { uploader: string; steps: FlowStepView[] } | null {
  const moving = settlements.owed.find((o) => o.parkedAt === null);
  if (moving === undefined) return null;
  const at = P.PHASES.indexOf(moving.phase);
  const steps = P.PHASES.map((phase, i): FlowStepView => {
    const title = P.PHASE_TITLE[phase];
    if (i < at) {
      return {
        phase,
        title,
        state: 'done',
        // The photos it holds in hand: unknown once it reaches the debts' clearing.
        sub: i === 0 && moving.photos !== null ? P.doneWith(P.photosOwed(moving.photos)) : P.DONE,
      };
    }
    if (i === at) return { phase, title, state: 'now', sub: P.NOW };
    return {
      phase,
      title,
      state: 'next',
      sub: i === P.PHASES.length - 1 ? P.LAST : i === at + 1 ? P.NEXT : P.THEN,
    };
  });
  return { uploader: shortId(moving.uploaderId), steps };
}

export type OwedRowView = {
  key: string;
  uploader: string;
  step: string;
  parked: boolean;
  photos: string;
  tries: string;
  since: string;
};

/** *Owed*: each uploader owed a settlement (moving, then parked), its step, photos, tries and since. */
export function owedRowsOf(
  settlements: PrivacySettlementsRead,
  now: number,
  timeZone?: string,
): OwedRowView[] {
  return settlements.owed.map((o) => {
    const doing = P.PHASE_DOING[o.phase];
    const parked = o.parkedAt !== null;
    return {
      key: o.uploaderId,
      uploader: shortId(o.uploaderId),
      step: parked ? P.parkedAtStep(doing) : doing,
      parked,
      // Counted only while it reads (the chunk in hand); taking or clearing, it holds none to count.
      photos: o.photos === null ? F.UNKNOWN : fig(o.photos),
      tries: F.triesOf(Math.min(o.attempts, o.maxAttempts), o.maxAttempts),
      since: shortWhen(o.since, now, timeZone),
    };
  });
}

// ── The bar ─────────────────────────────────────────────────────────────────────────────────────

/**
 * **Each cron's bar.** The daily retry is always Health's *Retry parked now* (off, with Health's
 * reason, while nothing is parked); so are the erasure and the settlement while they have parked
 * work. Everything else runs on schedule only, with its reason.
 */
export function actionOf(
  job: PrivacyJob,
  at: Pick<FamilyCronContext, 'cron' | 'now' | 'timeZone'> | undefined,
  dailyRetry: DailyRetry | null,
): FamilyAction {
  const press: FamilyAction = {
    kind: 'runNow',
    job: RETRY_JOB,
    label: P.RETRY_LABEL,
    noun: P.RETRY_NOUN,
    what: P.retryWhat(at === undefined ? null : dailyRetryClock(dailyRetry, at.now, at.timeZone)),
  };
  if (job === RETRY_JOB) return press;
  const parkedWork =
    (job === 'erase withdrawn content' || job === 'settle photos erasure let go of') &&
    (at?.cron.facts.parked ?? 0) > 0;
  return parkedWork ? press : { kind: 'scheduleOnly', reason: P.SCHEDULE_ONLY_REASON[job] };
}
