import { LEDGER_METERS, type LedgerLimitPeriod, type LedgerMeterKey } from '@skating/core';

import type { LedgerLimitView } from './ledger/ledgerTypes';

/**
 * **A free-tier limit is a row the founder typed, or nothing** (B01-8f-2, ruling 6, D362). Every page
 * that draws a limit — Weather's meter, Health's Quotas, the ledger's *Free tiers*, the Overview's
 * cost block — takes it from `ledger.totals`' `limits` (the tab's one read, `ledgerTotals.tsx`) through
 * these helpers, and draws **none** where he hasn't typed one: no constant stands in (the invented
 * Open-Meteo 10,000 and 7,000 and the unverified ORS quota retire with this).
 *
 * A limit is drawn **the way the provider enforces it**, against the figure of its own period:
 * a day's limit against today's count, a month's against the month so far, a stored limit against
 * the newest level. A minute's or an hour's limit has no meter at that grain, so it is said in words
 * only — never a bar measured against a day.
 */

/** The figure a limit of each period is measured against; `null`: said in words, no bar. */
export const LIMIT_MEASURED_AGAINST: Readonly<
  Record<LedgerLimitPeriod, 'today' | 'month' | 'stored' | null>
> = { minute: null, hour: null, day: 'today', month: 'month', stored: 'stored' };

/** The limit typed for `meter` and in force today, or `null` (draw none). */
export function limitOf(
  limits: readonly LedgerLimitView[] | undefined,
  meter: LedgerMeterKey,
): LedgerLimitView | null {
  return limits?.find((l) => l.meter === meter) ?? null;
}

/** A limit in its meter's units (weighted calls, requests, emails, machine-minutes, GB). */
export function limitUnits(limit: Pick<LedgerLimitView, 'meter' | 'limitBase'>): number {
  return limit.limitBase / LEDGER_METERS[limit.meter].basePerUnit;
}

/** The figures a page holds for a meter, in its units; any it doesn't hold is left out. */
export type MeterFigures = { today?: number | null; month?: number | null; stored?: number | null };

/**
 * What `limit` is measured against among `figures` (in units), or `null` — a minute's or hour's limit,
 * or a figure the page doesn't hold: draw the limit in words, no bar.
 */
export function measuredAgainst(limit: LedgerLimitView, figures: MeterFigures): number | null {
  const against = LIMIT_MEASURED_AGAINST[limit.period];
  if (against === null) return null;
  const figure = figures[against];
  return figure === undefined || figure === null ? null : figure;
}
