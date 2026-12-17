/**
 * **History by what its rows weigh** (Bo46): a body's History and a person's over audit rows near a
 * document's weight (an audit row's metadata is uncapped), under Convex's real transaction limits.
 * Before, a page was sized by count and each row was read for the page and again for its undo state
 * (as its target's newest), so a body's History failed past about nine such rows a page. Now every
 * read a page makes is charged to its budget, the page ends before the first row it can't read whole,
 * and *Older* walks on from there: every row once, in order — a burst at one instant included — with
 * the undo the write would give, on both sides of every page's edge.
 */

import { compareHistoryRows, type HistoryCursor } from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { auditTargetLabelsWithin } from './lib/auditReads';
import { DOC_MAX, requestBudget } from './lib/readBudget';
import {
  CUT,
  UNDO_NEEDS_ROWS,
  type UndoState,
  undoState,
  undoStates,
  undoStatesWithin,
} from './lib/undo';
import { UNDO_CHECKED_ELSEWHERE } from './lib/undoReads';
import { shapeRows } from './people';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;
const NOW = Date.UTC(2027, 0, 15, 12);
const MIN = 60_000;
/** What makes a row weigh near a document: ~0.9 MB of metadata. */
const BLOB = 'x'.repeat(900_000);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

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

let seq = 0;
async function person(t: T, name: string, role: 'member' | 'admin' = 'admin') {
  const subject = `weight-${seq++}`;
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: name,
      username: subject,
      dateOfBirth: Date.UTC(1990, 0, 1),
      driveTimePrefMinutes: 60,
      profileVisibility: 'public',
      notificationPrefs: NOTIF_PREFS,
      reputationPoints: 0,
      role,
      status: 'active',
      createdAt: NOW - 400 * MIN,
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

async function lake(t: T) {
  return t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      name: 'Mascoma Lake',
      searchText: 'Mascoma Lake',
      type: 'lakePond' as const,
      source: 'osm' as const,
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
      dedupStatus: 'clean' as const,
      createdAt: NOW - 500 * MIN,
    }),
  );
}

type HeavyRow = {
  action: Doc<'moderationActions'>['action'];
  targetType: 'waterbody' | 'bodyLandmark' | 'hazard' | 'report' | 'post';
  targetId: string;
  at: number;
  actorId: Id<'profiles'>;
  metadata?: Record<string, unknown>;
};

/**
 * Heavy rows inserted straight into the log, oldest first (as they were written), each linked to its
 * body as the writers link them (with its actor and target kind), a few a transaction so no write
 * passes the limit. Their ids, in the order given.
 */
async function heavyRows(t: T, waterBodyId: Id<'waterBodies'>, given: HeavyRow[]) {
  const order = given.map((r, i) => ({ r, i })).sort((a, b) => a.r.at - b.r.at);
  const ids = new Array<Id<'moderationActions'>>(given.length);
  for (let at = 0; at < order.length; at += 8) {
    const chunk = order.slice(at, at + 8);
    const made = await t.run(async (ctx) => {
      const made: Id<'moderationActions'>[] = [];
      for (const { r } of chunk) {
        const actionId = await ctx.db.insert('moderationActions', {
          action: r.action,
          targetType: r.targetType,
          targetId: r.targetId,
          reason: 'Sample',
          actorId: r.actorId,
          metadata: { ...r.metadata, blob: BLOB },
          createdAt: r.at,
        });
        await ctx.db.insert('auditBodyLinks', {
          actionId,
          waterBodyId,
          action: r.action,
          self: r.targetType === 'waterbody' && r.targetId === waterBodyId,
          createdAt: r.at,
          actor: r.actorId,
          targetType: r.targetType,
        });
        made.push(actionId);
      }
      return made;
    });
    chunk.forEach(({ i }, k) => {
      ids[i] = made[k] as Id<'moderationActions'>;
    });
  }
  return ids;
}

type Entry = { id: string; createdAt: number; undo: UndoState };

/** Every page of a History, *Older* after *Older*, until it says it reached the end. */
async function walk(
  read: (before: HistoryCursor | undefined) => Promise<{
    entries: Entry[];
    capped: boolean;
    next: HistoryCursor | null;
  }>,
) {
  const pages: Entry[][] = [];
  let before: HistoryCursor | undefined;
  for (let i = 0; i < 40; i++) {
    const page = await read(before);
    pages.push(page.entries);
    // A page that isn't the end says so, and its cursor moves on.
    expect(page.capped).toBe(page.next !== null);
    if (page.next === null) return pages;
    if (before !== undefined) expect(compareHistoryRows(page.next, before)).toBeGreaterThan(0);
    before = page.next;
  }
  throw new Error('History never reached its end');
}

/** The rows in History's order: newest first, ids descending on a tie. */
function inOrder(rows: { id: string; at: number }[]): string[] {
  return [...rows]
    .sort((a, b) => compareHistoryRows({ at: a.at, id: a.id }, { at: b.at, id: b.id }))
    .map((r) => r.id);
}

/** Each entry's undo state is the one the engine gives that row alone, uncharged: no wrong offer. */
async function expectTrueUndo(t: T, viewerId: Id<'profiles'>, entries: Entry[]) {
  const fresh: UndoState[] = [];
  // One row a transaction: the row and its undo state's reads, each up to a document.
  for (const e of entries) {
    fresh.push(
      await t.run(async (ctx) => {
        const viewer = (await ctx.db.get(viewerId)) as Doc<'profiles'>;
        const row = (await ctx.db.get(e.id as Id<'moderationActions'>)) as Doc<'moderationActions'>;
        return undoState(ctx, viewer, row, 'list');
      }),
    );
  }
  expect(entries.map((e) => e.undo)).toEqual(fresh);
}

describe('a body’s History of rows near a document’s weight (Bo46)', () => {
  async function busyLake() {
    const t = harness();
    const teagan = await person(t, 'Teagan Atwater');
    const sarah = await person(t, 'Sarah Lin');
    const waterBodyId = await lake(t);
    // Twenty-four rows of ~0.9 MB: a third of them reference links (*Data*), the rest aliases
    // (*Names*), by two people — and five written at one instant, which no index orders by id.
    const specs: HeavyRow[] = Array.from({ length: 24 }, (_, i) => ({
      action: i % 3 === 0 ? 'set_reference_links' : 'set_aliases',
      targetType: 'waterbody',
      targetId: waterBodyId,
      at: i >= 8 && i <= 12 ? NOW - 8 * MIN : NOW - i * MIN,
      actorId: i % 2 === 0 ? teagan.id : sarah.id,
    }));
    const ids = await heavyRows(t, waterBodyId, specs);
    const rows = specs.map((s, i) => ({ ...s, id: ids[i] as string }));
    return { t, teagan, sarah, waterBodyId, rows };
  }

  test('pages by what its rows weigh: every row once, in order, a burst at one instant included', async () => {
    const { t, teagan, waterBodyId, rows } = await busyLake();
    const pages = await walk((before) =>
      teagan.as.query(api.bodyConsole.history, {
        waterBodyId,
        limit: 50,
        ...(before !== undefined ? { before } : {}),
      }),
    );
    // A page holds what its budget can read whole — several heavy rows, never one per page, and
    // never all 24 (about 22 MB of rows) at once.
    console.log(`a body's heavy History: pages of ${pages.map((p) => p.length).join(', ')}`);
    expect(pages.length).toBeGreaterThan(1);
    expect(pages.every((p) => p.length >= 4)).toBe(true);
    expect(pages.flat().map((e) => e.id)).toEqual(inOrder(rows));
    await expectTrueUndo(t, teagan.id, pages.flat());
    // Only the newest is offered; every older row on the same body is overtaken by it, across every
    // page's edge (a later page reads that newest row as its target's newest, once).
    const newest = pages[0]?.[0] as Entry;
    expect(newest.undo.state).not.toBe('overtaken');
    expect(
      pages
        .flat()
        .slice(1)
        .every((e) => e.undo.state === 'overtaken'),
    ).toBe(true);
  });

  test('each filter pages its heavy rows the same way: What, When and Who', async () => {
    const { t, teagan, sarah, waterBodyId, rows } = await busyLake();
    const read = (narrow: Record<string, unknown>) =>
      walk((before) =>
        teagan.as.query(api.bodyConsole.history, {
          waterBodyId,
          limit: 50,
          ...narrow,
          ...(before !== undefined ? { before } : {}),
        }),
      );
    const data = await read({ group: 'data' });
    expect(data.flat().map((e) => e.id)).toEqual(
      inOrder(rows.filter((r) => r.action === 'set_reference_links')),
    );
    const names = await read({ group: 'names' });
    expect(names.flat().map((e) => e.id)).toEqual(
      inOrder(rows.filter((r) => r.action === 'set_aliases')),
    );
    // A window whose ends fall inside the burst and past it: both ends included.
    const from = NOW - 15 * MIN;
    const to = NOW - 4 * MIN;
    const when = await read({ from, to });
    expect(when.flat().map((e) => e.id)).toEqual(
      inOrder(rows.filter((r) => r.at >= from && r.at <= to)),
    );
    const who = await read({ actor: sarah.id });
    expect(who.flat().map((e) => e.id)).toEqual(
      inOrder(rows.filter((r) => r.actorId === sarah.id)),
    );
    // Sixteen heavy rows are more than a page holds.
    expect(names.length).toBeGreaterThan(1);
    for (const pages of [data, names, when, who]) await expectTrueUndo(t, teagan.id, pages.flat());
  });

  test('undo offers on both sides of a page’s edge are the write’s own: one is undone, one refused', async () => {
    const t = harness();
    const teagan = await person(t, 'Teagan Atwater');
    const waterBodyId = await lake(t);
    // Fourteen landmarks, each edited once by a heavy row — each its target's newest, so each is
    // offered — and the first edited again, newest of all, so its older edit (the last row) is
    // overtaken by a row on the first page.
    const landmarks = await t.run(async (ctx) => {
      const out: Id<'bodyLandmarks'>[] = [];
      for (let i = 0; i < 14; i++) {
        out.push(
          await ctx.db.insert('bodyLandmarks', {
            waterBodyId,
            name: `Point ${i}`,
            kind: 'point',
            point: { lat: 44, lng: -72 + i * 0.0001 },
            aliases: [`Pt ${i}`],
            source: 'gnis',
            externalIds: [`gnis:${i}`],
            createdAt: NOW,
            updatedAt: NOW,
          } as never),
        );
      }
      return out;
    });
    const edit = (i: number, at: number): HeavyRow => ({
      action: 'edit_landmark',
      targetType: 'bodyLandmark',
      targetId: landmarks[i] as string,
      at,
      actorId: teagan.id,
      metadata: {
        waterBodyId,
        aliases: [`Pt ${i}`],
        prev: { name: `Point ${i}`, aliases: [], kind: 'point', point: { lat: 44, lng: -72 } },
      },
    });
    await heavyRows(t, waterBodyId, [
      edit(0, NOW),
      ...Array.from({ length: 13 }, (_, k) => edit(k + 1, NOW - (k + 1) * MIN)),
      edit(0, NOW - 20 * MIN),
    ]);
    const pages = await walk((before) =>
      teagan.as.query(api.bodyConsole.history, {
        waterBodyId,
        limit: 50,
        ...(before !== undefined ? { before } : {}),
      }),
    );
    expect(pages.length).toBeGreaterThan(1);
    expect(pages.flat()).toHaveLength(15);
    await expectTrueUndo(t, teagan.id, pages.flat());
    const all = pages.flat();
    expect(all.slice(0, 14).every((e) => e.undo.state === 'available')).toBe(true);
    expect(all[14]?.undo).toEqual({ state: 'overtaken', byActionId: all[0]?.id });
    // The two rows either side of the first page's edge: what each offers is what the write does.
    const lastOfFirst = pages[0]?.at(-1) as Entry;
    const firstOfSecond = pages[1]?.[0] as Entry;
    for (const e of [lastOfFirst, firstOfSecond]) {
      await teagan.as.mutation(api.undo.run, {
        actionId: e.id as Id<'moderationActions'>,
      });
    }
    await expect(
      teagan.as.mutation(api.undo.run, { actionId: all[14]?.id as Id<'moderationActions'> }),
    ).rejects.toThrow('Something changed this since');
  });
});

describe('a person’s History of rows near a document’s weight (Bo46)', () => {
  test('pages its decisions on their content by what they weigh, every row once with its true undo', async () => {
    const t = harness();
    const teagan = await person(t, 'Teagan Atwater');
    const kate = await person(t, 'Kate', 'member');
    const waterBodyId = await lake(t);
    // Fourteen hides of Kate's hazards, oldest first, each standing on her record — two at one
    // instant. Each row ~0.9 MB and each hazard too (its description, as an old one could be): each row
    // was read for the page, again as its hazard's newest row, and its hazard for its author.
    const ats = Array.from({ length: 14 }, (_, i) =>
      i === 6 ? NOW - 8 * MIN : NOW - (13 - i) * MIN,
    );
    const ids: string[] = [];
    for (const when of ats) {
      ids.push(
        await t.run(async (ctx) => {
          const hazardId = await ctx.db.insert('hazards', {
            waterBodyId,
            type: 'pressure_ridge' as const,
            geometryKind: 'point_radius' as const,
            geometry: { type: 'Point' as const, coordinates: [-72, 44] },
            radiusMeters: 30,
            bbox: { minLat: 43.99, minLng: -72.01, maxLat: 44.01, maxLng: -71.99 },
            createdByUserId: kate.id,
            description: BLOB,
            photoIds: [],
            status: 'active' as const,
            moderationStatus: 'hidden' as const,
            firstReportedAt: when - MIN,
            lastConfirmedAt: when - MIN,
            confirmCount: 0,
            goneCount: 0,
            createdAt: when - MIN,
          });
          const actionId = await ctx.db.insert('moderationActions', {
            action: 'hide',
            targetType: 'hazard',
            targetId: hazardId,
            reason: 'Sample',
            actorId: teagan.id,
            metadata: { blob: BLOB, priorStatus: 'visible' },
            createdAt: when,
          });
          await ctx.db.insert('contentVerdicts', {
            subjectUserId: kate.id,
            targetType: 'hazard',
            targetId: hazardId,
            actionId,
            kind: 'hidden',
            at: when,
            standing: true,
            superseded: false,
          });
          return actionId as string;
        }),
      );
    }
    const pages = await walk(async (before) => {
      const page = await teagan.as.query(api.people.history, {
        userId: kate.id,
        ...(before !== undefined ? { before } : {}),
      });
      if (page === null) throw new Error('no person');
      return { entries: page.rows, capped: page.capped, next: page.next };
    });
    console.log(`a person's heavy History: pages of ${pages.map((p) => p.length).join(', ')}`);
    expect(pages.length).toBeGreaterThan(1);
    expect(pages.flat().map((e) => e.id)).toEqual(
      inOrder(ids.map((id, i) => ({ id, at: ats[i] as number }))),
    );
    await expectTrueUndo(t, teagan.id, pages.flat());
  });
});

describe('the cut rules a weighed page reads its undo states by (Bo46)', () => {
  /** A state as it crosses `t.run` (a symbol doesn't): a cut row as `'cut'`. */
  const named = (states: (UndoState | typeof CUT)[]) =>
    states.map((s) => (s === CUT ? ('cut' as const) : s));

  /** Landmarks on a lake, each edited once (light rows): each its target's newest, each offered. */
  async function editedLandmarks(t: T, n: number) {
    const teagan = await person(t, 'Teagan Atwater');
    const waterBodyId = await lake(t);
    const rows = await t.run(async (ctx) => {
      const out: Id<'moderationActions'>[] = [];
      for (let i = n - 1; i >= 0; i--) {
        const landmarkId = await ctx.db.insert('bodyLandmarks', {
          waterBodyId,
          name: `Point ${i}`,
          kind: 'point',
          point: { lat: 44, lng: -72 + i * 0.0001 },
          aliases: [`Pt ${i}`],
          source: 'gnis',
          externalIds: [`gnis:${i}`],
          createdAt: NOW,
          updatedAt: NOW,
        } as never);
        out.unshift(
          await ctx.db.insert('moderationActions', {
            action: 'edit_landmark',
            targetType: 'bodyLandmark',
            targetId: landmarkId,
            reason: 'spelling',
            actorId: teagan.id,
            metadata: {
              waterBodyId,
              aliases: [`Pt ${i}`],
              prev: {
                name: `Point ${i}`,
                aliases: [],
                kind: 'point',
                point: { lat: 44, lng: -72 },
              },
            },
            createdAt: NOW - i * MIN,
          }),
        );
      }
      return out;
    });
    return { teagan, rows };
  }

  /** `rows`' undo states for the admin, uncharged, or within a budget opened at `opening`. */
  function statesOf(
    t: T,
    viewerId: Id<'profiles'>,
    rows: Id<'moderationActions'>[],
    within?: { opening: number; head?: boolean },
  ) {
    return t.run(async (ctx) => {
      const viewer = (await ctx.db.get(viewerId)) as Doc<'profiles'>;
      const docs = (await Promise.all(
        rows.map((id) => ctx.db.get(id)),
      )) as Doc<'moderationActions'>[];
      if (within === undefined) return named(await undoStates(ctx, viewer, docs));
      requestBudget(ctx, within.opening);
      return named(await undoStatesWithin(ctx, viewer, docs, { head: within.head === true }));
    });
  }

  test('a refusal past the budget cuts a later row, and says "check elsewhere" for the head', async () => {
    const t = harness();
    const { teagan, rows } = await editedLandmarks(t, 3);
    const free = await statesOf(t, teagan.id, rows);
    expect(free.every((s) => s !== 'cut' && s.state === 'available')).toBe(true);
    // Room for each audit-row read (a document, handed back as it weighs little) but never for a
    // landmark's refusal (the landmark and the body's names: more than a document).
    expect(await statesOf(t, teagan.id, rows, { opening: 1.1 * DOC_MAX, head: true })).toEqual([
      { state: 'unavailable', why: UNDO_CHECKED_ELSEWHERE },
      'cut',
      'cut',
    ]);
    expect(await statesOf(t, teagan.id, rows, { opening: 1.1 * DOC_MAX })).toEqual([
      'cut',
      'cut',
      'cut',
    ]);
    // With room, the same as uncharged.
    expect(await statesOf(t, teagan.id, rows, { opening: 8 * DOC_MAX })).toEqual(free);
  });

  test('the undo’s own row past a newest tagged row on another target: found with room, else the newest stands in', async () => {
    const t = harness();
    const { teagan, rows } = await editedLandmarks(t, 2);
    const [first, second] = rows as [Id<'moderationActions'>, Id<'moderationActions'>];
    // The first edit undone: the undo's own row on its landmark, then — newer — a row tagged with the
    // same undo on the other landmark; both heavy.
    const [own, other] = await t.run(async (ctx) => {
      const a = (await ctx.db.get(first)) as Doc<'moderationActions'>;
      const b = (await ctx.db.get(second)) as Doc<'moderationActions'>;
      const tagged = (on: Doc<'moderationActions'>, at: number) =>
        ctx.db.insert('moderationActions', {
          action: 'edit_landmark',
          targetType: on.targetType,
          targetId: on.targetId,
          reason: 'undo',
          actorId: teagan.id,
          undoesActionId: first,
          metadata: { blob: BLOB },
          createdAt: at,
        });
      return [await tagged(a, NOW + MIN), await tagged(b, NOW + 2 * MIN)];
    });
    const free = await statesOf(t, teagan.id, [first]);
    expect(free).toEqual([{ state: 'undone', byActionId: own }]);
    expect(await statesOf(t, teagan.id, [first], { opening: 8 * DOC_MAX, head: true })).toEqual(
      free,
    );
    // The first step reads both heavy rows (the newest tagged, and the landmark's newest): no room is
    // left to look past them. Still undone — named by the newest tagged row, never cut.
    expect(await statesOf(t, teagan.id, [first], { opening: 2.2 * DOC_MAX, head: true })).toEqual([
      { state: 'undone', byActionId: other },
    ]);
  });

  test('a person with no People row past the budget cuts a later row', async () => {
    const t = harness();
    const teagan = await person(t, 'Teagan Atwater');
    const people = [await person(t, 'Kate', 'member'), await person(t, 'Rui', 'member')];
    for (const p of people) {
      await teagan.as.mutation(api.moderation.setPostingPermission, {
        userId: p.id,
        permission: 'reports',
        allowed: false,
        reason: 'r',
      });
    }
    // As before the rows backfill: no People row for either.
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query('peopleRows').collect()) {
        if (people.some((p) => p.id === row.userId)) await ctx.db.delete(row._id);
      }
    });
    const rows = await t.run(async (ctx) =>
      (
        await ctx.db
          .query('moderationActions')
          .withIndex('by_actor', (q) => q.eq('actorId', teagan.id))
          .order('desc')
          .take(2)
      ).map((r) => r._id),
    );
    const free = await statesOf(t, teagan.id, rows);
    expect(free.every((s) => s !== 'cut' && s.state === 'available')).toBe(true);
    // One profile's worth: the first person's, then none — cut, where uncharged it says "open the
    // person".
    const cut = await statesOf(t, teagan.id, rows, { opening: 1.1 * DOC_MAX });
    expect(cut).toEqual([free[0], 'cut']);
    const needs = await t.run(async (ctx) => {
      const viewer = (await ctx.db.get(teagan.id)) as Doc<'profiles'>;
      const docs = (await Promise.all(
        rows.map((id) => ctx.db.get(id)),
      )) as Doc<'moderationActions'>[];
      requestBudget(ctx, 1.1 * DOC_MAX);
      return undoStates(ctx, viewer, docs);
    });
    expect(needs[1]).toEqual({ state: 'unavailable', why: UNDO_NEEDS_ROWS });
  });

  test('a target’s name past the budget ends the run before its row; a row whose undo can’t be read is not shaped', async () => {
    const t = harness();
    const teagan = await person(t, 'Teagan Atwater');
    const waterBodyId = await lake(t);
    const ids = await heavyRows(t, waterBodyId, [
      {
        action: 'set_aliases',
        targetType: 'waterbody',
        targetId: waterBodyId,
        at: NOW,
        actorId: teagan.id,
      },
    ]);
    const row = ids[0] as Id<'moderationActions'>;
    const cutAt = await t.run(async (ctx) => {
      const doc = (await ctx.db.get(row)) as Doc<'moderationActions'>;
      return (await auditTargetLabelsWithin(ctx, [doc], requestBudget(ctx, 0))).cutAt;
    });
    expect(cutAt).toBe(0);
    const shaped = await t.run(async (ctx) => {
      const viewer = (await ctx.db.get(teagan.id)) as Doc<'profiles'>;
      const doc = (await ctx.db.get(row)) as Doc<'moderationActions'>;
      requestBudget(ctx, 0.5 * DOC_MAX);
      return shapeRows(ctx, viewer, [doc], new Map(), { head: false });
    });
    expect(shaped).toEqual([]);
  });
});

describe('a body’s History of heavy rows on its hazards, Reports and posts (Bo44 with Bo46)', () => {
  test('pages every row once, in order, with its true undo, and Hazards pages its own', async () => {
    const t = harness();
    const teagan = await person(t, 'Teagan Atwater');
    const skater = await person(t, 'Sam Rivers', 'member');
    const waterBodyId = await lake(t);
    // Content the rows act on, as a skater posted it: four pins, three Reports in one post.
    const made = await t.run(async (ctx) => {
      const pins: Id<'hazards'>[] = [];
      for (let i = 0; i < 4; i++) {
        pins.push(
          await ctx.db.insert('hazards', {
            waterBodyId,
            type: 'pressure_ridge' as const,
            geometryKind: 'point_radius' as const,
            geometry: { type: 'Point' as const, coordinates: [-72, 44] },
            radiusMeters: 30,
            bbox: { minLat: 43.999, minLng: -72.001, maxLat: 44.001, maxLng: -71.999 },
            createdByUserId: skater.id,
            photoIds: [],
            status: 'active' as const,
            moderationStatus: i % 2 === 0 ? ('hidden' as const) : ('visible' as const),
            firstReportedAt: NOW - 300 * MIN,
            lastConfirmedAt: NOW - 300 * MIN,
            confirmCount: 0,
            goneCount: 0,
            createdAt: NOW - 300 * MIN,
          }),
        );
      }
      const reports: Id<'reports'>[] = [];
      for (let i = 0; i < 3; i++) {
        reports.push(
          await ctx.db.insert('reports', {
            authorId: skater.id,
            waterBodyId,
            point: { lat: 44, lng: -72 },
            skateEndTime: NOW - 300 * MIN,
            reportTime: NOW - 300 * MIN,
            source: 'native' as const,
            iceTypes: [],
            surfaceTags: [],
            photoIds: [],
            moderationStatus: i === 0 ? ('hidden' as const) : ('visible' as const),
            hazardIdsCreated: [],
            createdAt: NOW - 300 * MIN,
            updatedAt: NOW - 300 * MIN,
          }),
        );
      }
      const post = await ctx.db.insert('posts', {
        authorId: skater.id,
        reportIds: reports,
        photoIds: [],
        latestSkateEndTime: NOW - 300 * MIN,
        moderationStatus: 'visible' as const,
        createdAt: NOW - 300 * MIN,
        updatedAt: NOW - 300 * MIN,
      });
      for (const r of reports) await ctx.db.patch(r, { postId: post });
      return { pins, reports, post };
    });
    // Twenty-one rows of ~0.9 MB: takedowns and restores of the pins, a merge, Reports hidden and
    // restored, the post hidden — three of them at one instant.
    const specs: HeavyRow[] = [];
    let k = 0;
    const at = () => {
      const i = k++;
      return i >= 9 && i <= 11 ? NOW - 9 * MIN : NOW - i * MIN;
    };
    for (let round = 0; round < 3; round++) {
      for (const [i, pin] of made.pins.entries()) {
        specs.push({
          action: (i + round) % 2 === 0 ? 'hide' : 'restore',
          targetType: 'hazard',
          targetId: pin,
          at: at(),
          actorId: teagan.id,
          metadata: { priorStatus: 'visible', newStatus: 'hidden', subjectUserId: skater.id },
        });
      }
      for (const report of made.reports.slice(0, 2)) {
        specs.push({
          action: round % 2 === 0 ? 'hide' : 'restore',
          targetType: 'report',
          targetId: report,
          at: at(),
          actorId: teagan.id,
          metadata: { priorStatus: 'visible', newStatus: 'hidden', subjectUserId: skater.id },
        });
      }
    }
    specs.push({
      action: 'merge_hazards',
      targetType: 'hazard',
      targetId: made.pins[3] as string,
      at: at(),
      actorId: teagan.id,
      metadata: { survivorId: made.pins[2], automatic: false, waterBodyId },
    });
    specs.push({
      action: 'hide',
      targetType: 'post',
      targetId: made.post,
      at: at(),
      actorId: teagan.id,
      metadata: { priorStatus: 'visible', newStatus: 'hidden', subjectUserId: skater.id },
    });
    specs.push({
      action: 'set_aliases',
      targetType: 'waterbody',
      targetId: waterBodyId,
      at: at(),
      actorId: teagan.id,
    });
    const ids = await heavyRows(t, waterBodyId, specs);
    const rows = specs.map((s, i) => ({ ...s, id: ids[i] as string }));
    const read = (narrow: Record<string, unknown>) =>
      walk((before) =>
        teagan.as.query(api.bodyConsole.history, {
          waterBodyId,
          limit: 50,
          ...narrow,
          ...(before !== undefined ? { before } : {}),
        }),
      );
    const all = await read({});
    expect(all.length).toBeGreaterThan(1);
    expect(all.flat().map((e) => e.id)).toEqual(inOrder(rows));
    await expectTrueUndo(t, teagan.id, all.flat());
    const hazards = await read({ group: 'hazards' });
    expect(hazards.flat().map((e) => e.id)).toEqual(
      inOrder(rows.filter((r) => r.targetType === 'hazard')),
    );
    expect(hazards.length).toBeGreaterThan(1);
    await expectTrueUndo(t, teagan.id, hazards.flat());
    const record = await read({ group: 'record' });
    expect(record.flat().map((e) => e.id)).toEqual(
      inOrder(rows.filter((r) => r.targetType === 'report' || r.targetType === 'post')),
    );
  });
});

describe('a History at the end of a long merge chain (Bo46)', () => {
  test('the links of every body the walk kept leave the first row room: the page moves on, never throws', async () => {
    const t = harness();
    const teagan = await person(t, 'Teagan Atwater');
    const survivor = await lake(t);
    const T1 = NOW - 60 * MIN;
    const T2 = NOW - 61 * MIN;
    // Fifty bodies merged into it, each weighing ~170 KB (a long shore), so the walk takes as many as
    // the read can afford; each with a tie of links at the cursor's instant and a full page and a
    // tie before it — every link an *Older* page reads of a body at its worst.
    const HEAVY = 'x'.repeat(170_000);
    const light = await t.run((ctx) =>
      ctx.db.insert('moderationActions', {
        action: 'set_aliases',
        targetType: 'waterbody',
        targetId: survivor,
        reason: 'Sample',
        actorId: teagan.id,
        createdAt: T2,
      }),
    );
    for (let b = 0; b < 50; b++) {
      await t.run(async (ctx) => {
        const base = (await ctx.db.get(survivor)) as Doc<'waterBodies'>;
        const { _id, _creationTime, ...rest } = base;
        const id = await ctx.db.insert('waterBodies', {
          ...rest,
          name: `Cove ${b}`,
          searchText: `Cove ${b} ${HEAVY}`,
          mergedIntoId: survivor,
        });
        for (let i = 0; i < 520; i++) {
          await ctx.db.insert('auditBodyLinks', {
            actionId: light,
            waterBodyId: id,
            action: 'set_aliases',
            self: false,
            createdAt: i < 200 ? T1 : T2,
            actor: teagan.id,
            targetType: 'waterbody',
          });
        }
      });
    }
    // The survivor's own row at the cursor's instant, near a document's weight.
    const [own] = await heavyRows(t, survivor, [
      {
        action: 'set_aliases',
        targetType: 'waterbody',
        targetId: survivor,
        at: T1,
        actorId: teagan.id,
      },
    ]);
    const page = await teagan.as.query(api.bodyConsole.history, {
      waterBodyId: survivor,
      limit: 100,
      before: { at: T1, id: 'z'.repeat(32) },
    });
    // The walk ended where the links it would read still left the page its first row: the page
    // shows rows and says more is left, rather than fail.
    expect(page.entries.length).toBeGreaterThan(0);
    expect(page.entries.map((e) => e.id)).toContain(own);
    expect(page.capped).toBe(true);
  }, 300_000);
});
