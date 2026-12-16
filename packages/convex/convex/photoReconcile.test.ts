/**
 * The determinate orphan check (`photoReconcile`).
 *
 * The property under test is the one the capped fast path can't offer: **it terminates with a correct
 * answer** for an uploader of any size, without ever deleting a referenced photo. Page sizes are forced
 * to 1 so the multi-transaction continuation — the whole reason this job exists — is what's exercised,
 * rather than a single page that happens to fit.
 */

import { seasonOf, seasonStartMs } from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { PHOTO_ORPHAN_GRACE_MS } from './lib/photoOrphans';
import { PHOTO_RECONCILE_LEASE_MS } from './photoReconcile';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');

const T0 = Date.UTC(2026, 0, 15, 14, 0, 0);
/** Comfortably past the orphan grace, so a photo is a deletion candidate. */
const OLD = T0 - PHOTO_ORPHAN_GRACE_MS - 24 * 3600_000;
/** An instant in the season before the one containing T0 — due under D66, unlike this season's. */
const lastSeason = () => seasonStartMs(seasonOf(T0)) - 3600_000;

const NOTIF_PREFS = {
  activityDetected: true,
  bountyRequest: true,
  hazardConfirmation: true,
  bountyAnswered: true,
  reportRated: true,
  reportCommented: true,
  contentFlagResolved: true,
  favoriteReport: true,
  nearbyReportDigest: false,
  greatReportNearby: false,
  moderatorDecision: false,
  supportEmailReceived: false,
};

function harness() {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  return convexTest(schema, modules);
}

afterEach(() => {
  vi.useRealTimers();
});

async function seedUploader(t: ReturnType<typeof convexTest>, subject: string) {
  return (await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIF_PREFS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role: 'member' as const,
      status: 'active' as const,
      createdAt: T0,
    }),
  )) as Id<'profiles'>;
}

async function seedBody(t: ReturnType<typeof convexTest>) {
  await t.mutation(internal.waterBodies.importCanonical, {
    bodies: [
      {
        source: 'osm' as const,
        states: ['VT'],
        externalId: 'osm/reconcile-1',
        osmId: 'osm/reconcile-1',
        name: 'Shelburne Pond',
        type: 'lakePond' as const,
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
        centroid: { lat: 0.5, lng: 0.5 },
      },
    ],
  });
  const bodies = await t.run((ctx) => ctx.db.query('waterBodies').collect());
  // biome-ignore lint/style/noNonNullAssertion: the import above just wrote it.
  return bodies[0]!._id;
}

/**
 * A photo with **real stored blobs**, not id-shaped strings — the trap `storageHygiene.test.ts`
 * documents. `storage.delete` on a nonsense id throws, the row is then kept as the only pointer to
 * blobs that don't exist, and an assertion reading "the photo is gone" fails for a reason that has
 * nothing to do with the logic under test.
 */
async function seedPhoto(
  t: ReturnType<typeof convexTest>,
  uploaderId: Id<'profiles'>,
  label: string,
  createdAt = OLD,
) {
  return t.run(async (ctx) => {
    const storageId = await ctx.storage.store(new Blob([`photo-${label}`]));
    const thumbStorageId = await ctx.storage.store(new Blob([`thumb-${label}`]));
    return ctx.db.insert('photos', {
      moderationStatus: 'visible' as const,
      storageId,
      thumbStorageId,
      uploaderId,
      caption: 'a caption',
      placeOnMap: false,
      createdAt,
    });
  });
}

/** Drive the staged job the way the scheduler would, forcing the continuation path. */
async function reconcile(
  t: ReturnType<typeof convexTest>,
  uploaderId: Id<'profiles'>,
  pageSize = 1,
) {
  await t.mutation(internal.photoReconcile.reconcileUploaderPhotos, { uploaderId, pageSize });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
}

describe('photoReconcile — the answer the capped scan cannot give', () => {
  test('deletes an unreferenced photo and keeps referenced ones, across pages', async () => {
    const t = harness();
    const uploader = await seedUploader(t, 'prolific');
    const bodyId = await seedBody(t);

    const orphan = await seedPhoto(t, uploader, 'orphan');
    const onReport = await seedPhoto(t, uploader, 'on-report');
    const onHazard = await seedPhoto(t, uploader, 'on-hazard');

    await t.run((ctx) =>
      ctx.db.insert('reports', {
        waterBodyId: bodyId,
        authorId: uploader,
        point: { lat: 0.5, lng: 0.5 },
        skateEndTime: OLD,
        reportTime: OLD,
        source: 'native' as const,
        iceTypes: [{ type: 'black_ice' as const }],
        surfaceTags: [],
        photoIds: [onReport],
        moderationStatus: 'visible' as const,
        hazardIdsCreated: [],
        createdAt: OLD,
        updatedAt: OLD,
      }),
    );
    await t.run((ctx) =>
      ctx.db.insert('hazards', {
        waterBodyId: bodyId,
        type: 'pressure_ridge' as const,
        geometryKind: 'point_radius' as const,
        geometry: { type: 'Point' as const, coordinates: [0.5, 0.5] },
        bbox: { minLat: 0.4, minLng: 0.4, maxLat: 0.6, maxLng: 0.6 },
        createdByUserId: uploader,
        photoIds: [onHazard],
        status: 'active' as const,
        moderationStatus: 'visible' as const,
        firstReportedAt: OLD,
        lastConfirmedAt: OLD,
        confirmCount: 0,
        goneCount: 0,
        createdAt: OLD,
      }),
    );

    await reconcile(t, uploader);

    expect(await t.run((ctx) => ctx.db.get(orphan))).toBeNull(); // named by nothing
    expect(await t.run((ctx) => ctx.db.get(onReport))).not.toBeNull(); // named by a report
    expect(await t.run((ctx) => ctx.db.get(onHazard))).not.toBeNull(); // named by a hazard
  });

  test('leaves no marks behind — the flag is scratch, not state', async () => {
    const t = harness();
    const uploader = await seedUploader(t, 'prolific');
    const young = await seedPhoto(t, uploader, 'young', T0 - 60_000); // inside the grace

    await reconcile(t, uploader);

    const photo = await t.run((ctx) => ctx.db.get(young));
    expect(photo).not.toBeNull(); // mid-submission, not abandoned
    expect(photo?.orphanCandidate).toBeUndefined();
  });

  test('is idempotent — a second run over a settled uploader changes nothing', async () => {
    const t = harness();
    const uploader = await seedUploader(t, 'prolific');
    const orphan = await seedPhoto(t, uploader, 'orphan');

    await reconcile(t, uploader);
    expect(await t.run((ctx) => ctx.db.get(orphan))).toBeNull();

    await expect(reconcile(t, uploader)).resolves.not.toThrow();
    expect(await t.run((ctx) => ctx.db.query('photos').collect())).toHaveLength(0);
  });

  /**
   * The reason this job is keyed on `uploaderId` and nothing else: it reclaims a **tombstone's** photos
   * as readily as a live account's. Deletion keeps the observation, so a departed uploader's reports
   * survive them — their reference scan stays exactly as capped as it was in life, and the fast path
   * would have gone on failing forever with the account no longer around to notice.
   */
  test('still works after the account is a tombstone', async () => {
    const t = harness();
    const uploader = await seedUploader(t, 'prolific');
    const orphan = await seedPhoto(t, uploader, 'orphan');

    await t.run((ctx) =>
      ctx.db.patch(uploader, {
        status: 'deleted' as const,
        deletedAt: T0,
        deletionRequestedAt: undefined,
      }),
    );

    await reconcile(t, uploader);

    expect(await t.run((ctx) => ctx.db.get(orphan))).toBeNull();
  });

  /**
   * A photo whose blob outlives the attempt keeps its row — it is the only pointer to those blobs — and
   * must be **unmarked**, so the next run re-derives the verdict instead of inheriting a stale one.
   */
  test('a photo whose blob will not delete is gone; its file is owed on the ledger (B01-5e)', async () => {
    const t = harness();
    const uploader = await seedUploader(t, 'prolific');
    const stuck = await seedPhoto(t, uploader, 'stuck');
    await t.run((ctx) => ctx.db.patch(stuck, { storageId: 'not-a-storage-id' }));

    await reconcile(t, uploader);

    expect(await t.run((ctx) => ctx.db.get(stuck))).toBeNull();
    const owed = await t.run((ctx) =>
      ctx.db
        .query('photoFiles')
        .withIndex('by_storage', (q) => q.eq('storageId', 'not-a-storage-id'))
        .first(),
    );
    expect(owed?.state).toBe('doomed');
  });
});

describe('the orphan walk no longer escalates (D258)', () => {
  /**
   * The capped one-shot scan is gone from the orphan walk: it owes each photo nothing cheap says is
   * shown to the photo settlement, whose check reads the uploader's history a page at a time and so
   * has no cap to hit. Nothing is handed to the reconcile, however prolific the uploader.
   */
  test('an orphan is owed to the settlement and deleted there, with nothing escalated', async () => {
    const t = harness();
    const uploader = await seedUploader(t, 'ordinary');
    const orphan = await seedPhoto(t, uploader, 'orphan');

    const swept = await t.mutation(internal.storageHygiene.sweepOrphanPhotos, {});
    expect(swept).toMatchObject({ examined: 1, owed: 1, lapDone: true });
    await t.mutation(internal.erasure.settleOwed, {});

    expect(await t.run((ctx) => ctx.db.get(orphan))).toBeNull();
    expect((await t.run((ctx) => ctx.db.get(uploader)))?.photoReconcileStartedAt).toBeUndefined();
  });
});

/**
 * D66's determinate path: the same machine, asking whether a **hazard** names the photo rather than
 * whether anything does. Reached when `expireDepartedPhotos`' one-shot hazard scan caps.
 */
describe('photoReconcile — season_expiry mode (D66)', () => {
  /** A tombstoned account with one photo on a report and one on a hazard, both from last season. */
  async function seedDeparted(t: ReturnType<typeof convexTest>) {
    const uploader = await seedUploader(t, 'departed');
    await t.run((ctx) => ctx.db.patch(uploader, { status: 'deleted' as const, deletedAt: T0 }));
    const bodyId = await seedBody(t);
    const onReport = await seedPhoto(t, uploader, 'on-report', lastSeason());
    const onHazard = await seedPhoto(t, uploader, 'on-hazard', lastSeason());
    const loose = await seedPhoto(t, uploader, 'loose', lastSeason());

    await t.run((ctx) =>
      ctx.db.insert('reports', {
        waterBodyId: bodyId,
        authorId: uploader,
        point: { lat: 0.5, lng: 0.5 },
        skateEndTime: lastSeason(),
        reportTime: lastSeason(),
        source: 'native' as const,
        iceTypes: [{ type: 'black_ice' as const }],
        surfaceTags: [],
        photoIds: [onReport],
        moderationStatus: 'visible' as const,
        hazardIdsCreated: [],
        createdAt: lastSeason(),
        updatedAt: lastSeason(),
      }),
    );
    await t.run((ctx) =>
      ctx.db.insert('hazards', {
        waterBodyId: bodyId,
        type: 'pressure_ridge' as const,
        geometryKind: 'point_radius' as const,
        geometry: { type: 'Point' as const, coordinates: [0.5, 0.5] },
        bbox: { minLat: 0.4, minLng: 0.4, maxLat: 0.6, maxLng: 0.6 },
        createdByUserId: uploader,
        photoIds: [onHazard],
        status: 'active' as const,
        moderationStatus: 'visible' as const,
        firstReportedAt: lastSeason(),
        lastConfirmedAt: lastSeason(),
        confirmCount: 0,
        goneCount: 0,
        createdAt: lastSeason(),
      }),
    );
    return { uploader, onReport, onHazard, loose };
  }

  async function runSeasonExpiry(
    t: ReturnType<typeof convexTest>,
    uploaderId: Id<'profiles'>,
    pageSize = 1,
  ) {
    await t.mutation(internal.photoReconcile.reconcileUploaderPhotos, {
      uploaderId,
      mode: 'season_expiry' as const,
      pageSize,
    });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
  }

  test('keeps the hazard photo and expires the rest — a report does not protect one', async () => {
    const t = harness();
    const { uploader, onReport, onHazard, loose } = await seedDeparted(t);

    await runSeasonExpiry(t, uploader);

    // The whole content of D66: a picture of an open lead is what the next skater on that shore needs.
    expect(await t.run((ctx) => ctx.db.get(onHazard))).not.toBeNull();
    // And the half that distinguishes this mode from the orphan check — the `reports` phase is absent
    // on purpose, so a surviving report is no defense.
    expect(await t.run((ctx) => ctx.db.get(onReport))).toBeNull();
    expect(await t.run((ctx) => ctx.db.get(loose))).toBeNull();
  });

  /**
   * The `access` phase (A06d), and it is the **only** clearing phase besides `hazards` that runs in
   * this mode — which is the D66 carve-out expressed as a list entry in `MODES`.
   *
   * The escalation path matters more than it looks: this is the completing pass that runs when the
   * one-shot scan in `expireDepartedPhotos` caps out, so a prolific contributor's access photos take
   * *this* route rather than that one. Omitting the phase would have made the carve-out hold for
   * ordinary accounts and silently fail for exactly the accounts with the most to lose.
   */
  test('keeps an access-point photo too — infrastructure is not on the seasonal clock', async () => {
    const t = harness();
    const { uploader, loose } = await seedDeparted(t);
    const bodyId = await seedBody(t);
    const onAccessPoint = await seedPhoto(t, uploader, 'on-access-point', lastSeason());
    const putInId = await t.run((ctx) =>
      ctx.db.insert('putIns', {
        waterBodyId: bodyId,
        coord: { lat: 0.5, lng: 0.5 },
        source: 'osm' as const,
        status: 'visible' as const,
        createdAt: lastSeason(),
      }),
    );
    await t.run((ctx) =>
      ctx.db.insert('accessPhotos', {
        targetType: 'put_in' as const,
        putInId,
        photoId: onAccessPoint,
        uploaderId: uploader,
        createdAt: lastSeason(),
      }),
    );

    await runSeasonExpiry(t, uploader);

    expect(await t.run((ctx) => ctx.db.get(onAccessPoint))).not.toBeNull();
    expect(await t.run((ctx) => ctx.db.get(loose))).toBeNull();
  });

  test('does not touch this season, whatever else is true', async () => {
    const t = harness();
    const { uploader } = await seedDeparted(t);
    const current = await seedPhoto(t, uploader, 'current', T0 - 60_000);

    await runSeasonExpiry(t, uploader);
    expect(await t.run((ctx) => ctx.db.get(current))).not.toBeNull();
  });

  test('stamps the completion marker, so the daily queue lets the account go', async () => {
    const t = harness();
    const { uploader } = await seedDeparted(t);

    await runSeasonExpiry(t, uploader);
    const profile = await t.run((ctx) => ctx.db.get(uploader));
    expect(profile?.photosExpiredForSeason).toBe(seasonOf(T0));
  });

  test('abandons the run if the deletion was canceled underneath it', async () => {
    const t = harness();
    const { uploader, loose } = await seedDeparted(t);
    // Between the escalation and the run, they changed their mind. An ordinary account's photos are
    // on no clock at all.
    await t.run((ctx) =>
      ctx.db.patch(uploader, { status: 'active' as const, deletedAt: undefined }),
    );

    await runSeasonExpiry(t, uploader);
    expect(await t.run((ctx) => ctx.db.get(loose))).not.toBeNull();
    expect((await t.run((ctx) => ctx.db.get(uploader)))?.photosExpiredForSeason).toBeUndefined();
  });

  test('leaves no marks behind, and never sets the orphan job’s flag', async () => {
    const t = harness();
    const { uploader } = await seedDeparted(t);

    await runSeasonExpiry(t, uploader);
    const photos = await t.run((ctx) => ctx.db.query('photos').collect());
    // Separate scratch fields are why the two daily crons can't clear each other's marks.
    expect(photos.every((p) => p.seasonExpiryCandidate === undefined)).toBe(true);
    expect(photos.every((p) => p.orphanCandidate === undefined)).toBe(true);
  });
});

/**
 * One hazard, so a `scanCap` of 1 makes the reference scan report `null`. Without a row the scan
 * returns an empty *set* rather than "couldn't determine", and the fast path answers inline — which is
 * a different code path from the one under test here.
 */
async function seedCappingHazard(
  t: ReturnType<typeof convexTest>,
  uploaderId: Id<'profiles'>,
  waterBodyId: Id<'waterBodies'>,
) {
  return t.run((ctx) =>
    ctx.db.insert('hazards', {
      waterBodyId,
      type: 'pressure_ridge' as const,
      geometryKind: 'point_radius' as const,
      geometry: { type: 'Point' as const, coordinates: [0.5, 0.5] },
      bbox: { minLat: 0.4, minLng: 0.4, maxLat: 0.6, maxLng: 0.6 },
      createdByUserId: uploaderId,
      photoIds: [],
      status: 'active' as const,
      moderationStatus: 'visible' as const,
      firstReportedAt: lastSeason(),
      lastConfirmedAt: lastSeason(),
      confirmCount: 0,
      goneCount: 0,
      createdAt: lastSeason(),
    }),
  );
}

/**
 * The starvation this replaced. A capped account that is merely *retried* is never marked, so it sits
 * at the front of `by_status_photos_expired` forever, occupying a slot in a bounded page — enough of
 * them and no other tombstone is ever reached. That is the shape A03/A04's pending sweep shipped and had
 * to fix, and it arrived here by the same route: treating "couldn't determine" as "try again".
 */
describe('expireDepartedPhotos escalates a capped account instead of retrying it', () => {
  test('hands off, marks, and stops occupying the daily queue', async () => {
    const t = harness();
    const uploader = await seedUploader(t, 'departed-prolific');
    await t.run((ctx) => ctx.db.patch(uploader, { status: 'deleted' as const, deletedAt: T0 }));
    const loose = await seedPhoto(t, uploader, 'loose', lastSeason());
    await seedCappingHazard(t, uploader, await seedBody(t));

    const claimedAt = T0 + 1_000;
    vi.setSystemTime(claimedAt);
    const result = await t.mutation(internal.storageHygiene.expireDepartedPhotos, {
      userId: uploader,
      // One hazard against a cap of 1 is the cheapest way to reach a `null`, which otherwise needs
      // REFERENCE_SCAN_CAP rows to provoke — which is precisely why this path went untested.
      scanCap: 1,
    });

    expect(result).toMatchObject({ escalated: true, deleted: 0 });
    // Nothing deleted on an unanswered question — that half was always right.
    expect(await t.run((ctx) => ctx.db.get(loose))).not.toBeNull();

    // **Claimed, not completed.** The account is leased but NOT marked: the work hasn't happened yet,
    // and saying it has is what turns a failed job into permanent retention.
    const claimed = await t.run((ctx) => ctx.db.get(uploader));
    expect(claimed?.photoReconcileStartedAt).toBe(claimedAt);
    expect(claimed?.photosExpiredForSeason).toBeUndefined();

    // The handoff finishes the job the fast path couldn't, and only then is it marked.
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await t.run((ctx) => ctx.db.get(loose))).toBeNull();
    const settled = await t.run((ctx) => ctx.db.get(uploader));
    expect(settled?.photosExpiredForSeason).toBe(seasonOf(T0));
    expect(settled?.photoReconcileStartedAt).toBeUndefined(); // lease released
    const queued = await t.mutation(internal.storageHygiene.sweepDepartedPhotos, {});
    expect(queued.accounts).toBe(0);
  });

  /**
   * The regression this whole lease exists for. Marking at *escalation* time meant a reconcile run
   * that died left the account excluded from every later sweep with its photos undeleted, and nothing
   * scheduled to look again — the failure is silent, and it is permanent.
   */
  test('a reconcile run that never completes leaves the account eligible tomorrow', async () => {
    const t = harness();
    const uploader = await seedUploader(t, 'departed-prolific');
    await t.run((ctx) => ctx.db.patch(uploader, { status: 'deleted' as const, deletedAt: T0 }));
    const loose = await seedPhoto(t, uploader, 'loose', lastSeason());
    await seedCappingHazard(t, uploader, await seedBody(t));

    // Simulate a run that claimed the account and then died before finishing — no scheduled
    // continuation, no marker.
    await t.run((ctx) => ctx.db.patch(uploader, { photoReconcileStartedAt: T0 }));

    expect((await t.run((ctx) => ctx.db.get(uploader)))?.photosExpiredForSeason).toBeUndefined();
    // Still offered by the sweep, because unmarked means unanswered.
    expect((await t.mutation(internal.storageHygiene.sweepDepartedPhotos, {})).accounts).toBe(1);

    // Once the lease goes stale it is taken over rather than respected: no retry at all is worse than
    // a retry that overlaps nothing.
    vi.setSystemTime(T0 + PHOTO_RECONCILE_LEASE_MS + 1000);
    await t.mutation(internal.storageHygiene.expireDepartedPhotos, {
      userId: uploader,
      scanCap: 1,
    });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await t.run((ctx) => ctx.db.get(loose))).toBeNull();
  });

  test('a live lease is respected, so two runs never interleave over the same photos', async () => {
    const t = harness();
    const uploader = await seedUploader(t, 'departed-prolific');
    await t.run((ctx) => ctx.db.patch(uploader, { status: 'deleted' as const, deletedAt: T0 }));
    await seedPhoto(t, uploader, 'loose', lastSeason());
    await seedCappingHazard(t, uploader, await seedBody(t));
    await t.run((ctx) => ctx.db.patch(uploader, { photoReconcileStartedAt: T0 }));

    // An hour later — well inside the lease. One run's `sweep` racing another's `mark` could delete a
    // photo the second had marked and not yet cleared, which is a *referenced* photo.
    vi.setSystemTime(T0 + 3600_000);
    const result = await t.mutation(internal.storageHygiene.expireDepartedPhotos, {
      userId: uploader,
      scanCap: 1,
    });
    expect(result).toMatchObject({ escalated: false });
  });
});
