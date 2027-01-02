import type { api } from '@skating/convex/api';
import {
  type CameraKind,
  type CameraShows,
  type CameraTrouble,
  cameraShowsNow,
  type LookFailure,
  PICTURE_GONE_MS,
  PICTURE_OLD_MS,
} from '@skating/core';
import type { FunctionReturnType } from 'convex/server';

import type { StatusDotTone } from '@/components/kit/status-dot';
import { plural, shortAge } from '@/lib/ages';
import type { StaffCam, StaffCamRow } from '../../cams/camTypes';
import { clock, dayMonth, dayMonthYear, sameDay } from '../../shell/timeWords';

/**
 * What Machinery's Lake cams page says of each camera, and across all of them. Pure, with its words.
 *
 * Every `at` is `useCameraClock`'s, so a page left open ages its pictures as the lake's page does. Ages
 * and lateness are the picture's; nothing here says anything of the ice.
 */

export type CamsList = FunctionReturnType<typeof api.lakeCamsStaff.list>;
export type Spell = StaffCam['troubles'][number];
type Figure = {
  value: string;
  unit?: string;
  sub: string;
  tone?: 'warn' | 'dim';
};

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const YEAR = 365 * 24 * HOUR;

// ── Across the top ──────────────────────────────────────────────────────────────────────────────

export type CamsFigures = Record<'showing' | 'live' | 'pictures' | 'off' | 'searches', Figure>;

/** A camera skaters may be shown itself, rather than a link to its owner's page. */
const plays = ({ kind, shows }: Pick<StaffCamRow, 'kind' | 'shows'>) =>
  kind !== 'link' && (shows.as === 'picture' || shows.as === 'video' || shows.as === 'off');

/** Off only until its first picture can be dated. */
export const isNew = (shows: CameraShows) => shows.as === 'off' && shows.newUntil !== undefined;

/** The head's five figures, out of the cameras we may show. */
export function figuresOf(list: CamsList, budget: number, at: number): CamsFigures {
  const cams = list.cams.map((cam) => ({ ...cam, shows: cameraShowsNow(cam.shows, at) }));
  const playing = cams.filter(plays);
  const videos = playing.filter((c) => c.kind === 'youtube');
  const stills = playing.filter((c) => c.kind === 'still');
  const live = videos.filter((c) => c.shows.as === 'video').length;
  const shown = stills.flatMap((c) => (c.shows.as === 'picture' ? [c.shows] : []));
  const fresh = shown.filter((s) => s.age === 'fresh').length;
  const aging = shown.filter((s) => s.age !== 'fresh');
  const links = cams.filter((c) => c.shows.as === 'link').length;
  // One just added isn't off: its first picture is here, and has no age yet.
  const off = cams.flatMap((c) =>
    c.shows.as === 'off' && c.shows.newUntil === undefined ? [c.shows] : [],
  );
  const added = stills.filter((c) => isNew(c.shows)).length;
  const offStills = stills.length - shown.length - added;
  const waiting = added > 0 ? `${added} just added` : null;
  const warns = (kind: CameraKind) =>
    playing.some((c) => c.kind === kind && c.needsALook) ? ({ tone: 'warn' } as const) : {};
  return {
    showing: {
      value: `${live + shown.length} / ${playing.length}`,
      sub:
        links === 0
          ? 'None are only links'
          : `${links} more ${links === 1 ? 'is a link' : 'are links'}`,
    },
    live: {
      value: `${live} / ${videos.length}`,
      sub: live === videos.length ? 'None are off' : `${videos.length - live} not live now`,
      ...warns('youtube'),
    },
    pictures: {
      value: `${fresh} / ${stills.length}`,
      unit: 'fresh',
      sub:
        aging.length > 0
          ? `${aging.length} ${aging.length === 1 ? 'hasn’t' : 'haven’t'} changed in ${shortAge(
              at - Math.max(...aging.map((s) => s.changedAt)),
            )}${waiting === null ? '' : `, ${waiting}`}`
          : offStills + added > 0
            ? [offStills > 0 ? `${offStills} off` : null, waiting]
                .filter((part) => part !== null)
                .join(', ')
            : 'None are old or off',
      ...warns('still'),
    },
    off: {
      value: String(off.length),
      sub: `${off.filter((s) => s.lastSeenAt !== null).length} seen working before`,
    },
    searches: {
      value: String(list.youTubeSearchesToday),
      unit: list.youTubeSearchesToday === 1 ? 'search' : 'searches',
      sub: `Of ${budget} in any 24 hours`,
      ...(list.youTubeSearchesToday >= budget && { tone: 'warn' as const }),
    },
  };
}

// ── The list ────────────────────────────────────────────────────────────────────────────────────

export type CamLine = { tone: StatusDotTone; sub: string; when: string };

const KIND_WORDS: Record<CameraKind, string> = { still: 'Picture', youtube: 'Live', link: 'Link' };

/** A day it was last seen, short: "23 Jun", with its year once that isn't obvious. */
const dayOf = (then: number, at: number, timeZone?: string) =>
  at - then < YEAR ? dayMonth(then, timeZone) : dayMonthYear(then, timeZone);

/** One camera's row: how it's doing, what and where it is, and how old what it shows is. */
export function camLine(cam: StaffCamRow, at: number, timeZone?: string): CamLine {
  const shows = cameraShowsNow(cam.shows, at);
  const showing = shows.as === 'picture' || shows.as === 'video';
  const what =
    shows.as === 'off'
      ? isNew(shows)
        ? 'New'
        : 'Off'
      : shows.as === 'link'
        ? KIND_WORDS.link
        : KIND_WORDS[cam.kind];
  return {
    tone: cam.needsALook ? 'warn' : showing ? 'quiet' : 'hollow',
    sub: [
      what,
      cam.waterBodyName ?? 'On no lake yet',
      plural(cam.opensThisWeek, 'open', 'opens'),
    ].join(' · '),
    when:
      shows.as === 'picture'
        ? shortAge(at - shows.changedAt)
        : shows.as === 'video'
          ? 'live'
          : shows.as === 'hidden'
            ? 'not shown'
            : shows.as === 'link'
              ? ''
              : isNew(shows)
                ? 'no age yet'
                : shows.lastSeenAt === null
                  ? 'never seen'
                  : sameDay(shows.lastSeenAt, at, timeZone)
                    ? shortAge(at - shows.lastSeenAt)
                    : dayOf(shows.lastSeenAt, at, timeZone),
  };
}

// ── One camera ──────────────────────────────────────────────────────────────────────────────────

const openTroubles = (cam: Pick<StaffCam, 'troubles'>) =>
  cam.troubles.filter((t) => t.endedAt === undefined);
const has = (cam: Pick<StaffCam, 'troubles'>, trouble: CameraTrouble) =>
  openTroubles(cam).some((t) => t.trouble === trouble);

/** The word beside its name. */
export function camState(
  cam: StaffCam,
  at: number,
): { word: string; tone: 'warn' | 'dim' | 'default' } {
  const shows = cameraShowsNow(cam.shows, at);
  const { ownerNo, hidden } = cam.camera;
  if (cam.openFlags > 0) return { word: 'Flagged', tone: 'warn' };
  if (hidden !== undefined) return { word: 'Hidden', tone: 'dim' };
  if (ownerNo !== undefined) return { word: 'Taken down', tone: 'dim' };
  if (cam.pace === 'late') return { word: 'Late', tone: 'warn' };
  if (cam.needsALook) return { word: 'Needs a look', tone: 'warn' };
  switch (shows.as) {
    case 'picture':
      return { word: 'Showing', tone: 'default' };
    case 'video':
      return { word: 'Live', tone: 'default' };
    case 'link':
      return { word: 'Link', tone: 'default' };
    case 'off':
      return { word: isNew(shows) ? 'New' : 'Off', tone: 'dim' };
    case 'hidden':
      return { word: 'Not shown', tone: 'dim' };
  }
}

/** What's the matter, said out: what we found, and what it means to somebody looking at the camera. */
const MATTER: Readonly<Record<CameraTrouble, string>> = {
  dark: 'We ask and no picture comes back.',
  stuck: 'Its server answers, but it keeps sending the same picture.',
  tiny_file: 'The file it sends is so small that it’s probably blank or black.',
  size_changed:
    'Its picture suddenly became a different size, so somebody may have turned or swapped the camera.',
  address_moved: 'Its address now sends us to another one. Check it still shows the same view.',
  certificate: 'Its site’s certificate runs out soon. Once it does, we can’t get the picture.',
  embedding_off: 'Its owner turned off playing it on other sites, so skaters can’t see it here.',
  unclear_match:
    'More than one of their streams has its words in the title, so we can’t tell which it is.',
};

/** The same, with what we know of it: where its address went, or the day its certificate ends. */
function matterOf(cam: StaffCam, trouble: CameraTrouble, at: number, timeZone?: string): string {
  if (trouble === 'address_moved' && cam.movedTo !== null) {
    return `Its address now sends us to ${cam.movedTo}. Check it still shows the same view.`;
  }
  if (trouble === 'certificate' && cam.certificateEndsAt !== null) {
    const day = dayMonthYear(cam.certificateEndsAt, timeZone);
    return cam.certificateEndsAt <= at
      ? `Its site’s certificate ran out on ${day}, so we can’t get the picture.`
      : `Its site’s certificate runs out on ${day}. Once it does, we can’t get the picture.`;
  }
  return MATTER[trouble];
}

/** When a time still to come is: "today at 14:20", or its day. */
function whenAhead(then: number, at: number, timeZone?: string): string {
  const time = clock(then, timeZone);
  if (sameDay(then, at, timeZone)) return `today at ${time}`;
  return sameDay(then, at + 24 * HOUR, timeZone)
    ? `tomorrow at ${time}`
    : `on ${dayMonth(then, timeZone)} at ${time}`;
}

/** What skaters are told of a picture that's late, and what comes next. */
function agingWords(
  changedAt: number,
  age: 'fresh' | 'last' | 'old',
  at: number,
  timeZone?: string,
) {
  const old = `turns red ${whenAhead(changedAt + PICTURE_OLD_MS, at, timeZone)}`;
  const gone = `comes off ${whenAhead(changedAt + PICTURE_GONE_MS, at, timeZone)}`;
  if (age === 'old') return `Skaters see it in red. It ${gone}.`;
  return age === 'last'
    ? `Skaters see it in amber. It ${old}, and ${gone}.`
    : `Skaters see it with its age. If nothing new comes, it ${old}, and ${gone}.`;
}

/** "every 40 minutes", "every 3 hours", "once a day". */
function howOften(ms: number): string {
  if (ms < 2 * HOUR) return `every ${Math.round(ms / MINUTE)} minutes`;
  return ms < DAY ? `every ${Math.round(ms / HOUR)} hours` : 'once a day';
}

/** What's the matter with it now, if anything is. */
export function matterWords(cam: StaffCam, at: number, timeZone?: string): string[] {
  const shows = cameraShowsNow(cam.shows, at);
  const found = openTroubles(cam).map((t) => matterOf(cam, t.trouble, at, timeZone));
  const slowed =
    cam.turnedAway == null
      ? []
      : [
          `Its server has turned us away, so we’ve slowed down and ask about ${howOften(cam.turnedAway.everyMs)} until it sends a picture. ${
            cam.turnedAway.asksAt === null
              ? 'Here, only Check now asks.'
              : `We ask again ${whenAhead(Math.max(cam.turnedAway.asksAt, at), at, timeZone)}, or when you press Check now.`
          }`,
        ];
  const stuck =
    cam.pace === 'late' && found.length === 0 ? ['Its picture is late by its own clock.'] : [];
  const unchecked =
    cam.needsALook && !cam.canCheck && found.length === 0 && cam.openFlags === 0
      ? ['We’re allowed to show it, but have no way to look at it yet. Edit it to say how.']
      : [];
  const aging =
    shows.as === 'picture' && (cam.pace === 'late' || shows.age !== 'fresh')
      ? [agingWords(shows.changedAt, shows.age, at, timeZone)]
      : [];
  return [...found, ...slowed, ...stuck, ...unchecked, ...aging];
}

/** Where it stands by opens, among every camera. */
export function opensRank(cams: readonly StaffCamRow[], cam: StaffCamRow): string {
  const ahead = cams.filter((c) => c.opensThisWeek > cam.opensThisWeek).length;
  return `This week · ${ordinal(ahead + 1)} of ${cams.length}`;
}

export function ordinal(n: number): string {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  return `${n}${teen ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`;
}

/** An age split for a figure: "2" and "min". */
const split = (ms: number) => {
  const [value = '', unit = ''] = shortAge(ms).split(' ');
  return { value, unit };
};

/** When something happened, as a figure: its clock today, else its day. */
const momentOf = (then: number, at: number, timeZone?: string) =>
  sameDay(then, at, timeZone) ? clock(then, timeZone) : dayOf(then, at, timeZone);

export type CamFigures = {
  last: (Figure & { label: string }) | null;
  usually: Figure | null;
  /** Never for YouTube, which doesn't let us keep the history it would take. */
  up: Figure | null;
};

/** The camera's own figures: what each kind can honestly say. */
export function camFigures(cam: StaffCam, at: number, timeZone?: string): CamFigures {
  const { kind } = cam;
  const shows = cameraShowsNow(cam.shows, at);
  const seen = shows.as === 'picture' ? shows.changedAt : cam.lastSeenAt;
  const still = kind === 'still' && cam.canCheck;
  const last =
    kind === 'link' && seen === null
      ? null
      : {
          label: kind === 'still' ? 'Last new picture' : 'Last seen working',
          value: seen === null ? '—' : momentOf(seen, at, timeZone),
          sub: isNew(shows)
            ? 'No age yet'
            : seen === null
              ? 'Not seen yet'
              : `${shortAge(at - seen)} ago`,
          ...(cam.pace === 'late'
            ? { tone: 'warn' as const }
            : seen === null && { tone: 'dim' as const }),
        };
  return {
    last,
    usually: !still
      ? null
      : cam.usualIntervalMs === null
        ? { value: '—', sub: 'Still learning', tone: 'dim' }
        : { ...split(cam.usualIntervalMs), sub: 'From its last few' },
    up: !still
      ? null
      : cam.uptime === null
        ? { value: '—', sub: 'Not known yet', tone: 'dim' }
        : { value: String(Math.floor(cam.uptime * 100)), unit: '%', sub: 'Last 30 days' },
  };
}

// ── Its health ──────────────────────────────────────────────────────────────────────────────────

const FAILURE_WORDS: Readonly<Record<LookFailure, string>> = {
  no_answer: 'no answer',
  timed_out: 'too slow',
  refused: 'with an error',
  turned_away: 'told us no',
  bad_address: 'address we can’t use',
  certificate: 'certificate problem',
  too_big: 'file too big',
  not_a_picture: 'not a picture',
  cut_off: 'half a picture',
  tiny_file: 'with a tiny file',
  feed_says_off: 'feed says it’s off',
};

export type HealthMark = { label: string; value: string; warn?: boolean };

/** How it's answering, mark by mark. Nothing is claimed of a camera nobody has looked at. */
export function healthMarks(cam: StaffCam, at: number, timeZone?: string): HealthMark[] {
  const flags: HealthMark = {
    label: 'Flags from skaters',
    value: cam.openFlags > 0 ? `${cam.openFlags} open` : cam.saysBack ? 'says it’s back' : 'none',
    ...(cam.openFlags > 0 && { warn: true }),
  };
  if (!cam.canCheck) return [flags];
  // `visitedAt` is written before the visit is made, so it says nothing of what came back.
  const looked =
    cam.kind === 'youtube'
      ? cam.lastSeenAt !== null ||
        (cam.visitedAt !== null && !cam.checking && cam.noAnswerAt === null)
      : cam.recent.some((look) => look.ok);
  const mark = (label: string, trouble: CameraTrouble, wrong: string, right: string): HealthMark =>
    has(cam, trouble)
      ? { label, value: wrong, warn: true }
      : { label, value: looked ? right : 'not known yet' };
  if (cam.kind === 'youtube') {
    const live = cameraShowsNow(cam.shows, at).as === 'video';
    return [
      cam.noAnswerAt === null
        ? { label: 'YouTube answers', value: looked ? 'yes' : 'not known yet' }
        : {
            label: 'YouTube answers',
            value: `no, ${shortAge(at - cam.noAnswerAt)} ago`,
            warn: true,
          },
      { label: 'Live now', value: live ? 'yes' : looked ? 'no' : 'not known yet' },
      mark('Plays on other sites', 'embedding_off', 'turned off', 'yes'),
      mark('Which stream is its', 'unclear_match', 'more than one fits', 'clear'),
      flags,
    ];
  }
  const newest = cam.recent.at(-1);
  const answers: HealthMark =
    newest === undefined
      ? { label: 'Answers', value: 'not known yet' }
      : newest.ok
        ? {
            label: 'Answers',
            value: newest.ms === undefined ? 'yes' : `${(newest.ms / 1000).toFixed(1)} s`,
          }
        : {
            label: 'Answers',
            value: newest.why === undefined ? 'no' : FAILURE_WORDS[newest.why],
            warn: true,
          };
  const shows = cameraShowsNow(cam.shows, at);
  return [
    answers,
    mark('Blank or black', 'tiny_file', 'probably', 'no'),
    mark('Address', 'address_moved', 'moved', 'same since added'),
    mark(
      'Certificate',
      'certificate',
      cam.certificateEndsAt !== null && cam.certificateEndsAt <= at ? 'ran out' : 'runs out soon',
      cam.certificateEndsAt === null
        ? 'fine'
        : `good until ${dayMonthYear(cam.certificateEndsAt, timeZone)}`,
    ),
    cam.pace === 'late'
      ? {
          label: 'Picture changes',
          value: shows.as === 'picture' ? `not for ${shortAge(at - shows.changedAt)}` : 'late',
          warn: true,
        }
      : { label: 'Picture changes', value: cam.pace === 'on_pace' ? 'as usual' : 'not known yet' },
    mark('Picture size', 'size_changed', 'changed suddenly', 'usual'),
    flags,
  ];
}

/** Beside *Health*: when it was last looked at. */
export function checkedWords(cam: StaffCam, at: number, timeZone?: string): string {
  if (cam.checking) return 'Checking now';
  if (!cam.canCheck) return 'Never checked by us';
  if (cam.visitedAt === null) return 'Not checked yet';
  return `Checked ${momentOf(cam.visitedAt, at, timeZone)}`;
}

// ── Its trouble ─────────────────────────────────────────────────────────────────────────────────

const HAPPENED: Readonly<Record<CameraTrouble, string>> = {
  dark: 'Didn’t answer with a picture',
  stuck: 'Same picture, over and over',
  tiny_file: 'Probably blank or black',
  size_changed: 'Picture changed size',
  address_moved: 'Address moved',
  certificate: 'Certificate running out',
  embedding_off: 'Playing on other sites turned off',
  unclear_match: 'More than one stream fits',
};

export type SpellLine = { day: string; from: string; lasted: string; what: string; open: boolean };

export function spellLine(spell: Spell, at: number, timeZone?: string): SpellLine {
  const { startedAt, endedAt, trouble } = spell;
  const open = endedAt === undefined;
  return {
    day: sameDay(startedAt, at, timeZone) ? 'Today' : dayOf(startedAt, at, timeZone),
    from: clock(startedAt, timeZone),
    lasted: open ? `${shortAge(at - startedAt)} so far` : shortAge(endedAt - startedAt),
    what: HAPPENED[trouble],
    open,
  };
}

/** What stands where there's no trouble to list. */
export const noTroubleWords = (cam: StaffCam): string =>
  cam.kind === 'youtube' ? 'Nothing wrong right now' : 'Nothing has gone wrong yet';

// ── What it is ──────────────────────────────────────────────────────────────────────────────────

/** What kind of camera it is, and how we get it. */
export function typeWords({ camera: { source } }: Pick<StaffCam, 'camera'>): string {
  if (source.kind === 'youtube') return 'Live video on YouTube';
  if (source.kind === 'link') return 'A link to its owner’s page';
  switch (source.from) {
    case 'address':
      return 'Picture from its own site';
    case 'vermont_roads':
      return 'Picture from Vermont’s road cameras';
    case 'usgs':
      return 'Picture from the USGS';
  }
}
