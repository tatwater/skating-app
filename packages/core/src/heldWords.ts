/**
 * **Who the ice held, and when** (D659). *Held* alone beside a thin figure reads as ice that holds people. It
 * was one person on one day, so a reader is told both: `held Noreen on Dec 23`. What happened to the skater,
 * never our word for the ice (D3).
 */

import type { AccidentWho } from './accident';
import { sharerFirstName } from './groupShare';
import { seasonOf } from './season';
import type { ObservedFrom } from './types';

/** Whom and when, after the verb: `Noreen on Dec 23`. */
export interface HeldWords {
  held: string;
  didnt: string;
}

/** `Dec 23`, and `Dec 23, 2025` read in any season but its own. */
const dayWords = (ms: number, timeZone: string, now: number): string =>
  new Intl.DateTimeFormat('en-US', {
    timeZone,
    month: 'short',
    day: 'numeric',
    ...(seasonOf(ms) === seasonOf(now) ? {} : { year: 'numeric' }),
  }).format(ms);

/**
 * The words for one report's readings. **Only what its author answered of themselves is said of them.** A
 * report of what somebody else saw says *someone*, and so does a spot that didn't hold where it was another
 * of their group who went through. A reading they were told of says it in `formatThicknessReading`.
 */
export function heldWords(
  report: {
    skateEndTime: number;
    observedFrom?: ObservedFrom | undefined;
    accident?: { who: readonly AccidentWho[] } | undefined;
  },
  reader: {
    /** It's their own report. */
    own?: boolean | undefined;
    /** `null` names nobody: erased, across a block, or not known. They're *the skater*. */
    author: { displayName: string; givenName?: string | undefined } | null;
    /** The lake's own. */
    timeZone: string;
    now: number;
  },
): HeldWords {
  const day = `on ${dayWords(report.skateEndTime, reader.timeZone, reader.now)}`;
  const someone = `someone ${day}`;
  if (report.observedFrom === 'secondhand') return { held: someone, didnt: someone };
  const author = reader.own ? 'you' : sharerFirstName(reader.author ?? undefined);
  const held = `${author} ${day}`;
  const notTheirs = report.accident !== undefined && !report.accident.who.includes('me');
  return { held, didnt: notTheirs ? someone : held };
}
