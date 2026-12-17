import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import {
  DEV_REFRESH_STATES,
  holdsTheButton,
  isRefreshRunUrl,
  REFRESH_RUNS_URL,
  RUN_SILENT_MS,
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
