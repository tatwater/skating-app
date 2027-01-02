import type { DraftPhoto } from '@skating/core';
import type { Polygon } from 'geojson';
import { describe, expect, it } from 'vitest';
import { putOnMap, takenOffMap } from './photoPlacement';

const photo = (id: string, over: Partial<DraftPhoto> = {}): DraftPhoto => ({
  id,
  fullUri: `${id}:full`,
  thumbUri: `${id}:thumb`,
  placeOnMap: false,
  ...over,
});
const track = { lat: 43.6452, lng: -72.13 };
const tap = { lat: 43.64, lng: -72.14 };
const lake: Polygon = {
  type: 'Polygon',
  coordinates: [
    [
      [-72.16, 43.63],
      [-72.11, 43.63],
      [-72.11, 43.65],
      [-72.16, 43.65],
      [-72.16, 43.63],
    ],
  ],
};

describe('the author’s calls on a photo’s place (D478)', () => {
  it('a hand placement is stamped hand, and only a tap is one', () => {
    const photos = [photo('g', { coord: track, placement: 'track' }), photo('other')];
    // No spot tapped: it's still the track's, and nobody's picked it.
    expect(putOnMap(photos, 'g', lake)[0]).toBe(photos[0]);
    // A tap on the lake: the tap is its place.
    expect(putOnMap(photos, 'g', lake, tap)[0]).toEqual(
      photo('g', { coord: tap, placeOnMap: true, placement: 'hand', spotPicked: true }),
    );
    expect(putOnMap(photos, 'g', lake, tap)[1]).toBe(photos[1]);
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
    expect(putOnMap(off, 'g', lake, tap)[0]).toEqual(
      photo('g', { coord: tap, placeOnMap: true, placement: 'hand', spotPicked: true }),
    );
  });

  it('Placed, then Place, puts a photo back where it was, with no map (D746)', () => {
    const own = photo('g', { coord: tap, placeOnMap: true });
    const picked = putOnMap([photo('g')], 'g', lake, tap)[0] as DraftPhoto;
    for (const start of [own, picked]) {
      expect(putOnMap(takenOffMap([start], 'g'), 'g', lake)[0]).toEqual(start);
    }
  });

  it('one the track placed goes back where the track was, never where the lake is tapped (D746)', () => {
    const along = photo('g', {
      coord: track,
      fileCoord: { lat: 43.6, lng: -72.14 },
      placeOnMap: true,
      placement: 'track',
    });
    for (const at of [undefined, tap])
      expect(putOnMap(takenOffMap([along], 'g'), 'g', lake, at)[0]).toEqual(along);
  });

  it('a press by the shore is kept for its lake (D746)', () => {
    const bank = photo('g', { coord: { lat: 43.6298, lng: -72.14 } });
    expect(putOnMap([bank], 'g', lake, undefined, 'c')[0]).toMatchObject({ pressedOn: 'c' });
  });

  it('with no track to place it, one that says where it was taken goes there or nowhere, wherever the lake is tapped (D746)', () => {
    const bank = { lat: 43.6298, lng: -72.14 }; // ~22 m up the bank
    for (const coord of [tap, bank]) {
      expect(putOnMap([photo('g', { coord })], 'g', lake, track)).toEqual([
        photo('g', { coord, placeOnMap: true }),
      ]);
    }
    const home = [photo('g', { coord: { lat: 43.6, lng: -72.14 } })];
    expect(putOnMap(home, 'g', lake, tap)).toEqual(home);
    // Nobody can tell which it is before the lake's outline is here.
    const early = [photo('g', { coord: tap })];
    expect(putOnMap(early, 'g', undefined, track)).toEqual(early);
  });
});
