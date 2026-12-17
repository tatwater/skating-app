/**
 * A lot's card, invented for the boards *5.4.4 Access | Edit a Lot*, *| Remove a Lot* and *| Lots |
 * States*: an unnamed OSM lot at Mascoma Lake serving two put-ins, and an official one serving three
 * bodies with an alert on it. Constants only — reached from stories and tests, never the app.
 */
import type { LotCardData } from './lotCardModel';

export const BODY_ID = 'k17a2b3c4d5e6f7g8h9j0k1m2n3p4q5r';
const CRYSTAL = 'k27a2b3c4d5e6f7g8h9j0k1m2n3p4q5r';
const RIVER = 'k37a2b3c4d5e6f7g8h9j0k1m2n3p4q5r';
export const LOT_ID = 'k47a2b3c4d5e6f7g8h9j0k1m2n3p4q5r';

/** The board's lot: no name of its own, from OSM, two put-ins walking from it. */
export const OSM_LOT: LotCardData = {
  id: LOT_ID,
  name: null,
  source: 'osm',
  status: 'visible',
  coord: { lat: 43.63073, lng: -72.1573 },
  amenities: ['toilets'],
  capacity: 12,
  fee: false,
  edited: null,
  bodies: [{ id: BODY_ID, name: 'Mascoma Lake', inferred: true }],
  putIns: [
    {
      id: 'p1',
      name: 'Mascoma Lake Boat Launch',
      waterBodyId: BODY_ID,
      bodyName: 'Mascoma Lake',
      walkMeters: 32,
      atLeast: false,
    },
    {
      id: 'p2',
      name: 'Shakoma Beach',
      waterBodyId: BODY_ID,
      bodyName: 'Mascoma Lake',
      walkMeters: 82,
      atLeast: true,
    },
  ],
  bodiesCapped: false,
  putInsCapped: false,
  alerts: [],
  alertsCapped: false,
  expected: {
    name: null,
    amenities: ['toilets'],
    capacity: 12,
    fee: false,
    waterBodyIds: [BODY_ID],
  },
};

/** An official lot with a name, serving three bodies, a skater's alert on it. */
export const OFFICIAL_LOT: LotCardData = {
  ...OSM_LOT,
  name: 'Mascoma boat launch lot',
  source: 'official',
  edited: { at: Date.UTC(2026, 9, 14, 16), by: { displayName: 'Teagan Moss' } },
  bodies: [
    { id: BODY_ID, name: 'Mascoma Lake', inferred: false },
    { id: CRYSTAL, name: 'Crystal Lake', inferred: false },
    { id: RIVER, name: 'Mascoma River', inferred: true },
  ],
  putIns: [
    ...OSM_LOT.putIns,
    {
      id: 'p3',
      name: 'Crystal Lake Beach',
      waterBodyId: CRYSTAL,
      bodyName: 'Crystal Lake',
      walkMeters: 140,
      atLeast: false,
    },
  ],
  alerts: [
    {
      id: 'a1',
      reason: 'not_plowed',
      note: null,
      createdAt: Date.UTC(2026, 9, 11, 14),
      official: false,
      author: { displayName: 'Kate Donovan' },
    },
  ],
  expected: {
    name: 'Mascoma boat launch lot',
    amenities: ['toilets'],
    capacity: 12,
    fee: false,
    waterBodyIds: [BODY_ID, CRYSTAL, RIVER].sort(),
  },
};
