import { describe, expect, it } from 'vitest';
import {
  conditionsSourceLine,
  conditionsWords,
  describeSnow,
  formatConditions,
  formatDurationLabel,
  formatSkateTime,
  formatSkateWindow,
  formatThicknessReading,
  humanizeEnum,
  PRECIP_LABELS,
  SKATE_QUALITY_LABELS,
  SKY_LABELS,
  skatedByItsEvidence,
  THICKNESS_METHOD_LABELS,
  timeOnIce,
} from './reportView';
import { OBSERVED_FROM } from './types';
import { inchesToCm } from './units';

describe('humanizeEnum', () => {
  it('sentence-cases a snake_case token', () => {
    expect(humanizeEnum('black_ice')).toBe('Black ice');
    expect(humanizeEnum('orange_peel')).toBe('Orange peel');
  });

  it('handles a single-word token', () => {
    expect(humanizeEnum('glass')).toBe('Glass');
  });
});

describe('label maps', () => {
  it('cover every level with reader-facing wording', () => {
    expect(SKATE_QUALITY_LABELS.great).toBe('Great');
    expect(SKY_LABELS.partly_cloudy).toBe('Partly cloudy');
    expect(PRECIP_LABELS.none).toBe('None');
    expect(THICKNESS_METHOD_LABELS.estimated).toBe('estimated');
  });
});

describe('formatThicknessReading', () => {
  it('formats a single measured value in inches', () => {
    // 4″ exactly → 10.16 cm stored; round-trips to "4″ (measured)".
    expect(formatThicknessReading({ valueCm: inchesToCm(4), method: 'measured' })).toBe(
      '4″ (measured)',
    );
  });

  it('formats a min–max range in inches with the method', () => {
    expect(
      formatThicknessReading({ minCm: inchesToCm(2), maxCm: inchesToCm(4), method: 'estimated' }),
    ).toBe('about 2–4″ (estimated)');
  });

  it('prefers the single value when (defensively) both value and range are present', () => {
    expect(
      formatThicknessReading({ valueCm: inchesToCm(3), minCm: 1, maxCm: 2, method: 'measured' }),
    ).toBe('3″ (measured)');
  });

  it('returns null for a reading with nothing to show', () => {
    expect(formatThicknessReading({ method: 'measured' })).toBeNull();
    expect(formatThicknessReading({ method: 'poke' })).toBeNull();
  });

  it('formats a lower bound as “4″+” (D195)', () => {
    expect(formatThicknessReading({ minCm: inchesToCm(4), method: 'estimated' })).toBe(
      'about 4″+ (estimated)',
    );
  });

  it('leads a poke reading with its count, inches beside it when the skater guessed (D195)', () => {
    expect(formatThicknessReading({ method: 'poke', pokeCount: 5 })).toBe('5 pokes (poke test)');
    // Somebody else's says so, whatever it is.
    expect(formatThicknessReading({ method: 'told', valueCm: 10.16 })).toBe(
      '4″ (told by someone else)',
    );
    expect(formatThicknessReading({ method: 'told', supportable: false })).toBe(
      'Didn’t hold (told by someone else)',
    );
    expect(formatThicknessReading({ method: 'told', supportable: true })).toBe(
      'Held (told by someone else)',
    );
    expect(formatThicknessReading({ method: 'poke', pokeCount: 1 })).toBe('1 poke (poke test)');
    expect(
      formatThicknessReading({
        method: 'poke',
        pokeCount: 3,
        minCm: inchesToCm(3),
        maxCm: inchesToCm(4),
      }),
    ).toBe('3 pokes, about 3–4″ (poke test)');
  });

  it('says whether it held the skater, on its own when that is all there is', () => {
    expect(
      formatThicknessReading({ valueCm: inchesToCm(4), method: 'measured', supportable: true }),
    ).toBe('4″ (measured), held');
    expect(formatThicknessReading({ method: 'poke', pokeCount: 2, supportable: false })).toBe(
      '2 pokes (poke test), didn’t hold',
    );
    expect(formatThicknessReading({ method: 'estimated', supportable: true })).toBe('Held');
    expect(formatThicknessReading({ method: 'estimated', supportable: false })).toBe('Didn’t hold');
  });
});

describe('formatConditions', () => {
  it('renders only the populated fields, imperial + humanized', () => {
    const rows = formatConditions({
      airTempC: 0,
      windSpeedKph: 16.09344, // 10 mph
      windDir: 'NW',
      sky: 'overcast',
      precip: 'snow',
      source: 'user',
    });
    expect(rows).toEqual([
      { label: 'Air temp', value: '32°F' },
      { label: 'Wind', value: '10 mph NW' },
      { label: 'Sky', value: 'Overcast' },
      { label: 'Precip', value: 'Snow' },
    ]);
  });

  it('omits wind direction when absent and skips blank fields', () => {
    const rows = formatConditions({ windSpeedKph: 16.09344, source: 'user' });
    expect(rows).toEqual([{ label: 'Wind', value: '10 mph' }]);
  });

  it('returns an empty list when nothing was recorded', () => {
    expect(formatConditions({ source: 'user' })).toEqual([]);
  });

  it('says the same in one line', () => {
    expect(
      conditionsWords({
        airTempC: 0,
        windSpeedKph: 16.09344,
        windDir: 'NW',
        sky: 'partly_cloudy',
        source: 'user',
      }),
    ).toEqual(['32°F', 'wind 10 mph NW', 'partly cloudy']);
  });

  it('says whose it is, and a row from before the source was kept is the skater’s', () => {
    expect(conditionsSourceLine('openmeteo')).toBe('Weather from Open-Meteo');
    expect(conditionsSourceLine('user')).toBe('Given by the skater.');
    expect(conditionsSourceLine(undefined)).toBe('Given by the skater.');
  });
});

describe('formatSkateTime', () => {
  it('formats a timestamp deterministically in a fixed zone', () => {
    // 2026-01-05T19:30:00Z → 2:30 PM in America/New_York.
    const ms = Date.UTC(2026, 0, 5, 19, 30);
    expect(formatSkateTime(ms, 'America/New_York')).toBe('Jan 5, 2026, 2:30 PM');
  });

  it('renders in the local zone when none is given', () => {
    const ms = Date.UTC(2026, 0, 5, 19, 30);
    // Exact wording is locale/zone-dependent; assert it produced a non-empty string.
    expect(formatSkateTime(ms)).toMatch(/2026/);
  });
});

describe('formatDurationLabel', () => {
  it('formats minutes-only, hours-only, and mixed spans', () => {
    expect(formatDurationLabel(45)).toBe('45m');
    expect(formatDurationLabel(60)).toBe('1h');
    expect(formatDurationLabel(90)).toBe('1h 30m');
    expect(formatDurationLabel(150)).toBe('2h 30m');
  });

  it('rounds to the nearest minute and floors at zero', () => {
    expect(formatDurationLabel(29.6)).toBe('30m');
    expect(formatDurationLabel(-5)).toBe('0m');
  });
});

describe('formatSkateWindow', () => {
  it('returns the derived duration when a start is present', () => {
    const end = Date.UTC(2026, 0, 5, 16, 0);
    expect(formatSkateWindow(end, end - 90 * 60_000)).toBe('1h 30m');
  });

  it('returns null with no start (end-only report)', () => {
    expect(formatSkateWindow(Date.UTC(2026, 0, 5, 16, 0))).toBeNull();
  });

  it('returns null for a zero or inverted span', () => {
    const end = Date.UTC(2026, 0, 5, 16, 0);
    expect(formatSkateWindow(end, end)).toBeNull();
    expect(formatSkateWindow(end, end + 60_000)).toBeNull();
  });
});

describe('timeOnIce', () => {
  const end = Date.UTC(2026, 0, 5, 16, 0);
  const times = { skateEndTime: end, skateStartTime: end - 90 * 60_000 };

  it('is how long they were out, for a report from the ice or one that doesn’t say', () => {
    expect(timeOnIce(times)).toBe('1h 30m');
    expect(timeOnIce({ ...times, observedFrom: 'on_ice' })).toBe('1h 30m');
    expect(timeOnIce({ skateEndTime: end })).toBeNull();
  });

  it('is never said of someone who wasn’t on it', () => {
    for (const observedFrom of OBSERVED_FROM.filter((from) => from !== 'on_ice'))
      expect(timeOnIce({ ...times, observedFrom })).toBeNull();
  });
});

describe('skatedByItsEvidence', () => {
  const end = Date.UTC(2026, 0, 5, 16, 0);
  const start = end - 90 * 60_000;
  const tracked = { source: 'activity', skateEndTime: end };
  const timed = { source: 'native', skateStartTime: start, skateEndTime: end };
  const both = { ...tracked, skateStartTime: start };
  const neither = { source: 'native', skateEndTime: end };

  it.each([
    ['a track', tracked],
    ['a start and an end', timed],
    ['both', both],
    ['neither', neither],
  ])('takes the answer over what it carries: %s', (_, evidence) => {
    expect(skatedByItsEvidence({ ...evidence, observedFrom: 'on_ice' })).toBe(true);
    for (const observedFrom of OBSERVED_FROM.filter((from) => from !== 'on_ice'))
      expect(skatedByItsEvidence({ ...evidence, observedFrom })).toBe(false);
  });

  it('goes by a track, or by both times, when nobody answered', () => {
    expect(skatedByItsEvidence(tracked)).toBe(true);
    expect(skatedByItsEvidence(timed)).toBe(true);
    expect(skatedByItsEvidence(both)).toBe(true);
  });

  it('is not a skate on one time alone', () => {
    expect(skatedByItsEvidence(neither)).toBe(false);
    expect(skatedByItsEvidence({ source: 'imported', skateEndTime: end })).toBe(false);
    expect(skatedByItsEvidence({ source: 'native', skateStartTime: start })).toBe(false);
  });
});

describe('describeSnow (D194, one line for the sheet and the detail)', () => {
  it('reads coverage, impediment, drifts, depth and the plowed path in that order', () => {
    expect(
      describeSnow({
        coverage: 'lanes',
        impediment: 'slowed_me',
        drifts: 'avoidable',
        depthCm: 2.54,
        plowedPath: true,
      }),
    ).toBe('Lanes through it · slowed me · drifts avoidable · ~1″ · plowed path');
  });
  it('a dusting is a dusting, "no drifts" is not news, and nothing is null', () => {
    expect(describeSnow({ depthCm: 0.5 })).toBe('a dusting');
    // A typed zero (a pre-A10 report) is no snow, not a dusting.
    expect(describeSnow({ depthCm: 0 })).toBe('0″');
    expect(describeSnow({ coverage: 'none', drifts: 'none' })).toBe('None');
    expect(describeSnow({})).toBeNull();
  });
});
