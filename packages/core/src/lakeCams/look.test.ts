import { describe, expect, it } from 'vitest';
import { needsALook, shakiestGuess } from './look';
import { DARK_FOR_STAFF_MS } from './settings';

const NOW = Date.UTC(2027, 0, 1, 17);
const fine = { openFlags: 0, pace: 'on_pace', unchecked: false, troubles: [] } as const;
const PIN = { lat: 44, lng: -73 };

describe('which cameras staff look at first', () => {
  it('leaves one that’s well alone, or whose pace isn’t known', () => {
    expect(needsALook(fine, NOW)).toBe(false);
    expect(needsALook({ ...fine, pace: 'unknown' }, NOW)).toBe(false);
  });
  it('lists one with a flag, a late picture, no way to check it, or something wrong', () => {
    expect(needsALook({ ...fine, openFlags: 1 }, NOW)).toBe(true);
    expect(needsALook({ ...fine, pace: 'late' }, NOW)).toBe(true);
    expect(needsALook({ ...fine, unchecked: true }, NOW)).toBe(true);
    expect(
      needsALook({ ...fine, troubles: [{ trouble: 'address_moved', startedAt: NOW }] }, NOW),
    ).toBe(true);
  });
  it('gives a dark one a week to come back', () => {
    const dark = (ago: number) =>
      needsALook({ ...fine, troubles: [{ trouble: 'dark', startedAt: NOW - ago }] }, NOW);
    expect(dark(DARK_FOR_STAFF_MS - 1)).toBe(false);
    expect(dark(DARK_FOR_STAFF_MS)).toBe(true);
  });
});

describe('the shakiest guess', () => {
  it('is the least sure part, and only guesses count', () => {
    const guess = (confidence?: 'low' | 'medium' | 'high') => ({
      pin: {
        point: PIN,
        placed: { from: 'guess' as const, ...(confidence ? { confidence } : {}) },
      },
    });
    const sure = [guess('low'), guess(), guess('medium'), guess('high')].map(shakiestGuess);
    expect(sure).toEqual([0, 1, 2, 3]);
    expect(
      shakiestGuess({
        ...guess('high'),
        direction: { bearingDeg: 1, placed: { from: 'guess', confidence: 'low' } },
      }),
    ).toBe(0);
    expect(shakiestGuess({ pin: { point: PIN, placed: { from: 'published' } } })).toBeNull();
    expect(shakiestGuess({})).toBeNull();
  });
});
