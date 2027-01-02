import { describe, expect, it } from 'vitest';
import { BOARD_NOON } from '@/test/boardNow';
import { camera, DAY, HOUR, LINKED, LIVE, MINUTE, ROAD, STILL } from './camFixtures';
import {
  agoWords,
  backWhen,
  creditWords,
  goingWords,
  ONE_VIEW,
  offWords,
  oldPictureWords,
  pictureAlt,
  pictureWhen,
  siteOf,
  timeWords,
  whereWords,
} from './camWords';
import type { CamShowing } from './useLakeCams';

const NOW = BOARD_NOON;
const picture = (ago: number, age: 'fresh' | 'last' | 'old'): CamShowing<'picture'> => ({
  as: 'picture',
  url: 'x',
  changedAt: NOW - ago,
  age,
});

describe('how old a picture is', () => {
  it('counts the whole minutes, hours and days gone by', () => {
    for (const [ago, words] of [
      [0, 'just now'],
      [MINUTE - 1, 'just now'],
      [MINUTE, '1 min ago'],
      [59 * MINUTE + 59_000, '59 min ago'],
      [HOUR, '1 hour ago'],
      [23 * HOUR, '23 hours ago'],
      [DAY, '1 day ago'],
      [2 * DAY, '2 days ago'],
    ] as const) {
      expect(agoWords(NOW - ago, NOW)).toBe(words);
    }
  });

  it('says a clock running ahead is now, not the future', () => {
    expect(agoWords(NOW + 5 * MINUTE, NOW)).toBe('just now');
  });

  it('an earlier picture’s day comes first, and one on its way is said to be', () => {
    expect(backWhen(NOW - 3 * HOUR, NOW)).toBe('Earlier today, 9:00 AM');
    expect(backWhen(NOW - 20 * HOUR, NOW)).toBe('Yesterday, 4:00 PM');
    expect(goingWords(NOW - 20 * HOUR, NOW, true)).toBe('Getting yesterday 4:00 PM');
    expect(goingWords(NOW - 3 * HOUR, NOW, false)).toBe('Go to 9:00 AM');
  });

  it('names the day once it isn’t today', () => {
    expect(timeWords(NOW - 2 * HOUR, NOW)).toBe('10:00 AM');
    expect(timeWords(NOW - 15 * HOUR, NOW)).toBe('yesterday 9:00 PM');
    expect(timeWords(NOW - 2 * DAY, NOW)).toBe('Thursday 12:00 PM');
  });

  it('calls it the last picture from the moment it may be', () => {
    expect(pictureWhen(picture(HOUR, 'fresh'), NOW)).toBe('Picture changed 11:00 AM');
    expect(pictureWhen(picture(7 * HOUR, 'last'), NOW)).toBe('Last picture, 5:00 AM');
    expect(pictureAlt('Shaker Landing', picture(7 * HOUR, 'last'), NOW)).toBe(
      'The view from Shaker Landing. Last picture, 5:00 AM, 7 hours ago.',
    );
  });

  it('says the camera may be off, and past a day that the lake may have changed', () => {
    expect(oldPictureWords(picture(HOUR, 'fresh'), NOW)).toBeNull();
    expect(oldPictureWords(picture(7 * HOUR, 'last'), NOW)).toMatch(/may be off.*last picture/);
    expect(oldPictureWords(picture(27 * HOUR, 'old'), NOW)).toMatch(/a day old.*may have changed/);
    expect(oldPictureWords(picture(50 * HOUR, 'old'), NOW)).toMatch(/two days old/);
  });
});

describe('a camera that’s off', () => {
  it('says when it was last seen, by its day', () => {
    const off = (ago: number) => offWords({ as: 'off', lastSeenAt: NOW - ago }, NOW, true).off;
    expect(off(HOUR)).toBe('This camera is off. Last seen today.');
    expect(off(DAY)).toBe('This camera is off. Last seen yesterday.');
    expect(off(19 * DAY)).toBe('This camera is off. Last seen December 28.');
    expect(off(400 * DAY)).toBe('This camera is off. Last seen December 12, 2025.');
  });

  it('says so of one nobody has seen working', () => {
    expect(offWords({ as: 'off', lastSeenAt: null }, NOW, true).off).toMatch(
      /haven’t seen it working/,
    );
  });

  it('says of one just added that it’s new, and never that it’s off or doesn’t work', () => {
    const { off, next } = offWords(
      { as: 'off', lastSeenAt: null, newUntil: NOW + HOUR },
      NOW,
      true,
    );
    expect(off).toBe('We’ve just added this one.');
    expect(next).toBe('Its picture shows up once we can tell how fresh it is.');
  });

  it('says we keep checking only of one we do check', () => {
    for (const lastSeenAt of [null, NOW - 19 * DAY]) {
      const { off, next } = offWords({ as: 'off', lastSeenAt }, NOW, false);
      expect(off).toMatch(lastSeenAt === null ? /is off\.$/ : /Last seen December 28\.$/);
      expect(next).toMatch(/can’t check this one/);
      expect(next).not.toMatch(/keep checking|by itself|show here/);
      expect(offWords({ as: 'off', lastSeenAt }, NOW, true).next).toMatch(/keep checking/);
    }
  });
});

describe('whose it is', () => {
  it('names the site without its www', () => {
    expect(siteOf('https://www.lakemoreyresort.com/webcam?x=1')).toBe('lakemoreyresort.com');
  });

  it('leaves the owner out where the name already says it, or the line beside it does', () => {
    expect(whereWords(STILL)).toBe('Enfield, NH');
    expect(whereWords(LIVE)).toBe('Enfield, NH · from North Dock Marina');
    expect(whereWords(LIVE, false)).toBe('Enfield, NH');
    expect(whereWords({ ...LIVE, place: null })).toBe('From North Dock Marina');
    expect(whereWords({ ...LINKED, place: null })).toBeNull();
  });

  it('gives a credit its terms ask for, unless it’s been given already', () => {
    expect(creditWords(ROAD)).toBe(ROAD.credit);
    expect(creditWords(STILL)).toBeNull();
    expect(creditWords(LIVE)).toBeNull();
    expect(creditWords(camera({ ownerName: null, credit: 'Shaker Landing' }))).toBeNull();
    expect(creditWords(camera({ ownerName: null, credit: 'Photo: A. Person' }))).toBe(
      'Photo: A. Person',
    );
  });
});

it('no words of ours say the ice is anything (D3)', () => {
  const all = [
    ONE_VIEW,
    ...[7, 27, 50].map((h) => oldPictureWords(picture(h * HOUR, h > 24 ? 'old' : 'last'), NOW)),
    ...[true, false].flatMap((checked) =>
      [null, NOW].flatMap((lastSeenAt) =>
        Object.values(offWords({ as: 'off', lastSeenAt }, NOW, checked)),
      ),
    ),
  ].join(' ');
  expect(all).not.toMatch(/\b(safe|safely|skateable|skatable|good to go|solid|clear)\b/i);
  expect(ONE_VIEW).toMatch(/can’t show how thick/);
});
