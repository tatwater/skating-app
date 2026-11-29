import {
  BODY_FEATURE_TYPE_LABELS,
  type BodyFeatureType,
  hazardTypeLabel,
  patternRef,
  waterBodyDisplayName,
  winterWords,
} from '@skating/core';

import { dayMonth } from '../../../shell/consoleTime';
import type { CorpusCan, CorpusItemOf, CorpusRowOf } from '../../corpusTypes';
import { PROMOTION_WORDS as W } from './promotionWords';

/**
 * **A Promotion candidates row or item → what board 4.9 draws** (B01-7d), pure, so each rule is tested
 * without a page. Every fact is the server's (`lib/corpusViews/promotion.ts`): a pin of last winter
 * the season's pass opened with (its task), cross-lake. Nothing here says anything about the ice
 * (D3): a candidate is a pin someone reported, its line a count of confirmations and votes.
 */

export type PromotionItem = CorpusItemOf<'promotion'>;
export type PromotionRow = CorpusRowOf<'promotion'>;

export type PromotionVerb = 'promoteCandidate' | 'leaveHidden' | 'reopenCandidate';

export type PromotionDecision =
  | { verb: 'promoteCandidate'; type: BodyFeatureType; note: string; reason: string }
  | { verb: 'leaveHidden'; reason: string }
  | { verb: 'reopenCandidate' };

// ── The season line ─────────────────────────────────────────────────────────────────────────────

const DAY_MS = 86_400_000;
/** The line's first day of the season (1 November; 1 July is day 0) and its span, November–March. */
export const LINE_FIRST_DAY = 123;
export const LINE_DAYS = 151;
/** Each month's first day on the line, from its start. */
export const LINE_MONTHS = [0, 30, 61, 92, 120] as const;

/** An instant's place across the season's line, 0 at 1 November to 1 at 31 March, clamped (UTC). */
export function linePlace(season: number, at: number): number {
  const day = (at - Date.UTC(season, 6, 1)) / DAY_MS;
  return Math.min(1, Math.max(0, (day - LINE_FIRST_DAY) / LINE_DAYS));
}

/** The season line as drawn: the report, each confirmation, the run solid, its end, the archive stop. */
export type SeasonLineView = {
  reported: number;
  confirmations: number[];
  /** Where the solid run ends (the last confirmation, or the report). */
  lastConfirmed: number;
  /** Where the dotted tail ends: the archive by votes, or the season's end. */
  end: number;
  archived: { place: number; words: string } | null;
  capped: boolean;
  aria: string;
};

/** The season a pin's report falls in, from the row's facts (its first instant's July). */
export function seasonOfReport(at: number): number {
  const d = new Date(at);
  return d.getUTCMonth() >= 6 ? d.getUTCFullYear() : d.getUTCFullYear() - 1;
}

export function seasonLineView(
  row: Pick<PromotionRow, 'reported' | 'line'>,
  timeZone?: string,
): SeasonLineView {
  const season = seasonOfReport(row.reported.at);
  const place = (at: number) => linePlace(season, at);
  const confirmations = [...row.line.confirmations].sort((a, b) => a - b).map(place);
  const reported = place(row.reported.at);
  const archived =
    row.line.healedAt === null
      ? null
      : {
          place: place(row.line.healedAt),
          words: W.archivedByVotes(dayMonth(row.line.healedAt, timeZone)),
        };
  return {
    reported,
    confirmations,
    lastConfirmed: Math.max(reported, confirmations.at(-1) ?? reported),
    end: archived?.place ?? 1,
    archived,
    capped: row.line.capped,
    aria: W.lineLabel(
      dayMonth(row.reported.at, timeZone),
      row.line.confirmations.length,
      row.line.healedAt === null ? null : dayMonth(row.line.healedAt, timeZone),
    ),
  };
}

// ── The card ────────────────────────────────────────────────────────────────────────────────────

export type PromotionCardView = {
  kind: string;
  becomes: string;
  alsoPattern: string | null;
  title: string;
  sub: string;
  facts: { text: string; tone: 'default' | 'warn' }[];
  description: string | null;
};

/** *Point, 8 m radius*: the pin's shape in words. */
export function shapeText(shape: PromotionRow['shape']): string {
  return W.shapeWords(shape.kind, shape.radiusMeters ?? shape.bufferMeters);
}

export function promotionCardView(row: PromotionRow, timeZone?: string): PromotionCardView {
  const lake = waterBodyDisplayName(row.lake);
  const when = dayMonth(row.reported.at, timeZone);
  return {
    kind: hazardTypeLabel(row.type),
    becomes: BODY_FEATURE_TYPE_LABELS[row.becomes],
    alsoPattern:
      row.alsoPattern === null ? null : W.alsoPattern(row.alsoPattern.seen, row.alsoPattern.window),
    title: row.place === null ? lake : `${lake} · ${row.place}`,
    sub: [row.town, shapeText(row.shape)]
      .filter((p): p is string => p !== null && p !== '')
      .join(' · '),
    facts: [
      {
        text:
          row.reported.by === null
            ? W.reportedOn(when)
            : W.reportedBy(when, row.reported.by.displayName),
        tone: 'default',
      },
      { text: W.confirmed(row.confirms), tone: 'default' },
      row.gone === 0
        ? { text: W.noGoneVotes, tone: 'default' }
        : { text: W.goneVotes(row.gone), tone: 'warn' },
    ],
    description: row.description,
  };
}

// ── The item ────────────────────────────────────────────────────────────────────────────────────

export function offered(item: { can: CorpusCan }, verb: PromotionVerb): boolean {
  return item.can[verb] === null;
}

/**
 * The refusals said once in the body — none on a decided pin: its `can` holds the lock's words,
 * which the frame's decided line already says (as Name conflicts' rule).
 */
export function refusalsSaid(item: { can: CorpusCan; decided: unknown }): string[] {
  if (item.decided !== null) return [];
  const out: string[] = [];
  for (const v of ['promoteCandidate', 'leaveHidden'] as const) {
    const r = item.can[v];
    if (typeof r === 'string' && !out.includes(r)) out.push(r);
  }
  return out;
}

/** *Last winter*'s facts: when, how often confirmed and the last time. */
export function lastWinterFacts(
  item: PromotionItem,
  timeZone?: string,
): { winter: string; reported: string; confirmed: string; by: string | null } {
  const at = item.confirmations.map((c) => c.at);
  const last = at.length === 0 ? null : dayMonth(Math.max(...at), timeZone);
  const year = new Intl.DateTimeFormat('en-US', { year: 'numeric', timeZone }).format(
    item.reported.at,
  );
  return {
    winter: winterWords(item.season),
    reported: `${dayMonth(item.reported.at, timeZone)} ${year}`,
    confirmed: W.confirmedTimes(item.confirms, last),
    by: item.reported.by?.displayName ?? null,
  };
}

/** *Recurrence →*: the pattern holding the pin, opened in its lane (GR37). */
export function patternPath(id: string): string {
  return `/admin/corpus?lane=recurrence&item=${encodeURIComponent(patternRef(id))}`;
}

/** *Open in Body →*: the lake's Hazards tab, where the pin is. */
export const pinBodyPath = (bodyId: string): string =>
  `/admin/body/${encodeURIComponent(bodyId)}?tab=hazards`;

export const typeWords = (type: BodyFeatureType): string => BODY_FEATURE_TYPE_LABELS[type];

export function receiptOf(item: PromotionItem, d: PromotionDecision): { title: string } {
  const lake = waterBodyDisplayName(item.lake);
  switch (d.verb) {
    case 'promoteCandidate':
      return { title: W.promotedReceipt(lake, typeWords(d.type)) };
    case 'leaveHidden':
      return { title: W.leftHiddenReceipt(lake) };
    case 'reopenCandidate':
      return { title: W.reopenedReceipt(lake) };
  }
}
