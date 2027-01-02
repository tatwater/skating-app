/**
 * A report whose spot staff have hidden (D746), to everybody but its author and staff: every reader that sends
 * the spot, the launch or the line about it, held to what the same report is with no spot given. And its line,
 * held to what the report is without one, while any place it names is hidden (D761).
 */

import { type LatLng, seasonOf } from '@skating/core';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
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
  /** Another launch it found something at, which it didn't get on at. */
  also: number | null;
  shows: boolean;
}

/** The report with nothing said in its author's words: what was found that was only the line isn't there. */
const withNoLine = (r: Told): Told => ({
  ...r,
  line: false,
  found: r.found?.reason === 'other_condition' ? null : r.found,
});

async function seedReports(
  t: T,
  { lake, lot }: Awaited<ReturnType<typeof seedWorld>>,
  reports: readonly Told[],
  /** Those to seed with their line left out of what they found. */
  noteless: readonly boolean[] = [],
) {
  const ids: Id<'reports'>[] = [];
  for (const [i, { at, line, found, also, shows }] of reports.entries()) {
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
        const file = (
          place: Pick<Doc<'accessAlerts'>, 'targetType' | 'parkingAreaId' | 'putInId'>,
          { reason, about }: NonNullable<Told['found']>,
        ) =>
          ctx.db.insert('accessAlerts', {
            ...place,
            waterBodyId: lake,
            reason,
            kind: 'condition',
            ...(noteless[i] ? {} : { note: `quagga${i} past the sign` }),
            ...(about === 'spot' ? { noteOfSpot: true } : {}),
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
        if (found !== null) await file({ targetType: 'parking_area', parkingAreaId: lot }, found);
        if (also !== null) {
          const beach = await ctx.db.insert('putIns', {
            waterBodyId: lake,
            coord: along(also),
            source: 'osm',
            status: 'visible',
            name: `Beach ${i}`,
            createdAt: T0,
          });
          const plank = { reason: 'plank_needed', about: 'place' } as const;
          await file({ targetType: 'put_in', putInId: beach }, plank);
        }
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
    await name('accessAlerts', (row) => `${all.get(row.createdByUserId)} ${row.targetType}`);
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
    also: fc.option(stepArb),
    shows: fc.boolean(),
  })
  .map((r) =>
    r.at.kind === 'spot' ? r : { ...r, found: r.found && { ...r.found, about: 'place' } },
  );

describe('a report whose spot staff have hidden', () => {
  afterEach(() => vi.useRealTimers());

  test('is to everybody else what it would be with no spot given, with no line while a place it names is hidden, and itself again once it’s shown (property)', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(toldArb, { minLength: 1, maxLength: 3 }),
        fc.array(stepArb, { minLength: 1, maxLength: 2 }),
        fc.boolean(),
        async (reports, hides, lotToo) => {
          const t = convexTest(schema, modules);
          const world = await seedWorld(t);
          const ids = await seedReports(t, world, reports);
          const before = await toldTo(t, READER, world.lake, ids);
          const staff = await toldTo(t, MOD, world.lake, ids);
          const rows: Id<'putIns'>[] = [];
          for (const step of hides) rows.push(await hideAt(t, world.lake, along(step)));
          const showLot = (on: T, lot: Id<'parkingAreas'>, status: 'visible' | 'hidden') =>
            on.run((ctx) => ctx.db.patch(lot, { status }));
          if (lotToo) await showLot(t, world.lot, 'hidden');
          const resay = () =>
            t.mutation(internal.putIns.refreshLineSearch, { waterBodyId: world.lake });
          await resay();

          const hidden = (at: number) => hides.some((step) => Math.abs(step - at) <= REACH);
          const spotIs = ({ at }: Told) => at.kind !== 'none' && hidden(at.step);
          // Each of them parked at the lot.
          const lineIs = (r: Told) => lotToo || spotIs(r) || (r.also !== null && hidden(r.also));
          const other = convexTest(schema, modules);
          const otherWorld = await seedWorld(other);
          const otherIds = await seedReports(
            other,
            otherWorld,
            reports.map((r) => ({
              ...(lineIs(r) ? withNoLine(r) : r),
              ...(spotIs(r) ? { at: { kind: 'none' as const } } : {}),
              ...(r.also !== null && hidden(r.also) ? { also: null } : {}),
            })),
            reports.map(lineIs),
          );
          if (lotToo) await showLot(other, otherWorld.lot, 'hidden');
          expect(await toldTo(t, READER, world.lake, ids)).toEqual(
            await toldTo(other, READER, otherWorld.lake, otherIds),
          );
          // Staff still read all of it, on the report itself and beside the lot.
          const staffNow = await toldTo(t, MOD, world.lake, ids);
          expect(staffNow.list).toEqual(staff.list);
          const unmarked = ({ hidden: _, ...alert }: { hidden?: true }) => alert;
          expect(staffNow.alerts.map(unmarked)).toEqual(staff.alerts);

          await t.run(async (ctx) => {
            for (const id of rows) await ctx.db.delete(id);
          });
          await showLot(t, world.lot, 'visible');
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
      { at: { kind: 'spot', step: 0, outM: 0 }, line: true, found: null, also: null, shows: true },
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
      { at: { kind: 'spot', step: 0, outM: 0 }, line: false, found: line, also: null, shows: true },
      { at: { kind: 'launch', step: 1 }, line: false, found: null, also: null, shows: true },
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
      also: null,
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

describe('on a lake whose outline is as long as they come', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: T0 + 3_600_000 });
    // The suite's own after-test read of every lake has nothing to say of reports, and is slow over this one.
    (globalThis as { __shapeAuditOff?: boolean }).__shapeAuditOff = true;
  });
  afterEach(() => vi.useRealTimers());

  /** The same square, with 15,000 points on its shore: about 300 KB a read. */
  const LONG_SHORE = [0, 1, 2, 3].flatMap((side) => {
    const [[ax = 0, ay = 0] = [], [bx = 0, by = 0] = []] = [ring[side], ring[side + 1]];
    return Array.from({ length: 3_750 }, (_, i) => [
      ax + ((bx - ax) * i) / 3_750,
      ay + ((by - ay) * i) / 3_750,
    ]);
  });
  /** In two halves, since Convex holds no array of more than 8,192. */
  const LONG = {
    type: 'MultiPolygon' as const,
    coordinates: [LONG_SHORE.slice(0, 7_500), LONG_SHORE.slice(7_500)].map((half) => [
      [...half, ...half.slice(0, 1)],
    ]),
  };
  const SPOT: Told = {
    at: { kind: 'spot', step: 0, outM: 240 },
    line: true,
    found: { reason: 'plank_needed', about: 'place' },
    also: null,
    shows: true,
  };
  async function longLake(count: number) {
    const t = convexTest(schema, modules);
    const world = await seedWorld(t);
    await t.run((ctx) => ctx.db.patch(world.lake, { polygon: LONG }));
    await seedReports(
      t,
      world,
      Array.from({ length: count }, (_, i) => ({
        ...SPOT,
        at: { ...SPOT.at, step: i % 6 } as never,
      })),
    );
    await hideAt(t, world.lake, along(40));
    return { t, ...world };
  }

  test('a list of 64 findings, each with a line, is read', async () => {
    const { t, lake } = await longLake(64);
    const found = await t
      .withIdentity(READER)
      .query(api.accessAlerts.listForBody, { waterBodyId: lake });
    expect(found.filter(({ note }) => note?.startsWith('quagga'))).toHaveLength(64);
  }, 60_000);

  test('a page of 50 reports is read, those that keep their put-in back among them', async () => {
    const { t, lake } = await longLake(50);
    await t.run(async (ctx) => {
      const kept = await ctx.db.query('reports').take(10);
      for (const { _id } of kept) await ctx.db.patch(_id, { showPutIn: false });
    });
    const { page } = await t.withIdentity(READER).query(api.reports.listByWaterBody, {
      waterBodyId: lake,
      season: seasonOf(T0),
      paginationOpts: { numItems: 50, cursor: null },
    });
    expect(page).toHaveLength(50);
    expect(page.filter((r) => r.gettingOnNote !== undefined)).toHaveLength(40);
  }, 60_000);

  test('a pass over 60 reports with a line sets the words search goes by', async () => {
    const { t, lake } = await longLake(60);
    // Six of them to a day, as somebody's trip has: a pass reads every one its posts hold.
    await t.run(async (ctx) => {
      const reports = await ctx.db.query('reports').collect();
      const posts = await ctx.db.query('posts').collect();
      for (const [i, post] of posts.entries()) {
        const mine = reports.filter((_, at) => at % 10 === i);
        if (i >= 10) await ctx.db.delete(post._id);
        else await ctx.db.patch(post._id, { reportIds: mine.map(({ _id }) => _id) });
        for (const { _id } of i >= 10 ? [] : mine) await ctx.db.patch(_id, { postId: post._id });
      }
    });
    await hideAt(t, lake, along(0));
    await t.mutation(internal.putIns.refreshLineSearch, { waterBodyId: lake });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const words = await t.run(async (ctx) =>
      (await ctx.db.query('posts').collect()).map((p) => p.searchText ?? ''),
    );
    expect(words).toHaveLength(10);
    expect(words.join()).toContain('walrus');
    // A hide reaches the spots two steps along, and no further.
    for (const i of Array.from({ length: 60 }, (_, at) => at))
      expect([i, words.join().includes(`zebra${i} `)]).toEqual([i, i % 6 > REACH]);
  }, 60_000);
});
