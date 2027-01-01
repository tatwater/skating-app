/**
 * The A10 report fields that grew a shape (D193–D195): located chips, the snow object, and the
 * accessors every reader goes through.
 *
 * ## Located chips
 *
 * `iceTypes` and `surfaceTags` were `string[]`; they are now `{ type, where?, note? }[]`, so
 * "black ice, north end" is one chip and not a chip plus a sentence. Every reader that only wants
 * the keys — the feed filters, D50 corroboration, the `black_ice` recommendation, the contradiction
 * settle, the card chips — goes through `iceTypeKeys` / `surfaceTagKeys` rather than mapping the
 * array itself, so the shape can move again without a twelve-file sweep, and so a reader that
 * *should* care about `where` (an aggregate saying "black ice" when the author said "black ice in
 * patches at the north end" — A10 §12.2) is findable by grepping for the accessor it bypasses.
 *
 * The accessors accept the **pre-widening** string form too. The mobile app on a phone that has not
 * updated still sends `string[]`, the offline queue may hold a draft written before the update, and
 * the validator normalizes both — but a reader over a row mid-backfill must not throw either.
 */

import type {
  IceType,
  Sighting,
  SnowCoverage,
  SnowDrift,
  SnowImpediment,
  SurfaceTag,
} from './types';
import type { Where } from './where';

export interface LocatedChip<T extends string> {
  type: T;
  where?: Where;
  /** A few words the chip could not say — "only near the inlet" — author-editable, per chip. */
  note?: string;
}

export type LocatedIceType = LocatedChip<IceType>;
export type LocatedSurfaceTag = LocatedChip<SurfaceTag>;
/**
 * What the author saw of the body rather than skated (D189, located by D210): "still open at the
 * south end", "frozen from Rocky Point to Kimball's". A list, like the chips, because one look at a
 * lake can see more than one state.
 */
export type LocatedSighting = LocatedChip<Sighting>;

/** A chip as a client may send it: the bare key (older clients, the quick-tap path) or the object. */
export type ChipInput<T extends string> = T | LocatedChip<T>;

/** The keys of a chip list, whichever shape it arrived in. Order preserved, duplicates kept. */
export function chipKeys<T extends string>(chips: readonly ChipInput<T>[] | undefined): T[] {
  if (!chips) return [];
  return chips.map((chip) => (typeof chip === 'string' ? chip : chip.type));
}

export function iceTypeKeys(chips: readonly ChipInput<IceType>[] | undefined): IceType[] {
  return chipKeys(chips);
}

export function surfaceTagKeys(chips: readonly ChipInput<SurfaceTag>[] | undefined): SurfaceTag[] {
  return chipKeys(chips);
}

/**
 * A report's sightings, located, whichever shape it holds: the D210 list, or the pre-D210 single
 * `sighting` a row mid-backfill or an older client's draft still carries. The list wins when both
 * are present — the validator refuses a report that sends both, so that is only ever a stale copy.
 */
export function sightingsOf(report: {
  sightings?: readonly ChipInput<Sighting>[];
  sighting?: Sighting;
}): LocatedChip<Sighting>[] {
  if (report.sightings !== undefined) return report.sightings.map(toLocatedChip);
  return report.sighting !== undefined ? [{ type: report.sighting }] : [];
}

/** Lift a bare key to the located shape; an object passes through untouched. */
export function toLocatedChip<T extends string>(chip: ChipInput<T>): LocatedChip<T> {
  return typeof chip === 'string' ? { type: chip } : chip;
}

/**
 * **The places a report says, less the ones nobody gave** (D724). A chip with no `where` is the whole lake
 * (D193), so one left empty beside another of its kind that has a place says more of the lake than its author
 * did: "Smooth, north end" and then "Smooth". It goes, and of several with none there's one. How much of it
 * they said (`extent`) is an answer, so one with only that stays.
 *
 * The sheet says what it holds through this (`selectedValues`), and the server takes a report through it
 * (`validateReportInput`), before anything compares its answers or puts one on the map.
 */
export function withoutEmptyPlaces<C extends LocatedChip<string>>(chips: readonly C[]): C[] {
  const empty = emptyPlacesIn(chips);
  return chips.filter((_, i) => !empty.has(i));
}

/** Which of these nobody gave a place, by where they stand in the list: what {@link withoutEmptyPlaces} leaves out. */
export function emptyPlacesIn(chips: readonly LocatedChip<string>[]): ReadonlySet<number> {
  const said = new Set(chips.flatMap((chip) => (chip.where === undefined ? [] : [chip.type])));
  const empty = new Set<number>();
  // No app writes a note on a chip, but of two with no place the one with somebody's words is the one to keep.
  const noted = new Set(
    chips.flatMap((c) => (c.where === undefined && c.note?.trim() ? [c.type] : [])),
  );
  chips.forEach((chip, i) => {
    if (chip.where !== undefined) return;
    if (said.has(chip.type) || (noted.has(chip.type) && !chip.note?.trim())) empty.add(i);
    else said.add(chip.type);
  });
  return empty;
}

/**
 * Snow as three facets and a depth (D194). Every field optional: a skater who says "lanes of black
 * ice through it" has said `coverage: 'lanes'` and nothing else, and that is a complete answer.
 *
 * `depthCm` replaces the old top-level `snowCoverCm` (backfilled here during the widen → narrow
 * sequence). Metric stored, imperial in (D25). A "dusting" chip writes `SNOW_DUSTING_CM`.
 */
export interface Snow {
  coverage?: SnowCoverage;
  impediment?: SnowImpediment;
  drifts?: SnowDrift;
  depthCm?: number;
  /** Someone has plowed a lane — a path exists whatever the coverage says. */
  plowedPath?: boolean;
}

/** The depth a "dusting" chip stores — under a centimeter, and honestly not a measurement. */
export const SNOW_DUSTING_CM = 0.5;

/** Does this snow object carry any information? `{}` is dropped by the validator, like an empty thickness section. */
export function snowIsEmpty(snow: Snow): boolean {
  return (
    snow.coverage === undefined &&
    snow.impediment === undefined &&
    snow.drifts === undefined &&
    snow.depthCm === undefined &&
    snow.plowedPath === undefined
  );
}
