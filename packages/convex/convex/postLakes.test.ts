/**
 * A Post's lakes, each read once (`PostLakes`, B07-2 follow-up): a ten-Report Post on one of the
 * largest outlines we carry fits Convex's read limit, each lake's card counts every member once
 * they are all in, and a dormant lake wakes once, after its first Report is written.
 */
import { standingOf } from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { profileFor } from './limits.testing';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');

const T0 = Date.UTC(2027, 0, 12, 15);
const HOUR = 3_600_000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});
afterEach(() => {
  vi.useRealTimers();
});

type T = ReturnType<typeof convexTest>;

const REPORT = {
  suitability: 'experienced_only' as const,
  surfaceTags: ['glass' as const],
  observedFrom: 'on_ice' as const,
  // Located, so it reads the outline's frame, and a sighting no pin takes.
  sightings: [{ type: 'frozen' as const, where: { sector: 'S' as const } }],
  conditions: { airTempC: -6, source: 'user' as const },
};

/** A ring of `n` points round (lng, lat), radius `r` degrees, closed. */
function ring(lng: number, lat: number, r: number, n: number): number[][] {
  const pts = Array.from({ length: n }, (_, k) => {
    const a = (2 * Math.PI * k) / n;
    const w = 1 + 0.02 * Math.sin(17 * a);
    return [lng + r * w * Math.cos(a), lat + r * w * Math.sin(a)];
  });
  return [...pts, pts[0] as number[]];
}

/**
 * A lake of `parts` shores of `points` each. Five of 7,000 is about 0.6 MiB as Convex stores it —
 * past the largest outline dev holds (≈290 KB) and the corpus's (Casco Bay, ≈450 KB).
 */
async function seedLake(
  t: T,
  parts: number,
  points: number,
  extra: Partial<Doc<'waterBodies'>> = {},
): Promise<Id<'waterBodies'>> {
  const shores = Array.from({ length: parts }, (_, j) => [ring(0.5 + j * 0.3, 0.5, 0.1, points)]);
  return t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      source: 'osm',
      name: 'Big Lake',
      searchText: 'big lake',
      type: 'lakePond',
      polygon:
        parts === 1
          ? { type: 'Polygon', coordinates: shores[0] as number[][][] }
          : { type: 'MultiPolygon', coordinates: shores },
      bbox: { minLat: 0.38, minLng: 0.38, maxLat: 0.62, maxLng: 0.62 + (parts - 1) * 0.3 },
      centroid: { lat: 0.5, lng: 0.5 },
      interiorPoint: { lat: 0.5, lng: 0.5 },
      dedupStatus: 'clean',
      createdAt: T0,
      ...extra,
    }),
  );
}

const at = (waterBodyId: Id<'waterBodies'>, n: number) => ({
  ...REPORT,
  waterBodyId,
  skateEndTime: T0 - n * HOUR,
});

describe('a Post reads each of its lakes once', () => {
  test('ten Reports on one of the largest outlines fit the read limit', async () => {
    const t = convexTest(schema, modules);
    await profileFor(t, 'skater');
    const lake = await seedLake(t, 5, 7_000);
    const { reportIds } = await t.withIdentity({ subject: 'skater' }).mutation(api.posts.create, {
      idempotencyKey: 'big',
      reports: Array.from({ length: 10 }, (_, i) => at(lake, i + 1)),
    });
    expect(reportIds).toHaveLength(10);
  });

  test('each lake’s card counts every member, recomputed once they are all in', async () => {
    const t = convexTest(schema, modules);
    await profileFor(t, 'skater');
    const a = await seedLake(t, 1, 200);
    const b = await seedLake(t, 1, 200);
    await t.withIdentity({ subject: 'skater' }).mutation(api.posts.create, {
      idempotencyKey: 'two-lakes',
      reports: [at(a, 1), at(b, 2), at(a, 3), at(a, 4), at(b, 5)],
    });
    const card = async (id: Id<'waterBodies'>) =>
      (await t.run((ctx) => ctx.db.get(id)))?.summary?.recentReportCount;
    expect(await card(a)).toBe(3);
    expect(await card(b)).toBe(2);
  });

  test('a dormant lake wakes once, by its first Report, and its members still reach favorites', async () => {
    const t = convexTest(schema, modules);
    await profileFor(t, 'skater');
    const fan = await profileFor(t, 'fan');
    const lake = await seedLake(t, 1, 200, { dormant: { since: T0 - HOUR, reason: 'inactive' } });
    await t.run((ctx) =>
      ctx.db.insert('waterBodyFavorites', { userId: fan, waterBodyId: lake, createdAt: T0 - HOUR }),
    );
    await t.withIdentity({ subject: 'skater' }).mutation(api.posts.create, {
      idempotencyKey: 'wake',
      reports: [at(lake, 1), at(lake, 2), at(lake, 3)],
    });
    const body = (await t.run((ctx) => ctx.db.get(lake))) as Doc<'waterBodies'>;
    expect(standingOf(body).standing).toBe('active');
    const activations = await t.run((ctx) =>
      ctx.db
        .query('moderationActions')
        .filter((q) => q.eq(q.field('action'), 'activate_body'))
        .collect(),
    );
    expect(activations).toHaveLength(1);
    expect(activations[0]?.metadata?.via).toBe('report');
    // The notifications saw the lake awake: the fan's favorite is queued for each member.
    const queued = await t.run((ctx) => ctx.db.query('notificationQueue').collect());
    expect(queued.filter((q) => q.userId === fan)).not.toHaveLength(0);
  });
});
