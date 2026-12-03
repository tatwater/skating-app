/**
 * **The card sweep reports what it changed** (B01-8h-1, provisional D412): *sweep body summaries*,
 * run by the cron dispatcher, is a run only when it refreshed a map card — its two counts and its
 * mode in words, never a body's name — and a quiet tick otherwise.
 */

import { convexTest } from 'convex-test';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { internal } from './_generated/api';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
const JOB = 'sweep body summaries';
/** Thursday 3 December 2026, mid-afternoon UTC. */
const T0 = Date.UTC(2026, 11, 3, 14, 20);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});
afterEach(() => {
  vi.useRealTimers();
});

const runsOf = (t: ReturnType<typeof harness>) =>
  t.run((ctx) =>
    ctx.db
      .query('cronRuns')
      .withIndex('by_job_started', (q) => q.eq('job', JOB))
      .collect(),
  );

test('a tick that refreshed nothing is quiet; one that refreshed a card is a run with both counts', async () => {
  const t = harness();
  // The one-time walk has run on this deployment (an empty corpus), so ticks read due rows only.
  await t.action(internal.waterBodies.sweepAllBodySummaries, {});

  await t.action(internal.cronRuns.tickAction, { job: JOB });
  expect(await runsOf(t)).toEqual([]);

  const waterBodyId = await t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      name: 'Lake Mascoma',
      searchText: 'Lake Mascoma',
      type: 'lakePond' as const,
      source: 'osm' as const,
      polygon: {
        type: 'Polygon',
        coordinates: [
          [
            [-0.01, -0.01],
            [0.01, -0.01],
            [0.01, 0.01],
            [-0.01, 0.01],
            [-0.01, -0.01],
          ],
        ],
      },
      bbox: { minLat: -0.01, minLng: -0.01, maxLat: 0.01, maxLng: 0.01 },
      centroid: { lat: 0, lng: 0 },
      states: ['NH'],
      dedupStatus: 'clean' as const,
      createdAt: T0,
    }),
  );
  await t.run((ctx) => ctx.db.insert('bodySummaryRefreshes', { waterBodyId, refreshAt: T0 - 1 }));
  vi.setSystemTime(T0 + 60_000);
  await t.action(internal.cronRuns.tickAction, { job: JOB });
  const runs = await runsOf(t);
  expect(runs).toHaveLength(1);
  expect(runs[0]).toMatchObject({
    outcome: 'ok',
    detail: 'Refreshed the map cards time changed',
    counts: { refreshed: 1, batches: 1 },
  });
  const json = JSON.stringify(runs);
  expect(json).not.toContain('Lake Mascoma');
  expect(json).not.toContain(waterBodyId);
});
