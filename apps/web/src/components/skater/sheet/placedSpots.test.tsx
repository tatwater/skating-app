import { emptySheet, sheetReducer, sheetSightingKey } from '@skating/core';
import { expect, it } from 'vitest';
import { placedSpots } from './placedSpots';

it('names a placed thickness in the reader’s units, and leaves out what has no spot', () => {
  const where = { point: { coord: { lat: 43.6, lng: -72.1 } } };
  const reading = (key: string, value: object) =>
    ({ type: 'select', field: 'thickness', key, value }) as Parameters<typeof sheetReducer>[1];
  const sheet = [
    reading('a', { method: 'measured', valueCm: 10, where }),
    reading('b', { method: 'measured', valueCm: 20 }),
    reading('c', { method: 'measured', where }),
  ].reduce(sheetReducer, emptySheet(0));
  const said = (units: 'us' | 'metric') => placedSpots(sheet, units).map((s) => s.said);
  expect(said('metric')).toEqual(['10 cm', 'Thickness']);
  expect(said('us')).toEqual(['4″', 'Thickness']);
});

it('leaves out a spot that only held, for somebody who wasn’t on the ice (D728)', () => {
  const where = { point: { coord: { lat: 43.6, lng: -72.1 } } };
  const held = [
    {
      type: 'select',
      field: 'thickness',
      key: 'a',
      value: { method: 'estimated', supportable: true, where },
    },
    { type: 'select', field: 'observedFrom', key: 'shore', value: 'shore' },
  ] as Parameters<typeof sheetReducer>[1][];
  expect(placedSpots(held.slice(0, 1).reduce(sheetReducer, emptySheet(0)), 'us')).toHaveLength(1);
  expect(placedSpots(held.reduce(sheetReducer, emptySheet(0)), 'us')).toEqual([]);
});

it('leaves out a sighting whose hazard has been moved since: the map has that where it is', () => {
  const seen = (type: 'open' | 'frozen') =>
    ({
      type,
      where: { point: { coord: { lat: 43.6, lng: -72.1 }, radiusMeters: 75 } },
    }) as const;
  const sheet = [seen('open'), seen('frozen')]
    .map((value) => ({ type: 'select', field: 'sightings', key: value.type, value }) as const)
    .reduce(sheetReducer, emptySheet(0));
  const moved = new Set([sheetSightingKey(seen('open'))]);
  expect(placedSpots(sheet, 'us')).toHaveLength(2);
  expect(placedSpots(sheet, 'us', moved).map((s) => s.id)).toEqual(['seen:1']);
});
