import { sectorFrame } from '@skating/core';
import { describe, expect, it } from 'vitest';
import { pinNames } from './pinList';
import { SMALL_PONDS } from './smallPondsFixtures';
import { lotSpot, pinSpot, pinWords, spotWords } from './spotWords';
import type { SheetBody } from './useSheetBody';

const SQUARE = {
  type: 'Polygon' as const,
  coordinates: [
    [
      [-72.2, 43.6],
      [-72.1, 43.6],
      [-72.1, 43.7],
      [-72.2, 43.7],
      [-72.2, 43.6],
    ],
  ],
};
const body = {
  frame: sectorFrame(SQUARE, { lat: 43.65, lng: -72.15 }),
  landmarks: [
    {
      _id: 'lm',
      name: 'Shakoma Beach',
      kind: 'beach',
      point: { lat: 43.61, lng: -72.15 },
      aliases: [],
      prominence: 1,
    },
  ],
} as unknown as SheetBody;

const NORTH = { lat: 43.698, lng: -72.15 };
const BEACH = { lat: 43.6101, lng: -72.15 };

describe('spotWords', () => {
  it('names the landmark a mark is at, else the way it lies from the middle', () => {
    expect(spotWords(BEACH, body)).toBe('near Shakoma Beach');
    expect(spotWords(NORTH, body)).toBe('toward the north');
    expect(spotWords({ lat: 43.65, lng: -72.15 }, body)).toBe('near the middle');
  });

  it('says which way one lies however far back from the water it is', () => {
    expect(spotWords({ lat: 43.9, lng: -72.15 }, body)).toBe('toward the north');
  });

  it('says nothing it doesn’t know', () => {
    expect(spotWords(NORTH, null)).toBeNull();
    expect(spotWords(NORTH, { ...body, frame: null })).toBeNull();
  });
});

describe('pinWords', () => {
  const pin = (coord: { lat: number; lng: number }, name = 'Parking') => ({ name, coord });

  it('keeps a name that is the only one of its kind', () => {
    const launch = pin(NORTH, 'State launch');
    expect(pinWords(launch, [launch, pin(BEACH)], body)).toBe('State launch');
  });

  it('says which of two that share a name', () => {
    const a = pin(NORTH);
    const b = pin(BEACH);
    expect(pinWords(a, [a, b], body)).toBe('Parking · toward the north');
    expect(pinWords(b, [a, b], body)).toBe('Parking · near Shakoma Beach');
    // Nothing to tell them apart by yet: the name alone, as before.
    expect(pinWords(a, [a, b], null)).toBe('Parking');
  });

  it('never says a place is near itself', () => {
    const beach = (dLat: number) => pin({ lat: BEACH.lat + dLat, lng: BEACH.lng }, 'Shakoma Beach');
    const far = pin(NORTH, 'Shakoma Beach');
    const one = [beach(0), far];
    expect(one.map((p) => pinWords(p, one, body))).toEqual([
      'Shakoma Beach',
      'Shakoma Beach · toward the north',
    ]);
    const two = [beach(0.001), beach(-0.001), far];
    expect(two.map((p) => pinWords(p, two, body))).toEqual([
      'Shakoma Beach, the north one',
      'Shakoma Beach, the south one',
      'Shakoma Beach · toward the north',
    ]);
  });

  it('never says again what a launch nobody named is already called by', () => {
    const at = (coord: { lat: number; lng: number }, name: string) =>
      pinSpot(pin(coord, name), body);
    expect(at(BEACH, 'Shakoma Beach launch')).toBe('');
    expect(at(NORTH, 'North side launch')).toBe('');
    // Another side's name still says where it is.
    expect(at(NORTH, 'West side launch')).toBe('toward the north');
  });

  it('tells apart two of a name by the same beach', () => {
    const near = (dLat: number, dLng: number) =>
      pin({ lat: BEACH.lat + dLat, lng: BEACH.lng + dLng }, 'Northeast side launch');
    const [north, south, west] = [near(0.001, 0), near(-0.001, 0), near(0, -0.002)];
    const far = pin(NORTH, 'Northeast side launch');
    const words = (all: ReturnType<typeof pin>[]) => all.map((p) => pinWords(p, all, body));
    expect(words([north, south, far])).toEqual([
      'Northeast side launch · near Shakoma Beach, the north one',
      'Northeast side launch · near Shakoma Beach, the south one',
      'Northeast side launch · toward the north',
    ]);
    expect(new Set(words([north, south, west])).size).toBe(3);
    // Four in a row lie only two ways from their middle: their place in it, north to south.
    const row = [0.0009, 0.0003, -0.0003, -0.0009].map((d) => near(d, 0));
    expect(words(row)[1]).toBe('Northeast side launch · near Shakoma Beach, 2 of 4');
    // Two on the very same spot are still two chips.
    expect(new Set(words([near(0, 0), near(0, 0)])).size).toBe(2);
    expect(new Set(words(row)).size).toBe(4);
  });
});

describe('the lots by a small pond, none of them named', () => {
  for (const { name, outline, lots } of SMALL_PONDS) {
    const pins = lots.map(([lng, lat], i) => ({
      id: `${i}`,
      name: 'Parking',
      coord: { lat, lng },
    }));
    const pond = { type: 'Polygon' as const, coordinates: [outline] };
    const place = { landmarks: [], frame: sectorFrame(pond) };

    it(`each says which way it is from ${name}, in words of its own`, () => {
      const said = pins.map((pin) => pinWords(pin, pins, place));
      expect(new Set(said).size).toBe(pins.length);
      for (const words of said) expect(words).toMatch(/^Parking · (toward the|near the middle)/);
      // The lake's page, the sheet's chips and a report's parking line say the same.
      const names = pinNames(pins, place);
      expect(pins.map(({ id }) => names.get(id))).toEqual(said);
      const unnamed = pins.map(({ id, coord }) => ({ id, coord }));
      expect(pins.map(({ id }) => `Parking · ${lotSpot(id, unnamed, place)}`)).toEqual(said);
    });

    it(`are told apart from each other when ${name} has no outline to go by`, () => {
      const said = pins.map((pin) => pinWords(pin, pins, { landmarks: [], frame: null }));
      expect(new Set(said).size).toBe(pins.length);
      const names = pinNames(pins, { landmarks: [], frame: null });
      expect(pins.map(({ id }) => names.get(id))).toEqual(said);
    });
  }

  it('says the true side', () => {
    const words = SMALL_PONDS.map(({ outline, lots }) => {
      const frame = sectorFrame({ type: 'Polygon', coordinates: [outline] });
      return lots.map(([lng, lat]) => spotWords({ lat, lng }, { landmarks: [], frame }));
    });
    expect(words).toMatchInlineSnapshot(`
      [
        [
          "toward the northwest",
          "toward the southeast",
          "toward the east",
          "toward the east",
        ],
        [
          "toward the northeast",
          "toward the northeast",
          "toward the northeast",
          "toward the east",
        ],
        [
          "toward the southwest",
          "toward the southwest",
          "toward the northeast",
        ],
        [
          "toward the southeast",
          "toward the east",
        ],
        [
          "toward the west",
          "toward the northwest",
          "toward the north",
          "toward the northeast",
          "toward the east",
          "toward the northeast",
          "toward the northeast",
        ],
      ]
    `);
  });
});

describe('lotSpot', () => {
  const lot = (id: string, coord: { lat: number; lng: number }, name?: string) => ({
    id,
    coord,
    name,
  });

  it('tells a lot with no name by the words it was picked by', () => {
    const lots = [
      lot('n', NORTH),
      lot('b1', { lat: BEACH.lat + 0.001, lng: BEACH.lng }),
      lot('b2', { lat: BEACH.lat - 0.001, lng: BEACH.lng }),
      lot('church', NORTH, 'Church lot'),
    ];
    const pins = lots.map((l) => ({ name: l.name ?? 'Parking', coord: l.coord }));
    for (const [at, l] of lots.slice(0, 3).entries())
      expect(`Parking · ${lotSpot(l.id, lots, body)}`).toBe(
        pinWords(pins[at] as never, pins, body),
      );
    expect(lotSpot('b2', lots, body)).toBe('near Shakoma Beach, the south one');
  });

  it('says nothing of one that isn’t there, has a name, or before the lake is known', () => {
    const lots = [lot('n', NORTH), lot('church', NORTH, 'Church lot')];
    expect(lotSpot('n', lots, body)).toBe('toward the north');
    for (const id of ['church', 'gone']) expect(lotSpot(id, lots, body)).toBeNull();
    expect(lotSpot('n', lots, null)).toBeNull();
  });
});
