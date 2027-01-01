/**
 * Pure feed-filter logic (Phase 04, decision #3) — the single source of truth both clients and the
 * `reports.listFeed` query narrate, so a report is included/excluded identically everywhere (D7/D40).
 * The feed is permissive by default (browse = pull): an empty filter set matches every report; each
 * field only *narrows*.
 *
 * ⚠️ Include-unknown semantics. Quality, thickness, and snow are optional on a report (only ~16% of
 * corpus reports carry a thickness reading). A quality/thickness floor therefore must NOT drop a
 * report that simply *omits* the attribute — otherwise a "≥4 in" filter hides ~84% of the feed. So
 * every attribute filter here treats a missing field as a PASS; only a present-but-below value fails.
 * A pass isn't a match: the list puts what leaves the detail out under a heading of its own (D675,
 * `filterGroupOf`).
 * The one hard filter is **distance**: a radius selection excludes out-of-band lakes outright — except
 * favorites, which are exempt from distance but still obey quality / snow / recency (decision #1).
 *
 * "No snow" keys off `surfaceTags` (`snow_covered` / `drifted`), never the sparse `snowCoverCm`.
 */

import {
  bandWithinRadius,
  type DriveTimeBand,
  type DriveTimeProfile,
  driveOrigin,
  isDriveTimeBand,
} from './driveTime';
import type { LatLng } from './geometry';
import { type ChipInput, iceTypeKeys, type Snow, surfaceTagKeys } from './reportFields';
import type { ThicknessReading } from './reportView';
import {
  ICE_TYPES,
  type IceType,
  SKATE_QUALITIES,
  type SkateQuality,
  SURFACE_TAGS,
  type SurfaceTag,
} from './types';
import { sanitizeWeatherFilter, type WeatherDiscoveryFilter } from './weatherDiscovery';
import type { Where } from './where';

/** Surface tags that mark a report as snow-covered — the basis for the "no snow" filter (decision #3). */
export const SNOW_SURFACE_TAGS: readonly SurfaceTag[] = ['snow_covered', 'drifted'];

/** Ascending skate-quality rank so a floor comparison is a simple `>=` (great is best). */
const QUALITY_RANK: Record<SkateQuality, number> = { poor: 0, fair: 1, good: 2, great: 3 };

/** A reading as the filters read it: its figure, and for its group and its card what else was said of it. */
export type FilterableReading = Partial<ThicknessReading> & { where?: Where; coord?: unknown };

/**
 * The report fields the filters read. All attribute fields optional — a report may omit any of them.
 * The chips arrive in either shape (A10) and are matched by key: a filter for black ice matches a
 * report that says "black ice, patches, north end", which is the include-unknown spirit of every
 * narrow here — the filter finds candidates, the card says where.
 */
export interface FilterableReport {
  skateEndTime: number;
  skateQuality?: SkateQuality;
  iceTypes?: readonly ChipInput<IceType>[];
  surfaceTags?: readonly ChipInput<SurfaceTag>[];
  iceThickness?: { readings: readonly FilterableReading[] };
  /** For which group it goes in, never for whether it shows. */
  snow?: Snow;
  /** It was seen snow-covered (`sightings`), which counts the same way. */
  sawSnow?: boolean;
}

/**
 * The persisted feed filter row (schema `profiles.feedFilterPrefs`; also the local-storage working
 * copy). Every field optional; all-undefined = show everything. `radiusMinutes` / `qualityFloor` are
 * the two coarse gates, the rest positive-selection narrows.
 */
export interface FeedFilters {
  /** Drive-time radius (off / 30 / 60 / 90). A HARD filter — favorites exempt (see `matchesFilters`). */
  radiusMinutes?: DriveTimeBand;
  /** Minimum overall quality (typically `good` / `great`). Include-unknown. */
  qualityFloor?: SkateQuality;
  /** Minimum ice thickness in cm. Include-unknown (reports without a reading pass). */
  thicknessFloorCm?: number;
  /** Exclude reports tagged snow-covered / drifted. */
  noSnow?: boolean;
  /** Ideal ice types — report must carry at least one (include-unknown: no ice type ⇒ pass). */
  iceTypes?: IceType[];
  /** Ideal surface types — report must carry at least one (include-unknown: no tag ⇒ pass). */
  surfaceTags?: SurfaceTag[];
  /** Only reports whose skate-end is within the last N hours. Applies to favorites too. */
  recencyHours?: number;
  /**
   * Weather-first discovery (A06h / D159, D166): *"at least N nights below T, no snow since"*. Read by
   * the feed, which then also lists matching **bodies** as their own cards (D165), and by the map,
   * which dims everything that does not match. Applies to reports as a hard narrow on the report's
   * body — favorites included, since the question is about the lake and not the person.
   */
  weather?: WeatherDiscoveryFilter;
  /**
   * The escape hatch (D159): keep the feed to reports even while a weather filter is active. Without
   * a weather filter it is inert — body cards only ever appear under one.
   */
  onlyReports?: boolean;
}

/** Per-report context the filters need beyond the report itself: its band, favorite flag, and `now`. */
export interface FilterContext {
  /** The report's water-body drive-time band (from `bandForCoord`), or `null` if out of range/no home. */
  band: DriveTimeBand | null;
  /** Whether the viewer has favorited this report's water body (distance-exempt, decision #1). */
  isFavorite: boolean;
  /** Current time (epoch ms), injected so recency is deterministic/testable. */
  now: number;
  /**
   * Whether the report's body satisfies `filters.weather`, resolved by the caller from the body's
   * filter-tier digest. Ignored when no weather filter is set. `undefined` under a weather filter
   * means the caller could not resolve it, and the report is dropped — a weather filter is a claim
   * about a lake, and a report from a lake nobody checked is not a match.
   */
  weatherMatched?: boolean;
}

/** Largest numeric thickness a reading asserts (a single value, or the upper end of a range). */
function readingUpperCm(reading: { valueCm?: number; maxCm?: number }): number | undefined {
  const candidate = reading.valueCm ?? reading.maxCm;
  return candidate !== undefined && Number.isFinite(candidate) ? candidate : undefined;
}

/** Does at least one array element appear in `wanted`? (Positive-selection intersection.) */
function intersects<T>(values: readonly T[], wanted: readonly T[]): boolean {
  return values.some((v) => wanted.includes(v));
}

/**
 * Does `report` survive `filters` for this viewer? The include-unknown rule above governs every
 * attribute gate; distance is the lone hard filter and favorites bypass it. An empty `filters`
 * returns `true` for every report (the permissive default).
 */
export function matchesFilters(
  report: FilterableReport,
  filters: FeedFilters,
  ctx: FilterContext,
): boolean {
  // Distance — HARD. Out-of-band lakes are dropped, unless this body is a favorite (decision #1).
  if (filters.radiusMinutes !== undefined && !ctx.isFavorite) {
    if (!bandWithinRadius(ctx.band, filters.radiusMinutes)) return false;
  }

  // Weather — HARD, favorites included (D166): the question is about the lake's cold chain, and a
  // favorited lake that has not frozen is still a lake that has not frozen.
  if (filters.weather !== undefined && ctx.weatherMatched !== true) return false;

  // Recency — applies to everyone, favorites included.
  if (filters.recencyHours !== undefined) {
    const cutoff = ctx.now - filters.recencyHours * 60 * 60 * 1000;
    if (report.skateEndTime < cutoff) return false;
  }

  // Quality floor — include-unknown (a report without a quality passes).
  if (filters.qualityFloor !== undefined && report.skateQuality !== undefined) {
    if (QUALITY_RANK[report.skateQuality] < QUALITY_RANK[filters.qualityFloor]) return false;
  }

  // Thickness floor — include-unknown. A report with readings must have one reaching the floor;
  // a report with no numeric reading passes (the field is simply unknown, not below). A lower-bound
  // reading (`minCm` alone, D195) reaches the floor when its bound does, and is otherwise *unknown*
  // rather than below — "at least 2 inches" says nothing about whether there were 4 — so it can
  // neither fail the report on its own nor rescue one whose other readings all fell short.
  if (filters.thicknessFloorCm !== undefined) {
    const floor = filters.thicknessFloorCm;
    const readings = report.iceThickness?.readings ?? [];
    const reaches = readings.some((r) => {
      const upper = readingUpperCm(r);
      return (upper !== undefined && upper >= floor) || (r.minCm !== undefined && r.minCm >= floor);
    });
    const known = readings.some((r) => readingUpperCm(r) !== undefined);
    if (!reaches && known) return false;
  }

  // No snow — exclude only reports that explicitly tag snow (include-unknown: no tags ⇒ pass).
  if (filters.noSnow && intersects(surfaceTagKeys(report.surfaceTags), SNOW_SURFACE_TAGS))
    return false;

  // Ideal ice types — include-unknown: a report carrying no ice type passes; one carrying types must
  // intersect the wanted set.
  if (filters.iceTypes && filters.iceTypes.length > 0) {
    const reported = iceTypeKeys(report.iceTypes);
    if (reported.length > 0 && !intersects(reported, filters.iceTypes)) return false;
  }

  // Ideal surface types — same include-unknown intersection rule.
  if (filters.surfaceTags && filters.surfaceTags.length > 0) {
    const reported = surfaceTagKeys(report.surfaceTags);
    if (reported.length > 0 && !intersects(reported, filters.surfaceTags)) return false;
  }

  return true;
}

/** Is its thickness all that kept this report out? With no figure asked for, nothing was. */
export function leftOutByThickness(
  report: FilterableReport,
  filters: FeedFilters,
  ctx: FilterContext,
): boolean {
  const { thicknessFloorCm, ...rest } = filters;
  return (
    thicknessFloorCm !== undefined &&
    !matchesFilters(report, { thicknessFloorCm }, ctx) &&
    matchesFilters(report, rest, ctx)
  );
}

/** Keep only the members of `wanted` present in `valid`, de-duplicated and order-preserving. */
function cleanEnumList<T extends string>(raw: unknown, valid: readonly T[]): T[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const seen = new Set<T>();
  for (const v of raw) {
    if (typeof v === 'string' && (valid as readonly string[]).includes(v)) seen.add(v as T);
  }
  return seen.size > 0 ? [...seen] : undefined;
}

/**
 * Coerce an untrusted filter blob (local storage or a client mutation arg) into a clean `FeedFilters`,
 * dropping anything malformed or out-of-domain. Single-sourced so the client persistence layer and the
 * server `setFeedFilterPrefs` sanitize identically (D37 — never trust the client's copy). Omitted /
 * invalid fields are simply absent from the result (⇒ that gate is off).
 */
export function sanitizeFeedFilters(raw: unknown): FeedFilters {
  const input = (raw ?? {}) as Record<string, unknown>;
  const filters: FeedFilters = {};

  if (isDriveTimeBand(input.radiusMinutes)) filters.radiusMinutes = input.radiusMinutes;

  if (
    typeof input.qualityFloor === 'string' &&
    (SKATE_QUALITIES as readonly string[]).includes(input.qualityFloor)
  ) {
    filters.qualityFloor = input.qualityFloor as SkateQuality;
  }

  if (
    typeof input.thicknessFloorCm === 'number' &&
    Number.isFinite(input.thicknessFloorCm) &&
    input.thicknessFloorCm >= 0
  ) {
    filters.thicknessFloorCm = input.thicknessFloorCm;
  }

  if (input.noSnow === true) filters.noSnow = true;

  const iceTypes = cleanEnumList(input.iceTypes, ICE_TYPES);
  if (iceTypes) filters.iceTypes = iceTypes;
  const surfaceTags = cleanEnumList(input.surfaceTags, SURFACE_TAGS);
  if (surfaceTags) filters.surfaceTags = surfaceTags;

  if (
    typeof input.recencyHours === 'number' &&
    Number.isFinite(input.recencyHours) &&
    input.recencyHours > 0
  ) {
    filters.recencyHours = input.recencyHours;
  }

  const weather = sanitizeWeatherFilter(input.weather);
  if (weather) filters.weather = weather;
  if (input.onlyReports === true) filters.onlyReports = true;

  return filters;
}

/**
 * The row without a drive time that has nowhere to start (D677): with no home and no travel base, no lake
 * is within any time, and a filter that can't tell leaves nothing out. `origin` is `driveOrigin`'s.
 */
export function withUsableRadius(filters: FeedFilters, origin: LatLng | undefined): FeedFilters {
  if (origin !== undefined || filters.radiusMinutes === undefined) return filters;
  const { radiusMinutes: _radiusMinutes, ...rest } = filters;
  return rest;
}

/**
 * What Latest asks for with the filters as chosen (D677): all of them, less a drive time while there's nowhere
 * to measure one from. A server from before that would answer it with no reports. `homeUnset` is that there's
 * nowhere, which isn't said of a profile still on its way (`undefined`) or of nobody's (`null`).
 */
export function filtersToAsk(
  chosen: FeedFilters,
  profile: DriveTimeProfile | null | undefined,
  now: number,
): { asked: FeedFilters; homeUnset: boolean } {
  const homeUnset = profile != null && driveOrigin(profile, now) === undefined;
  return { asked: homeUnset ? withUsableRadius(chosen, undefined) : chosen, homeUnset };
}

/** Does this filter row engage discovery at all — is there a weather filter to draw or list by? */
export function hasWeatherFilter(filters: FeedFilters): filters is FeedFilters & {
  weather: WeatherDiscoveryFilter;
} {
  return filters.weather !== undefined;
}

/** The row with the weather knob and its escape hatch cleared — what the map's "Clear" chip does. */
export function withoutWeatherFilter(filters: FeedFilters): FeedFilters {
  const { weather: _weather, onlyReports: _onlyReports, ...rest } = filters;
  return rest;
}

/**
 * The map's view of the row (D166): weather plus the drive-time radius, and nothing that describes a
 * report rather than a place. Quality floors and ice types would pass every body under the
 * include-unknown rule anyway; leaving them off is what makes the map's narrow mean something.
 */
export function mapFilters(filters: FeedFilters): Pick<FeedFilters, 'weather' | 'radiusMinutes'> {
  return {
    ...(filters.weather !== undefined ? { weather: filters.weather } : {}),
    ...(filters.radiusMinutes !== undefined ? { radiusMinutes: filters.radiusMinutes } : {}),
  };
}
