import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { type Box, boxAround } from '../map/readingSpots';
import {
  CROWDED_LAKES,
  PICTURE_HAZARDS,
  PICTURE_INPUT,
  PICTURE_READ,
  PICTURE_WATER,
  pictureHazard,
  spotAt,
} from './pictureFixtures';
import { drawPicture, footLine, noneLine, pictureFrame, pictureWords } from './pictureModel';
import { photosOverlay, trackOverlay } from './reportMap';

const meet = (a: Box, b: Box) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
const ALONE = { ...PICTURE_INPUT, track: null, photos: null };
const photoAt = (lat: number, lng: number) =>
  photosOverlay('r1', [{ photoId: 'a', coord: { lat, lng }, thumbUrl: 'a' }]);

describe('the frame of a report’s picture', () => {
  it('is the lake for a report that drew nothing, and never its hazards alone', () => {
    const frame = pictureFrame({ ...ALONE, listed: new Set(['inlet']) });
    const lngs = PICTURE_WATER.coordinates.flat().map(([lng]) => lng as number);
    expect(frame.minLng).toBe(Math.min(...lngs));
    expect(frame.maxLng).toBe(Math.max(...lngs));
  });

  it('goes in to what was drawn where the whole lake would make a speck of it', () => {
    const frame = pictureFrame({ ...ALONE, photos: photoAt(43.6435, -72.1735) });
    expect(frame.maxLng - frame.minLng).toBeLessThan(0.01);
  });

  it('is the whole lake where that costs little, and keeps in what this report marked', () => {
    const whole = pictureFrame(ALONE);
    expect(pictureFrame(PICTURE_INPUT)).toEqual(whole);
    // Two ends of the lake, so close in no longer serves.
    const marked = { ...ALONE, photos: photoAt(43.6435, -72.1735), listed: new Set(['inlet']) };
    expect(pictureFrame(marked)).toEqual(whole);
  });
});

describe('a report’s picture', () => {
  it('has the lake, the track, the photos by number, and every hazard as its map draws it', () => {
    const picture = drawPicture(PICTURE_INPUT);
    expect(picture.water).toMatch(/^M [\d. -]+L/);
    expect(picture.track).toMatch(/^M [\d. -]+L/);
    // The first is on top, so it's drawn last.
    expect(picture.photos.map(({ n }) => n)).toEqual([3, 2, 1]);
    expect(picture.shown).toBe(4);
    expect(picture.outside).toBe(0);
    const shape = (id: string) => picture.footprints.find((f) => f.id === id);
    expect(shape('narrows')).toMatchObject({ tone: 'danger', opacity: 0.45, provisional: false });
    expect(shape('black-point')).toMatchObject({
      opacity: expect.closeTo(0.18),
      provisional: true,
    });
    // Old, it's faded and still there.
    expect(shape('inlet')?.opacity).toBe(0.18);
    expect(shape('crossing')?.tone).toBe('passage');
  });

  it('has each reading on its spot, two at one hole on one plate, and says how many there are', () => {
    const picture = drawPicture({ ...PICTURE_INPUT, readings: PICTURE_READ.readings ?? null });
    expect(picture.readings.dots.map(({ letter }) => letter)).toEqual(['A', 'B', 'C', 'D']);
    const shared = picture.readings.tags.find(({ rows }) => rows.length > 1);
    expect(shared?.rows.map(({ letter, text, thin }) => [letter, text, thin])).toEqual([
      ['B', '1.5″', true],
      ['C', '~3″', false],
    ]);
    for (const { box } of picture.readings.tags) {
      expect(box.left).toBeGreaterThanOrEqual(0);
      expect(box.top).toBeGreaterThanOrEqual(0);
      expect(box.right).toBeLessThanOrEqual(PICTURE_INPUT.width);
      expect(box.bottom).toBeLessThanOrEqual(PICTURE_INPUT.height);
    }
    expect(pictureWords('Lake Morey', picture, { trackTitle: null, photos: 3 })).toBe(
      'Map of Lake Morey: 4 hazards known now, 3 photos, 4 thickness readings. Open the full map',
    );
  });

  it.each(
    (['narrow', 'broad'] as const).flatMap((lake) =>
      (
        [
          ['a phone', 390, 168],
          ['a laptop', 499, 208],
        ] as const
      ).map(([screen, width, height]) => [lake, screen, width, height] as const),
    ),
  )(
    'has every figure in the clear where marks are close: a %s lake on %s',
    (lake, _, width, height) => {
      const { hazards, readings, photos } = drawPicture({ ...CROWDED_LAKES[lake], width, height });
      const marks = hazards.map((mark) => boxAround(mark, 10));
      expect(marks.length).toBeGreaterThanOrEqual(3);
      for (const { box, more } of readings.tags) {
        expect(more).toBe(0);
        for (const other of [...marks, ...readings.tags.map((tag) => tag.box)])
          if (other !== box) expect(meet(other, box)).toBe(false);
        for (const pin of photos) expect(meet(boxAround(pin, 10), box)).toBe(false);
        expect(box.left >= 0 && box.right <= width && box.top >= 0 && box.bottom <= height).toBe(
          true,
        );
      }
      expect(readings.tags.flatMap(({ rows }) => rows)).toHaveLength(readings.dots.length);
      // The one the warning is about is near its own spot.
      if (lake === 'narrow') {
        const thin = readings.tags[0];
        expect(thin?.rows[0]).toMatchObject({ letter: 'E', text: '1″', thin: true });
        expect(Math.hypot(thin?.at.x ?? 99, thin?.at.y ?? 99)).toBeLessThan(75);
      }
    },
  );

  it('keeps a reading in the frame', () => {
    const far = {
      ...ALONE,
      photos: photoAt(43.6435, -72.1735),
      readings: PICTURE_READ.readings ?? null,
    };
    expect(pictureFrame(far).maxLng).toBeGreaterThanOrEqual(-72.1262);
  });

  it('counts what it leaves out, one that can’t be drawn at all among them', () => {
    const broken = pictureHazard('broken', spotAt(-72.1735, 43.643));
    broken.geometry = { type: 'Polygon', coordinates: [] };
    const picture = drawPicture({
      ...ALONE,
      hazards: [...PICTURE_HAZARDS, broken],
      photos: photoAt(43.6435, -72.1735),
    });
    expect(picture.hazards.map(({ id }) => id)).toEqual(['crossing']);
    expect(picture.outside).toBe(4);
    expect(footLine(picture)).toBe('4 more known hazards are outside this picture');
  });

  it('marks a long one on the part of it that shows, with its middle out of the picture', () => {
    const long = pictureHazard('long', [
      [-72.19, 43.6433],
      [-72.13, 43.6433],
      [-72.13, 43.6436],
      [-72.19, 43.6436],
    ]);
    const picture = drawPicture({
      ...ALONE,
      hazards: [long],
      photos: photoAt(43.6435, -72.1735),
    });
    expect(picture.shown).toBe(1);
    expect(picture.hazards).toHaveLength(1);
  });

  it('draws pins folded into one as one, and counts each', () => {
    const ids = ['a', 'b'];
    const pins = ids.map((id) =>
      pictureHazard(id, spotAt(-72.1566, 43.6322), { clusterMemberIds: ids }),
    );
    const picture = drawPicture({ ...ALONE, hazards: pins });
    expect(picture.hazards).toHaveLength(1);
    expect(picture).toMatchObject({ shown: 2, outside: 0 });
  });

  it('picks out where someone went through, on top, and the rest step back', () => {
    const picture = drawPicture({ ...PICTURE_INPUT, openHazardId: 'crossing' });
    expect(picture.hazards.at(-1)).toMatchObject({ id: 'crossing', selected: true, dim: false });
    expect(picture.hazards.slice(0, -1).every(({ dim }) => dim)).toBe(true);
    // One that isn't here has nothing step back for it.
    const gone = drawPicture({ ...PICTURE_INPUT, openHazardId: 'gone' });
    expect(gone.hazards.some(({ dim }) => dim)).toBe(false);
  });

  it('puts photos that would hide each other under the first of them', () => {
    const photos = photosOverlay('r1', [
      { photoId: 'a', coord: { lat: 43.6296, lng: -72.152 }, thumbUrl: 'a' },
      { photoId: 'b', coord: { lat: 43.6297, lng: -72.1521 }, thumbUrl: 'b' },
    ]);
    expect(drawPicture({ ...PICTURE_INPUT, photos }).photos).toEqual([
      expect.objectContaining({ n: 1, stacked: true }),
    ]);
  });

  it('never loses a hazard without a word, wherever it is and however small the picture', () => {
    const spot = fc.record({
      lng: fc.double({ min: -72.4, max: -71.9, noNaN: true }),
      lat: fc.double({ min: 43.4, max: 43.9, noNaN: true }),
      across: fc.double({ min: 0.0001, max: 0.1, noNaN: true }),
    });
    fc.assert(
      fc.property(
        fc.array(spot, { maxLength: 12 }),
        fc.option(spot, { nil: null }),
        fc.integer({ min: 200, max: 700 }),
        (spots, photo, width) => {
          const picture = drawPicture({
            ...ALONE,
            hazards: spots.map((s, i) => pictureHazard(`h${i}`, spotAt(s.lng, s.lat, s.across))),
            photos: photo && photoAt(photo.lat, photo.lng),
            width,
          });
          const marked = picture.hazards.reduce((n, { count }) => n + count, 0);
          expect(marked).toBe(picture.shown);
          expect(picture.shown + picture.outside).toBe(spots.length);
          for (const { x, y } of picture.hazards) {
            expect(x >= 0 && x <= width && y >= 0 && y <= PICTURE_INPUT.height).toBe(true);
          }
        },
      ),
      { numRuns: 60 },
    );
  });
});

describe('what the picture says', () => {
  const picture = drawPicture(PICTURE_INPUT);
  const none = { trackTitle: null, photos: 0 };

  it('names what’s on it, and where pressing it goes', () => {
    expect(pictureWords('Lake Morey', picture, { trackTitle: 'Your track', photos: 1 })).toBe(
      'Map of Lake Morey: 4 hazards known now, 1 photo, Your track. Open the full map',
    );
    expect(
      pictureWords('Lake Morey', picture, {
        trackTitle: 'Your track',
        credit: 'Garmin fēnix 8',
        photos: 1,
      }),
    ).toBe(
      'Map of Lake Morey: 4 hazards known now, 1 photo, Your track, recorded on Garmin fēnix 8. Open the full map',
    );
    expect(pictureWords('Lake Morey', null, { trackTitle: null, photos: 3 })).toBe(
      'Map of Lake Morey. Open the full map',
    );
  });

  it('with no hazard known, says that it doesn’t mean the ice is safe', () => {
    const empty = drawPicture({ ...ALONE, hazards: [] });
    expect(pictureWords('Lake Morey', empty, none)).toBe(
      'Map of Lake Morey. No known hazards. That does not mean the ice is safe. Open the full map',
    );
    expect(noneLine({ shown: 0, outside: 2, unsure: false })).toBeNull();
    expect(noneLine({ shown: 0, outside: 0, unsure: true })).toBeNull();
    expect(footLine(empty)).toBeNull();
  });

  it('never reads as all of them where there may be others', () => {
    const four = drawPicture({ ...ALONE, unsure: true });
    expect(pictureWords('Lake Morey', four, none)).toBe(
      'Map of Lake Morey: 4 hazards known now. There may be more known hazards. Open the full map',
    );
    expect(footLine(drawPicture({ ...ALONE, hazards: [], unsure: true }))).toBe(
      'There may be known hazards',
    );
    expect(footLine({ shown: 3, outside: 1, unsure: true })).toBe(
      '1+ more known hazards are outside this picture',
    );
    // The foot is kept clear for the line.
    const lowest = (all: typeof four) => Math.max(...all.hazards.map(({ y }) => y));
    expect(lowest(four)).toBeLessThan(lowest(drawPicture(ALONE)));
  });

  it('says when there are more than it shows', () => {
    expect(footLine({ shown: 2, outside: 1, unsure: false })).toBe(
      '1 more known hazard is outside this picture',
    );
    expect(pictureWords('Lake Morey', { ...picture, shown: 0, outside: 6 }, none)).toBe(
      'Map of Lake Morey. 6 known hazards are outside this picture. Open the full map',
    );
  });

  it('has a track of thousands of fixes as no more than a line that size needs', () => {
    const coordinates = Array.from({ length: 9000 }, (_, i) => [
      -72.155 + i * 0.000003,
      43.631 - i * 0.0000018 + Math.sin(i) * 0.000002,
    ]);
    const track = trackOverlay('r1', { path: { type: 'LineString', coordinates } });
    expect(drawPicture({ ...PICTURE_INPUT, track }).track?.length).toBeLessThan(400);
  });
});
