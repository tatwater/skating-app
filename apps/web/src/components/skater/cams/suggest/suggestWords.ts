import type { api } from '@skating/convex/api';
import type { FunctionReturnType } from 'convex/server';

/** What the server says of a link. */
export type LinkCheck = FunctionReturnType<typeof api.lakeCamsAsks.checkLink>;

/** **Every word somebody suggesting a lake camera reads** (boards 4.1 to 4.3). */

export const SUGGEST = {
  section: 'Lake cams',
  none: 'We don’t know of a camera on this lake.',
  first: 'Know a camera here?',
  another: 'Know another one?',
  link: 'Link to it',
  where: 'Where is it?',
  whereHelp:
    'On the map, drag the pin to the camera, then turn it the way it looks. Not sure? Leave it, and we’ll work it out.',
  know: 'Anything we should know?',
  knowExample: 'It’s on the library roof',
  cancel: 'Cancel',
  close: 'Close',
  send: 'Send it in',
  show: 'Show me',
  showMap: 'Show the map',
  turnTip: 'Drag to turn',
  pin: 'Where the camera is',
  turn: 'Which way it looks',
  keys: 'Arrow keys move it, with Shift for further.',
  looking: 'Taking a look',
  noLink: 'We need a link to it.',
  sent: 'Thanks. We’ll take a look, and let you know.',
  notSent: 'That didn’t send. Try again in a minute.',
} as const;

const LOOKS: Readonly<Record<Extract<LinkCheck, { did: 'new' }>['looks'], string>> = {
  plays: 'It’s live, and it can play right here.',
  link_only: 'It’s live. It can’t play here, so we’d link to it.',
  not_live: 'It isn’t live right now. If it usually is, send it in.',
  youtube: 'That’s on YouTube. We’ll take a look.',
  page: 'We’ll take a look at it.',
};

/** What we can say about a link, under it. */
export function linkWords(told: LinkCheck): string {
  switch (told.did) {
    case 'not_a_link':
      return 'That doesn’t look like a web address.';
    case 'known':
      return 'Thanks, we already know about this one.';
    case 'have_it': {
      const where = told.otherLake === null ? '' : ` on ${told.otherLake}`;
      const off = {
        comes_back: ' It’s off right now, and it comes back by itself.',
        said_off: ' It’s off right now.',
      };
      return `We have this one${where}.${told.off === null ? '' : off[told.off]}`;
    }
    case 'new':
      return LOOKS[told.looks];
  }
}
