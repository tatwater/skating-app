import { zonedInstant } from '@skating/core';

import type { DecidedState } from '../../../inspector/InspectorFrame';
import type { CorpusRowOf } from '../../corpusTypes';
import type { DuplicatesItem, PairSideView } from './duplicatesModel';

/**
 * **Board 4.1's pairs, as `corpusTasks.item` and `listPage` would return them** — for stories and
 * tests only (the page draws only what a read returned). Typed to the seams' view shapes
 * (`DuplicatesItemFacts` over the frame's base), so a shape S4 changes fails here first. The lakes
 * and towns are the public catalogs'; every person is invented.
 *
 * Moore Reservoir, which OSM and NHD each draw (A and B, 91 % overlap), and the states a pair can be
 * in: its overlap not measured, decided and locked, every verb refused, asked again; a solo flagged
 * body; Crystal Lake, one catalog's feature the merge folded in twice; and a three-body group
 * (Lake Fairlee) as the three pairs it is.
 */

/** The board's “today”: noon on 14 Oct 2026 in the board's zone, an instant in every runner's zone. */
export const DUPLICATES_NOW = zonedInstant(2026, 10, 14, 12 * 60, 'America/New_York');
const D = 24 * 3_600_000;
const id = (s: string) => s.padEnd(32, '0') as never;

function side(
  seed: string,
  name: string,
  place: string,
  source: PairSideView['source'],
  externalId: string,
  acres: number | null,
  reports = 0,
): PairSideView {
  return {
    id: id(`wb${seed}`),
    name,
    place,
    cls: 'lakePond',
    acres,
    source,
    externalId,
    reports: { count: reports, capped: false },
  };
}

const MOORE_A = side('moorea', 'Moore Reservoir', 'Littleton, NH', 'osm', 'osm/way/41925', 3052, 4);
const MOORE_B = side('mooreb', 'Moore Reservoir', 'Waterford, VT', 'nhd', 'nhd/3290011', 3071);

/** Moore Reservoir: both catalogs' drawings, near certain, every fact recorded. */
export const MOORE: DuplicatesItem = {
  lane: 'duplicates',
  taskId: id('ctmoore'),
  facet: 'nearCertain',
  filedAt: DUPLICATES_NOW - 2 * D,
  body: {
    id: MOORE_A.id,
    name: MOORE_A.name,
    place: MOORE_A.place,
    cls: 'reservoir',
    acres: 3052,
  },
  can: { keepA: null, keepB: null, notDuplicates: null },
  decided: null,
  raisedBy: { campaignId: 'c-2026-10-12', at: DUPLICATES_NOW - 2 * D },
  raisedAgain: null,
  attached: { reports: 4, landmarks: 1, asks: 1, capped: false },
  neighbors: [],
  // What the pair's settle would record on both bodies (D306, Co40).
  evidence: 'partners:[]\npartners:[]',
  shape: 'pair',
  a: MOORE_A,
  b: MOORE_B,
  overlap: 0.91,
  differs: ['externalId', 'place', 'states'],
  why: {
    reason: 'import-overlap',
    words:
      'Same name, outlines overlap 91 %, and the NHD feature maps to both. The state differs because the reservoir straddles the Connecticut River; both are right.',
  },
  sideBySide: [
    { field: 'name', a: 'Moore Reservoir', b: 'Moore Reservoir', differs: false },
    { field: 'source', a: 'OSM', b: 'NHD', differs: false },
    { field: 'externalId', a: 'osm/way/41925', b: 'nhd/3290011', differs: true },
    { field: 'place', a: 'Littleton, NH', b: 'Waterford, VT', differs: true },
    { field: 'states', a: 'NH', b: 'VT', differs: true },
    { field: 'cls', a: 'Reservoir', b: 'Reservoir', differs: false },
    { field: 'acres', a: '3,052', b: '3,071', differs: false },
    { field: 'outline', a: 'Drawn by OSM', b: 'Drawn by NHD', differs: false },
  ],
  keptEitherWay: ['both states, NH and VT', 'A’s 4 reports and its landmark'],
  absorbed: null,
  attachedB: { reports: 0, landmarks: 0, asks: 0, capped: false },
};

/** The same pair flagged by a catalog id: no overlap measured, no words for *Why* yet. */
export const MOORE_NOT_MEASURED: DuplicatesItem = {
  ...MOORE,
  facet: 'suspected',
  overlap: null,
  raisedBy: null,
  why: { reason: null, words: '' },
  keptEitherWay: [],
};

const ALREADY = 'This has already been decided.';

/** Merged a few minutes ago by another staff member: A kept, B merged into it. */
export const MOORE_DECIDED: DuplicatesItem = {
  ...MOORE,
  can: { keepA: ALREADY, keepB: ALREADY, notDuplicates: ALREADY },
  decided: {
    at: DUPLICATES_NOW - 10 * 60_000,
    by: { userId: id('prkate'), displayName: 'Kate Donovan' },
    decision: 'merged',
    actionId: id('macorpusmerge'),
    byMe: false,
  },
};

/** The lock the frame draws over `MOORE_DECIDED`. */
export const MOORE_LOCK: DecidedState = {
  by: 'Kate Donovan',
  at: DUPLICATES_NOW - 10 * 60_000,
  decisionWord: 'merged',
  byMe: false,
  actionId: 'macorpusmerge',
};

/** Every verb refused: A became a skater's drawing in review since the campaign asked (D289). */
export const MOORE_REFUSED: DuplicatesItem = {
  ...MOORE,
  can: {
    keepA: 'A skater’s drawing of this water is still in review in the Inbox.',
    keepB: 'A skater’s drawing of this water is still in review in the Inbox.',
    notDuplicates: 'A skater’s drawing of this water is still in review in the Inbox.',
  },
};

/** *Keep B* refused for its own reason; the other two allowed. */
export const MOORE_KEEP_B_REFUSED: DuplicatesItem = {
  ...MOORE,
  can: { keepA: null, keepB: 'B is a skater’s drawing; keep the catalog’s.', notDuplicates: null },
};

/** Settled once as distinct, asked again: a catalog paired them again (D306). */
export const MOORE_ASKED_AGAIN: DuplicatesItem = {
  ...MOORE,
  raisedAgain: {
    previous: {
      at: DUPLICATES_NOW - 40 * D,
      by: { userId: id('prkate'), displayName: 'Kate Donovan' },
      decision: 'dismissed',
      actionId: id('macorpusdismiss'),
      byMe: false,
    },
  },
};

const CRYSTAL = side('crystal', 'Crystal Lake', 'Enfield, NH', 'nhd', 'nhd/2071882', 390, 6);

/** Crystal Lake: one NHD feature the merge folded in twice — *Looks right* only. */
export const CRYSTAL_TWICE: DuplicatesItem = {
  lane: 'duplicates',
  taskId: id('ctcrystal'),
  facet: 'catalogTwice',
  filedAt: DUPLICATES_NOW - 2 * D,
  body: { id: CRYSTAL.id, name: CRYSTAL.name, place: CRYSTAL.place, cls: 'lakePond', acres: 390 },
  can: { looksRight: null },
  decided: null,
  raisedBy: { campaignId: 'c-2026-10-12', at: DUPLICATES_NOW - 2 * D },
  raisedAgain: null,
  attached: { reports: 6, landmarks: 0, asks: 0, capped: false },
  neighbors: [],
  shape: 'sameSource',
  a: CRYSTAL,
  b: null,
  overlap: null,
  differs: [],
  why: { reason: null, words: '' },
  sideBySide: [],
  keptEitherWay: [],
  absorbed: [
    { source: 'nhd', externalId: 'nhd/2071882', acres: 390 },
    { source: 'nhd', externalId: 'nhd/2071890', acres: 389 },
  ],
  attachedB: null,
};

/** The same, loaded before the campaign that records what was folded in. */
export const CRYSTAL_NOT_RECORDED: DuplicatesItem = {
  ...CRYSTAL_TWICE,
  raisedBy: null,
  absorbed: null,
};

const LONG = side('longpond', 'Long Pond', 'Westmore, VT', 'nhd', 'nhd/4410233', 96);

/** A flagged body whose partner is gone: no pair to decide — *Looks right* only. */
export const SOLO: DuplicatesItem = {
  ...CRYSTAL_TWICE,
  taskId: id('ctlongpond'),
  facet: 'suspected',
  body: { id: LONG.id, name: LONG.name, place: LONG.place, cls: 'lakePond', acres: 96 },
  attached: { reports: 0, landmarks: 0, asks: 0, capped: false },
  shape: 'solo',
  a: LONG,
  absorbed: null,
};

// ── Rows ───────────────────────────────────────────────────────────────────────────────────────────────

/** What a row can compare: the fields both library rows carry (GR5), so nothing else differs there. */
const ROW_FIELDS: ReadonlySet<string> = new Set(['name', 'states', 'cls', 'acres']);

const rowDiffers = (differs: CorpusRowOf<'duplicates'>['differs']) =>
  differs.filter((f) => ROW_FIELDS.has(f));

/**
 * A row's B as the list read sends it: from the partner's library row (GR5), which carries no catalog
 * (`source`, `externalId`: `null`) and no town — its place is its states.
 */
export function rowSide(side: PairSideView): PairSideView {
  return { ...side, source: null, externalId: null, place: side.place.split(', ').at(-1) ?? '' };
}

/** A pair's row, from its item (the row's facts are the item's own, first). */
export function rowOf(item: DuplicatesItem): CorpusRowOf<'duplicates'> {
  return {
    lane: 'duplicates',
    taskId: item.taskId,
    facet: item.facet,
    filedAt: item.filedAt,
    body: item.body,
    can: item.can,
    decided: item.decided,
    shape: item.shape,
    a: item.a,
    b: item.b === null ? null : rowSide(item.b),
    overlap: item.overlap,
    differs: rowDiffers(item.differs),
  };
}

type Facet = 'nearCertain' | 'suspected' | 'catalogTwice';

function pairRow(
  seed: string,
  facet: Facet,
  a: PairSideView,
  b: PairSideView | null,
  overlap: number | null,
  differs: CorpusRowOf<'duplicates'>['differs'],
): CorpusRowOf<'duplicates'> {
  return {
    lane: 'duplicates',
    taskId: id(`ct${seed}`),
    facet,
    filedAt: DUPLICATES_NOW - 2 * D,
    body: { id: a.id, name: a.name, place: a.place, cls: 'lakePond', acres: a.acres },
    can: { keepA: null, keepB: null, notDuplicates: null },
    decided: null,
    shape: b === null ? (facet === 'catalogTwice' ? 'sameSource' : 'solo') : 'pair',
    a,
    b: b === null ? null : rowSide(b),
    overlap,
    differs: rowDiffers(differs),
  };
}

const FAIRLEE_A = side('fairleea', 'Lake Fairlee', 'Thetford, VT', 'osm', 'osm/way/2287', 466);
const FAIRLEE_B = side('fairleeb', 'Lake Fairlee', 'West Fairlee, VT', 'nhd', 'nhd/4492', 462);
const FAIRLEE_C = side('fairleec', 'Fairlee Lake', 'Thetford, VT', '3dhp', '3dhp/77120', 470);

/**
 * A three-body group: Lake Fairlee as OSM, NHD and 3DHP draw it — three pairs, each its own task,
 * each decided as the board draws a pair (GR1).
 */
export const FAIRLEE_PAIRS: CorpusRowOf<'duplicates'>[] = [
  pairRow('fairleeab', 'suspected', FAIRLEE_A, FAIRLEE_B, 0.94, ['place']),
  pairRow('fairleeac', 'suspected', FAIRLEE_A, FAIRLEE_C, 0.92, ['name']),
  pairRow('fairleebc', 'suspected', FAIRLEE_B, FAIRLEE_C, 0.9, ['name', 'place']),
];

/** Board 4.1's list, in its order (most overlap first); Moore Reservoir is the open row. */
export const DUPLICATE_BOARD_ROWS: CorpusRowOf<'duplicates'>[] = [
  rowOf(CRYSTAL_TWICE),
  pairRow(
    'spofford',
    'suspected',
    side('spofforda', 'Spofford Lake', 'Chesterfield, NH', 'osm', 'osm/way/1', 733, 1),
    side('spoffordb', 'Spofford Lake', 'Chesterfield, NH', '3dhp', '3dhp/1', 739),
    0.96,
    ['outline'],
  ),
  FAIRLEE_PAIRS[0] as CorpusRowOf<'duplicates'>,
  rowOf(MOORE),
  pairRow(
    'tarleton',
    'suspected',
    side('tarletona', 'Lake Tarleton', 'Piermont, NH', 'osm', 'osm/way/2', 315),
    side('tarletonb', 'Tarleton Lake', 'Piermont, NH', '3dhp', '3dhp/2', 320),
    0.91,
    ['name'],
  ),
  pairRow(
    'eden',
    'suspected',
    side('edena', 'Lake Eden', 'Eden, VT', 'osm', 'osm/way/3', 192, 1),
    side('edenb', 'Eden Lake', 'Eden, VT', 'nhd', 'nhd/3', 197),
    0.89,
    ['name'],
  ),
  pairRow(
    'melvin',
    'nearCertain',
    side('melvina', 'Melvin Bay', 'Tuftonboro, NH', 'nhd', 'nhd/4', 412, 2),
    side('melvinb', 'Melvin Bay', 'Tuftonboro, NH', 'user', 'drawn', 398),
    0.88,
    ['cls'],
  ),
  pairRow(
    'willoughby',
    'suspected',
    side('willoughbya', 'Lake Willoughby', 'Westmore, VT', 'osm', 'osm/way/4', 1738),
    side('willoughbyb', 'Willoughby Lake', 'Westmore, VT', '3dhp', '3dhp/4', 1702),
    0.47,
    ['name', 'outline'],
  ),
  pairRow(
    'island',
    'suspected',
    side('islanda', 'Island Pond', 'Brighton, VT', 'nhd', 'nhd/5', 626),
    side('islandb', 'Island Pond', 'Derby, VT', 'nhd', 'nhd/6', 41),
    0.33,
    ['place', 'acres', 'outline'],
  ),
  pairRow(
    'memph',
    'suspected',
    side('mempha', 'Lake Memphremagog', 'Newport, VT', 'osm', 'osm/way/5', 24022, 11),
    side('memphb', 'South Bay', 'Newport, VT', 'nhd', 'nhd/7', 980),
    0.31,
    ['name', 'cls', 'acres'],
  ),
  pairRow(
    'highland',
    'suspected',
    side('highlanda', 'Highland Lake', 'Stoddard, NH', 'nhd', 'nhd/8', 702),
    side('highlandb', 'Highland Lake', 'Washington, NH', 'nhd', 'nhd/9', 118),
    null,
    ['place', 'acres', 'outline'],
  ),
  pairRow('longsolo', 'suspected', LONG, null, null, []),
];
