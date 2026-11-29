import { zonedInstant } from '@skating/core';

import type { DecidedState } from '../../../inspector/InspectorFrame';
import type { PlaceNameItem, PlaceNameRow } from './placeNamesModel';

/**
 * **Board 4.7's place names, as `corpusTasks.item` and `listPage` would return them** — for stories
 * and tests only. Typed to the seams' view shapes (`PlaceNameItemView`, `PlaceNameRowView`), so a shape
 * S7 changes fails here first. The lakes are the public catalogs'; the names are invented stand-ins in
 * the shape of the community's (counts only, never a message, L5a); every person is invented.
 *
 * Hero's Welcome (the board's: three spellings, three lakes met, Lake Champlain suggested), the flats
 * (four lakes met, none suggested), the Narrows (on Mascoma Lake from the emails), a name with neither
 * a lake nor a lake met (121 of dev's 238), placed, dismissed, and every verb refused.
 */

export const PLACES_NOW = zonedInstant(2026, 10, 14, 12 * 60, 'America/New_York');
const D = 24 * 3_600_000;
const id = (s: string) => s.padEnd(32, '0') as never;

export const LAKE_IDS = {
  champlain: id('wbchamplain'),
  carmi: id('wbcarmi'),
  memphremagog: id('wbmemphremagog'),
  morey: id('wbmorey'),
  fairlee: id('wbfairlee'),
  mascoma: id('wbmascoma'),
} as const;

const OPEN_CAN = {
  setLake: null,
  dismissPlaceName: null,
  reopenPlaceName: 'Only a dismissed name can be reopened.',
  setSpellings: null,
} as const;

/** Hero's Welcome: the board's selected name — three spellings, three lakes, Champlain suggested. */
export const HEROS: PlaceNameItem = {
  lane: 'placeNames',
  id: id('pnheros'),
  name: 'Hero’s Welcome',
  aliases: ['Heros Welcome', 'the Hero’s Welcome store'],
  states: ['VT'],
  messages: 7,
  skatedMessages: 7,
  lake: null,
  candidates: 3,
  alreadyNamed: false,
  status: 'open',
  can: OPEN_CAN,
  decided: null,
  spellings: [
    { value: 'Hero’s Welcome', emails: 4, suggested: true },
    { value: 'Heros Welcome', emails: 2, suggested: false },
    { value: 'the Hero’s Welcome store', emails: 1, suggested: false },
  ],
  lakes: [
    { id: LAKE_IDS.champlain, name: 'Lake Champlain', states: ['NY', 'VT', 'QC'], suggested: true },
    { id: LAKE_IDS.carmi, name: 'Lake Carmi', states: ['VT'], suggested: false },
    {
      id: LAKE_IDS.memphremagog,
      name: 'Lake Memphremagog',
      states: ['VT', 'QC'],
      suggested: false,
    },
  ],
  dismissed: null,
};

/** The flats (board `?pick=flats`): one spelling, four lakes met, the emails naming none. */
export const FLATS: PlaceNameItem = {
  ...HEROS,
  id: id('pnflats'),
  name: 'the flats',
  aliases: [],
  messages: 3,
  skatedMessages: 2,
  candidates: 4,
  spellings: [{ value: 'the flats', emails: 3, suggested: false }],
  lakes: [
    { id: LAKE_IDS.morey, name: 'Lake Morey', states: ['VT'], suggested: false },
    {
      id: LAKE_IDS.champlain,
      name: 'Lake Champlain',
      states: ['NY', 'VT', 'QC'],
      suggested: false,
    },
    { id: LAKE_IDS.carmi, name: 'Lake Carmi', states: ['VT'], suggested: false },
    { id: LAKE_IDS.fairlee, name: 'Lake Fairlee', states: ['VT'], suggested: false },
  ],
};

/** The Narrows: on Mascoma Lake from the emails, two other spellings. */
export const NARROWS: PlaceNameItem = {
  ...HEROS,
  id: id('pnnarrows'),
  name: 'the Narrows',
  aliases: ['The Narrows', 'Mascoma narrows'],
  states: ['NH'],
  messages: 12,
  skatedMessages: 9,
  lake: { id: LAKE_IDS.mascoma, label: 'Mascoma Lake · NH', setBy: null },
  candidates: 0,
  spellings: [
    { value: 'the Narrows', emails: 8, suggested: true },
    { value: 'The Narrows', emails: 3, suggested: false },
    { value: 'Mascoma narrows', emails: 1, suggested: false },
  ],
  lakes: [],
};

/** A name the emails met on no lake, and no lake set: the moderator finds one. */
export const TOWN_LINE: PlaceNameItem = {
  ...HEROS,
  id: id('pntownline'),
  name: 'the town line',
  aliases: [],
  states: ['NH'],
  messages: 1,
  skatedMessages: 0,
  candidates: 0,
  spellings: [{ value: 'the town line', emails: 1, suggested: false }],
  lakes: [],
};

const ALREADY = 'This name has already been decided.';

/** Placed on Lake Champlain a few minutes ago by another staff member (its landmark dropped). */
export const HEROS_PLACED: PlaceNameItem = {
  ...HEROS,
  // Its own id, so a board story can hold it beside the open one.
  id: id('pnherosplaced'),
  status: 'placed',
  lake: {
    id: LAKE_IDS.champlain,
    label: 'Lake Champlain · NY, VT',
    setBy: { userId: id('prkate'), displayName: 'Kate Donovan' },
  },
  can: {
    setLake: ALREADY,
    dismissPlaceName: ALREADY,
    reopenPlaceName: ALREADY,
    setSpellings: ALREADY,
  },
  decided: {
    at: PLACES_NOW - 10 * 60_000,
    by: { userId: id('prkate'), displayName: 'Kate Donovan' },
    decision: 'placed',
    actionId: id('maplaced'),
    byMe: false,
  },
};

/** The lock the frame draws over `HEROS_PLACED`. */
export const HEROS_PLACED_LOCK: DecidedState = {
  by: 'Kate Donovan',
  at: PLACES_NOW - 10 * 60_000,
  decisionWord: 'placed',
  byMe: false,
  actionId: 'maplaced',
};

/** Dismissed as too vague two days ago: *Reopen* is its one verb. */
export const FLATS_DISMISSED: PlaceNameItem = {
  ...FLATS,
  id: id('pnflatsdismissed'),
  status: 'dismissed',
  can: {
    setLake: ALREADY,
    dismissPlaceName: ALREADY,
    reopenPlaceName: null,
    setSpellings: ALREADY,
  },
  decided: {
    at: PLACES_NOW - 2 * D,
    by: { userId: id('prsarah'), displayName: 'Sarah' },
    decision: 'dismissed',
    actionId: id('madismissed'),
    byMe: false,
  },
  dismissed: { reason: 'too_vague', note: null },
};

/** Every verb refused: the viewer can't triage place names. */
export const HEROS_REFUSED: PlaceNameItem = {
  ...HEROS,
  can: {
    setLake: 'You need the place names permission.',
    dismissPlaceName: 'You need the place names permission.',
    reopenPlaceName: 'You need the place names permission.',
    setSpellings: 'You need the place names permission.',
  },
};

/** The row the list draws for an item. */
export function rowOf(item: PlaceNameItem): PlaceNameRow {
  const { spellings: _s, lakes: _l, dismissed: _d, ...row } = item;
  return row;
}

function boardRow(
  seed: string,
  name: string,
  states: string[],
  aliases: number,
  messages: number,
  skated: number,
  lake: { label: string } | null,
  candidates: number,
  alreadyNamed = false,
): PlaceNameRow {
  return {
    ...rowOf(HEROS),
    id: id(`pn${seed}`),
    name,
    aliases: Array.from({ length: aliases }, (_, i) => `${name} ${i + 2}`),
    states,
    messages,
    skatedMessages: skated,
    lake: lake === null ? null : { id: id(`wb${seed}`), label: lake.label, setBy: null },
    candidates,
    alreadyNamed,
  };
}

/** Board 4.7's open list, most mentioned first. */
export const PLACE_BOARD_ROWS: readonly PlaceNameRow[] = [
  rowOf(NARROWS),
  boardRow('apple', 'Apple Island', ['VT'], 1, 9, 6, { label: 'Lake Champlain · NY, VT' }, 0),
  rowOf(HEROS),
  boardRow('caves', 'the sea caves', ['VT', 'NY'], 0, 6, 2, null, 2),
  boardRow('causeway', 'the causeway', ['NH'], 1, 4, 4, { label: 'Mascoma Lake · NH' }, 0),
  boardRow('treasure', 'Treasure Island', ['VT'], 0, 4, 3, null, 2, true),
  boardRow('kevin', 'Kevin’s shack', ['NH'], 1, 3, 3, null, 1),
  boardRow('launch', 'the boat launch', ['NH', 'VT'], 4, 3, 3, null, 9, true),
  rowOf(FLATS),
  boardRow('pickerel', 'Pickerel Cove', ['ME'], 0, 2, 2, { label: 'Moosehead Lake · ME' }, 0),
  boardRow('beach', 'the town beach', ['NH'], 2, 2, 1, null, 6, true),
  boardRow('black', 'Black Point', ['NH'], 0, 2, 2, { label: 'Mascoma Lake · NH' }, 0),
  rowOf(TOWN_LINE),
];

/** The items a board story opens by ref. */
export const PLACE_ITEMS: readonly PlaceNameItem[] = [
  HEROS,
  FLATS,
  NARROWS,
  TOWN_LINE,
  HEROS_PLACED,
  FLATS_DISMISSED,
];
