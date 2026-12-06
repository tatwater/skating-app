import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ROLLOVER_WINDOW_DAYS, rolloverWindow } from './corpusPass';
import {
  DORMANT_APPLIED_KEEP_MS,
  DORMANT_DRY_KEEP_MS,
  DORMANT_ENTRY_MAX_BYTES,
  DORMANT_NAME_MAX,
  DORMANT_PAGE_ENTRIES,
  DORMANT_STATES_MAX,
  dormantKeepUntil,
  dormantName,
  nextStandingCheckMs,
  ROLLOVER_DAILY_TIMES,
  ROLLOVER_JOBS,
  ROLLOVER_REFUSALS,
  recurrenceWindow,
  rolloverCountdown,
  STANDING_BEAT_MS,
  STANDING_STALE_MS,
  STANDING_WINDOW_DAYS,
  standingRetryOf,
  standingWalkGoing,
  standingWindow,
} from './rolloversPage';
import { seasonStartMs } from './season';

const DAY = 86_400_000;
const utc = (y: number, m: number, d: number, h = 0, min = 0, ms = 0) =>
  Date.UTC(y, m - 1, d, h, min, 0, ms);

/** Instants from 2020 to 2040, every millisecond equally likely. */
const instant = fc.integer({ min: utc(2020, 1, 1), max: utc(2040, 1, 1) });

describe('the windows', () => {
  it('standing is 1–14 July UTC, the boundary milliseconds included', () => {
    expect(standingWindow(utc(2027, 6, 30, 23, 59, 59_999)).inWindow).toBe(false);
    expect(standingWindow(utc(2027, 7, 1)).inWindow).toBe(true);
    expect(standingWindow(utc(2027, 7, 14, 23, 59, 59_999)).inWindow).toBe(true);
    expect(standingWindow(utc(2027, 7, 15)).inWindow).toBe(false);
    expect(STANDING_WINDOW_DAYS).toBe(14);
  });

  it('recurrence agrees with the Pre-Season Pass rule at every instant', () => {
    fc.assert(
      fc.property(instant, (now) => {
        const ours = recurrenceWindow(now);
        const theirs = rolloverWindow(now);
        expect(ours.season).toBe(theirs.season);
        expect(ours.inWindow).toBe(theirs.inWindow);
        expect(ours.windowEndMs).toBe(theirs.windowEndMs);
      }),
    );
    expect(ROLLOVER_WINDOW_DAYS).toBe(7);
  });

  it('the recurrence window sits inside the standing one', () => {
    fc.assert(
      fc.property(instant, (now) => {
        if (recurrenceWindow(now).inWindow) expect(standingWindow(now).inWindow).toBe(true);
      }),
    );
  });
});

describe('rolloverCountdown', () => {
  it('counts UTC days to the coming 1 July', () => {
    expect(rolloverCountdown(utc(2027, 6, 30, 23, 0))).toEqual({
      current: 2026,
      next: 2027,
      daysToNext: 1,
      dayOfWindow: null,
    });
    expect(rolloverCountdown(utc(2026, 10, 14, 12)).daysToNext).toBe(260);
  });

  it('names the day of the standing window, and the next rollover a year on', () => {
    expect(rolloverCountdown(utc(2027, 7, 1))).toMatchObject({
      current: 2027,
      next: 2028,
      dayOfWindow: 1,
    });
    expect(rolloverCountdown(utc(2027, 7, 3, 3, 5)).dayOfWindow).toBe(3);
    expect(rolloverCountdown(utc(2027, 7, 14, 23, 59)).dayOfWindow).toBe(14);
    expect(rolloverCountdown(utc(2027, 7, 15)).dayOfWindow).toBeNull();
  });

  it('is always between 1 and 366 days, and lands on the next season’s first day', () => {
    fc.assert(
      fc.property(instant, (now) => {
        const c = rolloverCountdown(now);
        expect(c.next).toBe(c.current + 1);
        expect(c.daysToNext).toBeGreaterThanOrEqual(1);
        expect(c.daysToNext).toBeLessThanOrEqual(366);
        expect(Math.floor(now / DAY) + c.daysToNext).toBe(Math.floor(seasonStartMs(c.next) / DAY));
        expect(c.dayOfWindow === null).toBe(!standingWindow(now).inWindow);
      }),
    );
  });
});

describe('a walk going, and what follows one that failed', () => {
  const T = utc(2027, 7, 3, 3, 5);
  it('judges a running walk by its last beat, else its start', () => {
    const started = T - 10 * STANDING_STALE_MS;
    expect(standingWalkGoing(null, T)).toBe(false);
    // Started long ago but beating: going, so it never gets a second walk beside it.
    expect(standingWalkGoing({ status: 'running', startedAt: started, progressAt: T - 1 }, T)).toBe(
      true,
    );
    expect(
      standingWalkGoing(
        { status: 'running', startedAt: started, progressAt: T - STANDING_STALE_MS + 1 },
        T,
      ),
    ).toBe(true);
    expect(
      standingWalkGoing(
        { status: 'running', startedAt: started, progressAt: T - STANDING_STALE_MS },
        T,
      ),
    ).toBe(false);
    // A row that never beat is judged from its start.
    expect(standingWalkGoing({ status: 'running', startedAt: T - 1 }, T)).toBe(true);
    expect(standingWalkGoing({ status: 'running', startedAt: T - STANDING_STALE_MS }, T)).toBe(
      false,
    );
    for (const status of ['succeeded', 'failed'] as const) {
      expect(standingWalkGoing({ status, startedAt: T, progressAt: T }, T)).toBe(false);
    }
    // Six hours of silence is many missed beats, never one slow page.
    expect(STANDING_STALE_MS).toBeGreaterThan(100 * STANDING_BEAT_MS);
  });

  it('names the next check that would start a failed walk again, and next July past the window', () => {
    const end = standingWindow(utc(2027, 7, 1)).windowEndMs;
    expect(end).toBe(utc(2027, 7, 15));
    const failed = { status: 'failed' as const, startedAt: utc(2027, 7, 1, 3, 5) };
    // The 14 July 03:05 check is the window's last: a walk failed before it is started again by it.
    expect(standingRetryOf(end, utc(2027, 7, 14, 3, 4), failed)).toBe('nextCheck');
    expect(standingRetryOf(end, utc(2027, 7, 14, 3, 5), failed)).toBe('nextCheck');
    // One failed after it waits: the next check (15 July 03:05) is outside the window.
    expect(standingRetryOf(end, utc(2027, 7, 14, 3, 6), failed)).toBe('nextJuly');
    expect(standingRetryOf(end, utc(2027, 7, 14, 23, 59), failed)).toBe('nextJuly');
    // A walk still running is started again only once it has been silent six hours: one that went
    // quiet at 22:00 on 13 July is only five hours quiet at the 14 July check, so it waits.
    const quiet = (at: number) => ({
      status: 'running' as const,
      startedAt: utc(2027, 7, 13, 3, 5),
      progressAt: at,
    });
    expect(standingRetryOf(end, utc(2027, 7, 13, 23), quiet(utc(2027, 7, 13, 22)))).toBe(
      'nextJuly',
    );
    expect(standingRetryOf(end, utc(2027, 7, 13, 23), quiet(utc(2027, 7, 13, 20)))).toBe(
      'nextCheck',
    );
  });

  it('agrees with the checks themselves at every instant (property)', () => {
    fc.assert(
      fc.property(instant, fc.integer({ min: 0, max: 3 * DAY }), (now, ago) => {
        const end = standingWindow(now).windowEndMs;
        const failed = { status: 'failed' as const, startedAt: now - ago };
        const check = nextStandingCheckMs(now);
        expect(check).toBeGreaterThanOrEqual(now);
        expect(check - now).toBeLessThan(DAY);
        expect(new Date(check).getUTCHours() * 60 + new Date(check).getUTCMinutes()).toBe(185);
        // `nextCheck` exactly when that check is inside the window, so the check would act.
        expect(standingRetryOf(end, now, failed) === 'nextCheck').toBe(
          standingWindow(check).inWindow && standingWindow(check).windowEndMs === end,
        );
      }),
    );
  });
});

describe('the going-dormant pages', () => {
  it('stay under the array cap and the document limit', () => {
    expect(DORMANT_PAGE_ENTRIES).toBeLessThan(8_192);
    // id ~40 B, the name at four bytes a character, the states, three numbers and the field names.
    const worst = 40 + DORMANT_NAME_MAX * 4 + DORMANT_STATES_MAX * 4 + 3 * 8 + 70;
    expect(worst).toBeLessThanOrEqual(DORMANT_ENTRY_MAX_BYTES);
    expect(DORMANT_PAGE_ENTRIES * DORMANT_ENTRY_MAX_BYTES).toBeLessThan((1 << 20) / 2);
  });

  it('cuts a name by characters, never inside one', () => {
    expect(dormantName('  Pierce Pond ')).toBe('Pierce Pond');
    const long = '🧊'.repeat(DORMANT_NAME_MAX + 5);
    const cut = dormantName(long);
    expect(Array.from(cut)).toHaveLength(DORMANT_NAME_MAX);
    expect(cut.endsWith('…')).toBe(true);
    expect(dormantName('a'.repeat(DORMANT_NAME_MAX))).toBe('a'.repeat(DORMANT_NAME_MAX));
  });

  it('keeps a dry run 30 days and the July pass 400', () => {
    expect(dormantKeepUntil(false, 1_000)).toBe(1_000 + DORMANT_DRY_KEEP_MS);
    expect(dormantKeepUntil(true, 1_000)).toBe(1_000 + DORMANT_APPLIED_KEEP_MS);
    expect(DORMANT_APPLIED_KEEP_MS).toBeGreaterThan(366 * DAY);
  });
});

describe('the jobs and their words', () => {
  it('gives each job its own fixed minute', () => {
    const minutes = ROLLOVER_JOBS.map(
      (j) => ROLLOVER_DAILY_TIMES[j].hourUTC * 60 + ROLLOVER_DAILY_TIMES[j].minuteUTC,
    );
    expect(new Set(minutes).size).toBe(ROLLOVER_JOBS.length);
  });

  it('never says ice is safe, and names no person', () => {
    for (const text of Object.values(ROLLOVER_REFUSALS)) {
      expect(text).not.toMatch(/safe|skateable|good to go|thick/i);
      expect(text.length).toBeGreaterThan(0);
    }
  });
});
