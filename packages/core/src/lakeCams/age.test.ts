import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { cameraClock, PICTURE_AGES, pictureAge, pictureChangedAt } from './age';
import {
  CAMERA_CLOCK_SLACK_MS,
  PICTURE_GONE_MS,
  PICTURE_LAST_MS,
  PICTURE_OLD_MS,
} from './settings';

const NOW = Date.UTC(2027, 0, 1, 17);
const HOUR = 3_600_000;
const rank = (age: (typeof PICTURE_AGES)[number]) => PICTURE_AGES.indexOf(age);
/** Any clock at all: real ones, and the numbers a broken one gives. */
const anyTime = fc.oneof(
  fc.integer({ min: NOW - 30 * 24 * HOUR, max: NOW + 30 * 24 * HOUR }),
  fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 0, -1),
);

describe('pictureAge', () => {
  it('turns at six hours, a day and three days, each at the instant itself', () => {
    expect([PICTURE_LAST_MS, PICTURE_OLD_MS, PICTURE_GONE_MS].map((ms) => ms / HOUR)).toEqual([
      6, 24, 72,
    ]);
    expect(pictureAge(NOW, NOW)).toBe('fresh');
    expect(pictureAge(NOW - 6 * HOUR + 1, NOW)).toBe('fresh');
    expect(pictureAge(NOW - 6 * HOUR, NOW)).toBe('last');
    expect(pictureAge(NOW - 24 * HOUR + 1, NOW)).toBe('last');
    expect(pictureAge(NOW - 24 * HOUR, NOW)).toBe('old');
    expect(pictureAge(NOW - 72 * HOUR + 1, NOW)).toBe('old');
    expect(pictureAge(NOW - 72 * HOUR, NOW)).toBe('gone');
  });

  it('is gone when its age can’t be told: no time, a broken one, or one ahead of the clock', () => {
    for (const at of [undefined, null, Number.NaN, Infinity, -Infinity]) {
      expect(pictureAge(at, NOW)).toBe('gone');
    }
    expect(pictureAge(NOW, Number.NaN)).toBe('gone');
    expect(pictureAge(NOW + CAMERA_CLOCK_SLACK_MS, NOW)).toBe('fresh');
    expect(pictureAge(NOW + CAMERA_CLOCK_SLACK_MS + 1, NOW)).toBe('gone');
  });

  it('never reads fresher than the time shows, whatever the clocks say', () => {
    fc.assert(
      fc.property(anyTime, anyTime, (changedAt, now) => {
        const ago = now - changedAt;
        const age = pictureAge(changedAt, now);
        if (!Number.isFinite(changedAt) || !Number.isFinite(now)) expect(age).toBe('gone');
        else if (ago < -CAMERA_CLOCK_SLACK_MS) expect(age).toBe('gone');
        else if (ago >= 72 * HOUR) expect(age).toBe('gone');
        else if (ago >= 24 * HOUR) expect(age).toBe('old');
        else if (ago >= 6 * HOUR) expect(age).toBe('last');
        else expect(age).toBe('fresh');
      }),
    );
  });

  it('only ever gets older as the clock moves on', () => {
    fc.assert(
      fc.property(
        fc.nat(100 * HOUR),
        fc.nat(100 * HOUR),
        (ago, later) =>
          rank(pictureAge(NOW - ago, NOW + later)) >= rank(pictureAge(NOW - ago, NOW)),
      ),
    );
  });
});

describe('cameraClock', () => {
  it('a page’s slow clock never makes a picture younger than the server found it', () => {
    fc.assert(
      fc.property(anyTime, anyTime, anyTime, anyTime, (changedAt, clientNow, servedAt, got) => {
        fc.pre(Number.isFinite(servedAt) && Number.isFinite(changedAt) && changedAt <= servedAt);
        const shown = pictureAge(changedAt, cameraClock(clientNow, servedAt, got));
        expect(rank(shown)).toBeGreaterThanOrEqual(rank(pictureAge(changedAt, servedAt)));
      }),
    );
  });
  it('is the page’s own clock when the server’s is missing', () => {
    expect(cameraClock(NOW, Number.NaN, NOW)).toBe(NOW);
  });
  it('still ages an open page whose clock runs slow', () => {
    const slow = NOW - 24 * HOUR;
    const changedAt = NOW - 5 * HOUR;
    const shown = (open: number) => pictureAge(changedAt, cameraClock(slow + open, NOW, slow));
    expect([0, HOUR, 19 * HOUR, 67 * HOUR].map(shown)).toEqual(['fresh', 'last', 'old', 'gone']);
    // Set back while the page is open, it only stops adding.
    expect(cameraClock(slow - HOUR, NOW, slow)).toBe(NOW);
    expect(cameraClock(slow, NOW, Number.NaN)).toBe(NOW);
  });
});

describe('pictureChangedAt', () => {
  const before = { hash: 'a', seenAt: NOW - 2 * 24 * HOUR, changedAt: NOW - 50 * HOUR };

  it('has no time for the first picture, however new it looks', () => {
    expect(pictureChangedAt({ hash: 'a', now: NOW })).toBeUndefined();
    expect(
      pictureChangedAt({ previous: { hash: 'a', seenAt: NOW - HOUR }, hash: 'a', now: NOW }),
    ).toBeUndefined();
  });
  it('keeps the time of a picture that hasn’t changed, whatever its source says', () => {
    expect(pictureChangedAt({ previous: before, hash: 'a', takenAt: NOW, now: NOW })).toBe(
      before.changedAt,
    );
  });
  it('dates a changed one from the last look, not from now', () => {
    expect(pictureChangedAt({ previous: before, hash: 'b', now: NOW })).toBe(before.seenAt);
  });
  it('takes a trusted source’s own time, and drops one that can’t be true', () => {
    const takenAt = NOW - HOUR;
    expect(pictureChangedAt({ hash: 'b', takenAt, now: NOW })).toBe(takenAt);
    expect(pictureChangedAt({ previous: before, hash: 'b', takenAt, now: NOW })).toBe(takenAt);
    expect(pictureChangedAt({ hash: 'b', takenAt: NOW + HOUR, now: NOW })).toBeUndefined();
    expect(pictureChangedAt({ hash: 'b', takenAt: NOW + 1, now: NOW })).toBe(NOW);
  });
  it('is never ahead of now', () => {
    fc.assert(
      fc.property(anyTime, fc.option(anyTime, { nil: undefined }), (seenAt, takenAt) => {
        const at = pictureChangedAt({
          previous: { hash: 'a', seenAt },
          hash: 'b',
          takenAt,
          now: NOW,
        });
        expect(at === undefined || Number.isNaN(at) || at <= NOW).toBe(true);
      }),
    );
  });
});
