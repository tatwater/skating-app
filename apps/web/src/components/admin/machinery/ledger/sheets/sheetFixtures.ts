import { ledgerHistoryLine, SAM, TEAGAN } from '../ledgerFixtures';
import type { LedgerHistoryView, LedgerRepricePreviewView } from '../ledgerTypes';

/**
 * **The sheets' own fixtures** (B01-8f-2, W12) — histories carrying the metadata the server writes
 * (`lib/ledgerWrites.ts`: an invoice's `next`, `prev`/`next` or `fields`; a rate's `meter`, `kind`,
 * `effectiveDay`, `version`, `before`, `repriced`), and a reprice preview, beside the seams' shared
 * fixtures.
 */

const fields = (over: Record<string, unknown> = {}) => ({
  provider: 'convex',
  otherName: null,
  otherUse: null,
  month: '2026-09',
  monthsCovered: 1,
  amountCents: 2_000,
  number: 'CVX-0913',
  note: 'Pro plan · 1 seat',
  ...over,
});

/** The September Convex bill: Sam added it at $20.00; Teagan changed it to $25.00 (undoable). */
export const CONVEX_SEP_HISTORY: LedgerHistoryView = {
  lines: [
    ledgerHistoryLine({
      action: 'change_invoice',
      targetId: 'inv_convex_2026-09',
      at: Date.UTC(2026, 9, 12, 9),
      actor: TEAGAN,
      metadata: { prev: fields(), next: fields({ amountCents: 2_500 }) },
      undoable: true,
    }),
    ledgerHistoryLine({
      action: 'add_invoice',
      targetId: 'inv_convex_2026-09',
      at: Date.UTC(2026, 9, 12, 8),
      actor: SAM,
      metadata: { next: fields() },
    }),
  ],
  truncated: false,
};

/** Every invoice's history, as the board's *Invoice history* lists it. */
export const INVOICES_HISTORY: LedgerHistoryView = {
  lines: [
    ledgerHistoryLine({
      action: 'add_invoice',
      targetId: 'inv_vercel_2026-09',
      at: Date.UTC(2026, 9, 14, 9),
      metadata: { next: fields({ provider: 'vercel', amountCents: 2_000, number: null }) },
      undoable: true,
    }),
    ...CONVEX_SEP_HISTORY.lines,
    ledgerHistoryLine({
      action: 'delete_invoice',
      targetId: 'inv_convex_2026-07',
      at: Date.UTC(2026, 9, 3, 10),
      metadata: { fields: fields({ month: '2026-07', amountCents: 2_500 }) },
    }),
    ledgerHistoryLine({
      action: 'add_invoice',
      targetId: 'inv_apple_2026-07',
      at: Date.UTC(2026, 9, 3, 9),
      metadata: {
        next: fields({
          provider: 'apple',
          month: '2026-07',
          monthsCovered: 12,
          amountCents: 9_900,
        }),
      },
    }),
  ],
  truncated: false,
};

/** Fly's price: $0.0032 from 1 July, then $0.0035 from 1 October (backdated, repricing 14 days). */
export const FLY_PRICE_HISTORY: LedgerHistoryView = {
  lines: [
    ledgerHistoryLine({
      action: 'set_rate',
      targetId: 'rate_fly_price_oct',
      at: Date.UTC(2026, 9, 14, 10),
      metadata: {
        meter: 'fly',
        kind: 'price',
        effectiveDay: Date.UTC(2026, 9, 1),
        version: { priceMicros: 3_500, stops: false },
        before: { priceMicros: 3_200, stops: false },
        repriced: { days: 14, beforeCents: 12, afterCents: 13 },
      },
      undoable: true,
    }),
    ledgerHistoryLine({
      action: 'set_rate',
      targetId: 'rate_fly_price_jul',
      at: Date.UTC(2026, 9, 3, 9),
      metadata: {
        meter: 'fly',
        kind: 'price',
        effectiveDay: Date.UTC(2026, 6, 1),
        version: { priceMicros: 3_200, stops: false },
        before: null,
        repriced: { days: 0, beforeCents: 0, afterCents: 0 },
      },
    }),
  ],
  truncated: false,
};

/** Open-Meteo's day limit, set once. */
export const OPEN_METEO_LIMIT_HISTORY: LedgerHistoryView = {
  lines: [
    ledgerHistoryLine({
      action: 'set_rate',
      targetId: 'rate_om_limit',
      at: Date.UTC(2026, 6, 3, 9),
      metadata: {
        meter: 'open-meteo',
        kind: 'limit',
        effectiveDay: Date.UTC(2026, 6, 1),
        version: { limitBase: 100_000, period: 'day', stops: false },
        before: null,
        repriced: null,
      },
    }),
  ],
  truncated: true,
};

/** Every rate's history (the Rates sheet's *Changed this season*). */
export const RATES_HISTORY: LedgerHistoryView = {
  lines: [...FLY_PRICE_HISTORY.lines, ...OPEN_METEO_LIMIT_HISTORY.lines],
  truncated: false,
};

/** Fly backdated to 1 October at $0.0035: fourteen days, $0.12 → $0.13. */
export const FLY_PREVIEW: LedgerRepricePreviewView = {
  meter: 'fly',
  from: Date.UTC(2026, 9, 1),
  to: Date.UTC(2026, 9, 14),
  days: 14,
  quantity: 38 * 60_000,
  beforeCents: 12,
  afterCents: 13,
  months: ['2026-10'],
};
