import {
  READING_ROW,
  READING_STEM,
  type ReadingRow,
  type ReadingSide,
} from '@/components/kit/reading-tag';

import type { MapOverlay } from './mapSpec';

/** A report's thickness reading, at the spot somebody marked for it. */
export interface ReadingModel extends ReadingRow {
  /** In full, for somebody who hears it: `3″ (estimated)`. */
  said: string;
  lng: number;
  lat: number;
}

/** The readings of what a view draws (`readingsOverlay`). */
export function readingsOf(overlay: MapOverlay | null): ReadingModel[] {
  return (overlay?.data.features ?? []).flatMap(({ geometry, properties }) => {
    if (geometry.type !== 'Point') return [];
    const [lng = 0, lat = 0] = geometry.coordinates;
    return [
      {
        letter: String(properties?.letter),
        text: String(properties?.text),
        said: String(properties?.said),
        thin: properties?.thin === true,
        lng,
        lat,
      },
    ];
  });
}

export interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** One plate: the readings on it, thin ones first, and where it goes. */
export interface PlacedTag {
  /** Its first reading's letter. */
  id: string;
  x: number;
  y: number;
  rows: ReadingModel[];
  more: number;
  side: ReadingSide;
  box: Box;
}

/** The most readings one plate lists before it counts the rest. */
const MOST_ROWS = 4;
/** A letter of the plate's text, px, and what's beside the text: near enough, without measuring each. */
const LETTER_PX = 6.3;
const BESIDE_PX = 22;
/** Kept between two plates, px. */
const GAP = 2;
/** Spots nearer than this are one to look at, px. */
const ONE_SPOT_PX = 6;
/** In the order they're tried. */
const SIDES = ['above', 'below', 'right', 'left'] as const satisfies readonly ReadingSide[];

type Point = { x: number; y: number };
type Group = { all: ReadingModel[]; at: Point };

/** What a mark `half` px to a side covers. */
export const boxAround = ({ x, y }: Point, half: number): Box => ({
  left: x - half,
  right: x + half,
  top: y - half,
  bottom: y + half,
});

const overlap = (a: Box, b: Box) =>
  a.left < b.right + GAP &&
  b.left < a.right + GAP &&
  a.top < b.bottom + GAP &&
  b.top < a.bottom + GAP;

/** Each way this plate could hang from its spot. */
function sidesOf({ all, at }: Group): PlacedTag[] {
  const rows = all.length > MOST_ROWS ? all.slice(0, MOST_ROWS - 1) : all;
  const more = all.length - rows.length;
  const wide = Math.max(...rows.map(({ text }) => text.length)) * LETTER_PX + BESIDE_PX;
  const tall = (rows.length + (more > 0 ? 1 : 0)) * READING_ROW + 2;
  const box = (left: number, top: number): Box => ({
    left,
    right: left + wide,
    top,
    bottom: top + tall,
  });
  const boxes: Record<ReadingSide, Box> = {
    above: box(at.x - wide / 2, at.y - READING_STEM - tall),
    below: box(at.x - wide / 2, at.y + READING_STEM),
    right: box(at.x + READING_STEM, at.y - tall / 2),
    left: box(at.x - READING_STEM - wide, at.y - tall / 2),
  };
  const id = (rows[0] as ReadingModel).letter;
  return SIDES.map((side) => ({ id, ...at, rows, more, side, box: boxes[side] }));
}

/**
 * The plates for these readings as the map is now, each on the side of its spot where it's out from under what's
 * drawn over it (`clearOf`: hazards, above all). Those at one hole share a plate at any zoom, a row each, and
 * so do any there's no room to part, so none is ever hidden under another. A plate stands on the spot of its
 * first, and a thin one is always first. `size` keeps each within a picture.
 */
export function placeReadings(
  project: (lngLat: [number, number]) => Point,
  readings: readonly ReadingModel[],
  clearOf: readonly Box[] = [],
  size?: { width: number; height: number },
): PlacedTag[] {
  const first = [...readings].sort((a, b) => Number(b.thin) - Number(a.thin));
  const groups: Group[] = [];
  for (const reading of first) {
    const at = project([reading.lng, reading.lat]);
    const here = groups.find((g) => Math.hypot(g.at.x - at.x, g.at.y - at.y) < ONE_SPOT_PX);
    if (here) here.all.push(reading);
    else groups.push({ all: [reading], at });
  }
  const spills = ({ left, right, top, bottom }: Box) =>
    size !== undefined && (left < 0 || top < 0 || right > size.width || bottom > size.height);
  // Every turn but the last joins two, so it ends.
  for (;;) {
    const placed: PlacedTag[] = [];
    const joined = groups.some((group, i) => {
      const free = sidesOf(group).filter(({ box }) => !placed.some((t) => overlap(t.box, box)));
      const covered = ({ box }: PlacedTag) =>
        clearOf.filter((other) => overlap(other, box)).length + (spills(box) ? 100 : 0);
      const best = free.reduce<PlacedTag | null>(
        (one, other) => (one === null || covered(other) < covered(one) ? other : one),
        null,
      );
      if (best !== null) {
        placed.push(best);
        return false;
      }
      // No side of it is free: it goes in with the nearest.
      const away = (g: Group) => Math.hypot(g.at.x - group.at.x, g.at.y - group.at.y);
      const near = groups.slice(0, i).reduce((a, b) => (away(b) < away(a) ? b : a));
      near.all = first.filter((r) => near.all.includes(r) || group.all.includes(r));
      groups.splice(i, 1);
      return true;
    });
    if (!joined) return placed;
  }
}

/** Is this press on one of them, or as near its spot as `slop`? */
export function onReading(tags: readonly PlacedTag[], at: Point, slop: number): boolean {
  return tags.some(
    ({ x, y, box }) =>
      Math.hypot(x - at.x, y - at.y) <= slop ||
      (at.x >= box.left && at.x <= box.right && at.y >= box.top && at.y <= box.bottom),
  );
}

/** What one plate says to somebody who hears it. */
export const tagWords = ({ rows, more }: Pick<PlacedTag, 'rows' | 'more'>): string =>
  [
    ...rows.map(({ letter, said }) => `Thickness reading ${letter}: ${said}`),
    ...(more > 0 ? [`${more} more here`] : []),
  ].join('. ');
