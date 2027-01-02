import type { Id } from '@skating/convex/dataModel';
import { describe, expect, it } from 'vitest';
import { accessFound, gotOnLine, hiddenAccessLine, parkedLine } from './accessFound';

describe('accessFound', () => {
  it('says what was found at each place, in the reasons’ own words', () => {
    expect(
      accessFound(
        {
          places: [
            { name: 'Church lot', reasons: ['icy_lot', 'snowed_in'] },
            { name: 'The launch', reasons: ['a_reason_from_a_newer_app'] },
            { name: 'The beach', reasons: ['other_condition'] },
          ],
        },
        true,
      ),
    ).toEqual([
      { place: 'Church lot', found: 'Icy lot · Snowed in' },
      { place: 'The launch', found: 'Access problem' },
      { place: 'The beach', found: 'Worth knowing' },
    ]);
  });

  it('says who else sees what was found at a place a moderator has hidden', () => {
    const places = [{ name: 'The launch', reasons: ['icy_lot'], hidden: true as const }];
    expect(accessFound({ places }, true)[0]?.onlySeenBy).toBe(
      'A moderator has hidden this spot. Only you and our moderators see what you found there.',
    );
    expect(accessFound({ places }, false)[0]?.onlySeenBy).toBe(
      'A moderator has hidden this spot. Only the skater who found this and staff see it.',
    );
  });
});

describe('gotOnLine', () => {
  it('names the launch, or says it was one', () => {
    expect(gotOnLine({ gotOnAt: { name: 'State launch' } })).toBe('Got on at State launch');
    expect(gotOnLine({ gotOnAt: { name: null } })).toBe('Got on at one of the lake’s launches');
    // One nobody has named is described, as a sentence would.
    expect(gotOnLine({ gotOnAt: { name: 'First launch west of Doe Point' } })).toBe(
      'Got on at the first launch west of Doe Point',
    );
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
    // The lake's only one with no name; and with none known, no more than that there was one.
    expect(parkedLine({ parkedAt: { id, name: 'Parking lot' } })).toBe('Parked at the parking lot');
    expect(parkedLine({ parkedAt: { id, name: null } })).toBe('Parked at one of the lake’s lots');
    expect(parkedLine({})).toBeNull();
  });
});
