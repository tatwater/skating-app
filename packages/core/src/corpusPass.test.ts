/**
 * The Pre-Season Pass's window and visibility rules (B01-7d), held to an oracle that shares no code
 * with them: the July gate the rollover used before (`getUTCMonth() === 6 && getUTCDate() <= 7`).
 *
 * Time zones: every fixture is an instant, pinned in UTC or with `zonedInstant`, never a local
 * calendar read. The suite is run under `TZ=Etc/GMT-14` and `TZ=Etc/GMT+11` as well as the machine's
 * own zone; nothing here may read differently under any of them, and the zone tests below show the
 * local wall clock moving while the answer doesn't.
 *
 * Mutation-checked (each run, seen to fail the tests named, then restored):
 *  - **W1** the window's end as `< 8 days` (`ROLLOVER_WINDOW_DAYS + 1`): *agrees with the old July
 *    gate…*, *the window's edges, to the millisecond*;
 *  - **W2** the window read in local time (`getMonth`/`getDate`): *the answer doesn't move with the
 *    zone* (under either CI zone);
 *  - **V1** a `closed` run read as live: *a computing pass whose run ended without opening is red*;
 *  - **V2** `hidden` whenever there's no row outside the window (`firstPassEver` ignored): *a
 *    missed window reads red once any pass exists* and the property *red iff…*;
 *  - **V3** a row of another season taken as this season's: *last season's pass is not this season's*.
 */

import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import {
  PASS_STATES,
  type PassFacts,
  type PassState,
  passTaskKey,
  passTaskState,
  passVisibility,
  ROLLOVER_WINDOW_DAYS,
  rolloverWindow,
} from './corpusPass';
import type { ChainLiveness } from './cronChain';
import { seasonOf, seasonStartMs } from './season';
import { zonedInstant } from './zonedTime';

const DAY = 86_400_000;
const HOUR = 3_600_000;
const MIN_MS = Date.UTC(1970, 0, 1);
const MAX_MS = Date.UTC(2200, 0, 1);

/** The rollover's old gate, verbatim: the independent oracle. */
function oldJulyGate(ms: number): boolean {
  const d = new Date(ms);
  return d.getUTCMonth() === 6 && d.getUTCDate() <= 7;
}

/** Any instant across two centuries. */
const anyInstant = fc.integer({ min: MIN_MS, max: MAX_MS });
/** An instant in 25 June – 15 July of some year: the boundary's neighborhood, at ms resolution. */
const nearWindow = fc
  .tuple(fc.integer({ min: 1971, max: 2199 }), fc.integer({ min: 0, max: 21 * DAY - 1 }))
  .map(([year, offset]) => Date.UTC(year, 5, 25) + offset);
/** Every hour of 25 June – 15 July of some year, on the hour. */
const onTheHour = fc
  .tuple(fc.integer({ min: 1971, max: 2199 }), fc.integer({ min: 0, max: 21 * 24 - 1 }))
  .map(([year, hours]) => Date.UTC(year, 5, 25) + hours * HOUR);

describe('rolloverWindow', () => {
  test('agrees with the old July gate at every instant, and names the season the instant is in', () => {
    for (const arb of [anyInstant, nearWindow, onTheHour]) {
      fc.assert(
        fc.property(arb, (ms) => {
          const w = rolloverWindow(ms);
          expect(w.inWindow).toBe(oldJulyGate(ms));
          expect(w.season).toBe(seasonOf(ms));
          expect(w.windowEndMs).toBe(Date.UTC(w.season, 6, 8));
          // Inside the window means between the season's start and the window's end.
          expect(w.inWindow).toBe(ms >= seasonStartMs(w.season) && ms < w.windowEndMs);
        }),
        { numRuns: 2_000 },
      );
    }
  });

  test('the window’s edges, to the millisecond', () => {
    for (const year of [1999, 2026, 2027, 2100]) {
      const start = Date.UTC(year, 6, 1);
      const end = Date.UTC(year, 6, 8);
      expect(end - start).toBe(ROLLOVER_WINDOW_DAYS * DAY);
      // The last instant of June is last season's, long out of its window.
      expect(rolloverWindow(start - 1)).toEqual({
        season: year - 1,
        inWindow: false,
        windowEndMs: Date.UTC(year - 1, 6, 8),
      });
      expect(rolloverWindow(start)).toEqual({ season: year, inWindow: true, windowEndMs: end });
      // The cron firing late on 7 July — its last tick of the window, a millisecond before midnight.
      expect(rolloverWindow(end - 1).inWindow).toBe(true);
      expect(rolloverWindow(end)).toEqual({ season: year, inWindow: false, windowEndMs: end });
    }
  });

  test('across the year boundary: one season, out of its window on both sides of New Year', () => {
    const lastOfYear = Date.UTC(2026, 11, 31, 23, 59, 59, 999);
    const firstOfYear = Date.UTC(2027, 0, 1);
    expect(rolloverWindow(lastOfYear)).toEqual(rolloverWindow(firstOfYear));
    expect(rolloverWindow(firstOfYear)).toEqual({
      season: 2026,
      inWindow: false,
      windowEndMs: Date.UTC(2026, 6, 8),
    });
  });

  test('a daily interval at any phase lands exactly seven ticks in the window', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 2000, max: 2150 }),
        fc.integer({ min: 0, max: DAY - 1 }),
        (y, phase) => {
          const first = Date.UTC(y, 5, 20) + phase;
          let inside = 0;
          for (let t = first; t < Date.UTC(y, 6, 20); t += DAY)
            if (rolloverWindow(t).inWindow) inside++;
          expect(inside).toBe(ROLLOVER_WINDOW_DAYS);
        },
      ),
      { numRuns: 300 },
    );
  });

  test('the answer doesn’t move with the zone: the local calendar does', () => {
    // 8 pm Eastern on 30 June is midnight UTC on 1 July: the pass's window has opened, though the
    // clock on the lake still reads June.
    const eveningOf30June = zonedInstant(2027, 6, 30, 20 * 60, 'America/New_York');
    expect(eveningOf30June).toBe(Date.UTC(2027, 6, 1));
    expect(rolloverWindow(eveningOf30June)).toMatchObject({ season: 2027, inWindow: true });
    // A minute earlier, Eastern: last season's, outside every window.
    expect(rolloverWindow(eveningOf30June - 60_000)).toMatchObject({
      season: 2026,
      inWindow: false,
    });

    // The same instants read in the three zones CI and the founder live in: the local month and day
    // differ, the answer is one.
    const zones = ['America/New_York', 'Etc/GMT-14', 'Etc/GMT+11'];
    fc.assert(
      fc.property(nearWindow, (ms) => {
        const local = zones.map((timeZone) =>
          new Intl.DateTimeFormat('en-US', { timeZone, month: 'numeric', day: 'numeric' }).format(
            ms,
          ),
        );
        const answers = zones.map(() => rolloverWindow(ms));
        expect(new Set(answers.map((a) => JSON.stringify(a))).size).toBe(1);
        expect(answers[0]?.inWindow).toBe(oldJulyGate(ms));
        return local.length === 3;
      }),
      { numRuns: 1_000 },
    );
    // At 23:30 UTC on 7 July, Kiritimati (GMT+14) already reads 8 July and Niue (GMT−11) still 7 July;
    // the window is open for both, because it is UTC's.
    const lateOn7July = Date.UTC(2027, 6, 7, 23, 30);
    const day = (timeZone: string) =>
      new Intl.DateTimeFormat('en-US', { timeZone, day: 'numeric' }).format(lateOn7July);
    expect([day('Etc/GMT-14'), day('Etc/GMT+11')]).toEqual(['8', '7']);
    expect(rolloverWindow(lateOn7July).inWindow).toBe(true);
  });

  test('a non-finite instant is in no window', () => {
    expect(rolloverWindow(Number.NaN).inWindow).toBe(false);
  });
});

// ─── passVisibility ─────────────────────────────────────────────────────────────────────────────

const CHAINS: readonly (ChainLiveness | null)[] = ['running', 'quiet', 'stopped', 'closed', null];

function pass(over: Partial<PassFacts> & { season: number; state: PassState }): PassFacts {
  return { startedAt: Date.UTC(over.season, 6, 1, 3), total: 0, decided: 0, ...over };
}

/** A pass row of some season near `now`'s, in any state, with counts that may or may not agree. */
const anyPass = (now: number) =>
  fc
    .record({
      seasonDelta: fc.constantFrom(-2, -1, 0, 0, 0, 0),
      state: fc.constantFrom(...PASS_STATES),
      total: fc.nat({ max: 40 }),
      decided: fc.nat({ max: 40 }),
      doneAt: fc.option(fc.integer({ min: 0, max: MAX_MS }), { nil: undefined }),
      endedAt: fc.option(fc.integer({ min: 0, max: MAX_MS }), { nil: undefined }),
      endedOpen: fc.option(fc.nat({ max: 40 }), { nil: undefined }),
      computedAt: fc.option(fc.integer({ min: 0, max: MAX_MS }), { nil: undefined }),
    })
    .map(({ seasonDelta, ...rest }) => {
      const p: PassFacts = { season: seasonOf(now) + seasonDelta, startedAt: now, ...rest };
      for (const k of ['doneAt', 'endedAt', 'endedOpen', 'computedAt'] as const) {
        if (p[k] === undefined) delete p[k];
      }
      return p;
    });

const scenario = fc
  .oneof(anyInstant, nearWindow, onTheHour)
  .chain((now) =>
    fc.tuple(
      fc.constant(now),
      fc.option(anyPass(now), { nil: null }),
      fc.constantFrom(...CHAINS),
      fc.boolean(),
    ),
  );

describe('passVisibility', () => {
  test('one rule over every state × run × first-pass-ever, both sides of the boundary', () => {
    fc.assert(
      fc.property(scenario, ([now, p, chain, firstPassEver]) => {
        const v = passVisibility(p, now, chain, firstPassEver);
        const w = rolloverWindow(now);
        const mine = p !== null && p.season === w.season ? p : null;

        // Never hidden within a season once its row exists; hidden only on a fresh deployment out of
        // a window.
        if (mine !== null) expect(v.show).not.toBe('hidden');
        expect(v.show === 'hidden').toBe(
          mine === null && !w.inWindow && p === null && firstPassEver,
        );

        // Dressed iff the row is neither done nor ended (or there is no row, and it isn't hidden).
        if (mine !== null) {
          expect(v.show === 'dressed').toBe(mine.state !== 'done' && mine.state !== 'ended');
          expect(v.show === 'collapsed').toBe(mine.state === 'done' || mine.state === 'ended');
        } else {
          expect(v.show).not.toBe('collapsed');
        }

        // Red iff no row after the window (some pass before), or the run can't go on.
        const red =
          (mine === null && !w.inWindow && !(p === null && firstPassEver)) ||
          (mine?.state === 'computing' && (chain === 'stopped' || chain === 'closed'));
        expect(v.show === 'dressed' && v.alarm).toBe(red);

        // The tick's window and the group's agree: "starts this week" exactly when the tick would
        // start a run.
        expect(v.show === 'dressed' && v.state === 'startsThisWeek').toBe(
          mine === null && w.inWindow,
        );

        // The counts are the row's; a collapsed done line leaves nothing open.
        if (v.show === 'dressed' && mine !== null) {
          expect([v.total, v.decided]).toEqual([mine.total, mine.decided]);
        }
        if (v.show === 'collapsed' && v.state !== 'ended') expect(v.open).toBe(0);
      }),
      { numRuns: 5_000 },
    );
  });

  const JAN = Date.UTC(2027, 0, 15, 12); // season 2026, out of its window
  const JULY_3 = Date.UTC(2027, 6, 3, 9); // season 2027, in its window

  test('each row of the table', () => {
    // No row, in the window.
    expect(passVisibility(null, JULY_3, null, true)).toEqual({
      show: 'dressed',
      state: 'startsThisWeek',
      total: 0,
      decided: 0,
      alarm: false,
    });
    // No row, window passed, a pass before: red.
    expect(passVisibility(null, JAN, null, false)).toMatchObject({
      show: 'dressed',
      state: 'notStarted',
      alarm: true,
    });
    // No row, window passed, no pass ever: hidden.
    expect(passVisibility(null, JAN, null, true)).toEqual({ show: 'hidden' });
    // Computing, by the run's liveness.
    const computing = pass({ season: 2026, state: 'computing', total: 4 });
    for (const chain of ['running', 'quiet', null] as const) {
      expect(passVisibility(computing, JAN, chain, false)).toEqual({
        show: 'dressed',
        state: 'computing',
        total: 4,
        decided: 0,
        alarm: false,
      });
    }
    expect(passVisibility(computing, JAN, 'stopped', false)).toMatchObject({
      state: 'notComputed',
      alarm: true,
    });
    // Open.
    expect(
      passVisibility(
        pass({ season: 2026, state: 'open', total: 10, decided: 3 }),
        JAN,
        'closed',
        false,
      ),
    ).toEqual({ show: 'dressed', state: 'open', total: 10, decided: 3, alarm: false });
    // Done by decisions, and done with nothing to decide.
    const doneAt = Date.UTC(2026, 8, 14, 15);
    expect(
      passVisibility(
        pass({ season: 2026, state: 'done', total: 10, decided: 10, doneAt }),
        JAN,
        'closed',
        false,
      ),
    ).toEqual({ show: 'collapsed', state: 'done', at: doneAt, open: 0 });
    expect(
      passVisibility(pass({ season: 2026, state: 'done', computedAt: 7 }), JAN, 'closed', false),
    ).toEqual({ show: 'collapsed', state: 'nothingToDecide', at: 7, open: 0 });
    expect(passVisibility(pass({ season: 2026, state: 'done' }), JAN, null, false)).toMatchObject({
      at: Date.UTC(2026, 6, 1, 3),
    });
    // Ended (FQ6 (a)), with what it left open.
    expect(
      passVisibility(
        pass({ season: 2026, state: 'ended', total: 10, decided: 7, endedAt: 99, endedOpen: 3 }),
        JAN,
        null,
        false,
      ),
    ).toEqual({ show: 'collapsed', state: 'ended', at: 99, open: 3 });
    expect(
      passVisibility(
        pass({ season: 2026, state: 'ended', total: 10, decided: 4 }),
        JAN,
        null,
        false,
      ),
    ).toEqual({ show: 'collapsed', state: 'ended', at: Date.UTC(2026, 6, 1, 3), open: 6 });
  });

  test('a computing pass whose run ended without opening is red', () => {
    expect(
      passVisibility(pass({ season: 2026, state: 'computing' }), JAN, 'closed', false),
    ).toMatchObject({ state: 'notComputed', alarm: true });
  });

  test('a missed window reads red once any pass exists', () => {
    // Last season's pass exists (so `firstPassEver` is false), this season's never started.
    const lastSeason = pass({ season: 2025, state: 'done', total: 2, decided: 2 });
    expect(passVisibility(lastSeason, JAN, null, false)).toMatchObject({
      state: 'notStarted',
      alarm: true,
    });
    // Even if a caller says "first ever" beside a row, the row proves otherwise.
    expect(passVisibility(lastSeason, JAN, null, true)).toMatchObject({ state: 'notStarted' });
  });

  test('last season’s pass is not this season’s', () => {
    const lastSeason = pass({ season: 2026, state: 'open', total: 5, decided: 1 });
    // On 3 July 2027 the 2026 pass is still open, but the group shows this season's: not yet started.
    expect(passVisibility(lastSeason, JULY_3, null, false)).toMatchObject({
      state: 'startsThisWeek',
      total: 0,
    });
  });

  test('the edges, with a zoned fixture clock: 8 pm Eastern on 30 June is the new season', () => {
    const lastPass = pass({ season: 2026, state: 'done', total: 1, decided: 1, doneAt: 5 });
    const before = zonedInstant(2027, 6, 30, 20 * 60 - 1, 'America/New_York');
    const at = zonedInstant(2027, 6, 30, 20 * 60, 'America/New_York');
    expect(passVisibility(lastPass, before, null, false)).toMatchObject({ state: 'done' });
    expect(passVisibility(lastPass, at, null, false)).toMatchObject({ state: 'startsThisWeek' });
    // The window's last millisecond and the next.
    const end = Date.UTC(2027, 6, 8);
    expect(passVisibility(null, end - 1, null, false)).toMatchObject({ state: 'startsThisWeek' });
    expect(passVisibility(null, end, null, false)).toMatchObject({ state: 'notStarted' });
  });
});

describe('the pass’s tasks (B01-7d seams)', () => {
  test('a pass task’s key is its kind, season and subject: one per subject per season', () => {
    expect(passTaskKey('pattern', 2026, 'r1')).toBe('pattern:2026:r1');
    expect(passTaskKey('candidate', 2026, 'h1')).toBe('candidate:2026:h1');
    expect(passTaskKey('pattern', 2027, 'r1')).not.toBe(passTaskKey('pattern', 2026, 'r1'));
  });

  test('passTaskState: the subject gone is gone; a decision on record stands first', () => {
    const pattern = {
      kind: 'pattern' as const,
      suppressed: false,
      promoted: false,
      stale: false,
      bodyLive: true,
    };
    const pin = {
      kind: 'candidate' as const,
      visible: true,
      mergedAway: false,
      promoted: false,
      bodyLive: true,
    };
    const asPattern = { kind: 'pattern' as const, leftHidden: false };
    const asPin = { kind: 'candidate' as const, leftHidden: false };
    expect(passTaskState(null, asPattern)).toEqual({ status: 'left', because: 'gone' });
    expect(passTaskState(pin, asPattern)).toEqual({ status: 'left', because: 'gone' });
    expect(passTaskState(pattern, asPattern)).toEqual({ status: 'open' });
    expect(passTaskState({ ...pattern, stale: true }, asPattern)).toEqual({ status: 'open' });
    expect(passTaskState({ ...pattern, suppressed: true }, asPattern)).toEqual({
      status: 'decided',
      decision: 'suppressed',
    });
    expect(passTaskState({ ...pattern, suppressed: true, promoted: true }, asPattern)).toEqual({
      status: 'decided',
      decision: 'promoted',
    });
    expect(passTaskState({ ...pattern, bodyLive: false }, asPattern)).toEqual({
      status: 'left',
      because: 'gone',
    });
    expect(passTaskState({ ...pattern, suppressed: true, bodyLive: false }, asPattern)).toEqual({
      status: 'decided',
      decision: 'suppressed',
    });
    expect(passTaskState(pin, asPin)).toEqual({ status: 'open' });
    expect(passTaskState(pin, { ...asPin, leftHidden: true })).toEqual({
      status: 'decided',
      decision: 'left_hidden',
    });
    expect(passTaskState({ ...pin, visible: false }, { ...asPin, leftHidden: true })).toEqual({
      status: 'left',
      because: 'gone',
    });
    expect(passTaskState({ ...pin, mergedAway: true }, asPin)).toEqual({
      status: 'left',
      because: 'gone',
    });
    expect(passTaskState({ ...pin, promoted: true, visible: false }, asPin)).toEqual({
      status: 'decided',
      decision: 'promoted',
    });
    expect(passTaskState({ ...pin, bodyLive: false }, asPin)).toEqual({
      status: 'left',
      because: 'gone',
    });
  });

  test('passTaskState, every subject: open iff waiting and live; left hidden only a pin’s', () => {
    const subject = fc.oneof(
      fc.constant(null),
      fc.record({
        kind: fc.constant('pattern' as const),
        suppressed: fc.boolean(),
        promoted: fc.boolean(),
        stale: fc.boolean(),
        bodyLive: fc.boolean(),
      }),
      fc.record({
        kind: fc.constant('candidate' as const),
        visible: fc.boolean(),
        mergedAway: fc.boolean(),
        promoted: fc.boolean(),
        bodyLive: fc.boolean(),
      }),
    );
    const task = fc.record({
      kind: fc.constantFrom('pattern' as const, 'candidate' as const),
      leftHidden: fc.boolean(),
    });
    fc.assert(
      fc.property(subject, task, (s, t) => {
        const state = passTaskState(s, t);
        const sameKind = s !== null && s.kind === t.kind;
        const waiting =
          s !== null &&
          !s.promoted &&
          (s.kind === 'pattern' ? !s.suppressed : s.visible && !s.mergedAway) &&
          s.bodyLive;
        // Open exactly when the subject still waits and nothing of the task's own holds.
        expect(state.status === 'open').toBe(
          sameKind && waiting && !(t.kind === 'candidate' && t.leftHidden),
        );
        // A promotion on record always reads as one (GR37: a pin promoted with its pattern).
        if (sameKind && s.promoted)
          expect(state).toEqual({ status: 'decided', decision: 'promoted' });
        if (state.status === 'decided' && state.decision === 'left_hidden') {
          expect(t.kind).toBe('candidate');
          expect(t.leftHidden).toBe(true);
        }
        if (state.status === 'decided' && state.decision === 'suppressed')
          expect(t.kind).toBe('pattern');
        // Nothing but `gone` ever leaves: `ended` is the pass's, never a subject's (D328).
        if (state.status === 'left') expect(state.because).toBe('gone');
      }),
      { numRuns: 500 },
    );
  });
});
