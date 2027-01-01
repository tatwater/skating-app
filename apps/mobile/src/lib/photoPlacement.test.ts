import type { DraftPhoto } from '@skating/core';
import { describe, expect, it } from 'vitest';
import { placedByHand, takenOffMap } from './photoPlacement';

const photo = (id: string, over: Partial<DraftPhoto> = {}): DraftPhoto => ({
  id,
  fullUri: `${id}:full`,
  thumbUri: `${id}:thumb`,
  placeOnMap: false,
  ...over,
});
const track = { lat: 43.6452, lng: -72.13 };
const tap = { lat: 43.64, lng: -72.14 };

describe('the author’s calls on a photo’s place (D478)', () => {
  it('a hand placement is stamped hand, never left as the track’s', () => {
    const photos = [photo('g', { coord: track, placement: 'track' }), photo('other')];
    // The chip, on a coordinate already on the water: it stays where it is, and it is the author's.
    expect(placedByHand(photos, 'g')[0]).toEqual(
      photo('g', { coord: track, placeOnMap: true, placement: 'hand' }),
    );
    // A tap on the lake: the tap is its place.
    expect(placedByHand(photos, 'g', tap)[0]).toEqual(
      photo('g', { coord: tap, placeOnMap: true, placement: 'hand', spotPicked: true }),
    );
    expect(placedByHand(photos, 'g', tap)[1]).toBe(photos[1]);
  });

  it('taking a photo off the map stamps it off and keeps it on the Report', () => {
    const own = [photo('g', { coord: tap, placeOnMap: true })];
    expect(takenOffMap(own, 'g')).toEqual([
      photo('g', { coord: tap, placeOnMap: false, placement: 'off' }),
    ]);
    expect(takenOffMap(own, 'nope')).toEqual(own);
  });

  it('a track placement taken off loses the track’s point, so Place again is a tap (Review 10)', () => {
    const photos = [photo('g', { coord: track, placeOnMap: true, placement: 'track' })];
    const off = takenOffMap(photos, 'g');
    expect(off).toEqual([photo('g', { placeOnMap: false, placement: 'off' })]);
    // The chip has no coordinate to keep, so it opens the lake map; the tap is the placement.
    expect(off[0]?.coord).toBeUndefined();
    expect(placedByHand(off, 'g', tap)[0]).toEqual(
      photo('g', { coord: tap, placeOnMap: true, placement: 'hand', spotPicked: true }),
    );
  });

  it('Placed, then Place, is nobody picking a spot, so a hidden launch still covers it (D746)', () => {
    for (const start of [
      photo('g', { coord: tap, placeOnMap: true }),
      photo('g', { coord: tap, placeOnMap: true, placement: 'hand', spotPicked: true }),
    ]) {
      const [back] = placedByHand(takenOffMap([start], 'g'), 'g');
      expect(back).toMatchObject({ coord: tap, placeOnMap: true });
      expect(back).not.toHaveProperty('spotPicked');
    }
    // One added in an edit, off the map until its chip is tapped.
    expect(placedByHand([photo('g', { coord: tap })], 'g')[0]).not.toHaveProperty('spotPicked');
  });
});
