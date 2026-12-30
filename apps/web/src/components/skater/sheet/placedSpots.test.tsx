import { emptySheet, sheetReducer } from '@skating/core';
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
