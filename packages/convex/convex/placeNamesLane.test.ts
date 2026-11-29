/**
 * **Place names as a Corpus lane** (B01-7c, GR23, GR26, GR30): the lane's page, search and item in the
 * frame's shapes; the one writer moving `open:placeNames` and keeping `searchText` through every
 * path (the load, the lane's verbs, a placing by `landmarks.create`, a filing as a spelling, the
 * undos); each verb's undo round trip and its overtaken cases; the count's backfill and the repair's
 * recount. Invented names only.
 */

import { placeNameRef } from '@skating/core';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { readTaskCount } from './lib/corpusTasks';
import type { PlaceNameItemView, PlaceNameRowView } from './lib/corpusTaskViews';
import { placeNameSearchText } from './lib/placeNameRows';
import { undoState } from './lib/undo';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
/** fast-check's runs for the count's property, scaled by `CORPUS_PROPERTY_RUNS` (1 by default). */
const PROPERTY_RUNS = Math.max(1, Number(process.env.CORPUS_PROPERTY_RUNS ?? 1));
type T = ReturnType<typeof harness>;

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
};

async function person(t: T, subject: string, role: 'member' | 'moderator' | 'admin' = 'moderator') {
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIF_PREFS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status: 'active' as const,
      createdAt: Date.now(),
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

const RECT = {
  type: 'Polygon' as const,
  coordinates: [
    [
      [-73.5, 44.0],
      [-72.5, 44.0],
      [-72.5, 45.0],
      [-73.5, 45.0],
      [-73.5, 44.0],
    ],
  ],
};

function lake(t: T, name: string, extra: Partial<Doc<'waterBodies'>> = {}) {
  return t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      name,
      searchText: name,
      type: 'lakePond' as const,
      source: 'osm' as const,
      polygon: RECT,
      bbox: { minLat: 44.0, minLng: -73.5, maxLat: 45.0, maxLng: -72.5 },
      centroid: { lat: 44.5, lng: -73.0 },
      surfaceAreaSqM: 8.7e9,
      states: ['VT'],
      dedupStatus: 'clean' as const,
      createdAt: Date.now(),
      ...extra,
    }),
  );
}

type Incoming = {
  name: string;
  aliases?: string[];
  messages?: number;
  waterBodyId?: Id<'waterBodies'>;
  candidateBodyIds?: Id<'waterBodies'>[];
  parentName?: string;
  states?: string[];
  alreadyNamed?: boolean;
};

async function load(t: T, names: Incoming[]) {
  return t.mutation(internal.corpusPlaceNames.importBatch, {
    names: names.map((n) => ({
      name: n.name,
      aliases: n.aliases ?? [],
      messages: n.messages ?? 1,
      skatedMessages: 0,
      states: n.states ?? ['VT'],
      ...(n.parentName ? { parentName: n.parentName } : {}),
      ...(n.waterBodyId ? { waterBodyId: n.waterBodyId } : {}),
      ...(n.candidateBodyIds ? { candidateBodyIds: n.candidateBodyIds } : {}),
      ...(n.alreadyNamed ? { alreadyNamed: true } : {}),
    })),
    dryRun: false,
  });
}

async function idOf(t: T, name: string): Promise<Id<'corpusPlaceNames'>> {
  const rows = await t.run((ctx) => ctx.db.query('corpusPlaceNames').collect());
  const row = rows.find((r) => r.name === name);
  if (!row) throw new Error(`${name} not loaded`);
  return row._id;
}

const openCount = (t: T) => t.run((ctx) => readTaskCount(ctx, 'open:placeNames'));
const openRows = (t: T) =>
  t.run(
    async (ctx) =>
      (
        await ctx.db
          .query('corpusPlaceNames')
          .withIndex('by_status_messages', (q) => q.eq('status', 'open'))
          .collect()
      ).length,
  );

const placeRows = (rows: readonly unknown[]) =>
  rows.map((r) => {
    const row = r as PlaceNameRowView;
    if (row.lane !== 'placeNames') throw new Error('not a place name');
    return row;
  });

async function itemOf(
  as: Awaited<ReturnType<typeof person>>['as'],
  id: Id<'corpusPlaceNames'>,
): Promise<PlaceNameItemView> {
  const { item } = await as.query(api.corpusTasks.item, { ref: placeNameRef(id) });
  if (item?.lane !== 'placeNames') throw new Error('no place-name item');
  return item;
}

/** The newest audit row on a place name. */
async function lastRow(t: T, id: Id<'corpusPlaceNames'>): Promise<Doc<'moderationActions'>> {
  const row = await t.run((ctx) =>
    ctx.db
      .query('moderationActions')
      .withIndex('by_target', (q) => q.eq('targetType', 'corpusPlaceName').eq('targetId', id))
      .order('desc')
      .first(),
  );
  if (!row) throw new Error('no audit row');
  return row;
}

describe('the lane’s page (GR23)', () => {
  test('one tab at a time, most mentioned first or fewest, in the endCursor chain', async () => {
    const t = harness();
    const mod = await person(t, 'mod');
    const champlain = await lake(t, 'Lake Champlain');
    const george = await lake(t, 'Lake George');
    await load(t, [
      { name: 'Apple Island', messages: 24, waterBodyId: champlain },
      { name: 'Long Point', messages: 3, candidateBodyIds: [champlain, george] },
      { name: 'Once Rock', messages: 1, alreadyNamed: true, candidateBodyIds: [george] },
      { name: 'Gull Ledge', messages: 7 },
    ]);
    const page = (args: Record<string, unknown>) =>
      mod.as.query(api.corpusTasks.listPage, { lane: 'placeNames', ...args });
    const first = await page({ pageSize: 2 });
    expect(placeRows(first.rows).map((r) => r.name)).toEqual(['Apple Island', 'Gull Ledge']);
    expect(first.isDone).toBe(false);
    const second = await page({ pageSize: 2, cursor: first.continueCursor });
    expect(placeRows(second.rows).map((r) => r.name)).toEqual(['Long Point', 'Once Rock']);
    // A page read past is pinned to its first reading: a decision on page one moves nothing here.
    const pinned = await page({
      pageSize: 2,
      cursor: first.continueCursor,
      endCursor: second.continueCursor,
    });
    expect(placeRows(pinned.rows).map((r) => r.name)).toEqual(['Long Point', 'Once Rock']);
    const fewest = await page({ order: 'asc' });
    expect(placeRows(fewest.rows).map((r) => r.name)).toEqual([
      'Once Rock',
      'Long Point',
      'Gull Ledge',
      'Apple Island',
    ]);

    const [apple, , , once] = placeRows(first.rows.concat(second.rows));
    // The load's lake reads *From the emails* (no setter); candidates and *Already named* as stored.
    expect(apple).toMatchObject({
      lake: { id: champlain, label: 'Lake Champlain · VT', setBy: null },
      candidates: 0,
      alreadyNamed: false,
      status: 'open',
      decided: null,
      can: {
        setLake: null,
        dismissPlaceName: null,
        reopenPlaceName: 'This name is still open.',
        setSpellings: null,
      },
    });
    expect(once).toMatchObject({ candidates: 1, alreadyNamed: true, lake: null });
  });

  test('the decided tabs carry the lock: who, when, and the dismissal’s own row', async () => {
    const t = harness();
    const mod = await person(t, 'mod');
    const champlain = await lake(t, 'Lake Champlain');
    await load(t, [
      { name: 'Apple Island', messages: 4, waterBodyId: champlain },
      { name: 'Baltic Sea', messages: 2 },
    ]);
    const apple = await idOf(t, 'Apple Island');
    const baltic = await idOf(t, 'Baltic Sea');
    const dismissed = await mod.as.mutation(api.corpusPlaceNames.dismiss, {
      id: baltic,
      reason: 'outside_region',
      note: 'an ocean',
    });
    await mod.as.mutation(api.landmarks.create, {
      waterBodyId: champlain,
      name: 'Apple Island',
      kind: 'island',
      point: { lat: 44.6, lng: -73.3 },
      corpusNameId: apple,
    });
    const tab = async (name: 'placed' | 'dismissed') =>
      placeRows(
        (await mod.as.query(api.corpusTasks.listPage, { lane: 'placeNames', tab: name })).rows,
      );
    const [d] = await tab('dismissed');
    expect(d).toMatchObject({
      id: baltic,
      status: 'dismissed',
      decided: {
        decision: 'dismissed',
        actionId: dismissed.actionId,
        by: { userId: mod.id, displayName: 'mod' },
        byMe: true,
      },
      can: { reopenPlaceName: null, setLake: 'Decided by mod · dismissed' },
    });
    const [p] = await tab('placed');
    // A placing has no row of its own on the name: its landmark's row is the landmark's.
    expect(p).toMatchObject({ id: apple, decided: { decision: 'placed', actionId: null } });
    expect(p?.can.reopenPlaceName).toContain('landmark now');
    const item = await itemOf(mod.as, baltic);
    expect(item.dismissed).toEqual({ reason: 'outside_region', note: 'an ocean' });
    // *Open* is the default; `decided` is no tab of this lane.
    await expect(
      mod.as.query(api.corpusTasks.listPage, { lane: 'placeNames', tab: 'decided' }),
    ).rejects.toThrow('There is no such tab in this lane');
  });

  test('a search finds a name or any spelling, within the tab, in one bounded read', async () => {
    const t = harness();
    const mod = await person(t, 'mod');
    await load(t, [
      { name: 'the Narrows', messages: 9, aliases: ['Narows'] },
      { name: 'Gull Ledge', messages: 2 },
      { name: 'Narrow Cove', messages: 1 },
    ]);
    const search = (q: string, extra: Record<string, unknown> = {}) =>
      mod.as.query(api.corpusTasks.listPage, { lane: 'placeNames', q, ...extra });
    expect(placeRows((await search('Narows')).rows).map((r) => r.name)).toEqual(['the Narrows']);
    expect(placeRows((await search('Gull')).rows).map((r) => r.name)).toEqual(['Gull Ledge']);
    const narrow = await search('Narrow', { pageSize: 1 });
    expect(narrow.rows).toHaveLength(1);
    // More matched than the page holds: a narrower search finds the rest.
    expect(narrow.scanBudgetSpent).toBe(true);
    expect(narrow.isDone).toBe(true);
    expect((await search('Narrow', { cursor: 'x' })).rows).toEqual([]);
    // Within the tab: a dismissed name isn't found under *Open*, and is under *Dismissed*.
    await mod.as.mutation(api.corpusPlaceNames.dismiss, {
      id: await idOf(t, 'Gull Ledge'),
      reason: 'too_vague',
    });
    expect((await search('Gull')).rows).toEqual([]);
    expect((await search('Gull', { tab: 'dismissed' })).rows).toHaveLength(1);
    // The Dismissed tab's row says why (the row serves the reason, not only the item).
    const [dismissed] = placeRows(
      (await mod.as.query(api.corpusTasks.listPage, { lane: 'placeNames', tab: 'dismissed' })).rows,
    );
    expect(dismissed?.dismissed).toEqual({ reason: 'too_vague', note: null });
    expect(placeRows((await search('Narows')).rows)[0]?.dismissed).toBeNull();
    // A new spelling is found in the same write that sets it.
    await mod.as.mutation(api.corpusPlaceNames.setSpellings, {
      id: await idOf(t, 'Narrow Cove'),
      name: 'Narrow Cove',
      aliases: ['Smugglers Hole'],
    });
    expect(placeRows((await search('Smugglers')).rows).map((r) => r.name)).toEqual(['Narrow Cove']);
  });
});

describe('the lane’s item (GR23, GR25, GR27)', () => {
  test('Which lake: the emails’ lake suggested, then the candidates, each once and listed', async () => {
    const t = harness();
    const mod = await person(t, 'mod');
    const champlain = await lake(t, 'Lake Champlain', { states: ['VT', 'NY'] });
    const george = await lake(t, 'Lake George', { states: ['NY'] });
    const gone = await lake(t, 'Merged Pond', { dedupStatus: 'merged' });
    await load(t, [
      {
        name: 'Long Point',
        messages: 3,
        waterBodyId: champlain,
        candidateBodyIds: [champlain, george],
      },
    ]);
    const id = await idOf(t, 'Long Point');
    // The load dropped no candidate it could list; a lake merged since is passed over at read.
    await t.run((ctx) => ctx.db.patch(id, { candidateBodyIds: [champlain, george, gone] }));
    const item = await itemOf(mod.as, id);
    expect(item.lakes).toEqual([
      { id: champlain, name: 'Lake Champlain', states: ['VT', 'NY'], suggested: true },
      { id: george, name: 'Lake George', states: ['NY'], suggested: false },
    ]);
    // A moderator's lake is theirs, not the emails': nothing is suggested.
    await mod.as.mutation(api.corpusPlaceNames.setLake, { id, waterBodyId: george });
    const after = await itemOf(mod.as, id);
    expect(after.lake).toMatchObject({ id: george, setBy: { userId: mod.id, displayName: 'mod' } });
    expect(after.lakes.map((l) => l.suggested)).toEqual([false, false]);
    expect(
      (await mod.as.query(api.corpusTasks.item, { ref: placeNameRef('nope') })).item,
    ).toBeNull();
  });

  test('each spelling’s emails: none before a load, counts after, Suggested on a strict lead', async () => {
    const t = harness();
    const mod = await person(t, 'mod');
    await load(t, [
      {
        name: 'the Narrows',
        aliases: ['Narows', 'Mascoma Narrows'],
        parentName: 'Mascoma Lake',
        states: ['NH'],
      },
    ]);
    const id = await idOf(t, 'the Narrows');
    expect((await itemOf(mod.as, id)).spellings).toEqual([
      { value: 'the Narrows', emails: null, suggested: false },
      { value: 'Narows', emails: null, suggested: false },
      { value: 'Mascoma Narrows', emails: null, suggested: false },
    ]);
    const row = (
      spelling: string,
      parentKey: string,
      state: string,
      winter: number,
      messages: number,
    ) => ({
      spellingKey: spelling.toLowerCase().replace(/^the /, ''),
      spelling,
      parentKey,
      state,
      winter,
      messages,
    });
    await t.mutation(internal.mentionCounts.importBatch, {
      loadId: 'mentions-test',
      dryRun: false,
      rows: [
        row('Narrows', 'mascoma lake', 'NH', 2024, 4),
        row('Narrows', 'mascoma lake', 'NH', 2025, 3),
        row('Narows', 'mascoma lake', 'NH', 2025, 2),
        // Under another parent, or in another state: not this place name's.
        row('Narrows', 'lake sunapee', 'NH', 2025, 9),
        row('Narows', 'mascoma lake', 'VT', 2025, 9),
      ],
    });
    await t.run((ctx) =>
      ctx.db.insert('importRuns', {
        kind: 'mention_counts' as const,
        label: 'mentions',
        deployment: 'test',
        isProd: false,
        status: 'succeeded' as const,
        startedAt: 1,
        finishedAt: 2,
        counts: [
          { name: 'firstWinter', value: 2023 },
          { name: 'lastWinter', value: 2025 },
        ],
        stages: [],
        failures: [],
        failuresTotal: 0,
      }),
    );
    expect((await itemOf(mod.as, id)).spellings).toEqual([
      { value: 'the Narrows', emails: 7, suggested: true },
      { value: 'Narows', emails: 2, suggested: false },
      { value: 'Mascoma Narrows', emails: 0, suggested: false },
    ]);
  });
});

describe('the one writer moves the count (GR26)', () => {
  test('through the load, the verbs, a placing, a filing and the undos', async () => {
    const t = harness();
    const mod = await person(t, 'mod');
    const champlain = await lake(t, 'Lake Champlain');
    await load(t, [
      { name: 'Apple Island', waterBodyId: champlain },
      { name: 'Baltic Sea' },
      { name: 'Isle LaMotte', waterBodyId: champlain },
    ]);
    expect(await openCount(t)).toBe(3);
    const { lanes } = await mod.as.query(api.corpusTasks.lanes, {});
    expect(lanes.placeNames).toEqual({ open: 3, facets: {} });
    // A re-load of the same names moves nothing.
    await load(t, [{ name: 'Apple Island', waterBodyId: champlain }]);
    expect(await openCount(t)).toBe(3);
    const baltic = await idOf(t, 'Baltic Sea');
    const dismissed = await mod.as.mutation(api.corpusPlaceNames.dismiss, {
      id: baltic,
      reason: 'outside_region',
    });
    expect(await openCount(t)).toBe(2);
    await mod.as.mutation(api.undo.run, { actionId: dismissed.actionId });
    expect(await openCount(t)).toBe(3);
    await mod.as.mutation(api.landmarks.create, {
      waterBodyId: champlain,
      name: 'Apple Island',
      kind: 'island',
      point: { lat: 44.6, lng: -73.3 },
      corpusNameId: await idOf(t, 'Apple Island'),
    });
    expect(await openCount(t)).toBe(2);
    const isle = (
      await mod.as.mutation(api.landmarks.create, {
        waterBodyId: champlain,
        name: 'Isle La Motte',
        kind: 'island',
        point: { lat: 44.9, lng: -73.3 },
      })
    ).landmarkId;
    await mod.as.mutation(api.corpusPlaceNames.fileAsSpelling, {
      id: await idOf(t, 'Isle LaMotte'),
      landmarkId: isle,
    });
    expect(await openCount(t)).toBe(1);
    expect(await openRows(t)).toBe(1);
  });

  test('end to end through the lane: set a lake and undo it; dismiss and reopen; spellings through a re-load', async () => {
    const t = harness();
    const mod = await person(t, 'mod');
    const champlain = await lake(t, 'Lake Champlain');
    await load(t, [{ name: 'the Narrows', messages: 7, candidateBodyIds: [champlain] }]);
    const id = await idOf(t, 'the Narrows');
    // Listed under Open, opened by its ref, the lake offered from Which lake.
    const [row] = placeRows(
      (await mod.as.query(api.corpusTasks.listPage, { lane: 'placeNames' })).rows,
    );
    expect(row).toMatchObject({ id, lake: null, candidates: 1, dismissed: null });
    const item = await itemOf(mod.as, id);
    expect(item.lakes.map((l) => l.id)).toEqual([champlain]);
    expect(item.can.setLake).toBeNull();
    // Set the lake: the row says who set it; undo puts it back to none.
    const set = await mod.as.mutation(api.corpusPlaceNames.setLake, { id, waterBodyId: champlain });
    const [withLake] = placeRows(
      (await mod.as.query(api.corpusTasks.listPage, { lane: 'placeNames' })).rows,
    );
    expect(withLake?.lake).toMatchObject({ id: champlain, setBy: { userId: mod.id } });
    await mod.as.mutation(api.undo.run, { actionId: set.actionId });
    expect((await itemOf(mod.as, id)).lake).toBeNull();
    // Dismiss: off Open, on Dismissed with its reason; reopen: back on Open.
    await mod.as.mutation(api.corpusPlaceNames.dismiss, { id, reason: 'too_vague' });
    expect((await mod.as.query(api.corpusTasks.listPage, { lane: 'placeNames' })).rows).toEqual([]);
    const [gone] = placeRows(
      (await mod.as.query(api.corpusTasks.listPage, { lane: 'placeNames', tab: 'dismissed' })).rows,
    );
    expect(gone?.dismissed).toEqual({ reason: 'too_vague', note: null });
    await mod.as.mutation(api.corpusPlaceNames.reopen, { id });
    expect(await openCount(t)).toBe(1);
    // Spellings set by hand survive the next load of the same name.
    await mod.as.mutation(api.corpusPlaceNames.setSpellings, {
      id,
      name: 'the Narrows',
      aliases: ['Narrows Point'],
    });
    await load(t, [{ name: 'the Narrows', messages: 9, candidateBodyIds: [champlain] }]);
    const after = await itemOf(mod.as, id);
    expect(after.aliases).toEqual(['Narrows Point']);
    expect(after.messages).toBe(9);
    expect(await openCount(t)).toBe(1);
  });

  test(
    'the property: any sequence of loads, verbs, placings and undos keeps the count and the search text',
    async () => {
      type Op =
        | { k: 'load'; n: number; messages: number }
        | { k: 'lake'; n: number }
        | { k: 'dismiss'; n: number }
        | { k: 'reopen'; n: number }
        | { k: 'spell'; n: number; alias: string }
        | { k: 'place'; n: number }
        | { k: 'file'; n: number }
        | { k: 'undo' };
      const NAMES = ['Apple Island', 'Gull Ledge', 'Hero Point', 'Once Rock'];
      const op: fc.Arbitrary<Op> = fc.oneof(
        fc.record({
          k: fc.constant('load' as const),
          n: fc.nat(3),
          messages: fc.integer({ min: 1, max: 9 }),
        }),
        fc.record({ k: fc.constant('lake' as const), n: fc.nat(3) }),
        fc.record({ k: fc.constant('dismiss' as const), n: fc.nat(3) }),
        fc.record({ k: fc.constant('reopen' as const), n: fc.nat(3) }),
        fc.record({
          k: fc.constant('spell' as const),
          n: fc.nat(3),
          alias: fc.constantFrom('Old Spelling', 'Other Way', 'Third Try'),
        }),
        fc.record({ k: fc.constant('place' as const), n: fc.nat(3) }),
        // Filed as another spelling of a landmark already on Lake One (B01-7c's review: a fifth path).
        fc.record({ k: fc.constant('file' as const), n: fc.nat(3) }),
        fc.constant({ k: 'undo' as const }),
      );
      await fc.assert(
        fc.asyncProperty(fc.array(op, { minLength: 1, maxLength: 12 }), async (ops) => {
          const t = harness();
          const mod = await person(t, 'mod');
          const lakes = [await lake(t, 'Lake One'), await lake(t, 'Lake Two')];
          const { landmarkId: standing } = await mod.as.mutation(api.landmarks.create, {
            waterBodyId: lakes[0] as Id<'waterBodies'>,
            name: 'Standing Rock',
            kind: 'point',
            point: { lat: 44.9, lng: -72.6 },
          });
          // Every name loaded first, so each op meets a row (a later load is a campaign's re-load).
          await load(
            t,
            NAMES.map((name) => ({ name })),
          );
          const actions: Id<'moderationActions'>[] = [];
          let point = 0;
          for (const o of ops) {
            const name = NAMES[o.k === 'undo' ? 0 : o.n] as string;
            const id = async () => {
              const rows = await t.run((ctx) => ctx.db.query('corpusPlaceNames').collect());
              return rows.find((r) => r.askKey.startsWith(name.toLowerCase()))?._id ?? null;
            };
            try {
              if (o.k === 'load') await load(t, [{ name, messages: o.messages }]);
              const target = await id();
              if (target === null && o.k !== 'load' && o.k !== 'undo') continue;
              const at = target as Id<'corpusPlaceNames'>;
              if (o.k === 'lake') {
                const r = await mod.as.mutation(api.corpusPlaceNames.setLake, {
                  id: at,
                  waterBodyId: lakes[o.n % 2] as Id<'waterBodies'>,
                });
                actions.push(r.actionId);
              } else if (o.k === 'dismiss') {
                const r = await mod.as.mutation(api.corpusPlaceNames.dismiss, {
                  id: at,
                  reason: 'other',
                });
                actions.push(r.actionId);
              } else if (o.k === 'reopen') {
                const r = await mod.as.mutation(api.corpusPlaceNames.reopen, { id: at });
                actions.push(r.actionId);
              } else if (o.k === 'spell') {
                const r = await mod.as.mutation(api.corpusPlaceNames.setSpellings, {
                  id: at,
                  name,
                  aliases: [o.alias],
                });
                actions.push(r.actionId);
              } else if (o.k === 'place') {
                const row = await t.run((ctx) => ctx.db.get(at));
                await mod.as.mutation(api.landmarks.create, {
                  waterBodyId: row?.waterBodyId ?? (lakes[0] as Id<'waterBodies'>),
                  name: `${name} ${point}`,
                  kind: 'point',
                  point: { lat: 44.1 + point * 0.05, lng: -73.4 + point * 0.05 },
                  corpusNameId: at,
                });
                point++;
              } else if (o.k === 'file') {
                await mod.as.mutation(api.corpusPlaceNames.fileAsSpelling, {
                  id: at,
                  landmarkId: standing,
                });
              } else if (o.k === 'undo') {
                const last = actions.pop();
                if (last !== undefined) await mod.as.mutation(api.undo.run, { actionId: last });
              }
            } catch (e) {
              // A refused verb (decided, overtaken, nothing to change) writes nothing; the invariant
              // must hold after it all the same.
              if (!(e instanceof Error)) throw e;
            }
            expect(await openCount(t)).toBe(await openRows(t));
            const rows = await t.run((ctx) => ctx.db.query('corpusPlaceNames').collect());
            for (const r of rows) expect(r.searchText).toBe(placeNameSearchText(r));
          }
        }),
        { numRuns: 25 * PROPERTY_RUNS },
      );
    },
    120_000 * PROPERTY_RUNS,
  );
});

describe('each verb’s undo (GR30)', () => {
  test('dismiss ↔ reopen, each the other’s inverse, round trip', async () => {
    const t = harness();
    const mod = await person(t, 'mod');
    await load(t, [{ name: 'Baltic Sea' }]);
    const id = await idOf(t, 'Baltic Sea');
    const dismissed = await mod.as.mutation(api.corpusPlaceNames.dismiss, {
      id,
      reason: 'outside_region',
      note: 'an ocean',
    });
    expect(dismissed.undoable).toBe(true);
    await mod.as.mutation(api.undo.run, { actionId: dismissed.actionId });
    expect(await t.run((ctx) => ctx.db.get(id))).toMatchObject({ status: 'open' });
    expect((await t.run((ctx) => ctx.db.get(id)))?.dismissReason).toBeUndefined();
    const undoRow = await lastRow(t, id);
    expect(undoRow).toMatchObject({
      action: 'reopen_place_name',
      undoesActionId: dismissed.actionId,
    });
    // The reopen the undo wrote is undone in turn: dismissed again, with the same reason and note.
    await mod.as.mutation(api.undo.run, { actionId: undoRow._id });
    expect(await t.run((ctx) => ctx.db.get(id))).toMatchObject({
      status: 'dismissed',
      dismissReason: 'outside_region',
      dismissNote: 'an ocean',
    });
    expect(await openCount(t)).toBe(0);
  });

  test('a reopen’s undo is refused once the name was placed since', async () => {
    const t = harness();
    const mod = await person(t, 'mod');
    const champlain = await lake(t, 'Lake Champlain');
    await load(t, [{ name: 'Apple Island', waterBodyId: champlain }]);
    const id = await idOf(t, 'Apple Island');
    await mod.as.mutation(api.corpusPlaceNames.dismiss, { id, reason: 'other' });
    const reopened = await mod.as.mutation(api.corpusPlaceNames.reopen, { id });
    // Placed from the Body console: no row on the name, so only the refusal can see it.
    await mod.as.mutation(api.landmarks.create, {
      waterBodyId: champlain,
      name: 'Apple Island',
      kind: 'island',
      point: { lat: 44.6, lng: -73.3 },
      corpusNameId: id,
    });
    const viewer = (await t.run((ctx) => ctx.db.get(mod.id))) as Doc<'profiles'>;
    const row = (await t.run((ctx) => ctx.db.get(reopened.actionId))) as Doc<'moderationActions'>;
    expect(await t.run((ctx) => undoState(ctx, viewer, row, 'one'))).toEqual({
      state: 'unavailable',
      why: 'The name has been decided since, so this can’t be put back.',
    });
    await expect(mod.as.mutation(api.undo.run, { actionId: reopened.actionId })).rejects.toThrow();
    expect((await t.run((ctx) => ctx.db.get(id)))?.status).toBe('placed');
  });

  test('a lake set back: to the emails’ lake with no setter, or to none; refused once that lake is gone', async () => {
    const t = harness();
    const mod = await person(t, 'mod');
    const champlain = await lake(t, 'Lake Champlain');
    const george = await lake(t, 'Lake George');
    await load(t, [{ name: 'Long Point', waterBodyId: champlain }, { name: 'Gull Ledge' }]);
    const long = await idOf(t, 'Long Point');
    const set = await mod.as.mutation(api.corpusPlaceNames.setLake, {
      id: long,
      waterBodyId: george,
    });
    await mod.as.mutation(api.undo.run, { actionId: set.actionId });
    const back = await t.run((ctx) => ctx.db.get(long));
    expect(back).toMatchObject({ waterBodyId: champlain, lakeLabel: 'Lake Champlain · VT' });
    expect(back?.lakeSetByUserId).toBeUndefined();

    const gull = await idOf(t, 'Gull Ledge');
    const first = await mod.as.mutation(api.corpusPlaceNames.setLake, {
      id: gull,
      waterBodyId: george,
    });
    await mod.as.mutation(api.undo.run, { actionId: first.actionId });
    const cleared = await t.run((ctx) => ctx.db.get(gull));
    expect(cleared?.waterBodyId).toBeUndefined();
    expect(cleared?.lakeLabel).toBeUndefined();

    // Set again, then the lake it would go back to leaves the map.
    const again = await mod.as.mutation(api.corpusPlaceNames.setLake, {
      id: long,
      waterBodyId: george,
    });
    await t.run((ctx) => ctx.db.patch(champlain, { dedupStatus: 'merged' }));
    const viewer = (await t.run((ctx) => ctx.db.get(mod.id))) as Doc<'profiles'>;
    const row = (await t.run((ctx) => ctx.db.get(again.actionId))) as Doc<'moderationActions'>;
    expect(await t.run((ctx) => undoState(ctx, viewer, row, 'one'))).toEqual({
      state: 'unavailable',
      why: 'The lake it was on isn’t on the map any more.',
    });
    await expect(mod.as.mutation(api.undo.run, { actionId: again.actionId })).rejects.toThrow(
      'The lake it was on isn’t on the map any more.',
    );
  });

  test('spellings set back; a later verb on the name overtakes it; a member can’t undo', async () => {
    const t = harness();
    const mod = await person(t, 'mod');
    const member = await person(t, 'member', 'member');
    await load(t, [{ name: 'the Narows', aliases: ['Narrows'] }]);
    const id = await idOf(t, 'the Narows');
    const spelled = await mod.as.mutation(api.corpusPlaceNames.setSpellings, {
      id,
      name: 'The Narrows',
      aliases: ['Narows'],
    });
    await expect(
      member.as.mutation(api.undo.run, { actionId: spelled.actionId }),
    ).rejects.toThrow();
    await mod.as.mutation(api.undo.run, { actionId: spelled.actionId });
    const back = await t.run((ctx) => ctx.db.get(id));
    expect(back).toMatchObject({ name: 'the Narows', aliases: ['Narrows'] });
    expect(back?.searchText).toBe('the Narows\nNarrows');

    const again = await mod.as.mutation(api.corpusPlaceNames.setSpellings, {
      id,
      name: 'The Narrows',
      aliases: [],
    });
    await mod.as.mutation(api.corpusPlaceNames.dismiss, { id, reason: 'other' });
    const viewer = (await t.run((ctx) => ctx.db.get(mod.id))) as Doc<'profiles'>;
    const row = (await t.run((ctx) => ctx.db.get(again.actionId))) as Doc<'moderationActions'>;
    expect((await t.run((ctx) => undoState(ctx, viewer, row, 'one'))).state).toBe('overtaken');
  });
});

describe('the count’s backfill and the repair’s recount', () => {
  test('the backfill stamps every row’s search text and writes the open count; the repair heals drift', async () => {
    const t = harness();
    await t.run(async (ctx) => {
      for (const [i, status] of (
        ['open', 'open', 'placed', 'dismissed', 'open'] as const
      ).entries()) {
        await ctx.db.insert('corpusPlaceNames', {
          name: `Old Name ${i}`,
          askKey: `old name ${i}|`,
          aliases: i === 0 ? ['Elder Name'] : [],
          messages: i + 1,
          skatedMessages: 0,
          states: ['VT'],
          status,
          createdAt: 1,
          updatedAt: 1,
        });
      }
    });
    expect(await openCount(t)).toBe(0);
    const first = await t.mutation(internal.corpusTaskJobs.placeNameCount, {
      restart: true,
      pageCap: 2,
    });
    expect(first).toMatchObject({ read: 2, stamped: 2, done: false });
    // Chained by the scheduler; driven by hand here, a page a call.
    await t.mutation(internal.corpusTaskJobs.placeNameCount, { pageCap: 2 });
    const last = await t.mutation(internal.corpusTaskJobs.placeNameCount, { pageCap: 2 });
    expect(last).toMatchObject({ done: true, open: 3 });
    expect(await openCount(t)).toBe(3);
    const rows = await t.run((ctx) => ctx.db.query('corpusPlaceNames').collect());
    for (const r of rows) expect(r.searchText).toBe(placeNameSearchText(r));
    expect(await t.mutation(internal.corpusTaskJobs.placeNameCount, {})).toMatchObject({
      done: true,
      read: 0,
    });

    // A row written around the writer: the repair's dry run sees it, its pass fixes it.
    await t.run(async (ctx) => {
      const row = rows.find((r) => r.status === 'open') as Doc<'corpusPlaceNames'>;
      await ctx.db.patch(row._id, { status: 'dismissed' });
    });
    expect(
      await t.mutation(internal.corpusTaskJobs.repairPlaceNameCountOne, { dryRun: true }),
    ).toBe(1);
    expect(await openCount(t)).toBe(3);
    const dry = await t.mutation(internal.corpusTaskJobs.repair, { dryRun: true });
    expect(dry.drift.counts).toBeGreaterThanOrEqual(1);
    await t.mutation(internal.corpusTaskJobs.repair, {});
    expect(await openCount(t)).toBe(2);
    expect(await t.mutation(internal.corpusTaskJobs.repairPlaceNameCountOne, {})).toBe(0);
  });
});

describe('the lane at its bounds (B01-7c’s independent review)', () => {
  test('a page and a search at ten times dev’s 238 names, in every tab, inside the limits', async () => {
    const t = harness();
    const mod = await person(t, 'mod');
    const N = 2_380;
    await t.run(async (ctx) => {
      for (let i = 0; i < N; i++) {
        const status = i % 3 === 0 ? 'open' : i % 3 === 1 ? 'placed' : 'dismissed';
        const row = {
          name: `Ledge ${i}`,
          aliases: [`Ledges ${i}`, `The Ledge ${i}`],
          askKey: `ledge ${i}|`,
          messages: 1 + (i % 40),
          skatedMessages: 0,
          states: ['VT'],
          status: status as 'open' | 'placed' | 'dismissed',
          ...(status !== 'open' ? { decidedByUserId: mod.id, decidedAt: 1 } : {}),
          ...(status === 'dismissed' ? { dismissReason: 'too_vague' as const } : {}),
          createdAt: 1,
          updatedAt: 1,
        };
        await ctx.db.insert('corpusPlaceNames', { ...row, searchText: placeNameSearchText(row) });
      }
    });
    for (const tab of ['open', 'placed', 'dismissed'] as const) {
      for (const order of ['desc', 'asc'] as const) {
        const page = await mod.as.query(api.corpusTasks.listPage, {
          lane: 'placeNames',
          tab,
          order,
          pageSize: 100,
        });
        expect(page.rows).toHaveLength(100);
      }
      // A search every name matches: one bounded read, its page and the budget's flag.
      const found = await mod.as.query(api.corpusTasks.listPage, {
        lane: 'placeNames',
        tab,
        q: 'Ledge',
        pageSize: 100,
      });
      expect(found.rows).toHaveLength(100);
      expect(found.scanBudgetSpent).toBe(true);
    }
  });

  test('Which lake with eight candidates, each near a document’s largest, inside the limits', async () => {
    const t = harness();
    const mod = await person(t, 'mod');
    // ~0.9 MB each: five rings of 7,000 points (a document's cap is 1 MiB; Champlain is ~10,755).
    const ring = (k: number, j: number): number[][] => {
      const out: number[][] = [];
      for (let i = 0; i < 7_000; i++) {
        const a = (i / 7_000) * 2 * Math.PI;
        out.push([-73 + k * 0.01 + (0.2 + j * 0.01) * Math.cos(a), 44.5 + 0.2 * Math.sin(a)]);
      }
      out.push(out[0] as number[]);
      return out;
    };
    const lakes: Id<'waterBodies'>[] = [];
    for (let k = 0; k < 8; k++) {
      lakes.push(
        await lake(t, `Big Lake ${k}`, {
          polygon: {
            type: 'MultiPolygon',
            coordinates: [0, 1, 2, 3, 4].map((j) => [ring(k, j)]),
          } as unknown as Doc<'waterBodies'>['polygon'],
        }),
      );
    }
    await load(t, [{ name: 'Long Point', candidateBodyIds: lakes }]);
    const item = await itemOf(mod.as, await idOf(t, 'Long Point'));
    expect(item.lakes).toHaveLength(8);
  });
});
