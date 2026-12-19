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
      photo('g', { coord: tap, placeOnMap: true, placement: 'hand' }),
    );
    expect(placedByHand(photos, 'g', tap)[1]).toBe(photos[1]);
  });

  it('taking a photo off the map stamps it off and keeps it on the Report', () => {
    const photos = [photo('g', { coord: track, placeOnMap: true, placement: 'track' })];
    expect(takenOffMap(photos, 'g')).toEqual([
      photo('g', { coord: track, placeOnMap: false, placement: 'off' }),
    ]);
    expect(takenOffMap(photos, 'nope')).toEqual(photos);
  });
});
