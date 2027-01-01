import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { cameraPace, cameraUptime, usualIntervalMs, withChange } from './pace';
import { MAX_KEPT_CHANGES } from './settings';

const MIN = 60_000;
const NOW = Date.UTC(2027, 0, 1, 17);
const every = (ms: number, n: number) => Array.from({ length: n }, (_, i) => NOW - (n - i) * ms);

describe('a camera’s own pace', () => {
  it('is the median gap, so one night off doesn’t move it', () => {
    expect(usualIntervalMs(every(5 * MIN, 3))).toBeNull();
    expect(usualIntervalMs(every(5 * MIN, 6))).toBe(5 * MIN);
    expect(usualIntervalMs([NOW - 900 * MIN, ...every(5 * MIN, 6)])).toBe(5 * MIN);
    expect(usualIntervalMs([0, 10, 30, 60, 100])).toBe(25);
  });
  it('calls each camera late by its own clock, with a floor for how often we look', () => {
    expect(cameraPace(NOW - 20 * MIN, 2 * MIN, NOW)).toBe('on_pace');
    expect(cameraPace(NOW - 31 * MIN, 2 * MIN, NOW)).toBe('late');
    expect(cameraPace(NOW - 170 * MIN, 60 * MIN, NOW)).toBe('on_pace');
    expect(cameraPace(NOW - 181 * MIN, 60 * MIN, NOW)).toBe('late');
  });
  it('doesn’t say until it knows', () => {
    expect(cameraPace(undefined, MIN, NOW)).toBe('unknown');
    expect(cameraPace(NOW, null, NOW)).toBe('unknown');
    expect(cameraPace(NOW, undefined, NOW)).toBe('unknown');
    expect(cameraPace(NOW, Number.NaN, NOW)).toBe('unknown');
  });
  it('keeps the newest changes, in order, and only times that move forward', () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: 1_000 }), { maxLength: 60 }), (times) => {
        const kept = times.reduce<number[]>(withChange, []);
        expect(kept.length).toBeLessThanOrEqual(MAX_KEPT_CHANGES);
        expect(kept).toEqual([...new Set(kept)].sort((a, b) => a - b));
      }),
    );
    expect(withChange([1], Number.NaN)).toEqual([1]);
  });
});

describe('cameraUptime', () => {
  const DAY = 24 * 60 * MIN;
  const still = { kind: 'still' as const, createdAt: NOW - 100 * DAY };
  it('is never given for YouTube, nor for a link', () => {
    for (const kind of ['youtube', 'link'] as const) {
      expect(cameraUptime({ ...still, kind }, [], NOW)).toBeNull();
    }
  });
  it('is the share of the last 30 days a picture camera wasn’t dark', () => {
    expect(cameraUptime(still, [], NOW)).toBe(1);
    expect(cameraUptime(still, [{ startedAt: NOW - 3 * DAY }], NOW)).toBeCloseTo(0.9);
    expect(
      cameraUptime(still, [{ startedAt: NOW - 60 * DAY, endedAt: NOW - 27 * DAY }], NOW),
    ).toBeCloseTo(0.9);
  });
  it('counts overlapping spells once, ignores older ones, and starts when the camera was added', () => {
    const spells = [
      { startedAt: NOW - 2 * DAY, endedAt: NOW - DAY },
      { startedAt: NOW - 3 * DAY, endedAt: NOW },
      { startedAt: NOW - 60 * DAY, endedAt: NOW - 50 * DAY },
    ];
    expect(cameraUptime(still, spells, NOW)).toBeCloseTo(0.9);
    expect(cameraUptime({ ...still, createdAt: NOW - 6 * DAY }, spells, NOW)).toBeCloseTo(0.5);
    expect(cameraUptime({ ...still, createdAt: NOW }, [], NOW)).toBeNull();
  });
});
