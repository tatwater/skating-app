/**
 * **The line about a put-in its author placed by hand** (D742), end to end: it's kept on the report, goes
 * where the report's other typed words go, and leaves with them.
 */

import {
  ACCESS_LINE_MAX_CHARS,
  ACCESS_NOTE_NEEDED,
  ACCESS_REPORT_REASONS,
  editedAccess,
  gettingOnNoteLeft,
  type PostSheet,
  postSheetForEdit,
  type ReportSheetState,
  sheetReducer,
  toReportInput,
} from '@skating/core';
import type { FunctionArgs } from 'convex/server';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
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
  vi.unstubAllEnvs();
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
  const lot = () =>
    t.run(async (ctx) => {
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
  const alerts = () => t.run((ctx) => ctx.db.query('accessAlerts').collect());
  return { t, waterBodyId, author, reader, mod, post, edit, row, launch, lot, alerts };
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
        const { reader, lot, post, edit, row } = await world();
        const parkingAreaId = await lot();
        for (const parked of [{}, { parkingAreaId }]) {
          const reportId = await post();
          await edit(reportId, { point: null, ...parked, ...said });
          const saved = await row(reportId);
          expect(saved).not.toHaveProperty('gettingOnNote');
          expect(saved).not.toHaveProperty('pointPlaced');
          expect(saved?.parkingAreaId).toBe(parked.parkingAreaId);
          const found = await reader.as.query(api.accessAlerts.forReport, { reportId });
          expect(found?.notes ?? []).toEqual([]);
        }
      },
    );

    test('with the launch shown, an edit that takes the spot off, picks a lot and still sends the line files none of it', async () => {
      const { lot, post, edit, row, alerts } = await world();
      const parkingAreaId = await lot();
      const reportId = await post();
      await edit(reportId, {
        point: null,
        parkingAreaId,
        access: { conditions: ['icy_lot', 'other_condition'], note: LINE },
      });
      expect(await row(reportId)).not.toHaveProperty('gettingOnNote');
      const [filed, ...rest] = await alerts();
      expect(rest).toEqual([]);
      expect(filed).toMatchObject({ reason: 'icy_lot', parkingAreaId });
      expect(filed).not.toHaveProperty('note');
    });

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

/**
 * From the sheets themselves to what everybody is sent: each app opens the report, its author does anything
 * with the spot, the launch, the lot, the switch and the line, and saves it with the launch hidden (D746).
 */
describe('a report that hides its launch keeps the line to itself, whatever is edited', () => {
  type World = Awaited<ReturnType<typeof world>>;
  type Step = (sheet: ReportSheetState) => ReportSheetState;
  const APPS = ['web', 'web, findings unread', 'phone', 'an older app'] as const;
  const FOUND = { conditions: ['icy_lot' as const, 'other_condition' as const], note: LINE };

  const set =
    (key: keyof ReportSheetState['scalars'], value: unknown): Step =>
    (sheet) =>
      sheetReducer(sheet, { type: 'setScalar', key, value } as Parameters<typeof sheetReducer>[1]);
  const launchChosen = (putInId: string): Step => {
    const at = set('point', { lat: 43.99, lng: -72 });
    return (sheet) => at(set('putInId', putInId)(sheet));
  };
  const spotPlaced: Step = (sheet) => set('point', SPOT)(set('putInId', undefined)(sheet));
  const spotOff: Step = (sheet) => set('point', undefined)(set('putInId', undefined)(sheet));

  /** The report as an app's edit opens on it. Only the website reads what was filed, and it may fail to. */
  async function open({ author }: World, app: (typeof APPS)[number], reportId: Id<'reports'>) {
    const report = await author.as.query(api.reports.get, { reportId });
    if (!report) throw new Error('no report');
    const access =
      app === 'web' ? await author.as.query(api.accessAlerts.forReportEdit, { reportId }) : null;
    return postSheetForEdit(
      {
        reportId,
        waterBodyId: report.waterBodyId,
        skateEndTime: report.skateEndTime,
        iceTypes: report.iceTypes,
        surfaceTags: report.surfaceTags,
        suitability: report.suitability,
        photoIds: [],
        ...(report.pointPlaced || report.putInId ? { point: report.point } : {}),
        ...(report.putInId ? { putInId: report.putInId } : {}),
        ...(report.parkingAreaId ? { parkingAreaId: report.parkingAreaId } : {}),
        ...(report.gettingOnNote ? { gettingOnNote: report.gettingOnNote } : {}),
        ...(report.showPutIn !== undefined ? { showPutIn: report.showPutIn } : {}),
        ...(access ? { access } : {}),
      },
      null,
      NOW,
      () => 'key',
    );
  }

  const sheetOf = (post: PostSheet) => {
    const [report] = post.reports;
    if (!report) throw new Error('no sheet');
    return report.sheet;
  };
  const edited = (post: PostSheet, steps: readonly Step[]): PostSheet => ({
    ...post,
    reports: post.reports.map((report) => ({
      ...report,
      sheet: steps.reduce((sheet, step) => step(sheet), report.sheet),
    })),
  });

  /** *Save changes*, as `lib/sheetActions` has it in both apps. */
  async function save({ author }: World, post: PostSheet, reportId: Id<'reports'>) {
    const { waterBodyId: _lake, ...content } = toReportInput(sheetOf(post));
    const access = editedAccess(post);
    await author.as.mutation(api.reports.update, {
      ...content,
      reportId,
      ...(access ? { access: { ...access, offers: [...ACCESS_REPORT_REASONS] } } : {}),
    } as FunctionArgs<typeof api.reports.update>);
  }

  /** An app with one line for everything: it sends what's in the box wherever there's a place for it. */
  async function saveAsBefore(
    { author }: World,
    { scalars }: ReportSheetState,
    line: string | undefined,
    reportId: Id<'reports'>,
    says: { point: 'null' | 'nothing'; line: 'null' | 'nothing' | 'it' },
    hidden = true,
  ) {
    const { point, putInId, parkingAreaId } = scalars;
    await author.as.mutation(api.reports.update, {
      reportId,
      skateEndTime: NOW - 3_600_000,
      suitability: 'experienced_only',
      surfaceTags: ['glass'],
      iceTypes: ['black_ice'],
      ...(hidden ? { showPutIn: false } : {}),
      ...(point ? { point } : says.point === 'null' ? { point: null } : {}),
      ...(putInId ? { putInId } : {}),
      parkingAreaId: parkingAreaId ?? null,
      ...(says.line === 'null'
        ? { gettingOnNote: null }
        : says.line === 'it' && line
          ? { gettingOnNote: line }
          : {}),
      ...((putInId || parkingAreaId) && line ? { access: { ...FOUND, note: line } } : {}),
    } as FunctionArgs<typeof api.reports.update>);
  }

  /** Its lake has a group, so the post can be emailed to one. */
  async function withGroup(w: World) {
    vi.stubEnv('GROUP_MEMBER_EMAIL', 'member@example.test');
    vi.stubEnv('CONVEX_CLOUD_URL', 'https://prod-example.convex.cloud');
    await w.t.run(async (ctx) => {
      await ctx.db.patch(w.waterBodyId, { states: ['NH'] });
      await ctx.db.insert('skatingGroups', {
        name: 'A group',
        address: 'group@example.test',
        states: ['NH'],
        test: false,
        active: true,
        updatedAt: NOW,
      });
    });
  }

  /** What anybody but its author and staff is sent, and every alert as it's stored but for words kept for staff. */
  async function everywhere({ t, waterBodyId, reader, alerts }: World, reportId: Id<'reports'>) {
    const shareId = await t.run(async (ctx) => {
      const post = await ctx.db.query('posts').first();
      if (!post) throw new Error('no post');
      return ctx.db.insert('groupShares', {
        postId: post._id,
        authorId: post.authorId,
        status: 'waiting' as const,
        day: 20_260_115,
        createdAt: NOW,
        sendAfter: NOW,
      });
    });
    const email = await t.mutation(internal.groupShares.claim, { shareId });
    expect(email?.email.sections).toHaveLength(1);
    const posts = await t.run((ctx) => ctx.db.query('posts').collect());
    return JSON.stringify([
      (await alerts()).map(({ note, ...alert }) =>
        alert.lineTakenBack || alert.status === 'retracted' ? alert : { ...alert, note },
      ),
      await reader.as.query(api.accessAlerts.listForBody, { waterBodyId }),
      posts.map((p) => p.searchText),
      await reader.as.query(api.accessPoints.accessForBody, { waterBodyId }),
      await reader.as.query(api.accessAlerts.forReport, { reportId }),
      await reader.as.query(api.reports.get, { reportId }),
      await reader.as.query(api.reports.listCardsByWaterBody, {
        waterBodyId,
        paginationOpts: { numItems: 20, cursor: null },
      }),
      email,
    ]);
  }

  /** What an author may do with the spot, the launch, the lot, the switch and the line. */
  const stepsAt = (putInId: string, parkingAreaId: string): readonly Step[] => {
    return [
      spotPlaced,
      spotOff,
      launchChosen(putInId),
      set('parkingAreaId', parkingAreaId),
      set('parkingAreaId', undefined),
      set('showPutIn', false),
      set('showPutIn', true),
      (sheet) => set('accessNote', `${sheet.scalars.accessNote ?? ''} `)(sheet),
      // Their own words for the lot or launch, typed in an empty box.
      (sheet) =>
        sheet.scalars.accessNote?.trim() ? sheet : set('accessNote', 'Two cars fit.')(sheet),
      (sheet) =>
        sheetReducer(sheet, {
          type: 'select',
          field: 'accessConditions',
          key: 'icy_lot',
          value: 'icy_lot',
        } as Parameters<typeof sheetReducer>[1]),
    ];
  };

  test('property: no alert, page, card, search or email has it, from any app, and none drops it unsaid', async () => {
    const edits = fc.array(
      fc.record({
        app: fc.constantFrom(...APPS),
        steps: fc.array(fc.nat(9), { maxLength: 6 }),
        point: fc.constantFrom('null' as const, 'nothing' as const),
        line: fc.constantFrom('null' as const, 'nothing' as const, 'it' as const),
      }),
      { minLength: 1, maxLength: 3 },
    );
    let filed = 0;
    let gone = 0;
    await fc.assert(
      fc.asyncProperty(edits, async (sequence) => {
        const w = await world();
        await withGroup(w);
        const [putInId, parkingAreaId] = [await w.launch(), await w.lot()];
        const reportId = await w.post({ showPutIn: false });
        const STEPS = stepsAt(putInId, parkingAreaId);
        for (const { app, steps, ...says } of sequence) {
          const opened = await open(w, app, reportId);
          const chosen = steps.map((step) => STEPS[step] as Step);
          const had = (await w.row(reportId))?.gettingOnNote;
          if (app === 'an older app') {
            // It knows nothing of which place a line is about: whatever it opened with is in the box still.
            await saveAsBefore(w, sheetOf(edited(opened, chosen)), had, reportId, says);
          } else {
            const sheet = edited(opened, [...chosen, set('showPutIn', false)]);
            await save(w, sheet, reportId);
            if (had !== undefined && (await w.row(reportId))?.gettingOnNote === undefined) {
              gone += 1;
              const said = gettingOnNoteLeft(sheetOf(sheet), had, {
                files: app === 'web',
                editing: true,
              });
              expect(said).toMatch(/leaves your line (about it )?off this report/);
            }
          }
          expect(await everywhere(w, reportId)).not.toContain('pull-off');
        }
        filed += (await w.alerts()).length;
      }),
      { numRuns: 120 },
    );
    // What's theirs to say of a lot still goes up, and a line can still go: neither is vacuous.
    expect(filed).toBeGreaterThan(0);
    expect(gone).toBeGreaterThan(0);
  }, 60_000);

  const says = {
    point: fc.constantFrom('null' as const, 'nothing' as const),
    line: fc.constantFrom('null' as const, 'nothing' as const, 'it' as const),
  };
  const DONE = fc.array(
    fc.oneof(
      { weight: 3, arbitrary: fc.record({ did: fc.constant('send' as const) }) },
      {
        weight: 5,
        arbitrary: fc.record({
          did: fc.constant('edit' as const),
          app: fc.constantFrom(...APPS),
          steps: fc.array(fc.nat(9), { maxLength: 4 }),
          hidden: fc.boolean(),
          ...says,
        }),
      },
      {
        weight: 1,
        arbitrary: fc.record({ did: fc.constantFrom('pin' as const, 'retract' as const) }),
      },
    ),
    { minLength: 2, maxLength: 6 },
  );

  test('property: posted, sent late, hidden, shown, edited and pinned in any order, nobody has it while the launch is hidden', async () => {
    const seen = { shown: 0, back: 0 };
    await fc.assert(
      fc.asyncProperty(fc.boolean(), fc.boolean(), DONE, async (older, hiddenFirst, done) => {
        const w = await world();
        await withGroup(w);
        const [putInId, parkingAreaId] = [await w.launch(), await w.lot()];
        const reportId = await w.post({
          gettingOnNote: undefined,
          parkingAreaId,
          ...(hiddenFirst ? { showPutIn: false } : {}),
        });
        const STEPS = stepsAt(putInId, parkingAreaId);
        // As the report's sheet had them when it was posted, waiting to go up after it.
        const waiting = ['icy_lot' as const, 'other_condition' as const];
        for (const next of done) {
          if (next.did === 'send') {
            const reason = waiting.shift();
            if (reason !== undefined)
              await w.author.as.mutation(api.accessAlerts.create, {
                targetType: 'parking_area',
                reportId,
                parkingAreaId,
                reason,
                note: LINE,
                idempotencyKey: reason,
                ...(older ? {} : { noteAbout: 'spot' as const }),
              });
          } else if (next.did === 'edit') {
            const opened = await open(w, next.app, reportId);
            const chosen = next.steps.map((step) => STEPS[step] as Step);
            const shown = set('showPutIn', !next.hidden);
            if (next.app === 'an older app') {
              // Its one box opens on what was filed, else on the report's line.
              const filed = await w.author.as.query(api.accessAlerts.forReportEdit, { reportId });
              const line = filed?.note ?? (await w.row(reportId))?.gettingOnNote;
              const sheet = sheetOf(edited(opened, chosen));
              await saveAsBefore(w, sheet, line, reportId, next, next.hidden);
            } else await save(w, edited(opened, [...chosen, shown]), reportId);
          } else {
            const [alert] = (await w.alerts()).filter(({ status }) =>
              next.did === 'pin' ? status !== 'official' : status !== 'retracted',
            );
            if (alert === undefined || alert.retractedByUserId === w.author.id) continue;
            const reason = 'Checked.';
            if (next.did === 'pin')
              await w.mod.as.mutation(api.accessAlerts.setOfficial, {
                accessAlertId: alert._id,
                official: true,
                reason,
              });
            else
              await w.mod.as.mutation(api.accessAlerts.retract, {
                accessAlertId: alert._id,
                reason,
              });
          }
          const sent = (await everywhere(w, reportId)).includes('pull-off');
          const hidden = (await w.row(reportId))?.showPutIn === false;
          if (hidden) expect(sent).toBe(false);
          if (sent) seen.shown += 1;
        }
        seen.back += (await w.alerts()).filter(({ lineTakenBack }) => lineTakenBack).length;
      }),
      { numRuns: 150 },
    );
    // It was up for a while, and came down: neither is vacuous.
    expect(seen.shown).toBeGreaterThan(0);
    expect(seen.back).toBeGreaterThan(0);
  }, 90_000);

  describe('hiding the launch once the line is up (the founder, 2027-01-01)', () => {
    /** Posted with the launch shown and a lot picked: the line is on the lake's page, by itself and with a chip. */
    const up = async () => {
      const w = await world();
      const parkingAreaId = await w.lot();
      const reportId = await w.post({ gettingOnNote: undefined, parkingAreaId });
      for (const reason of ['icy_lot', 'other_condition'] as const)
        await w.author.as.mutation(api.accessAlerts.create, {
          targetType: 'parking_area',
          reportId,
          parkingAreaId,
          reason,
          note: LINE,
          noteAbout: 'spot',
        });
      const page = async () =>
        (await w.reader.as.query(api.accessAlerts.listForBody, { waterBodyId: w.waterBodyId })).map(
          ({ reason, note }) => [reason, note],
        );
      return { w, parkingAreaId, reportId, page };
    };

    test('takes it off the lake’s page, from any app, and the report keeps it; showing it again doesn’t file it', async () => {
      for (const app of APPS) {
        const { w, parkingAreaId, reportId, page } = await up();
        expect(await page()).toHaveLength(2);
        const turn = async (shown: boolean) => {
          if (app === 'an older app')
            await w.edit(reportId, { parkingAreaId, ...(shown ? {} : { showPutIn: false }) });
          else
            await save(
              w,
              edited(await open(w, app, reportId), [set('showPutIn', shown)]),
              reportId,
            );
        };
        await turn(false);
        // What else they found at the lot is still said of it.
        expect(await page()).toEqual([['icy_lot', undefined]]);
        expect((await w.row(reportId))?.gettingOnNote).toBe(LINE);
        const { notes } = (await w.author.as.query(api.accessAlerts.forReport, { reportId })) ?? {};
        expect(notes).toEqual([LINE]);
        await turn(true);
        expect(await page()).toEqual([['icy_lot', undefined]]);
        expect((await w.row(reportId))?.gettingOnNote).toBe(LINE);
      }
    });

    test('the form says so first, on the website', async () => {
      const { w, reportId } = await up();
      const sheet = edited(await open(w, 'web', reportId), [set('showPutIn', false)]);
      expect(gettingOnNoteLeft(sheetOf(sheet), undefined, { files: true })).toBe(
        'Your line about the spot you placed stays on the report, and only you and our moderators see it.',
      );
    });

    test('words about the lot, or a launch they picked, stay up', async () => {
      const w = await world();
      const [putInId, parkingAreaId] = [await w.launch(), await w.lot()];
      for (const at of [{ parkingAreaId }, { putInId, point: { lat: 43.99, lng: -72 } }]) {
        const reportId = await w.post({ gettingOnNote: undefined, ...at });
        const filed = {
          conditions: ['other_condition' as const],
          note: 'Two cars fit.',
          noteAbout: 'place' as const,
        };
        await w.edit(reportId, { ...at, access: filed });
        await w.edit(reportId, { ...at, showPutIn: false });
        const mine = (await w.alerts()).filter((alert) => alert.reportId === reportId);
        expect(mine).toMatchObject([{ status: 'active', note: 'Two cars fit.' }]);
      }
    });

    test('one a moderator pinned comes off too, and the pin keeps what else it says', async () => {
      const { w, parkingAreaId, reportId, page } = await up();
      for (const { _id } of await w.alerts())
        await w.mod.as.mutation(api.accessAlerts.setOfficial, {
          accessAlertId: _id,
          official: true,
          reason: 'Checked.',
        });
      await w.edit(reportId, { parkingAreaId, showPutIn: false });
      expect(await page()).toEqual([['icy_lot', undefined]]);
      // The words stay on the row, for staff.
      expect(await w.alerts()).toMatchObject([
        { status: 'official', note: LINE },
        { status: 'official', note: LINE },
      ]);
    });

    test('taken off in an edit after a moderator pinned it, it goes, and the pin keeps what else it says', async () => {
      const { w, parkingAreaId, reportId, page } = await up();
      const [chip] = await w.alerts();
      await w.mod.as.mutation(api.accessAlerts.setOfficial, {
        accessAlertId: chip?._id as Id<'accessAlerts'>,
        official: true,
        reason: 'Checked.',
      });
      await w.edit(reportId, { parkingAreaId, access: { conditions: [] } });
      expect(await page()).toEqual([['icy_lot', undefined]]);
    });

    test('put back up by a moderator after the launch was hidden, it comes back without it', async () => {
      const { w, parkingAreaId, reportId, page } = await up();
      const [chip] = await w.alerts();
      const accessAlertId = chip?._id as Id<'accessAlerts'>;
      await w.mod.as.mutation(api.accessAlerts.retract, { accessAlertId, reason: 'Not so.' });
      await w.edit(reportId, { parkingAreaId, showPutIn: false });
      const row = await w.t.run((ctx) =>
        ctx.db
          .query('moderationActions')
          .collect()
          .then((rows) => rows.find(({ action }) => action === 'retract_access_alert')),
      );
      await w.mod.as.mutation(api.undo.run, {
        actionId: row?._id as Id<'moderationActions'>,
        reason: 'A mistake.',
      });
      expect(await page()).toEqual([['icy_lot', undefined]]);
    });
  });

  describe('from the website', () => {
    const start = async (over: Parameters<World['post']>[0] = { showPutIn: false }) => {
      const w = await world();
      const reportId = await w.post(over);
      return { w, reportId, opened: await open(w, 'web', reportId) };
    };

    test('the spot taken off and a lot picked: the line goes, said first', async () => {
      const { w, reportId, opened } = await start();
      const sheet = edited(opened, [spotOff, set('parkingAreaId', await w.lot())]);
      expect(sheetOf(sheet).scalars.accessNote).toBeUndefined();
      expect(gettingOnNoteLeft(sheetOf(sheet), LINE, { files: true })).toBe(
        'You took off the spot you placed, so saving leaves your line about it off this report. Mark the spot again to keep it.',
      );
      await save(w, sheet, reportId);
      expect(await w.row(reportId)).not.toHaveProperty('gettingOnNote');
      expect(await w.alerts()).toEqual([]);
    });

    test('the spot kept and a lot added: the report keeps it', async () => {
      const { w, reportId, opened } = await start();
      const sheet = edited(opened, [set('parkingAreaId', await w.lot())]);
      expect(gettingOnNoteLeft(sheetOf(sheet), LINE, { files: true })).toBe(
        'Your line about the spot you placed stays on the report, and only you and our moderators see it.',
      );
      await save(w, sheet, reportId);
      expect((await w.row(reportId))?.gettingOnNote).toBe(LINE);
      expect(await w.alerts()).toEqual([]);
    });

    test('the spot swapped for a launch: the line goes', async () => {
      const { w, reportId, opened } = await start();
      await save(w, edited(opened, [launchChosen(await w.launch())]), reportId);
      expect(await w.row(reportId)).not.toHaveProperty('gettingOnNote');
      expect(await w.alerts()).toEqual([]);
    });

    test('the launch hidden in the same edit counts as hidden, before or after the lot', async () => {
      for (const hiddenFirst of [true, false]) {
        const { w, reportId, opened } = await start({});
        const steps = [set('showPutIn', false), set('parkingAreaId', await w.lot())];
        await save(w, edited(opened, hiddenFirst ? steps : steps.reverse()), reportId);
        expect((await w.row(reportId))?.gettingOnNote).toBe(LINE);
        expect(await w.alerts()).toEqual([]);
      }
    });

    test('words typed for the lot are the lot’s, and the line stays', async () => {
      const { w, reportId, opened } = await start();
      const parkingAreaId = await w.lot();
      const sheet = edited(opened, [
        set('parkingAreaId', parkingAreaId),
        set('accessNote', 'Two cars fit.'),
      ]);
      await save(w, sheet, reportId);
      expect((await w.row(reportId))?.gettingOnNote).toBe(LINE);
      expect(await w.alerts()).toMatchObject([
        { parkingAreaId, reason: 'other_condition', note: 'Two cars fit.' },
      ]);
    });

    test('with the launch shown, the line goes up to the lot, unless the spot was taken off', async () => {
      const kept = await start({});
      await save(
        kept.w,
        edited(kept.opened, [set('parkingAreaId', await kept.w.lot())]),
        kept.reportId,
      );
      expect(await kept.w.row(kept.reportId)).not.toHaveProperty('gettingOnNote');
      expect(await kept.w.alerts()).toMatchObject([{ note: LINE }]);

      const off = await start({});
      await save(
        off.w,
        edited(off.opened, [spotOff, set('parkingAreaId', await off.w.lot())]),
        off.reportId,
      );
      expect(await off.w.row(off.reportId)).not.toHaveProperty('gettingOnNote');
      expect(await off.w.alerts()).toEqual([]);
    });
  });

  describe('sent still by an app from before', () => {
    test('it isn’t filed, what else they found is, and the edit goes through', async () => {
      const w = await world();
      const parkingAreaId = await w.lot();
      const reportId = await w.post({ showPutIn: false });
      // Spaced another way is the same line.
      const note = ` ${LINE.replace(' ', '  ')} `;
      await w.edit(reportId, { showPutIn: false, parkingAreaId, access: { ...FOUND, note } });
      const [alert, ...rest] = await w.alerts();
      expect(rest).toEqual([]);
      expect(alert).toMatchObject({ reason: 'icy_lot', parkingAreaId });
      expect(alert).not.toHaveProperty('note');
      expect((await w.row(reportId))?.gettingOnNote).toBe(LINE);
    });

    test('one filed by itself, after its report, files nothing when it’s all there is', async () => {
      const w = await world();
      const parkingAreaId = await w.lot();
      const reportId = await w.post({ showPutIn: false, parkingAreaId });
      const file = (reason: 'icy_lot' | 'other_condition', note: string) =>
        w.author.as.mutation(api.accessAlerts.create, {
          targetType: 'parking_area',
          reportId,
          parkingAreaId,
          reason,
          note,
        });
      expect(await file('other_condition', LINE)).toBeNull();
      await file('icy_lot', LINE);
      expect((await w.alerts()).map(({ note }) => note)).toEqual([undefined]);
      expect((await w.row(reportId))?.gettingOnNote).toBe(LINE);
      // With nothing written it's still no finding at all.
      await expect(file('other_condition', ' ')).rejects.toThrow(ACCESS_NOTE_NEEDED);
    });
  });
});

/**
 * What was found at a lot goes up after its report, by itself, and can wait for a signal: by then the report may
 * have been edited from another device. Newer apps say what the note is about; older ones don't (D746).
 */
describe('a note filed after its report', () => {
  type World = Awaited<ReturnType<typeof world>>;
  const SAYS = ['spot', 'place', 'nothing'] as const;
  const TWO_CARS = 'Two cars fit.';
  const send = (
    w: World,
    reportId: Id<'reports'>,
    parkingAreaId: Id<'parkingAreas'>,
    about: (typeof SAYS)[number],
    note = LINE,
    reason: 'icy_lot' | 'other_condition' = 'other_condition',
  ) =>
    w.author.as.mutation(api.accessAlerts.create, {
      targetType: 'parking_area',
      reportId,
      parkingAreaId,
      reason,
      note,
      idempotencyKey: `${reportId}:${reason}`,
      ...(about === 'nothing' ? {} : { noteAbout: about }),
    });
  /** As the apps post one with a lot picked: the line isn't on the report, since it goes up with the lot. */
  const posted = async (over: Parameters<World['post']>[0] = {}) => {
    const w = await world();
    const parkingAreaId = await w.lot();
    const reportId = await w.post({ gettingOnNote: undefined, parkingAreaId, ...over });
    return { w, parkingAreaId, reportId };
  };

  test('with the launch shown, one about the spot is filed, and marked as that', async () => {
    for (const [about, marked] of [
      ['spot', true],
      ['place', undefined],
      // A spot placed by hand, and an app that can't say: it may be about the spot.
      ['nothing', true],
    ] as const) {
      const { w, parkingAreaId, reportId } = await posted();
      await send(w, reportId, parkingAreaId, about, TWO_CARS);
      const [alert] = await w.alerts();
      expect(alert).toMatchObject({ note: TWO_CARS, parkingAreaId });
      expect(alert?.noteOfSpot).toBe(marked);
      expect(await w.row(reportId)).not.toHaveProperty('gettingOnNote');
    }
  });

  test('with the launch hidden, the words stay on the report, and what else was found goes up', async () => {
    for (const about of ['spot', 'nothing'] as const) {
      const { w, parkingAreaId, reportId } = await posted({ showPutIn: false });
      await send(w, reportId, parkingAreaId, about, LINE, 'icy_lot');
      expect(await send(w, reportId, parkingAreaId, about)).toBeNull();
      const [alert, ...rest] = await w.alerts();
      expect(rest).toEqual([]);
      expect(alert).toMatchObject({ reason: 'icy_lot', parkingAreaId });
      expect(alert).not.toHaveProperty('note');
      expect((await w.row(reportId))?.gettingOnNote).toBe(LINE);
    }
  });

  test('an older app’s words for a lot still go up where no spot was placed, or a launch was picked', async () => {
    const w = await world();
    const parkingAreaId = await w.lot();
    for (const over of [{ point: undefined }, { putInId: await w.launch() }]) {
      const reportId = await w.post({
        gettingOnNote: undefined,
        parkingAreaId,
        showPutIn: false,
        ...over,
      });
      await send(w, reportId, parkingAreaId, 'nothing', TWO_CARS);
      const filed = (await w.alerts()).filter((alert) => alert.reportId === reportId);
      expect(filed).toMatchObject([{ note: TWO_CARS }]);
      expect(filed[0]).not.toHaveProperty('noteOfSpot');
    }
  });

  test('sent again after the launch was hidden from somewhere else, it isn’t filed', async () => {
    for (const about of ['spot', 'nothing'] as const) {
      const { w, parkingAreaId, reportId } = await posted();
      await w.edit(reportId, { parkingAreaId, showPutIn: false });
      await send(w, reportId, parkingAreaId, about);
      expect(await w.alerts()).toEqual([]);
      expect((await w.row(reportId))?.gettingOnNote).toBe(LINE);
    }
  });

  test('sent after the spot was taken off somewhere else, it goes with the spot', async () => {
    for (const showPutIn of [undefined, false]) {
      const { w, parkingAreaId, reportId } = await posted();
      await w.edit(reportId, { point: null, parkingAreaId, showPutIn });
      await send(w, reportId, parkingAreaId, 'spot');
      expect(await w.alerts()).toEqual([]);
      expect(await w.row(reportId)).not.toHaveProperty('gettingOnNote');
    }
    // One that can't say is about the lot, for all anybody knows: with the launch hidden, its words are kept.
    const { w, parkingAreaId, reportId } = await posted();
    await w.edit(reportId, { point: null, parkingAreaId, showPutIn: false });
    await send(w, reportId, parkingAreaId, 'nothing', TWO_CARS);
    expect(await w.alerts()).toEqual([]);
    expect((await w.row(reportId))?.gettingOnNote).toBe(TWO_CARS);
  });
});

describe('a note sent with an edit by an app that can’t say what it’s about', () => {
  const NOTE = { conditions: ['other_condition' as const], note: 'By the gray barn.' };

  test('with the launch hidden and a spot placed by hand, it stays on the report', async () => {
    const w = await world();
    const parkingAreaId = await w.lot();
    const reportId = await w.post({ showPutIn: false });
    // The one box opened on the line, and it was typed over.
    await w.edit(reportId, { showPutIn: false, parkingAreaId, access: NOTE });
    expect(await w.alerts()).toEqual([]);
    expect((await w.row(reportId))?.gettingOnNote).toBe(NOTE.note);
  });

  test('with words of theirs about the lot up already, it’s about the lot', async () => {
    const w = await world();
    const parkingAreaId = await w.lot();
    const reportId = await w.post({ showPutIn: false });
    const edit = (access: FunctionArgs<typeof api.reports.update>['access']) =>
      w.edit(reportId, { showPutIn: false, parkingAreaId, access });
    await edit({ ...NOTE, note: 'Two cars fit.', noteAbout: 'place' });
    await edit({ ...NOTE, note: 'Three cars fit.' });
    expect(await w.alerts()).toMatchObject([{ note: 'Three cars fit.' }]);
    expect((await w.row(reportId))?.gettingOnNote).toBe(LINE);
  });

  test('with the launch shown it’s filed, marked as maybe the spot’s, until a newer app says it isn’t', async () => {
    const w = await world();
    const parkingAreaId = await w.lot();
    const reportId = await w.post();
    await w.edit(reportId, { parkingAreaId, access: NOTE });
    expect(await w.alerts()).toMatchObject([{ note: NOTE.note, noteOfSpot: true }]);
    expect(await w.row(reportId)).not.toHaveProperty('gettingOnNote');
    await w.edit(reportId, {
      parkingAreaId,
      access: { ...NOTE, note: 'Two cars fit.', noteAbout: 'place' },
    });
    const [alert] = await w.alerts();
    expect(alert).toMatchObject({ note: 'Two cars fit.' });
    expect(alert).not.toHaveProperty('noteOfSpot');
  });
});

describe('while staff have hidden a place its report names', () => {
  type World = Awaited<ReturnType<typeof world>>;
  /** A launch and a lot picked, each with something found at it, and the one line beside both. */
  const up = async (reasons: readonly ('mud_at_launch' | 'icy_lot' | 'other_condition')[]) => {
    const w = await world();
    const [putInId, parkingAreaId] = [await w.launch(), await w.lot()];
    const reportId = await w.post({ gettingOnNote: undefined, putInId, parkingAreaId });
    for (const reason of reasons)
      await w.author.as.mutation(api.accessAlerts.create, {
        ...(reason === 'mud_at_launch'
          ? { targetType: 'put_in', putInId }
          : { targetType: 'parking_area', parkingAreaId }),
        reportId,
        reason,
        note: LINE,
        noteAbout: 'place',
      });
    const told = async (as: World['reader']['as']) => ({
      page: (await as.query(api.accessAlerts.listForBody, { waterBodyId: w.waterBodyId })).map(
        ({ reason, note }) => [reason, note],
      ),
      report: (await as.query(api.accessAlerts.forReport, { reportId }))?.notes,
    });
    const hide = () =>
      w.mod.as.mutation(api.putIns.hide, {
        waterBodyId: w.waterBodyId,
        coord: { lat: 43.99, lng: -72 },
        reason: 'Private land',
      });
    return { w, parkingAreaId, putInId, reportId, told, hide };
  };

  test('only its author and staff read it, what was found at the lot stays, and taking the hide back gives it back', async () => {
    const { w, told, hide } = await up(['mud_at_launch', 'icy_lot']);
    const before = await told(w.reader.as);
    expect(before.page).toHaveLength(2);
    expect(before.report).toEqual([LINE]);
    const { actionId } = await hide();
    expect(await told(w.reader.as)).toEqual({ page: [['icy_lot', undefined]], report: [] });
    for (const who of [w.author, w.mod])
      expect(await told(who.as)).toEqual({ page: before.page, report: [LINE] });
    // What an answer to it says back is the same.
    const lot = (await w.alerts()).find(({ reason }) => reason === 'icy_lot');
    const vote = {
      accessAlertId: lot?._id as Id<'accessAlerts'>,
      verdict: 'still_blocked',
    } as const;
    expect((await w.reader.as.mutation(api.accessAlerts.vote, vote)).note).toBeUndefined();
    await w.mod.as.mutation(api.undo.run, { actionId });
    expect(await told(w.reader.as)).toEqual(before);
  });

  test('a finding that was the line and nothing more isn’t there', async () => {
    const { w, reportId, told, hide } = await up(['other_condition']);
    const left = () => w.author.as.query(api.accessAlerts.leftByReport, { reportId });
    expect((await told(w.reader.as)).page).toEqual([['other_condition', LINE]]);
    expect(await left()).toMatchObject({ count: 1 });
    await hide();
    expect((await told(w.reader.as)).page).toEqual([]);
    expect((await told(w.author.as)).page).toEqual([['other_condition', LINE]]);
    expect(await left()).toMatchObject({ count: 0 });
  });

  test('a lot taken off the map counts, for the report and for a search, until it’s put back', async () => {
    const w = await world();
    const parkingAreaId = await w.lot();
    const reportId = await w.post({ parkingAreaId });
    const told = async (as: World['reader']['as']) => [
      (await as.query(api.reports.get, { reportId }))?.gettingOnNote,
      (await as.query(api.accessAlerts.forReport, { reportId }))?.notes ?? [],
      (
        await as.query(api.posts.searchFeed, {
          query: 'pull-off',
          paginationOpts: { numItems: 5, cursor: null },
        })
      ).page.length,
    ];
    expect(await told(w.reader.as)).toEqual([LINE, [LINE], 1]);
    const { actionId } = await w.mod.as.mutation(api.accessPoints.removeLot, {
      parkingAreaId,
      reason: 'Private land',
    });
    await w.t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await told(w.reader.as)).toEqual([undefined, [], 0]);
    expect((await told(w.author.as)).slice(0, 2)).toEqual([LINE, [LINE]]);
    await w.mod.as.mutation(api.undo.run, { actionId });
    await w.t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await told(w.reader.as)).toEqual([LINE, [LINE], 1]);
  });

  test('a finding that was only the line can’t be answered by anybody who isn’t told of it', async () => {
    const { w, hide } = await up(['other_condition']);
    const [line] = await w.alerts();
    const vote = {
      accessAlertId: line?._id as Id<'accessAlerts'>,
      verdict: 'still_blocked',
    } as const;
    const { actionId } = await hide();
    await expect(w.reader.as.mutation(api.accessAlerts.vote, vote)).rejects.toThrow(
      'Access alert not found',
    );
    expect((await w.mod.as.mutation(api.accessAlerts.vote, vote)).note).toBe(LINE);
    await w.mod.as.mutation(api.undo.run, { actionId });
    expect((await w.reader.as.mutation(api.accessAlerts.vote, vote)).note).toBe(LINE);
  });

  /** Erased, as 30 days after its author deleted it, `pageSize` of it a pass. */
  const erase = async (w: World, reportId: Id<'reports'>, pageSize?: number) => {
    await w.author.as.mutation(api.reports.remove, { reportId });
    vi.setSystemTime(Date.now() + 31 * 86_400_000);
    await w.t.mutation(internal.erasure.eraseDue, pageSize === undefined ? {} : { pageSize });
    await w.t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await w.row(reportId)).toBeNull();
  };
  const pin = async (w: World, accessAlertId: Id<'accessAlerts'>) =>
    w.mod.as.mutation(api.accessAlerts.setOfficial, {
      accessAlertId,
      official: true,
      reason: 'Checked.',
    });

  test('a line held back for what its report found elsewhere stays so once the report is erased, in one pass or in many', async () => {
    for (const pageSize of [undefined, 1]) {
      vi.setSystemTime(NOW);
      const w = await world();
      const [putInId, parkingAreaId] = [await w.launch(), await w.lot()];
      const reportId = await w.post({ gettingOnNote: undefined, parkingAreaId });
      // Found at a launch the report doesn't say it got on at, with no words: as many of them as a small pass writes.
      const lot = await w.t.run(async (ctx) => {
        const rest = {
          waterBodyId: w.waterBodyId,
          kind: 'condition',
          createdByUserId: w.author.id,
          reportId,
          createdAt: NOW,
          season: 2026,
          expiresAt: NOW + 86_400_000,
          status: 'active',
          confirmCount: 0,
          denyCount: 0,
        } as const;
        for (let i = 0; i < 20; i++)
          await ctx.db.insert('accessAlerts', {
            ...rest,
            targetType: 'put_in',
            putInId,
            reason: 'mud_at_launch',
          });
        return ctx.db.insert('accessAlerts', {
          ...rest,
          targetType: 'parking_area',
          parkingAreaId,
          reason: 'icy_lot',
          note: LINE,
        });
      });
      await pin(w, lot);
      await w.mod.as.mutation(api.putIns.hide, {
        waterBodyId: w.waterBodyId,
        coord: { lat: 43.99, lng: -72 },
        reason: 'Private land',
      });
      const read = async () =>
        (await w.reader.as.query(api.accessAlerts.listForBody, { waterBodyId: w.waterBodyId })).map(
          ({ reason, note }) => [reason, note],
        );
      expect(await read()).toEqual([['icy_lot', undefined]]);
      await erase(w, reportId, pageSize);
      expect(await read()).toEqual([['icy_lot', undefined]]);
    }
  });

  test('nor can one whose report is gone while its line was held back', async () => {
    const { w, reportId, hide } = await up(['other_condition']);
    const accessAlertId = (await w.alerts())[0]?._id as Id<'accessAlerts'>;
    await pin(w, accessAlertId);
    await hide();
    await erase(w, reportId);
    expect(await w.alerts()).toMatchObject([{ status: 'official', lineTakenBack: true }]);
    await expect(
      w.reader.as.mutation(api.accessAlerts.vote, { accessAlertId, verdict: 'still_blocked' }),
    ).rejects.toThrow('Access alert not found');
  });

  test('a line about a spot its author placed goes with its report, whoever pinned what it’s beside', async () => {
    const w = await world();
    const parkingAreaId = await w.lot();
    const reportId = await w.post({ gettingOnNote: undefined, parkingAreaId });
    for (const reason of ['icy_lot', 'not_plowed'] as const)
      await pin(
        w,
        await w.author.as.mutation(api.accessAlerts.create, {
          targetType: 'parking_area',
          parkingAreaId,
          reportId,
          reason,
          note: LINE,
          noteAbout: reason === 'icy_lot' ? 'spot' : 'place',
        }),
      );
    const read = async () =>
      (await w.reader.as.query(api.accessAlerts.listForBody, { waterBodyId: w.waterBodyId }))
        .map(({ reason, note }) => [reason, note])
        .sort();
    expect(await read()).toEqual([
      ['icy_lot', LINE],
      ['not_plowed', LINE],
    ]);
    await erase(w, reportId);
    expect(await read()).toEqual([
      ['icy_lot', undefined],
      ['not_plowed', LINE],
    ]);
  });

  test('a pinned finding its author takes off the report, or whose report is erased, stays without it', async () => {
    for (const how of ['edit', 'erase'] as const) {
      const { w, parkingAreaId, putInId, reportId, told, hide } = await up(['icy_lot']);
      const [pinned] = await w.alerts();
      await pin(w, pinned?._id as Id<'accessAlerts'>);
      await hide();
      if (how === 'edit')
        await w.edit(reportId, { putInId, parkingAreaId, access: { conditions: [] } });
      else await erase(w, reportId);
      const [row] = await w.alerts();
      expect(row).toMatchObject({ status: 'official', note: LINE });
      expect(row?.reportId).toBeUndefined();
      expect((await told(w.reader.as)).page).toEqual([['icy_lot', undefined]]);
    }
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
