import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  compareHeldSkates,
  DELIVERY_KEEP,
  type DeliveredActivity,
  deliveryShapeRefusal,
  heldSkateState,
  onWaterVerdict,
  type SampleHit,
  seasonWatchDay,
  seasonWindowHolds,
  thinTimedTrack,
} from './deliveredActivity';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const hit = fc.constantFrom<SampleHit>('inside', 'near', 'off', 'unknown');

describe('onWaterVerdict', () => {
  it('keeps a track only with enough samples inside an outline', () => {
    const inside = (n: number, rest: SampleHit = 'near') => [
      ...Array<SampleHit>(n).fill('inside'),
      ...Array<SampleHit>(24 - n).fill(rest),
    ];
    expect(onWaterVerdict(inside(4))).toBe('track');
    expect(onWaterVerdict(inside(3))).toBe('nearOnly');
    expect(onWaterVerdict(inside(0))).toBe('nearOnly');
    expect(onWaterVerdict(inside(0, 'off'))).toBe('off');
    expect(onWaterVerdict(inside(0, 'unknown'))).toBe('off');
    expect(onWaterVerdict([])).toBe('off');
  });

  it('asks every sample of a short track to be inside', () => {
    expect(onWaterVerdict(['inside', 'inside'])).toBe('track');
    expect(onWaterVerdict(['inside', 'near'])).toBe('nearOnly');
    expect(onWaterVerdict(['inside', 'off', 'off'], 4)).toBe('nearOnly');
  });

  it('never keeps a track off the ice, and never discards one near a lake (property)', () => {
    fc.assert(
      fc.property(
        fc.array(hit, { maxLength: 40 }),
        fc.integer({ min: 1, max: 30 }),
        (hits, bar) => {
          const verdict = onWaterVerdict(hits, bar);
          const inside = hits.filter((h) => h === 'inside').length;
          const near = hits.filter((h) => h === 'near').length;
          if (verdict === 'track')
            expect(inside).toBeGreaterThanOrEqual(Math.min(bar, hits.length));
          if (inside + near > 0) expect(verdict).not.toBe('off');
          else expect(verdict).toBe('off');
        },
      ),
    );
  });

  it('is monotone: moving a sample onto the ice never takes a track away (property)', () => {
    fc.assert(
      fc.property(fc.array(hit, { minLength: 1, maxLength: 30 }), fc.nat(), (hits, at) => {
        const rank = { off: 0, nearOnly: 1, track: 2 } as const;
        const before = onWaterVerdict(hits);
        const moved = hits.map((h, i) => (i === at % hits.length ? 'inside' : h));
        expect(rank[onWaterVerdict(moved)]).toBeGreaterThanOrEqual(rank[before]);
      }),
    );
  });
});

describe('seasonWindowHolds', () => {
  // Noon in New York on a day: the day the season watch would write.
  const nyNoon = (day: string) => Date.parse(`${day}T17:00:00Z`);

  it('is open from the sentinel marker through the close, both days counted', () => {
    const row = { imageryNudgeOn: '2026-12-10', closesOn: '2027-03-20' };
    expect(seasonWindowHolds(row, nyNoon('2026-12-09'))).toBe(false);
    expect(seasonWindowHolds(row, nyNoon('2026-12-10'))).toBe(true);
    expect(seasonWindowHolds(row, nyNoon('2027-03-20'))).toBe(true);
    expect(seasonWindowHolds(row, nyNoon('2027-03-21'))).toBe(false);
    expect(seasonWindowHolds({ imageryNudgeOn: '2026-12-10' }, nyNoon('2027-06-30'))).toBe(true);
  });

  it('is shut with no row or no opening yet', () => {
    expect(seasonWindowHolds(null, nyNoon('2027-01-10'))).toBe(false);
    expect(seasonWindowHolds({ closesOn: '2027-03-01' }, nyNoon('2027-01-10'))).toBe(false);
  });

  it('reads the day in New York, not UTC', () => {
    // 11:30 PM in New York on the 9th is the 10th in UTC.
    const late = Date.parse('2026-12-10T04:30:00Z');
    expect(seasonWatchDay(late)).toBe('2026-12-09');
    expect(seasonWindowHolds({ imageryNudgeOn: '2026-12-10' }, late)).toBe(false);
  });

  it('agrees with comparing the days (property)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: Date.parse('2025-07-01'), max: Date.parse('2028-07-01') }),
        fc.integer({ min: 0, max: 200 }),
        fc.option(fc.integer({ min: 0, max: 200 }), { nil: undefined }),
        (start, openOffset, closeOffset) => {
          const base = Date.parse('2026-10-01T17:00:00Z');
          const open = seasonWatchDay(base + openOffset * DAY);
          const close =
            closeOffset === undefined
              ? undefined
              : seasonWatchDay(base + (openOffset + closeOffset) * DAY);
          const row =
            close === undefined
              ? { imageryNudgeOn: open }
              : { imageryNudgeOn: open, closesOn: close };
          const day = seasonWatchDay(start);
          expect(seasonWindowHolds(row, start)).toBe(
            day >= open && (close === undefined || day <= close),
          );
        },
      ),
    );
  });
});

describe('deliveryShapeRefusal', () => {
  const now = Date.parse('2027-01-10T20:00:00Z');
  const t0 = now - 3 * HOUR;
  const good = (): DeliveredActivity => ({
    provider: 'garmin',
    externalUserId: 'u',
    providerActivityId: 'a',
    startTime: t0,
    endTime: t0 + HOUR,
    points: [
      { lat: 43.6, lng: -72.1, t: t0 },
      { lat: 43.61, lng: -72.1, t: t0 + HOUR, ele: 200 },
    ],
  });

  it('takes a well-formed activity', () => {
    expect(deliveryShapeRefusal(good(), now)).toBeNull();
  });

  it('refuses every malformed shape', () => {
    const cases: [Partial<DeliveredActivity>, string][] = [
      [{ endTime: t0 }, 'ends before it starts'],
      [{ startTime: Number.NaN }, 'invalid time'],
      [{ endTime: now + 2 * HOUR }, 'in the future'],
      [{ elapsedSeconds: -1 }, 'invalid moving time'],
      [{ points: [{ lat: 43.6, lng: -72.1, t: t0 }] }, 'too few points'],
      [
        {
          points: [
            { lat: 91, lng: -72.1, t: t0 },
            { lat: 43.6, lng: -72.1, t: t0 + 1 },
          ],
        },
        'invalid point',
      ],
      [
        {
          points: [
            { lat: 43.6, lng: -72.1, t: t0, ele: Number.POSITIVE_INFINITY },
            { lat: 43.6, lng: -72.1, t: t0 + 1 },
          ],
        },
        'invalid point',
      ],
      [
        {
          points: [
            { lat: 43.6, lng: -72.1, t: t0 + 10 },
            { lat: 43.6, lng: -72.1, t: t0 },
          ],
        },
        'points out of order',
      ],
      [
        {
          points: [
            { lat: 43.6, lng: -72.1, t: t0 - 5 * 60_000 },
            { lat: 43.6, lng: -72.1, t: t0 },
          ],
        },
        'point outside the activity',
      ],
    ];
    for (const [patch, why] of cases) {
      expect(deliveryShapeRefusal({ ...good(), ...patch }, now)).toBe(why);
    }
  });
});

describe('thinTimedTrack', () => {
  it('keeps a short track whole and refuses a bar below two', () => {
    expect(thinTimedTrack([1, 2, 3], 5)).toEqual([1, 2, 3]);
    expect(() => thinTimedTrack([1, 2, 3], 1)).toThrow();
  });

  it('keeps the ends, never exceeds the bar, and keeps order (property)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 2, max: 3000 }), fc.integer({ min: 2, max: 500 }), (n, max) => {
        const points = Array.from({ length: n }, (_, i) => ({ i, t: i * 1000 }));
        const thin = thinTimedTrack(points, max);
        expect(thin.length).toBe(Math.min(n, max));
        expect(thin[0]).toBe(points[0]);
        expect(thin[thin.length - 1]).toBe(points[n - 1]);
        for (let k = 1; k < thin.length; k++) {
          expect((thin[k] as { i: number }).i).toBeGreaterThan((thin[k - 1] as { i: number }).i);
        }
      }),
    );
  });

  it('thins a point and its time together, so they stay one-to-one (property)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 2, max: 2000 }), fc.integer({ min: 2, max: 300 }), (n, max) => {
        const points = Array.from({ length: n }, (_, i) => ({ lat: i, lng: -i, t: 5000 + i }));
        for (const p of thinTimedTrack(points, max)) expect(p.t).toBe(5000 + p.lat);
      }),
    );
  });
});

describe('heldSkateState', () => {
  const arrived = Date.parse('2027-01-10T17:00:00Z');
  const row = { detectedAt: arrived, startTime: arrived - 2 * HOUR, endTime: arrived - HOUR };

  it('is postable for D199’s week, too old after it, and expired at 14 days', () => {
    expect(heldSkateState(row, arrived)).toBe('postable');
    expect(heldSkateState(row, row.endTime + DELIVERY_KEEP.postableMs)).toBe('postable');
    expect(heldSkateState(row, row.endTime + DELIVERY_KEEP.postableMs + 1)).toBe('tooOld');
    expect(heldSkateState(row, arrived + DELIVERY_KEEP.keepMs - 1)).toBe('tooOld');
    expect(heldSkateState(row, arrived + DELIVERY_KEEP.keepMs)).toBe('expired');
  });

  it('reads the start when there is no end', () => {
    const { endTime: _e, ...noEnd } = row;
    expect(heldSkateState(noEnd, noEnd.startTime + DELIVERY_KEEP.postableMs + 1)).toBe('tooOld');
  });
});

describe('compareHeldSkates', () => {
  it('lists newest first, dismissed ones below every other', () => {
    const rows = [
      { id: 'a', startTime: 1, dismissed: false },
      { id: 'b', startTime: 5, dismissed: true },
      { id: 'c', startTime: 3, dismissed: false },
      { id: 'd', startTime: 2, dismissed: true },
    ];
    expect(rows.sort(compareHeldSkates).map((r) => r.id)).toEqual(['c', 'a', 'b', 'd']);
  });
});
