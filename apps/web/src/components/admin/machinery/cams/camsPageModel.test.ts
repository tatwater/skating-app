import { YOUTUBE_SEARCHES_A_DAY } from '@skating/core';
import { describe, expect, it } from 'vitest';

import { CAM_VIEW, staffCam } from '../../cams/camFixtures';
import type { StaffCam } from '../../cams/camTypes';
import {
  CAMS,
  DOWN,
  FLAGGED,
  LATE,
  LINK,
  LIVE,
  listOf,
  NEW,
  NOW,
  OFF,
  SHOWING,
  UNCLEAR,
  ZONE,
} from './camsPageFixtures';
import {
  camFigures,
  camLine,
  camState,
  checkedWords,
  figuresOf,
  healthMarks,
  matterWords,
  noTroubleWords,
  opensRank,
  ordinal,
  spellLine,
  typeWords,
} from './camsPageModel';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const figures = (cams: readonly StaffCam[], at = NOW, searches = 17) =>
  figuresOf(listOf(cams, { youTubeSearchesToday: searches }), YOUTUBE_SEARCHES_A_DAY, at);
const pictureAged = (ms: number, rest: Partial<StaffCam> = {}): StaffCam => ({
  ...SHOWING,
  shows: { as: 'picture', url: CAM_VIEW, changedAt: NOW - ms, age: 'fresh' },
  ...rest,
});

/** Its first picture is here, and has no age yet. */
const ADDED: StaffCam = {
  ...OFF,
  lastSeenAt: null,
  shows: { as: 'off', lastSeenAt: null, newUntil: NOW + HOUR },
};

describe('across the top', () => {
  it('counts each out of the cameras we may show, and links apart', () => {
    const f = figures(CAMS);
    // Six may play: four pictures (one off) and two streams (one off). Links, hidden ones don't count.
    expect(f.showing).toEqual({ value: '4 / 6', sub: '2 more are links' });
    expect(f.live).toEqual({ value: '1 / 2', sub: '1 not live now', tone: 'warn' });
    expect(f.pictures).toEqual({
      value: '2 / 4',
      unit: 'fresh',
      sub: '1 hasn’t changed in 8 h',
      tone: 'warn',
    });
    expect(f.off).toEqual({ value: '2', sub: '2 seen working before' });
    expect(f.searches).toEqual({ value: '17', unit: 'searches', sub: 'Of 80 in any 24 hours' });
  });

  it('never counts a link staff took off as one that might play', () => {
    const off = { ...LINK, shows: OFF.shows };
    expect(figures([SHOWING, off]).showing.value).toBe('1 / 1');
  });

  it('is quiet when nothing is wrong', () => {
    const f = figures([SHOWING, LIVE], NOW, 1);
    expect(f.showing.sub).toBe('None are only links');
    expect(f.live).toEqual({ value: '1 / 1', sub: 'None are off' });
    expect(f.pictures).toEqual({ value: '1 / 1', unit: 'fresh', sub: 'None are old or off' });
    expect(f.off).toEqual({ value: '0', sub: '0 seen working before' });
    expect(f.searches.unit).toBe('search');
    expect(figures([LINK]).showing.sub).toBe('1 more is a link');
  });

  it('says how many pictures are off when none are old, and how long the worst has waited', () => {
    expect(figures([SHOWING, OFF]).pictures.sub).toBe('1 off');
    const added = figures([SHOWING, ADDED]);
    expect(added.pictures).toMatchObject({ value: '1 / 2', sub: '1 just added' });
    expect(added.off.value).toBe('0');
    expect(figures([SHOWING, ADDED, OFF]).pictures.sub).toBe('1 off, 1 just added');
    const two = figures([pictureAged(7 * HOUR), pictureAged(30 * HOUR)]);
    // The least either has gone without: true of both.
    expect(two.pictures.sub).toBe('2 haven’t changed in 7 h');
  });

  it('turns amber when YouTube’s searches are spent', () => {
    expect(figures([], NOW, YOUTUBE_SEARCHES_A_DAY - 1).searches.tone).toBeUndefined();
    expect(figures([], NOW, YOUTUBE_SEARCHES_A_DAY).searches.tone).toBe('warn');
  });

  it('ages on a page left open', () => {
    const later = NOW + 73 * HOUR;
    expect(figures([SHOWING, LIVE], later).showing.value).toBe('0 / 2');
    expect(figures([SHOWING, LIVE], later).off.value).toBe('2');
  });
});

describe('a camera’s row', () => {
  const when = (cam: StaffCam, at = NOW) => camLine(cam, at, ZONE).when;
  it('says what and where it is, its opens, and how old what it shows is', () => {
    expect(camLine(LATE, NOW, ZONE)).toEqual({
      tone: 'warn',
      sub: 'Picture · Lake Champlain · 212 opens',
      when: '8 h',
    });
    expect(camLine(SHOWING, NOW, ZONE).tone).toBe('quiet');
    expect(camLine(LIVE, NOW, ZONE)).toMatchObject({ tone: 'quiet', when: 'live' });
    expect(camLine(OFF, NOW, ZONE)).toEqual({
      tone: 'hollow',
      sub: 'Off · Schoodic Lake · 1 open',
      when: '23 Jun',
    });
    expect(when(UNCLEAR)).toBe('5 h');
    expect(when(LINK)).toBe('');
    expect(camLine(DOWN, NOW, ZONE).sub).toBe('Link · Rich Lake · 8 opens');
    expect(camLine(NEW, NOW, ZONE)).toMatchObject({
      sub: 'Picture · On no lake yet · 0 opens',
      when: 'not shown',
    });
    expect(when({ ...OFF, shows: { as: 'off', lastSeenAt: null } })).toBe('never seen');
    expect(when({ ...OFF, shows: { as: 'off', lastSeenAt: NOW - 400 * DAY } })).toBe('27 Nov 2025');
  });

  it('calls a stream we last saw live hours ago off, on a page left open', () => {
    expect(camLine(LIVE, NOW + 4 * HOUR, ZONE)).toMatchObject({ tone: 'hollow', when: '4 h' });
  });
});

describe('a camera just added', () => {
  it('is new until its picture has an age, and then it’s off', () => {
    expect(camLine(ADDED, NOW, ZONE)).toMatchObject({
      sub: 'New · Schoodic Lake · 1 open',
      when: 'no age yet',
    });
    const quiet = { ...ADDED, needsALook: false, troubles: [], pace: 'unknown' as const };
    expect(camState(quiet, NOW).word).toBe('New');
    expect(camFigures(ADDED, NOW, ZONE).last).toMatchObject({ value: '—', sub: 'No age yet' });
    expect(camState(quiet, NOW + HOUR).word).toBe('Off');
  });
});

describe('the word beside its name', () => {
  const word = (cam: StaffCam) => camState(cam, NOW).word;
  it('puts a flag first, and never calls one that’s down late', () => {
    expect(CAMS.map(word)).toEqual([
      'Late',
      'Needs a look',
      'Flagged',
      'Showing',
      'Live',
      'Link',
      'Off',
      'Taken down',
      'Not shown',
    ]);
    const hidden = { ...LATE.camera, hidden: { byUserId: 'x', at: 0, reason: 'shows_a_home' } };
    expect(word({ ...LATE, camera: hidden as never })).toBe('Hidden');
    expect(word({ ...FLAGGED, camera: hidden as never })).toBe('Flagged');
  });
});

describe('what’s the matter', () => {
  const matter = (cam: StaffCam, at = NOW) => matterWords(cam, at, ZONE).join(' ');
  it('says what a late picture’s server does, what skaters see, and what comes next', () => {
    expect(matter(LATE)).toBe(
      'Its server answers, but it keeps sending the same picture. Skaters see it in amber. It turns red tomorrow at 04:20, and comes off on 4 Jan at 04:20.',
    );
    expect(matter({ ...pictureAged(HOUR, { pace: 'late' }), troubles: [] })).toBe(
      'Its picture is late by its own clock. Skaters see it with its age. If nothing new comes, it turns red tomorrow at 11:20, and comes off on 4 Jan at 11:20.',
    );
    expect(matter(pictureAged(71 * HOUR))).toBe(
      'Skaters see it in red. It comes off today at 13:20.',
    );
  });

  it('says nothing of a picture that’s as it should be, or of trouble that’s over', () => {
    expect(matter(SHOWING)).toBe('');
    expect(
      matter({
        ...SHOWING,
        troubles: [{ trouble: 'dark', startedAt: NOW - DAY, endedAt: NOW - HOUR }],
      }),
    ).toBe('');
  });

  it('says so of one we may show and can’t look at', () => {
    const stuck = staffCam({}, { canCheck: false, needsALook: true, shows: { as: 'hidden' } });
    expect(matter(stuck)).toContain('have no way to look at it yet');
    // A flag is said on its own, so it isn't mistaken for this.
    expect(matter({ ...stuck, openFlags: 1 })).toBe('');
  });

  it('says where a moved address went, and the day a certificate ends', () => {
    const open = (
      trouble: StaffCam['troubles'][number]['trouble'],
      rest: Partial<StaffCam> = {},
    ) => {
      const cam = { ...SHOWING, troubles: [{ trouble, startedAt: NOW - HOUR }], ...rest };
      return matterWords(cam, NOW, ZONE)[0];
    };
    expect(open('address_moved', { movedTo: 'https://new.example.com/cam.jpg' })).toBe(
      'Its address now sends us to https://new.example.com/cam.jpg. Check it still shows the same view.',
    );
    expect(open('address_moved')).toContain('another one');
    const ends = Date.UTC(2027, 2, 20, 16);
    const ahead = { ...SHOWING, troubles: [{ trouble: 'certificate' as const, startedAt: ends }] };
    const at = (now: number) =>
      matterWords({ ...ahead, certificateEndsAt: ends, shows: OFF.shows }, now, ZONE)[0];
    expect(at(ends - DAY)).toBe(
      'Its site’s certificate runs out on 20 Mar 2027. Once it does, we can’t get the picture.',
    );
    expect(at(ends)).toBe(
      'Its site’s certificate ran out on 20 Mar 2027, so we can’t get the picture.',
    );
    expect(open('certificate')).toContain('runs out soon');
  });

  it('says that we’ve slowed down for a server that turns us away, why, and when we ask again', () => {
    const cam = { ...SHOWING, turnedAway: { everyMs: 6 * HOUR, asksAt: NOW + 5 * HOUR } };
    expect(matter(cam)).toBe(
      'Its server has turned us away, so we’ve slowed down and ask about every 6 hours until it sends a picture. We ask again today at 17:20, or when you press Check now.',
    );
    expect(matter({ ...cam, turnedAway: { everyMs: 6 * HOUR, asksAt: NOW - HOUR } })).toContain(
      'today at 12:20',
    );
    expect(matter({ ...cam, turnedAway: { everyMs: 6 * HOUR, asksAt: null } })).toContain(
      'sends a picture. Here, only Check now asks.',
    );
    const pace = (everyMs: number) => matter({ ...cam, turnedAway: { everyMs, asksAt: null } });
    expect(pace(20 * 60_000)).toContain('ask about every 20 minutes until');
    expect(pace(160 * 60_000)).toContain('ask about every 3 hours until');
    expect(pace(24 * HOUR)).toContain('ask about once a day until');
    expect(matter(SHOWING)).toBe('');
  });

  it('has a sentence for a stream we can’t pick out', () => {
    expect(matter(UNCLEAR)).toContain('More than one of their streams');
  });
});

describe('its figures', () => {
  it('gives a picture camera its last picture, its pace and its uptime', () => {
    expect(camFigures(LATE, NOW, ZONE)).toEqual({
      last: { label: 'Last new picture', value: '04:20', sub: '8 h ago', tone: 'warn' },
      usually: { value: '2', unit: 'min', sub: 'From its last few' },
      // 95.7 %: rounded down, so 99.9 never reads as never down.
      up: { value: '95', unit: '%', sub: 'Last 30 days' },
    });
    const learning = camFigures(
      {
        ...SHOWING,
        usualIntervalMs: null,
        uptime: null,
        lastSeenAt: null,
        shows: { as: 'hidden' },
      },
      NOW,
      ZONE,
    );
    expect(learning).toEqual({
      last: { label: 'Last new picture', value: '—', sub: 'Not seen yet', tone: 'dim' },
      usually: { value: '—', sub: 'Still learning', tone: 'dim' },
      up: { value: '—', sub: 'Not known yet', tone: 'dim' },
    });
  });

  it('never gives a YouTube camera an uptime or a pace, even if one were sent', () => {
    const f = camFigures({ ...LIVE, uptime: 0.5, usualIntervalMs: HOUR }, NOW, ZONE);
    expect(f.up).toBeNull();
    expect(f.usually).toBeNull();
    expect(f.last?.label).toBe('Last seen working');
  });

  it('gives a link only what staff said of it', () => {
    expect(camFigures(LINK, NOW, ZONE)).toEqual({ last: null, usually: null, up: null });
    expect(camFigures({ ...LINK, lastSeenAt: NOW - 3 * DAY }, NOW, ZONE).last?.value).toBe(
      '29 Dec',
    );
  });

  it('ranks it by opens, ties sharing a place', () => {
    expect(opensRank(CAMS, SHOWING)).toBe('This week · 1st of 9');
    expect(opensRank(CAMS, LATE)).toBe('This week · 4th of 9');
    expect(opensRank([SHOWING, { ...LATE, opensThisWeek: SHOWING.opensThisWeek }], SHOWING)).toBe(
      'This week · 1st of 2',
    );
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 103, 111].map(ordinal)).toEqual([
      '1st',
      '2nd',
      '3rd',
      '4th',
      '11th',
      '12th',
      '13th',
      '21st',
      '22nd',
      '103rd',
      '111th',
    ]);
  });
});

describe('its health', () => {
  const marks = (cam: StaffCam) =>
    Object.fromEntries(
      healthMarks(cam, NOW).map((m) => [m.label, m.warn ? `!${m.value}` : m.value]),
    );
  it('reads a picture camera’s newest look, mark by mark', () => {
    expect(marks(LATE)).toEqual({
      Answers: '0.4 s',
      'Blank or black': 'no',
      Address: 'same since added',
      Certificate: 'fine',
      'Picture changes': '!not for 8 h',
      'Picture size': 'usual',
      'Flags from skaters': 'none',
    });
    expect(marks(OFF).Answers).toBe('!no answer');
    expect(marks(FLAGGED)['Flags from skaters']).toBe('!2 open');
    // News and no trouble: no mark of it.
    expect(marks({ ...LINK, saysBack: true })['Flags from skaters']).toBe('says it’s back');
    expect(camState({ ...LINK, saysBack: true }, NOW)).toEqual(camState(LINK, NOW));
    const open = (trouble: StaffCam['troubles'][number]['trouble']) => ({
      ...SHOWING,
      troubles: [{ trouble, startedAt: NOW - HOUR }],
    });
    expect(marks(open('tiny_file'))['Blank or black']).toBe('!probably');
    expect(marks(open('address_moved')).Address).toBe('!moved');
    expect(marks(open('certificate')).Certificate).toBe('!runs out soon');
    expect(marks(open('size_changed'))['Picture size']).toBe('!changed suddenly');
    expect(marks({ ...SHOWING, recent: [{ at: NOW, ok: true }] }).Answers).toBe('yes');
    expect(marks({ ...SHOWING, recent: [{ at: NOW, ok: false }] }).Answers).toBe('!no');
    const failed = (why: 'turned_away' | 'cut_off') =>
      marks({ ...SHOWING, recent: [{ at: NOW, ok: false, why }] }).Answers;
    expect([failed('turned_away'), failed('cut_off')]).toEqual(['!told us no', '!half a picture']);
    expect(
      marks({ ...SHOWING, pace: 'late', shows: { as: 'off', lastSeenAt: null } }),
    ).toMatchObject({ 'Picture changes': '!late' });
  });

  it('gives a certificate its last day, and says when it’s past', () => {
    const ends = Date.UTC(2027, 2, 20, 16);
    const cert = (cam: StaffCam, at: number) =>
      healthMarks(cam, at, ZONE).find((m) => m.label === 'Certificate');
    const known = { ...SHOWING, certificateEndsAt: ends };
    expect(cert(known, NOW)).toEqual({ label: 'Certificate', value: 'good until 20 Mar 2027' });
    const bad = { ...known, troubles: [{ trouble: 'certificate' as const, startedAt: NOW }] };
    expect(cert(bad, ends - 1)).toMatchObject({ value: 'runs out soon', warn: true });
    expect(cert(bad, ends)).toMatchObject({ value: 'ran out', warn: true });
  });

  it('says when YouTube didn’t answer', () => {
    expect(marks(LIVE)['YouTube answers']).toBe('yes');
    expect(marks({ ...LIVE, noAnswerAt: NOW - 10 * MINUTE })['YouTube answers']).toBe(
      '!no, 10 min ago',
    );
    expect(marks({ ...LIVE, visitedAt: null, lastSeenAt: null })['YouTube answers']).toBe(
      'not known yet',
    );
  });

  it('claims nothing of a camera nobody has looked at', () => {
    const unseen = { ...SHOWING, visitedAt: null, recent: [], pace: 'unknown' as const };
    expect(new Set(Object.values(marks(unseen)))).toEqual(new Set(['not known yet', 'none']));
    expect(
      marks({ ...LIVE, visitedAt: null, lastSeenAt: null, shows: { as: 'off', lastSeenAt: null } }),
    ).toEqual({
      'YouTube answers': 'not known yet',
      'Live now': 'not known yet',
      'Plays on other sites': 'not known yet',
      'Which stream is its': 'not known yet',
      'Flags from skaters': 'none',
    });
  });

  it('claims nothing from a look that’s waiting, or that got no answer', () => {
    const unseen = { ...SHOWING, recent: [], pace: 'unknown' as const };
    expect(marks(unseen)).toMatchObject({ Address: 'not known yet', Certificate: 'not known yet' });
    const failed = { ...unseen, recent: [{ at: NOW, ok: false }] };
    expect(marks(failed)['Blank or black']).toBe('not known yet');
    const stream = { ...LIVE, lastSeenAt: null, shows: OFF.shows };
    expect(marks(stream)['Plays on other sites']).toBe('yes');
    expect(marks({ ...stream, checking: true })['YouTube answers']).toBe('not known yet');
    expect(marks({ ...stream, noAnswerAt: NOW })['Plays on other sites']).toBe('not known yet');
  });

  it('reads a stream by what can go wrong with one', () => {
    expect(marks(LIVE)).toEqual({
      'YouTube answers': 'yes',
      'Live now': 'yes',
      'Plays on other sites': 'yes',
      'Which stream is its': 'clear',
      'Flags from skaters': 'none',
    });
    expect(marks(UNCLEAR)).toMatchObject({
      'Live now': 'no',
      'Which stream is its': '!more than one fits',
    });
  });

  it('has only flags for one we never check', () => {
    expect(Object.keys(marks(LINK))).toEqual(['Flags from skaters']);
  });

  it('says when it was last looked at', () => {
    expect(checkedWords(LATE, NOW, ZONE)).toBe('Checked 12:10');
    expect(checkedWords({ ...LATE, visitedAt: NOW - 2 * DAY }, NOW, ZONE)).toBe('Checked 30 Dec');
    expect(checkedWords({ ...LATE, checking: true }, NOW, ZONE)).toBe('Checking now');
    expect(checkedWords({ ...LATE, visitedAt: null }, NOW, ZONE)).toBe('Not checked yet');
    expect(checkedWords(LINK, NOW, ZONE)).toBe('Never checked by us');
  });
});

describe('its trouble', () => {
  it('says the day, when from, how long and what, in the viewer’s own clock', () => {
    const [now, dark] = LATE.troubles.map((t) => spellLine(t, NOW, ZONE));
    expect(now).toEqual({
      day: 'Today',
      from: '04:20',
      lasted: '8 h so far',
      what: 'Same picture, over and over',
      open: true,
    });
    expect(dark).toEqual({
      day: '18 Dec',
      from: '12:20',
      lasted: '21 h',
      what: 'Didn’t answer with a picture',
      open: false,
    });
  });
  it('never says a stream has never gone wrong: we can’t keep its past', () => {
    expect(noTroubleWords(LIVE)).toBe('Nothing wrong right now');
    expect(noTroubleWords(SHOWING)).toBe('Nothing has gone wrong yet');
  });
});

it('says what kind of camera it is', () => {
  const still = (from: string) =>
    typeWords({ camera: { ...SHOWING.camera, source: { kind: 'still', from } as never } });
  expect([still('address'), still('vermont_roads'), still('usgs')]).toEqual([
    'Picture from its own site',
    'Picture from Vermont’s road cameras',
    'Picture from the USGS',
  ]);
  expect([typeWords(LIVE), typeWords(LINK)]).toEqual([
    'Live video on YouTube',
    'A link to its owner’s page',
  ]);
});
