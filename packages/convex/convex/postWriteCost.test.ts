/**
 * What a Post may carry, and what reaches the map when it can't be sent (B07): the caps on a
 * Report's lists, asked before anything is read for them, and `posts.fileSightingPins` — one
 * Report's sighting pins on their own, which a later create bundles rather than filing twice.
 */
import {
  POST_MAX_PHOTOS,
  REPORT_CHIP_NOTE_MAX_CHARS,
  REPORT_MAX_CHIPS_PER_FIELD,
  REPORT_MAX_PHOTOS,
  REPORT_MAX_READINGS,
  sightingPinKey,
} from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api } from './_generated/api';
import type { Id } from './_generated/dataModel';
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

const world = () => convexTest(schema, modules);
type T = ReturnType<typeof world>;

const ME = { subject: 'skater' };

/** A round lake of 64 points about (0.5, 0.5). */
async function seedLake(t: T): Promise<Id<'waterBodies'>> {
  const ring = Array.from({ length: 64 }, (_, k) => {
    const a = (2 * Math.PI * k) / 64;
    return [0.5 + 0.05 * Math.cos(a), 0.5 + 0.05 * Math.sin(a)];
  });
  return t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      source: 'osm',
      name: 'Round Pond',
      searchText: 'round pond',
      type: 'lakePond',
      polygon: { type: 'Polygon', coordinates: [[...ring, ring[0] as number[]]] },
      bbox: { minLat: 0.45, minLng: 0.45, maxLat: 0.55, maxLng: 0.55 },
      centroid: { lat: 0.5, lng: 0.5 },
      interiorPoint: { lat: 0.5, lng: 0.5 },
      dedupStatus: 'clean',
      createdAt: T0,
    }),
  );
}

async function seedPhotos(t: T, uploaderId: Id<'profiles'>, n: number): Promise<Id<'photos'>[]> {
  return t.run(async (ctx) => {
    const storageId = await ctx.storage.store(new Blob(['x']));
    const ids: Id<'photos'>[] = [];
    for (let i = 0; i < n; i++) {
      ids.push(
        await ctx.db.insert('photos', {
          moderationStatus: 'visible' as const,
          storageId,
          thumbStorageId: storageId,
          uploaderId,
          placeOnMap: false,
          createdAt: T0,
        }),
      );
    }
    return ids;
  });
}

const OPEN_NORTH = { type: 'open' as const, where: { sector: 'N' as const } };

const report = (waterBodyId: Id<'waterBodies'>, extra: Record<string, unknown> = {}) => ({
  waterBodyId,
  skateEndTime: T0 - HOUR,
  observedFrom: 'on_ice' as const,
  suitability: 'experienced_only' as const,
  surfaceTags: ['glass' as const],
  conditions: { airTempC: -6, source: 'user' as const },
  ...extra,
});

const hazardsOn = (t: T, lake: Id<'waterBodies'>) =>
  t.run((ctx) =>
    ctx.db
      .query('hazards')
      .withIndex('by_water_body_status', (q) => q.eq('waterBodyId', lake).eq('status', 'active'))
      .collect(),
  );

describe('the caps on what a Report carries', () => {
  test('a Report past its photo cap is refused, and one at it is not', async () => {
    const t = world();
    const me = await profileFor(t, 'skater');
    const lake = await seedLake(t);
    const photos = await seedPhotos(t, me, REPORT_MAX_PHOTOS + 1);
    const as = t.withIdentity(ME);
    await expect(
      as.mutation(api.posts.create, { reports: [report(lake, { photoIds: photos })] }),
    ).rejects.toThrow(`keep it to ${REPORT_MAX_PHOTOS} or fewer`);
    const { reportIds } = await as.mutation(api.posts.create, {
      reports: [report(lake, { photoIds: photos.slice(0, REPORT_MAX_PHOTOS) })],
    });
    expect(reportIds).toHaveLength(1);
  });

  test("a Post past its whole photo cap is refused before any member's photos are read", async () => {
    const t = world();
    const me = await profileFor(t, 'skater');
    const lake = await seedLake(t);
    const photos = await seedPhotos(t, me, POST_MAX_PHOTOS + 1);
    const per = Math.ceil(photos.length / 4);
    const reports = [0, 1, 2, 3].map((i) =>
      report(lake, {
        skateEndTime: T0 - (i + 1) * HOUR,
        photoIds: photos.slice(i * per, (i + 1) * per),
      }),
    );
    await expect(t.withIdentity(ME).mutation(api.posts.create, { reports })).rejects.toThrow(
      `${(POST_MAX_PHOTOS + 1).toLocaleString('en-US')} photos is more than one post can carry`,
    );
    expect(await t.run((ctx) => ctx.db.query('posts').collect())).toHaveLength(0);
  });

  test('an edit past the photo cap is refused; an edit that sends none keeps what is there', async () => {
    const t = world();
    const me = await profileFor(t, 'skater');
    const lake = await seedLake(t);
    const photos = await seedPhotos(t, me, REPORT_MAX_PHOTOS + 1);
    const as = t.withIdentity(ME);
    const { reportIds } = await as.mutation(api.posts.create, {
      reports: [report(lake, { photoIds: photos.slice(0, 2) })],
    });
    const reportId = reportIds[0] as Id<'reports'>;
    const edit = { reportId, skateEndTime: T0 - HOUR, surfaceTags: ['glass' as const] };
    await expect(as.mutation(api.reports.update, { ...edit, photoIds: photos })).rejects.toThrow(
      `keep it to ${REPORT_MAX_PHOTOS} or fewer`,
    );
    await as.mutation(api.reports.update, edit);
    expect((await t.run((ctx) => ctx.db.get(reportId)))?.photoIds).toHaveLength(2);
  });

  test('chips, chip notes and readings past their caps are refused with the field named', async () => {
    const t = world();
    await profileFor(t, 'skater');
    const lake = await seedLake(t);
    const as = t.withIdentity(ME);
    const glass = (n: number) => Array.from({ length: n }, () => 'glass' as const);
    await expect(
      as.mutation(api.posts.create, {
        reports: [report(lake, { surfaceTags: glass(REPORT_MAX_CHIPS_PER_FIELD + 1) })],
      }),
    ).rejects.toThrow(
      `surfaceTags: ${REPORT_MAX_CHIPS_PER_FIELD + 1} places is more than one report can carry`,
    );
    await expect(
      as.mutation(api.posts.create, {
        reports: [
          report(lake, {
            surfaceTags: [{ type: 'glass', note: 'x'.repeat(REPORT_CHIP_NOTE_MAX_CHARS + 1) }],
          }),
        ],
      }),
    ).rejects.toThrow(`surfaceTags[0].note: is ${REPORT_CHIP_NOTE_MAX_CHARS + 1} characters`);
    const reading = { method: 'measured' as const, valueCm: 10 };
    await expect(
      as.mutation(api.posts.create, {
        reports: [
          report(lake, {
            iceThickness: {
              readings: Array.from({ length: REPORT_MAX_READINGS + 1 }, () => reading),
            },
          }),
        ],
      }),
    ).rejects.toThrow(`iceThickness.readings: ${REPORT_MAX_READINGS + 1} readings`);
  });
});

describe("a Report's sighting pins on their own", () => {
  test('pins what the sightings imply, once — a retry returns the same pins', async () => {
    const t = world();
    await profileFor(t, 'skater');
    const lake = await seedLake(t);
    const as = t.withIdentity(ME);
    const args = {
      waterBodyId: lake,
      idempotencyKey: 'r1',
      observedFrom: 'on_ice' as const,
      // The open water pins; frozen never does.
      sightings: [{ type: 'frozen' as const, where: { sector: 'S' as const } }, OPEN_NORTH],
    };
    const pins = await as.mutation(api.posts.fileSightingPins, args);
    expect(pins).toHaveLength(1);
    const [pin] = await hazardsOn(t, lake);
    expect(pin).toMatchObject({
      type: 'open_water',
      idempotencyKey: sightingPinKey('r1', OPEN_NORTH),
    });
    expect(pin?.originReportId).toBeUndefined();
    expect(await as.mutation(api.posts.fileSightingPins, args)).toEqual(pins);
    expect(await hazardsOn(t, lake)).toHaveLength(1);
    // The lake's card shows it.
    const card = await t.run(async (ctx) => (await ctx.db.get(lake))?.summary);
    expect(JSON.stringify(card?.topHazardTypes)).toContain('open_water');
  });

  test('the Post sent later bundles them and pins nothing twice', async () => {
    const t = world();
    await profileFor(t, 'skater');
    const lake = await seedLake(t);
    const as = t.withIdentity(ME);
    const pins = await as.mutation(api.posts.fileSightingPins, {
      waterBodyId: lake,
      idempotencyKey: 'r1',
      observedFrom: 'on_ice',
      sightings: [OPEN_NORTH],
    });
    // Shrunk to a sliver, so only its key — not its shape covering the wedge — can say it is filed.
    const sliver = [
      [0.5, 0.53],
      [0.501, 0.53],
      [0.501, 0.531],
      [0.5, 0.53],
    ];
    await t.run((ctx) =>
      ctx.db.patch(pins[0] as Id<'hazards'>, {
        geometryKind: 'polygon',
        geometry: { type: 'Polygon', coordinates: [sliver] },
      }),
    );
    const { reportIds } = await as.mutation(api.posts.create, {
      reports: [
        report(lake, { idempotencyKey: 'r1', sightings: [OPEN_NORTH], attachHazardIds: pins }),
      ],
    });
    expect(await hazardsOn(t, lake)).toHaveLength(1);
    const filed = await t.run((ctx) => ctx.db.get(reportIds[0] as Id<'reports'>));
    expect(filed?.hazardIdsCreated).toEqual(pins);
  });

  test('a sighting changed since its pin went is pinned afresh', async () => {
    const t = world();
    await profileFor(t, 'skater');
    const lake = await seedLake(t);
    const as = t.withIdentity(ME);
    const pins = await as.mutation(api.posts.fileSightingPins, {
      waterBodyId: lake,
      idempotencyKey: 'r1',
      observedFrom: 'on_ice',
      sightings: [OPEN_NORTH, OPEN_NORTH],
    });
    expect(pins).toHaveLength(1);
    await as.mutation(api.posts.create, {
      reports: [
        report(lake, {
          idempotencyKey: 'r1',
          sightings: [{ type: 'open', where: { sector: 'S' } }],
          attachHazardIds: pins,
        }),
      ],
    });
    expect(await hazardsOn(t, lake)).toHaveLength(2);
  });

  test('a pin the author already drew there is not filed again', async () => {
    const t = world();
    await profileFor(t, 'skater');
    const lake = await seedLake(t);
    const as = t.withIdentity(ME);
    const lakeRing = Array.from({ length: 33 }, (_, k) => {
      const a = (2 * Math.PI * (k % 32)) / 32;
      return [0.5 + 0.06 * Math.cos(a), 0.5 + 0.06 * Math.sin(a)];
    });
    const drawn = await as.mutation(api.hazards.create, {
      waterBodyId: lake,
      type: 'open_water',
      geometryKind: 'polygon',
      geometry: { type: 'Polygon', coordinates: [lakeRing] },
    });
    const pins = await as.mutation(api.posts.fileSightingPins, {
      waterBodyId: lake,
      idempotencyKey: 'r1',
      observedFrom: 'on_ice',
      sightings: [OPEN_NORTH],
      coveredBy: [drawn],
    });
    expect(pins).toEqual([]);
    expect(await hazardsOn(t, lake)).toHaveLength(1);
  });

  test("someone else's pins never cover, nor answer a replay", async () => {
    const t = world();
    await profileFor(t, 'skater');
    await profileFor(t, 'other');
    const lake = await seedLake(t);
    const theirs = await t.withIdentity({ subject: 'other' }).mutation(api.posts.fileSightingPins, {
      waterBodyId: lake,
      idempotencyKey: 'theirs',
      observedFrom: 'on_ice',
      sightings: [OPEN_NORTH],
    });
    const as = t.withIdentity(ME);
    await expect(
      as.mutation(api.posts.fileSightingPins, {
        waterBodyId: lake,
        idempotencyKey: 'theirs',
        observedFrom: 'on_ice',
        sightings: [OPEN_NORTH],
      }),
    ).rejects.toThrow('Idempotency key conflict');
    const mine = await as.mutation(api.posts.fileSightingPins, {
      waterBodyId: lake,
      idempotencyKey: 'mine',
      observedFrom: 'on_ice',
      sightings: [{ type: 'skim', where: { sector: 'S' } }],
      coveredBy: theirs,
    });
    expect(mine).toHaveLength(1);
  });

  test('refused to a minor, to a restricted poster, for a missing lake, and for a bad sighting', async () => {
    const t = world();
    const me = await profileFor(t, 'skater');
    const lake = await seedLake(t);
    const as = t.withIdentity(ME);
    const args = {
      waterBodyId: lake,
      idempotencyKey: 'k',
      observedFrom: 'on_ice' as const,
      sightings: [OPEN_NORTH],
    };
    await expect(
      as.mutation(api.posts.fileSightingPins, { ...args, observedFrom: undefined }),
    ).rejects.toThrow('invalid_report');
    const many: Id<'hazards'>[] = [];
    for (let i = 0; i < 26; i++) {
      many.push(
        await as.mutation(api.hazards.create, {
          waterBodyId: lake,
          type: 'drain_hole',
          geometryKind: 'point_radius',
          radiusMeters: 20,
          geometry: { type: 'Point', coordinates: [0.47 + i * 0.002, 0.5] },
        }),
      );
    }
    await expect(
      as.mutation(api.posts.fileSightingPins, { ...args, coveredBy: many }),
    ).rejects.toThrow('Too many hazards for one report');
    await t.run((ctx) => ctx.db.patch(me, { canPostHazards: false }));
    await expect(as.mutation(api.posts.fileSightingPins, args)).rejects.toThrow();
    await t.run((ctx) => ctx.db.patch(me, { canPostHazards: true, dateOfBirth: T0 - HOUR }));
    await expect(as.mutation(api.posts.fileSightingPins, args)).rejects.toThrow(
      'Users under 18 cannot post hazards',
    );
    await t.run((ctx) => ctx.db.patch(me, { dateOfBirth: Date.UTC(1990, 0, 1) }));
    await t.run((ctx) => ctx.db.patch(lake, { reviewStatus: 'rejected' }));
    await expect(as.mutation(api.posts.fileSightingPins, args)).rejects.toThrow(
      'Water body not found',
    );
    expect((await hazardsOn(t, lake)).filter((h) => h.type === 'open_water')).toHaveLength(0);
  });
});
