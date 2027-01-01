/**
 * **One photo on a report and on a hazard** ("Keep it on both", `lib/photoOnBoth`), and the line of words
 * under it. One row on both, so each path that acts on a photo reaches both places: hide, flag, purge,
 * take down, erase. And the words: cleaned and capped on every write, changed only by the photo's own
 * author through the report it is on, kept on record, and never read off a hazard.
 */
import {
  HAZARD_MAX_VERTICES,
  PHOTO_CAPTION_MAX_CHARS,
  REPORT_MAX_PHOTOS,
  type ReportInput,
  WITHDRAWN_ERASE_MS,
} from '@skating/core';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { HAZARDS_LOOKED_AT } from './lib/photoOnBoth';
import { PHOTO_ORPHAN_GRACE_MS } from './lib/photoOrphans';
import { SETTLE_CHUNK_IDS } from './lib/readBudget';
import { createPhotoAs, profileFor } from './limits.testing';
import schema from './schema';

// Moving a taken-down photo's bytes to a new file has its own property test (`photoFiles.property`), and
// its daily retry would keep `runAllTimers` going for ever.
vi.mock('./lib/photoRotation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/photoRotation')>()),
  scheduleRotation: async () => {},
}));

const modules = import.meta.glob('./**/*.*s');
const DAY = 86_400_000;
const T0 = Date.UTC(2027, 0, 14, 12);
const AT = { lat: 0.5, lng: 0.5 };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});
afterEach(() => vi.useRealTimers());

async function world() {
  const t = convexTest({ schema, modules, transactionLimits: true });
  const as = async (subject: string, role: 'member' | 'moderator' = 'member') => ({
    id: await profileFor(t, subject, role),
    as: t.withIdentity({ subject }),
  });
  const author = await as('author');
  const other = await as('other');
  const mod = await as('mod', 'moderator');
  const waterBodyId = await t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      name: 'Lake Morey',
      searchText: 'Lake Morey',
      type: 'lakePond' as const,
      source: 'osm' as const,
      polygon: {
        type: 'Polygon' as const,
        coordinates: [
          [
            [0, 0],
            [0, 1],
            [1, 1],
            [1, 0],
            [0, 0],
          ],
        ],
      },
      bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
      centroid: AT,
      dedupStatus: 'clean' as const,
      createdAt: T0,
    }),
  );
  return { t, author, other, mod, waterBodyId };
}
type W = Awaited<ReturnType<typeof world>>;
type Person = W['author'];
type PhotoId = Id<'photos'>;

const file = (w: W, text = 'img') => w.t.run((ctx) => ctx.storage.store(new Blob([text])));

/** A photo uploaded for a report, as the sheet does. */
async function reportPhoto(w: W, who: Person = w.author, caption?: string): Promise<PhotoId> {
  return createPhotoAs(who.as, {
    storageId: await file(w),
    thumbStorageId: await file(w, 'thumb'),
    placeOnMap: false,
    ...(caption !== undefined ? { caption } : {}),
  });
}

/** A photo a hazard was filed with: the hazard form's own upload. */
async function hazardPhoto(w: W, who: Person = w.author): Promise<PhotoId> {
  await who.as.mutation(api.photos.generateUploadUrl, { purpose: 'hazard' });
  await who.as.mutation(api.photos.generateUploadUrl, { purpose: 'hazard' });
  return who.as.mutation(api.photos.create, {
    storageId: await file(w),
    thumbStorageId: await file(w, 'thumb'),
    placeOnMap: false,
    purpose: 'hazard',
  });
}

const fileHazard = (w: W, photoIds: PhotoId[], who: Person = w.author) =>
  who.as.mutation(api.hazards.create, {
    waterBodyId: w.waterBodyId,
    type: 'pressure_ridge',
    geometryKind: 'point_radius',
    geometry: { type: 'Point', coordinates: [0.5, 0.5] },
    radiusMeters: 30,
    photoIds,
  });

const content = (w: W, photoIds: PhotoId[]) => ({
  waterBodyId: w.waterBodyId,
  skateEndTime: Date.now() - 3_600_000,
  iceTypes: [{ type: 'black_ice' as const }] satisfies ReportInput['iceTypes'],
  surfaceTags: [],
  skateQuality: 'fair' as const,
  photoIds,
});
const fileReport = (w: W, photoIds: PhotoId[], who: Person = w.author) =>
  who.as.mutation(api.reports.create, content(w, photoIds));
const edit = (
  w: W,
  reportId: Id<'reports'>,
  photoIds: PhotoId[],
  photoCaptions?: { photoId: PhotoId; caption: string | null }[],
  who: Person = w.author,
) => {
  const { waterBodyId: _, ...fields } = content(w, photoIds);
  return who.as.mutation(api.reports.update, {
    ...fields,
    reportId,
    ...(photoCaptions ? { photoCaptions } : {}),
  });
};

const row = (w: W, id: PhotoId) => w.t.run((ctx) => ctx.db.get(id));
const hazardRow = (w: W, id: Id<'hazards'>) => w.t.run((ctx) => ctx.db.get(id));
const reportRow = (w: W, id: Id<'reports'>) => w.t.run((ctx) => ctx.db.get(id));
const stored = async (w: W, id: PhotoId) => {
  const photo = await row(w, id);
  return w.t.run(async (ctx) =>
    photo === null ? null : await ctx.db.system.get(photo.storageId as Id<'_storage'>),
  );
};

/** One photo on a hazard and then on the report it was seen on. */
async function onBoth(caption?: string) {
  const w = await world();
  const photoId = await hazardPhoto(w);
  const hazardId = await fileHazard(w, [photoId]);
  await w.author.as.mutation(api.photos.putOnReport, {
    photoId,
    placeOnMap: false,
    ...(caption !== undefined ? { caption } : {}),
  });
  const reportId = await fileReport(w, [photoId]);
  return { w, photoId, hazardId, reportId };
}

describe('a hazard’s photo on the report too (photos.putOnReport)', () => {
  test('the one row is on both, with the report’s words; no second file is stored', async () => {
    const { w, photoId, hazardId, reportId } = await onBoth('  The seam, \n looking north ');
    expect(await row(w, photoId)).toMatchObject({
      reportId,
      caption: 'The seam, looking north',
      placeOnMap: false,
    });
    expect((await row(w, photoId))?.purpose).toBeUndefined();
    expect((await hazardRow(w, hazardId))?.photoIds).toEqual([photoId]);
    expect((await reportRow(w, reportId))?.photoIds).toEqual([photoId]);
    expect(await w.t.run((ctx) => ctx.db.query('photos').collect())).toHaveLength(1);
  });

  test('another person’s photo is refused, and nothing of it changes', async () => {
    const { w, photoId } = await onBoth('Mine');
    const before = await row(w, photoId);
    await expect(
      w.other.as.mutation(api.photos.putOnReport, {
        photoId,
        placeOnMap: false,
        caption: 'Theirs',
      }),
    ).rejects.toThrow('Not your photo');
    await expect(fileReport(w, [photoId], w.other)).rejects.toThrow();
    await expect(fileHazard(w, [photoId], w.other)).rejects.toThrow();
    expect(await row(w, photoId)).toEqual(before);
  });

  test('signed out, and somebody under 18, are refused', async () => {
    const w = await world();
    const photoId = await hazardPhoto(w);
    await expect(
      w.t.mutation(api.photos.putOnReport, { photoId, placeOnMap: false }),
    ).rejects.toThrow(/not authenticated/i);
    await w.t.run((ctx) => ctx.db.patch(w.author.id, { dateOfBirth: T0 - 16 * 365 * DAY }));
    await expect(
      w.author.as.mutation(api.photos.putOnReport, { photoId, placeOnMap: false }),
    ).rejects.toThrow('Minors cannot post');
  });

  test('one that is gone answers false, for the app to send it again', async () => {
    const w = await world();
    const gone = await hazardPhoto(w);
    const purged = await hazardPhoto(w);
    const erased = await hazardPhoto(w);
    await w.t.run(async (ctx) => {
      await ctx.db.delete(gone);
      await ctx.db.patch(purged, { purgedAt: T0, moderationStatus: 'removed' });
      await ctx.db.patch(erased, { erasedAt: T0 });
    });
    for (const photoId of [gone, purged, erased])
      expect(
        await w.author.as.mutation(api.photos.putOnReport, { photoId, placeOnMap: false }),
      ).toBe(false);
  });

  test('where it was taken is kept only when it goes on the map (D42), and is a real place', async () => {
    const w = await world();
    const photoId = await hazardPhoto(w);
    const put = (placeOnMap: boolean, coord = AT) =>
      w.author.as.mutation(api.photos.putOnReport, { photoId, placeOnMap, coord });
    await put(false);
    expect((await row(w, photoId))?.coord).toBeUndefined();
    await put(true);
    expect(await row(w, photoId)).toMatchObject({ coord: AT, placeOnMap: true });
    await put(false);
    expect((await row(w, photoId))?.coord).toBeUndefined();
    await expect(put(true, { lat: 95, lng: 0 })).rejects.toThrow('out of range');
  });

  test('on a report already it is left as it is: that report’s edit changes it, on record', async () => {
    const { w, photoId } = await onBoth('First');
    expect(
      await w.author.as.mutation(api.photos.putOnReport, {
        photoId,
        placeOnMap: true,
        coord: AT,
        caption: 'Second',
      }),
    ).toBe(true);
    expect(await row(w, photoId)).toMatchObject({ caption: 'First', placeOnMap: false });
  });

  test('one under a flag goes on as it stands', async () => {
    const w = await world();
    const photoId = await hazardPhoto(w);
    await fileHazard(w, [photoId]);
    await w.other.as.mutation(api.contentFlags.flag, {
      targetType: 'photo',
      targetId: photoId,
      reason: 'inappropriate',
    });
    expect(
      await w.author.as.mutation(api.photos.putOnReport, {
        photoId,
        placeOnMap: false,
        caption: 'Nothing to see',
      }),
    ).toBe(true);
    expect((await row(w, photoId))?.caption).toBeUndefined();
  });

  test('counted once as an ordinary photo; past that limit the hazard keeps its photo', async () => {
    const w = await world();
    const ids: PhotoId[] = [];
    let refused: PhotoId | undefined;
    for (let i = 0; i < 200 && refused === undefined; i++) {
      const id = await w.t.run(async (ctx) =>
        ctx.db.insert('photos', {
          moderationStatus: 'visible',
          storageId: await ctx.storage.store(new Blob([`f${i}`])),
          thumbStorageId: await ctx.storage.store(new Blob([`t${i}`])),
          uploaderId: w.author.id,
          purpose: 'hazard',
          placeOnMap: false,
          createdAt: T0,
        }),
      );
      const put = () =>
        w.author.as.mutation(api.photos.putOnReport, { photoId: id, placeOnMap: false });
      try {
        await put();
        ids.push(id);
        // Again costs nothing: it is an ordinary photo now.
        if (i === 0) for (let j = 0; j < 5; j++) await put();
      } catch {
        refused = id;
      }
    }
    expect(refused).toBeDefined();
    expect(ids.length).toBeGreaterThan(5);
    const hazardId = await fileHazard(w, [refused as PhotoId]);
    expect((await hazardRow(w, hazardId))?.photoIds).toEqual([refused]);
    expect((await row(w, refused as PhotoId))?.purpose).toBe('hazard');
  });
});

describe('the words under a photo', () => {
  test('cleaned on the way in, refused past the cap, and blank is none at all', async () => {
    const w = await world();
    const long = 'x'.repeat(PHOTO_CAPTION_MAX_CHARS + 1);
    const said = await reportPhoto(w, w.author, '  Thin\n\nhere ');
    expect((await row(w, said))?.caption).toBe('Thin here');
    expect(await row(w, await reportPhoto(w, w.author, ' \n '))).not.toHaveProperty('caption');
    await expect(reportPhoto(w, w.author, long)).rejects.toThrow('The caption');
    const reportId = await fileReport(w, [said]);
    await expect(edit(w, reportId, [said], [{ photoId: said, caption: long }])).rejects.toThrow(
      'The caption',
    );
    await edit(w, reportId, [said], [{ photoId: said, caption: ' Thin  there ' }]);
    expect((await row(w, said))?.caption).toBe('Thin there');
    await edit(w, reportId, [said], [{ photoId: said, caption: null }]);
    expect(await row(w, said)).not.toHaveProperty('caption');
  });

  test('an edit that says nothing of them, as an older app’s does, leaves them alone', async () => {
    const w = await world();
    const photoId = await reportPhoto(w, w.author, 'The cove');
    const reportId = await fileReport(w, [photoId]);
    await edit(w, reportId, [photoId]);
    expect((await row(w, photoId))?.caption).toBe('The cove');
  });

  test('only a photo on that report, of that author, that is up', async () => {
    const w = await world();
    const on = await reportPhoto(w, w.author, 'On');
    const off = await reportPhoto(w, w.author, 'Off');
    const hidden = await reportPhoto(w, w.author, 'Hidden');
    const theirs = await reportPhoto(w, w.other, 'Theirs');
    const reportId = await fileReport(w, [on, hidden]);
    await w.mod.as.mutation(api.moderation.setModerationStatus, {
      targetType: 'photo',
      targetId: hidden,
      status: 'hidden',
      reason: 'A face in frame',
    });
    const say = [on, off, hidden, theirs].map((photoId) => ({ photoId, caption: 'Changed' }));
    await edit(w, reportId, [on, hidden], say);
    expect(
      await Promise.all([on, off, hidden, theirs].map(async (id) => (await row(w, id))?.caption)),
    ).toEqual(['Changed', 'Off', 'Hidden', 'Theirs']);
    await expect(
      edit(w, reportId, [on, hidden], [{ photoId: on, caption: 'x' }], w.other),
    ).rejects.toThrow();
    expect((await row(w, on))?.caption).toBe('Changed');
  });

  test('what it said before is on the report’s record, for a moderator', async () => {
    const w = await world();
    const photoId = await reportPhoto(w, w.author, 'Before');
    const reportId = await fileReport(w, [photoId]);
    await edit(w, reportId, [photoId], [{ photoId, caption: 'After' }]);
    const history = await w.mod.as.query(api.contentRevisions.listForTarget, {
      targetType: 'report',
      targetId: reportId,
    });
    expect(JSON.stringify(history.revisions)).toContain('Before');
    expect(JSON.stringify(history.revisions)).not.toContain('After');
    expect(JSON.stringify(history)).toContain('After');
  });
});

describe('one photo on both, through each path', () => {
  const shown = async (w: W, reportId: Id<'reports'>, hazardId: Id<'hazards'>) => ({
    report: (await w.other.as.query(api.photos.getUrls, { reportId })).filter((p) => p.url).length,
    hazard: (await w.other.as.query(api.photos.getHazardUrls, { hazardId })).filter((p) => p.url)
      .length,
  });

  test('hidden by a moderator, it is hidden in both places, and back in both', async () => {
    const { w, photoId, hazardId, reportId } = await onBoth();
    const set = (status: 'hidden' | 'visible') =>
      w.mod.as.mutation(api.moderation.setModerationStatus, {
        targetType: 'photo',
        targetId: photoId,
        status,
        reason: 'x',
      });
    expect(await shown(w, reportId, hazardId)).toEqual({ report: 1, hazard: 1 });
    await set('hidden');
    expect(await shown(w, reportId, hazardId)).toEqual({ report: 0, hazard: 0 });
    await set('visible');
    expect(await shown(w, reportId, hazardId)).toEqual({ report: 1, hazard: 1 });
  });

  test('a flag on it is one flag, whichever place it was seen; taken off, it is withdrawn from both', async () => {
    const { w, photoId, hazardId, reportId } = await onBoth('The seam');
    await w.other.as.mutation(api.contentFlags.flag, {
      targetType: 'photo',
      targetId: photoId,
      reason: 'inappropriate',
    });
    await edit(w, reportId, []);
    expect(await row(w, photoId)).toMatchObject({
      moderationStatus: 'removed',
      caption: 'The seam',
    });
    expect((await reportRow(w, reportId))?.photoIds).toEqual([photoId]);
    expect((await hazardRow(w, hazardId))?.photoIds).toEqual([photoId]);
    expect(await shown(w, reportId, hazardId)).toEqual({ report: 0, hazard: 0 });
  });

  test('taken off the report, it comes off the hazard, which stays up; nothing else does', async () => {
    const { w, photoId, hazardId, reportId } = await onBoth();
    const own = await hazardPhoto(w);
    const elsewhere = await fileHazard(w, [own]);
    await w.t.run((ctx) => ctx.db.patch(hazardId, { photoIds: [photoId, own] }));
    await edit(w, reportId, []);
    expect(await hazardRow(w, hazardId)).toMatchObject({
      photoIds: [own],
      moderationStatus: 'visible',
      status: 'active',
    });
    expect((await hazardRow(w, elsewhere))?.photoIds).toEqual([own]);
    expect(await shown(w, reportId, hazardId)).toEqual({ report: 0, hazard: 1 });
  });

  test('a hazard under review keeps what it shows a moderator: the photo is hidden in both', async () => {
    const { w, photoId, hazardId, reportId } = await onBoth();
    await w.other.as.mutation(api.contentFlags.flag, {
      targetType: 'hazard',
      targetId: hazardId,
      reason: 'inappropriate',
    });
    await edit(w, reportId, []);
    expect((await hazardRow(w, hazardId))?.photoIds).toEqual([photoId]);
    expect((await row(w, photoId))?.moderationStatus).toBe('removed');
    expect(await shown(w, reportId, hazardId)).toEqual({ report: 0, hazard: 0 });
    expect(await stored(w, photoId)).not.toBeNull();
  });

  test('the hazard taken back, the report keeps the photo', async () => {
    const { w, photoId, hazardId, reportId } = await onBoth();
    await w.author.as.mutation(api.hazardWithdrawal.withdraw, { hazardId });
    vi.setSystemTime(T0 + PHOTO_ORPHAN_GRACE_MS + WITHDRAWN_ERASE_MS + DAY);
    await sweep(w);
    expect(await hazardRow(w, hazardId)).toBeNull();
    expect((await row(w, photoId))?.reportId).toBe(reportId);
    expect(await stored(w, photoId)).not.toBeNull();
  });

  test('the uploader’s delete leaves one a hazard or a report has: it is taken off there', async () => {
    const w = await world();
    const photoId = await hazardPhoto(w);
    const loose = await hazardPhoto(w);
    await fileHazard(w, [photoId]);
    const remove = (id: PhotoId) => w.author.as.mutation(api.photos.remove, { photoId: id });
    expect(await remove(photoId)).toEqual({ outcome: 'kept' });
    expect(await remove(loose)).toEqual({ outcome: 'deleted' });
    const posted = await reportPhoto(w);
    await fileReport(w, [posted]);
    expect(await remove(posted)).toEqual({ outcome: 'kept' });
    expect(await stored(w, photoId)).not.toBeNull();
  });

  test('the account deleted, it stays on both as a published photo does, without its words', async () => {
    const { w, photoId, hazardId, reportId } = await onBoth('The seam');
    await w.t.mutation(internal.accountDeletion.finalizeNow, { userId: w.author.id });
    await w.t.finishAllScheduledFunctions(vi.runAllTimers, 10_000);
    expect(await row(w, photoId)).not.toHaveProperty('caption');
    // A hazard's photo outlives its season (D66), and it is one row: so it does on the report too.
    vi.setSystemTime(Date.now() + 400 * DAY);
    await w.t.mutation(internal.storageHygiene.sweepDepartedPhotos, {});
    await sweep(w);
    expect((await hazardRow(w, hazardId))?.photoIds).toEqual([photoId]);
    expect((await reportRow(w, reportId))?.photoIds).toEqual([photoId]);
    expect(await stored(w, photoId)).not.toBeNull();
  });

  test('the report erased, the hazard keeps the photo without what the report said of it', async () => {
    const { w, photoId, hazardId, reportId } = await onBoth('The seam');
    await w.author.as.mutation(api.reports.remove, { reportId });
    vi.setSystemTime(T0 + PHOTO_ORPHAN_GRACE_MS + WITHDRAWN_ERASE_MS + DAY);
    await sweep(w);
    expect(await reportRow(w, reportId)).toBeNull();
    expect((await hazardRow(w, hazardId))?.photoIds).toEqual([photoId]);
    expect(await row(w, photoId)).not.toHaveProperty('caption');
    expect(await stored(w, photoId)).not.toBeNull();
  });

  test('a hazard’s read never gives the caption or the place', async () => {
    const w = await world();
    const photoId = await hazardPhoto(w);
    const hazardId = await fileHazard(w, [photoId]);
    await w.author.as.mutation(api.photos.putOnReport, {
      photoId,
      placeOnMap: true,
      coord: AT,
      caption: 'By my launch',
    });
    await fileReport(w, [photoId]);
    for (const who of [w.author, w.other]) {
      const [photo] = await who.as.query(api.photos.getHazardUrls, { hazardId });
      expect(Object.keys(photo as object).sort()).toEqual([
        'photoId',
        'placeOnMap',
        'thumbUrl',
        'url',
      ]);
      expect(photo?.placeOnMap).toBe(false);
    }
  });

  test(`only the first ${HAZARDS_LOOKED_AT} hazards filed after the photo are looked at`, async () => {
    const { w, photoId, hazardId, reportId } = await onBoth();
    const like = (await hazardRow(w, hazardId)) as Doc<'hazards'>;
    const { _id, _creationTime, ...fields } = like;
    const last = await w.t.run(async (ctx) => {
      let id = hazardId;
      for (let i = 0; i < HAZARDS_LOOKED_AT; i++) id = await ctx.db.insert('hazards', fields);
      return id;
    });
    await edit(w, reportId, []);
    expect((await hazardRow(w, hazardId))?.photoIds).toEqual([]);
    expect((await hazardRow(w, last))?.photoIds).toEqual([photoId]);
  });
});

describe('what a report said of photos a hazard keeps', () => {
  test('goes from a whole settlement’s worth of them, and not from one still on a report or held', async () => {
    const w = await world();
    const ids = await w.t.run(async (ctx) => {
      const storageId = await ctx.storage.store(new Blob(['x']));
      const made: PhotoId[] = [];
      for (let i = 0; i < SETTLE_CHUNK_IDS; i++)
        made.push(
          await ctx.db.insert('photos', {
            moderationStatus: i === 1 ? 'hidden' : 'visible',
            storageId,
            thumbStorageId: storageId,
            uploaderId: w.author.id,
            placeOnMap: true,
            coord: AT,
            caption: 'x'.repeat(PHOTO_CAPTION_MAX_CHARS),
            createdAt: T0,
          }),
        );
      return made;
    });
    const reportId = await fileReport(w, [ids[0] as PhotoId]);
    await w.t.mutation(internal.erasure.forgetOffReport, { photoIds: ids });
    await w.t.finishAllScheduledFunctions(vi.runAllTimers, 10_000);
    const rows = await w.t.run((ctx) => Promise.all(ids.map((id) => ctx.db.get(id))));
    expect(rows.flatMap((p, i) => (p?.caption !== undefined ? [i] : []))).toEqual([0, 1]);
    expect(rows.slice(2).every((p) => p?.coord === undefined && p?.placeOnMap === false)).toBe(
      true,
    );
    expect(rows[0]?.reportId).toBe(reportId);
  });
});

describe('at the edge of what an edit may carry, inside one transaction', () => {
  const ring = Array.from({ length: HAZARD_MAX_VERTICES }, (_, k) => {
    const a = (2 * Math.PI * k) / (HAZARD_MAX_VERTICES - 1);
    return [0.5 + 0.001 * Math.cos(a), 0.5 + 0.001 * Math.sin(a)];
  });
  async function full(flagged: boolean) {
    const w = await world();
    const seeded = await w.t.run(async (ctx) => {
      const storageId = await ctx.storage.store(new Blob(['x']));
      const photoIds: PhotoId[] = [];
      for (let i = 0; i < REPORT_MAX_PHOTOS; i++)
        photoIds.push(
          await ctx.db.insert('photos', {
            moderationStatus: 'visible',
            storageId,
            thumbStorageId: storageId,
            uploaderId: w.author.id,
            placeOnMap: false,
            caption: 'x'.repeat(PHOTO_CAPTION_MAX_CHARS),
            createdAt: T0,
          }),
        );
      return photoIds;
    });
    const reportId = await fileReport(w, seeded);
    await w.t.run(async (ctx) => {
      for (let i = 0; i < HAZARDS_LOOKED_AT; i++) {
        const targetId = await ctx.db.insert('hazards', {
          waterBodyId: w.waterBodyId,
          type: 'pressure_ridge',
          geometryKind: 'polygon',
          geometry: { type: 'Polygon', coordinates: [ring] },
          bbox: { minLat: 0.499, minLng: 0.499, maxLat: 0.501, maxLng: 0.501 },
          createdByUserId: w.author.id,
          photoIds: seeded,
          status: 'active',
          moderationStatus: 'visible',
          firstReportedAt: T0,
          lastConfirmedAt: T0,
          confirmCount: 0,
          goneCount: 0,
          createdAt: T0,
        });
        if (flagged)
          await ctx.db.insert('contentFlags', {
            flaggerId: w.other.id,
            targetType: 'hazard',
            targetId,
            reason: 'inappropriate',
            status: 'open',
            createdAt: T0,
          });
      }
    });
    return { w, reportId, photoIds: seeded };
  }

  test('every line under a full report’s photos, changed', async () => {
    const { w, reportId, photoIds } = await full(false);
    const caption = 'y'.repeat(PHOTO_CAPTION_MAX_CHARS);
    await edit(
      w,
      reportId,
      photoIds,
      photoIds.map((photoId) => ({ photoId, caption })),
    );
    expect((await row(w, photoIds.at(-1) as PhotoId))?.caption).toBe(caption);
  });

  test.each([
    ['taken off every hazard', false],
    ['withdrawn, every hazard under review', true],
  ])('every photo taken off it, and %s', async (_, flagged) => {
    const { w, reportId, photoIds } = await full(flagged);
    await edit(w, reportId, []);
    const hazards = await w.t.run((ctx) => ctx.db.query('hazards').collect());
    expect(hazards.every((h) => h.photoIds.length === (flagged ? photoIds.length : 0))).toBe(true);
    const last = await row(w, photoIds.at(-1) as PhotoId);
    expect(last?.moderationStatus).toBe(flagged ? 'removed' : 'visible');
  });
});

/** Every cron that can delete a photo, run to the end. */
async function sweep(w: W): Promise<void> {
  await w.t.mutation(internal.erasure.eraseDue, {});
  await w.t.finishAllScheduledFunctions(vi.runAllTimers, 10_000);
  await w.t.mutation(internal.storageHygiene.sweepOrphanPhotos, {});
  await w.t.finishAllScheduledFunctions(vi.runAllTimers, 10_000);
  await w.t.mutation(internal.photoPurge.purgeDuePhotos, {});
  await w.t.finishAllScheduledFunctions(vi.runAllTimers, 10_000);
}

describe('the file and the rows that name it (fast-check)', () => {
  const step = fc.oneof(
    fc.record({ do: fc.constant('hazard' as const), share: fc.boolean() }),
    fc.record({ do: fc.constant('report' as const), pick: fc.nat(7) }),
    fc.record({ do: fc.constant('edit' as const), report: fc.nat(3), keep: fc.nat(255) }),
    fc.record({ do: fc.constant('takeBack' as const), hazard: fc.nat(5) }),
    fc.record({ do: fc.constant('delete' as const), report: fc.nat(3) }),
    fc.record({ do: fc.constant('remove' as const), photo: fc.nat(7) }),
    fc.record({ do: fc.constant('hide' as const), photo: fc.nat(7) }),
    fc.record({ do: fc.constant('flag' as const), photo: fc.nat(7), hazard: fc.boolean() }),
    fc.record({ do: fc.constant('wait' as const), days: fc.integer({ min: 1, max: 40 }) }),
  );

  /** Rows somebody can still see or restore, and the photos they name. */
  async function named(w: W): Promise<Set<string>> {
    const ids = await w.t.run(async (ctx) => {
      const rows = [
        ...(await ctx.db.query('reports').collect()),
        ...(await ctx.db.query('hazards').collect()),
      ];
      return rows.flatMap((r) => r.photoIds);
    });
    return new Set<string>(ids);
  }

  test('never deleted while a live row names it; never left once the last one goes', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(step, { minLength: 2, maxLength: 12 }), async (steps) => {
        vi.setSystemTime(T0);
        const w = await world();
        const photos: PhotoId[] = [];
        const hazards: Id<'hazards'>[] = [];
        const reports: Id<'reports'>[] = [];
        const at = <T>(list: readonly T[], i: number) => list[i % Math.max(1, list.length)];
        /** What the app may be refused: a held hazard's take-back, a photo on another report. */
        const may = async (act: () => Promise<unknown>) => {
          try {
            await act();
          } catch (error) {
            if (!/ConvexError/.test(String((error as Error).name) + String(error))) throw error;
          }
        };
        const check = async () => {
          const live = await named(w);
          for (const id of photos) {
            const photo = await row(w, id);
            if (!live.has(id) || photo?.purgedAt !== undefined) continue;
            // A row that names it is there, and so is its file (a purged one is a tombstone).
            expect(photo).not.toBeNull();
            expect(await stored(w, id)).not.toBeNull();
          }
        };
        for (const s of steps) {
          if (s.do === 'hazard') {
            const id = await hazardPhoto(w);
            photos.push(id);
            hazards.push(await fileHazard(w, [id]));
            if (s.share) {
              await w.author.as.mutation(api.photos.putOnReport, {
                photoId: id,
                placeOnMap: false,
              });
              reports.push(await fileReport(w, [id]));
            }
          } else if (s.do === 'report') {
            const id = at(photos, s.pick) ?? (await reportPhoto(w));
            if (!photos.includes(id)) photos.push(id);
            await may(async () => {
              if (
                await w.author.as.mutation(api.photos.putOnReport, {
                  photoId: id,
                  placeOnMap: false,
                })
              )
                reports.push(await fileReport(w, [id]));
            });
          } else if (s.do === 'edit') {
            const reportId = at(reports, s.report);
            const report = reportId && (await reportRow(w, reportId));
            if (!report) continue;
            const keep = report.photoIds.filter((_, i) => (s.keep >> i) & 1);
            await may(() => edit(w, report._id, keep));
          } else if (s.do === 'takeBack') {
            const hazardId = at(hazards, s.hazard);
            if (hazardId)
              await may(() => w.author.as.mutation(api.hazardWithdrawal.withdraw, { hazardId }));
          } else if (s.do === 'delete') {
            const reportId = at(reports, s.report);
            if (reportId) await may(() => w.author.as.mutation(api.reports.remove, { reportId }));
          } else if (s.do === 'remove') {
            const photoId = at(photos, s.photo);
            if (photoId) await may(() => w.author.as.mutation(api.photos.remove, { photoId }));
          } else if (s.do === 'hide') {
            const targetId = at(photos, s.photo);
            if (targetId)
              await may(() =>
                w.mod.as.mutation(api.moderation.setModerationStatus, {
                  targetType: 'photo',
                  targetId,
                  status: 'hidden',
                  reason: 'x',
                }),
              );
          } else if (s.do === 'flag') {
            const targetId = s.hazard ? at(hazards, s.photo) : at(photos, s.photo);
            if (targetId)
              await may(() =>
                w.other.as.mutation(api.contentFlags.flag, {
                  targetType: s.hazard ? 'hazard' : 'photo',
                  targetId,
                  reason: 'inappropriate',
                }),
              );
          } else {
            vi.setSystemTime(Date.now() + s.days * DAY);
            await sweep(w);
          }
          await check();
        }
        // Everything let go of, and long enough passed.
        vi.setSystemTime(Date.now() + 2 * (PHOTO_ORPHAN_GRACE_MS + WITHDRAWN_ERASE_MS));
        await sweep(w);
        await sweep(w);
        await check();
        const live = await named(w);
        const held = await w.t.run(async (ctx) => {
          const flags = await ctx.db.query('contentFlags').collect();
          const verdicts = await ctx.db.query('contentVerdicts').collect();
          return [
            ...flags.filter((f) => f.status === 'open'),
            ...verdicts.filter((v) => v.standing),
          ].map((h) => h.targetId as string);
        });
        for (const id of photos) {
          const photo = await row(w, id);
          if (live.has(id) || held.includes(id) || photo?.moderationStatus !== 'visible') continue;
          expect.fail(`a photo nothing names was left: ${id}`);
        }
        // And no file is kept that no row names.
        const filesNamed = await w.t.run(async (ctx) => {
          const rows = await ctx.db.query('photos').collect();
          const owed = await ctx.db.query('photoFiles').collect();
          const ids = new Set<string>(rows.flatMap((p) => [p.storageId, p.thumbStorageId]));
          for (const o of owed) ids.add(o.storageId);
          const files = await ctx.db.system.query('_storage').collect();
          return files.filter((f) => !ids.has(f._id)).length;
        });
        expect(filesNamed).toBe(0);
      }),
      { numRuns: 25 },
    );
  }, 120_000);
});
