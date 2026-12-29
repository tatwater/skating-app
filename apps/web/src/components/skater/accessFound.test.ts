import { describe, expect, it } from 'vitest';
import { accessFound } from './accessFound';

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
