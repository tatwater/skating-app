/**
 * History's filters (B01, board *5.4 Body | History | Filters*): one What / When / Who on a body's
 * History and on a person's, each paged *Older* by a cursor — every row once, in order, a burst of
 * rows at one instant included — and the body's *Who* list read from the per-body actor index.
 */

import { compareHistoryRows, type HistoryCursor } from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { TARGET_LOOKUPS } from './bodyConsole';
import { olderCursor, sourceHorizon } from './people';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;
const NOW = Date.UTC(2027, 0, 15, 12);
const MIN = 60_000;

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
async function person(t: T, name: string, role: 'member' | 'moderator' | 'admin' = 'admin') {
  const subject = `hist-${seq++}`;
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

type Row = {
  action: Doc<'moderationActions'>['action'];
  at: number;
  actorId?: Id<'profiles'>;
};

/** Rows inserted straight into the log, then linked to their bodies as the backfill links them. */
async function log(t: T, targetType: 'waterbody' | 'user', targetId: string, rows: Row[]) {
  await t.run(async (ctx) => {
    for (const r of rows) {
      await ctx.db.insert('moderationActions', {
        action: r.action,
        targetType,
        targetId,
        reason: 'Sample',
        createdAt: r.at,
        ...(r.actorId !== undefined ? { actorId: r.actorId } : {}),
      });
    }
  });
  for (let cursor: string | undefined, i = 0; i < 100; i++) {
    const page = await t.mutation(internal.auditLinks.backfill, {
      chain: false,
      ...(cursor !== undefined ? { cursor } : {}),
    });
    if (page.isDone) break;
    cursor = page.continueCursor ?? undefined;
  }
}

/** Sixty sample rows on a lake: names by Teagan, standing by Sarah, depth by the machine, and a burst. */
async function lakeWithHistory() {
  const t = harness();
  const teagan = await person(t, 'Teagan Atwater');
  const sarah = await person(t, 'Sarah Lin');
  const id = await lake(t);
  const rows: Row[] = [];
  for (let i = 0; i < 45; i++) {
    const kind = i % 3;
    rows.push(
      kind === 0
        ? { action: 'set_water_body_name', at: NOW - i * MIN, actorId: teagan.id }
        : kind === 1
          ? { action: 'set_curated_boost', at: NOW - i * MIN, actorId: sarah.id }
          : { action: 'set_lake_depth', at: NOW - i * MIN },
    );
  }
  // A burst one write made at one instant, straddling a page's edge.
  for (let i = 0; i < 15; i++) {
    rows.push({ action: 'hide', at: NOW - 100 * MIN, actorId: sarah.id });
  }
  await log(t, 'waterbody', id, rows);
  return { t, teagan, sarah, id };
}

type Page = { entries: { id: string; createdAt: number }[]; next: HistoryCursor | null };

/** Every page of a filter, following `next`, at `limit` a page. */
async function allPages(read: (before: HistoryCursor | undefined) => Promise<Page>) {
  const seen: { id: string; createdAt: number }[] = [];
  let before: HistoryCursor | undefined;
  for (let i = 0; i < 50; i++) {
    const page = await read(before);
    seen.push(...page.entries);
    if (page.next === null) return seen;
    before = page.next;
  }
  throw new Error('History never ended');
}

const inOrder = (rows: { id: string; createdAt: number }[]) =>
  [...rows].sort((a, b) =>
    compareHistoryRows({ at: a.createdAt, id: a.id }, { at: b.createdAt, id: b.id }),
  );

describe('a body’s History, filtered', () => {
  test('Older pages through every row once, in order, a burst at one instant included', async () => {
    const { teagan, id } = await lakeWithHistory();
    const rows = await allPages((before) =>
      teagan.as.query(api.bodyConsole.history, {
        waterBodyId: id,
        limit: 10,
        ...(before ? { before } : {}),
      }),
    );
    expect(rows).toHaveLength(60);
    expect(new Set(rows.map((r) => r.id)).size).toBe(60);
    expect(rows).toEqual(inOrder(rows));
  });

  test('a burst bigger than a page never leaves the page empty', async () => {
    const { teagan, id } = await lakeWithHistory();
    const page = await teagan.as.query(api.bodyConsole.history, {
      waterBodyId: id,
      limit: 5,
      from: NOW - 100 * MIN,
      to: NOW - 100 * MIN,
    });
    expect(page.entries).toHaveLength(5);
    expect(page.capped).toBe(true);
    const rest = await allPages((before) =>
      teagan.as.query(api.bodyConsole.history, {
        waterBodyId: id,
        limit: 5,
        from: NOW - 100 * MIN,
        to: NOW - 100 * MIN,
        ...(before ? { before } : {}),
      }),
    );
    expect(rest).toHaveLength(15);
  });

  test('What keeps a kind of change, a shared verb by what it acted on', async () => {
    const { teagan, id } = await lakeWithHistory();
    const names = await teagan.as.query(api.bodyConsole.history, {
      waterBodyId: id,
      group: 'names',
    });
    // Names: the renames only; the depths are Data.
    expect(names.entries).toHaveLength(15);
    expect(new Set(names.entries.map((e) => e.action))).toEqual(new Set(['set_water_body_name']));
    expect(names.next).toBeNull();
    expect(names.capped).toBe(false);
    const data = await teagan.as.query(api.bodyConsole.history, {
      waterBodyId: id,
      group: 'data',
    });
    expect(data.entries).toHaveLength(15);
    expect(new Set(data.entries.map((e) => e.action))).toEqual(new Set(['set_lake_depth']));
    const standing = await teagan.as.query(api.bodyConsole.history, {
      waterBodyId: id,
      group: 'standing',
    });
    // Standing: the boosts and the body's own hides.
    expect(standing.entries).toHaveLength(30);
    const hazards = await teagan.as.query(api.bodyConsole.history, {
      waterBodyId: id,
      group: 'hazards',
    });
    expect(hazards.entries).toEqual([]);
    expect(hazards.next).toBeNull();
  });

  test('a kind of change pages Older too', async () => {
    const { teagan, id } = await lakeWithHistory();
    const rows = await allPages((before) =>
      teagan.as.query(api.bodyConsole.history, {
        waterBodyId: id,
        group: 'standing',
        limit: 7,
        ...(before ? { before } : {}),
      }),
    );
    expect(rows).toHaveLength(30);
    expect(new Set(rows.map((r) => r.id)).size).toBe(30);
    expect(rows).toEqual(inOrder(rows));
  });

  test('When keeps an instant range, both ends included', async () => {
    const { teagan, id } = await lakeWithHistory();
    const page = await teagan.as.query(api.bodyConsole.history, {
      waterBodyId: id,
      from: NOW - 9 * MIN,
      to: NOW - 3 * MIN,
    });
    expect(page.entries.map((e) => e.createdAt)).toEqual(
      [3, 4, 5, 6, 7, 8, 9].map((m) => NOW - m * MIN),
    );
  });

  test('Who keeps one staffer or the machine, and lists who has acted', async () => {
    const { t, teagan, sarah, id } = await lakeWithHistory();
    const mine = await teagan.as.query(api.bodyConsole.history, {
      waterBodyId: id,
      actor: teagan.id,
    });
    expect(mine.entries).toHaveLength(15);
    expect(mine.entries.every((e) => e.actor?.userId === teagan.id)).toBe(true);
    const machine = await teagan.as.query(api.bodyConsole.history, {
      waterBodyId: id,
      actor: 'machine',
    });
    expect(machine.entries).toHaveLength(15);
    expect(machine.entries.every((e) => e.action === 'set_lake_depth')).toBe(true);
    const both = await teagan.as.query(api.bodyConsole.history, {
      waterBodyId: id,
      actor: sarah.id,
      group: 'names',
    });
    expect(both.entries).toEqual([]);
    await t.run((ctx) => ctx.db.patch(teagan.id, { profileImageUrl: 'https://img/teagan' }));
    const who = await teagan.as.query(api.bodyConsole.historyActors, { waterBodyId: id });
    expect(who.people.map((p) => p.displayName)).toEqual(['Sarah Lin', 'Teagan Atwater']);
    // Each with their photo, when they have one.
    expect(who.people.map((p) => p.profileImageUrl)).toEqual([undefined, 'https://img/teagan']);
    expect(who.machine).toBe(true);
    expect(who.capped).toBe(false);
    const skater = await person(t, 'Kate', 'member');
    await expect(
      skater.as.query(api.bodyConsole.historyActors, { waterBodyId: id }),
    ).rejects.toThrow();
  });

  test('a Who that names no one is dropped, not a failed read; an actor with a verb is refused', async () => {
    const { teagan, id } = await lakeWithHistory();
    const forged = await teagan.as.query(api.bodyConsole.history, {
      waterBodyId: id,
      actor: 'not_a_person',
      limit: 10,
    });
    expect(forged.entries).toHaveLength(10);
    expect(forged).toMatchObject({ whoDropped: true });
    const plain = await teagan.as.query(api.bodyConsole.history, { waterBodyId: id, limit: 10 });
    expect(plain.entries.map((e) => e.id)).toEqual(forged.entries.map((e) => e.id));
    expect('whoDropped' in plain).toBe(false);
    // The lake's own id is well formed, but not a person's.
    const wrongTable = await teagan.as.query(api.bodyConsole.history, {
      waterBodyId: id,
      actor: id,
    });
    expect(wrongTable).toMatchObject({ whoDropped: true });
    await expect(
      teagan.as.query(api.bodyConsole.history, {
        waterBodyId: id,
        actor: teagan.id,
        action: 'set_water_body_name',
      }),
    ).rejects.toThrow('not both at once');
    await expect(
      teagan.as.query(api.bodyConsole.history, {
        waterBodyId: id,
        actor: 'machine',
        bodyOnly: true,
      }),
    ).rejects.toThrow('not both at once');
  });

  test('Who lists every name up to the most a body holds, and says capped only past it', async () => {
    const t = harness();
    const viewer = await person(t, 'Viewer');
    const id = await lake(t);
    const staff = [];
    for (let i = 0; i < 25; i++) staff.push(await person(t, `Staff ${String(i).padStart(2, '0')}`));
    await log(
      t,
      'waterbody',
      id,
      staff
        .slice(0, 24)
        .map((s, i) => ({ action: 'set_water_body_name', at: NOW - i * MIN, actorId: s.id })),
    );
    const exactly = await viewer.as.query(api.bodyConsole.historyActors, { waterBodyId: id });
    expect(exactly.people).toHaveLength(24);
    expect(exactly.capped).toBe(false);
    await log(t, 'waterbody', id, [
      { action: 'set_water_body_name', at: NOW - 30 * MIN, actorId: staff[24]?.id },
    ]);
    const past = await viewer.as.query(api.bodyConsole.historyActors, { waterBodyId: id });
    expect(past.people).toHaveLength(24);
    expect(past.capped).toBe(true);
  });

  test('Who reads its people within the transaction’s bytes, and says capped past them', async () => {
    const t = harness();
    const viewer = await person(t, 'Viewer');
    const id = await lake(t);
    // Twenty staffers whose names weigh near a document each: read whole, past the read limit.
    const heavy = [];
    for (let i = 0; i < 20; i++) heavy.push(await person(t, `${i} ${'x'.repeat(900_000)}`));
    await log(
      t,
      'waterbody',
      id,
      heavy.map((s, i) => ({ action: 'set_water_body_name', at: NOW - i * MIN, actorId: s.id })),
    );
    const who = await viewer.as.query(api.bodyConsole.historyActors, { waterBodyId: id });
    expect(who.capped).toBe(true);
    expect(who.people.length).toBeGreaterThan(0);
    expect(who.people.length).toBeLessThan(20);
  });

  test('a kind read from its rows reads a bounded number a page, and Older goes on from there', async () => {
    const t = harness();
    const teagan = await person(t, 'Teagan Atwater');
    const id = await lake(t);
    // 250 put-in removals, newest, whose links predate their target kind; three on the lake, oldest.
    await t.run(async (ctx) => {
      const add = async (targetType: 'putIn' | 'waterbody', at: number) => {
        const actionId = await ctx.db.insert('moderationActions', {
          action: 'hide',
          targetType,
          targetId: targetType === 'waterbody' ? id : `putin-${at}`,
          reason: 'Sample',
          actorId: teagan.id,
          createdAt: at,
        });
        await ctx.db.insert('auditBodyLinks', {
          actionId,
          waterBodyId: id,
          action: 'hide',
          self: targetType === 'waterbody',
          createdAt: at,
        });
      };
      for (let i = 0; i < 250; i++) await add('putIn', NOW - i * MIN);
      for (let i = 0; i < 3; i++) await add('waterbody', NOW - (300 + i) * MIN);
    });
    const pages: Page[] = [];
    const rows = await allPages(async (before) => {
      const page = await teagan.as.query(api.bodyConsole.history, {
        waterBodyId: id,
        group: 'standing',
        ...(before ? { before } : {}),
      });
      pages.push(page);
      return page;
    });
    expect(rows.map((r) => r.createdAt)).toEqual([300, 301, 302].map((m) => NOW - m * MIN));
    // The first page placed TARGET_LOOKUPS links and stopped at the next, which starts the second.
    expect(pages[0]?.entries).toEqual([]);
    expect(pages[0]?.next?.at).toBe(NOW - TARGET_LOOKUPS * MIN);
    const access = await allPages((before) =>
      teagan.as.query(api.bodyConsole.history, {
        waterBodyId: id,
        group: 'access',
        limit: 100,
        ...(before ? { before } : {}),
      }),
    );
    expect(access).toHaveLength(250);
    expect(new Set(access.map((r) => r.id)).size).toBe(250);
    expect(access).toEqual(inOrder(access));
  });

  test('a link written before links carried their actor is filled by the backfill', async () => {
    const { t, teagan, id } = await lakeWithHistory();
    await t.run(async (ctx) => {
      for (const link of await ctx.db.query('auditBodyLinks').collect()) {
        await ctx.db.patch(link._id, { actor: undefined, targetType: undefined });
      }
    });
    const before = await teagan.as.query(api.bodyConsole.historyActors, { waterBodyId: id });
    expect(before.people).toEqual([]);
    expect(before.machine).toBe(false);
    // A shared verb's kind is read from its row until then.
    const standing = await teagan.as.query(api.bodyConsole.history, {
      waterBodyId: id,
      group: 'standing',
    });
    expect(standing.entries).toHaveLength(30);
    let filled = 0;
    for (let cursor: string | undefined, i = 0; i < 10; i++) {
      const page = await t.mutation(internal.auditLinks.backfillActors, {
        chain: false,
        pageSize: 25,
        ...(cursor !== undefined ? { cursor } : {}),
      });
      filled += page.filled;
      if (page.isDone) break;
      cursor = page.continueCursor ?? undefined;
    }
    expect(filled).toBe(60);
    const after = await teagan.as.query(api.bodyConsole.historyActors, { waterBodyId: id });
    expect(after.people).toHaveLength(2);
    expect(after.machine).toBe(true);
    const links = await t.run((ctx) => ctx.db.query('auditBodyLinks').collect());
    expect(links.every((l) => l.actor !== undefined && l.targetType === 'waterbody')).toBe(true);
  });

  test('a page of rows heavy enough to near the read limit stops and is re-run at half the size', async () => {
    const t = harness();
    const teagan = await person(t, 'Teagan Atwater');
    const id = await lake(t);
    // Sixteen rows of ~900 KB each (an audit row may weigh up to a document), two links apiece.
    await t.run(async (ctx) => {
      for (let i = 0; i < 16; i++) {
        const actionId = await ctx.db.insert('moderationActions', {
          action: 'set_aliases',
          targetType: 'waterbody',
          targetId: id,
          reason: 'Sample',
          actorId: teagan.id,
          metadata: { blob: 'x'.repeat(900_000) },
          createdAt: NOW - i * MIN,
        });
        for (const self of [true, false]) {
          await ctx.db.insert('auditBodyLinks', {
            actionId,
            waterBodyId: id,
            action: 'set_aliases',
            self,
            createdAt: NOW - i * MIN,
          });
        }
      }
    });
    const first = await t.mutation(internal.auditLinks.backfillActors, { chain: false });
    // Each row read once for its two links; the page stopped short of the reserve, cursor unmoved.
    expect(first.rerunAt).toBe(100);
    expect(first.isDone).toBe(false);
    expect(first.continueCursor).toBeNull();
    expect(first.filled).toBeGreaterThan(0);
    expect(first.filled % 2).toBe(0);
    expect(first.filled).toBeLessThan(32);
    // The re-run it scheduled, and the ones after it, fill the rest; nothing filled twice.
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const links = await t.run((ctx) => ctx.db.query('auditBodyLinks').collect());
    expect(links.every((l) => l.actor === teagan.id && l.targetType === 'waterbody')).toBe(true);
  });
});

describe('a person’s History, filtered', () => {
  async function personWithHistory() {
    const t = harness();
    const teagan = await person(t, 'Teagan Atwater');
    const sarah = await person(t, 'Sarah Lin');
    const kate = await person(t, 'Kate', 'member');
    const rows: Row[] = [];
    for (let i = 0; i < 30; i++) {
      const kind = i % 3;
      rows.push(
        kind === 0
          ? { action: 'suspend', at: NOW - i * MIN, actorId: teagan.id }
          : kind === 1
            ? { action: 'set_posting_permission', at: NOW - i * MIN, actorId: sarah.id }
            : { action: 'grant_role', at: NOW - i * MIN, actorId: teagan.id },
      );
    }
    await log(t, 'user', kate.id, rows);
    return { t, teagan, sarah, kate };
  }

  test('What, When and Who narrow it; Older pages through every match once', async () => {
    const { teagan, sarah, kate } = await personWithHistory();
    const discipline = await teagan.as.query(api.people.history, {
      userId: kate.id,
      group: 'discipline',
    });
    expect(discipline?.rows).toHaveLength(10);
    expect(discipline?.rows.every((r) => r.action === 'suspend')).toBe(true);
    const window = await teagan.as.query(api.people.history, {
      userId: kate.id,
      from: NOW - 4 * MIN,
      to: NOW - 2 * MIN,
    });
    expect(window?.rows.map((r) => r.createdAt)).toEqual([2, 3, 4].map((m) => NOW - m * MIN));
    const hers = await teagan.as.query(api.people.history, { userId: kate.id, actor: sarah.id });
    expect(hers?.rows).toHaveLength(10);
    expect(hers?.rows.every((r) => r.action === 'set_posting_permission')).toBe(true);
    const none = await teagan.as.query(api.people.history, { userId: kate.id, actor: 'machine' });
    expect(none?.rows).toEqual([]);
    expect(none?.next).toBeNull();
    expect(none?.whoDropped).toBeUndefined();
    // A Who that names no one is dropped, and the page says so.
    const forged = await teagan.as.query(api.people.history, { userId: kate.id, actor: 'zzz' });
    expect(forged?.rows).toHaveLength(30);
    expect(forged?.whoDropped).toBe(true);
    const seen: string[] = [];
    let before: HistoryCursor | undefined;
    for (let i = 0; i < 20; i++) {
      const page = await teagan.as.query(api.people.history, {
        userId: kate.id,
        actor: teagan.id,
        limit: 6,
        ...(before ? { before } : {}),
      });
      seen.push(...(page?.rows.map((r) => r.id) ?? []));
      if (!page?.next) break;
      before = page.next;
    }
    expect(seen).toHaveLength(20);
    expect(new Set(seen).size).toBe(20);
  });

  test('an instant holding more rows than a scan, none matching, never holds Older in place', async () => {
    const t = harness();
    const teagan = await person(t, 'Teagan Atwater');
    const kate = await person(t, 'Kate', 'member');
    const rows: Row[] = [{ action: 'suspend', at: NOW - 10 * MIN, actorId: teagan.id }];
    for (let i = 0; i < 150; i++) {
      rows.push({ action: 'grant_role', at: NOW - 5 * MIN, actorId: teagan.id });
    }
    await log(t, 'user', kate.id, rows);
    const cursors: (HistoryCursor | null)[] = [];
    const seen: string[] = [];
    let before: HistoryCursor | undefined;
    for (let i = 0; i < 10; i++) {
      const page = await teagan.as.query(api.people.history, {
        userId: kate.id,
        group: 'discipline',
        ...(before ? { before } : {}),
      });
      seen.push(...(page?.rows.map((r) => r.action) ?? []));
      cursors.push(page?.next ?? null);
      if (!page?.next) break;
      before = page.next;
    }
    expect(seen).toEqual(['suspend']);
    // Every cursor is older than the one before it.
    const moved = cursors.filter((c): c is HistoryCursor => c !== null);
    for (let i = 1; i < moved.length; i++) {
      expect(compareHistoryRows(moved[i - 1] as HistoryCursor, moved[i] as HistoryCursor)).toBe(-1);
    }
  });

  test('a flag decided before its decision instant was kept is reached when narrowed', async () => {
    const t = harness();
    const teagan = await person(t, 'Teagan Atwater');
    const kate = await person(t, 'Kate', 'member');
    await t.run(async (ctx) => {
      const flagId = await ctx.db.insert('contentFlags', {
        flaggerId: teagan.id,
        targetType: 'user',
        targetId: kate.id,
        reason: 'spam',
        status: 'dismissed',
        subjectUserId: kate.id,
        createdAt: NOW - 50 * MIN,
      });
      await ctx.db.insert('moderationActions', {
        action: 'dismiss_flag',
        targetType: 'contentFlag',
        targetId: flagId,
        reason: 'Sample',
        actorId: teagan.id,
        createdAt: NOW - 40 * MIN,
      });
    });
    const plain = await teagan.as.query(api.people.history, { userId: kate.id });
    expect(plain?.rows.map((r) => r.action)).toEqual(['dismiss_flag']);
    const record = await teagan.as.query(api.people.history, { userId: kate.id, group: 'record' });
    expect(record?.rows.map((r) => r.action)).toEqual(['dismiss_flag']);
    const inWindow = await teagan.as.query(api.people.history, {
      userId: kate.id,
      from: NOW - 45 * MIN,
      to: NOW - 35 * MIN,
    });
    expect(inWindow?.rows.map((r) => r.action)).toEqual(['dismiss_flag']);
    const outside = await teagan.as.query(api.people.history, {
      userId: kate.id,
      from: NOW - 30 * MIN,
    });
    expect(outside?.rows).toEqual([]);
  });

  test('where a source stopped, and where Older starts from it', () => {
    expect(sourceHorizon(false, 5, undefined)).toBeNull();
    expect(sourceHorizon(true, 5, 4)).toBe(5);
    // Stopped before reading its first item's rows: everything newer than that item is known.
    expect(sourceHorizon(true, undefined, 7)).toBe(8);
    expect(sourceHorizon(true, undefined, undefined)).toBe(Number.POSITIVE_INFINITY);
    const row = { createdAt: 9, id: 'k' };
    expect(olderCursor(false, row, 3, undefined)).toBeNull();
    expect(olderCursor(true, row, 3, undefined)).toEqual({ at: 9, id: 'k' });
    expect(olderCursor(true, undefined, 3, undefined)).toEqual({ at: 3, id: '￿' });
    expect(olderCursor(true, undefined, 0, undefined)).toBeNull();
    // Got no further than where it began: steps past that instant, never back over it.
    expect(olderCursor(true, undefined, 3, { at: 3, id: '￿' })).toEqual({
      at: 2,
      id: '￿',
    });
    expect(olderCursor(true, undefined, 3, { at: 3, id: 'k' })).toEqual({ at: 2, id: '￿' });
    expect(olderCursor(true, undefined, 4, { at: 3, id: 'k' })).toEqual({ at: 2, id: '￿' });
    expect(olderCursor(true, undefined, 2, { at: 3, id: 'k' })).toEqual({ at: 2, id: '￿' });
    expect(olderCursor(true, undefined, 1, { at: 1, id: 'k' })).toBeNull();
  });

  test('unfiltered, the first page reads as before and says where Older starts', async () => {
    const { teagan, kate } = await personWithHistory();
    const page = await teagan.as.query(api.people.history, { userId: kate.id, limit: 10 });
    expect(page?.rows).toHaveLength(10);
    expect(page?.capped).toBe(true);
    const last = page?.rows[9];
    expect(page?.next).toEqual({ at: last?.createdAt, id: last?.id });
    const all = await teagan.as.query(api.people.history, { userId: kate.id, limit: 100 });
    expect(all?.rows).toHaveLength(30);
    expect(all?.next).toBeNull();
  });
});
