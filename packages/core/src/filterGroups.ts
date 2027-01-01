/**
 * **Where a filtered report goes on Latest** (D675, D676). A filter lets through a report that leaves out
 * the detail asked for (`matchesFilters`), and the list says so: what gives the detail comes first, then,
 * for a thickness, what has a reading under the figure too, then what doesn't give it.
 *
 * ⚠ **A heading says what was reported, and never that it's better ice (D3).** The thickness in the first
 * group's is the one the reader typed. Nothing here ranks a lake.
 */

import type { FeedCardData, LeftOutReport, PostCardData } from './feed';
import type { FeedFilters, FilterableReading, FilterableReport } from './feedFilters';
import { type LakeAxis, partNoun } from './lakeParts';
import { iceTypeKeys, surfaceTagKeys } from './reportFields';
import { thinIceLabel } from './reportHazards';
import { thicknessBandOf } from './reportSheet';
import { guessed, humanizeEnum, SKATE_QUALITY_LABELS, THICKNESS_METHOD_LABELS } from './reportView';
import { THICKNESS_BOX_UNIT } from './thicknessEntry';
import {
  asTypedOf,
  formatThickness,
  type ThicknessFigure,
  thicknessFloorShown,
} from './thicknessShown';
import { fewPokes } from './thinIce';
import type { ThicknessMethod } from './types';
import type { Units } from './units';
import { describeWhere } from './where';

/** The groups, in the order they're read. */
export const FILTER_GROUPS = ['gives', 'someUnder', 'leavesOut'] as const;
export type FilterGroup = (typeof FILTER_GROUPS)[number];

/** One reading as a card says it: its figure or its pokes, whose it is, and where, in words. */
export interface ReadingSaid extends ThicknessFigure {
  method: ThicknessMethod;
  pokeCount?: number;
  /** *at the north end*: only the words, never a point. Absent where the author didn't say. */
  place?: string;
}

/** What the server says of a report against the filters it was asked with. Only for one that passed them. */
export interface FilterFit {
  group: FilterGroup;
  /** The thickness asked for, where one was: a converted figure is shown on its own side of it. */
  floorCm?: number;
  /** In the middle group: the thickest reading, when another is the thinnest. */
  thickest?: ReadingSaid;
  /** In the middle group: the thinnest, which the filter's figure alone would have hidden. */
  thinnest?: ReadingSaid;
}

// ── What was asked ──────────────────────────────────────────────────────────────────────────────

type Detail = 'quality' | 'thickness' | 'ice' | 'surface' | 'snow';

/**
 * The details a report can leave out, that these filters ask for. A lake's distance, its weather and the
 * report's age aren't among them: we know those of every report.
 */
function detailsAsked(filters: FeedFilters): Detail[] {
  const asked: Detail[] = [];
  if (filters.qualityFloor !== undefined) asked.push('quality');
  if (filters.thicknessFloorCm) asked.push('thickness');
  if (filters.iceTypes?.length) asked.push('ice');
  if (filters.surfaceTags?.length) asked.push('surface');
  if (filters.noSnow) asked.push('snow');
  return asked;
}

/** Do these filters put the list in groups? */
export const filtersGroup = (filters: FeedFilters): boolean => detailsAsked(filters).length > 0;

// ── Which group ─────────────────────────────────────────────────────────────────────────────────

const lowestCm = (r: ThicknessFigure) => r.valueCm ?? r.minCm;
const highestCm = (r: ThicknessFigure) => r.valueCm ?? r.maxCm ?? r.minCm;

/**
 * A spot that gave way: in a poke or two, whatever was guessed beside them (D502), or with no figure. One
 * that didn't hold and has a figure goes by the figure, and keeps its thin-ice mark.
 */
const gaveWay = (r: FilterableReading) =>
  fewPokes(r) || (r.supportable === false && lowestCm(r) === undefined);

/**
 * Might this reading be of ice under the figure? One that gave way counts, and so does a range that starts
 * under it, and an *at least* that doesn't reach it: how thick that was, nobody said.
 */
const mayBeUnder = (r: FilterableReading, floorCm: number) =>
  gaveWay(r) || (lowestCm(r) ?? floorCm) < floorCm;

/**
 * Does the report say there was no snow, and nothing anywhere that there was? One that describes the surface
 * and never mentions snow says neither: the filter lets it through, and the heading can't speak for it.
 */
function saysNoSnow({ snow, sawSnow }: FilterableReport): boolean {
  if (snow === undefined || sawSnow === true) return false;
  const { coverage, depthCm, drifts, plowedPath } = snow;
  const some =
    (coverage ?? 'none') !== 'none' ||
    (depthCm ?? 0) > 0 ||
    (drifts ?? 'none') !== 'none' ||
    plowedPath === true;
  return !some && (coverage === 'none' || depthCm === 0);
}

/**
 * The group of a report that passed `filters`. With several asked for, it gives all of them or it goes
 * last; a reading under the figure outranks a detail left out, since it's the one to know about.
 */
export function filterGroupOf(report: FilterableReport, filters: FeedFilters): FilterGroup {
  const readings = report.iceThickness?.readings ?? [];
  const figured = readings.some((r) => lowestCm(r) !== undefined);
  const gives: Record<Detail, () => boolean> = {
    quality: () => report.skateQuality !== undefined,
    thickness: () => figured,
    ice: () => iceTypeKeys(report.iceTypes).length > 0,
    surface: () => surfaceTagKeys(report.surfaceTags).length > 0,
    snow: () => saysNoSnow(report),
  };
  const floorCm = filters.thicknessFloorCm;
  if (floorCm && figured && readings.some((r) => mayBeUnder(r, floorCm))) return 'someUnder';
  return detailsAsked(filters).every((detail) => gives[detail]()) ? 'gives' : 'leavesOut';
}

/** Where a reading was, to follow its figure: *at the north end*, *near Apple Island*. */
function readingPlace(
  reading: FilterableReading,
  bayNames?: Readonly<Record<string, string>>,
  axisDeg?: LakeAxis,
): string | undefined {
  const { where } = reading;
  const spot = where?.point !== undefined || reading.coord !== undefined;
  if (where === undefined) return spot ? 'at one spot' : undefined;
  const { extent: _extent, ...part } = where;
  const { sector } = part;
  const words = describeWhere(part, bayNames, axisDeg);
  if (words === '') return spot ? 'at one spot' : undefined;
  if (sector === 'near_shore') return words;
  if (sector === 'head' || sector === 'mouth') return `at ${words}`;
  if (sector === 'middle') return `in the ${words}`;
  if (sector !== undefined) {
    // By the part alone: a landmark's name or the author's words after it can say *end* or *side* too.
    const noun = partNoun(sector, part.subAreaId === undefined ? axisDeg : undefined);
    return `${noun === 'end' ? 'at' : noun === 'side' ? 'on' : 'in'} the ${words}`;
  }
  const inBay = part.subAreaId !== undefined && bayNames?.[part.subAreaId] !== undefined;
  return inBay ? `in ${words}` : words;
}

/** The thinnest of a report's readings, and nothing is thinner than a spot that gave way. */
export function thinnestReading(
  readings: readonly FilterableReading[],
): FilterableReading | undefined {
  const thin = (r: FilterableReading) =>
    gaveWay(r) ? -1 : (lowestCm(r) ?? Number.POSITIVE_INFINITY);
  return readings.reduce<FilterableReading | undefined>(
    (a, b) => (a === undefined || thin(b) < thin(a) ? b : a),
    undefined,
  );
}

/**
 * A passed report's group, and in the middle one the two readings its card gives. `bayNames` and `axisDeg`
 * are only for the thinnest's place ({@link thinnestReading}).
 */
export function filterFitOf(
  report: FilterableReport,
  filters: FeedFilters,
  ground: { bayNames?: Readonly<Record<string, string>>; axisDeg?: LakeAxis } = {},
): FilterFit {
  const group = filterGroupOf(report, filters);
  const readings = report.iceThickness?.readings ?? [];
  const thinnest = thinnestReading(readings);
  const asked = {
    group,
    ...(filters.thicknessFloorCm ? { floorCm: filters.thicknessFloorCm } : {}),
  };
  if (group !== 'someUnder' || thinnest === undefined) return asked;
  const others = readings.filter((r) => r !== thinnest && !gaveWay(r) && lowestCm(r) !== undefined);
  const thickest = others.reduce<FilterableReading | undefined>(
    (a, b) => (a === undefined || (highestCm(b) ?? 0) > (highestCm(a) ?? 0) ? b : a),
    undefined,
  );
  const place = readingPlace(thinnest, ground.bayNames, ground.axisDeg);
  return {
    ...asked,
    ...(thickest ? { thickest: readingSaid(thickest) } : {}),
    thinnest: { ...readingSaid(thinnest), ...(place !== undefined ? { place } : {}) },
  };
}

function readingSaid(r: FilterableReading): ReadingSaid {
  const asTyped = asTypedOf(r);
  return {
    // Every stored reading says; one that didn't is never taken for a measurement.
    method: r.method ?? 'estimated',
    ...(r.valueCm !== undefined ? { valueCm: r.valueCm } : {}),
    ...(r.minCm !== undefined ? { minCm: r.minCm } : {}),
    ...(r.maxCm !== undefined ? { maxCm: r.maxCm } : {}),
    ...(asTyped ? { asTyped } : {}),
    ...(fewPokes(r) && r.pokeCount !== undefined ? { pokeCount: r.pokeCount } : {}),
  };
}

// ── The words ───────────────────────────────────────────────────────────────────────────────────

/**
 * `3 in`, `at least 2 in`, `up to 3 1/2 in`, `through in 1 poke`, and whose it is when nobody measured it: a guess
 * is *about 3 in (estimated)*, as on the report.
 */
function saidFigure(said: ReadingSaid, units: Units, askedCm: number | undefined): string {
  const { pokeCount, place: _place, ...figure } = said;
  const whose = said.method === 'measured' ? '' : ` (${THICKNESS_METHOD_LABELS[said.method]})`;
  if (pokeCount !== undefined)
    return pokeCount === 0
      ? 'through without a poke'
      : `through in ${pokeCount} ${pokeCount === 1 ? 'poke' : 'pokes'}`;
  const { valueCm, minCm, maxCm, asTyped } = figure;
  // One with only a top is stored from nothing, and nobody said there was none. It's *at most* on the
  // sheet, so its figure is one it may be: *up to*, as typed. The quick row's *Under 2″* says under.
  const topOnly = valueCm === undefined && minCm === 0 && maxCm !== undefined;
  const top = asTyped?.high ? { asTyped: { unit: asTyped.unit, low: asTyped.high } } : {};
  const shown = formatThickness(topOnly ? { valueCm: maxCm, ...top } : figure, units, askedCm);
  if (shown === null) return `a spot that didn’t hold${said.method === 'told' ? whose : ''}`;
  const floor = /\+/.test(shown);
  const text = shown.replace('+', '').replace('″', ` ${THICKNESS_BOX_UNIT.us.short}`);
  if (floor) return `at least ${guessed(said.method, text)}${whose}`;
  if (!topOnly) return `${guessed(said.method, text)}${whose}`;
  if (text.startsWith('under ')) return `${text}${whose}`;
  const band =
    asTyped === undefined && thicknessBandOf({ ...figure, method: said.method }) !== null;
  return `${band ? 'under' : 'up to'} ${text}${whose}`;
}

/** A middle-group card's line: `3 in, and 1.75 in near the inlet`. `null` on every other card. */
export function thicknessSpreadLine(
  fit: FilterFit | undefined,
  units: Units = 'us',
): string | null {
  if (fit?.thinnest === undefined) return null;
  const { place } = fit.thinnest;
  const thin = `${saidFigure(fit.thinnest, units, fit.floorCm)}${place !== undefined ? ` ${place}` : ''}`;
  const line =
    fit.thickest !== undefined
      ? `${saidFigure(fit.thickest, units, fit.floorCm)}, and ${thin}`
      : thin;
  return `${line.charAt(0).toUpperCase()}${line.slice(1)}`;
}

const anyOf = (keys: readonly string[]) =>
  keys
    .map((key, i) => (i === 0 ? humanizeEnum(key) : humanizeEnum(key).toLowerCase()))
    .join(' or ');

/**
 * What the groups are called for these filters, in the reader's units. One detail asked for is named; with
 * several, one plain heading stands for them all. Empty when nothing asked for can be left out.
 */
export function filterGroupHeadings(
  filters: FeedFilters,
  units: Units = 'us',
): { key: FilterGroup; label: string }[] {
  const asked = detailsAsked(filters);
  const [only, ...more] = asked;
  if (only === undefined) return [];
  const figure = `${thicknessFloorShown(filters.thicknessFloorCm, units)} ${THICKNESS_BOX_UNIT[units].short}`;
  const quality = filters.qualityFloor ?? 'good';
  const words: Record<Detail, [gives: string, leavesOut: string]> = {
    quality: [
      `Rated ${SKATE_QUALITY_LABELS[quality].toLowerCase()}${quality === 'great' ? '' : ' or better'}`,
      'No quality given',
    ],
    // *Given*: a guess is taken at its figure, and a poke count beside it, or a spot that only held, is
    // no thickness.
    thickness: [`Every thickness given is ${figure} or more`, 'No thickness given'],
    ice: [`${anyOf(filters.iceTypes ?? [])} reported`, 'No ice type given'],
    surface: [`${anyOf(filters.surfaceTags ?? [])} reported`, 'No surface given'],
    snow: ['Reported with no snow', 'Some snow, or snow not mentioned'],
  };
  const [gives, leavesOut] =
    more.length > 0 ? ['Matches your filters', 'Missing something you asked for'] : words[only];
  return [
    { key: 'gives', label: gives },
    ...(asked.includes('thickness')
      ? [{ key: 'someUnder' as const, label: `Some readings are, or may be, under ${figure}` }]
      : []),
    { key: 'leavesOut', label: leavesOut },
  ];
}

// ── A post in groups, and the warnings further down ─────────────────────────────────────────────

/**
 * A post's lakes that go in `group`, as a post of their own, or `null` when it has none there. One post can
 * be in more than one group: a lake is never under a heading that isn't true of it.
 */
export function postInGroup(post: PostCardData, group: FilterGroup): PostCardData | null {
  const reports = post.reports.filter((r) => r.filterFit?.group === group);
  if (reports.length === 0) return null;
  const elsewhere = post.reports.length - reports.length;
  return elsewhere === 0 ? post : { ...post, reports, elsewhereCount: elsewhere };
}

/** The line under a post some of whose lakes are in another group. */
export const elsewhereLabel = (count: number): string | null =>
  count <= 0
    ? null
    : `${count} more ${count === 1 ? 'lake' : 'lakes'} from this post under another heading`;

const WARNINGS: readonly { is: (r: LeftOutReport) => boolean; words: string }[] = [
  { is: (r) => r.wentThrough === true, words: 'someone through the ice' },
  { is: (r) => r.suitability === 'dont_go', words: 'Don’t go' },
  // A reading of it, or its author's mark on the map (D655): a card says both.
  { is: (r) => thinIceLabel(r) !== null, words: 'thin ice' },
];

/** The reports here that warn of something, and of what, in words; `null` with none. */
export function warningsAmong<T extends LeftOutReport>(
  reports: readonly T[],
): { warned: [T, ...T[]]; said: string } | null {
  const [first, ...rest] = reports.filter((r) => WARNINGS.some((w) => w.is(r)));
  if (first === undefined) return null;
  const warned: [T, ...T[]] = [first, ...rest];
  const kinds = WARNINGS.filter((w) => warned.some(w.is)).map((w) => w.words);
  const last = kinds.pop() as string;
  return { warned, said: kinds.length > 0 ? `${kinds.join(', ')} and ${last}` : last };
}

/**
 * What a reader at the top should know of the reports further down: one that says *Don't go*, thin ice, or
 * that someone went through, lower in the list than its day would have put it. `null` with none.
 */
export function warningsBelow(
  reports: readonly FeedCardData[],
): { count: number; line: string; firstReportId: string } | null {
  const among = warningsAmong(reports);
  if (among === null) return null;
  const { warned, said } = among;
  const many = warned.length !== 1;
  return {
    count: warned.length,
    line: `${warned.length} ${many ? 'reports' : 'report'} further down ${many ? 'have' : 'has'} a warning: ${said}.`,
    firstReportId: warned[0].reportId,
  };
}
