import { zonedInstant } from '@skating/core';

import type { DecidedState } from '../../../inspector/InspectorFrame';
import {
  ALTON_DRAWN,
  ALTON_REFIT,
  ALTON_ROW,
  ALTON_SHORE_BEFORE,
  HERRICK_ROW,
  MALLETTS_ROW,
  MASCOMA_ROW,
  MEREDITH_ROW,
  MOULT_ROW,
  type Ring,
  SHELBURNE_ROW,
  SOUTHBAY_ROW,
  STALBANS_ROW,
  WINNIPESAUKEE_SOUTH,
} from '../../map/refitMapFixtures';
import type { RefitsItem, RefitsRow } from './refitsModel';

/**
 * **Board 4.6's chord re-fits, as `corpusTasks.item` and `listPage` would return them** — for stories
 * and tests only. Typed to the seams' view shapes (`RefitsItemFacts`, `RefitsRowFacts`), so a shape S6
 * changes fails here first. The bays and lakes are the public catalogs' (each outline a walk along
 * its lake's real shore); every person is invented.
 *
 * Alton Bay (the board's: the 12 Oct campaign held a re-fit 1.7× the bay back), and the states a
 * review can be in: Malletts Bay re-fitted unseen after a merge (the drawing no longer fit), a stale
 * mouth on St. Albans Bay, a review with no record (raised before the campaign kept what it changed),
 * decided and locked, every verb refused.
 */

export const REFITS_NOW = zonedInstant(2026, 10, 14, 12 * 60, 'America/New_York');
const D = 24 * 3_600_000;
const id = (s: string) => s.padEnd(32, '0') as never;
/** The 12 Oct campaign, as its run row dates it. */
const CAMPAIGN_AT = zonedInstant(2026, 10, 12, 9 * 60, 'America/New_York');

type Chord = [[number, number], [number, number]];
const chord = ([a, b]: Chord) =>
  [
    { lng: a[0], lat: a[1] },
    { lng: b[0], lat: b[1] },
  ] as RefitsRow['chords']['drawn'];

const holds = (acres: number, reports: number, landmarks: number, hazards: number) => ({
  acres,
  reports: { count: reports, capped: false },
  landmarks: { count: landmarks, capped: false },
  hazards: { count: hazards, capped: false },
});

const WINNI_ID = id('wbwinnipesaukee');

/** Alton Bay: the board's row and item — the re-fit held back, 1.7× the bay. */
export const ALTON: RefitsItem = {
  lane: 'chordRefits',
  taskId: id('ctalton'),
  facet: 'heldBack',
  filedAt: CAMPAIGN_AT,
  body: {
    id: WINNI_ID,
    name: 'Lake Winnipesaukee',
    place: 'Alton, NH',
    cls: 'lakePond',
    acres: 44_586,
  },
  can: { takeRefit: null, keepAsDrawn: null },
  decided: null,
  raisedBy: { campaignId: 'c-2026-10-12', at: CAMPAIGN_AT },
  raisedAgain: null,
  attached: { reports: 23, landmarks: 2, asks: 0, capped: false },
  neighbors: [],
  bay: { id: id('sbalton'), name: 'Alton Bay' },
  lake: 'Lake Winnipesaukee',
  outcome: 'kept',
  drawn: [ALTON_ROW.drawn],
  refit: [ALTON_ROW.refit],
  chords: { drawn: chord(ALTON_ROW.chords.drawn), refit: chord(ALTON_ROW.chords.refit) },
  areaRatio: 1.72,
  overlap: 0.58,
  cause: { kind: 'campaign', at: CAMPAIGN_AT, campaignId: 'c-2026-10-12' },
  since: CAMPAIGN_AT,
  drawnOutline: [ALTON_DRAWN],
  refitOutline: [ALTON_REFIT],
  shoreBefore: [ALTON_SHORE_BEFORE],
  mouthMoved: { meters: 130, end: 'a', bearingDeg: 4 },
  drew: {
    by: { userId: id('prsarah'), displayName: 'Sarah' },
    at: zonedInstant(2026, 2, 3, 15 * 60, 'America/New_York'),
  },
  holds: { drawn: holds(653, 23, 2, 4), refit: holds(1125, 31, 3, 5) },
};

/** Lake Winnipesaukee's southern shore: the lake's outline as `waterBodies.get` returns it. */
export const WINNIPESAUKEE_OUTLINE: GeoJSON.Polygon = {
  type: 'Polygon',
  coordinates: [WINNIPESAUKEE_SOUTH],
};

/** Malletts Bay: the drawing no longer fit after a merge, so the re-fit was applied unseen. */
export const MALLETTS: RefitsItem = {
  ...ALTON,
  taskId: id('ctmalletts'),
  facet: 'appliedUnseen',
  body: { ...ALTON.body, id: id('wbchamplain'), name: 'Lake Champlain', place: 'Colchester, VT' },
  can: { keepRefit: null },
  bay: { id: id('sbmalletts'), name: 'Malletts Bay' },
  lake: 'Lake Champlain',
  outcome: 'refitted',
  drawn: [MALLETTS_ROW.drawn],
  refit: [MALLETTS_ROW.refit],
  chords: { drawn: chord(MALLETTS_ROW.chords.drawn), refit: chord(MALLETTS_ROW.chords.refit) },
  areaRatio: 0.89,
  overlap: 0.86,
  cause: { kind: 'merge', at: REFITS_NOW - 5 * D, campaignId: null },
  since: REFITS_NOW - 5 * D,
  drawnOutline: [MALLETTS_ROW.drawn],
  refitOutline: [MALLETTS_ROW.refit],
  shoreBefore: null,
  mouthMoved: { meters: 410, end: 'b', bearingDeg: 92 },
  holds: { drawn: holds(2896, 6, 1, 0), refit: holds(2577, 6, 1, 0) },
};

/** St. Albans Bay: its mouth no longer meets the shore; the bay was re-clipped plainly. */
export const ST_ALBANS: RefitsItem = {
  ...MALLETTS,
  taskId: id('ctstalbans'),
  can: { keepReclip: null },
  bay: { id: id('sbstalbans'), name: 'St. Albans Bay' },
  outcome: 'stale',
  drawn: [STALBANS_ROW.drawn],
  refit: null,
  chords: { drawn: chord(STALBANS_ROW.chords.drawn), refit: null },
  areaRatio: null,
  overlap: null,
  cause: { kind: 'campaign', at: CAMPAIGN_AT, campaignId: 'c-2026-10-12' },
  since: CAMPAIGN_AT,
  drawnOutline: [STALBANS_ROW.drawn],
  refitOutline: null,
  mouthMoved: null,
  holds: { drawn: holds(1840, 2, 0, 1), refit: null },
};

/**
 * Herrick Cove before the campaign kept what it changed: no side row, so nothing recorded beside
 * the review — no figures, no second outline; only *Keep as it is* (GR22).
 */
export const HERRICK_UNRECORDED: RefitsItem = {
  ...ALTON,
  taskId: id('ctherrick'),
  body: { ...ALTON.body, id: id('wbsunapee'), name: 'Lake Sunapee', place: 'Sunapee, NH' },
  can: { keepAsIs: null },
  bay: { id: id('sbherrick'), name: 'Herrick Cove' },
  lake: 'Lake Sunapee',
  drawn: null,
  refit: null,
  chords: { drawn: null, refit: null },
  areaRatio: null,
  overlap: null,
  cause: null,
  since: REFITS_NOW - 4 * D,
  drawnOutline: null,
  refitOutline: null,
  shoreBefore: null,
  mouthMoved: null,
  holds: { drawn: holds(48, 0, 0, 0), refit: null },
};

const ALREADY = 'This has already been decided.';

/** Alton Bay, its re-fit taken a few minutes ago by another staff member. */
export const ALTON_DECIDED: RefitsItem = {
  ...ALTON,
  can: { takeRefit: ALREADY, keepAsDrawn: ALREADY },
  decided: {
    at: REFITS_NOW - 10 * 60_000,
    by: { userId: id('prkate'), displayName: 'Kate Donovan' },
    decision: 'refit_taken',
    actionId: id('marefit'),
    byMe: false,
  },
};

/** The lock the frame draws over `ALTON_DECIDED`. */
export const ALTON_LOCK: DecidedState = {
  by: 'Kate Donovan',
  at: REFITS_NOW - 10 * 60_000,
  decisionWord: 're-fit taken',
  byMe: false,
  actionId: 'marefit',
};

/** Every verb refused: the bay was redrawn in the Body console since the campaign asked. */
export const ALTON_REFUSED: RefitsItem = {
  ...ALTON,
  can: {
    takeRefit: 'Alton Bay was redrawn since this was asked.',
    keepAsDrawn: 'Alton Bay was redrawn since this was asked.',
  },
};

/** Only the drawing may be kept: the re-fit isn't on file to take (its record was cut short). */
export const ALTON_NO_TAKE: RefitsItem = {
  ...ALTON,
  can: { takeRefit: 'The re-fit isn’t on file to take.', keepAsDrawn: null },
};

/** The row the list draws for an item (the item's own row facts, the frame's base). */
export function rowOf(item: RefitsItem): RefitsRow {
  const {
    drawnOutline: _d,
    refitOutline: _r,
    shoreBefore: _s,
    mouthMoved: _m,
    drew: _w,
    holds: _h,
    raisedBy: _rb,
    raisedAgain: _ra,
    attached: _a,
    neighbors: _n,
    ...row
  } = item;
  return row;
}

function boardRow(
  seed: string,
  bay: string,
  lake: string,
  outcome: RefitsRow['outcome'],
  rings: { drawn: Ring; refit: Ring; chords: { drawn: Chord; refit: Chord } },
  areaRatio: number,
  cause: NonNullable<RefitsRow['cause']>,
): RefitsRow {
  return {
    ...rowOf(ALTON),
    taskId: id(`ct${seed}`),
    facet: outcome === 'kept' ? 'heldBack' : 'appliedUnseen',
    filedAt: cause.at,
    bay: { id: id(`sb${seed}`), name: bay },
    lake,
    outcome,
    drawn: [rings.drawn],
    refit: [rings.refit],
    chords: { drawn: chord(rings.chords.drawn), refit: chord(rings.chords.refit) },
    areaRatio,
    since: cause.at,
    cause,
    can: outcome === 'kept' ? { takeRefit: null, keepAsDrawn: null } : { keepRefit: null },
  };
}

const CAMPAIGN = { kind: 'campaign', at: CAMPAIGN_AT, campaignId: 'c-2026-10-12' } as const;

/** Board 4.6's open list: seven bays, what the campaign did to each. */
export const REFIT_BOARD_ROWS: readonly RefitsRow[] = [
  rowOf(ALTON),
  boardRow('meredith', 'Meredith Bay', 'Lake Winnipesaukee', 'kept', MEREDITH_ROW, 0.64, CAMPAIGN),
  boardRow('moult', 'Moultonborough Bay', 'Lake Winnipesaukee', 'kept', MOULT_ROW, 1.6, CAMPAIGN),
  boardRow('herrick', 'Herrick Cove', 'Lake Sunapee', 'kept', HERRICK_ROW, 0.66, {
    kind: 'campaign',
    at: REFITS_NOW - 4 * D,
    campaignId: 'c-2026-10-10',
  }),
  rowOf(MALLETTS),
  boardRow('stalbans', 'St. Albans Bay', 'Lake Champlain', 'refitted', STALBANS_ROW, 0.91, {
    kind: 'merge',
    at: REFITS_NOW - 5 * D,
    campaignId: null,
  }),
  boardRow('southbay', 'South Bay', 'Lake Memphremagog', 'kept', SOUTHBAY_ROW, 1.9, {
    kind: 'restore',
    at: REFITS_NOW - 6 * D,
    campaignId: null,
  }),
];

function decidedRow(
  seed: string,
  bay: string,
  lake: string,
  rings: { drawn: Ring; refit: Ring; chords: { drawn: Chord; refit: Chord } },
  decision: 'refit_taken' | 'kept_as_drawn',
  by: string,
  ago: number,
): RefitsRow {
  return {
    ...boardRow(seed, bay, lake, 'kept', rings, 1.2, CAMPAIGN),
    can: { takeRefit: ALREADY, keepAsDrawn: ALREADY },
    decided: {
      at: REFITS_NOW - ago,
      by: { userId: id(`pr${by.toLowerCase()}`), displayName: by },
      decision,
      actionId: id(`ma${seed}`),
      byMe: false,
    },
  };
}

/** The decided tail: the decision's own words, and who made it. */
export const REFIT_DECIDED_ROWS: readonly RefitsRow[] = [
  decidedRow(
    'mascoma',
    'Mascoma North',
    'Mascoma Lake',
    MASCOMA_ROW,
    'refit_taken',
    'Teagan',
    3 * D,
  ),
  decidedRow(
    'shelburne',
    'Shelburne Bay',
    'Lake Champlain',
    SHELBURNE_ROW,
    'kept_as_drawn',
    'Sarah',
    4 * D,
  ),
];

/** The items a board story opens by ref. */
export const REFIT_ITEMS: readonly RefitsItem[] = [ALTON, MALLETTS, ST_ALBANS, HERRICK_UNRECORDED];
