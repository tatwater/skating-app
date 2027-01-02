import { describe, expect, it } from 'vitest';
import { hasPutInCard, togetherAt } from './putInAsked';

const LAUNCH = { lat: 43.9, lng: -72.15 };
const ELSEWHERE = { lat: 43.91, lng: -72.15 };

describe('hasPutInCard (D745)', () => {
  const launch = { coord: LAUNCH, source: 'osm' };
  const spot = { coord: ELSEWHERE, source: 'derived' };

  it('is true of a launch the tab lists, and not of a spot from reports beside one', () => {
    const access = { putIns: [{ id: 'l', coord: LAUNCH }] };
    expect(hasPutInCard(access, launch)).toBe(true);
    expect(hasPutInCard(access, spot)).toBe(false);
    // A dock beside one the tab lists has no card of its own.
    const dock = { id: 'd', sameAs: 'e', coord: LAUNCH };
    const marina = { putIns: [{ id: 'e', coord: ELSEWHERE }, dock] };
    expect(hasPutInCard(marina, launch)).toBe(false);
    // A bay is open and the launch is outside it.
    expect(hasPutInCard({ putIns: [{ id: 'e', coord: ELSEWHERE }] }, launch)).toBe(false);
  });

  it('is true of a spot from reports where the lake has no launch, since the tab lists those instead', () => {
    expect(hasPutInCard({ putIns: [] }, spot)).toBe(true);
    expect(hasPutInCard({ putIns: [] }, launch)).toBe(false);
  });

  it('promises nothing until the tab’s own read is in', () => {
    expect(hasPutInCard(undefined, launch)).toBe(false);
  });
});

describe('togetherAt', () => {
  const access = {
    putIns: [
      { coord: LAUNCH, sameAs: 'marina', launchesHere: 3 },
      { coord: LAUNCH, launchesHere: 3 },
      { coord: ELSEWHERE },
    ],
  };

  it('says what the card for the mark says, and nothing of one that stands for itself', () => {
    expect(togetherAt(access, { coord: LAUNCH })).toEqual({ together: '3 launches here' });
    expect(togetherAt(access, { coord: ELSEWHERE })).toEqual({});
  });

  it('says nothing of a mark the answer doesn’t have, or before it’s in', () => {
    expect(togetherAt(access, { coord: { lat: 44, lng: -72 } })).toEqual({});
    expect(togetherAt(undefined, { coord: LAUNCH })).toEqual({});
  });
});
