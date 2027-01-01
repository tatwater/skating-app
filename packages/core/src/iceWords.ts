/**
 * **What an ice or surface word means**, in a sentence or two, for someone who presses it on a report (D661).
 * What the ice looks like and how it came to be: never how strong it is, or whether to go on it (D3).
 *
 * The founder approved these word for word on 2027-01-01. Changing one, or adding one, is his to do.
 */

import { humanizeEnum } from './reportView';
import type { IceType, SurfaceTag } from './types';
import { describeLocatedChip, type Where } from './where';

const ICE: Record<IceType, string> = {
  black_ice:
    'Clear ice that looks dark because you can see into the water. It forms when calm water freezes with no snow on it.',
  snow_ice: 'White ice full of tiny bubbles. It forms when snow gets soaked and freezes.',
  white_ice: 'Ice that looks white from the air trapped in it. It’s often snow ice.',
  gray_ice:
    'Dull ice, between black and white. It’s often slush that froze, or ice with water in it.',
  shell_ice: 'A thin layer with air under it, left when the water below drained away.',
  sandwich_ice: 'Layers of ice with water, slush or snow between them.',
  crust_ice: 'A hard, frozen layer on top of snow, made by a thaw or rain and then cold.',
  pack_ice: 'Broken pieces that wind pushed together and that then froze in place.',
  plate_ice: 'Flat, broken sheets of ice that froze together.',
  candled_ice:
    'Ice that has come apart into upright crystals, like a bundle of candles. Sun and warm weather do it.',
};

/** `null`: the word explains itself, so it isn't drawn as one to press. */
const SURFACE: Record<SurfaceTag, string | null> = {
  glass: 'Very smooth, clear ice with almost no texture.',
  smooth: null,
  rough: null,
  bumpy: null,
  orange_peel: 'Small, shallow dimples all over, like the skin of an orange.',
  rubble: 'Loose or frozen-in chunks of broken ice.',
  cracked_surface: null,
  snow_covered: null,
  drifted: 'Snow the wind has piled in some places and cleared from others.',
  slushy: null,
  wet: null,
  overflow: 'Water that has come up onto the top of the ice.',
  frozen_chop: 'Small waves or ripples that froze in place.',
  windswept: 'Ice the wind has cleared of snow.',
};

/** By the stored key. A word this app is too old to know has no entry, and is drawn plain. */
const MEANINGS = new Map<string, string | null>([
  ...Object.entries(ICE),
  ...Object.entries(SURFACE),
]);

/** One ice or surface chip on an open report. */
export interface WordChip {
  /** The word: *Black ice*. */
  word: string;
  /** All it says: *Black ice, north end*. Starts with the word. */
  text: string;
  /** What the word means. Absent where it explains itself. */
  meaning?: string;
}

/** `describeLocatedChip`, with what its word means. */
export function wordChip(
  chip: { type: string; where?: Where },
  bayNames?: Readonly<Record<string, string>>,
): WordChip {
  const meaning = MEANINGS.get(chip.type) ?? null;
  return {
    word: humanizeEnum(chip.type),
    text: describeLocatedChip(chip, bayNames),
    ...(meaning !== null ? { meaning } : {}),
  };
}
