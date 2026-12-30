import { describe, expect, it } from 'vitest';
import { accessFound, parkedLine } from './accessFound';

describe('accessFound', () => {
  it('says what was found at each place, in the reasons’ own words', () => {
    expect(
      accessFound({
        places: [
          { name: 'Church lot', reasons: ['icy_lot', 'snowed_in'] },
          { name: 'The launch', reasons: ['a_reason_from_a_newer_app'] },
        ],
      }),
    ).toEqual([
      { place: 'Church lot', found: 'Icy lot · Snowed in' },
      { place: 'The launch', found: 'Access problem' },
    ]);
  });
});

describe('parkedLine', () => {
  it('says only that they parked there', () => {
    expect(parkedLine({ parkedAt: { name: 'Church lot' } })).toBe('Parked at Church lot');
    expect(parkedLine({ parkedAt: { name: null } })).toBe('Parked at one of the lake’s lots');
    expect(parkedLine({})).toBeNull();
  });
});
