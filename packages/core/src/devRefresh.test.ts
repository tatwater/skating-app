import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import {
  DEV_REFRESH_STATES,
  holdsTheButton,
  isRefreshRunUrl,
  REFRESH_RUNS_URL,
  RUN_SILENT_MS,
  reviewRefreshCounts,
  START_WAIT_MS,
  shownState,
} from './devRefresh';

/** Dev's refresh: when a run holds the button, what the page calls it, and the run links it keeps. */

const RUN_URL = 'https://github.com/tatwater/skating-app/actions/runs/123456';

describe('the rules', () => {
  test('a run holds the button only while it may still move', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...DEV_REFRESH_STATES),
        fc.integer({ min: 0, max: 10 * RUN_SILENT_MS }),
        fc.integer({ min: 0, max: 10 * RUN_SILENT_MS }),
        (state, sinceRequest, sinceUpdate) => {
          const now = 100 * RUN_SILENT_MS;
          const run = { state, requestedAt: now - sinceRequest, updatedAt: now - sinceUpdate };
          const holds = holdsTheButton(run, now);
          const shown = shownState(run, now);
          if (state === 'requested') {
            expect(holds).toBe(sinceRequest < START_WAIT_MS);
            expect(shown).toBe(holds ? 'requested' : 'notStarted');
          } else if (state === 'running') {
            expect(holds).toBe(sinceUpdate < RUN_SILENT_MS);
            expect(shown).toBe(holds ? 'running' : 'lost');
          } else {
            expect(holds).toBe(false);
            expect(shown).toBe(state);
          }
        },
      ),
    );
  });

  test('a run URL is this repository’s, exactly', () => {
    expect(isRefreshRunUrl(RUN_URL)).toBe(true);
    for (const url of [
      'https://github.com/tatwater/skating-app/actions/runs/',
      'https://github.com/tatwater/skating-app/actions/runs/1/attempts/2',
      'https://github.com/other/skating-app/actions/runs/1',
      'http://github.com/tatwater/skating-app/actions/runs/1',
      'https://github.com.evil.example/tatwater/skating-app/actions/runs/1',
    ]) {
      expect(isRefreshRunUrl(url)).toBe(false);
    }
    expect(REFRESH_RUNS_URL).toBe(
      'https://github.com/tatwater/skating-app/actions/workflows/refresh-dev.yml',
    );
  });
});

describe('what a run’s counts say', () => {
  const jobs = new Set(['bodyLibraryQueue', 'weatherCache']);
  const devJobsWrite = (t: string) => jobs.has(t);

  test('only a table dev’s jobs write is explained by them; any other difference needs a look', () => {
    expect(
      reviewRefreshCounts(
        [
          { table: 'waterBodies', before: 10, imported: 12, after: 12 },
          { table: 'bodyLibraryQueue', before: 3, imported: 5, after: 0 },
          { table: 'weatherCache', before: 1, imported: 4, after: 6 },
          { table: 'putIns', before: 8, imported: 8, after: 9 },
          { table: 'regionStats', before: 2, imported: 4, after: 0 },
        ],
        devJobsWrite,
      ),
    ).toEqual({
      devJobs: ['bodyLibraryQueue', 'weatherCache'],
      unexplained: ['putIns', 'regionStats'],
      emptied: ['regionStats'],
    });
  });

  test('rows left in a table production’s copy emptied need a look, even one dev’s jobs write', () => {
    expect(
      reviewRefreshCounts(
        [
          { table: 'weatherCache', imported: 0, after: 2 },
          { table: 'putIns', imported: 0, after: 1 },
          { table: 'parkingAreas', imported: 0, after: 0 },
        ],
        devJobsWrite,
      ),
    ).toEqual({ devJobs: [], unexplained: ['putIns', 'weatherCache'], emptied: [] });
  });

  test('a table with no count to compare needs a look', () => {
    expect(
      reviewRefreshCounts(
        [
          { table: 'weatherCache', before: 1, imported: 2 },
          { table: 'putIns', after: 3 },
        ],
        devJobsWrite,
      ),
    ).toEqual({ devJobs: [], unexplained: ['putIns', 'weatherCache'], emptied: [] });
  });

  test('every table that moved is in exactly one list; one that didn’t is in none', () => {
    const count = fc.option(fc.nat({ max: 5 }), { nil: undefined });
    fc.assert(
      fc.property(
        fc.uniqueArray(
          fc.record({
            table: fc.constantFrom('a', 'b', 'c', 'bodyLibraryQueue', 'weatherCache'),
            imported: count,
            after: count,
          }),
          { selector: (t) => t.table },
        ),
        (tables) => {
          const r = reviewRefreshCounts(tables, devJobsWrite);
          for (const t of tables) {
            const moved =
              t.imported === undefined || t.after === undefined || t.imported !== t.after;
            const lists =
              Number(r.devJobs.includes(t.table)) + Number(r.unexplained.includes(t.table));
            expect(lists).toBe(moved ? 1 : 0);
            if (r.devJobs.includes(t.table)) expect(devJobsWrite(t.table)).toBe(true);
            if (r.emptied.includes(t.table)) expect(r.unexplained).toContain(t.table);
          }
        },
      ),
    );
  });
});
