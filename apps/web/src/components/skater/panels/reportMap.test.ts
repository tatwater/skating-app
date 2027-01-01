import { describe, expect, it } from 'vitest';

import { photoNumbers, photosOverlay, spotOverlay, trackKeyTitle, trackOverlay } from './reportMap';

const path: GeoJSON.LineString = {
  type: 'LineString',
  coordinates: [
    [-72.33, 43.65],
    [-72.32, 43.66],
  ],
};

describe('reportMap', () => {
  it('draws the path as one line, keyed by what it draws', () => {
    const overlay = trackOverlay('r1', { path });
    expect(overlay?.key).toBe('track:r1:2');
    expect(overlay?.data.features).toEqual([{ type: 'Feature', geometry: path, properties: {} }]);
    expect(trackOverlay('r1', null)).toBeNull();
    expect(trackOverlay('r1', undefined)).toBeNull();
  });

  it('has where someone went through as one point, and nothing without one', () => {
    expect(spotOverlay('r1', { lat: 43.65, lng: -72.33 })?.data.features).toMatchObject([
      { geometry: { type: 'Point', coordinates: [-72.33, 43.65] } },
    ]);
    expect(spotOverlay('r1', undefined)).toBeNull();
  });

  it('pins only the placed photos, numbered from 1, and the card’s the same', () => {
    const photos = [
      { photoId: 'p1', coord: { lat: 43.65, lng: -72.33 } },
      { photoId: 'p2' },
      { photoId: 'p3', coord: { lat: 43.66, lng: -72.32 } },
    ];
    const overlay = photosOverlay('r1', photos);
    expect(overlay?.key).toBe('photos:r1:p1,p3');
    expect(overlay?.data.features.map((f) => f.properties)).toEqual([
      { photoId: 'p1', n: 1 },
      { photoId: 'p3', n: 2 },
    ]);
    expect([...photoNumbers(photos)]).toEqual([
      ['p1', 1],
      ['p3', 2],
    ]);
    expect(overlay?.data.features[0]?.geometry).toEqual({
      type: 'Point',
      coordinates: [-72.33, 43.65],
    });
  });

  it('pins no photo whose file is gone: there’s nothing for the pin to open', () => {
    const coord = { lat: 43.65, lng: -72.33 };
    expect(photosOverlay('r1', [{ photoId: 'p1', coord, thumbUrl: null }])).toBeNull();
  });

  it('draws no pins when none is placed', () => {
    expect(photosOverlay('r1', [{ photoId: 'p1' }])).toBeNull();
    expect(photosOverlay('r1', undefined)).toBeNull();
  });
});

describe('trackKeyTitle', () => {
  it('names the author by first name, the viewer’s own as theirs, and nobody it can’t name', () => {
    expect(trackKeyTitle({ own: false, displayName: 'Kate Donovan' })).toBe('Kate’s track');
    expect(trackKeyTitle({ own: false, displayName: '  Pat  ' })).toBe('Pat’s track');
    expect(trackKeyTitle({ own: true, displayName: 'Kate Donovan' })).toBe('Your track');
    expect(trackKeyTitle({ own: false, displayName: null })).toBe('The skater’s track');
    expect(trackKeyTitle({ own: false, displayName: '   ' })).toBe('The skater’s track');
    expect(trackKeyTitle({ own: false, displayName: 'Kate Donovan', deleted: true })).toBe(
      'The skater’s track',
    );
  });
});
