/**
 * A report whose spot staff have hidden (D746), to everybody but its author and staff: every reader that sends
 * the spot, the launch or the line about it, held to what the same report is with no spot given.
 */

import { type LatLng, seasonOf } from '@skating/core';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id, TableNames } from './_generated/dataModel';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
type T = ReturnType<typeof convexTest>;

const T0 = Date.UTC(2027, 0, 5, 15);
const READER = { subject: 'reader' };
const MOD = { subject: 'mod' };
const MIDDLE = { lat: 44, lng: -72 };
const HALF = 0.05;
/** A place on the lake's south shore, `step` times 60 m along it, and as far out from it as asked. */
const along = (step: number, outM = 0): LatLng => ({
  lat: MIDDLE.lat - HALF + outM / 111_195,
  lng: MIDDLE.lng + (step * 60) / (111_195 * Math.cos(((MIDDLE.lat - HALF) * Math.PI) / 180)),
});
/** A hide reaches 150 m. */
const REACH = 2;

const profile = (subject: string, role: Doc<'profiles'>['role'] = 'member') => ({
  clerkUserId: subject,
  displayName: subject,
  username: subject,
  driveTimePrefMinutes: 60,
  profileVisibility: 'public' as const,
  notificationPrefs: {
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
  },
  dateOfBirth: Date.UTC(1990, 0, 1),
  reputationPoints: 0,
  role,
  status: 'active' as const,
  createdAt: T0,
});

const ring = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, 1],
  [-1, -1],
].map(([x = 0, y = 0]) => [MIDDLE.lng + x * HALF, MIDDLE.lat + y * HALF]);

async function seedWorld(t: T) {
  return t.run(async (ctx) => {
    await ctx.db.insert('profiles', profile('reader'));
    await ctx.db.insert('profiles', profile('mod', 'moderator'));
    const lake = await ctx.db.insert('waterBodies', {
      name: 'Big Lake',
      type: 'lakePond',
      source: 'osm',
      externalId: 'way/big',
      polygon: { type: 'Polygon', coordinates: [ring] },
      bbox: {
        minLat: MIDDLE.lat - HALF,
        minLng: MIDDLE.lng - HALF,
        maxLat: MIDDLE.lat + HALF,
        maxLng: MIDDLE.lng + HALF,
      },
      centroid: MIDDLE,
      interiorPoint: MIDDLE,
      surfaceAreaSqM: 8e7,
      states: ['NH'],
      searchText: 'Big Lake',
      dedupStatus: 'clean',
      createdAt: T0,
    });
    const lot = await ctx.db.insert('parkingAreas', {
      coord: along(40),
      source: 'osm',
      status: 'visible',
      amenities: [],
      name: 'Town lot',
      createdAt: T0,
    });
    await ctx.db.insert('parkingAreaBodies', {
      parkingAreaId: lot,
      waterBodyId: lake,
      inferred: true,
      createdAt: T0,
    });
    return { lake, lot };
  });
}

interface Told {
  /** Where they got on: nowhere said, a spot they placed (so far out from the shore), or a launch. */
  at:
    | { kind: 'none' }
    | { kind: 'spot'; step: number; outM: number }
    | { kind: 'launch'; step: number };
  line: boolean;
  /** What they found at the lot, and what its note is about. */
  found: { reason: 'plank_needed' | 'other_condition'; about: 'spot' | 'place' } | null;
  shows: boolean;
}

/** The report with no spot given: no line about one either, and nothing found that was only such a line. */
const withNoSpot = (r: Told): Told => ({
  ...r,
  at: { kind: 'none' },
  line: false,
  found: r.found?.about === 'spot' && r.found.reason === 'other_condition' ? null : r.found,
});

async function seedReports(
  t: T,
  { lake, lot }: Awaited<ReturnType<typeof seedWorld>>,
  reports: readonly Told[],
  /** Those to seed with the note of their spot left out of what they found. */
  noteless: readonly boolean[] = [],
) {
  const ids: Id<'reports'>[] = [];
  for (const [i, { at, line, found, shows }] of reports.entries()) {
    ids.push(
      await t.run(async (ctx) => {
        const authorId = await ctx.db.insert('profiles', profile(`author ${i}`));
        const coord =
          at.kind === 'spot'
            ? along(at.step, at.outM)
            : at.kind === 'launch'
              ? along(at.step)
              : null;
        const putInId =
          at.kind === 'launch' && coord !== null
            ? await ctx.db.insert('putIns', {
                waterBodyId: lake,
                coord,
                source: 'osm',
                status: 'visible',
                name: `Ramp ${i}`,
                createdAt: T0,
              })
            : undefined;
        const reportId = await ctx.db.insert('reports', {
          authorId,
          waterBodyId: lake,
          point: coord ?? MIDDLE,
          ...(coord !== null ? { pointPlaced: true } : {}),
          ...(putInId !== undefined ? { putInId } : {}),
          ...(line && at.kind === 'spot' ? { gettingOnNote: `zebra${i} by the bend` } : {}),
          ...(shows ? {} : { showPutIn: false }),
          parkingAreaId: lot,
          skateEndTime: T0 + i * 60_000,
          reportTime: T0,
          source: 'native',
          notes: `walrus${i}`,
          iceTypes: [],
          surfaceTags: [],
          photoIds: [],
          hazardIdsCreated: [],
          moderationStatus: 'visible',
          createdAt: T0,
          updatedAt: T0,
        });
        if (found !== null)
          await ctx.db.insert('accessAlerts', {
            targetType: 'parking_area',
            parkingAreaId: lot,
            waterBodyId: lake,
            reason: found.reason,
            kind: 'condition',
            ...(noteless[i] ? {} : { note: `quagga${i} past the sign` }),
            ...(found.about === 'spot' ? { noteOfSpot: true } : {}),
            dayOnly: !shows,
            reportId,
            season: seasonOf(T0),
            confirmCount: 0,
            denyCount: 0,
            status: 'active',
            createdByUserId: authorId,
            createdAt: T0,
            expiresAt: Date.now() + 86_400_000,
          });
        return reportId;
      }),
    );
  }
  await t.mutation(internal.posts.backfillFromReports, {});
  return ids;
}

const hideAt = (t: T, waterBodyId: Id<'waterBodies'>, coord: LatLng) =>
  t.run((ctx) =>
    ctx.db.insert('putIns', {
      waterBodyId,
      coord,
      source: 'derived',
      status: 'hidden',
      createdAt: T0,
    }),
  );

/** Everything that says where somebody got on, as `who` is told it, with each row by its number. */
async function toldTo(
  t: T,
  who: { subject: string },
  lake: Id<'waterBodies'>,
  ids: readonly Id<'reports'>[],
) {
  const as = t.withIdentity(who);
  const list = {
    waterBodyId: lake,
    season: seasonOf(T0),
    paginationOpts: { numItems: 20, cursor: null },
  };
  const answer = await as.query(api.accessPoints.accessForBody, { waterBodyId: lake });
  const found = [];
  for (const i of ids.keys())
    for (const word of ['zebra', 'quagga', 'walrus'])
      found.push([
        `${word}${i}`,
        (
          await as.query(api.posts.searchFeed, {
            query: `${word}${i}`,
            paginationOpts: { numItems: 20, cursor: null },
          })
        ).page.length,
      ]);
  const told = {
    each: await Promise.all(
      ids.map(async (reportId) => [
        await as.query(api.reports.get, { reportId }),
        await as.query(api.accessAlerts.forReport, { reportId }),
      ]),
    ),
    list: (await as.query(api.reports.listByWaterBody, list)).page,
    cards: (await as.query(api.reports.listCardsByWaterBody, list)).page,
    feed: (await as.query(api.posts.listFeed, { paginationOpts: list.paginationOpts })).page,
    alerts: answer.alerts.map(({ expiresAt: _, ...alert }) => alert),
    found,
  };
  const named = await t.run(async (ctx) => {
    const all = new Map<string, string>();
    const name = async <Table extends TableNames>(
      table: Table,
      of: (row: Doc<Table>) => unknown,
    ) => {
      for (const row of await ctx.db.query(table).collect())
        all.set(row._id, `${table} ${of(row as Doc<Table>)}`);
    };
    await name('profiles', (row) => row.username);
    await name('reports', (row) => row.skateEndTime);
    await name('posts', (row) => row.latestSkateEndTime);
    await name('putIns', (row) => row.name);
    await name('accessAlerts', (row) => all.get(row.createdByUserId));
    await name('waterBodies', (row) => row.name);
    await name('parkingAreas', (row) => row.name);
    return [...all];
  });
  const names = new Map(named);
  return JSON.parse(
    JSON.stringify(told, (key, value) =>
      key === '_creationTime'
        ? undefined
        : typeof value === 'string'
          ? (names.get(value) ?? value)
          : value,
    ),
  );
}

const stepArb = fc.integer({ min: -6, max: 6 });
const toldArb: fc.Arbitrary<Told> = fc
  .record({
    at: fc.oneof(
      fc.constant({ kind: 'none' as const }),
      fc.record({
        kind: fc.constant('spot' as const),
        step: stepArb,
        outM: fc.constantFrom(0, 90, 240),
      }),
      fc.record({ kind: fc.constant('launch' as const), step: stepArb }),
    ),
    line: fc.boolean(),
    found: fc.option(
      fc.record({
        reason: fc.constantFrom('plank_needed' as const, 'other_condition' as const),
        about: fc.constantFrom('spot' as const, 'place' as const),
      }),
    ),
    shows: fc.boolean(),
  })
  .map((r) =>
    r.at.kind === 'spot' ? r : { ...r, found: r.found && { ...r.found, about: 'place' } },
  );

describe('a report whose spot staff have hidden', () => {
  afterEach(() => vi.useRealTimers());

  test('is to everybody else what it would be with no spot given, and itself again once it’s shown (property)', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(toldArb, { minLength: 1, maxLength: 3 }),
        fc.array(stepArb, { minLength: 1, maxLength: 2 }),
        async (reports, hides) => {
          const t = convexTest(schema, modules);
          const world = await seedWorld(t);
          const ids = await seedReports(t, world, reports);
          const before = await toldTo(t, READER, world.lake, ids);
          const staff = await toldTo(t, MOD, world.lake, ids);
          const rows: Id<'putIns'>[] = [];
          for (const step of hides) rows.push(await hideAt(t, world.lake, along(step)));
          const resay = () =>
            t.mutation(internal.putIns.refreshLineSearch, { waterBodyId: world.lake });
          await resay();

          const isHidden = ({ at }: Told) =>
            at.kind !== 'none' && hides.some((step) => Math.abs(step - at.step) <= REACH);
          const other = convexTest(schema, modules);
          const otherWorld = await seedWorld(other);
          const otherIds = await seedReports(
            other,
            otherWorld,
            reports.map((r) => (isHidden(r) ? withNoSpot(r) : r)),
            reports.map((r) => isHidden(r) && r.found?.about === 'spot'),
          );
          expect(await toldTo(t, READER, world.lake, ids)).toEqual(
            await toldTo(other, READER, otherWorld.lake, otherIds),
          );
          // Staff still read all of it, on the report itself and beside the lot.
          const staffNow = await toldTo(t, MOD, world.lake, ids);
          expect(staffNow.list).toEqual(staff.list);
          expect(staffNow.alerts).toEqual(staff.alerts);

          await t.run(async (ctx) => {
            for (const id of rows) await ctx.db.delete(id);
          });
          await resay();
          expect(await toldTo(t, READER, world.lake, ids)).toEqual(before);
        },
      ),
      { numRuns: 60 },
    );
  }, 240_000);

  test('hiding it takes the line from everybody but its author and staff, and a search with it', async () => {
    vi.useFakeTimers({ now: T0 + 3_600_000 });
    const t = convexTest(schema, modules);
    const world = await seedWorld(t);
    const [reportId] = (await seedReports(t, world, [
      { at: { kind: 'spot', step: 0, outM: 0 }, line: true, found: null, shows: true },
    ])) as [Id<'reports'>];
    const read = async (who: { subject: string }) => {
      const as = t.withIdentity(who);
      const report = await as.query(api.reports.get, { reportId });
      const said = await as.query(api.accessAlerts.forReport, { reportId });
      return [report?.gettingOnNote, report?.point, said?.notes ?? []];
    };
    const found = async () =>
      (
        await t.withIdentity(READER).query(api.posts.searchFeed, {
          query: 'zebra0',
          paginationOpts: { numItems: 5, cursor: null },
        })
      ).page.length;
    const LINE = 'zebra0 by the bend';
    const whole = [LINE, along(0), [LINE]];
    expect(await read(READER)).toEqual(whole);
    expect(await found()).toBe(1);

    await t.withIdentity(MOD).mutation(api.putIns.hide, {
      waterBodyId: world.lake,
      coord: along(1),
      reason: 'Private land',
    });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await read(READER)).toEqual([undefined, MIDDLE, []]);
    expect(await found()).toBe(0);
    expect(await read({ subject: 'author 0' })).toEqual(whole);
    expect(await read(MOD)).toEqual(whole);
  });

  test('a finding at a hidden launch is still marked so for its author beside a line that isn’t there for them', async () => {
    const t = convexTest(schema, modules);
    const world = await seedWorld(t);
    const line = { reason: 'other_condition' as const, about: 'spot' as const };
    const [spotReport, launchReport] = (await seedReports(t, world, [
      { at: { kind: 'spot', step: 0, outM: 0 }, line: false, found: line, shows: true },
      { at: { kind: 'launch', step: 1 }, line: false, found: null, shows: true },
    ])) as [Id<'reports'>, Id<'reports'>];
    const atLaunch = await t.run(async (ctx) => {
      const report = await ctx.db.get(launchReport);
      if (report?.putInId === undefined) throw new Error('no launch');
      // Older than the line, so it comes after it in the lake's answer.
      return ctx.db.insert('accessAlerts', {
        targetType: 'put_in',
        putInId: report.putInId,
        waterBodyId: world.lake,
        reason: 'plank_needed',
        kind: 'condition',
        reportId: launchReport,
        season: seasonOf(T0),
        confirmCount: 0,
        denyCount: 0,
        status: 'active',
        createdByUserId: report.authorId,
        createdAt: T0 - 60_000,
        expiresAt: Date.now() + 86_400_000,
      });
    });
    const ofLake = async (who: string) =>
      (
        await t
          .withIdentity({ subject: who })
          .query(api.accessAlerts.listForBody, { waterBodyId: world.lake })
      ).map(({ id, note, hidden }) => [id === atLaunch ? 'launch' : 'line', note, hidden]);
    const LINE = 'quagga0 past the sign';
    expect(await ofLake('author 1')).toEqual([
      ['line', LINE, undefined],
      ['launch', undefined, undefined],
    ]);
    const left = () =>
      t
        .withIdentity({ subject: 'author 0' })
        .query(api.accessAlerts.leftByReport, { reportId: spotReport });
    expect(await left()).toEqual({ count: 1, kept: 0 });

    await hideAt(t, world.lake, along(0));
    expect(await ofLake('author 1')).toEqual([['launch', undefined, true]]);
    expect(await ofLake('author 0')).toEqual([['line', LINE, undefined]]);
    expect(await ofLake('reader')).toEqual([]);
    // What a report's own page says keeps each mark with its place too.
    expect(
      await t
        .withIdentity({ subject: 'author 1' })
        .query(api.accessAlerts.forReport, { reportId: launchReport }),
    ).toMatchObject({ places: [{ reasons: ['plank_needed'], hidden: true }] });
    // And nobody else reads the line there, so deleting its report leaves nothing up.
    expect(await left()).toEqual({ count: 0, kept: 0 });
  });

  test('the words search is put right for reports past the first page of them', async () => {
    vi.useFakeTimers({ now: T0 + 3_600_000 });
    const t = convexTest(schema, modules);
    const world = await seedWorld(t);
    const spot: Told = {
      at: { kind: 'spot', step: 0, outM: 0 },
      line: true,
      found: null,
      shows: true,
    };
    await seedReports(
      t,
      world,
      Array.from({ length: 30 }, () => spot),
    );
    const withLine = () =>
      t.run(
        async (ctx) =>
          (await ctx.db.query('posts').collect()).filter((p) => p.searchText?.includes('zebra'))
            .length,
      );
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await withLine()).toBe(30);
    await hideAt(t, world.lake, along(0));
    await t.mutation(internal.putIns.refreshLineSearch, { waterBodyId: world.lake });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await withLine()).toBe(0);
  });
});
