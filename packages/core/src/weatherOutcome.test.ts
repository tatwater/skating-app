import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  causeTotal,
  HAZARD_WEATHER_JOB,
  NWS_ALERTS_JOB,
  successTotal,
  WEATHER_SUCCESS_KEYS,
  weatherRunFailed,
} from './weatherOutcome';

const JOBS = Object.keys(WEATHER_SUCCESS_KEYS);
const cause = (count: number) => ({ count });

describe('weatherRunFailed (B01-8d-1)', () => {
  it('dev’s tick: 0 refreshed, 5 of 5 turned away, reads failed', () => {
    expect(
      weatherRunFailed(HAZARD_WEATHER_JOB, { refreshed: 0, failed: 5, calls: 5 }, [cause(5)]),
    ).toBe(true);
  });

  it('some landed and some failed: ok, with its failed count', () => {
    expect(weatherRunFailed(HAZARD_WEATHER_JOB, { refreshed: 1, failed: 4 }, [cause(4)])).toBe(
      false,
    );
    expect(weatherRunFailed(NWS_ALERTS_JOB, { states: 1, statesFailed: 4 }, [cause(4)])).toBe(
      false,
    );
  });

  it('nothing to do is ok; a job that isn’t a weather job never takes the rule', () => {
    for (const job of JOBS) expect(weatherRunFailed(job, {}, [])).toBe(false);
    expect(weatherRunFailed('sweep orphan photos', {}, [cause(3)])).toBe(false);
  });

  it('every reporting weather job is named, each with its own success counts', () => {
    expect(JOBS.sort()).toEqual(
      [
        'append daily bay weather archive',
        'append daily weather archive',
        'reconcile weather cell registry',
        'refresh hazard weather',
        'refresh nws alerts',
        'repair weather archive gaps',
      ].sort(),
    );
  });

  it('a malformed count or cause reads as 0, never as a success or a failure', () => {
    expect(successTotal(HAZARD_WEATHER_JOB, { refreshed: Number.NaN })).toBe(0);
    expect(successTotal(HAZARD_WEATHER_JOB, { refreshed: -2 })).toBe(0);
    expect(causeTotal([cause(Number.POSITIVE_INFINITY), cause(-1), cause(2)])).toBe(2);
    expect(causeTotal(undefined)).toBe(0);
  });

  it('is exactly “no success counted, and a failure counted”, for every job and any counts', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...JOBS),
        fc.dictionary(
          fc.constantFrom(
            'refreshed',
            'states',
            'cellsStored',
            'filled',
            'borrowed',
            'partialFilled',
            'cellsFilter',
            'cellsBrowse',
            'failed',
            'cellsFailed',
            'holes',
          ),
          fc.nat(50),
        ),
        fc.array(fc.nat(10), { maxLength: 4 }),
        (job, counts, causeCounts) => {
          const succeeded = (WEATHER_SUCCESS_KEYS[job] ?? []).some((k) => (counts[k] ?? 0) > 0);
          const failed = causeCounts.some((n) => n > 0);
          return weatherRunFailed(job, counts, causeCounts.map(cause)) === (!succeeded && failed);
        },
      ),
    );
  });
});
