/**
 * A Post's lakes, each read once (`PostLakes`, B07-2 follow-up): a full Post on one of the
 * largest outlines we carry fits Convex's read limit, each lake's card counts every member once
 * they are all in, and a dormant lake wakes once, after its first Report is written.
 */
import { POST_MAX_REPORTS, REPORT_NOTES_MAX_CHARS, standingOf } from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { POST_SEARCH_TEXT_MAX_CHARS } from './lib/postSync';
import { PostLakes } from './lib/reportWrite';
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
  test('a full Post on one of the largest outlines fit the read limit', async () => {
    const t = convexTest(schema, modules);
    await profileFor(t, 'skater');
    const lake = await seedLake(t, 5, 7_000);
    const { reportIds } = await t.withIdentity({ subject: 'skater' }).mutation(api.posts.create, {
      idempotencyKey: 'big',
      reports: Array.from({ length: POST_MAX_REPORTS }, (_, i) => at(lake, i + 1)),
    });
    expect(reportIds).toHaveLength(POST_MAX_REPORTS);
  });

  /** As long as a person can make one: every chip, reading and sighting, each with its note, and the notes full. */
  const longest = (waterBodyId: Id<'waterBodies'>, n: number) => {
    const noted = (k: number) => ({
      where: { point: { coord: { lat: 0.5 + k / 1000, lng: 0.5 }, radiusMeters: 40 } },
      note: `${k} ${'word '.repeat(54)}`.trim(),
    });
    const many = <V>(count: number, of: (k: number) => V) =>
      Array.from({ length: count }, (_, k) => of(k));
    return {
      ...at(waterBodyId, n),
      notes: 'n'.repeat(REPORT_NOTES_MAX_CHARS),
      sightings: many(30, (k) => ({ type: 'frozen' as const, ...noted(k) })),
      iceTypes: many(30, (k) => ({ type: 'black_ice' as const, ...noted(k) })),
      surfaceTags: many(30, (k) => ({ type: 'glass' as const, ...noted(k) })),
      iceThickness: {
        readings: many(50, (k) => ({
          valueCm: 12 + k / 10,
          method: 'measured' as const,
          ...noted(k),
        })),
      },
    };
  };

  test('the longest post a person can write is made, reworded and deleted whole, with its lakes put right', async () => {
    const t = convexTest(schema, modules);
    await profileFor(t, 'skater');
    const lakes = [await seedLake(t, 1, 1_000), await seedLake(t, 1, 1_000)];
    const as = t.withIdentity({ subject: 'skater' });
    const { postId, reportIds } = await as.mutation(api.posts.create, {
      idempotencyKey: 'longest',
      title: 'Every pond in town',
      body: 'b'.repeat(20_000),
      reports: Array.from({ length: POST_MAX_REPORTS }, (_, i) =>
        longest(lakes[i % 2] as Id<'waterBodies'>, i + 1),
      ),
    });
    const post = () => t.run((ctx) => ctx.db.get(postId));
    const made = await post();
    // Its words are searched as far as a row can hold them, the reports' own telling first.
    expect(made?.searchText?.length).toBeLessThanOrEqual(POST_SEARCH_TEXT_MAX_CHARS);
    expect(
      made?.searchText?.split('\n').filter((w) => w === 'n'.repeat(REPORT_NOTES_MAX_CHARS)),
    ).toHaveLength(POST_MAX_REPORTS);
    await as.mutation(api.posts.update, { postId, title: 'Most of the ponds in town' });
    expect((await post())?.searchText).toContain('Most of the ponds in town');

    await as.mutation(api.posts.remove, { postId });
    expect((await post())?.moderationStatus).toBe('removed');
    for (const id of reportIds) {
      const report = await t.run((ctx) => ctx.db.get(id));
      expect(report?.moderationStatus).toBe('removed');
      expect(report?.authorDeletedAt).toBeGreaterThanOrEqual(T0);
      expect(report?.eraseAt).toBeGreaterThan(T0);
    }
    for (const id of lakes)
      expect((await t.run((ctx) => ctx.db.get(id)))?.summary?.recentReportCount ?? 0).toBe(0);
  });

  test('each report is matched with other people’s in its own window, and never with its author’s', async () => {
    const t = convexTest(schema, modules);
    const me = await profileFor(t, 'skater');
    const other = await profileFor(t, 'other');
    const lake = await seedLake(t, 1, 200);
    const agreed = (n: number) => ({ ...at(lake, n), skateQuality: 'good' as const });
    const theirs = await t.withIdentity({ subject: 'other' }).mutation(api.posts.create, {
      idempotencyKey: 'theirs',
      reports: [agreed(1)],
    });
    // Nine days on: one from within a week of theirs, and today's, which nobody else was there for.
    vi.setSystemTime(T0 + 9 * 24 * HOUR);
    const { reportIds } = await t.withIdentity({ subject: 'skater' }).mutation(api.posts.create, {
      idempotencyKey: 'mine',
      reports: [agreed(-3 * 24), agreed(1 - 9 * 24)],
    });
    const events = await t.run((ctx) => ctx.db.query('pointEvents').collect());
    const matched = events
      .filter((event) => event.reason === 'report_corroborated')
      .map((event) => [event.userId, event.refId]);
    expect(matched).toHaveLength(2);
    expect(matched).toEqual(
      expect.arrayContaining([
        [me, reportIds[0]],
        [other, theirs.reportIds[0]],
      ]),
    );
  });

  test('a visit too old to post widens what’s read for the ones that can by nothing', async () => {
    const read: number[] = [];
    const bound = (at: number) => {
      read.push(at);
      return range;
    };
    const range = {
      eq: () => range,
      gte: (_: string, at: number) => bound(at),
      lte: (_: string, at: number) => bound(at),
    };
    const rows = { order: () => ({ collect: async () => [] }) };
    const query = () => ({
      withIndex: (_: string, f: (q: typeof range) => unknown) => {
        f(range);
        return rows;
      },
    });
    const waterBodyId = 'lake' as Id<'waterBodies'>;
    const visit = (at: number) => ({ waterBodyId, skateEndTime: at });
    const day = 24 * HOUR;
    const lakes = new PostLakes(
      { db: { query } } as never,
      [visit(T0 - HOUR), visit(T0 - 2 * day), visit(T0 - 90 * day)],
      T0,
    );
    const mine = { ...visit(T0 - HOUR), authorId: 'me' } as unknown as Doc<'reports'>;
    await lakes.othersNear(mine, T0 - HOUR - day, T0 - HOUR + day);
    expect(read).toEqual([T0 - 3 * day, T0 - HOUR + day]);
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
