import { zonedInstant } from '@skating/core';

import type { DecidedState } from '../../../inspector/InspectorFrame';
import type { BayParentsView, CorpusRowOf } from '../../corpusTypes';
import type { BaysItem, Candidate } from './baysModel';

/**
 * **Board 4.5's orphan bays, as `corpusTasks.item`, `listPage` and `corpusBays.bayParents` would
 * return them** — for stories and tests only. Typed to the seams' view shapes (`BaysItemFacts`,
 * `BayParentsView`), so a shape S5 changes fails here first. The lakes and towns are the public
 * catalogs'; every person is invented.
 *
 * Hebron Bay over Newfound Lake's northwest cove (43 % inside the shore; Hebron Marsh smaller than
 * the bay), and the states it can be in: not measured yet, decided and locked, every verb refused,
 * asked again; Melvin Bay, which Lake Winnipesaukee already holds as a bay — the fold (D323); and
 * Snow's Cove, beside Wequaquet Lake and touching it — a landmark on its shore, never a bay (D329).
 */

export const BAYS_NOW = zonedInstant(2026, 10, 14, 12 * 60, 'America/New_York');
const D = 24 * 3_600_000;
const id = (s: string) => s.padEnd(32, '0') as never;

const NEWFOUND_ID = id('wbnewfound');
const MARSH_ID = id('wbhebronmarsh');

/** Hebron Bay: OSM's natural=bay over Newfound's northwest cove, held most by the lake (43 %). */
export const HEBRON: BaysItem = {
  lane: 'orphanBays',
  taskId: id('cthebron'),
  facet: 'partlyInside',
  filedAt: BAYS_NOW - 2 * D,
  body: { id: id('wbhebronbay'), name: 'Hebron Bay', place: 'Hebron, NH', cls: 'bay', acres: 112 },
  can: { makeBay: null, bayToLandmark: null, notABay: null },
  decided: null,
  raisedBy: { campaignId: 'c-2026-10-12', at: BAYS_NOW - 2 * D },
  raisedAgain: null,
  attached: { reports: 2, landmarks: 0, asks: 0, capped: false },
  neighbors: [],
  // What a settle would record (D306): the bay's outline (Co40).
  evidence: 'outline:hebron-bay',
  heldMostBy: {
    id: NEWFOUND_ID,
    name: 'Newfound Lake',
    share: 0.43,
    offMeters: null,
    touching: true,
  },
  measured: true,
  holders: [
    { id: NEWFOUND_ID, name: 'Newfound Lake', share: 0.43, offMeters: null, touching: true },
    { id: MARSH_ID, name: 'Hebron Marsh', share: 0.21, offMeters: null, touching: true },
  ],
  outlineAcres: 112,
};

const NEWFOUND: Candidate = {
  id: NEWFOUND_ID,
  name: 'Newfound Lake',
  acres: 4468,
  touching: true,
  share: 0.43,
  keepsAcres: 48,
  dropsAcres: 64,
  reportsMoving: { count: 2, capped: false },
  smallerThanBay: false,
  isBay: false,
  suggested: true,
  makeBay: null,
  bayToLandmark: null,
  existingBay: null,
  foldIntoBay: null,
};

const MARSH: Candidate = {
  id: MARSH_ID,
  name: 'Hebron Marsh',
  acres: 86,
  touching: true,
  share: 0.21,
  keepsAcres: 24,
  dropsAcres: 88,
  reportsMoving: { count: 2, capped: false },
  smallerThanBay: true,
  isBay: false,
  suggested: false,
  makeBay: 'Hebron Marsh is smaller than the bay.',
  bayToLandmark: 'Hebron Marsh is smaller than the bay.',
  existingBay: null,
  foldIntoBay: null,
};

/** A pond nearby whose clip would keep too little of the bay: a candidate no verb takes. */
const SPECTACLE: Candidate = {
  id: id('wbspectacle'),
  name: 'Spectacle Pond',
  acres: 240,
  touching: false,
  share: 0.06,
  keepsAcres: 7,
  dropsAcres: 105,
  reportsMoving: { count: 0, capped: false },
  smallerThanBay: false,
  isBay: false,
  suggested: false,
  makeBay: 'The clip would keep less than a quarter of the bay.',
  bayToLandmark: 'The clip would keep less than a quarter of the bay.',
  existingBay: null,
  foldIntoBay: null,
};

/** `bayParents` for Hebron Bay: the lake (suggested), the marsh, a pond too far off. */
export const HEBRON_PARENTS: BayParentsView = {
  candidates: [NEWFOUND, MARSH, SPECTACLE],
  capped: false,
};

/** Hebron Bay before its holders are measured: *Being measured*, the candidates still read live. */
export const HEBRON_NOT_MEASURED: BaysItem = {
  ...HEBRON,
  facet: 'notRecorded',
  raisedBy: null,
  heldMostBy: null,
  measured: false,
  holders: null,
};

const ALREADY = 'This has already been decided.';

/** Made a bay of Newfound Lake a few minutes ago by another staff member. */
export const HEBRON_DECIDED: BaysItem = {
  ...HEBRON,
  can: { makeBay: ALREADY, bayToLandmark: ALREADY, notABay: ALREADY },
  decided: {
    at: BAYS_NOW - 10 * 60_000,
    by: { userId: id('prkate'), displayName: 'Kate Donovan' },
    decision: 'made_bay',
    actionId: id('macorpusfold'),
    byMe: false,
  },
};

/** The lock the frame draws over `HEBRON_DECIDED`. */
export const HEBRON_LOCK: DecidedState = {
  by: 'Kate Donovan',
  at: BAYS_NOW - 10 * 60_000,
  decisionWord: 'made a bay',
  byMe: false,
  actionId: 'macorpusfold',
};

/**
 * Answered outside the lane (Co39): Kate reclassed it as a wetland in the Body console, and the
 * reclass settled the question in her name.
 */
export const HEBRON_RECLASSED_ELSEWHERE: BaysItem = {
  ...HEBRON_DECIDED,
  body: { ...HEBRON_DECIDED.body, cls: 'wetland' },
  decided: {
    at: BAYS_NOW - 25 * 60_000,
    by: { userId: id('prkate'), displayName: 'Kate Donovan' },
    decision: 'reclassed_elsewhere',
    actionId: id('macorpusreclass'),
    byMe: false,
  },
};

const GONE = 'Hebron Bay was merged into another body since this was asked.';

/** Every verb refused: the bay was merged away since the campaign asked. */
export const HEBRON_REFUSED: BaysItem = {
  ...HEBRON,
  can: { makeBay: GONE, bayToLandmark: GONE, notABay: GONE },
};

/** `bayParents` once the bay is gone: every candidate refused by the same rule. */
export const HEBRON_REFUSED_PARENTS: BayParentsView = {
  candidates: HEBRON_PARENTS.candidates.map((c) => ({ ...c, makeBay: GONE, bayToLandmark: GONE })),
  capped: false,
};

/** Settled once, asked again: its outline changed since (D306, D322). */
export const HEBRON_ASKED_AGAIN: BaysItem = {
  ...HEBRON,
  raisedAgain: {
    previous: {
      at: BAYS_NOW - 40 * D,
      by: { userId: id('prkate'), displayName: 'Kate Donovan' },
      decision: 'reclassed',
      actionId: id('macorpusclass'),
      byMe: false,
    },
  },
};

const WINNI_ID = id('wbwinni');

/** Melvin Bay (1 ac): Lake Winnipesaukee already holds a bay of the name — the fold (D323). */
export const MELVIN: BaysItem = {
  ...HEBRON,
  taskId: id('ctmelvin'),
  body: {
    id: id('wbmelvinbay'),
    name: 'Melvin Bay',
    place: 'Tuftonboro, NH',
    cls: 'bay',
    acres: 1,
  },
  can: { makeBay: null, bayToLandmark: null, notABay: null, foldIntoBay: null },
  attached: { reports: 0, landmarks: 0, asks: 0, capped: false },
  heldMostBy: {
    id: WINNI_ID,
    name: 'Lake Winnipesaukee',
    share: 0.97,
    offMeters: null,
    touching: true,
  },
  holders: [
    { id: WINNI_ID, name: 'Lake Winnipesaukee', share: 0.97, offMeters: null, touching: true },
  ],
  outlineAcres: 1,
};

/** `bayParents` for Melvin Bay: the lake, holding Melvin Bay already. */
export const MELVIN_PARENTS: BayParentsView = {
  candidates: [
    {
      ...NEWFOUND,
      id: WINNI_ID,
      name: 'Lake Winnipesaukee',
      acres: 44469,
      share: 0.97,
      keepsAcres: 1,
      dropsAcres: 0,
      reportsMoving: { count: 0, capped: false },
      existingBay: { id: id('sbmelvin') as never, name: 'Melvin Bay' },
      foldIntoBay: null,
    },
  ],
  capped: false,
};

const WEQUAQUET_ID = id('wbwequaquet');
/** The server's sentence for *Make a bay* of a lake the orphan only touches (D329). */
export const BESIDE_NOT_INSIDE =
  'This bay sits beside the lake, not inside it, so it can’t be one of the lake’s bays. It can be a landmark on the lake’s shore instead.';

/**
 * Snow's Cove (5 ac): none of it inside Wequaquet Lake, whose shore is 3 m off — it touches the lake,
 * so it can be a landmark on its shore, never one of its bays (D329).
 */
export const SNOWS_COVE: BaysItem = {
  ...HEBRON,
  taskId: id('ctsnows'),
  facet: 'outsideEverything',
  body: {
    id: id('wbsnowscove'),
    name: 'Snow’s Cove',
    place: 'Barnstable, MA',
    cls: 'bay',
    acres: 5,
  },
  can: { makeBay: BESIDE_NOT_INSIDE, bayToLandmark: null, notABay: null },
  attached: { reports: 0, landmarks: 0, asks: 0, capped: false },
  heldMostBy: { id: WEQUAQUET_ID, name: 'Wequaquet Lake', share: 0, offMeters: 3, touching: true },
  holders: [{ id: WEQUAQUET_ID, name: 'Wequaquet Lake', share: 0, offMeters: 3, touching: true }],
  outlineAcres: 5,
};

/** `bayParents` for Snow's Cove: the lake it touches, suggested for a landmark, refusing the bay. */
export const SNOWS_COVE_PARENTS: BayParentsView = {
  candidates: [
    {
      ...NEWFOUND,
      id: WEQUAQUET_ID,
      name: 'Wequaquet Lake',
      acres: 596,
      touching: true,
      share: 0,
      keepsAcres: 0,
      dropsAcres: 5,
      reportsMoving: { count: 0, capped: false },
      suggested: true,
      makeBay: BESIDE_NOT_INSIDE,
      bayToLandmark: null,
    },
  ],
  capped: false,
};

// ── Rows ───────────────────────────────────────────────────────────────────────────────────────────────

/** A bay's row, from its item. */
export function rowOf(item: BaysItem): CorpusRowOf<'orphanBays'> {
  return {
    lane: 'orphanBays',
    taskId: item.taskId,
    facet: item.facet,
    filedAt: item.filedAt,
    body: item.body,
    can: item.can,
    decided: item.decided,
    heldMostBy: item.heldMostBy,
    measured: item.measured,
  };
}

function bayRow(
  seed: string,
  name: string,
  place: string,
  acres: number,
  held: [string, number, number?] | null,
  measured = true,
): CorpusRowOf<'orphanBays'> {
  return {
    lane: 'orphanBays',
    taskId: id(`ct${seed}`),
    facet: !measured
      ? 'notRecorded'
      : held === null || held[1] === 0
        ? 'outsideEverything'
        : 'partlyInside',
    filedAt: BAYS_NOW - 2 * D,
    body: { id: id(`wb${seed}`), name, place, cls: 'bay', acres },
    can: { makeBay: null, bayToLandmark: null, notABay: null },
    decided: null,
    heldMostBy:
      held === null
        ? null
        : {
            id: id(`wbh${seed}`),
            name: held[0],
            share: held[1],
            offMeters: held[2] ?? null,
            // The server's rule (core's `holderTouches`): some of it held, or the shore within 30 m.
            touching: held[1] > 0 || (held[2] ?? Number.POSITIVE_INFINITY) <= 30,
          },
    measured,
  };
}

/** Board 4.5's list, in its order (the most acres first); Hebron Bay is the open row. */
export const BAY_BOARD_ROWS: CorpusRowOf<'orphanBays'>[] = [
  bayRow('lily', 'Lily Bay', 'Beaver Cove, ME', 380, ['Moosehead Lake', 0.48]),
  bayRow('halfmoon', 'Half Moon Cove', 'Colchester, VT', 330, ['Lake Champlain', 0, 40]),
  bayRow('northbay', 'North Bay', 'Tupper Lake, NY', 210, null),
  rowOf(HEBRON),
  bayRow('kent', 'Kent Cove', 'Holderness, NH', 64, ['Squam Lake', 0.38]),
  bayRow('sandy', 'Sandy Bay', 'Ferrisburgh, VT', 52, ['Lake Champlain', 0.06]),
  bayRow('backbay', 'Back Bay', 'Newbury, VT', 44, null),
  bayRow('goose', 'Goose Cove', 'Wolfeboro, NH', 31, ['Lake Wentworth', 0.34]),
  bayRow('herrick', 'Herrick Cove', 'New London, NH', 26, ['Little Lake Sunapee', 0.22]),
  bayRow('smith', 'Smith Cove', 'Gilford, NH', 18, ['Lake Winnipesaukee', 0.12]),
  bayRow('ash', 'Ash Cove', 'Moultonborough, NH', 15, ['Squam Lake', 0.29]),
  bayRow('cedar', 'Cedar Cove', 'Rangeley, ME', 12, ['Rangeley Lake', 0, 210]),
  bayRow('mill', 'Mill Cove', 'Sunapee, NH', 9, null, false),
  rowOf(SNOWS_COVE),
];
