/**
 * **The line about a put-in its author placed by hand** (D742), end to end: it's kept on the report, goes
 * where the report's other typed words go, and leaves with them.
 */

import { ACCESS_LINE_MAX_CHARS } from '@skating/core';
import type { FunctionArgs } from 'convex/server';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { reportRedaction } from './lib/contentPurge';
import { ownWordsOf, reportLine } from './lib/reportWords';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const NOW = Date.UTC(2026, 0, 15, 17);
const LINE = 'I parked at the pull-off north of the bridge.';
const SPOT = { lat: 44.01, lng: -72 };

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
});

async function world() {
  const t = convexTest(schema, modules);
  const waterBodyId = await t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      name: 'Test Lake',
      searchText: 'Test Lake',
      type: 'lakePond' as const,
      source: 'osm' as const,
      externalId: 'way/1',
      polygon: {
        type: 'Polygon' as const,
        coordinates: [
          [
            [-72.01, 43.99],
            [-71.99, 43.99],
            [-71.99, 44.01],
            [-72.01, 44.01],
            [-72.01, 43.99],
          ],
        ],
      },
      bbox: { minLat: 43.99, minLng: -72.01, maxLat: 44.01, maxLng: -71.99 },
      centroid: { lat: 44, lng: -72 },
      interiorPoint: { lat: 44, lng: -72 },
      dedupStatus: 'clean' as const,
      createdAt: NOW,
    }),
  );
  const person = async (subject: string, role: 'member' | 'moderator' = 'member') => {
    const id = await t.run((ctx) =>
      ctx.db.insert('profiles', {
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
        createdAt: NOW,
      }),
    );
    return { id, as: t.withIdentity({ subject }) };
  };
  const author = await person('author');
  const reader = await person('reader');
  const mod = await person('mod', 'moderator');
  const content = {
    skateEndTime: NOW - 3_600_000,
    suitability: 'experienced_only' as const,
    surfaceTags: ['glass' as const],
    iceTypes: ['black_ice' as const],
    point: SPOT,
  };
  const post = (over: Partial<FunctionArgs<typeof api.reports.create>> = {}) =>
    author.as.mutation(api.reports.create, {
      ...content,
      waterBodyId,
      gettingOnNote: LINE,
      ...over,
    });
  const edit = (
    reportId: Id<'reports'>,
    over: Partial<FunctionArgs<typeof api.reports.update>> = {},
  ) => author.as.mutation(api.reports.update, { reportId, ...content, ...over });
  const row = (reportId: Id<'reports'>) => t.run((ctx) => ctx.db.get(reportId));
  const launch = () =>
    t.run((ctx) =>
      ctx.db.insert('putIns', {
        waterBodyId,
        coord: { lat: 43.99, lng: -72 },
        name: 'State launch',
        source: 'osm' as const,
        status: 'visible' as const,
        createdAt: NOW,
      }),
    );
  return { t, waterBodyId, author, reader, mod, post, edit, row, launch };
}

describe('posting one', () => {
  test('keeps it on the report, trimmed, for whoever reads the report, and files no alert', async () => {
    const { t, reader, post, row } = await world();
    const reportId = await post({ gettingOnNote: `  ${LINE}  ` });
    expect((await row(reportId))?.gettingOnNote).toBe(LINE);
    expect((await reader.as.query(api.reports.get, { reportId }))?.gettingOnNote).toBe(LINE);
    expect(await reader.as.query(api.accessAlerts.forReport, { reportId })).toEqual({
      places: [],
      notes: [LINE],
    });
    expect(await t.run((ctx) => ctx.db.query('accessAlerts').collect())).toEqual([]);
  });

  test('nothing typed is no field, and one past the limit is refused, never cut', async () => {
    const { post, row } = await world();
    for (const gettingOnNote of ['   ', null, undefined])
      expect(await row(await post({ gettingOnNote }))).not.toHaveProperty('gettingOnNote');
    await expect(post({ gettingOnNote: 'x'.repeat(ACCESS_LINE_MAX_CHARS + 1) })).rejects.toThrow(
      'The line about where you got on is 281 characters',
    );
  });

  test('is found by a search of Latest', async () => {
    const { t, post } = await world();
    await post();
    const [found] = await t.run((ctx) => ctx.db.query('posts').collect());
    expect(found?.searchText).toContain(LINE);
  });
});

describe('a report that keeps its put-in to itself', () => {
  test('keeps the line from everyone but its author and staff, a search included', async () => {
    const { t, author, reader, mod, post } = await world();
    const reportId = await post({ showPutIn: false });
    for (const who of [author, mod]) {
      expect((await who.as.query(api.reports.get, { reportId }))?.gettingOnNote).toBe(LINE);
      expect((await who.as.query(api.accessAlerts.forReport, { reportId }))?.notes).toEqual([LINE]);
    }
    expect(
      JSON.stringify([
        await reader.as.query(api.reports.get, { reportId }),
        await reader.as.query(api.accessAlerts.forReport, { reportId }),
        await t.query(api.reports.get, { reportId }),
      ]),
    ).not.toContain('pull-off');
    const [kept] = await t.run((ctx) => ctx.db.query('posts').collect());
    expect(kept?.searchText ?? '').not.toContain('pull-off');
  });
});

describe('editing it', () => {
  test('an app that doesn’t know it’s there leaves it, a new line replaces it, and emptied takes it off', async () => {
    const { t, post, edit, row } = await world();
    const reportId = await post();
    await edit(reportId);
    expect((await row(reportId))?.gettingOnNote).toBe(LINE);
    await edit(reportId, { gettingOnNote: ' By the dam. ' });
    expect((await row(reportId))?.gettingOnNote).toBe('By the dam.');
    await edit(reportId, { gettingOnNote: null });
    expect(await row(reportId)).not.toHaveProperty('gettingOnNote');
    // What it said before is the report's history, as its notes are.
    const revisions = await t.run((ctx) => ctx.db.query('contentRevisions').collect());
    expect(
      revisions.map((r) => (r.snapshot as { gettingOnNote?: string }).gettingOnNote),
    ).toContain(LINE);
  });

  test('a launch chosen since takes the line to the lake’s page, and it isn’t said twice', async () => {
    const { reader, post, edit, row, launch } = await world();
    const reportId = await post();
    const putInId = await launch();
    await edit(reportId, {
      putInId,
      access: { conditions: ['other_condition'], note: LINE },
    });
    expect(await row(reportId)).not.toHaveProperty('gettingOnNote');
    expect(await reader.as.query(api.accessAlerts.forReport, { reportId })).toMatchObject({
      places: [{ name: 'State launch' }],
      notes: [LINE],
    });
  });

  test('one that says nothing of what they found loses nobody’s words', async () => {
    const { post, edit, row, launch } = await world();
    const reportId = await post();
    await edit(reportId, { putInId: await launch() });
    expect((await row(reportId))?.gettingOnNote).toBe(LINE);
  });

  describe('with the spot taken off, the line goes with it (D746)', () => {
    // The apps now say the line goes too; one from before says nothing of it, or sends it still.
    test.each([{}, { gettingOnNote: null }, { gettingOnNote: LINE }])(
      'sent with %o',
      async (said) => {
        const { t, waterBodyId, reader, post, edit, row } = await world();
        const parkingAreaId = await t.run(async (ctx) => {
          const id = await ctx.db.insert('parkingAreas', {
            coord: { lat: 43.99, lng: -72 },
            source: 'osm' as const,
            status: 'visible' as const,
            amenities: [],
            createdAt: NOW,
          });
          await ctx.db.insert('parkingAreaBodies', {
            parkingAreaId: id,
            waterBodyId,
            inferred: false,
            createdAt: NOW,
          });
          return id;
        });
        for (const lot of [{}, { parkingAreaId }]) {
          const reportId = await post();
          await edit(reportId, { point: null, ...lot, ...said });
          const saved = await row(reportId);
          expect(saved).not.toHaveProperty('gettingOnNote');
          expect(saved).not.toHaveProperty('pointPlaced');
          expect(saved?.parkingAreaId).toBe(lot.parkingAreaId);
          const found = await reader.as.query(api.accessAlerts.forReport, { reportId });
          expect(found?.notes ?? []).toEqual([]);
        }
      },
    );

    test('and when an older app takes off the launch picked since, which says it by leaving both out', async () => {
      const { post, edit, row, launch } = await world();
      const reportId = await post();
      await edit(reportId, { putInId: await launch() });
      await edit(reportId, { point: undefined });
      expect(await row(reportId)).not.toHaveProperty('gettingOnNote');
    });

    test('an older app that leaves the spot out of an edit took nothing off, and the line stays', async () => {
      const { post, edit, row } = await world();
      const reportId = await post();
      await edit(reportId, { point: undefined });
      expect(await row(reportId)).toMatchObject({
        gettingOnNote: LINE,
        pointPlaced: true,
        point: SPOT,
      });
    });
  });
});

describe('judging it', () => {
  test('comes down with its report, and its author reads it back while it’s hidden', async () => {
    const { t, author, reader, post } = await world();
    const reportId = await post();
    await t.run((ctx) => ctx.db.patch(reportId, { moderationStatus: 'hidden' }));
    expect(await reader.as.query(api.reports.get, { reportId })).toBeNull();
    expect(await reader.as.query(api.accessAlerts.forReport, { reportId })).toBeNull();
    expect(await author.as.query(api.moderation.ownReportTakedown, { reportId })).toMatchObject({
      notes: `Getting on the ice: ${LINE}`,
    });
  });

  test('staff read it beside the notes, and it stands for a report with no other words', () => {
    expect(ownWordsOf({ notes: 'Glass.', gettingOnNote: LINE })).toBe(
      `Glass.\n\nGetting on the ice: ${LINE}`,
    );
    expect(ownWordsOf({ notes: ' ' })).toBeNull();
    const post = { title: undefined, body: 'Out to the island.', reportIds: [] };
    expect(reportLine({ gettingOnNote: LINE }, post as never)).toBe('Out to the island.');
    expect(reportLine({ gettingOnNote: LINE }, null)).toBe(`Getting on the ice: ${LINE}`);
    expect(reportLine({}, null)).toBe('');
  });
});

describe('leaving', () => {
  test('a purge of their words takes it, and nothing else to clear means none', async () => {
    const { post, row } = await world();
    const report = await row(await post());
    if (!report) throw new Error('no report');
    const cleared = reportRedaction(report);
    expect(cleared).toHaveProperty('gettingOnNote', undefined);
    expect(reportRedaction({ ...report, ...cleared })).toBeNull();
  });

  test('deleting the account clears it from the report that stays', async () => {
    const { t, author, post, row } = await world();
    const reportId = await post();
    await t.mutation(internal.accountDeletion.finalizeNow, { userId: author.id });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const left = await row(reportId);
    expect(left).toMatchObject({ iceTypes: [{ type: 'black_ice' }] });
    expect(left?.gettingOnNote).toBeUndefined();
    expect(JSON.stringify(await t.run((ctx) => ctx.db.query('posts').collect()))).not.toContain(
      'pull-off',
    );
  });
});
