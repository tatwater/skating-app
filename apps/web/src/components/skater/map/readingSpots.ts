import {
  moreText,
  READING_LETTER,
  READING_LETTER_MORE,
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
  /** The letters of those it has no row for, and how many of them the thin-ice warning is for. */
  more: string[];
  moreThin: number;
  /** Its middle, from the spot. */
  at: ReadingAt;
  box: Box;
  /** It has no plate, only its letter, or several with theirs: then it's from the middle of their spots. */
  lettered?: true;
}

/** The most readings one plate lists before it has only the letters of the rest. */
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
/** A letter goes as near as it can: it's smaller, and there only because there was no room. */
const LETTER_REACHES = [3, 8, ...REACHES];
/** Farther than this, one that isn't thin has its letter alone: a map of long stems can't be read. */
const FAR_PX = 74;
/** What it is to lie on a photo or another reading's spot, or for its stem to cross one or a plate, in px of reach. */
const ON_ANOTHER_PX = 15;
/** How much nearer a plate has to be to its own spot than to any other, px. */
const NEARER_PX = 2;
/** For the thinnest, which has a plate wherever that is: nearer another's spot is the last thing but unreadable. */
const ASTRAY_PX = 2_000;
const UNREAD_PX = 50_000;
/** Each way from its spot, in the order they're tried: over, under and beside it, and then between those. */
export const WAYS: readonly ReadingAt[] = [-90, 90, 0, 180]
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

export const overlap = (a: Box, b: Box) =>
  a.left < b.right + GAP &&
  b.left < a.right + GAP &&
  a.top < b.bottom + GAP &&
  b.top < a.bottom + GAP;

/** Whether the stem from this spot to its plate's middle goes through `box`. */
export function crosses({ x, y, at }: Pick<PlacedTag, 'x' | 'y' | 'at'>, box: Box): boolean {
  const steps = Math.ceil(Math.hypot(at.x, at.y) / 4);
  for (let i = 1; i < steps; i += 1) {
    const px = x + (at.x * i) / steps;
    const py = y + (at.y * i) / steps;
    if (px > box.left && px < box.right && py > box.top && py < box.bottom) return true;
  }
  return false;
}

/** Where something this big is, `reach` px from its spot one way. */
export function hung(spot: Point, wide: number, tall: number, way: ReadingAt, reach: number) {
  const at = { x: way.x * (reach + wide / 2), y: way.y * (reach + tall / 2) };
  const left = spot.x + at.x - wide / 2;
  const top = spot.y + at.y - tall / 2;
  return { at, box: { left, right: left + wide, top, bottom: top + tall } };
}

/** What's on this group's plate, and the plate at `reach` px from its spot one way. */
function plateOf({ all, at: spot }: Group) {
  const rows = all.length > MOST_ROWS ? all.slice(0, MOST_ROWS - 1) : all;
  const more = all.slice(rows.length).map(({ letter }) => letter);
  const moreThin = all.slice(rows.length).filter(({ thin }) => thin).length;
  const texts = [
    ...rows.map(({ text }) => text),
    ...(more.length > 0 ? [moreText(more, moreThin)] : []),
  ];
  const wide = Math.max(...texts.map((text) => text.length)) * LETTER_PX + BESIDE_PX;
  const tall = (rows.length + (more.length > 0 ? 1 : 0)) * READING_ROW + 2;
  const id = (rows[0] as ReadingModel).letter;
  return (way: ReadingAt, reach: number): PlacedTag => ({
    id,
    ...spot,
    rows,
    more,
    moreThin,
    ...hung(spot, wide, tall, way, reach),
  });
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

/** How far `box` is from `at`, px: nothing where it's over it. */
const fromBox = ({ left, right, top, bottom }: Box, { x, y }: Point) =>
  Math.hypot(Math.max(left - x, 0, x - right), Math.max(top - y, 0, y - bottom));

/** These readings' letters together, by `spot`: on it, or `reach` px off one way. */
function letterOf(rows: ReadingModel[], spot: Point) {
  const wide = READING_LETTER + (rows.length - 1) * READING_LETTER_MORE;
  const id = (rows[0] as ReadingModel).letter;
  return (way: ReadingAt = { x: 0, y: 0 }, reach = 0): PlacedTag => ({
    id,
    ...spot,
    rows,
    more: [],
    moreThin: 0,
    ...hung(spot, wide, READING_LETTER, way, reach),
    lettered: true,
  });
}

/**
 * The plates for these readings as the map is now, each as near its spot as it's out from under what's drawn
 * over it, on a stem. Those at one hole share a plate at any zoom, a row each.
 *
 * **A plate is never nearer another reading's spot than its own**, where its figure would be read as that one's.
 * One with no clear place that keeps to it has its letter instead, which the report's list explains: a figure at
 * the wrong spot is worse than none. Only the thinnest always has its plate, since it's the one the report's
 * warning is about; where it can't keep to that, the dots it's nearer have no figure, and their letters.
 *
 * **Every letter can be seen**, since the list says it's on the map: none is under a hazard, a plate or another
 * letter. Those that would cover one another share a mark, and one whose spot is under something is on a stem.
 */
export function placeReadings(
  project: (lngLat: [number, number]) => Point,
  readings: readonly ReadingModel[],
  { clearOf = [], avoid = [], size }: AroundReadings = {},
): PlacedTag[] {
  const first = [...readings].sort(thinnestFirst);
  const spots = first.map(({ lng, lat }) => project([lng, lat]));
  const groups: (Group & { spots: Point[] })[] = [];
  first.forEach((reading, i) => {
    const at = spots[i] as Point;
    const here = groups.find((g) => Math.hypot(g.at.x - at.x, g.at.y - at.y) < ONE_SPOT_PX);
    if (here) {
      here.all.push(reading);
      here.spots.push(at);
    } else groups.push({ all: [reading], at, spots: [at] });
  });
  const leaveSeen = [...avoid, ...spots.map((at) => boxAround(at, ONE_SPOT_PX / 2))];
  const on = (others: readonly Box[], box: Box) => others.filter((o) => overlap(o, box)).length;
  const spills = ({ left, right, top, bottom }: Box) =>
    size !== undefined && (left < 0 || top < 0 || right > size.width || bottom > size.height);
  const placed: PlacedTag[] = [];
  const lettered = new Set<(typeof groups)[number]>();
  groups.forEach((group, i) => {
    const plateAt = plateOf(group);
    const others = groups.filter((g) => g !== group);
    /** The groups with a spot this plate would be read as the figure of. */
    const mistaken = ({ box }: PlacedTag) => {
      const own = fromBox(box, group.at) + NEARER_PX;
      return others.filter((g) => g.spots.some((at) => fromBox(box, at) <= own));
    };
    // The thinnest: where there's no clear place at all, it's in the least bad one.
    const anywhere = i === 0;
    if (lettered.has(group)) return;
    const farthest = anywhere || group.all[0]?.thin === true ? Number.MAX_VALUE : FAR_PX;
    let best: PlacedTag | null = null;
    let least = Number.POSITIVE_INFINITY;
    for (const reach of REACHES) {
      if (reach >= least || reach > farthest) break;
      for (const way of WAYS) {
        const tag = plateAt(way, reach);
        if (placed.some((t) => overlap(t.box, tag.box))) continue;
        const bad = on(clearOf, tag.box) + (spills(tag.box) ? 100 : 0);
        const astray = mistaken(tag).length;
        if (bad + astray > 0 && !anywhere) continue;
        const crossed = [...avoid, ...placed.map((t) => t.box)].filter((b) => crosses(tag, b));
        const over = on(leaveSeen, tag.box) + crossed.length;
        const cost = reach + over * ON_ANOTHER_PX + astray * ASTRAY_PX + bad * UNREAD_PX;
        if (cost < least) {
          best = tag;
          least = cost;
        }
      }
    }
    if (best === null) lettered.add(group);
    else {
      placed.push(best);
      for (const near of mistaken(best)) lettered.add(near);
    }
  });

  // One letter would cover another where their spots are this near: they have theirs together, by the middle of them.
  const shared: Group[][] = [];
  for (const group of groups.filter((g) => lettered.has(g))) {
    const { box } = letterOf(group.all, group.at)();
    const near = shared.find(
      ([first]) => first && overlap(letterOf(first.all, first.at)().box, box),
    );
    if (near) near.push(group);
    else shared.push([group]);
  }
  for (const own of shared) {
    const rows = own.flatMap(({ all }) => all).sort(thinnestFirst);
    const middle = (of: (at: Point) => number) =>
      own.reduce((sum, { at }) => sum + of(at), 0) / own.length;
    const letterAt = letterOf(rows, { x: middle(({ x }) => x), y: middle(({ y }) => y) });
    // On the spot, or on a stem out from under what's there: the nearest clear place, or the least bad with none.
    const bad = ({ box }: PlacedTag) =>
      on(clearOf, box) + placed.filter((t) => overlap(t.box, box)).length + (spills(box) ? 100 : 0);
    const others = groups.filter((g) => !own.includes(g)).flatMap((g) => g.spots);
    const marks = [...avoid, ...others.map((at) => boxAround(at, ONE_SPOT_PX / 2))];
    let best = letterAt();
    let least = bad(best) * UNREAD_PX;
    for (const reach of LETTER_REACHES) {
      if (reach >= least) break;
      for (const way of WAYS) {
        const tag = letterAt(way, reach);
        const crossed = [...avoid, ...placed.map((t) => t.box)].filter((b) => crosses(tag, b));
        const over = on(marks, tag.box) + crossed.length;
        const cost = reach + over * ON_ANOTHER_PX + bad(tag) * UNREAD_PX;
        if (cost < least) {
          best = tag;
          least = cost;
        }
      }
    }
    placed.push(best);
  }
  return placed;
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
    ...(more.length > 0
      ? [
          `${more.length} more here, ${more.join(', ')}${moreThin > 0 ? `, ${moreThin} of them thin` : ''}`,
        ]
      : []),
  ].join('. ');
