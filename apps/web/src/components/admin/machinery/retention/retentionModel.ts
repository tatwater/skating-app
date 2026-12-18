import type { api } from '@skating/convex/api';
import {
  DELETION_STAGES,
  type DeletionStage,
  type DeletionStageRecord,
  RETENTION_COUNTS,
  RETENTION_RULER,
  type RetentionFate,
  type RetentionJob,
  type RetentionKept,
  type RetentionRulerRow,
} from '@skating/core';
import type { FunctionReturnType } from 'convex/server';

import { dayClock, dayWords } from '../crons/cronFormat';
import type { FamilyCronContext } from '../family/familyModel';
import * as R from './retentionWords';

/**
 * **Machinery › Retention's model** (B01-8g-1): what the page says about each of its fifteen sweeps
 * beyond the scaffold's own (a row's sub-line, its waiting and failing stats), *Account deletions*
 * from `machineryRetention.deletions`, and the ruler's layout. Pure: no clock of its own, no read.
 *
 * Every count is the reads'; one a read stopped short on reads *N+*, a week a day of which wasn't
 * rolled up reads *at least N*, and a count no read gave is left out, never written as zero.
 */

/** `machineryRetention.waiting`, as the server types it. */
export type RetentionWaitingRead = FunctionReturnType<typeof api.machineryRetention.waiting>;
/** `machineryRetention.deletions`, as the server types it. */
export type RetentionDeletionsRead = FunctionReturnType<typeof api.machineryRetention.deletions>;
type CappedCount = { n: number; capped: boolean };

/** What the page's own reads hold (each `undefined` while it isn't in, or failed: its toast said). */
export type RetentionReads = {
  waiting: RetentionWaitingRead | undefined;
  deletions: RetentionDeletionsRead | undefined;
};

// ── Each sweep's counts ─────────────────────────────────────────────────────────────────────────

/**
 * The count a row's bars and its *Last 30 days* draw: what it removed (the list's kicker says
 * *Removed*) — a deletion's chains started, a photo sweep's deletions, an expiry's rows closed.
 */
export const BAR_COUNT: Readonly<Record<RetentionJob, string>> = {
  'finalize account deletions': 'started',
  'sweep expired exports': 'deleted',
  'prune person limits': 'deleted',
  'prune photo picker sessions': 'deleted',
  'prune oauth states': 'deleted',
  'prune weather cache': 'deleted',
  'prune forecast cache': 'deleted',
  'sweep orphan photos': 'deleted',
  'expire departed skaters photos': 'deleted',
  'purge last season notifications': 'deleted',
  'purge removed photos': 'purged',
  'sweep photo files': 'deleted',
  'purge support email ledger': 'deleted',
  'sweep email images': 'deleted',
  'clear group archive': 'deleted',
  'clear old support conversations': 'erased',
  'expire bounties': 'expired',
  'expire access alerts': 'expired',
};

/** Each sweep's runs table: the counts worth a column (its passes are the outcome's words). */
export const RUN_COLUMNS: Readonly<Record<RetentionJob, readonly string[]>> = {
  'finalize account deletions': ['due', 'started', 'overdue', 'pruned'],
  'sweep expired exports': ['deleted', 'kept'],
  'prune person limits': ['deleted', 'passes'],
  'prune photo picker sessions': ['deleted', 'passes'],
  'prune oauth states': ['deleted', 'passes'],
  'prune weather cache': ['deleted', 'passes'],
  'prune forecast cache': ['deleted', 'passes'],
  'sweep orphan photos': ['examined', 'deleted', 'failed', 'passes'],
  'expire departed skaters photos': ['accounts', 'deleted', 'kept', 'passes'],
  'purge last season notifications': ['deleted', 'passes'],
  'purge removed photos': ['purged', 'retained', 'failed', 'passes'],
  'sweep photo files': ['reconciled', 'deleted', 'passes'],
  'purge support email ledger': ['deleted', 'passes'],
  'sweep email images': ['reconciled', 'gaveUp', 'deleted', 'failed', 'leftBehind', 'passes'],
  'clear group archive': ['deleted', 'counters', 'passes'],
  'clear old support conversations': ['erased', 'held', 'finished', 'passes'],
  'expire bounties': ['expired', 'passes'],
  'expire access alerts': ['expired', 'seasonExpired', 'passes'],
};

/** A sweep's run columns, each a key its report has, in this page's words. */
export function runColumnsOf(job: RetentionJob): { key: string; label: string }[] {
  const keys = RETENTION_COUNTS[job].keys as readonly string[];
  return RUN_COLUMNS[job]
    .filter((k) => keys.includes(k))
    .map((key) => ({ key, label: R.COUNT_LABEL[key] ?? key }));
}

/** A count a read may have stopped short on: *100+*. */
export const cappedWords = (c: CappedCount) =>
  `${c.n.toLocaleString('en-US')}${c.capped ? '+' : ''}`;

/** The crons whose backlog `machineryRetention.waiting` counts. */
const WAITING_READ: readonly RetentionJob[] = [
  'sweep expired exports',
  'purge removed photos',
  'expire departed skaters photos',
];

/** What a sweep has waiting, where a read counts it; `null` where none does (or it isn't in). */
export function waitingOf(job: RetentionJob, reads: RetentionReads): CappedCount | null {
  if (job === 'finalize account deletions') return reads.deletions?.waiting.count ?? null;
  if (!WAITING_READ.includes(job)) return null;
  return reads.waiting?.waiting[job] ?? null;
}

/** The week's count of a sweep's bar key, as words; `null` when the day reads aren't in. */
export function weekWords(job: RetentionJob, at: Pick<FamilyCronContext, 'week' | 'counted'>) {
  if (!at.counted) return null;
  const n = at.week.counts[BAR_COUNT[job]] ?? 0;
  if (n === 0) return at.week.floor ? null : R.NONE_THIS_WEEK;
  const figure = n.toLocaleString('en-US');
  return R.thisWeek(at.week.floor ? `at least ${figure}` : figure);
}

/** Whether `now` falls in July in the viewer's clock (the notifications purge's month). */
function inJuly(now: number, timeZone?: string): boolean {
  return new Intl.DateTimeFormat('en-US', { month: 'numeric', timeZone }).format(now) === '7';
}

/** The sweeps that only have work the month the season turns over. */
const JULY_ONLY: readonly RetentionJob[] = [
  'purge last season notifications',
  'clear group archive',
];

/**
 * **A row's sub-line** (after its schedule and any trouble): what it has waiting where a read
 * counts it (*2 waiting*, *none due*), else its week (*1 this week*); the notifications purge and the group
 * archive's clear *idle
 * until July* outside July; the OAuth prune says what it clears. `null` when nothing is known.
 */
export function subLineOf(
  job: RetentionJob,
  at: Pick<FamilyCronContext, 'week' | 'counted' | 'now' | 'timeZone'>,
  reads: RetentionReads,
): string | null {
  if (JULY_ONLY.includes(job) && !inJuly(at.now, at.timeZone)) {
    return R.IDLE_UNTIL_JULY;
  }
  const week = weekWords(job, at);
  if (job === 'prune oauth states') {
    return week === null || week === R.NONE_THIS_WEEK ? R.OAUTH_WHAT : `${R.OAUTH_WHAT} · ${week}`;
  }
  const waiting = waitingOf(job, reads);
  if (waiting !== null && waiting.n > 0) return R.waiting(cappedWords(waiting));
  if (waiting !== null && (week === null || week === R.NONE_THIS_WEEK)) return R.NONE_DUE;
  return week;
}

// ── The detail's own stats ──────────────────────────────────────────────────────────────────────

export type RetentionStat = {
  key: 'waiting' | 'failing';
  label: string;
  value: string;
  unit?: string;
  sub?: string;
  tone?: 'warn' | 'dim';
};

/**
 * **The detail's stats beyond the scaffold's**: *Waiting* where a read counts it (*100+* past its
 * cap; the people waiting out their 30 days, and the first due day, for the deletions); *Failing*
 * for work its own sweep retries every night (amber however old, with the oldest piece's day once
 * the summary carries it). Nothing for a count no read gave.
 */
export function statsOf(
  job: RetentionJob,
  at: Pick<FamilyCronContext, 'cron' | 'failingSince' | 'now' | 'timeZone'>,
  reads: RetentionReads,
): RetentionStat[] {
  const out: RetentionStat[] = [];
  const waiting = waitingOf(job, reads);
  if (job === 'finalize account deletions' && waiting !== null) {
    const first = reads.deletions?.waiting.firstDueAt ?? null;
    out.push({
      key: 'waiting',
      label: R.STAT_WAITING_PEOPLE,
      value: cappedWords(waiting),
      unit: waiting.n === 1 && !waiting.capped ? R.PERSON : R.PEOPLE,
      sub: first === null ? R.NOBODY_WAITING : R.firstDue(dayWords(first, at.now, at.timeZone)),
    });
  } else if (waiting !== null) {
    out.push({
      key: 'waiting',
      label: R.STAT_WAITING,
      value: cappedWords(waiting),
      ...(R.WAITING_UNIT[job] !== undefined && { unit: R.WAITING_UNIT[job] }),
      ...(R.WAITING_SUB[job] !== undefined && { sub: R.WAITING_SUB[job] }),
    });
  }
  const failing = at.cron.facts.failing;
  if (failing > 0 && at.cron.facts.failStreak === 0) {
    const since = at.failingSince;
    // The nightly sweeps retry their work each night; the hourly ones on their next run.
    const nightly = 'daily' in at.cron.schedule;
    out.push({
      key: 'failing',
      label: R.STAT_FAILING,
      value: `${failing.toLocaleString('en-US')}${at.cron.capped ? '+' : ''}`,
      unit: at.cron.capped ? R.failingUnit(2) : R.failingUnit(failing),
      sub:
        since === null
          ? R.failingRetried(nightly)
          : R.failingSinceSub(dayWords(since, at.now, at.timeZone), nightly),
      tone: 'warn',
    });
  }
  return out;
}

// ── Account deletions ──────────────────────────────────────────────────────────────────────────

/**
 * A finalized chain's counts summed over its stages: erased, redacted, and kept for a report (a track
 * cut from its activity, a photo a report shows) — consent's cut records aside, kept for their own
 * reason.
 */
export function chainTotalsOf(stages: readonly DeletionStageRecord[]) {
  let erased = 0;
  let redacted = 0;
  let kept = 0;
  for (const s of stages) {
    erased += s.deleted ?? 0;
    redacted += s.redacted ?? 0;
    // A consent record cut from the account is kept for its own six years, not for a report.
    if (s.stage !== 'consent') kept += (s.severed ?? 0) + (s.kept ?? 0);
  }
  return { erased, redacted, kept };
}

/** *Erased 23 · Redacted 4 · Kept for a report 6*, the zeros left out; *Nothing to clear* for none. */
export function chainTotalsWords(stages: readonly DeletionStageRecord[]): string {
  const t = chainTotalsOf(stages);
  const parts = [
    t.erased > 0 ? `${R.ERASED} ${t.erased.toLocaleString('en-US')}` : null,
    t.redacted > 0 ? `${R.REDACTED} ${t.redacted.toLocaleString('en-US')}` : null,
    t.kept > 0 ? `${R.KEPT_FOR_REPORT} ${t.kept.toLocaleString('en-US')}` : null,
  ].filter((p) => p !== null);
  return parts.length === 0 ? R.NOTHING_TOUCHED : parts.join(' · ');
}

/** Where a running chain is: *at Erase, step 3 of 7*; *no step recorded yet* with no record. */
export function stageWords(stage: DeletionStage | null): string {
  if (stage === null) return R.NO_STAGE_YET;
  return R.atStage(R.STAGE_NAME[stage], DELETION_STAGES.indexOf(stage) + 1, DELETION_STAGES.length);
}

/** One person (or account) row of *Account deletions*. */
export type DeletionRowView = {
  key: string;
  /** `@handle`, or `null`: the row reads *An account* (or *Deleted account*, finalized). */
  handle: string | null;
  finalized: boolean;
  /** The row's dates, in reading order. */
  line: string;
  /** A running chain's step, a finalized one's counts. */
  detail: string | null;
};

export type DeletionsView = {
  seesPeople: boolean;
  counts: {
    waiting: { value: string; sub: string };
    running: { value: string; sub: string };
    overdue: { value: string; sub: string; bad: boolean };
    finalized: { value: string; sub: string };
  };
  waiting: { rows: DeletionRowView[]; more: string | null };
  running: { rows: DeletionRowView[]; more: string | null };
  finalized: { rows: DeletionRowView[]; more: string | null };
};

/** What a capped count holds past the rows the read listed. */
function moreWords(count: CappedCount, listed: number): string | null {
  if (count.capped) return R.MORE_UNCOUNTED;
  const rest = count.n - listed;
  return rest > 0 ? R.andMore(rest) : null;
}

/**
 * **Account deletions, as the page draws it** (R2, R3): the four counts, then the people waiting out
 * their 30 days (handle, when they asked to the minute, when they're due) and those whose chain is
 * running (handle, asked, started, the step reached), then the chains finalized in the last 30 days
 * as *Deleted account* — never a handle — with their dates and counts. A handle only where the read
 * gives one (`seesPeople`); a row without one reads *An account*.
 */
export function deletionsViewOf(
  d: RetentionDeletionsRead,
  now: number,
  timeZone?: string,
): DeletionsView {
  const day = (at: number) => dayWords(at, now, timeZone);
  const when = (at: number) => dayClock(at, now, timeZone);
  const handle = (h: string | null) => (d.seesPeople ? h : null);
  const waitingRows = d.waiting.people.map((p) => ({
    key: p.profileId,
    handle: handle(p.handle),
    finalized: false,
    line: [R.asked(when(p.askedAt)), R.due(day(p.dueAt))].join(' · '),
    detail: null,
  }));
  const runningRows = d.running.people.map((p) => ({
    key: p.profileId,
    handle: handle(p.handle),
    finalized: false,
    line: [
      R.asked(when(p.askedAt)),
      p.startedAt === null ? R.STARTED_UNKNOWN : R.started(when(p.startedAt)),
    ].join(' · '),
    detail: stageWords(p.stage),
  }));
  const finalizedRows = d.finalized.records.map((r) => ({
    key: r.recordId,
    handle: null,
    finalized: true,
    line: [
      R.asked(day(r.askedAt)),
      R.started(when(r.startedAt)),
      R.finished(when(r.finishedAt)),
    ].join(' · '),
    detail: chainTotalsWords(r.stages),
  }));
  const first = d.waiting.firstDueAt;
  return {
    seesPeople: d.seesPeople,
    counts: {
      waiting: {
        value: cappedWords(d.waiting.count),
        sub: first === null ? R.NONE_WAITING : R.firstDueOn(day(first)),
      },
      running: {
        value: cappedWords(d.running.count),
        sub: d.running.count.n === 0 ? R.NOT_STARTED : R.MID_CHAIN,
      },
      overdue: {
        value: cappedWords(d.overdue),
        sub: d.overdue.n === 0 ? R.NONE_OVERDUE : R.OVERDUE_SUB,
        bad: d.overdue.n > 0,
      },
      finalized: { value: cappedWords(d.finalized.count), sub: R.LAST_30 },
    },
    waiting: { rows: waitingRows, more: moreWords(d.waiting.count, waitingRows.length) },
    running: { rows: runningRows, more: moreWords(d.running.count, runningRows.length) },
    finalized: {
      rows: finalizedRows,
      more: moreWords(d.finalized.count, finalizedRows.length),
    },
  };
}

// ── The ruler ──────────────────────────────────────────────────────────────────────────────────

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** A keep as the ruler's tick says it: *15 min*, *1 h*, *2 days*, *1 July*, *For good*. */
export function keptWords(kept: RetentionKept): string {
  if (kept.kind === 'seasonEnd') return R.SEASON_END;
  if (kept.kind === 'forGood') return R.FOR_GOOD;
  const ms = kept.ms;
  if (ms < HOUR) return `${Math.round(ms / MINUTE)} min`;
  if (ms < DAY) return `${Math.round(ms / HOUR)} h`;
  const days = Math.round(ms / DAY);
  return `${days} ${days === 1 ? 'day' : 'days'}`;
}

/** One tick of the ruler: everything kept that long, in the data's order. */
export type RulerGroup = {
  key: string;
  kept: RetentionKept;
  tick: string;
  items: { id: string; label: string; fate: RetentionFate }[];
};

const keyOf = (k: RetentionKept) => (k.kind === 'duration' ? `d${k.ms}` : k.kind);

/** **The ruler's ticks** from core's rows: one per keep, shortest first, each its things. */
export function rulerGroupsOf(rows: readonly RetentionRulerRow[] = RETENTION_RULER): RulerGroup[] {
  const groups = new Map<string, RulerGroup>();
  for (const row of rows) {
    const key = keyOf(row.kept);
    let g = groups.get(key);
    if (g === undefined) {
      g = { key, kept: row.kept, tick: keptWords(row.kept), items: [] };
      groups.set(key, g);
    }
    g.items.push({ id: row.id, label: R.RULER_THING[row.id] ?? row.label, fate: row.fate });
  }
  const rank = (k: RetentionKept) =>
    k.kind === 'duration' ? k.ms : k.kind === 'seasonEnd' ? Number.MAX_SAFE_INTEGER - 1 : Infinity;
  return [...groups.values()].sort((a, b) => rank(a.kept) - rank(b.kept));
}

/** Where the scale's parts sit, as shares of the ruler's width (the board's). */
export const RULER_SCALE = {
  /** The first duration's tick, in px from the left. */
  startPx: 14,
  /** The longest duration's tick. */
  durationsEnd: 0.7,
  /** The break between the durations and the calendar's rules. */
  brk: 0.748,
  /** The season's end. */
  seasonEnd: 0.79,
} as const;

/** A tick's x on a ruler `width` wide: durations on a log scale, then 1 July, then for good. */
export function tickX(kept: RetentionKept, groups: readonly RulerGroup[], width: number): number {
  if (kept.kind === 'seasonEnd') return Math.round(RULER_SCALE.seasonEnd * width);
  if (kept.kind === 'forGood') return Math.round(width) - 1;
  const ms = groups.flatMap((g) => (g.kept.kind === 'duration' ? [g.kept.ms] : []));
  const lo = Math.log10(Math.min(...ms));
  const hi = Math.log10(Math.max(...ms));
  const x0 = RULER_SCALE.startPx;
  const x1 = RULER_SCALE.durationsEnd * width;
  const share = hi === lo ? 0 : (Math.log10(kept.ms) - lo) / (hi - lo);
  return Math.round(x0 + share * (x1 - x0));
}

/** A group's box, measured: its width and height in px. */
export type BoxSize = { w: number; h: number };

/** A group placed: its tick's x, its box's left edge and how far above the axis its box sits. */
export type RulerPlaced = { x: number; x0: number; x1: number; bottom: number; right: boolean };

/** The gap between a box and the line it sits beside, and between stacked boxes. */
const GAP = 8;

/**
 * **The ruler's layout** (the board's rule, placed by nothing by hand): each group's line rises from
 * its tick, its box sits `GAP` right of the line (the last group's, *for good*, left of it, against
 * the ruler's end), at the lowest height where no other group's line runs through it — and where two
 * boxes share columns that no line orders, the right-aligned one goes up. Repeated until nothing
 * moves (at most 20 passes).
 *
 * Two boxes each crossed by the other's line can't both be honored (whichever sits higher, its line
 * runs behind the other): then `clean` is false, and the page draws the ruler as a list instead.
 */
export function rulerLayoutOf(
  groups: readonly RulerGroup[],
  sizes: readonly BoxSize[],
  width: number,
): { placed: RulerPlaced[]; clean: boolean } {
  const placed = groups.map((g, i) => {
    const x = tickX(g.kept, groups, width);
    const right = g.kept.kind === 'forGood';
    const w = sizes[i]?.w ?? 0;
    const x0 = right ? x - GAP - w : x + GAP;
    return { x, x0, x1: x0 + w, bottom: GAP, right, h: sizes[i]?.h ?? 0 };
  });
  const crosses = (line: (typeof placed)[number], box: (typeof placed)[number]) =>
    line.x > box.x0 - 4 && line.x < box.x1 + 4;
  for (let pass = 0, moved = true; moved && pass < 20; pass++) {
    moved = false;
    for (const g of placed) {
      let need = GAP;
      for (const h of placed) {
        if (h === g) continue;
        const shares = g.x0 < h.x1 + 10 && h.x0 < g.x1 + 10 && !crosses(g, h);
        if (crosses(h, g) || (shares && g.right && !h.right)) {
          need = Math.max(need, h.bottom + h.h + GAP);
        }
      }
      if (need !== g.bottom) {
        g.bottom = need;
        moved = true;
      }
    }
  }
  // Every line stops under every box it runs through.
  const clean = placed.every((g) =>
    placed.every((h) => h === g || !crosses(h, g) || h.bottom + h.h + GAP <= g.bottom),
  );
  return {
    placed: placed.map(({ x, x0, x1, bottom, right }) => ({ x, x0, x1, bottom, right })),
    clean,
  };
}
