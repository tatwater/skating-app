import { type ObservedFrom, seenMoment, seenOffIce, staleReportMessage } from '@skating/core';

/**
 * What *When* asks and says, by how they saw it. On the ice it's a skate: when it ended, when it
 * started, how long it was. From shore, or told by somebody, there was no skate, and one time is asked:
 * when the ice was seen. It's asked for as firmly, since how old a look is decides what it still says.
 */
export interface WhenWords {
  /** Over the day and the time, where the one time is all there is; `null` for a skate's three rows. */
  question: string | null;
  /** The time's own row. */
  label: string;
  tip: { phone: string; ruler: string };
  /** The box a minute is typed in. */
  minute: string;
  /** Nothing chosen, and it's dark out. */
  afterDark: string;
  notYet: string;
  ahead: (time: string) => string;
  tooOld: string;
  /** The first time on this day that can still post. */
  earliest: (time: string) => string;
  /** After *Reset*: the time that's off, or back. */
  reset: string;
}

const SUN = 'Sunrise and sunset are the lake’s.';

export function whenWords(observedFrom: ObservedFrom | undefined): WhenWords {
  const moment = seenMoment(observedFrom);
  const offIce = seenOffIce(observedFrom);
  const told = observedFrom === 'secondhand';
  return {
    question: offIce ? (told ? 'When was it seen?' : 'When did you look?') : null,
    label: offIce ? 'Time' : 'End',
    tip: offIce
      ? {
          phone: told
            ? 'When it was seen, as near as you know, by the clock at the lake.'
            : 'When you looked, by the clock at the lake.',
          ruler: `Drag the mark on the day’s ruler, or set it here. ${SUN}`,
        }
      : {
          phone: 'When you got off the ice, by the clock at the lake.',
          ruler: `Drag the marks on the day’s ruler, or set them here. ${SUN}`,
        },
    minute: `The minute ${moment}`,
    afterDark: `It's after dark — which day was it, and when ${
      offIce ? (told ? 'was it seen' : 'did you look') : 'did you come off'
    }?`,
    notYet: `It isn’t that late yet. Put in the time ${moment}.`,
    ahead: (time) =>
      `That’s a little ahead of the clock. Your report will say ${time}, so change it if ${
        offIce ? moment : 'you got off'
      } sooner.`,
    tooOld: staleReportMessage(observedFrom),
    earliest: (time) =>
      `Reports can be posted up to a week after ${moment}, so on this day it has to be ${time} or later.`,
    reset: offIce ? 'The time' : 'Your end time',
  };
}
