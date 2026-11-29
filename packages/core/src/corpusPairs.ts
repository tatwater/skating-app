/**
 * **Two bodies that may be one: why they were flagged, and what differs between them** (B01-7b,
 * D320) — the Duplicates lane's words and comparisons, shared by the server's rows and items and
 * the page.
 *
 * A pair is compared on its stored facts, never on its outlines (a partner can be a large lake, and
 * a row reads its library row): the outline is stood for by its box and its area. The words are
 * invented, for the copy pass. Nothing here says or implies anything about the ice (D3): a pair is a
 * question about the record, never about conditions.
 */

import { sharePercent } from './sharePercent';
import { sameDisplayName } from './confidence';
import type { BBox } from './geometry';

/**
 * What flagged a pair, stored per partner beside `duplicateCandidateIds` (`dedupEvidence`, GR4):
 * a skater's drawing over a body we carry (D36's match-on-create), two records sharing a catalog id
 * (`importCanonical`), the A07a reconciliation, or the merge's own overlap sweep (with its IoU).
 */
export const DEDUP_REASONS = [
  'create-overlap',
  'catalog-id',
  'reconciliation',
  'import-overlap',
] as const;
export type DedupReason = (typeof DEDUP_REASONS)[number];

/**
 * The fields a pair is compared on, in board order (*Side by side*, and the row's *What differs*).
 * Settled by S4 as the seams' first list: the board's rows name *Name*, *States*, *Outline*,
 * *Class*, *External id* and the inspector's table *Source*, *Place*, *Acres*.
 */
export const PAIR_FIELDS = [
  'name',
  'source',
  'externalId',
  'place',
  'states',
  'cls',
  'acres',
  'outline',
] as const;
export type PairField = (typeof PAIR_FIELDS)[number];

/**
 * One side of a pair as the comparison reads it: the stored facts, never the outline itself
 * (`bbox` and the area stand for it).
 */
export type PairFacts = {
  name: string;
  type: string;
  source: string;
  externalId?: string;
  /** The row's place ("Littleton, NH"); `''` with none on file. */
  place?: string;
  states?: readonly string[];
  surfaceAreaSqM?: number;
  bbox?: BBox;
};

/** What a pair's flag recorded (`dedupEvidence`), as the words read it; `null` where nothing did. */
export type PairEvidence = { reason: DedupReason | null; iou: number | null };

/** Two areas differ past this share of the larger (Moore Reservoir's 3,052 / 3,071 ac do not). */
export const PAIR_ACRES_TOLERANCE = 0.1;
/** Two outlines differ when their boxes overlap less than this (intersection over union). */
export const PAIR_OUTLINE_BOX_IOU = 0.8;

/** The source a skater's drawing carries. */
const DRAWN = 'user';

/**
 * **The fields on which `a` and `b` differ, in {@link PAIR_FIELDS} order.** Symmetric in its sides.
 *
 * - *Name*: two spellings a reader would take for different names (`sameDisplayName`, the queue's
 *   own bar — `Lake Eden` / `Eden Lake` differ, `Moore Reservoir` twice does not).
 * - *Source*: only a skater's drawing set against a catalog's record. Two catalogs drawing one water
 *   is the question's premise, not a difference worth a column.
 * - *External id*: only within one source — a catalog publishing one water twice (*Catalog twice*,
 *   *External id only*). Two catalogs' ids are never comparable.
 * - *Place* and *States*: as stored, case and order aside; a side with none on file differs from
 *   nothing.
 * - *Class*: the stored class.
 * - *Acres*: more than {@link PAIR_ACRES_TOLERANCE} of the larger apart; unknown on either side is
 *   no difference.
 * - *Outline*: the boxes overlapping less than {@link PAIR_OUTLINE_BOX_IOU} (the outline itself is
 *   never read here); unknown on either side is no difference.
 */
export function pairDifferences(a: PairFacts, b: PairFacts): PairField[] {
  const differs: Record<PairField, boolean> = {
    name: !sameDisplayName(a.name, b.name),
    source: a.source !== b.source && (a.source === DRAWN || b.source === DRAWN),
    externalId:
      a.source === b.source &&
      a.externalId !== undefined &&
      b.externalId !== undefined &&
      a.externalId !== b.externalId,
    place: placesDiffer(a.place, b.place),
    states: statesDiffer(a.states, b.states),
    cls: a.type !== b.type,
    acres: acresDiffer(a.surfaceAreaSqM, b.surfaceAreaSqM),
    outline:
      a.bbox !== undefined && b.bbox !== undefined && boxIoU(a.bbox, b.bbox) < PAIR_OUTLINE_BOX_IOU,
  };
  return PAIR_FIELDS.filter((field) => differs[field]);
}

function placesDiffer(a: string | undefined, b: string | undefined): boolean {
  const x = (a ?? '').trim().toLowerCase();
  const y = (b ?? '').trim().toLowerCase();
  return x !== '' && y !== '' && x !== y;
}

function statesDiffer(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  if (a === undefined || b === undefined || a.length === 0 || b.length === 0) return false;
  const key = (s: readonly string[]) =>
    [...new Set(s.map((x) => x.toUpperCase()))].sort().join(',');
  return key(a) !== key(b);
}

function acresDiffer(a: number | undefined, b: number | undefined): boolean {
  if (a === undefined || b === undefined || a <= 0 || b <= 0) return false;
  return Math.abs(a - b) / Math.max(a, b) > PAIR_ACRES_TOLERANCE;
}

/** Two boxes' intersection over union, in degrees (a box is small; its distortion cancels out). */
export function boxIoU(a: BBox, b: BBox): number {
  const w = Math.min(a.maxLng, b.maxLng) - Math.max(a.minLng, b.minLng);
  const h = Math.min(a.maxLat, b.maxLat) - Math.max(a.minLat, b.minLat);
  const inter = w > 0 && h > 0 ? w * h : 0;
  const area = (x: BBox) => Math.max(0, x.maxLng - x.minLng) * Math.max(0, x.maxLat - x.minLat);
  const union = area(a) + area(b) - inter;
  return union > 0 ? inter / union : a.minLat === b.minLat && a.minLng === b.minLng ? 1 : 0;
}

/** Each reason's clause (invented, for the copy pass). */
export const PAIR_REASON_WORDS: Readonly<Record<DedupReason, string>> = {
  'catalog-id': 'both records carry the same catalog id',
  'create-overlap': 'a skater drew it over a body we carry',
  reconciliation: 'the catalogs’ reconciliation matched them',
  'import-overlap': 'the merge found their outlines overlapping',
};

/** What the words say when no flag recorded why. */
export const PAIR_REASON_UNRECORDED = 'nothing recorded why they were flagged';

/**
 * *Why they are one body*: the names, the overlap and the stored reason, in one sentence (invented,
 * for the copy pass) — *Same name, outlines overlap 91 %, and both records carry the same catalog
 * id.* An overlap is drawn only where a flag measured it.
 */
export function pairWhy(evidence: PairEvidence, a: PairFacts, b: PairFacts): string {
  const parts: string[] = [];
  parts.push(
    sameDisplayName(a.name, b.name) ? 'Same name' : `Named ${a.name.trim()} and ${b.name.trim()}`,
  );
  if (evidence.iou !== null && Number.isFinite(evidence.iou)) {
    // Floored, as every overlap figure is (`sharePercent`): the row's and the legend's say the same.
    parts.push(`outlines overlap ${sharePercent(evidence.iou)} %`);
  }
  const why =
    evidence.reason !== null ? PAIR_REASON_WORDS[evidence.reason] : PAIR_REASON_UNRECORDED;
  const head = parts.join(', ');
  return `${head}, and ${why}.`;
}
