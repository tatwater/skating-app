import type { LatLng } from './geometry';
import { formatThicknessReading, type ThicknessReading } from './reportView';
import { formatThickness } from './thicknessShown';
import { atMostWords, fewPokes, lowestInches, thinIceOf } from './thinIce';
import type { Units } from './units';
import type { Where } from './where';

/**
 * **A thickness reading on a report's map**: the spot it was taken at, and as much of it as a small mark has
 * room for. The report's own line (`thicknessReadingLine`) says the rest: how it was measured, whom it held
 * and when.
 */

/**
 * Where a reading was taken, when somebody marked the spot; `null` when they only said where, or didn't. A
 * landmark picked by its name is a place in words: its point is where the label is, and nobody drilled there.
 */
export function readingSpot({ where, coord }: { where?: Where; coord?: LatLng }): LatLng | null {
  const point = where?.point;
  if (point === undefined) return coord ?? null;
  return point.byName === true && point.landmarkId !== undefined ? null : point.coord;
}

export interface ReadingMark {
  /**
   * `4″`, `2–4″`, `3″+` for at least, `up to ½″` for at most, `~3″` or `just over 2″, guessed` for a guess, `3″ told`
   * for somebody else's.
   */
  text: string;
  /** The same in full, for somebody who hears it: `about 3″ (estimated)`. */
  said: string;
  /** The report carries the thin-ice warning for this one. */
  thin: boolean;
  /** The lowest figure in it, to tell the thinnest of several; `null` where none was found, or only guessed beside pokes. */
  inches: number | null;
}

/** A guess. One can start with words of its own (`just over 2″`, `up to ½″`), which no `~` goes before. */
const guessed = (figure: string) => (/^\d/.test(figure) ? `~${figure}` : `${figure}, guessed`);

/**
 * What a reading's mark says, in the reader's units; `null` for one that carries nothing. A poke test says its
 * pokes, which are what was found, and a spot that gave way says so beside any figure. That one held is never
 * said: it was one person on one day, which the line has and a mark has no room for, and "held" on a map reads
 * as ice that holds (D3, D659). `askedCm` is the filter's figure its line has beside it, and the two must agree.
 */
export function readingMark(
  reading: ThicknessReading,
  units: Units = 'us',
  askedCm?: number,
): ReadingMark | null {
  const { method, pokeCount, supportable } = reading;
  const told = method === 'told';
  const pokes = method === 'poke' ? pokeCount : undefined;
  const figure = atMostWords(reading, units, askedCm) ?? formatThickness(reading, units, askedCm);
  const found =
    pokes !== undefined
      ? `${pokes} ${pokes === 1 ? 'poke' : 'pokes'}`
      : figure === null
        ? null
        : told
          ? `${figure} told`
          : method === 'measured'
            ? figure
            : guessed(figure);
  const thin = thinIceOf({ readings: [reading] }) !== null;
  const inches = (fewPokes(reading) ? undefined : lowestInches(reading)) ?? null;
  if (found !== null) {
    const { supportable: held, ...rest } = reading;
    const said =
      formatThicknessReading(held === false ? reading : rest, units, undefined, askedCm) ?? found;
    return { text: supportable === false ? `${found}, didn’t hold` : found, said, thin, inches };
  }
  if (supportable === undefined) return null;
  const text = supportable ? 'No figure' : told ? 'Told it didn’t hold' : 'Didn’t hold';
  return { text, said: text, thin, inches };
}
