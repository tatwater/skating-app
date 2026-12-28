import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  ACTIVITY_DEDUP_START_WINDOW_MS,
  activitiesMatch,
  activityProviderRank,
  type DedupActivity,
  dedupActivities,
} from './activityDedup';

const T0 = Date.UTC(2026, 0, 10, 14, 0);
const MIN = 60 * 1000;

function act(over: Partial<DedupActivity> & { id: string }): DedupActivity {
  return { userId: 'u1', provider: 'native', startTime: T0, endTime: T0 + 60 * MIN, ...over };
}

describe('activitiesMatch (A08 §2.4a)', () => {
  it('matches overlapping recordings whose starts are inside the window', () => {
    const phone = act({ id: 'p' });
    const watch = act({
      id: 'w',
      provider: 'garmin',
      startTime: T0 + 4 * MIN,
      endTime: T0 + 58 * MIN,
    });
    expect(activitiesMatch(phone, watch)).toBe(true);
    expect(activitiesMatch(watch, phone)).toBe(true);
  });

  it('a start more than the window apart is a second skate, however long they overlap', () => {
    const a = act({ id: 'a', endTime: T0 + 180 * MIN });
    const b = act({
      id: 'b',
      provider: 'garmin',
      startTime: T0 + ACTIVITY_DEDUP_START_WINDOW_MS + 1,
    });
    expect(activitiesMatch(a, b)).toBe(false);
  });

  it('two non-overlapping recordings inside the window are two skates', () => {
    const a = act({ id: 'a', endTime: T0 + 2 * MIN });
    const b = act({ id: 'b', provider: 'garmin', startTime: T0 + 5 * MIN, endTime: T0 + 30 * MIN });
    expect(activitiesMatch(a, b)).toBe(false);
  });

  it('never matches across users, and never matches a row with itself', () => {
    const a = act({ id: 'a' });
    expect(activitiesMatch(a, act({ id: 'b', userId: 'u2' }))).toBe(false);
    expect(activitiesMatch(a, a)).toBe(false);
  });

  it('bodies must be compatible: equal, or one unresolved', () => {
    const a = act({ id: 'a', waterBodyId: 'morey' });
    expect(activitiesMatch(a, act({ id: 'b', provider: 'garmin', waterBodyId: 'morey' }))).toBe(
      true,
    );
    expect(activitiesMatch(a, act({ id: 'c', provider: 'garmin' }))).toBe(true);
    expect(activitiesMatch(a, act({ id: 'd', provider: 'garmin', waterBodyId: 'fairlee' }))).toBe(
      false,
    );
  });

  it('a spanning skate matches on any body in common, not only the primary', () => {
    // The phone called the lake primary, the watch called the channel primary — one skate.
    const phone = act({ id: 'p', waterBodyId: 'morey', waterBodyIds: ['morey', 'channel'] });
    const watch = act({
      id: 'w',
      provider: 'garmin',
      startTime: T0 + 2 * MIN,
      waterBodyId: 'channel',
      waterBodyIds: ['channel', 'morey'],
    });
    expect(activitiesMatch(phone, watch)).toBe(true);
    // A single-body copy that resolved to a body the spanning one touched is the same skate too…
    expect(
      activitiesMatch(phone, act({ id: 'c', provider: 'garmin', waterBodyId: 'channel' })),
    ).toBe(true);
    // …and one on a body neither touched is not.
    expect(
      activitiesMatch(phone, act({ id: 'f', provider: 'garmin', waterBodyId: 'fairlee' })),
    ).toBe(false);
  });

  it('an end-less recording is an instant at its start', () => {
    const watch = act({ id: 'w', provider: 'garmin', startTime: T0 + 3 * MIN, endTime: undefined });
    expect(activitiesMatch(act({ id: 'p' }), watch)).toBe(true);
    // …and two instants only match if they coincide.
    expect(activitiesMatch(act({ id: 'x', endTime: undefined }), watch)).toBe(false);
  });
});

describe('the precedence ladder', () => {
  it('sorts on fidelity and displayability: native, watch, aggregator, strava, other', () => {
    expect(activityProviderRank('native')).toBeLessThan(activityProviderRank('garmin'));
    expect(activityProviderRank('coros')).toBeLessThan(activityProviderRank('apple_health'));
    expect(activityProviderRank('google_health_connect')).toBeLessThan(
      activityProviderRank('strava'),
    );
    expect(activityProviderRank('strava')).toBeLessThan(activityProviderRank('other'));
    expect(activityProviderRank('some_future_thing')).toBe(activityProviderRank('other'));
  });

  it('keeps the best copy as the winner and supersedes the rest, never merging', () => {
    const health = act({ id: 'h', provider: 'apple_health', startTime: T0 + 2 * MIN });
    const watch = act({ id: 'w', provider: 'garmin', startTime: T0 + 1 * MIN });
    const strava = act({ id: 's', provider: 'strava' });
    const { winners, superseded } = dedupActivities([health, strava, watch]);
    expect(winners.map((w) => w.id)).toEqual(['w']);
    expect(superseded.map((s) => [s.loser.id, s.winner.id])).toEqual([
      ['h', 'w'],
      ['s', 'w'],
    ]);
  });

  it('leaves distinct skates alone — a morning and an afternoon are two winners', () => {
    const morning = act({ id: 'm', startTime: T0, endTime: T0 + 60 * MIN });
    const afternoon = act({ id: 'a', startTime: T0 + 240 * MIN, endTime: T0 + 300 * MIN });
    const { winners, superseded } = dedupActivities([afternoon, morning]);
    expect(winners.map((w) => w.id)).toEqual(['m', 'a']);
    expect(superseded).toEqual([]);
  });

  it('with one provider, nothing is ever superseded (today’s reality)', () => {
    const a = act({ id: 'a' });
    const b = act({ id: 'b', startTime: T0 + 90 * MIN, endTime: T0 + 120 * MIN });
    expect(dedupActivities([a, b]).superseded).toEqual([]);
  });

  it('a chain resolves to the first winner: a loser is compared to winners, not to other losers', () => {
    // A (native, 0–60) ~ B (garmin, 8–70) ~ C (strava, 16–80), but A ≁ C (starts 16 min apart).
    const a = act({ id: 'a' });
    const b = act({ id: 'b', provider: 'garmin', startTime: T0 + 8 * MIN, endTime: T0 + 70 * MIN });
    const c = act({
      id: 'c',
      provider: 'strava',
      startTime: T0 + 16 * MIN,
      endTime: T0 + 80 * MIN,
    });
    const { winners, superseded } = dedupActivities([c, b, a]);
    expect(winners.map((w) => w.id)).toEqual(['a', 'c']);
    expect(superseded.map((s) => [s.loser.id, s.winner.id])).toEqual([['b', 'a']]);
  });
});

describe('a copy on a report (D512)', () => {
  it('stands before a better recording, and an earlier start of its own kind', () => {
    const trimmed = act({ id: 't', provider: 'gpx', startTime: T0 + 6 * MIN, onReport: true });
    const whole = act({ id: 'w', provider: 'gpx' });
    const phone = act({ id: 'p', startTime: T0 + MIN });
    const { winners, superseded } = dedupActivities([phone, whole, trimmed]);
    expect(winners.map((w) => w.id)).toEqual(['t']);
    expect(superseded.map((s) => [s.loser.id, s.winner.id])).toEqual([
      ['p', 't'],
      ['w', 't'],
    ]);
  });

  it('two of them follow the ladder, and one on no report goes under whichever it matches', () => {
    // A ~ B ~ C, A ≁ C: C is B's skate, and B is on a report though A's draws.
    const a = act({ id: 'a', onReport: true });
    const b = act({ id: 'b', provider: 'gpx', startTime: T0 + 8 * MIN, onReport: true });
    const c = act({ id: 'c', startTime: T0 + 16 * MIN });
    const { winners, superseded } = dedupActivities([c, b, a]);
    expect(winners.map((w) => w.id)).toEqual(['a']);
    expect(superseded.map((s) => [s.loser.id, s.winner.id])).toEqual([
      ['b', 'a'],
      ['c', 'b'],
    ]);
  });

  /** One person's copies, close enough together that most match something. */
  const copies = fc
    .array(
      fc.record({
        provider: fc.constantFrom('native', 'gpx', 'garmin', 'apple_health', 'strava'),
        startMin: fc.integer({ min: 0, max: 40 }),
        lengthMin: fc.option(fc.integer({ min: 0, max: 90 }), { nil: undefined }),
        waterBodyId: fc.option(fc.constantFrom('morey', 'fairlee'), { nil: undefined }),
        onReport: fc.boolean(),
      }),
      { maxLength: 12 },
    )
    .map((rows) =>
      rows.map(({ startMin, lengthMin, ...row }, i): DedupActivity => {
        const startTime = T0 + startMin * MIN;
        return {
          id: String(i),
          userId: 'u1',
          startTime,
          endTime: lengthMin === undefined ? undefined : startTime + lengthMin * MIN,
          ...row,
        };
      }),
    );

  it('never loses to one that isn’t, and every loser matches what it goes under (property)', () => {
    fc.assert(
      fc.property(copies, (rows) => {
        const { winners, superseded } = dedupActivities(rows);
        for (const { loser, winner } of superseded) {
          expect(activitiesMatch(loser, winner)).toBe(true);
          if (loser.onReport) expect(winner.onReport).toBe(true);
        }
        // Each is a winner or a loser, once.
        expect([...winners, ...superseded.map((s) => s.loser)].map((r) => r.id).sort()).toEqual(
          rows.map((r) => r.id).sort(),
        );
      }),
    );
  });

  it('a copy on no report is never a winner beside a reported copy of its skate (property)', () => {
    fc.assert(
      fc.property(copies, (rows) => {
        for (const winner of dedupActivities(rows).winners) {
          if (winner.onReport) continue;
          expect(rows.some((r) => r.onReport && activitiesMatch(r, winner))).toBe(false);
        }
      }),
    );
  });

  it('following losers up always ends at a winner, whatever order the copies came in (property)', () => {
    fc.assert(
      fc.property(copies, fc.integer(), (rows, seed) => {
        const { winners, superseded } = dedupActivities(rows);
        const above = new Map(superseded.map((s) => [s.loser.id, s.winner.id]));
        for (const row of rows) {
          let at = row.id;
          for (let hops = 0; above.has(at) && hops <= rows.length; hops++) {
            at = above.get(at) as string;
          }
          expect(winners.some((w) => w.id === at)).toBe(true);
        }
        const shuffled = [...rows].sort(
          (a, b) => ((Number(a.id) * 7 + seed) % 13) - ((Number(b.id) * 7 + seed) % 13),
        );
        expect(dedupActivities(shuffled)).toEqual({ winners, superseded });
      }),
    );
  });
});
