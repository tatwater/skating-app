import { NO_KNOWN_HAZARDS, NO_KNOWN_HAZARDS_IN_BAY } from './hazardCopy';
import { BODY_FEATURE_TYPE_LABELS, type BodyFeatureType } from './types';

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

/** What a lake is known for, where no hazard is up: "Weak every season: spring / current, gas hole". */
export function featuresLine(types: readonly string[]): string | null {
  if (types.length === 0) return null;
  const kinds = [...new Set(types)].flatMap((type) =>
    type !== 'other' && type in BODY_FEATURE_TYPE_LABELS
      ? [BODY_FEATURE_TYPE_LABELS[type as BodyFeatureType].toLowerCase()]
      : [],
  );
  const spots = types.length === 1 ? '1 spot' : `${types.length} spots`;
  // Three kinds or more, or one with no name, are on the lake's page.
  const named = kinds.length > 0 && kinds.length <= 2 && !types.includes('other');
  return `Weak every season: ${named ? kinds.join(', ') : `${spots} on this lake`}`;
}

/** While a report's form is still finding out what's known: a list with nothing in it would say that nothing is. */
export const LOOKING_UP_HAZARDS = 'Looking up the hazards here…';

/** Where it can't be found out: with no signal, or for a lake that wouldn't load. */
export const HAZARDS_NOT_READ =
  'We couldn’t look up the hazards on this lake, so there may be some that aren’t listed here.';

/**
 * What a report's form says under *Hazards* where the lake has none up to ask about, or `null` where it has. It
 * knows what the lake's page does and has less on it: a spot that's weak every season has no row here, and someone
 * having gone through has no notice, so both are in the words. **What hasn't been read is `undefined`, and none is
 * never said for it** (D3).
 */
export function formHazardLine(
  known: {
    hazards: number | undefined;
    /** The lake's permanent features, by kind. */
    features: readonly string[] | undefined;
    wentThrough: boolean | undefined;
  },
  /** What hasn't been read is still on its way. */
  reading: boolean,
): string | null {
  const { hazards, features, wentThrough } = known;
  if (hazards !== undefined && hazards > 0) return null;
  if (hazards === undefined || features === undefined || wentThrough === undefined) {
    return reading ? LOOKING_UP_HAZARDS : HAZARDS_NOT_READ;
  }
  const unlisted = { hazards, features: 0, wentThrough };
  const weak = featuresLine(features);
  if (weak === null) return emptyHazardList(unlisted);
  const marks =
    knownHere(unlisted) === 'went_through'
      ? emptyHazardList(unlisted)
      : 'No hazards are marked on this lake now.';
  return `${marks} ${weak}.`;
}
