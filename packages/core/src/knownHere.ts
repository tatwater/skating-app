import { NO_KNOWN_HAZARDS, NO_KNOWN_HAZARDS_IN_BAY } from './hazardCopy';

/** What's known of a lake, or of one of its bays, as far as the place that says so has it. */
export interface KnownOfLake {
  /** Hazards up now. */
  hazards: number;
  /** The spots it's known for every season (D53). */
  features: number;
  /** Someone went through the ice there lately (D503). */
  wentThrough: boolean;
}

/**
 * Whether anything is, and the one rule for everywhere that says none is: *No known hazards* never stands over a mark,
 * over a spot that's weak every season, or on a page that says someone went through (D3).
 */
export const knownHere = ({
  hazards,
  features,
  wentThrough,
}: KnownOfLake): 'marked' | 'went_through' | 'none' =>
  hazards > 0 || features > 0 ? 'marked' : wentThrough ? 'went_through' : 'none';

/**
 * What a list of a lake's hazards says with nothing on it, or `null` where it has something. Never nothing at all: an
 * empty list under *Known hazards* would read as an all-clear (D3).
 */
export function emptyHazardList(
  known: KnownOfLake,
  {
    bay = false,
    noticeAbove = false,
  }: {
    /** The list is one bay's: the rest of the lake may have marks, and the accident may have been there. */
    bay?: boolean;
    /** The accident's own notice is over the list, on the same page. */
    noticeAbove?: boolean;
  } = {},
): string | null {
  const here = knownHere(known);
  if (here === 'marked') return null;
  if (here === 'none') return bay ? NO_KNOWN_HAZARDS_IN_BAY : NO_KNOWN_HAZARDS;
  const said = bay
    ? 'No hazards are marked in this bay now, but someone went through the ice on this lake.'
    : 'No hazards are marked on this lake now, but someone went through the ice.';
  return noticeAbove ? `${said} See above.` : said;
}
