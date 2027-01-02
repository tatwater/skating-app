/**
 * Every word a camera's state is said in. A picture always says how old it is, and nothing here says,
 * or lets a picture say, anything about the ice (D3).
 */

import { calendarDaysBetween, yearIfOld } from '@skating/core';
import { clockLabel, dayInSentence, dayLabel } from '../panels/panelTime';
import type { CamShowing, LakeCamView } from './useLakeCams';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Under every camera that shows something. */
export const ONE_VIEW =
  'One view, from a distance. It can’t show how thick the ice is, or what’s out of frame.';

/** "just now", "4 min ago", "7 hours ago", "1 day ago". Whole ones gone by, never rounded up. */
export function agoWords(at: number, now: number): string {
  const ago = now - at;
  if (ago < MINUTE) return 'just now';
  if (ago < HOUR) return `${Math.floor(ago / MINUTE)} min ago`;
  const [count, unit] =
    ago < DAY ? [Math.floor(ago / HOUR), 'hour'] : [Math.floor(ago / DAY), 'day'];
  return `${count} ${unit}${count === 1 ? '' : 's'} ago`;
}

/** "12:30 PM" today, "yesterday 9:10 AM", "Thursday 9:10 AM". */
export function timeWords(at: number, now: number): string {
  const day = dayInSentence(at, now);
  return day === 'today' ? clockLabel(at) : `${day} ${clockLabel(at)}`;
}

/** The color an age is said in: amber once it's the last picture, red past a day. */
export const AGE_TONE = { fresh: '', last: 'text-warn', old: 'text-bad' } as const;

/** When the picture changed: "Picture changed 12:30 PM", "Last picture, yesterday 9:10 AM". */
export function pictureWhen(picture: CamShowing<'picture'>, now: number): string {
  const when = timeWords(picture.changedAt, now);
  return picture.age === 'fresh' ? `Picture changed ${when}` : `Last picture, ${when}`;
}

/** When an earlier picture is from, as its bar says it: "Earlier today, 4:00 PM", "Yesterday, 4:00 PM". */
export function backWhen(at: number, now: number): string {
  const day = dayLabel(at, now);
  return `${day === 'Today' ? 'Earlier today' : day}, ${clockLabel(at)}`;
}

/** A stop on the day's line, as a screen reader hears it: "yesterday 4:00 PM", "Newest, 7:00 PM". */
export const stopWords = (at: number, now: number, isNewest: boolean): string =>
  isNewest ? `Newest, ${timeWords(at, now)}` : timeWords(at, now);

/** Under the slider while the picture it's on isn't up yet: its time, and that it isn't. */
export const goingWords = (at: number, now: number, getting: boolean): string =>
  `${getting ? 'Getting' : 'Go to'} ${timeWords(at, now)}`;

/** What a screen reader is told an earlier picture is. */
export const earlierAlt = (name: string, at: number, now: number): string =>
  `An earlier view from ${name}. ${backWhen(at, now)}, ${agoWords(at, now)}.`;

/** What an old picture may mean, or `null` for one that isn't. */
export function oldPictureWords(picture: CamShowing<'picture'>, now: number): string | null {
  if (picture.age === 'fresh') return null;
  if (picture.age === 'last') return 'The camera may be off. This is the last picture it sent.';
  const old = now - picture.changedAt < 2 * DAY ? 'a day' : 'two days';
  return `The camera may be off. This picture is ${old} old, and the lake may have changed.`;
}

/** What a screen reader is told a picture is: whose it is, and how old. */
export const pictureAlt = (name: string, picture: CamShowing<'picture'>, now: number): string =>
  `The view from ${name}. ${pictureWhen(picture, now)}, ${agoWords(picture.changedAt, now)}.`;

/** "December 28", with the year once it could be read as this winter's; "today", "yesterday". */
function lastSeenDay(at: number, now: number): string {
  const days = calendarDaysBetween(at, now);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  const options = { month: 'long', day: 'numeric', ...yearIfOld(at, now) } as const;
  return new Intl.DateTimeFormat('en-US', options).format(at);
}

/**
 * A camera that's off: that it is, and that we're still looking, unless it's one we never check: a link, a
 * picture its site rules out, a stream we have no words for.
 * One just added is said to be that, and never off.
 */
export function offWords(
  { lastSeenAt, newUntil }: CamShowing<'off'>,
  now: number,
  checked: LakeCamView['checked'],
): { off: string; next: string } {
  if (!checked) {
    return {
      off:
        lastSeenAt === null
          ? 'This camera is off.'
          : `This camera is off. Last seen ${lastSeenDay(lastSeenAt, now)}.`,
      next: 'We can’t check this one ourselves. If it’s back on, let us know.',
    };
  }
  // Not off as far as we know: its first picture is here, and could be years old.
  if (newUntil !== undefined) {
    return {
      off: 'We’ve just added this one.',
      next: 'Its picture shows up once we can tell how fresh it is.',
    };
  }
  return lastSeenAt === null
    ? {
        off: 'This camera is off. We haven’t seen it working yet.',
        next: 'We know about it and keep checking. If it starts up, it’ll show here.',
      }
    : {
        off: `This camera is off. Last seen ${lastSeenDay(lastSeenAt, now)}.`,
        next: 'We know about it and keep checking. It comes back here by itself.',
      };
}

/** The one word for it, where there's room for no more: one just added isn't off. */
export const offWord = ({ newUntil }: CamShowing<'off'>): 'Off' | 'New' =>
  newUntil === undefined ? 'Off' : 'New';

/** "lakemoreyresort.com": whose site a link goes to. */
export const siteOf = (url: string): string => new URL(url).hostname.replace(/^www\./, '');

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** "Fairlee, VT · from Ferry Dock Marina", the owner left out where the name already says them. */
export function whereWords(cam: LakeCamView, sayOwner = true): string | null {
  const owner = cam.ownerName;
  const from = sayOwner && owner !== null && !same(owner, cam.name) ? `from ${owner}` : null;
  const parts = [cam.place, cam.place === null ? from?.replace(/^f/, 'F') : from];
  return parts.filter((part) => part != null).join(' · ') || null;
}

/** The credit its terms ask for, unless the lines above it already give it. */
export function creditWords({ credit, ownerName, name }: LakeCamView): string | null {
  if (credit === null) return null;
  const said = [name, ...(ownerName === null ? [] : [ownerName, `${ownerName}, on YouTube`])];
  return said.some((words) => same(words, credit)) ? null : credit;
}
