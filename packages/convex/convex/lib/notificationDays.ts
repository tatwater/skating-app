/**
 * **The day counter's one writer** (B01-8g-2, N3 (a)): `notificationDays`, one row per UTC day, the
 * sums of that day's delivering runs' counts under core's `NOTIFICATION_DAY_KEYS` (counts and kinds,
 * never a person, N2).
 *
 * **Only a run's counts come here.** A caller adds a tick's counts only when the tick is a run (its
 * report `worked`), and an addition's only when `cronRuns.addToTickRun` reached the run (it returned
 * `true`), so a day's totals equal the sums of its runs' counts under these keys — the property the
 * server's tests hold. The day is the tick's (`tickAt`'s UTC midnight), never the moment the addition
 * lands: a receipt checked after midnight counts to its tick's day, as it does on its run.
 *
 * One index range (`by_day`, `eq`) and one write a call. Every caller of a day is a mutation; two at
 * once conflict on the row and Convex retries the later against the first's write, so the sums hold.
 */

import { NOTIFICATION_DAY_KEEP_DAYS, NOTIFICATION_DAY_KEYS } from '@skating/core';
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
 * Add a run's (or a run's addition's) counts to its tick's day. Keys outside core's
 * `NOTIFICATION_DAY_KEYS` are dropped; nothing is written when nothing is left. Returns whether it
 * wrote.
 */
export async function addToNotificationDay(
  ctx: MutationCtx,
  tickAt: number,
  counts: Readonly<Record<string, number>>,
): Promise<boolean> {
  const add = dayCountsOf(counts);
  if (Object.keys(add).length === 0) return false;
  const day = notificationDayOf(tickAt);
  const now = Date.now();
  const row = await ctx.db
    .query('notificationDays')
    .withIndex('by_day', (q) => q.eq('day', day))
    .first();
  if (row === null) {
    await ctx.db.insert('notificationDays', {
      day,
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
