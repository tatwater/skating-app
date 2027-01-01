/**
 * What a Post may carry, and what reaches the map when it can't be sent (B07): the caps on a
 * Report's lists, asked before anything is read for them, and `posts.fileSightingPins` — one
 * Report's sighting pins on their own, which a later create bundles rather than filing twice.
 */
import {
  clipFootprintToBody,
  hazardBbox,
  hazardFootprint,
  LIMITS,
  PARTITION_SECTORS,
  POST_MAX_PHOTOS,
  REPORT_CHIP_NOTE_MAX_CHARS,
  REPORT_MAX_CHIPS_PER_FIELD,
  REPORT_MAX_PHOTOS,
  REPORT_MAX_READINGS,
  sightingPinKey,
} from '@skating/core';
import { convexTest } from 'convex-test';
import type { Polygon } from 'geojson';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { HAZARD_MAX_PER_REPORT } from './hazards';
import { IDEMPOTENCY_KEY_MAX_CHARS } from './lib/idempotencyKeys';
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

/** A round outline of 64 points about (0.5, 0.5), `r` degrees across. */
const roundPond = (r: number): Polygon => {
  const ring = Array.from({ length: 64 }, (_, k) => {
    const a = (2 * Math.PI * k) / 64;
    return [0.5 + r * Math.cos(a), 0.5 + r * Math.sin(a)];
  });
  return { type: 'Polygon', coordinates: [[...ring, ring[0] as number[]]] };
};

/** A round lake of 64 points about (0.5, 0.5), 0.05° across unless `r` says otherwise. */
async function seedLake(t: T, r = 0.05): Promise<Id<'waterBodies'>> {
  const polygon = roundPond(r);
  return t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      source: 'osm',
      name: 'Round Pond',
      searchText: 'round pond',
      type: 'lakePond',
      polygon,
      bbox: { minLat: 0.5 - r, minLng: 0.5 - r, maxLat: 0.5 + r, maxLng: 0.5 + r },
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
    const longKey = 'k'.repeat(IDEMPOTENCY_KEY_MAX_CHARS + 1);
    await expect(
      as.mutation(api.posts.create, { idempotencyKey: longKey, reports: [report(lake)] }),
    ).rejects.toThrow('Idempotency key too long');
    await expect(
      as.mutation(api.posts.create, { reports: [report(lake, { idempotencyKey: longKey })] }),
    ).rejects.toThrow('Idempotency key too long');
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

describe('an edit to a Report already past a cap (B07)', () => {
  test('saves it as it is or cut down, and refuses it grown', async () => {
    const t = world();
    const me = await profileFor(t, 'skater');
    const lake = await seedLake(t);
    const photos = await seedPhotos(t, me, REPORT_MAX_PHOTOS + 3);
    const as = t.withIdentity(ME);
    const { reportIds } = await as.mutation(api.posts.create, { reports: [report(lake)] });
    const reportId = reportIds[0] as Id<'reports'>;
    /** Each with its place: of several with none a report keeps one (D724). */
    const at = (over: { note?: string } = {}) => ({
      type: 'glass' as const,
      where: { sector: 'N' as const },
      ...over,
    });
    // Written before the caps: more places, a longer chip note and more photos than one may carry.
    const glass = (n: number) => Array.from({ length: n }, () => at());
    const longNote = 'x'.repeat(REPORT_CHIP_NOTE_MAX_CHARS + 20);
    const over = [...glass(REPORT_MAX_CHIPS_PER_FIELD + 2), at({ note: longNote })];
    await t.run(async (ctx) => {
      await ctx.db.patch(reportId, {
        surfaceTags: over,
        photoIds: photos.slice(0, REPORT_MAX_PHOTOS + 2),
      });
      for (const photoId of photos) await ctx.db.patch(photoId, { reportId });
    });
    const edit = { reportId, skateEndTime: T0 - HOUR, surfaceTags: over };
    const kept = photos.slice(0, REPORT_MAX_PHOTOS + 2);
    // As it is, and with its note corrected at the same length: through.
    await as.mutation(api.reports.update, { ...edit, photoIds: kept });
    await as.mutation(api.reports.update, {
      ...edit,
      surfaceTags: [
        ...glass(REPORT_MAX_CHIPS_PER_FIELD + 2),
        at({ note: 'z'.repeat(longNote.length) }),
      ],
      photoIds: kept,
    });
    // Grown, in any one list or the note: refused, in the count or length it may keep.
    await expect(
      as.mutation(api.reports.update, { ...edit, surfaceTags: [...over, at()] }),
    ).rejects.toThrow(`keep it to ${REPORT_MAX_CHIPS_PER_FIELD + 3} or fewer`);
    await expect(as.mutation(api.reports.update, { ...edit, photoIds: photos })).rejects.toThrow(
      `keep it to ${REPORT_MAX_PHOTOS + 2} or fewer`,
    );
    await expect(
      as.mutation(api.reports.update, {
        ...edit,
        surfaceTags: [...glass(REPORT_MAX_CHIPS_PER_FIELD + 2), at({ note: `${longNote}y` })],
      }),
    ).rejects.toThrow(`shorten it to ${longNote.length} or fewer`);
    // Cut down: through, and then the cap is the cap again.
    await as.mutation(api.reports.update, {
      ...edit,
      surfaceTags: glass(3),
      photoIds: kept.slice(0, 2),
    });
    await expect(
      as.mutation(api.reports.update, {
        ...edit,
        surfaceTags: glass(REPORT_MAX_CHIPS_PER_FIELD + 1),
      }),
    ).rejects.toThrow(`keep it to ${REPORT_MAX_CHIPS_PER_FIELD} or fewer`);
  });
});

/** The pins' ids among what `fileSightingPins` settled. */
const idsOf = (entries: readonly { key: string; id?: Id<'hazards'> }[]): Id<'hazards'>[] =>
  entries.flatMap((e) => (e.id !== undefined ? [e.id] : []));

/** Open water the author drew over the whole of `seedLake`'s pond, so it covers any sighting on it. */
const drawLakeWide = (t: T, lake: Id<'waterBodies'>): Promise<Id<'hazards'>> =>
  t.withIdentity(ME).mutation(api.hazards.create, {
    waterBodyId: lake,
    type: 'open_water',
    geometryKind: 'polygon',
    geometry: {
      type: 'Polygon',
      coordinates: [
        Array.from({ length: 33 }, (_, k) => {
          const a = (2 * Math.PI * (k % 32)) / 32;
          return [0.5 + 0.06 * Math.cos(a), 0.5 + 0.06 * Math.sin(a)];
        }),
      ],
    },
  });

describe("a Report's sighting pins on their own", () => {
  test('are dated by the day they were seen, however long the post has waited, and never the future', async () => {
    const t = world();
    await profileFor(t, 'skater');
    const lake = await seedLake(t);
    const send = (skateEndTime: number) =>
      t.withIdentity(ME).mutation(api.posts.fileSightingPins, {
        waterBodyId: lake,
        idempotencyKey: 'r1',
        skateEndTime,
        observedFrom: 'on_ice',
        sightings: [OPEN_NORTH],
      });
    await expect(send(Date.now() + 2 * HOUR)).rejects.toThrow('is in the future');
    expect(await hazardsOn(t, lake)).toEqual([]);
    // The post itself is too late by now. What they saw still goes on the map (D3).
    const seen = Date.now() - 8 * 24 * HOUR;
    await send(seen);
    expect(await hazardsOn(t, lake)).toMatchObject([
      { firstReportedAt: seen, lastConfirmedAt: seen },
    ]);
  });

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
    // One entry, keyed by the sighting it pins; the frozen sector makes none and is not listed.
    expect(pins).toEqual([{ key: sightingPinKey('r1', lake, OPEN_NORTH), id: expect.any(String) }]);
    const [pin] = await hazardsOn(t, lake);
    expect(pin).toMatchObject({
      type: 'open_water',
      idempotencyKey: sightingPinKey('r1', lake, OPEN_NORTH),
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
    const pins = idsOf(
      await as.mutation(api.posts.fileSightingPins, {
        waterBodyId: lake,
        idempotencyKey: 'r1',
        observedFrom: 'on_ice',
        sightings: [OPEN_NORTH],
      }),
    );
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

  test('a Report moved to another lake since its pin went is pinned on the new lake, and the first pin stays up unattached', async () => {
    const t = world();
    await profileFor(t, 'skater');
    const first = await seedLake(t);
    const moved = await seedLake(t);
    const as = t.withIdentity(ME);
    const sent = idsOf(
      await as.mutation(api.posts.fileSightingPins, {
        waterBodyId: first,
        idempotencyKey: 'r1',
        observedFrom: 'on_ice',
        sightings: [OPEN_NORTH],
      }),
    );
    expect(sent).toHaveLength(1);
    // The same Report key and sighting, now on the other lake: not filed there yet, so pinned there.
    const { reportIds } = await as.mutation(api.posts.create, {
      reports: [report(moved, { idempotencyKey: 'r1', sightings: [OPEN_NORTH] })],
    });
    const [pin] = await hazardsOn(t, moved);
    expect(pin).toMatchObject({ type: 'open_water' });
    const filed = await t.run((ctx) => ctx.db.get(reportIds[0] as Id<'reports'>));
    expect(filed?.hazardIdsCreated).toEqual([pin?._id]);
    // The first lake's pin is untouched and attached to nothing.
    expect((await hazardsOn(t, first)).map((h) => h._id)).toEqual(sent);
    expect(sightingPinKey('r1', moved, OPEN_NORTH)).not.toBe(
      sightingPinKey('r1', first, OPEN_NORTH),
    );
  });

  test('an attach list too long for any Report is refused on its length, before anything reads it', async () => {
    const t = world();
    const me = await profileFor(t, 'skater');
    const lake = await seedLake(t);
    const as = t.withIdentity(ME);
    const drawn = await as.mutation(api.hazards.create, {
      waterBodyId: lake,
      type: 'open_water',
      geometryKind: 'point_radius',
      geometry: { type: 'Point', coordinates: [0.5, 0.5] },
      radiusMeters: 40,
    });
    // At the bound itself the pins are sorted, and the exact cap still refuses what can't fit.
    const atBound = Array.from(
      { length: HAZARD_MAX_PER_REPORT + REPORT_MAX_CHIPS_PER_FIELD },
      () => drawn,
    );
    await expect(
      as.mutation(api.posts.create, {
        reports: [report(lake, { idempotencyKey: 'r1', attachHazardIds: atBound })],
      }),
    ).rejects.toThrow('Too many hazards for one report');
    // Past it, nothing is read first: not the ids, and not the author's standing, which would
    // otherwise answer first for a restricted author.
    await t.run((ctx) => ctx.db.patch(me, { canPostHazards: false }));
    await expect(
      as.mutation(api.posts.create, {
        reports: [
          report(lake, {
            idempotencyKey: 'r2',
            attachHazardIds: [...atBound, drawn],
          }),
        ],
      }),
    ).rejects.toThrow('Too many hazards for one report');
  });

  test('a pin hidden by a moderator since is never filed again, nor brought back', async () => {
    const t = world();
    await profileFor(t, 'skater');
    const lake = await seedLake(t);
    const as = t.withIdentity(ME);
    const pins = idsOf(
      await as.mutation(api.posts.fileSightingPins, {
        waterBodyId: lake,
        idempotencyKey: 'r1',
        observedFrom: 'on_ice',
        sightings: [OPEN_NORTH],
      }),
    );
    await t.run((ctx) => ctx.db.patch(pins[0] as Id<'hazards'>, { moderationStatus: 'hidden' }));
    const { reportIds } = await as.mutation(api.posts.create, {
      reports: [
        report(lake, { idempotencyKey: 'r1', sightings: [OPEN_NORTH], attachHazardIds: pins }),
      ],
    });
    // Found by its key, so not derived again; hidden, so not attached either.
    expect(await hazardsOn(t, lake)).toHaveLength(1);
    const filed = await t.run((ctx) => ctx.db.get(reportIds[0] as Id<'reports'>));
    expect(filed?.hazardIdsCreated ?? []).toEqual([]);
    const pin = await t.run((ctx) => ctx.db.get(pins[0] as Id<'hazards'>));
    expect(pin?.moderationStatus).toBe('hidden');
  });

  test('a sighting changed since its pin went is pinned afresh, and the old pin stays up unattached', async () => {
    const t = world();
    await profileFor(t, 'skater');
    const lake = await seedLake(t);
    const as = t.withIdentity(ME);
    const sent = await as.mutation(api.posts.fileSightingPins, {
      waterBodyId: lake,
      idempotencyKey: 'r1',
      observedFrom: 'on_ice',
      sightings: [OPEN_NORTH, OPEN_NORTH],
    });
    expect(sent).toHaveLength(1);
    const [old] = idsOf(sent);
    // The phone leaves the old pin off; a draft from an earlier build still sends its bare id.
    const { reportIds } = await as.mutation(api.posts.create, {
      reports: [
        report(lake, {
          idempotencyKey: 'r1',
          sightings: [{ type: 'open', where: { sector: 'S' } }],
          attachHazardIds: [old as Id<'hazards'>],
        }),
      ],
    });
    const hazards = await hazardsOn(t, lake);
    expect(hazards).toHaveLength(2);
    // The old pin is untouched: up, the author's own, and not the Report's.
    const oldPin = hazards.find((h) => h._id === old);
    expect(oldPin).toMatchObject({ moderationStatus: 'visible' });
    expect(oldPin?.originReportId).toBeUndefined();
    const filed = await t.run((ctx) => ctx.db.get(reportIds[0] as Id<'reports'>));
    expect(filed?.hazardIdsCreated).toHaveLength(1);
    expect(filed?.hazardIdsCreated).not.toContain(old);

    // Sent on its own again after the change, only the new sighting is filed; the old key is gone.
    const again = await as.mutation(api.posts.fileSightingPins, {
      waterBodyId: lake,
      idempotencyKey: 'r2',
      observedFrom: 'on_ice',
      sightings: [OPEN_NORTH],
    });
    const changed = await as.mutation(api.posts.fileSightingPins, {
      waterBodyId: lake,
      idempotencyKey: 'r2',
      observedFrom: 'on_ice',
      sightings: [OPEN_NORTH, { type: 'skim', where: { sector: 'S' } }],
    });
    expect(changed).toHaveLength(2);
    expect(changed[0]).toEqual(again[0]);
  });

  test('restricted after its pins went, the Report still posts: the pins stay up, unattached', async () => {
    const t = world();
    const me = await profileFor(t, 'skater');
    const lake = await seedLake(t);
    const as = t.withIdentity(ME);
    const pins = idsOf(
      await as.mutation(api.posts.fileSightingPins, {
        waterBodyId: lake,
        idempotencyKey: 'r1',
        observedFrom: 'on_ice',
        sightings: [OPEN_NORTH],
      }),
    );
    await t.run((ctx) => ctx.db.patch(me, { canPostHazards: false }));
    const { reportIds } = await as.mutation(api.posts.create, {
      reports: [
        report(lake, { idempotencyKey: 'r1', sightings: [OPEN_NORTH], attachHazardIds: pins }),
      ],
    });
    const filed = await t.run((ctx) => ctx.db.get(reportIds[0] as Id<'reports'>));
    expect(filed?.hazardIdsCreated ?? []).toEqual([]);
    const [pin] = await hazardsOn(t, lake);
    expect(pin).toMatchObject({ _id: pins[0], moderationStatus: 'visible' });
    expect(pin?.originReportId).toBeUndefined();
    // A hazard of their own still can't ride in on a Report.
    await t.run((ctx) => ctx.db.patch(me, { canPostHazards: true }));
    const drawn = await as.mutation(api.hazards.create, {
      waterBodyId: lake,
      type: 'drain_hole',
      geometryKind: 'point_radius',
      radiusMeters: 20,
      geometry: { type: 'Point', coordinates: [0.47, 0.5] },
    });
    await t.run((ctx) => ctx.db.patch(me, { canPostHazards: false }));
    await expect(
      as.mutation(api.posts.create, {
        reports: [report(lake, { idempotencyKey: 'r2', attachHazardIds: [drawn, ...pins] })],
      }),
    ).rejects.toThrow('Your hazard posting has been restricted');
  });

  test('a hazard added later is never refused for pins the person cannot see: those go unattached', async () => {
    const t = world();
    await profileFor(t, 'skater');
    const lake = await seedLake(t);
    const as = t.withIdentity(ME);
    const pins = idsOf(
      await as.mutation(api.posts.fileSightingPins, {
        waterBodyId: lake,
        idempotencyKey: 'r1',
        observedFrom: 'on_ice',
        sightings: [OPEN_NORTH],
      }),
    );
    const drawn: Id<'hazards'>[] = [];
    for (let i = 0; i < HAZARD_MAX_PER_REPORT; i++) {
      drawn.push(
        await as.mutation(api.hazards.create, {
          waterBodyId: lake,
          type: 'drain_hole',
          geometryKind: 'point_radius',
          radiusMeters: 20,
          geometry: { type: 'Point', coordinates: [0.47 + i * 0.002, 0.5] },
        }),
      );
    }
    const { reportIds } = await as.mutation(api.posts.create, {
      reports: [
        report(lake, {
          idempotencyKey: 'r1',
          sightings: [OPEN_NORTH],
          attachHazardIds: [...drawn, ...pins],
        }),
      ],
    });
    const filed = await t.run((ctx) => ctx.db.get(reportIds[0] as Id<'reports'>));
    expect(filed?.hazardIdsCreated).toHaveLength(HAZARD_MAX_PER_REPORT);
    expect(filed?.hazardIdsCreated).not.toContain(pins[0]);
    // Still up, and not filed twice.
    expect((await hazardsOn(t, lake)).filter((h) => h.type === 'open_water')).toHaveLength(1);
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
    // Settled with no pin of its own: the phone owes the map nothing for it.
    expect(pins).toEqual([{ key: sightingPinKey('r1', lake, OPEN_NORTH) }]);
    expect(await hazardsOn(t, lake)).toHaveLength(1);
  });

  test('a covering hazard a moderator hid since covers nothing: the sighting is pinned on its own', async () => {
    const t = world();
    await profileFor(t, 'skater');
    const lake = await seedLake(t);
    const as = t.withIdentity(ME);
    const cover = await drawLakeWide(t, lake);
    const args = {
      waterBodyId: lake,
      idempotencyKey: 'r1',
      observedFrom: 'on_ice' as const,
      sightings: [OPEN_NORTH],
      coveredBy: [cover],
    };
    // On the map, it covers: settled with no pin of its own.
    expect(await as.mutation(api.posts.fileSightingPins, args)).toEqual([
      { key: sightingPinKey('r1', lake, OPEN_NORTH) },
    ]);
    // Hidden since the draft bundled it, it no longer stands in for the warning: the retry pins it.
    await t.run((ctx) => ctx.db.patch(cover, { moderationStatus: 'hidden' }));
    const pins = await as.mutation(api.posts.fileSightingPins, args);
    expect(pins).toEqual([{ key: sightingPinKey('r1', lake, OPEN_NORTH), id: expect.any(String) }]);
    const pin = await t.run((ctx) => ctx.db.get(idsOf(pins)[0] as Id<'hazards'>));
    expect(pin).toMatchObject({
      type: 'open_water',
      moderationStatus: 'visible',
      idempotencyKey: sightingPinKey('r1', lake, OPEN_NORTH),
    });
    expect(pin?.mergedIntoHazardId).toBeUndefined();
  });

  test("a merged tombstone and a hazard already another report's cover nothing, as the Post attaches neither", async () => {
    const t = world();
    await profileFor(t, 'skater');
    const lake = await seedLake(t);
    const as = t.withIdentity(ME);
    // A tombstone: folded into a pin elsewhere on the lake, so the map no longer draws it.
    const tombstone = await drawLakeWide(t, lake);
    const survivor = await as.mutation(api.hazards.create, {
      waterBodyId: lake,
      type: 'drain_hole',
      geometryKind: 'point_radius',
      radiusMeters: 20,
      geometry: { type: 'Point', coordinates: [0.47, 0.5] },
    });
    await t.run((ctx) => ctx.db.patch(tombstone, { mergedIntoHazardId: survivor }));
    const fromTombstone = await as.mutation(api.posts.fileSightingPins, {
      waterBodyId: lake,
      idempotencyKey: 'r1',
      observedFrom: 'on_ice',
      sightings: [OPEN_NORTH],
      coveredBy: [tombstone],
    });
    expect(idsOf(fromTombstone)).toHaveLength(1);

    // Bound to another report of the author's: not this Report's to bundle, so not its cover.
    const t2 = world();
    await profileFor(t2, 'skater');
    const lake2 = await seedLake(t2);
    const as2 = t2.withIdentity(ME);
    const bound = await drawLakeWide(t2, lake2);
    const { reportIds } = await as2.mutation(api.posts.create, {
      reports: [report(lake2, { idempotencyKey: 'earlier', attachHazardIds: [bound] })],
    });
    expect((await t2.run((ctx) => ctx.db.get(bound)))?.originReportId).toBe(reportIds[0]);
    const fromBound = await as2.mutation(api.posts.fileSightingPins, {
      waterBodyId: lake2,
      idempotencyKey: 'r1',
      observedFrom: 'on_ice',
      sightings: [OPEN_NORTH],
      coveredBy: [bound],
    });
    expect(fromBound).toEqual([
      { key: sightingPinKey('r1', lake2, OPEN_NORTH), id: expect.any(String) },
    ]);
    // Its own row is filed under the sighting's key (folded into the bound pin if they overlap).
    const keyed = await t2.run((ctx) =>
      ctx.db
        .query('hazards')
        .withIndex('by_idempotency_key', (q) =>
          q.eq('idempotencyKey', sightingPinKey('r1', lake2, OPEN_NORTH)),
        )
        .first(),
    );
    expect(keyed).toMatchObject({ type: 'open_water' });
  });

  test('a draft whose covering hazard was hidden is pinned the same whether its Post goes or only its pins do', async () => {
    /** The same draft on a fresh world: a lake-wide open water the author drew, hidden since. */
    const setUp = async () => {
      const t = world();
      await profileFor(t, 'skater');
      const lake = await seedLake(t);
      const cover = await drawLakeWide(t, lake);
      await t.run((ctx) => ctx.db.patch(cover, { moderationStatus: 'hidden' }));
      return { t, lake, cover, as: t.withIdentity(ME) };
    };
    const shapeOf = (h: { type: string; geometryKind: string; geometry: unknown } | null) =>
      h && { type: h.type, geometryKind: h.geometryKind, geometry: h.geometry };

    // The Post: the hidden hazard is not attached, and the sighting is pinned with the Report.
    const viaPost = await setUp();
    const { reportIds } = await viaPost.as.mutation(api.posts.create, {
      reports: [
        report(viaPost.lake, {
          idempotencyKey: 'r1',
          sightings: [OPEN_NORTH],
          attachHazardIds: [viaPost.cover],
        }),
      ],
    });
    const filed = await viaPost.t.run((ctx) => ctx.db.get(reportIds[0] as Id<'reports'>));
    expect(filed?.hazardIdsCreated).toHaveLength(1);
    expect(filed?.hazardIdsCreated).not.toContain(viaPost.cover);
    const postPin = await viaPost.t.run((ctx) =>
      ctx.db.get(filed?.hazardIdsCreated[0] as Id<'hazards'>),
    );

    // Its pins on their own, the Post having failed inside the server: the same pin.
    const viaPins = await setUp();
    const pins = await viaPins.as.mutation(api.posts.fileSightingPins, {
      waterBodyId: viaPins.lake,
      idempotencyKey: 'r1',
      observedFrom: 'on_ice',
      sightings: [OPEN_NORTH],
      coveredBy: [viaPins.cover],
    });
    expect(idsOf(pins)).toHaveLength(1);
    const alonePin = await viaPins.t.run((ctx) => ctx.db.get(idsOf(pins)[0] as Id<'hazards'>));
    expect(postPin).toMatchObject({ type: 'open_water', moderationStatus: 'visible' });
    expect(shapeOf(alonePin)).toEqual(shapeOf(postPin));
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
      coveredBy: idsOf(theirs),
    });
    expect(idsOf(mine)).toHaveLength(1);
  });

  test('never limited nor counted, as hazards.create, and at most 25 pins a call', async () => {
    const t = world();
    const me = await profileFor(t, 'skater');
    const lake = await seedLake(t);
    const as = t.withIdentity(ME);
    // A person at every limit there is: today's reports used up.
    const stamps = Array.from({ length: LIMITS.report.max }, (_, i) => T0 - i * 1000);
    await t.run((ctx) =>
      ctx.db.insert('personLimits', {
        profileId: me,
        action: 'report',
        stamps,
        expiresAt: T0 + HOUR,
      }),
    );
    // Thirty tapped spots, far enough apart that none folds into another.
    const sightings = Array.from({ length: REPORT_MAX_CHIPS_PER_FIELD }, (_, i) => ({
      type: 'open' as const,
      where: { point: { coord: { lat: 0.5, lng: 0.46 + i * 0.0025 }, radiusMeters: 30 } },
    }));
    const pins = await as.mutation(api.posts.fileSightingPins, {
      waterBodyId: lake,
      idempotencyKey: 'r1',
      observedFrom: 'shore',
      sightings,
    });
    expect(idsOf(pins)).toHaveLength(HAZARD_MAX_PER_REPORT);
    // The five past the cap are settled with no pin: none is owed again.
    expect(pins).toHaveLength(REPORT_MAX_CHIPS_PER_FIELD);
    // Nothing was counted against the person, as nothing is for a hazard.
    const rows = await t.run((ctx) => ctx.db.query('personLimits').collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]?.stamps).toEqual(stamps);
    // And a sightings list past the chip cap is refused before anything is read.
    await expect(
      as.mutation(api.posts.fileSightingPins, {
        waterBodyId: lake,
        idempotencyKey: 'r2',
        observedFrom: 'shore',
        sightings: [...sightings, sightings[0] as (typeof sightings)[number]],
      }),
    ).rejects.toThrow(`${REPORT_MAX_CHIPS_PER_FIELD + 1} places is more than one report can carry`);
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

describe("a sector pin's clip (B07)", () => {
  test('each wedge stores the clip of its buffered footprint, its bbox from the same polygon', async () => {
    const t = world();
    await profileFor(t, 'skater');
    // A pond half a kilometer across, so a wedge's 10 m buffer over the shore is worth clipping.
    const lake = await seedLake(t, 0.005);
    const sightings = PARTITION_SECTORS.map((sector) => ({
      type: 'open' as const,
      where: { sector },
    }));
    await t.withIdentity(ME).mutation(api.posts.fileSightingPins, {
      waterBodyId: lake,
      idempotencyKey: 'r1',
      observedFrom: 'on_ice',
      sightings,
    });
    const pins = await hazardsOn(t, lake);
    expect(pins).toHaveLength(PARTITION_SECTORS.length);
    for (const pin of pins) {
      const shape = {
        geometryKind: pin.geometryKind,
        geometry: pin.geometry,
        ...(pin.bufferMeters !== undefined ? { bufferMeters: pin.bufferMeters } : {}),
      } as Parameters<typeof hazardFootprint>[0];
      // The crop's answer is the whole outline's (`outlineCrop.test.ts` in core holds that).
      const clipped = clipFootprintToBody(hazardFootprint(shape), roundPond(0.005));
      expect(pin.clippedFootprint ?? null).toEqual(clipped);
      expect(pin.bbox).toEqual(hazardBbox(shape, clipped));
    }
    // A compass wedge's buffer crosses the shore, so its clip is stored; the middle's does not.
    expect(pins.filter((p) => p.clippedFootprint !== undefined)).toHaveLength(8);
  });
});
