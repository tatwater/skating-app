import { describe, expect, it } from 'vitest';
import {
  FAIL_STREAK_RED,
  failStreakOf,
  HEALTH_WORD_TONE,
  HEALTH_WORDS,
  healthCounts,
  healthState,
  healthVerdict,
  RETRIED_WINDOW_MS,
  worseHealth,
} from './healthState';

describe('the state rule’s vocabulary (D356)', () => {
  it('gives every word one tone, red words ranked ahead of amber ahead of the rest', () => {
    expect(Object.keys(HEALTH_WORD_TONE).sort()).toEqual([...HEALTH_WORDS].sort());
    const tones = HEALTH_WORDS.map((w) => HEALTH_WORD_TONE[w]);
    const lastRed = tones.lastIndexOf('red');
    const firstAmber = tones.indexOf('amber');
    const lastAmber = tones.lastIndexOf('amber');
    expect(lastRed).toBeLessThan(firstAmber);
    expect(tones.slice(lastAmber + 1)).not.toContain('red');
    expect(FAIL_STREAK_RED).toBe(3);
    expect(RETRIED_WINDOW_MS).toBe(86_400_000);
  });

  it('reads a stored streak, and derives one for a row from before the widen', () => {
    expect(failStreakOf({ failStreak: 4, lastOutcome: 'ok' })).toBe(4);
    expect(failStreakOf({ failStreak: 0, lastOutcome: 'failed' })).toBe(0);
    expect(failStreakOf({ failStreak: -2 })).toBe(0);
    expect(failStreakOf({ failStreak: 2.7 })).toBe(2);
    expect(failStreakOf({ failStreak: Number.NaN, lastOutcome: 'killed' })).toBe(1);
    expect(failStreakOf({ lastOutcome: 'failed' })).toBe(1);
    expect(failStreakOf({ lastOutcome: 'killed' })).toBe(1);
    expect(failStreakOf({ lastOutcome: 'worked' })).toBe(0);
    expect(failStreakOf({})).toBe(0);
  });

  it('ranks the worse of two verdicts and counts the callouts', () => {
    const late = healthVerdict('late');
    const parked = healthVerdict('parked');
    expect(parked).toEqual({ word: 'parked', tone: 'red' });
    expect(worseHealth(late, parked)).toBe(parked);
    expect(worseHealth(parked, late)).toBe(parked);
    expect(worseHealth(late, late)).toBe(late);
    expect(
      healthCounts(
        (['stalled', 'failed', 'late', 'retried', 'ok', 'running', 'notRecorded'] as const).map(
          healthVerdict,
        ),
      ),
    ).toEqual({ needsHand: 2, retrying: 2 });
  });

  it('refuses to answer until the rule is built (the seam)', () => {
    expect(() =>
      healthState(
        {
          liveness: { state: 'never' },
          lastRun: null,
          facts: { failStreak: 0, lastFailedAt: null, parked: 0, failing: 0 },
        },
        0,
      ),
    ).toThrow(/not built/);
  });
});
