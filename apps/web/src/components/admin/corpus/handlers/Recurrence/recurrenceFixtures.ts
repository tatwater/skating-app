import { zonedInstant } from '@skating/core';

import { CRYSTAL_GAS_HOLE, MASCOMA_RIDGE } from '../../map/passMapFixtures';
import type { RecurrenceItem, RecurrenceRow, RecurrenceTaskItem } from './recurrenceModel';

/**
 * **Board 4.8's patterns, as `corpusTasks.item` and `listPage` would return them** (B01-7d) — for
 * stories and tests only, typed to the seams' view shapes (`RecurrenceItemFacts`,
 * `RecurrencePatternRowView`), so a shape S8 changes fails here first. The lakes are real and public;
 * every person is invented (the boards' cast). The pass is 2026–27's, computed 2 Jul 2026, over the
 * last four winters.
 *
 * Mascoma Lake's ridge (the board's), the board's six other rows, and the states an item can be in:
 * a pattern computed before its pins' dates were kept, decided and locked, every verb refused, and
 * the read-only tabs' patterns (one winter, suppressed, promoted, stale) — no task, no body.
 */

const NY = 'America/New_York';
export const RECURRENCE_NOW = zonedInstant(2026, 9, 14, 12 * 60, NY);
export const COMPUTED_AT = zonedInstant(2026, 7, 2, 4 * 60, NY);
const id = (s: string) => s.padEnd(32, '0') as never;
const person = (seed: string, name: string) => ({ userId: id(`pr${seed}`), displayName: name });

const KATE = person('kate', 'Kate Donovan');
const ROB = person('rob', 'Rob Tremblay');
const PAT = person('pat', 'Pat Lacasse');
const LUC = person('luc', 'Luc Pelletier');
const JAMIE = person('jamie', 'Jamie Moreau');

/** The last four winters, each seen or not, its pins' days of the season (1 July is day 0). */
const winters = (...days: (number[] | null | false)[]): RecurrenceRow['winters'] =>
  days.map((d, i) => ({
    season: 2022 + i,
    seen: d !== false,
    underway: false,
    days: d === false ? null : d,
  }));

const MASCOMA_BODY = {
  id: id('wbmascoma'),
  name: 'Mascoma Lake',
  place: 'Enfield, NH',
  cls: 'lakePond' as const,
  acres: 1143,
};

const taskBase = {
  facet: 'twoOrMore',
  filedAt: COMPUTED_AT,
  decided: null,
  raisedBy: null,
  raisedAgain: null,
  attached: { reports: 0, landmarks: 0, asks: 0, capped: false },
  neighbors: [],
};

/** Mascoma Lake's ridge, the board's open row: seen in three winters of four, seven pins. */
export const MASCOMA: RecurrenceTaskItem = {
  ...taskBase,
  lane: 'recurrence',
  taskId: id('ctmascomaridge'),
  body: MASCOMA_BODY,
  can: { promotePattern: null, suppressPattern: null, recompute: null },
  pattern: id('hrmascomaridge'),
  lake: 'Mascoma Lake',
  place: 'Black Point',
  family: 'ridge',
  type: 'pressure_ridge',
  pins: 7,
  people: 4,
  winters: winters([216, 218, 225], [209, 213], false, [223, 226]),
  seen: 3,
  window: 4,
  firstReported: { p25: 213, p75: 225 },
  alsoCandidate: false,
  tab: 'twoOrMore',
  members: [
    {
      hazard: id('hzm1'),
      season: 2025,
      reportedAt: zonedInstant(2026, 2, 12, 600, NY),
      by: PAT,
      confirms: 1,
      representative: false,
    },
    {
      hazard: id('hzm2'),
      season: 2025,
      reportedAt: zonedInstant(2026, 2, 9, 600, NY),
      by: ROB,
      confirms: 3,
      representative: false,
    },
    {
      hazard: id('hzm3'),
      season: 2023,
      reportedAt: zonedInstant(2024, 1, 30, 600, NY),
      by: ROB,
      confirms: 2,
      representative: false,
    },
    {
      hazard: id('hzm4'),
      season: 2023,
      reportedAt: zonedInstant(2024, 1, 26, 600, NY),
      by: KATE,
      confirms: 4,
      representative: true,
    },
    {
      hazard: id('hzm5'),
      season: 2022,
      reportedAt: zonedInstant(2023, 2, 11, 600, NY),
      by: ROB,
      confirms: 2,
      representative: false,
    },
    {
      hazard: id('hzm6'),
      season: 2022,
      reportedAt: zonedInstant(2023, 2, 4, 600, NY),
      by: KATE,
      confirms: 1,
      representative: false,
    },
    {
      hazard: id('hzm7'),
      season: 2022,
      reportedAt: zonedInstant(2023, 2, 2, 600, NY),
      by: LUC,
      confirms: 3,
      representative: false,
    },
  ],
  membersCapped: false,
  representative: {
    hazard: id('hzm4'),
    rings: MASCOMA_RIDGE,
    radiusMeters: null,
    bufferMeters: 20,
    by: KATE,
  },
  nearLandmark: 'Black Point',
  suggestedType: 'recurring_pressure_ridge',
  computedAt: COMPUTED_AT,
};

/** Crystal Lake's gas hole: two winters of four, and a pin of it is last winter's candidate. */
export const CRYSTAL: RecurrenceTaskItem = {
  ...MASCOMA,
  taskId: id('ctcrystalgas'),
  body: {
    id: id('wbcrystal'),
    name: 'Crystal Lake',
    place: 'Enfield, NH',
    cls: 'lakePond',
    acres: 364,
  },
  pattern: id('hrcrystalgas'),
  lake: 'Crystal Lake',
  place: 'North cove',
  family: 'gas',
  type: 'gas_hole',
  pins: 3,
  people: 2,
  winters: winters(false, false, [215], [209, 213]),
  seen: 2,
  firstReported: { p25: 195, p75: 214 },
  alsoCandidate: true,
  members: [
    {
      hazard: id('hzc1'),
      season: 2025,
      reportedAt: zonedInstant(2026, 1, 9, 600, NY),
      by: KATE,
      confirms: 4,
      representative: true,
    },
    {
      hazard: id('hzc2'),
      season: 2025,
      reportedAt: zonedInstant(2026, 1, 13, 600, NY),
      by: JAMIE,
      confirms: 1,
      representative: false,
    },
    {
      hazard: id('hzc3'),
      season: 2024,
      reportedAt: zonedInstant(2025, 1, 31, 600, NY),
      by: KATE,
      confirms: 2,
      representative: false,
    },
  ],
  representative: {
    hazard: id('hzc1'),
    rings: CRYSTAL_GAS_HOLE,
    radiusMeters: 8,
    bufferMeters: null,
    by: KATE,
  },
  nearLandmark: null,
  suggestedType: 'gas_hole',
};

/** A row of the board, built from a few facts (the rest are Mascoma's). */
function boardRow(
  seed: string,
  lake: string,
  place: string,
  type: RecurrenceRow['type'],
  family: RecurrenceRow['family'],
  pins: number,
  people: number,
  w: RecurrenceRow['winters'],
  firstReported: [number, number],
): RecurrenceRow {
  const seen = w.filter((x) => x.seen).length;
  return {
    ...rowOf(MASCOMA),
    taskId: id(`ct${seed}`),
    body: { ...MASCOMA_BODY, id: id(`wb${seed}`), name: lake },
    pattern: id(`hr${seed}`),
    lake,
    place,
    type,
    family,
    pins,
    people,
    winters: w,
    seen,
    firstReported: { p25: firstReported[0], p75: firstReported[1] },
  } as RecurrenceRow;
}

/** A row as `listPage` returns it: the item less what only the inspector reads. */
export function rowOf(item: RecurrenceItem): RecurrenceRow {
  const {
    members: _m,
    membersCapped: _c,
    representative: _r,
    nearLandmark: _n,
    suggestedType: _s,
    computedAt: _t,
    ...rest
  } = item;
  if (!('taskId' in rest)) return rest as RecurrenceRow;
  const { raisedBy: _rb, raisedAgain: _ra, attached: _a, neighbors: _nb, ...row } = rest;
  return row as RecurrenceRow;
}

/** Board 4.8's seven open rows, in its order. */
export const RECURRENCE_BOARD_ROWS: readonly RecurrenceRow[] = [
  rowOf(MASCOMA),
  boardRow(
    'morey',
    'Lake Morey',
    'Mid-lake',
    'pressure_ridge',
    'ridge',
    6,
    5,
    winters([212, 213], [214], false, [210, 212, 215]),
    [205, 215],
  ),
  boardRow(
    'knox',
    'Mascoma Lake',
    'Knox River inlet',
    'open_water',
    'spring',
    9,
    6,
    winters([164, 166], [168], [176, 177], [162, 163, 167, 174]),
    [160, 190],
  ),
  boardRow(
    'willoughby',
    'Lake Willoughby',
    'South-end springs',
    'spring_current',
    'spring',
    3,
    2,
    winters(false, [209], false, [211, 215]),
    [208, 218],
  ),
  rowOf(CRYSTAL),
  boardRow(
    'memphremagog',
    'Lake Memphremagog',
    'Newport bay',
    'pressure_ridge',
    'ridge',
    4,
    3,
    winters([220, 222], false, false, [226, 228]),
    [218, 230],
  ),
  boardRow(
    'eden',
    'Lake Eden',
    'The narrows',
    'thin_ice',
    'volatile',
    4,
    3,
    winters([235], [230, 232], false, [228]),
    [228, 245],
  ),
];

/** A pattern computed before its pins' dates were kept: its winters seen or not, no ticks (GR41). */
export const UNDATED: RecurrenceTaskItem = {
  ...MASCOMA,
  taskId: id('ctundated'),
  pattern: id('hrundated'),
  winters: winters(null, null, false, null),
  representative: null,
  members: MASCOMA.members.map((m) => ({ ...m, representative: false })),
  nearLandmark: null,
  suggestedType: null,
};

/** Decided: promoted by Sarah, locked. */
export const MASCOMA_DECIDED: RecurrenceTaskItem = {
  ...MASCOMA,
  taskId: id('ctmascomadone'),
  can: {},
  decided: {
    at: RECURRENCE_NOW - 2 * 3_600_000,
    by: person('sarah', 'Sarah Berman'),
    decision: 'promoted',
    actionId: id('mamascoma'),
    byMe: false,
  },
};

/** Every verb refused: the pattern changed since the pass opened (the server's words). */
export const MASCOMA_REFUSED: RecurrenceTaskItem = {
  ...MASCOMA,
  taskId: id('ctmascomarefused'),
  can: {
    promotePattern: 'This pattern was recomputed since the pass opened; it is no longer on record.',
    suppressPattern:
      'This pattern was recomputed since the pass opened; it is no longer on record.',
    recompute: null,
  },
};

/** A read-only tab's pattern (GR40): no task, no body, its own `can` and ref. */
function ownItem(
  item: RecurrenceTaskItem,
  tab: Exclude<RecurrenceRow['tab'], 'twoOrMore'>,
  can: RecurrenceItem['can'],
): RecurrenceItem {
  const {
    taskId: _t,
    facet: _f,
    filedAt: _fa,
    body: _b,
    raisedBy: _rb,
    raisedAgain: _ra,
    attached: _a,
    neighbors: _n,
    ...facts
  } = item;
  return { ...facts, tab, ref: `pattern:${item.pattern}`, can, decided: null } as RecurrenceItem;
}

/** On the Suppressed tab: *Unsuppress* offered. */
export const SUPPRESSED: RecurrenceItem = ownItem(
  { ...MASCOMA, pattern: id('hrsuppressed'), lake: 'Lake Sunapee', place: 'Herrick Cove' },
  'suppressed',
  { unsuppressPattern: null },
);

/** On the 1 winter tab: read only. */
export const ONE_WINTER: RecurrenceItem = ownItem(
  {
    ...CRYSTAL,
    pattern: id('hronewinter'),
    lake: 'Newfound Lake',
    place: 'Hebron Bay',
    winters: winters(false, false, false, [190, 196]),
    seen: 1,
    pins: 2,
    people: 2,
    alsoCandidate: false,
  },
  'oneWinter',
  {},
);

/** On the Promoted and Stale tabs. */
export const PROMOTED_PATTERN: RecurrenceItem = ownItem(
  {
    ...MASCOMA,
    pattern: id('hrpromoted'),
    place: 'Shaker Bridge',
    type: 'spring_current',
    family: 'spring',
  },
  'promoted',
  {},
);
export const STALE_PATTERN: RecurrenceItem = ownItem(
  {
    ...MASCOMA,
    pattern: id('hrstale'),
    lake: 'Lake Fairlee',
    place: 'The narrows',
    winters: winters([215, 220], [214], false, false),
    seen: 2,
  },
  'stale',
  {},
);

/** Every item, for a board story's `itemFor`. */
export const RECURRENCE_ITEMS: readonly RecurrenceItem[] = [
  MASCOMA,
  CRYSTAL,
  UNDATED,
  MASCOMA_DECIDED,
  MASCOMA_REFUSED,
  SUPPRESSED,
  ONE_WINTER,
  PROMOTED_PATTERN,
  STALE_PATTERN,
];

/**
 * **The board's rows in the window the July run computes over** (as built, and as dev draws it):
 * 2023–24 to 2026–27, the last the winter the run computed in, not over then and with no pin yet
 * (*No pins yet*) — each row's three completed winters the board's last three (2023–24 to 2025–26).
 */
export function inRunWindow(row: RecurrenceRow): RecurrenceRow {
  const w = [...row.winters.slice(1), { season: 2026, seen: false, underway: true, days: null }];
  return { ...row, winters: w, seen: w.filter((x) => x.seen).length };
}

/** Board 4.8's rows in the run's window: seen in 1 to 3 of its 4 winters, the last under way. */
export const RUN_WINDOW_ROWS: readonly RecurrenceRow[] = RECURRENCE_BOARD_ROWS.map(inRunWindow);

/**
 * A stale pattern kept from an older run (computed for 2023–24: 2020–21 to 2023–24), beside this
 * run's on the Stale tab — rows whose windows differ, so each row's strip names its own winters.
 */
export const STALE_OLDER_RUN: RecurrenceItem = {
  ...STALE_PATTERN,
  pattern: id('hrstaleolder'),
  ref: `pattern:${id('hrstaleolder')}`,
  lake: 'Lake Sunapee',
  place: 'Job’s Creek',
  winters: [
    { season: 2020, seen: true, underway: false, days: [200, 206] },
    { season: 2021, seen: true, underway: false, days: [211] },
    { season: 2022, seen: false, underway: false, days: null },
    { season: 2023, seen: false, underway: false, days: null },
  ],
  seen: 2,
} as RecurrenceItem;
