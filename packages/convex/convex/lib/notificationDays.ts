/**
 * **The day counter's one writer** (B01-8g-2, N3 (a)): `notificationDays`, one row per UTC day and
 * writer (core's `NOTIFICATION_DAY_WRITERS`), whose sum is that day's delivering runs' counts under
 * core's `NOTIFICATION_DAY_KEYS` (counts and kinds, never a person, N2).
 *
 * **Only a run's counts come here.** A caller adds a tick's counts only when the tick is a run (its
 * report `worked`), and an addition's only when it reached the run (`cronRuns.addToTickRun` returned
 * `true`, or since D407 the delivery fold found the run), so a day's totals equal the sums of its runs' counts under these keys — the property the
 * server's tests hold. The day is the tick's (`tickAt`'s UTC midnight), never the moment the addition
 * lands: a receipt checked after midnight counts to its tick's day, as it does on its run.
 *
 * **A row per writer** (D388): the flush ticks every minute, and each tick's delivery
 * batches and receipt checks report back while the next tick runs. On one row a day the tick and
 * every one of those records patched the same document, and a tick that lost its retries to them
 * failed whole. Keyed by writer too, a tick contends only with its own job's earlier ticks (a minute
 * apart) and the records only with each other; {@link dayTotalsOf} sums a day's rows on read.
 *
 * One index range (`by_day_writer`, two `eq`s) and one write a call.
 */

import {
  NOTIFICATION_DAY_KEEP_DAYS,
  NOTIFICATION_DAY_KEYS,
  type NotificationDayWriter,
} from '@skating/core';
import type { Doc } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';

const DAY_MS = 86_400_000;
const DAY_KEYS: ReadonlySet<string> = new Set(NOTIFICATION_DAY_KEYS);

/** The UTC midnight of `at`: a day counter row's key. */
export function notificationDayOf(at: number): number {
  return Math.floor(at / DAY_MS) * DAY_MS;
}

/** `counts` kept to the day keys, whole and finite, zeros dropped (pure). */
export function dayCountsOf(counts: Readonly<Record<string, number>>): Record<string, number> {
  const kept: Record<string, number> = {};
  for (const [key, n] of Object.entries(counts)) {
    if (!DAY_KEYS.has(key) || typeof n !== 'number' || !Number.isFinite(n) || n === 0) continue;
    kept[key] = n;
  }
  return kept;
}

/**
 * Add a run's (or a run's addition's) counts to its tick's day, on `writer`'s row. Keys outside core's
 * `NOTIFICATION_DAY_KEYS` are dropped; nothing is written when nothing is left. Returns whether it
 * wrote.
 */
export async function addToNotificationDay(
  ctx: MutationCtx,
  writer: NotificationDayWriter,
  tickAt: number,
  counts: Readonly<Record<string, number>>,
): Promise<boolean> {
  const add = dayCountsOf(counts);
  if (Object.keys(add).length === 0) return false;
  const day = notificationDayOf(tickAt);
  const now = Date.now();
  const row = await ctx.db
    .query('notificationDays')
    .withIndex('by_day_writer', (q) => q.eq('day', day).eq('writer', writer))
    .first();
  if (row === null) {
    await ctx.db.insert('notificationDays', {
      day,
      writer,
      counts: add,
      updatedAt: now,
      keepUntil: day + NOTIFICATION_DAY_KEEP_DAYS * DAY_MS,
    });
    return true;
  }
  const counts2: Record<string, number> = { ...row.counts };
  for (const [key, n] of Object.entries(add)) counts2[key] = (counts2[key] ?? 0) + n;
  await ctx.db.patch(row._id, { counts: counts2, updatedAt: now });
  return true;
}

/**
 * **A day's totals** (pure): the counts of `rows` summed per day, the days in the order first met —
 * the one place a day's writers' rows become the day the page reads.
 */
export function dayTotalsOf(
  rows: readonly Pick<Doc<'notificationDays'>, 'day' | 'counts'>[],
): { day: number; counts: Record<string, number> }[] {
  const byDay = new Map<number, Record<string, number>>();
  for (const row of rows) {
    const sum = byDay.get(row.day) ?? {};
    for (const [key, n] of Object.entries(row.counts)) sum[key] = (sum[key] ?? 0) + n;
    byDay.set(row.day, sum);
  }
  return [...byDay].map(([day, counts]) => ({ day, counts }));
}
