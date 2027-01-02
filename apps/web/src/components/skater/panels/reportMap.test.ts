import { describe, expect, it } from 'vitest';

import { readingsOf } from '../map/readingSpots';
import {
  photoNumbers,
  photoPlace,
  photosOverlay,
  placedReadings,
  readingsOverlay,
  spotOverlay,
  trackKeyTitle,
  trackOverlay,
} from './reportMap';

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

  it('letters only the readings with a spot, in the report’s order, and the map has the same', () => {
    const spot = (lng: number) => ({ point: { coord: { lat: 43.65, lng }, radiusMeters: 20 } });
    const placed = placedReadings(
      [
        { valueCm: 2.54 * 4, method: 'measured', where: spot(-72.33) },
        { valueCm: 2.54 * 5, method: 'measured', where: { sector: 'N' } },
        // Nobody marked these: a bay, words, and a landmark by its name, whose point is its label's.
        { valueCm: 2.54 * 5, method: 'measured', where: { subAreaId: 's1' } },
        { valueCm: 2.54 * 5, method: 'measured', where: { words: 'off the red barn' } },
        {
          valueCm: 2.54 * 5,
          method: 'measured',
          where: { point: { ...spot(-72.3).point, landmarkId: 'l1', byName: true } },
        },
        { valueCm: 2.54, method: 'estimated', where: spot(-72.32) },
        // Nothing to say, so nothing to draw.
        { method: 'measured', where: spot(-72.31) },
      ],
      'us',
    );
    expect(placed.map((r) => r && [r.letter, r.text, r.thin])).toEqual([
      ['A', '4″', false],
      null,
      null,
      null,
      null,
      ['B', '~1″', true],
      null,
    ]);
    const overlay = readingsOverlay('r1', placed);
    expect(readingsOf(overlay)).toEqual(placed.filter((r) => r !== null));
    expect(readingsOverlay('r1', [null])).toBeNull();
    expect(placedReadings(undefined, 'us')).toEqual([]);
  });

  it('says where a photo was taken by the nearest place with a name, and nothing with none near', () => {
    const coord = { lat: 43.65, lng: -72.33 };
    const ramp = { name: 'Shaker Bridge', point: { lat: 43.651, lng: -72.33 } };
    const far = { name: 'The Islands', point: { lat: 43.66, lng: -72.33 } };
    expect(photoPlace(coord, [far, ramp])).toBe('near Shaker Bridge');
    expect(photoPlace(coord, [far])).toBeUndefined();
    // As far off as a hazard is no longer "by" it.
    const brook = { name: 'Glen Falls Brook', point: { lat: 43.652, lng: -72.33 } };
    expect(photoPlace(coord, [brook])).toBeUndefined();
    expect(photoPlace(coord, [{ ...brook, areaSqM: 20_000 }])).toBe('near Glen Falls Brook');
    expect(photoPlace(undefined, [ramp])).toBeUndefined();
    expect(photoPlace(coord, undefined)).toBeUndefined();
  });

  it('goes on past Z', () => {
    const readings = Array.from({ length: 28 }, () => ({
      valueCm: 10,
      method: 'measured' as const,
      coord: { lat: 43.65, lng: -72.33 },
    }));
    const letters = placedReadings(readings, 'us').map((r) => r?.letter);
    expect(letters.slice(25)).toEqual(['Z', 'AA', 'AB']);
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
