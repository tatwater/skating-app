import { LEDGER_METERS, type LedgerLimitPeriod, type LedgerMeterKey } from '@skating/core';

import type { LedgerLimitView, LedgerMeterSoFarView } from './ledger/ledgerTypes';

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

/**
 * **A meter against its typed free-tier limit** (B01-8f-2, D362) — Weather's meter, Health's Quotas
 * and the Overview's cost block draw a limit only when the founder typed one (`ledger.totals`'
 * `limits`), by `ledgerLimits`' rule: a day's limit against today's count, a month's against the month
 * so far, a stored limit against the newest level, a minute's or an hour's in words only.
 *
 * - `unread` — the limits aren't held (loading, failed: its toast, or withheld from the viewer): say
 *   nothing about a limit, neither one nor its absence.
 * - `none` — no limit typed: the count alone, no bar end, no tone, and a plain *No limit entered*.
 * - `words` — a limit with no figure to measure (a minute or an hour, or a month not rolled up yet).
 * - `bar` — a limit and its figure: amber from 70 % (the console's line), red at it.
 */
export type MeterLimitFacts =
  | { kind: 'unread' }
  | { kind: 'none'; meter: LedgerMeterKey }
  | { kind: 'words'; meter: LedgerMeterKey; units: number; period: LedgerLimitPeriod }
  | {
      kind: 'bar';
      meter: LedgerMeterKey;
      units: number;
      period: LedgerLimitPeriod;
      /** The figure the limit is measured against, in the meter's units. */
      value: number;
      tone: 'default' | 'warn' | 'bad';
    };

/**
 * A meter's month so far (a level meter's newest reading) in its units, from `ledger.totals`'
 * `metersThisMonth`; `null` when the rollup holds no row for it this month.
 */
export function meterMonthUnits(
  metersThisMonth: readonly LedgerMeterSoFarView[] | undefined,
  meter: LedgerMeterKey,
): number | null {
  const row = metersThisMonth?.find((m) => m.meter === meter);
  return row === undefined ? null : row.total / LEDGER_METERS[meter].basePerUnit;
}

/** Amber from this share of a typed limit (Machinery's line); red at the limit. */
export const LIMIT_WARN_SHARE = 0.7;

/** The tone of `value` against a limit of `units`. */
export function limitTone(value: number, units: number): 'default' | 'warn' | 'bad' {
  if (value >= units) return 'bad';
  return value >= units * LIMIT_WARN_SHARE ? 'warn' : 'default';
}

/**
 * `meter` against the typed limits (`undefined`: not held) and the figures the page holds, in units.
 */
export function meterLimitFacts(
  limits: readonly LedgerLimitView[] | undefined,
  meter: LedgerMeterKey,
  figures: MeterFigures,
): MeterLimitFacts {
  if (limits === undefined) return { kind: 'unread' };
  const limit = limitOf(limits, meter);
  if (limit === null) return { kind: 'none', meter };
  const units = limitUnits(limit);
  const value = measuredAgainst(limit, figures);
  if (value === null) return { kind: 'words', meter, units, period: limit.period };
  return { kind: 'bar', meter, units, period: limit.period, value, tone: limitTone(value, units) };
}
