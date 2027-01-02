import { describe, expect, it } from 'vitest';
import { camera, LIVE, MANY, OFF, STILL } from '../cams/camFixtures';
import { camMarks, camMarkWords, camViewFeatures, camZoom, placedCams } from './camMarks';

const PIN = { lat: 43.6211, lng: -72.1457 };
const near = (m: number) => ({ lat: PIN.lat + m / 111_320, lng: PIN.lng });
const at = (id: string, m: number, over = {}) =>
  camera({ _id: id, name: id, pin: near(m), ...over });

describe('a lake’s cameras on the map', () => {
  it('draws only those somebody has vouched for a place for', () => {
    expect(placedCams(MANY).map(({ id }) => id)).not.toContain(OFF._id);
    expect(placedCams([OFF])).toEqual([]);
    expect(camMarks([], 12)).toEqual([]);
    expect(camViewFeatures([], 12, null).features).toEqual([]);
  });

  it('is one mark for those on a spot, at every zoom', () => {
    const cams = placedCams([at('a', 0), at('b', 10), at('c', 4_000)]);
    for (const zoom of [8, 12, 20]) {
      const together = camMarks(cams, zoom).find(({ cams: of }) => of.some(({ id }) => id === 'a'));
      expect(together?.cams.map(({ id }) => id)).toEqual(expect.arrayContaining(['a', 'b']));
    }
    expect(camMarks(cams, 14)).toHaveLength(2);
  });

  it('joins those whose marks would lie over each other, and parts them closer in', () => {
    const cams = placedCams([at('a', 0), at('b', 300)]);
    expect(camMarks(cams, 9)).toHaveLength(1);
    expect(camMarks(cams, 16)).toHaveLength(2);
  });

  it('is off only when every camera in it is', () => {
    const off = { shows: OFF.shows };
    expect(camMarks(placedCams([at('a', 0, off), at('b', 1)]), 12)[0]?.off).toBe(false);
    expect(camMarks(placedCams([at('a', 0, off), at('b', 1, off)]), 12)[0]?.off).toBe(true);
  });

  it('has a wedge only for a camera that’s on and whose way is known, the open one’s on top', () => {
    const marks = camMarks(
      placedCams([
        at('open', 0),
        at('plain', 3_000),
        at('unfaced', 6_000, { facing: null }),
        at('off', 9_000, { shows: OFF.shows }),
      ]),
      14,
    );
    const { features } = camViewFeatures(marks, 14, 'open');
    expect(features.map((f) => f.properties)).toEqual([
      { id: 'plain', open: false },
      { id: 'open', open: true },
    ]);
  });

  it('keeps a wedge the size it is on screen, so it never reads as how far a camera sees', () => {
    const reach = (zoom: number) => {
      const [wedge] = camViewFeatures(camMarks(placedCams([STILL]), zoom), zoom, null).features;
      const ring = (wedge as GeoJSON.Feature<GeoJSON.Polygon>).geometry
        .coordinates[0] as number[][];
      return Math.max(...ring.map(([, lat]) => Math.abs((lat as number) - PIN.lat)));
    };
    expect(reach(12) / reach(13)).toBeCloseTo(2, 1);
  });

  it('is regrouped in steps, not on every frame of a pinch', () => {
    expect(camZoom(12.04)).toBe(12);
    expect(camZoom(12.2)).toBe(12.25);
  });

  it('says what it is, whose, and that it’s off', () => {
    const words = (...cams: Parameters<typeof placedCams>[0]) =>
      camMarks(placedCams(cams), 12).map(camMarkWords);
    expect(words(LIVE)).toEqual([{ title: 'Lake cam', body: 'Sunset Cam' }]);
    expect(words(at('Dock', 0, { shows: OFF.shows }))[0]?.body).toBe('Dock · Off');
    expect(words(at('A', 0), at('B', 1))).toEqual([{ title: '2 lake cams', body: 'A, B' }]);
    const off = { shows: OFF.shows };
    expect(words(at('A', 0, off), at('B', 1))[0]?.body).toBe('A, B');
    expect(words(at('A', 0, off), at('B', 1, off))[0]?.body).toBe('A, B · All off');
    const added = { shows: { as: 'off', lastSeenAt: null, newUntil: 9 } } as const;
    expect(words(at('Dock', 0, added))[0]?.body).toBe('Dock · New');
    expect(words(at('A', 0, off), at('B', 1, added))[0]?.body).toBe('A, B');
    expect(words(at('A', 0, added), at('B', 1, added))[0]?.body).toBe('A, B · All new');
  });
});
