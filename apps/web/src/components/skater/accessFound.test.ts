import type { Id } from '@skating/convex/dataModel';
import { describe, expect, it } from 'vitest';
import { accessFound, gotOnLine, hiddenAccessLine, parkedLine } from './accessFound';

describe('accessFound', () => {
  it('says what was found at each place, in the reasons’ own words', () => {
    expect(
      accessFound({
        places: [
          { name: 'Church lot', reasons: ['icy_lot', 'snowed_in'] },
          { name: 'The launch', reasons: ['a_reason_from_a_newer_app'] },
          { name: 'The beach', reasons: ['other_condition'] },
        ],
      }),
    ).toEqual([
      { place: 'Church lot', found: 'Icy lot · Snowed in' },
      { place: 'The launch', found: 'Access problem' },
      { place: 'The beach', found: 'Worth knowing' },
    ]);
  });
});

describe('gotOnLine', () => {
  it('names the launch, or says it was one', () => {
    expect(gotOnLine({ gotOnAt: { name: 'State launch' } })).toBe('Got on at State launch');
    expect(gotOnLine({ gotOnAt: { name: null } })).toBe('Got on at one of the lake’s launches');
    expect(gotOnLine({})).toBeNull();
  });

  it('says who else sees it, only when they keep it to themselves', () => {
    expect(hiddenAccessLine({}, true)).toBeNull();
    // The author is told in the card's own words (`ACCESS_KEPT_BACK`).
    expect(hiddenAccessLine({ hidden: true }, true)).toBeNull();
    expect(hiddenAccessLine({ hidden: true }, false)).toMatch(/Only staff see it/);
  });
});

describe('parkedLine', () => {
  it('says only that they parked there', () => {
    const id = 'lot' as Id<'parkingAreas'>;
    expect(parkedLine({ parkedAt: { id, name: 'Church lot' } })).toBe('Parked at Church lot');
    // With no name, where it is; and neither known, no more than that there was one.
    const unnamed = { parkedAt: { id, name: null } };
    expect(parkedLine(unnamed, 'toward the east, the south one')).toBe(
      'Parked at the lot toward the east, the south one',
    );
    expect(parkedLine(unnamed)).toBe('Parked at one of the lake’s lots');
    expect(parkedLine({})).toBeNull();
  });
});
