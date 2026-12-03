import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  bucketIndex,
  bucketLabels,
  COUNTER_METRIC_KEYS,
  countBy,
  EXTERNAL_METRIC_KEYS,
  HOUR_BUCKETS,
  histogram,
  hoursBetween,
  METRIC_KEYS,
  METRIC_SPECS,
  METRICS,
  metricDay,
  metricDayRange,
  metricDayStart,
  onceADay,
  REPUTATION_POINT_BUCKETS,
  ROLLUP_METRIC_KEYS,
  rate,
  wasOpenDuring,
} from './metrics';
import { CONTRADICTION_FLAG_THRESHOLD, TRUST_CLASS_THRESHOLDS } from './reputationConfig';

const DAY_MS = 24 * 60 * 60 * 1000;

describe('metricDay', () => {
  it('keys a timestamp to its UTC calendar day', () => {
    expect(metricDay(Date.parse('2026-01-15T13:45:00Z'))).toBe('2026-01-15');
  });

  it('keeps the whole UTC day in one bucket, edge to edge', () => {
    expect(metricDay(Date.parse('2026-01-15T00:00:00.000Z'))).toBe('2026-01-15');
    expect(metricDay(Date.parse('2026-01-15T23:59:59.999Z'))).toBe('2026-01-15');
  });

  it('round-trips through metricDayStart', () => {
    const ms = Date.parse('2026-03-02T09:12:00Z');
    expect(metricDay(metricDayStart(metricDay(ms)))).toBe(metricDay(ms));
  });

  it('sorts lexicographically in chronological order (the index-range guarantee)', () => {
    const days = [
      metricDay(Date.parse('2026-01-09T00:00:00Z')),
      metricDay(Date.parse('2025-12-31T00:00:00Z')),
      metricDay(Date.parse('2026-01-10T00:00:00Z')),
    ];
    expect([...days].sort()).toEqual(['2025-12-31', '2026-01-09', '2026-01-10']);
  });
});

describe('metricDayRange', () => {
  it('returns `count` consecutive days, oldest first, ending today', () => {
    const end = Date.parse('2026-01-15T13:00:00Z');
    expect(metricDayRange(end, 3)).toEqual(['2026-01-13', '2026-01-14', '2026-01-15']);
  });

  it('crosses a month boundary', () => {
    expect(metricDayRange(Date.parse('2026-03-01T05:00:00Z'), 2)).toEqual([
      '2026-02-28',
      '2026-03-01',
    ]);
  });

  it('is empty for a zero-length window', () => {
    expect(metricDayRange(Date.now(), 0)).toEqual([]);
  });
});

describe('bucketIndex', () => {
  const edges = [0, 10, 20, 50] as const;

  it('places a value in the bucket its lower edge owns', () => {
    expect(bucketIndex(0, edges)).toBe(0);
    expect(bucketIndex(9, edges)).toBe(0);
    expect(bucketIndex(10, edges)).toBe(1);
    expect(bucketIndex(49, edges)).toBe(2);
  });

  it('puts everything past the last edge in the open-ended overflow bucket', () => {
    expect(bucketIndex(50, edges)).toBe(3);
    expect(bucketIndex(1e9, edges)).toBe(3);
  });

  it('never drops a value below the first edge — it lands in bucket 0, not nowhere', () => {
    expect(bucketIndex(-5, edges)).toBe(0);
  });
});

describe('histogram', () => {
  it('produces one count per edge and conserves the input total', () => {
    const values = [0, 3, 12, 18, 25, 60, 999];
    const counts = histogram(values, [0, 10, 20, 50]);
    expect(counts).toEqual([2, 2, 1, 2]);
    expect(counts.reduce((a, b) => a + b, 0)).toBe(values.length);
  });

  it('is all zeroes for no values', () => {
    expect(histogram([], HOUR_BUCKETS)).toEqual(HOUR_BUCKETS.map(() => 0));
  });
});

describe('bucketLabels', () => {
  it('renders ranges, singletons, and an open-ended tail', () => {
    expect(bucketLabels([0, 1, 2, 3, 5, 10])).toEqual(['0', '1', '2', '3–4', '5–9', '10+']);
  });
});

describe('bucket edge choices', () => {
  it('makes every trust-class cutoff a reputation-histogram boundary', () => {
    // The chart exists to show whether a cutoff bunches people; a cutoff mid-bucket would hide that.
    for (const threshold of Object.values(TRUST_CLASS_THRESHOLDS)) {
      expect(REPUTATION_POINT_BUCKETS).toContain(threshold);
    }
  });

  it('hinges the contradiction histogram on the flag threshold', () => {
    const spec = METRICS.contradiction_count_hist;
    expect(spec.edges).toContain(CONTRADICTION_FLAG_THRESHOLD);
  });

  it('keeps every bucket-edge array strictly ascending', () => {
    for (const key of METRIC_KEYS) {
      const edges = METRIC_SPECS[key].edges;
      if (!edges) continue;
      for (let i = 1; i < edges.length; i++) {
        expect(edges[i]).toBeGreaterThan(edges[i - 1] as number);
      }
    }
  });
});

describe('the metric vocabulary', () => {
  it('gives every bucketed metric its edges, and no other metric any', () => {
    for (const key of METRIC_KEYS) {
      const spec = METRIC_SPECS[key];
      expect(spec.shape === 'buckets').toBe(spec.edges !== undefined);
    }
  });

  it('describes every metric — the control-room renders the description, so a blank one is a bug', () => {
    for (const key of METRIC_KEYS) {
      expect(METRICS[key].label.length).toBeGreaterThan(0);
      expect(METRICS[key].description.length).toBeGreaterThan(20);
    }
  });

  it('describes every metric in plain words — the console draws them, so no code names', () => {
    // A backtick, a field path (`meta.capped`), a constant (`POINT_WEIGHTS`), a camelCase or a
    // snake_case name, a setting's value (`=6`), a decision number or a phase token: the page draws
    // the description to a person, not a developer.
    const code =
      /`|\bmeta\.|\b[A-Z][A-Z0-9]*_[A-Z0-9_]+\b|\b[a-z]+[A-Z][A-Za-z0-9]*\b|\b[a-z]+_[a-z_]+\b|=\d|\bD\d{1,3}\b|\b[AB]\d{2}|\bPhase[- ]\d|§/;
    for (const key of METRIC_KEYS) {
      expect({ key, description: METRICS[key].description }).not.toEqual(
        expect.objectContaining({ description: expect.stringMatching(code) }),
      );
    }
  });

  it('splits the keys into exactly three families, so every metric has exactly one writer', () => {
    // The real invariant is not "there are two families" but "no key is left without a writer, and
    // no key has two". A third family (A07a's external catalog measurements) is admitted by naming
    // it here; a key that belonged to none would still fail, which is the point.
    expect(COUNTER_METRIC_KEYS.length).toBeGreaterThan(0);
    expect(ROLLUP_METRIC_KEYS.length).toBeGreaterThan(0);
    expect(COUNTER_METRIC_KEYS.every((k) => METRICS[k].kind === 'counter')).toBe(true);
    expect(ROLLUP_METRIC_KEYS.every((k) => METRICS[k].kind === 'rollup')).toBe(true);
    expect(EXTERNAL_METRIC_KEYS.every((k) => METRICS[k].kind === 'external')).toBe(true);

    const families = [COUNTER_METRIC_KEYS, ROLLUP_METRIC_KEYS, EXTERNAL_METRIC_KEYS];
    expect(families.reduce((n, f) => n + f.length, 0)).toBe(METRIC_KEYS.length);
    // …and disjoint, so nothing is written twice.
    expect(new Set(families.flat()).size).toBe(METRIC_KEYS.length);
  });
});

describe('countBy', () => {
  it('tallies occurrences and omits absent keys', () => {
    expect(countBy(['a', 'b', 'a', 'a'])).toEqual({ a: 3, b: 1 });
    expect(countBy([])).toEqual({});
  });
});

describe('rate', () => {
  it('is the share of the total', () => {
    expect(rate(1, 4)).toBe(0.25);
  });

  it('reads a zero denominator as no-attempts, never NaN on an axis', () => {
    expect(rate(0, 0)).toBe(0);
  });
});

describe('hoursBetween', () => {
  it('measures elapsed hours', () => {
    expect(hoursBetween(0, DAY_MS)).toBe(24);
  });

  it('floors clock skew at zero rather than charting a negative age', () => {
    expect(hoursBetween(DAY_MS, 0)).toBe(0);
  });
});

describe('wasOpenDuring', () => {
  const from = Date.parse('2026-01-15T00:00:00Z');
  const to = from + DAY_MS;

  it('counts a ticket on the day it was filed and on the day it was resolved', () => {
    const span = { openedAt: from - 3 * DAY_MS, closedAt: from + 60_000 };
    expect(wasOpenDuring(span, from, to)).toBe(true);
    expect(wasOpenDuring(span, from - 3 * DAY_MS, from - 2 * DAY_MS)).toBe(true);
  });

  it('counts a ticket still open on every day since it was filed', () => {
    expect(wasOpenDuring({ openedAt: from - 30 * DAY_MS }, from, to)).toBe(true);
  });

  it('leaves out a ticket filed after the day, or resolved before it began', () => {
    expect(wasOpenDuring({ openedAt: to }, from, to)).toBe(false);
    expect(wasOpenDuring({ openedAt: from - DAY_MS, closedAt: from }, from, to)).toBe(false);
  });

  it('is exactly "the open span and the day share an instant"', () => {
    // Brute force over a small integer clock: the span [o, c) and the day [f, t) share a whole
    // instant iff some integer x sits in both.
    const instant = fc.integer({ min: 0, max: 40 });
    fc.assert(
      fc.property(
        instant,
        fc.option(instant, { nil: undefined }),
        instant,
        fc.integer({ min: 1, max: 12 }),
        (openedAt, closedAt, dayFrom, length) => {
          const dayTo = dayFrom + length;
          const end = closedAt ?? 100;
          let shared = false;
          for (let x = 0; x < 100; x++) {
            if (x >= openedAt && x < end && x >= dayFrom && x < dayTo) shared = true;
          }
          expect(wasOpenDuring({ openedAt, closedAt }, dayFrom, dayTo)).toBe(shared);
        },
      ),
    );
  });
});

describe('onceADay', () => {
  it('answers yes once per UTC day, and again at the first ask after midnight', () => {
    const due = onceADay();
    const day = Date.parse('2026-01-15T00:00:00Z');
    expect(due(day + 1)).toBe(true);
    expect(due(day + 12 * 3_600_000)).toBe(false);
    expect(due(day + DAY_MS - 1)).toBe(false);
    expect(due(day + DAY_MS)).toBe(true);
    expect(due(day + DAY_MS + 60_000)).toBe(false);
  });

  it('keeps one latch per caller', () => {
    const a = onceADay();
    const b = onceADay();
    const now = Date.parse('2026-01-15T09:00:00Z');
    expect(a(now)).toBe(true);
    expect(b(now)).toBe(true);
  });
});
