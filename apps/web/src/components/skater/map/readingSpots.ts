import {
  moreText,
  READING_ROW,
  READING_STEM,
  type ReadingAt,
  type ReadingRow,
} from '@/components/kit/reading-tag';

import type { MapOverlay } from './mapSpec';

/** A report's thickness reading, at the spot somebody marked for it. */
export interface ReadingModel extends ReadingRow {
  /** In full, for somebody who hears it: `3″ (estimated)`. */
  said: string;
  /** Its lowest figure, by which the thinnest of several comes first; `null` with none. */
  inches: number | null;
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
        inches: typeof properties?.inches === 'number' ? properties.inches : null,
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

/** One plate: the readings on it, the thinnest first, and where it goes. */
export interface PlacedTag {
  /** Its first reading's letter. */
  id: string;
  x: number;
  y: number;
  rows: ReadingModel[];
  /** The ones it has no row for, and how many of those the thin-ice warning is for. */
  more: number;
  moreThin: number;
  /** Its middle, from the spot. */
  at: ReadingAt;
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
/** How far its near edge may be from its spot, px, nearest first: as near as it's in the clear. */
const REACHES = [READING_STEM, 22, 32, 44, 58, 74, 92, 112, 136, 164, 200, 250, 320] as const;
/** Farther than this, one that isn't thin shares another's plate: a map of long stems can't be read. */
const FAR_PX = 74;
/** What it is to lie on a photo or another reading's spot, or for its stem to cross one or a plate, in px of reach. */
const ON_ANOTHER_PX = 15;
/** Each way from its spot, in the order they're tried: over, under and beside it, and then between those. */
const WAYS: readonly ReadingAt[] = [-90, 90, 0, 180]
  .concat([-45, -135, 45, 135], [-67.5, -112.5, 67.5, 112.5, -22.5, -157.5, 22.5, 157.5])
  .map((deg) => ({ x: Math.cos((deg * Math.PI) / 180), y: Math.sin((deg * Math.PI) / 180) }));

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

/** Whether the stem from this spot to its plate's middle goes through `box`. */
function crosses({ x, y, at }: PlacedTag, box: Box): boolean {
  const steps = Math.ceil(Math.hypot(at.x, at.y) / 4);
  for (let i = 1; i < steps; i += 1) {
    const px = x + (at.x * i) / steps;
    const py = y + (at.y * i) / steps;
    if (px > box.left && px < box.right && py > box.top && py < box.bottom) return true;
  }
  return false;
}

/** What's on this group's plate, and the plate at `reach` px from its spot one way. */
function plateOf({ all, at: spot }: Group) {
  const rows = all.length > MOST_ROWS ? all.slice(0, MOST_ROWS - 1) : all;
  const more = all.length - rows.length;
  const moreThin = all.slice(rows.length).filter(({ thin }) => thin).length;
  const texts = [...rows.map(({ text }) => text), ...(more > 0 ? [moreText(more, moreThin)] : [])];
  const wide = Math.max(...texts.map((text) => text.length)) * LETTER_PX + BESIDE_PX;
  const tall = (rows.length + (more > 0 ? 1 : 0)) * READING_ROW + 2;
  const id = (rows[0] as ReadingModel).letter;
  return (way: ReadingAt, reach: number): PlacedTag => {
    const at = { x: way.x * (reach + wide / 2), y: way.y * (reach + tall / 2) };
    const left = spot.x + at.x - wide / 2;
    const top = spot.y + at.y - tall / 2;
    const box = { left, right: left + wide, top, bottom: top + tall };
    return { id, ...spot, rows, more, moreThin, at, box };
  };
}

/**
 * The ones the thin-ice warning is for, and then the rest, each from its lowest figure up: a plate that can't list
 * them all never counts one that found less than a row it has. One with no figure is after those with one.
 */
const thinnestFirst = (a: ReadingModel, b: ReadingModel) =>
  Number(b.thin) - Number(a.thin) ||
  (a.inches ?? Number.MAX_VALUE) - (b.inches ?? Number.MAX_VALUE);

export interface AroundReadings {
  /** What's drawn over the plates, hazards above all: none goes under it, since a figure there can't be read. */
  clearOf?: readonly Box[];
  /** What the plates are drawn over, and leave to be seen where there's room: photos. */
  avoid?: readonly Box[];
  /** A picture's, which each plate is kept within. */
  size?: { width: number; height: number };
}

/**
 * The plates for these readings as the map is now, each as near its spot as it's out from under what's drawn
 * over it, on a stem. Those at one hole share a plate at any zoom, a row each, and so do any there's no room
 * near enough to part, so none is ever hidden under another. A plate's spot is its first reading's, and the
 * thinnest is always first, as near as there's room but however far that is: it's the one the report's warning is about.
 */
export function placeReadings(
  project: (lngLat: [number, number]) => Point,
  readings: readonly ReadingModel[],
  { clearOf = [], avoid = [], size }: AroundReadings = {},
): PlacedTag[] {
  const first = [...readings].sort(thinnestFirst);
  const spots = first.map(({ lng, lat }) => project([lng, lat]));
  const groups: Group[] = [];
  first.forEach((reading, i) => {
    const at = spots[i] as Point;
    const here = groups.find((g) => Math.hypot(g.at.x - at.x, g.at.y - at.y) < ONE_SPOT_PX);
    if (here) here.all.push(reading);
    else groups.push({ all: [reading], at });
  });
  const leaveSeen = [...avoid, ...spots.map((at) => boxAround(at, ONE_SPOT_PX / 2))];
  const spills = ({ left, right, top, bottom }: Box) =>
    size !== undefined && (left < 0 || top < 0 || right > size.width || bottom > size.height);
  // Every turn but the last joins two, so it ends.
  for (;;) {
    const placed: PlacedTag[] = [];
    const joined = groups.some((group, i) => {
      const plateAt = plateOf(group);
      const on = (others: readonly Box[], { box }: PlacedTag) =>
        others.filter((other) => overlap(other, box)).length;
      const thin = group.all[0]?.thin === true;
      let best: PlacedTag | null = null;
      let least = Number.POSITIVE_INFINITY;
      // Only the first has none to go in with: where there's no clear spot at all, it's in the least bad one.
      const anywhere = i === 0;
      for (const reach of REACHES) {
        if (reach >= least || (reach > FAR_PX && !thin && !anywhere)) break;
        for (const way of WAYS) {
          const tag = plateAt(way, reach);
          if (placed.some((t) => overlap(t.box, tag.box))) continue;
          const bad = on(clearOf, tag) + (spills(tag.box) ? 100 : 0);
          if (bad > 0 && !anywhere) continue;
          const crossed = [...avoid, ...placed.map((t) => t.box)].filter((b) => crosses(tag, b));
          const others = on(leaveSeen, tag) + crossed.length;
          const cost = reach + others * ON_ANOTHER_PX + bad * 1000;
          if (cost < least) {
            best = tag;
            least = cost;
          }
        }
      }
      if (best !== null) {
        placed.push(best);
        return false;
      }
      // Nowhere near is clear: it goes in with the nearest.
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
export const tagWords = ({
  rows,
  more,
  moreThin,
}: Pick<PlacedTag, 'rows' | 'more' | 'moreThin'>): string =>
  [
    ...rows.map(({ letter, said }) => `Thickness reading ${letter}: ${said}`),
    ...(more > 0 ? [`${more} more here${moreThin > 0 ? `, ${moreThin} of them thin` : ''}`] : []),
  ].join('. ');
