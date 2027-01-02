import { photoNumbers, photoPinWide } from '@/components/kit/map-marks';

import { type Box, boxAround, crosses, hung, overlap, WAYS } from '../map/readingSpots';

/** A photo on a picture of a map: its number, as the report numbers it, and where it was taken. */
export interface PhotoSpot {
  n: number;
  x: number;
  y: number;
}

/** One pin: the numbers on it, and where it goes. */
export interface PlacedPhoto {
  /** Its photos, the lowest number first, each where it was taken. */
  photos: PhotoSpot[];
  /** What's written on it: "2", or "1–3, 5" for some too near one another to have a pin each. */
  label: string;
  /** The middle of their spots. */
  x: number;
  y: number;
  /** The pin's middle, from there: on the spot, or a little way off on a stem where the spot is under something. */
  at: { x: number; y: number };
}

/** Two pins nearer than this, px, would hide one another's numbers. */
const PIN_PX = 14;
/** A pin's height, px. */
const TALL = 16;
/** What of a pin's edge can be under something and its number still read, px. */
const TRIM = 2;
/** How far a pin's near edge may be from its spot, px, nearest first. */
const REACHES = [6, 9, 13, 18, 24, 32, 44, 58, 74] as const;
/** What it is to lie on another photo's spot, or for its stem to cross something, in px of reach. */
const ON_ANOTHER_PX = 15;
/** Half a reading's dot, with its halo. */
const DOT_PX = 4.5;
/** Past its edge, what a pin on a stem keeps from what it came out from under, px: enough of the stem to be seen. */
const STEM_SEEN = 2;
/** A pin's halo, px. */
const HALO = 2;
const ON_SPOT = { x: 0, y: 0 };

export interface AroundPhotos {
  /** What's drawn over them: hazards, and the readings' plates and letters. */
  clearOf: readonly Box[];
  /** The readings' own spots, which are drawn over them too. */
  dots: readonly { x: number; y: number }[];
  size: { width: number; height: number };
}

type Point = { x: number; y: number };
type Group = Omit<PlacedPhoto, 'at'>;

/** Where its number is, less what of its edge may be covered. */
const numberBox = ({ label, x, y }: Group, at: Point, trim = TRIM): Box => {
  const half = photoPinWide(label) / 2 - trim;
  const tall = TALL / 2 - trim;
  return {
    left: x + at.x - half,
    right: x + at.x + half,
    top: y + at.y - tall,
    bottom: y + at.y + tall,
  };
};

/** Whether either of two pins is over the other's number. */
function hides(a: PlacedPhoto, b: PlacedPhoto): boolean {
  const apart = Math.abs(a.x + a.at.x - b.x - b.at.x);
  const ends = (photoPinWide(a.label) + photoPinWide(b.label)) / 2 - TALL;
  return Math.hypot(Math.max(0, apart - ends), a.y + a.at.y - b.y - b.at.y) < PIN_PX;
}

/** Those that would hide one another share a pin, with their numbers on it. */
export function photoGroups(photos: readonly PhotoSpot[]): Group[] {
  const groups: PhotoSpot[][] = [];
  for (const photo of [...photos].sort((a, b) => a.n - b.n)) {
    const near = groups.find(
      ([first]) => first && Math.hypot(first.x - photo.x, first.y - photo.y) < PIN_PX,
    );
    if (near) near.push(photo);
    else groups.push([photo]);
  }
  return groups.map((own) => ({
    photos: own,
    label: photoNumbers(own.map(({ n }) => n)),
    x: own.reduce((sum, { x }) => sum + x, 0) / own.length,
    y: own.reduce((sum, { y }) => sum + y, 0) / own.length,
  }));
}

/** What a group's pin covers on its spot, with its halo, for the readings' plates to keep off. */
export const pinBox = (group: Group): Box => numberBox(group, ON_SPOT, -HALO);

/**
 * Each pin where its number can be read: on its spot, or the nearest clear place to it on a stem, since the report
 * numbers its photos by the map. Hazards and readings are drawn over them and stay where they are. One with no
 * clear place is on its spot, under whatever is there.
 *
 * In the order they're drawn: the lowest number of two that do meet is on top.
 */
export function placePhotos(
  groups: readonly Group[],
  { clearOf, dots, size }: AroundPhotos,
): PlacedPhoto[] {
  const over = [...clearOf, ...dots.map((dot) => boxAround(dot, DOT_PX))];
  const placed: PlacedPhoto[] = [];
  const clear = (pin: PlacedPhoto, trim = TRIM) => {
    const { left, top, right, bottom } = numberBox(pin, pin.at, 0);
    return (
      left >= 0 &&
      top >= 0 &&
      right <= size.width &&
      bottom <= size.height &&
      !over.some((other) => overlap(other, numberBox(pin, pin.at, trim))) &&
      !placed.some((other) => hides(other, pin))
    );
  };
  const waiting: Group[] = [];
  // The ones that can stay go first, so that none is put off its own spot by one that can't.
  for (const group of groups) {
    const pin = { ...group, at: ON_SPOT };
    if (clear(pin)) placed.push(pin);
    else waiting.push(group);
  }
  const under: PlacedPhoto[] = [];
  for (const group of waiting) {
    const spots = groups.filter((other) => other !== group).map((other) => boxAround(other, TRIM));
    let best: PlacedPhoto | null = null;
    let least = Number.POSITIVE_INFINITY;
    for (const reach of REACHES) {
      if (reach >= least) break;
      for (const way of WAYS) {
        const pin = { ...group, at: hung(group, photoPinWide(group.label), TALL, way, reach).at };
        if (!clear(pin, -STEM_SEEN)) continue;
        const box = numberBox(pin, pin.at);
        const met =
          spots.filter((spot) => overlap(spot, box)).length +
          [...clearOf, ...placed.map((other) => numberBox(other, other.at))].filter(
            // What's over its own spot is what the stem comes out from under.
            (other) => !overlap(other, boxAround(group, 0)) && crosses(pin, other),
          ).length;
        const cost = reach + met * ON_ANOTHER_PX;
        if (cost < least) {
          best = pin;
          least = cost;
        }
      }
    }
    if (best === null) under.push({ ...group, at: ON_SPOT });
    else placed.push(best);
  }
  const lowestLast = (a: PlacedPhoto, b: PlacedPhoto) =>
    (b.photos[0]?.n ?? 0) - (a.photos[0]?.n ?? 0);
  return [...under.sort(lowestLast), ...placed.sort(lowestLast)];
}
