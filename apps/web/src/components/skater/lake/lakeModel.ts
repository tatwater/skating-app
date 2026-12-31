import {
  AREA_UNIT,
  type BBox,
  formatDepth,
  freshnessLabel,
  type HazardFreshness,
  type HazardShape,
  type HazardTold,
  type HazardType,
  HEIGHT_UNIT,
  hazardDetailLine,
  hazardTypeLabel,
  healingTag,
  isHazardVisibleByDefault,
  isMeasuredDepthSource,
  isPassageMarker,
  lakeArea,
  lakeAreaWords,
  lakeLength,
  NO_KNOWN_HAZARDS,
  type PlaceNamesNear,
  shownDepth,
  shownHeight,
  stalenessCaveat,
  tellHazardsApart,
  UNREPORTED_HAZARDS_POSSIBLE,
  type Units,
  waterBodyClassLabel,
  yearIfOld,
} from '@skating/core';

import { type HazardStory, hazardSentence } from '../panels/panelTime';

/**
 * The lake sidebar's rules, as pure functions (B03 §1.1): what the header's facts say, what an In
 * view row says, what a hazard row and a report row say, and the hazard list's copy rule. Every
 * string a skater reads in the sidebar that is decided rather than read comes from here, so the
 * tests can hold the words — and, for the hazard list, prove the D3 rule over every count.
 *
 * **Nothing here describes the ice (D3).** A hazard's age is said as *confidence in the report*
 * (`freshnessLabel`, `stalenessCaveat`), never as a state of the water; a lake with nothing on its
 * list says so in the full sentence; a report's badges are the author's own claims, labeled as such.
 */

// ── The header's facts ──────────────────────────────────────────────────────────────────────

/**
 * One fact in the header's row: a kicker, the figure, and its unit beside it. **Units sit with the
 * values** (Review 3): the kicker reads `DEPTH AVG / MAX`, the figure `31 / 79`, the unit `ft`.
 */
export interface LakeFact {
  kicker: string;
  value: string;
  unit: string;
  /** A tooltip naming where the figure came from, when the source is worth naming. */
  title?: string;
}

type DepthSourceName = Parameters<typeof isMeasuredDepthSource>[0];

/** The depth fields a body or a bay carries. */
export interface DepthInput {
  meanDepthM?: number;
  maxDepthM?: number;
  meanDepthSource?: DepthSourceName;
  maxDepthSource?: DepthSourceName;
}

const usable = (v: number | undefined): v is number =>
  v !== undefined && Number.isFinite(v) && v > 0;

/** How deep, prefixed `~` when the source is a model rather than a survey. */
function deep(meters: number, source: DepthSourceName | undefined, units: Units): string {
  const estimated = source !== undefined && !isMeasuredDepthSource(source);
  return `${estimated ? '~' : ''}${shownDepth(meters, units)}`;
}

/**
 * The depth fact — `DEPTH AVG / MAX · 31 / 79 ft`, or the half that's on file (`DEPTH MAX · 11 ft`
 * for George Pond). `null` when neither is: most of the corpus has no depth at all, and the header
 * then simply has one fact fewer rather than a dash.
 */
export function depthFact(body: DepthInput, units: Units = 'us'): LakeFact | null {
  const mean = usable(body.meanDepthM) && body.meanDepthSource !== undefined;
  const max = usable(body.maxDepthM) && body.maxDepthSource !== undefined;
  if (mean && max) {
    return {
      kicker: 'Depth avg / max',
      value: `${deep(body.meanDepthM as number, body.meanDepthSource, units)} / ${deep(body.maxDepthM as number, body.maxDepthSource, units)}`,
      unit: HEIGHT_UNIT[units],
    };
  }
  if (max)
    return {
      kicker: 'Depth max',
      value: deep(body.maxDepthM as number, body.maxDepthSource, units),
      unit: HEIGHT_UNIT[units],
    };
  if (mean)
    return {
      kicker: 'Depth avg',
      value: deep(body.meanDepthM as number, body.meanDepthSource, units),
      unit: HEIGHT_UNIT[units],
    };
  return null;
}

/** `AREA · 1,143 ac`, or `463 ha`. A pond under one acre still reads as `1`. */
export function areaFact(surfaceAreaSqM: number | undefined, units: Units = 'us'): LakeFact | null {
  if (!usable(surfaceAreaSqM)) return null;
  const area = lakeArea(surfaceAreaSqM, units);
  return { kicker: 'Area', value: area.toLocaleString('en-US'), unit: AREA_UNIT[units] };
}

/** `ELEVATION · 748 ft`. */
export function elevationFact(
  elevationM: number | undefined,
  units: Units = 'us',
): LakeFact | null {
  if (elevationM === undefined || !Number.isFinite(elevationM)) return null;
  return {
    kicker: 'Elevation',
    value: shownHeight(elevationM, units).toLocaleString('en-US'),
    unit: HEIGHT_UNIT[units],
  };
}

/** The header's row, in the boards' order: area, depth, elevation — whichever are on file. */
export function lakeFacts(
  body: DepthInput & { surfaceAreaSqM?: number; elevationM?: number },
  units: Units = 'us',
): LakeFact[] {
  return [
    areaFact(body.surfaceAreaSqM, units),
    depthFact(body, units),
    elevationFact(body.elevationM, units),
  ].filter((f): f is LakeFact => f !== null);
}

/** The kicker over the name: "Reservoir · NH", "Bay · NH". */
export function lakeKicker(kind: string, states: readonly string[] | undefined): string {
  const label = kind === 'bay' ? 'Bay' : waterBodyClassLabel(kind);
  return states && states.length > 0 ? `${label} · ${states.join(', ')}` : label;
}

// ── The In view list ────────────────────────────────────────────────────────────────────────

/**
 * An In view row's sub-line: "Pond · 9 acres · 16 ft max" — what it is, how big, how deep. A list
 * says "79 ft max"; the header says the pair (Review 2).
 */
export function inViewSubLine(
  lake: { type: string; surfaceAreaSqM?: number; maxDepthM?: number },
  units: Units = 'us',
): string {
  const parts = [waterBodyClassLabel(lake.type)];
  if (usable(lake.surfaceAreaSqM)) parts.push(lakeAreaWords(lake.surfaceAreaSqM, units));
  if (usable(lake.maxDepthM)) parts.push(`${formatDepth(lake.maxDepthM, units)} max`);
  return parts.join(' · ');
}

/** The row's right side: the latest day's count over its day, or a quiet note. */
export type InViewTrailing =
  | { kind: 'reports'; count: string; when: string }
  | { kind: 'note'; text: string }
  /** The reports aren't known yet (loading, or not signed in): the row says nothing about them. */
  | { kind: 'none' };

/** The calendar day of `ms` in `timeZone`, as a sortable key. */
function dayKey(ms: number, timeZone?: string): string {
  return new Date(ms).toLocaleDateString('en-CA', timeZone ? { timeZone } : {});
}

/**
 * "3 reports / Today", "1 report / Tuesday" from the reports skated there in the last few days; an
 * inactive body says so; otherwise "No recent reports" — the read covers days, not the season, so it
 * can't know "yet", and silence here is never a statement about the ice. `undefined` — the read
 * hasn't answered — says nothing: unknown is never "none" (B07-2).
 */
export function inViewTrailing(
  skateEndTimes: readonly number[] | undefined,
  { now, inactive, timeZone }: { now: number; inactive: boolean; timeZone?: string },
): InViewTrailing {
  if (inactive) return { kind: 'note', text: 'Inactive' };
  if (skateEndTimes === undefined) return { kind: 'none' };
  if (skateEndTimes.length === 0) return { kind: 'note', text: 'No recent reports' };
  const latest = Math.max(...skateEndTimes);
  const day = dayKey(latest, timeZone);
  const count = skateEndTimes.filter((t) => dayKey(t, timeZone) === day).length;
  const when =
    day === dayKey(now, timeZone)
      ? 'Today'
      : new Date(latest).toLocaleDateString('en-US', {
          weekday: 'long',
          ...(timeZone ? { timeZone } : {}),
        });
  return { kind: 'reports', count: `${count} ${count === 1 ? 'report' : 'reports'}`, when };
}

/** "3 open bounties" — each person's ask is its own bounty, and nobody sees points (Review 2, 4). */
export function openBountiesLine(count: number): string {
  return `${count} open ${count === 1 ? 'bounty' : 'bounties'}`;
}

/** The In view heading's figure: "6 lakes". */
export function lakesCountLine(count: number): string {
  return `${count.toLocaleString('en-US')} ${count === 1 ? 'lake' : 'lakes'}`;
}

// ── Known hazards (D237) ────────────────────────────────────────────────────────────────────

/**
 * The hazard list's copy rule, the one D237 settled: **a populated list carries no standing
 * caveat** — the (i) beside *Known hazards* holds "It's possible there are unreported hazards on
 * this ice." — and **an empty list keeps its full sentence**, because an empty list is exactly where
 * silence would otherwise read as an all-clear (D3). Exactly one of the two is ever shown, so the
 * list is never silent and never says it twice. Both strings come from `@skating/core`'s
 * `hazardCopy`, the one home web and mobile share.
 */
export interface HazardListCopy {
  /** The (i) tooltip beside the title, on a populated list. */
  tooltip: string | null;
  /** The sentence an empty list shows in place of rows. */
  empty: string | null;
}

export function hazardListCopy(itemCount: number): HazardListCopy {
  return itemCount > 0
    ? { tooltip: UNREPORTED_HAZARDS_POSSIBLE, empty: null }
    : { tooltip: null, empty: NO_KNOWN_HAZARDS };
}

/**
 * When every marker on a lake is old enough to sit behind "Show older", the visible list is empty
 * but the lake is not — said in these words so it can't read as the empty state (kept from the old
 * drawer's list, word for word).
 */
export const ONLY_OLDER_MARKERS = 'Nothing reported recently — only older, unverified markers.';

/** A hazard as the lake's list reads it (`hazards.listForBody`'s view, the fields used). */
export interface HazardRowInput extends HazardStory {
  _id: string;
  type: HazardType;
  freshness: HazardFreshness;
  provisional: boolean;
  healingState?: 'none' | 'healing_unsafe' | 'disputed';
  subAreaName?: string;
  /** What was drawn and what it covers: where it's said to be, and how big. */
  bbox?: BBox;
  geometryKind?: HazardShape['geometryKind'];
  geometry?: HazardShape['geometry'];
  radiusMeters?: number;
  /** For a crossing: the ridge it's on. */
  crossesHazardId?: string;
}

export interface HazardRowModel {
  id: string;
  title: string;
  /** "Mascoma North, by Shaker Bridge · Reported Wednesday · confirmed by 2 skaters · A line about 400 ft long". */
  line: string;
  /** How sure the report still is — confidence in the observation, never a state of the ice. */
  confidence: string;
  /** The type's own caveat once a report has aged: what it may have become, never "gone". */
  caveat: string | null;
  /** The marks beside the title. */
  tags: string[];
  /** Fresh rows rest in red; an aging one is still red — only the wording softens (D3). */
  older: boolean;
}

/** What tells each row's hazard from the others on the list. */
export const tellRowsApart = (
  hazards: readonly HazardRowInput[],
  place?: PlaceNamesNear,
  units?: Units,
): Map<string, HazardTold> =>
  tellHazardsApart(
    hazards.map((h) => ({ ...h, id: h._id, ...(h.geometry ? { shape: h as HazardShape } : {}) })),
    place,
    units,
  );

/** The state a hazard's row wears beside its name, in the words of its page. */
export function hazardTags(
  h: Pick<HazardRowInput, 'type' | 'healingState' | 'provisional'>,
): string[] {
  const tags: string[] = [];
  if (h.healingState === 'disputed') tags.push('Disputed');
  if (h.healingState === 'healing_unsafe') tags.push(healingTag(h.type));
  if (h.provisional) tags.push('Unconfirmed');
  return tags;
}

export function hazardRowModel(
  h: HazardRowInput,
  now: number,
  told: HazardTold | undefined = tellRowsApart([h]).get(h._id),
): HazardRowModel {
  return {
    id: h._id,
    title: hazardTypeLabel(h.type),
    // The page's own sentence, whole: the two said different things of the same hazard.
    line: hazardDetailLine(told, hazardSentence(h, now)),
    confidence: freshnessLabel(h.freshness),
    caveat: h.freshness === 'fresh' ? null : stalenessCaveat(h.type, h.healingState),
    tags: [...(isPassageMarker(h.type) ? ['Crossing'] : []), ...hazardTags(h)],
    older: !isHazardVisibleByDefault(h.freshness),
  };
}

// ── Reports ─────────────────────────────────────────────────────────────────────────────────

const DAY_MS = 86_400_000;

/**
 * When a report was skated, short: "Today · 11:40 AM", "Thu · 3:15 PM" within the week, then
 * "Jan 5" ("Jan 5, 2026" once it's old): the season's reports, but a put-in's last use too.
 */
export function reportWhen(ms: number, now: number, timeZone?: string): string {
  const tz = timeZone ? { timeZone } : {};
  const time = new Date(ms).toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    ...tz,
  });
  if (dayKey(ms, timeZone) === dayKey(now, timeZone)) return `Today · ${time}`;
  if (now - ms < 6 * DAY_MS) {
    const day = new Date(ms).toLocaleDateString('en-US', { weekday: 'short', ...tz });
    return `${day} · ${time}`;
  }
  return new Date(ms).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...yearIfOld(ms, now, timeZone),
    ...tz,
  });
}

/** The day alone, for what is told by its day: "today", "Thu", "Dec 20". */
export function reportDay(ms: number, now: number, timeZone?: string): string {
  if (dayKey(ms, timeZone) === dayKey(now, timeZone)) return 'today';
  return now - ms < 6 * DAY_MS
    ? new Date(ms).toLocaleDateString('en-US', {
        weekday: 'short',
        ...(timeZone ? { timeZone } : {}),
      })
    : reportWhen(ms, now, timeZone);
}

// ── About ───────────────────────────────────────────────────────────────────────────────────

const COMPASS_8 = [
  'north',
  'northeast',
  'east',
  'southeast',
  'south',
  'southwest',
  'west',
  'northwest',
];

/** "northwest to southeast", from a long axis's bearing (either end; the axis has no direction). */
export function axisLine(bearingDeg: number): string {
  const b = ((bearingDeg % 180) + 180) % 180;
  const i = Math.round(b / 45) % 8;
  const a = COMPASS_8[i] as string;
  const z = COMPASS_8[(i + 4) % 8] as string;
  // Read north-first, as a person would say it ("northwest to southeast", not the reverse): the
  // bearing lands in 0–180°, so only southeast and south have their north end on the far side.
  return i >= 3 ? `${z} to ${a}` : `${a} to ${z}`;
}

/** The Shape section's rows: shoreline, length (with its axis), width — whichever are on file. */
export function shapeRows(
  body: {
    shorelineM?: number;
    longAxisM?: number;
    longAxisBearingDeg?: number;
    shortAxisM?: number;
  },
  units: Units = 'us',
): { term: string; value: string }[] {
  const rows: { term: string; value: string }[] = [];
  if (usable(body.shorelineM))
    rows.push({ term: 'Shoreline', value: lakeLength(body.shorelineM, units) });
  if (usable(body.longAxisM)) {
    const axis =
      body.longAxisBearingDeg !== undefined && Number.isFinite(body.longAxisBearingDeg)
        ? `, ${axisLine(body.longAxisBearingDeg)}`
        : '';
    rows.push({ term: 'Length', value: `${lakeLength(body.longAxisM, units)}${axis}` });
  }
  if (usable(body.shortAxisM)) {
    rows.push({ term: 'Width', value: `${lakeLength(body.shortAxisM, units)} at its widest` });
  }
  return rows;
}
