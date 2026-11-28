import { describe, expect, it } from 'vitest';

import {
  cronRunOf,
  EVERY_JOB_LISTED,
  validateWeatherSearch,
  WEATHER_JOBS,
  weatherHref,
  weatherJobOf,
} from './weatherSearch';

const RUN = 'k00000000000000000000000000000001';

describe('Machinery › Weather’s search', () => {
  it('keeps a cron and a run, and drops everything else', () => {
    expect(
      validateWeatherSearch({ job: 'refresh nws alerts', run: RUN, granule: 'x', q: 'y' }),
    ).toEqual({ job: 'refresh nws alerts', run: RUN });
    expect(validateWeatherSearch({})).toEqual({});
  });

  it('takes each of the seven crons by its registry name, trimmed', () => {
    expect(WEATHER_JOBS).toHaveLength(7);
    expect(EVERY_JOB_LISTED).toBe(true);
    for (const job of WEATHER_JOBS) expect(weatherJobOf(` ${job} `)).toBe(job);
  });

  it('drops a cron the page doesn’t draw, and a value of the wrong shape', () => {
    expect(weatherJobOf('prune weather cache')).toBeNull();
    expect(weatherJobOf('Refresh NWS alerts')).toBeNull();
    expect(weatherJobOf(3)).toBeNull();
    expect(cronRunOf('not an id!')).toBeNull();
    expect(cronRunOf(7)).toBeNull();
    expect(cronRunOf(` ${RUN} `)).toBe(RUN);
    expect(validateWeatherSearch({ job: 'nope', run: 'no' })).toEqual({});
  });

  it('builds the page’s URL for a cron, and for one of its runs', () => {
    expect(weatherHref('refresh nws alerts')).toBe(
      '/admin/machinery/weather?job=refresh+nws+alerts',
    );
    expect(weatherHref('repair weather archive gaps', RUN)).toBe(
      `/admin/machinery/weather?job=repair+weather+archive+gaps&run=${RUN}`,
    );
  });
});
