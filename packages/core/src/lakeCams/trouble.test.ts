import { describe, expect, test } from 'vitest';
import {
  CERTIFICATE_WARN_MS,
  DARK_AFTER_FAILURES,
  DARK_AFTER_MS,
  PICTURE_LAST_MS,
  SIZE_CHANGED_FOR_MS,
} from './settings';
import { type StillLook, stillTroubles, worthARetry } from './trouble';
import { LOOK_FAILURES } from './vocabulary';

const NOW = Date.UTC(2027, 0, 1);
const look = (extra: Partial<StillLook> = {}) =>
  stillTroubles({ now: NOW, failuresInARow: 0, unchangedSince: NOW - 60_000, ...extra });

describe('a look that got a picture', () => {
  test('ends what a picture ends', () => {
    expect(look()).toEqual({
      dark: false,
      tiny_file: false,
      stuck: false,
      size_changed: false,
      address_moved: false,
      certificate: false,
    });
  });

  test('is stuck by its own pace, or by six hours before one is learned', () => {
    const unchangedSince = NOW - PICTURE_LAST_MS;
    expect(look({ unchangedSince }).stuck).toBe(true);
    expect(look({ unchangedSince, isNew: true }).stuck).toBe(false);
    expect(look({ unchangedSince: unchangedSince + 1 }).stuck).toBe(false);
    expect(look({ unchangedSince, usualIntervalMs: PICTURE_LAST_MS }).stuck).toBe(false);
    expect(look({ unchangedSince: NOW - 3_600_000, usualIntervalMs: 120_000 }).stuck).toBe(true);
  });

  test('a new size is trouble for a day, then it is just its size', () => {
    expect(look({ sizeChanged: true }).size_changed).toBe(true);
    expect(look({ sizeChangedAt: NOW - SIZE_CHANGED_FOR_MS + 1 }).size_changed).toBe(true);
    expect(look({ sizeChangedAt: NOW - SIZE_CHANGED_FOR_MS }).size_changed).toBe(false);
  });

  test('an address that moved, and a certificate about to lapse', () => {
    expect(look({ moved: true }).address_moved).toBe(true);
    expect(look({ certificateEndsAt: NOW + CERTIFICATE_WARN_MS }).certificate).toBe(false);
    expect(look({ certificateEndsAt: NOW + CERTIFICATE_WARN_MS - 1 }).certificate).toBe(true);
  });
});

describe('a look that got none', () => {
  test('is dark only after a few in a row, and says nothing of the rest', () => {
    const failed = (failuresInARow: number) => look({ failure: 'timed_out', failuresInARow });
    expect(failed(DARK_AFTER_FAILURES - 1)).toEqual({ dark: false });
    expect(failed(DARK_AFTER_FAILURES)).toEqual({ dark: true });
  });

  test('isn’t dark while it gave a picture not long ago, however many looks failed', () => {
    const failed = (ago?: number) =>
      look({
        failure: 'not_a_picture',
        failuresInARow: 20,
        ...(ago !== undefined ? { lastPictureAt: NOW - ago } : {}),
      }).dark;
    expect(failed(DARK_AFTER_MS - 1)).toBe(false);
    expect(failed(DARK_AFTER_MS)).toBe(true);
    expect(failed()).toBe(true);
  });

  test('is tried again only where a bad moment may be why', () => {
    expect(LOOK_FAILURES.filter((why) => worthARetry(why))).toEqual([
      'no_answer',
      'timed_out',
      'not_a_picture',
      'cut_off',
      'tiny_file',
    ]);
    expect([500, 503, 408, 404, 403, 429].map((s) => worthARetry('refused', s))).toEqual([
      true,
      true,
      true,
      false,
      false,
      false,
    ]);
    expect(worthARetry('turned_away', 503)).toBe(false);
  });

  test('a tiny file and a bad certificate are troubles of their own at once', () => {
    expect(look({ failure: 'tiny_file', failuresInARow: 1 })).toEqual({
      dark: false,
      tiny_file: true,
    });
    expect(look({ failure: 'certificate', failuresInARow: 1 })).toEqual({
      dark: false,
      certificate: true,
    });
  });
});
