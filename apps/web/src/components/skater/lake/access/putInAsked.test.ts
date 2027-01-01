import { describe, expect, it } from 'vitest';
import { hasPutInCard } from './putInAsked';

const LAUNCH = { lat: 43.9, lng: -72.15 };
const ELSEWHERE = { lat: 43.91, lng: -72.15 };

describe('hasPutInCard (D745)', () => {
  const launch = { coord: LAUNCH, source: 'osm' };
  const spot = { coord: ELSEWHERE, source: 'derived' };

  it('is true of a launch the tab lists, and not of a spot from reports beside one', () => {
    const access = { putIns: [{ coord: LAUNCH }] };
    expect(hasPutInCard(access, launch)).toBe(true);
    expect(hasPutInCard(access, spot)).toBe(false);
    // A bay is open and the launch is outside it.
    expect(hasPutInCard({ putIns: [{ coord: ELSEWHERE }] }, launch)).toBe(false);
  });

  it('is true of a spot from reports where the lake has no launch, since the tab lists those instead', () => {
    expect(hasPutInCard({ putIns: [] }, spot)).toBe(true);
    expect(hasPutInCard({ putIns: [] }, launch)).toBe(false);
  });

  it('promises nothing until the tab’s own read is in', () => {
    expect(hasPutInCard(undefined, launch)).toBe(false);
  });
});
