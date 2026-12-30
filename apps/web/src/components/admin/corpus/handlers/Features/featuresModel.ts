import { BODY_FEATURE_TYPE_LABELS, HAZARD_TYPE_LABELS, timingWindowLabel } from '@skating/core';

import { firstName, statusDate } from '../../../body/frame/bodyModel';
import { seasonYears } from '../../../shell/consoleTime';
import type { CorpusItemOf, CorpusRowOf } from '../../corpusTypes';
import { FEATURE_WORDS as W } from './featureWords';

/**
 * **A known feature → what board 4.10 draws** (B01-7d, GR44), pure, so each rule is tested without a
 * page: the card's lines, the inspector's chain (*Where it came from*), *Since then*, the demote's line
 * (GR49), which verb is drawn and the refusal said once. Every fact is the server's; a date is drawn in
 * the console's zone (the caller's), and nothing says anything about the ice (D3).
 */

export type FeatureRow = CorpusRowOf<'knownFeatures'>;
export type FeatureItem = CorpusItemOf<'knownFeatures'>;
export type FeatureVerb = 'demoteFeature' | 'reactivateFeature';

/** "Jan 2026": a month as a card's source line writes it, in the console's zone. */
export function monthYear(at: number, timeZone?: string): string {
  return new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric', timeZone }).format(at);
}

/** The feature's kind, as the board's kicker says it. */
export const typeWords = (type: FeatureRow['type']): string => BODY_FEATURE_TYPE_LABELS[type];

/** The card's lines: the kicker, the title, its lake (where the title isn't it), the source, demoted. */
export type FeatureCard = {
  kicker: string;
  title: string;
  lake: string | null;
  source: string;
  demoted: string | null;
};

/** A row's source line (*From a pattern · 3 of 4 winters*, *From a pin · Jan 2026*, *Drawn by …*). */
export function sourceLine(source: FeatureRow['source'], timeZone?: string): string {
  switch (source.kind) {
    case 'pattern':
      return W.fromPattern(source.seen, source.window);
    case 'pin':
      return W.fromPin(monthYear(source.at, timeZone));
    case 'drawn':
      return W.drawnBy(
        source.by === null ? null : firstName(source.by.displayName),
        monthYear(source.at, timeZone),
      );
  }
}

export function featureCard(row: FeatureRow, timeZone?: string): FeatureCard {
  return {
    kicker: typeWords(row.type),
    title: row.title,
    lake: row.lake === row.title ? null : row.lake,
    source: sourceLine(row.source, timeZone),
    demoted:
      row.active || row.demotedAt === null ? null : W.demotedIn(monthYear(row.demotedAt, timeZone)),
  };
}

/** One link of *Where it came from*: its head, an optional person, its line, and whether it is now. */
export type ChainLink = {
  key: string;
  head: string;
  person: string | null;
  /** Their photo. */
  personSrc?: string | undefined;
  sub: string | null;
  quote: string | null;
  now: boolean;
};

/**
 * **Where it came from** (board 4.10's chain): the pins and the pattern (or the pin, or *Drawn by
 * hand*), the promotion with who and why, then the feature — *drawn every winter since, until someone
 * demotes it* while on the map, *Demoted* with who and why once off it.
 */
export function chainOf(item: FeatureItem, timeZone?: string): ChainLink[] {
  const day = (at: number) => statusDate(at, timeZone);
  const links: ChainLink[] = [];
  const origin = item.origin;
  if (origin?.kind === 'pattern') {
    links.push({
      key: 'pins',
      head: W.pinsFrom(origin.pins, origin.people),
      person: null,
      sub:
        origin.seasons === null
          ? null
          : W.winterSpan(seasonYears(origin.seasons.first), seasonYears(origin.seasons.last)),
      quote: null,
      now: false,
    });
    const seen = item.source.kind === 'pattern' ? item.source : null;
    links.push({
      key: 'pattern',
      head: W.aPattern,
      person: null,
      sub:
        seen === null
          ? null
          : W.seenIn(
              seen.seen,
              seen.window,
              timingWindowLabel(origin.firstReported.p25, origin.firstReported.p75),
            ),
      quote: null,
      now: false,
    });
  } else if (origin?.kind === 'pin') {
    links.push({
      key: 'pin',
      head: W.aPin(HAZARD_TYPE_LABELS[origin.type]),
      person: null,
      sub: W.reportedBy(
        day(origin.at),
        origin.by === null ? null : firstName(origin.by.displayName),
      ),
      quote: null,
      now: false,
    });
  } else if (item.source.kind === 'drawn') {
    links.push({
      key: 'drawn',
      head: W.drawnByHand,
      person: item.source.by?.displayName ?? null,
      personSrc: item.source.by?.profileImageUrl,
      sub: day(item.createdAt),
      quote: null,
      now: false,
    });
  }
  if (item.promoted !== null) {
    links.push({
      key: 'promoted',
      head: W.promotedOn(day(item.promoted.at)),
      person: item.promoted.by?.displayName ?? null,
      personSrc: item.promoted.by?.profileImageUrl,
      sub: null,
      quote: item.promoted.reason,
      now: false,
    });
  }
  if (item.demoted === null) {
    links.push({
      key: 'feature',
      head: W.knownFeature,
      person: null,
      sub: W.drawnSince,
      quote: null,
      now: item.active,
    });
  } else {
    links.push({
      key: 'feature',
      head: W.knownFeature,
      person: null,
      sub: null,
      quote: null,
      now: false,
    });
    links.push({
      key: 'demoted',
      head: W.demotedOn(day(item.demoted.at)),
      person: item.demoted.by?.displayName ?? null,
      personSrc: item.demoted.by?.profileImageUrl,
      sub: W.offTheMap,
      quote: item.demoted.reason,
      now: true,
    });
  }
  return links;
}

/** *Since then*, or `null` where the board draws none (no pattern behind it). */
export function sinceLine(item: FeatureItem, timeZone?: string): string | null {
  if (item.source.kind !== 'pattern') return null;
  if (item.since === null) return W.sinceNotRecorded;
  return W.since(
    item.since.pins,
    item.since.latest === null ? null : statusDate(item.since.latest, timeZone),
  );
}

/**
 * **What the demote does, in its line** (GR49): a pattern in this season's pass goes back to
 * Recurrence; one no pass holds waits for next July's; a pin's or a drawn feature's says only that it
 * comes off the map. Never a word about the ice.
 */
export function demoteLine(item: FeatureItem): string {
  if (item.source.kind === 'pattern') {
    return item.patternInPass ? W.demoteToRecurrence : W.demoteWaits;
  }
  return item.source.kind === 'pin' ? W.demoteFromPin : W.demoteDrawn;
}

/** Whether `verb` is drawn on the item and allowed: its `can` holds it as `null`. */
export const offered = (item: Pick<FeatureItem, 'can'>, verb: FeatureVerb): boolean =>
  verb in item.can && item.can[verb] === null;

/**
 * The refusals said once in the body: the verb the item's state draws (*Demote* on the map,
 * *Reactivate* off it), where `can` refuses it — never a disabled button.
 */
export function refusalsSaid(item: Pick<FeatureItem, 'can'>): string[] {
  const out: string[] = [];
  for (const verb of ['demoteFeature', 'reactivateFeature'] as const) {
    const refused = item.can[verb];
    if (typeof refused === 'string') out.push(refused);
  }
  return out;
}

/** The head map's caption: on the map since it was made, or off it since its demote. */
export function mapCaption(
  item: Pick<FeatureItem, 'createdAt' | 'demoted'>,
  timeZone?: string,
): string {
  return item.demoted === null
    ? W.onTheMapSince(statusDate(item.createdAt, timeZone))
    : W.offTheMapSince(statusDate(item.demoted.at, timeZone));
}

/** *Open in Body →*: the lake's Hazards tab, this feature lit. */
export const featureBodyPath = (bodyId: string, featureId: string): string =>
  `/admin/body/${encodeURIComponent(bodyId)}?tab=hazards&lit=${encodeURIComponent(`feature:${featureId}`)}`;

/**
 * **A thumbnail's drawing** (GR44): each ring of the shape alone, north up, framed with 12 % of the
 * larger span round it, east–west scaled by the latitude's cosine so the shape keeps its own — a
 * closed ring (first point last) a filled outline, an open one a line. SVG path data per ring.
 */
export function thumbPaths(
  rings: readonly (readonly (readonly [number, number])[])[],
  size: number,
  pad = 0.12,
): { d: string; closed: boolean }[] {
  const pts = rings.flat();
  if (pts.length === 0) return [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [x, y] of pts) {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  const k = Math.cos((((minY + maxY) / 2) * Math.PI) / 180) || 1;
  const spanX = Math.max((maxX - minX) * k, 1e-9);
  const spanY = Math.max(maxY - minY, 1e-9);
  const scale = (size * (1 - 2 * pad)) / Math.max(spanX, spanY);
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const x = (lng: number) => Math.round((size / 2 + (lng - cx) * k * scale) * 10) / 10;
  const y = (lat: number) => Math.round((size / 2 - (lat - cy) * scale) * 10) / 10;
  return rings
    .filter((ring) => ring.length > 0)
    .map((ring) => {
      const first = ring[0] as readonly [number, number];
      const last = ring[ring.length - 1] as readonly [number, number];
      const closed = ring.length >= 4 && first[0] === last[0] && first[1] === last[1];
      if (ring.length === 1) {
        // A lone point: a dot at its place.
        return { d: `M${x(first[0])} ${y(first[1])}h0`, closed: false };
      }
      const d = `M${ring.map((p) => `${x(p[0])} ${y(p[1])}`).join('L')}${closed ? 'Z' : ''}`;
      return { d, closed };
    });
}
