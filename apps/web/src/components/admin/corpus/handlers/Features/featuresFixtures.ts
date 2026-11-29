import { zonedInstant } from '@skating/core';

import type { FeatureItem, FeatureRow } from './featuresModel';

/**
 * **Board 4.10's known features, as `corpusTasks.listPage` and `item` would return them** — for
 * stories and tests only, typed to the server's views (`KnownFeatureRowView`, `KnownFeatureItemView`),
 * so a shape S9 changes fails here first. The lakes and their places are real geography; every person
 * is invented; no note quotes the board's sample (*"Thaws early here in late winter"*, GR50).
 *
 * Every date is mid-month at noon UTC, so a card's *Jan 2026* reads the same in every zone CI runs.
 */

export const FEATURES_NOW = zonedInstant(2026, 11, 28, 12 * 60, 'America/New_York');
const id = (s: string) => s.padEnd(32, '0') as never;
const mid = (year: number, month: number) => Date.UTC(year, month - 1, 15, 12);

/** A ring around `[lng, lat]` of `r` meters, closed, as the server's thumbnail draws a point. */
export function circleRing(at: [number, number], r: number): [number, number][] {
  const k = Math.cos((at[1] * Math.PI) / 180);
  return Array.from({ length: 25 }, (_, i) => {
    const t = (2 * Math.PI * (i % 24)) / 24;
    return [at[0] + (r * Math.cos(t)) / (111_320 * k), at[1] + (r * Math.sin(t)) / 110_540];
  });
}

/** A ring through `pts`, closed. */
const closed = (pts: [number, number][]): [number, number][] => [
  ...pts,
  pts[0] as [number, number],
];

export const BODY_IDS = {
  mascoma: id('wbmascoma'),
  morey: id('wbmorey'),
  memphremagog: id('wbmemphremagog'),
  fairlee: id('wbfairlee'),
  sunapee: id('wbsunapee'),
} as const;

const AVERY = { userId: id('pfavery'), displayName: 'Avery Lindqvist' };
const KIM = { userId: id('pfkim'), displayName: 'Kim Okafor' };
const ROWAN = { userId: id('pfrowan'), displayName: 'Rowan Hale' };

const ON_MAP_CAN = { demoteFeature: null } as const;
const DEMOTED_CAN = { reactivateFeature: null } as const;

/** The board's selected card: a pattern on Mascoma Lake, a pin since, its note shown. */
export const NORTH_COVE: FeatureItem = {
  lane: 'knownFeatures',
  feature: id('bfnorthcove'),
  title: 'North cove',
  lake: 'Mascoma Lake',
  type: 'shallow_early_thaw',
  thumb: [
    closed([
      [-72.1712, 43.6431],
      [-72.1694, 43.6437],
      [-72.1679, 43.6428],
      [-72.1683, 43.6416],
      [-72.1702, 43.6413],
      [-72.1714, 43.6421],
    ]),
  ],
  source: { kind: 'pattern', seen: 3, window: 4 },
  active: true,
  demotedAt: null,
  can: ON_MAP_CAN,
  decided: null,
  body: { id: BODY_IDS.mascoma, name: 'Mascoma Lake' },
  rings: [
    closed([
      [-72.1712, 43.6431],
      [-72.1694, 43.6437],
      [-72.1679, 43.6428],
      [-72.1683, 43.6416],
      [-72.1702, 43.6413],
      [-72.1714, 43.6421],
    ]),
  ],
  footprint: {
    type: 'Polygon',
    coordinates: [
      closed([
        [-72.1712, 43.6431],
        [-72.1694, 43.6437],
        [-72.1679, 43.6428],
        [-72.1683, 43.6416],
        [-72.1702, 43.6413],
        [-72.1714, 43.6421],
      ]),
    ],
  },
  createdAt: mid(2025, 10),
  origin: {
    kind: 'pattern',
    pins: 5,
    people: 4,
    seasons: { first: 2021, last: 2024 },
    firstReported: { p25: 238, p75: 262 },
  },
  promoted: {
    by: AVERY,
    at: mid(2025, 10),
    reason: 'Reported in the lee of the island most Marches',
  },
  since: { pins: 1, latest: mid(2026, 3) },
  note: 'Reported here in most late winters',
  demoted: null,
  patternInPass: true,
};

/** From a pin: the river's inlet, a point with its radius. */
export const INLET: FeatureItem = {
  ...NORTH_COVE,
  feature: id('bfinlet'),
  title: 'Mascoma River inlet',
  type: 'spring_current',
  thumb: [circleRing([-72.1503, 43.6394], 40)],
  source: { kind: 'pin', at: mid(2026, 1) },
  rings: [[[-72.1503, 43.6394]]],
  footprint: { type: 'Polygon', coordinates: [circleRing([-72.1503, 43.6394], 40)] },
  createdAt: mid(2026, 2),
  origin: { kind: 'pin', type: 'pressure_ridge', at: mid(2026, 1), by: KIM },
  promoted: { by: AVERY, at: mid(2026, 2), reason: 'Open every winter at the inlet' },
  since: null,
  note: null,
  patternInPass: false,
};

/** Drawn by hand: the bridge's narrows, a line across the water. */
export const SHAKER: FeatureItem = {
  ...NORTH_COVE,
  feature: id('bfshaker'),
  title: 'Mascoma Lake',
  type: 'bridge_narrows',
  thumb: [
    [
      [-72.1588, 43.6311],
      [-72.1548, 43.6331],
    ],
  ],
  source: { kind: 'drawn', by: ROWAN, at: mid(2025, 11) },
  rings: [
    [
      [-72.1588, 43.6311],
      [-72.1548, 43.6331],
    ],
  ],
  footprint: null,
  createdAt: mid(2025, 11),
  origin: null,
  promoted: null,
  since: null,
  note: 'The causeway narrows the lake here',
  patternInPass: false,
};

/** A recurring ridge on Lake Sunapee, from a pattern seen in two winters of four. */
export const SUNAPEE_RIDGE: FeatureItem = {
  ...NORTH_COVE,
  feature: id('bfsunapee'),
  title: 'Georges Mills',
  lake: 'Lake Sunapee',
  type: 'recurring_pressure_ridge',
  thumb: [
    [
      [-72.06, 43.424],
      [-72.058, 43.414],
      [-72.061, 43.4],
      [-72.059, 43.385],
      [-72.062, 43.372],
    ],
  ],
  source: { kind: 'pattern', seen: 2, window: 4 },
  body: { id: BODY_IDS.sunapee, name: 'Lake Sunapee' },
  createdAt: mid(2026, 1),
  promoted: { by: KIM, at: mid(2026, 1), reason: 'Two winters, same line' },
  since: { pins: 0, latest: null },
  patternInPass: false,
};

/** A delta on Lake Memphremagog, drawn by hand. */
export const BLACK_RIVER: FeatureItem = {
  ...SHAKER,
  feature: id('bfblackriver'),
  title: 'Black River mouth',
  lake: 'Lake Memphremagog',
  type: 'delta',
  thumb: [
    closed([
      [-72.2302, 44.9431],
      [-72.2241, 44.9452],
      [-72.2188, 44.9419],
      [-72.2223, 44.9381],
      [-72.2289, 44.9388],
    ]),
  ],
  source: { kind: 'drawn', by: AVERY, at: mid(2025, 11) },
  body: { id: BODY_IDS.memphremagog, name: 'Lake Memphremagog' },
};

/** A spring at Lake Morey's north end, drawn. */
export const MOREY_NORTH: FeatureItem = {
  ...SHAKER,
  feature: id('bfmorey'),
  title: 'North end',
  lake: 'Lake Morey',
  type: 'spring_current',
  thumb: [circleRing([-72.1561, 43.9132], 30)],
  source: { kind: 'drawn', by: KIM, at: mid(2025, 12) },
  body: { id: BODY_IDS.morey, name: 'Lake Morey' },
};

/** A demoted feature: off the map, its pattern back in the pass, the demote's who and why. */
export const FAIRLEE_DEMOTED: FeatureItem = {
  ...NORTH_COVE,
  feature: id('bffairlee'),
  title: 'Lake Fairlee',
  lake: 'Lake Fairlee',
  type: 'delta',
  thumb: [
    closed([
      [-72.2412, 43.8812],
      [-72.2398, 43.8819],
      [-72.2387, 43.8809],
      [-72.2402, 43.8801],
    ]),
  ],
  source: { kind: 'pattern', seen: 2, window: 4 },
  active: false,
  demotedAt: mid(2026, 11),
  can: DEMOTED_CAN,
  body: { id: BODY_IDS.fairlee, name: 'Lake Fairlee' },
  origin: {
    kind: 'pattern',
    pins: 3,
    people: 2,
    seasons: { first: 2023, last: 2025 },
    firstReported: { p25: 180, p75: 205 },
  },
  promoted: { by: KIM, at: mid(2025, 12), reason: 'Middle Brook mouth, two winters' },
  since: { pins: 0, latest: null },
  note: null,
  demoted: { by: AVERY, at: mid(2026, 11), reason: 'The brook was diverted last summer' },
};

/** Every verb refused: a demoted feature whose pattern was promoted again since (GR46). */
export const FAIRLEE_REFUSED: FeatureItem = {
  ...FAIRLEE_DEMOTED,
  feature: id('bffairleerefused'),
  can: {
    reactivateFeature:
      'This feature’s pattern has been promoted again since; demote that one first.',
  },
};

/** A feature the viewer can't demote (a moderator's capability): the refusal said once. */
export const INLET_NO_CAPABILITY: FeatureItem = {
  ...INLET,
  feature: id('bfinletnocap'),
  can: { demoteFeature: 'Requires moderator role' },
};

/** The board's grid, on the map: newest first. */
export const FEATURE_ITEMS: readonly FeatureItem[] = [
  INLET,
  SUNAPEE_RIDGE,
  MOREY_NORTH,
  SHAKER,
  BLACK_RIVER,
  NORTH_COVE,
];

/** The *Demoted* tab's. */
export const DEMOTED_ITEMS: readonly FeatureItem[] = [FAIRLEE_DEMOTED];

/** An item as its list row (the row's fields only). */
export function rowOf(item: FeatureItem): FeatureRow {
  return {
    lane: 'knownFeatures',
    feature: item.feature,
    title: item.title,
    lake: item.lake,
    type: item.type,
    thumb: item.thumb,
    source: item.source,
    active: item.active,
    demotedAt: item.demotedAt,
    can: item.can,
    decided: null,
  };
}
