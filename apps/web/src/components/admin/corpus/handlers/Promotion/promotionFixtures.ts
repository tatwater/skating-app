import { zonedInstant } from '@skating/core';

import { CRYSTAL_GAS_HOLE, FAIRLEE_RIDGE, MOREY_SPRING } from '../../map/passMapFixtures';
import type { PromotionItem, PromotionRow } from './promotionModel';

/**
 * **Board 4.9's candidates, as `corpusTasks.item` and `listPage` would return them** (B01-7d) — for
 * stories and tests only, typed to the seams' view shapes (`PromotionItemFacts`), so a shape S8
 * changes fails here first. The lakes are real and public; every person is invented (the boards'
 * cast). The pass is 2026–27's: its candidates are winter 2025–26's pins.
 *
 * The board's three (a gas hole a pattern also holds, a spring, a ridge archived by its votes), and
 * the states a task can be in: no pattern, decided (promoted, left hidden) and every verb refused.
 */

const NY = 'America/New_York';
export const PROMOTION_NOW = zonedInstant(2026, 9, 14, 12 * 60, NY);
const OPENED_AT = zonedInstant(2026, 7, 2, 4 * 60, NY);
const id = (s: string) => s.padEnd(32, '0') as never;
const person = (seed: string, name: string) => ({ userId: id(`pr${seed}`), displayName: name });
const at = (m: number, d: number) => zonedInstant(m >= 7 ? 2025 : 2026, m, d, 10 * 60, NY);

const KATE = person('kate', 'Kate Donovan');
const ROB = person('rob', 'Rob Tremblay');
const JAMIE = person('jamie', 'Jamie Moreau');
const LUC = person('luc', 'Luc Pelletier');

/** Crystal Lake's gas hole, the board's open card: a pattern holds it (GR37). */
export const CRYSTAL_PIN: PromotionItem = {
  lane: 'promotion',
  taskId: id('ctcrystalpin'),
  facet: 'notRecorded',
  filedAt: OPENED_AT,
  body: {
    id: id('wbcrystal'),
    name: 'Crystal Lake',
    place: 'Enfield, NH',
    cls: 'lakePond',
    acres: 364,
  },
  can: { promoteCandidate: null, leaveHidden: null },
  decided: null,
  raisedBy: null,
  raisedAgain: null,
  attached: { reports: 0, landmarks: 0, asks: 0, capped: false },
  neighbors: [],
  hazard: id('hzc1'),
  lake: 'Crystal Lake',
  place: 'North cove',
  town: 'Enfield NH',
  type: 'gas_hole',
  becomes: 'gas_hole',
  shape: { kind: 'point_radius', radiusMeters: 8, bufferMeters: null },
  thumb: CRYSTAL_GAS_HOLE,
  reported: { at: at(1, 9), by: KATE },
  confirms: 4,
  gone: 0,
  line: {
    confirmations: [at(1, 14), at(1, 22), at(2, 3), at(3, 2)],
    healedAt: null,
    capped: false,
  },
  description: 'Bubbling, about two feet across. Stayed open most of January.',
  alsoPattern: { id: id('hrcrystalgas'), seen: 2, window: 4 },
  season: 2025,
  rings: CRYSTAL_GAS_HOLE,
  confirmations: [
    { at: at(1, 14), by: ROB },
    { at: at(1, 22), by: ROB },
    { at: at(2, 3), by: JAMIE },
    { at: at(3, 2), by: LUC },
  ],
  confirmationsCapped: false,
  nearLandmark: null,
};

/** Lake Morey's spring: no pattern holds it. */
export const MOREY_PIN: PromotionItem = {
  ...CRYSTAL_PIN,
  taskId: id('ctmoreypin'),
  body: {
    ...CRYSTAL_PIN.body,
    id: id('wbmorey'),
    name: 'Lake Morey',
    place: 'Fairlee, VT',
    acres: 547,
  },
  hazard: id('hzmorey'),
  lake: 'Lake Morey',
  place: 'East shore',
  town: 'Fairlee VT',
  type: 'spring_current',
  becomes: 'spring_current',
  shape: { kind: 'point_radius', radiusMeters: 12, bufferMeters: null },
  thumb: MOREY_SPRING,
  rings: MOREY_SPRING,
  reported: { at: at(12, 28), by: JAMIE },
  confirms: 1,
  line: { confirmations: [at(1, 11)], healedAt: null, capped: false },
  confirmations: [{ at: at(1, 11), by: ROB }],
  description: 'Soft dark patch off the dock, open again after the cold snap.',
  alsoPattern: null,
  nearLandmark: 'Bonnie Oaks dock',
};

/** Lake Fairlee's ridge: one voted it gone, and its votes archived it on 18 Feb. */
export const FAIRLEE_PIN: PromotionItem = {
  ...CRYSTAL_PIN,
  taskId: id('ctfairleepin'),
  body: {
    ...CRYSTAL_PIN.body,
    id: id('wbfairlee'),
    name: 'Lake Fairlee',
    place: 'Thetford, VT',
    acres: 460,
  },
  hazard: id('hzfairlee'),
  lake: 'Lake Fairlee',
  place: 'Middle Brook',
  town: 'Thetford VT',
  type: 'pressure_ridge',
  becomes: 'recurring_pressure_ridge',
  shape: { kind: 'line', radiusMeters: null, bufferMeters: 15 },
  thumb: FAIRLEE_RIDGE,
  rings: FAIRLEE_RIDGE,
  reported: { at: at(1, 19), by: LUC },
  confirms: 2,
  gone: 1,
  line: { confirmations: [at(1, 24), at(2, 1)], healedAt: at(2, 18), capped: false },
  confirmations: [
    { at: at(1, 24), by: KATE },
    { at: at(2, 1), by: ROB },
  ],
  description: null,
  alsoPattern: null,
};

/** Decided: promoted by Sarah, locked; and one left hidden. */
export const CRYSTAL_PROMOTED: PromotionItem = {
  ...CRYSTAL_PIN,
  taskId: id('ctcrystaldone'),
  can: {},
  decided: {
    at: PROMOTION_NOW - 3 * 3_600_000,
    by: person('sarah', 'Sarah Berman'),
    decision: 'promoted',
    actionId: id('macrystal'),
    byMe: false,
  },
};
export const MOREY_LEFT_HIDDEN: PromotionItem = {
  ...MOREY_PIN,
  taskId: id('ctmoreyhidden'),
  // As the server answers a pin left hidden: the lock's words for the two verbs, Reopen allowed.
  can: {
    promoteCandidate: 'Decided by Matt Steinberg · left hidden',
    leaveHidden: 'Decided by Matt Steinberg · left hidden',
    reopenCandidate: null,
  },
  decided: {
    at: PROMOTION_NOW - 26 * 3_600_000,
    by: person('matt', 'Matt Steinberg'),
    decision: 'left_hidden',
    actionId: id('mamorey'),
    byMe: false,
  },
};

/** Every verb refused: the pin was hidden since the pass opened (the server's words). */
export const FAIRLEE_REFUSED: PromotionItem = {
  ...FAIRLEE_PIN,
  taskId: id('ctfairleerefused'),
  can: {
    promoteCandidate: 'This pin was hidden since the pass opened.',
    leaveHidden: 'This pin was hidden since the pass opened.',
  },
};

/** A row as `listPage` returns it: the item less what only the inspector reads. */
export function rowOf(item: PromotionItem): PromotionRow {
  const {
    season: _s,
    rings: _r,
    confirmations: _c,
    confirmationsCapped: _cc,
    nearLandmark: _n,
    raisedBy: _rb,
    raisedAgain: _ra,
    attached: _a,
    neighbors: _nb,
    ...row
  } = item;
  return row as PromotionRow;
}

/** Board 4.9's three open cards, in its order. */
export const PROMOTION_BOARD_ROWS: readonly PromotionRow[] = [
  CRYSTAL_PIN,
  MOREY_PIN,
  FAIRLEE_PIN,
].map(rowOf);
/** The decided tabs' rows: *Promoted* and *Left hidden*. */
export const PROMOTION_DECIDED_ROWS: Readonly<
  Record<'promoted' | 'leftHidden', readonly PromotionRow[]>
> = {
  promoted: [rowOf(CRYSTAL_PROMOTED)],
  leftHidden: [rowOf(MOREY_LEFT_HIDDEN)],
};

export const PROMOTION_ITEMS: readonly PromotionItem[] = [
  CRYSTAL_PIN,
  MOREY_PIN,
  FAIRLEE_PIN,
  CRYSTAL_PROMOTED,
  MOREY_LEFT_HIDDEN,
  FAIRLEE_REFUSED,
];
