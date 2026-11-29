/**
 * **The email mention counts** (B01-7c, GR27, GR29, D325): the load and its prune — counts only, dry
 * by default, idempotent, every row checked before any is written — and the Name conflicts item's
 * email facts read back from them (each claim's total and last winter, the attribution's refusal for
 * a same-state namesake, *Suggested* on a strict lead, the load's span). Invented names; never the
 * real inventory (L5a).
 */

import {
  MENTION_ROW_FIELDS,
  type MentionRow,
  mentionKey,
  NOTIFICATION_PREF_DEFAULTS,
} from '@skating/core';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { syncBodyTasks } from './lib/corpusTasks';
import type { NameChoiceView } from './lib/corpusTaskViews';
import { mentionLoadOf, placeNameSpellingCounts } from './lib/mentionReads';
import { MAX_IMPORT_ROWS, mentionRow, PRUNE_PAGE } from './mentionCounts';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;
const RUNS = Math.max(1, Number(process.env.CORPUS_PROPERTY_RUNS ?? 1));

const row = (
  spelling: string,
  extra: Partial<Omit<MentionRow, 'spelling' | 'spellingKey'>> = {},
): MentionRow => ({
  spellingKey: mentionKey(spelling),
  spelling,
  parentKey: '',
  state: 'VT',
  winter: 2025,
  messages: 1,
  ...extra,
});

const stored = (t: T) =>
  t.run(async (ctx) =>
    (await ctx.db.query('mentionCounts').collect()).map((r) => ({
      spelling: r.spelling,
      state: r.state,
      winter: r.winter,
      messages: r.messages,
      loadId: r.loadId,
    })),
  );

async function pruneAll(t: T, loadId: string, dryRun?: boolean) {
  let cursor: string | undefined;
  let deleted = 0;
  for (let i = 0; i < 10; i++) {
    const page = await t.mutation(internal.mentionCounts.pruneLoad, {
      loadId,
      ...(cursor !== undefined ? { cursor } : {}),
      ...(dryRun !== undefined ? { dryRun } : {}),
    });
    deleted += page.deleted;
    if (page.isDone) return deleted;
    cursor = page.cursor;
  }
  throw new Error('the prune did not finish');
}

describe('importBatch — counts only, dry by default', () => {
  test('its validator names exactly the count fields', () => {
    expect(Object.keys(mentionRow.fields).sort()).toEqual([...MENTION_ROW_FIELDS].sort());
  });

  test('is dry unless told; writes, then finds the same load unchanged', async () => {
    const t = harness();
    const rows = [row('the Narrows', { messages: 3 }), row('Gull Ledge', { winter: 2024 })];
    expect(
      await t.mutation(internal.mentionCounts.importBatch, { loadId: 'mentions-a', rows }),
    ).toEqual({
      written: 2,
      unchanged: 0,
    });
    expect(await stored(t)).toEqual([]);
    await t.mutation(internal.mentionCounts.importBatch, {
      loadId: 'mentions-a',
      rows,
      dryRun: false,
    });
    expect(await stored(t)).toHaveLength(2);
    expect(
      await t.mutation(internal.mentionCounts.importBatch, {
        loadId: 'mentions-a',
        rows,
        dryRun: false,
      }),
    ).toEqual({ written: 0, unchanged: 2 });
  });

  test('a new load re-stamps the rows it keeps and changes the counts it moved', async () => {
    const t = harness();
    await t.mutation(internal.mentionCounts.importBatch, {
      loadId: 'mentions-a',
      rows: [row('the Narrows', { messages: 3 }), row('Gull Ledge')],
      dryRun: false,
    });
    const next = await t.mutation(internal.mentionCounts.importBatch, {
      loadId: 'mentions-b',
      rows: [row('the Narrows', { messages: 5 }), row('Hero Point')],
      dryRun: false,
    });
    expect(next).toEqual({ written: 2, unchanged: 0 });
    // A dry prune counts the row the new load didn't write; the apply deletes it.
    expect(await pruneAll(t, 'mentions-b')).toBe(1);
    expect(await stored(t)).toHaveLength(3);
    expect(await pruneAll(t, 'mentions-b', false)).toBe(1);
    expect((await stored(t)).map((r) => [r.spelling, r.messages, r.loadId]).sort()).toEqual([
      ['Hero Point', 1, 'mentions-b'],
      ['the Narrows', 5, 'mentions-b'],
    ]);
    // Rows stamped either side of the id in the index are both pruned.
    await t.run((ctx) =>
      ctx.db.insert('mentionCounts', { ...row('Aardvark Bay'), loadId: 'mentions-0' }),
    );
    await t.run((ctx) =>
      ctx.db.insert('mentionCounts', { ...row('Zebra Bay'), loadId: 'mentions-z' }),
    );
    expect(await pruneAll(t, 'mentions-b', false)).toBe(2);
    expect(await stored(t)).toHaveLength(2);
  });

  test('a prune is refused while none of its load is stored, and pages past PRUNE_PAGE', async () => {
    const t = harness();
    await t.mutation(internal.mentionCounts.importBatch, {
      loadId: 'mentions-a',
      rows: [row('Gull Ledge')],
      dryRun: false,
    });
    await expect(
      t.mutation(internal.mentionCounts.pruneLoad, { loadId: 'mentions-never', dryRun: false }),
    ).rejects.toThrow('No row of this load is stored, so nothing is pruned.');
    await expect(
      t.mutation(internal.mentionCounts.pruneLoad, { loadId: 'mentions-a', cursor: 'sideways:x' }),
    ).rejects.toThrow('That isn’t a prune cursor.');
    expect(await stored(t)).toHaveLength(1);
  });

  test('a batch at the cap, new or re-stamped, and a prune past PRUNE_PAGE fit the limits (B01-7c’s review)', async () => {
    const t = harness();
    const rows = Array.from({ length: MAX_IMPORT_ROWS }, (_, i) => row(`Place ${i}`));
    // New rows at the cap: an index read and an insert each.
    expect(
      await t.mutation(internal.mentionCounts.importBatch, {
        loadId: 'mentions-a',
        rows,
        dryRun: false,
      }),
    ).toEqual({ written: MAX_IMPORT_ROWS, unchanged: 0 });
    await t.mutation(internal.mentionCounts.importBatch, {
      loadId: 'mentions-a',
      rows: Array.from({ length: 100 }, (_, i) => row(`More ${i}`)),
      dryRun: false,
    });
    // Re-stamped at the cap by the next load: a read and a patch each, the worse case.
    expect(
      await t.mutation(internal.mentionCounts.importBatch, {
        loadId: 'mentions-b',
        rows,
        dryRun: false,
      }),
    ).toEqual({ written: MAX_IMPORT_ROWS, unchanged: 0 });
    // A third load holding one row prunes every one of the 2,100 others, across more than one page.
    await t.mutation(internal.mentionCounts.importBatch, {
      loadId: 'mentions-c',
      rows: [row('Only One')],
      dryRun: false,
    });
    const first = await t.mutation(internal.mentionCounts.pruneLoad, {
      loadId: 'mentions-c',
      dryRun: false,
    });
    expect(first).toMatchObject({ deleted: PRUNE_PAGE, isDone: false });
    expect(await pruneAll(t, 'mentions-c', false)).toBe(MAX_IMPORT_ROWS + 100 - PRUNE_PAGE);
    expect(await stored(t)).toHaveLength(1);
  }, 120_000);

  test('refuses the whole batch, before any write, on a row that isn’t counts only or is named twice', async () => {
    const t = harness();
    const bad: [MentionRow[], string][] = [
      [
        [row('Gull Ledge'), { ...row('Hero Point'), spellingKey: 'hero' }],
        'Row 2: A row’s key isn’t its spelling’s.',
      ],
      [[row('Gull Ledge'), row('Gull Ledge')], 'Row 2: the batch names this row twice.'],
      [[row('Gull Ledge', { messages: 0 })], 'Row 1: A row’s count isn’t a positive whole number.'],
      [[row('Gull Ledge', { winter: 1066 })], 'Row 1: A row’s winter isn’t a real one.'],
      [[row('Gull Ledge', { parentKey: 'Lake One' })], 'Row 1: A row’s parent key isn’t folded'],
    ];
    for (const [rows, words] of bad) {
      await expect(
        t.mutation(internal.mentionCounts.importBatch, {
          loadId: 'mentions-a',
          rows,
          dryRun: false,
        }),
      ).rejects.toThrow(words);
    }
    expect(await stored(t)).toEqual([]);
    await expect(
      t.mutation(internal.mentionCounts.importBatch, {
        loadId: 'mentions-a',
        // biome-ignore lint/suspicious/noExplicitAny: a field the validator must refuse.
        rows: [{ ...row('Gull Ledge'), subject: 'a message subject' } as any],
      }),
    ).rejects.toThrow();
    await expect(
      t.mutation(internal.mentionCounts.importBatch, { loadId: ' ', rows: [] }),
    ).rejects.toThrow('A load needs a short id.');
    await expect(
      t.mutation(internal.mentionCounts.importBatch, {
        loadId: 'mentions-a',
        rows: Array.from({ length: MAX_IMPORT_ROWS + 1 }, (_, i) => row(`Place ${i}`)),
      }),
    ).rejects.toThrow(`A batch takes at most ${MAX_IMPORT_ROWS} rows.`);
  });
});

// ── The Name conflicts item's email facts ─────────────────────────────────────────────────────────────

async function moderator(t: T) {
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: 'mod',
      displayName: 'mod',
      username: 'mod',
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIFICATION_PREF_DEFAULTS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role: 'moderator' as const,
      status: 'active' as const,
      createdAt: Date.now(),
    }),
  );
  return { id, as: t.withIdentity({ subject: 'mod' }) };
}

/** A body with a name conflict between two catalog names, in `states`. */
async function conflicted(t: T, shown: string, other: string, states: string[]) {
  return t.run(async (ctx) => {
    const id = await ctx.db.insert('waterBodies', {
      name: shown,
      searchText: `${shown} ${other}`,
      type: 'lakePond' as const,
      source: 'osm' as const,
      polygon: {
        type: 'Polygon' as const,
        coordinates: [
          [
            [-72, 44],
            [-71.9, 44],
            [-71.9, 44.1],
            [-72, 44],
          ],
        ],
      },
      bbox: { minLat: 44, minLng: -72, maxLat: 44.1, maxLng: -71.9 },
      centroid: { lat: 44.05, lng: -71.95 },
      surfaceAreaSqM: 1e6,
      states,
      dedupStatus: 'clean' as const,
      nameClaims: [
        { source: 'gnis' as const, value: shown },
        { source: 'osm' as const, value: other },
      ],
      reviewReasons: ['name-conflict' as const],
      reviewReason: 'name-conflict' as const,
      createdAt: Date.now(),
    });
    await syncBodyTasks(ctx, id);
    return id;
  });
}

/** A namesake in the library: another body's row with the name (and aliases), in `states`. */
async function namesake(
  t: T,
  name: string,
  states: string[],
  extra: Partial<Doc<'waterBodies'>> = {},
) {
  const body = await t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      name,
      searchText: name,
      type: 'lakePond' as const,
      source: 'osm' as const,
      polygon: {
        type: 'Polygon' as const,
        coordinates: [
          [
            [-70, 43],
            [-69.9, 43],
            [-69.9, 43.1],
            [-70, 43],
          ],
        ],
      },
      bbox: { minLat: 43, minLng: -70, maxLat: 43.1, maxLng: -69.9 },
      centroid: { lat: 43.05, lng: -69.95 },
      surfaceAreaSqM: 1e5,
      states,
      dedupStatus: 'clean' as const,
      createdAt: Date.now(),
      ...extra,
    }),
  );
  await t.mutation(internal.bodyLibrary.refreshOne, { waterBodyId: body });
  return body;
}

/** The bodies' name keys backfilled, wet, to the end: the namesake read can be trusted. */
async function keysReady(t: T) {
  for (let i = 0; i < 20; i++) {
    const page = await t.mutation(internal.corpusTaskJobs.nameKeys, {
      ...(i === 0 ? { restart: true } : {}),
      dryRun: false,
    });
    if (page.done) return;
  }
  throw new Error('the keys’ backfill never finished');
}

async function loaded(
  t: T,
  rows: MentionRow[],
  span = { first: 2023, last: 2025 },
  opts: { keys?: boolean } = {},
) {
  if (opts.keys !== false) await keysReady(t);
  await t.mutation(internal.mentionCounts.importBatch, {
    loadId: 'mentions-x',
    rows,
    dryRun: false,
  });
  await t.run((ctx) =>
    ctx.db.insert('importRuns', {
      kind: 'mention_counts' as const,
      label: 'The email mention counts',
      deployment: 'test',
      isProd: false,
      status: 'succeeded' as const,
      startedAt: 10,
      finishedAt: 20,
      counts: [
        { name: 'firstWinter', value: span.first },
        { name: 'lastWinter', value: span.last },
      ],
      stages: [],
      failures: [],
      failuresTotal: 0,
      scope: { pass: 'derived' as const, complete: true },
    }),
  );
}

async function namesOf(
  as: Awaited<ReturnType<typeof moderator>>['as'],
  body: Id<'waterBodies'>,
): Promise<{ names: NameChoiceView[]; span: unknown }> {
  const { item } = await as.query(api.corpusTasks.item, {
    ref: `body:${body}`,
    lane: 'nameConflicts',
  });
  if (item?.lane !== 'nameConflicts') throw new Error('no name conflict');
  return { names: item.names, span: item.emailsSpan };
}

describe('the Name conflicts item’s email facts (FQ3 (b))', () => {
  test('before any load: nothing to say — every name’s emails and the span read null', async () => {
    const t = harness();
    const mod = await moderator(t);
    const body = await conflicted(t, 'Lake Auburn', 'Auburn Lake', ['ME']);
    const { names, span } = await namesOf(mod.as, body);
    expect(span).toBeNull();
    expect(names.map((n) => [n.value, n.emails, n.suggested])).toEqual([
      ['Lake Auburn', null, false],
      ['Auburn Lake', null, false],
    ]);
  });

  test('each name’s total and last winter, the body as its own parent, Suggested on a strict lead', async () => {
    const t = harness();
    const mod = await moderator(t);
    const body = await conflicted(t, 'Auburn Lake', 'Lake Auburn', ['ME']);
    await loaded(t, [
      row('Lake Auburn', { state: 'ME', winter: 2023, messages: 4 }),
      row('Lake Auburn', { state: 'ME', winter: 2025, messages: 3 }),
      // Its own name as parent (a cove's mention naming the lake by its other name): still the lake's.
      row('Lake Auburn', {
        state: 'ME',
        winter: 2024,
        messages: 2,
        parentKey: mentionKey('Auburn Lake'),
      }),
      row('Auburn Lake', { state: 'ME', winter: 2024, messages: 1 }),
      // Another state, another parent: not this body's.
      row('Lake Auburn', { state: 'NH', winter: 2025, messages: 40 }),
      row('Lake Auburn', { state: 'ME', winter: 2025, messages: 40, parentKey: 'lake two' }),
    ]);
    const { names, span } = await namesOf(mod.as, body);
    expect(span).toEqual({ firstWinter: 2023, lastWinter: 2025, loadedAt: 20 });
    const by = Object.fromEntries(names.map((n) => [n.value, n]));
    expect(by['Lake Auburn']).toMatchObject({
      emails: { total: 9, lastWinter: 2025 },
      suggested: true,
    });
    expect(by['Auburn Lake']).toMatchObject({
      emails: { total: 1, lastWinter: 2024 },
      suggested: false,
    });
  });

  test('never mentioned reads a total of 0 with no last winter; a tie suggests nothing', async () => {
    const t = harness();
    const mod = await moderator(t);
    const body = await conflicted(t, 'Stinson Lake', 'Stinson Pond', ['NH']);
    await loaded(t, [row('Gull Ledge', { state: 'NH' })]);
    const { names } = await namesOf(mod.as, body);
    expect(names.map((n) => [n.emails, n.suggested])).toEqual([
      [{ total: 0, lastWinter: null }, false],
      [{ total: 0, lastWinter: null }, false],
    ]);
    const tie = await conflicted(t, 'Elmore Pond', 'Lake Elmore', ['VT']);
    await t.mutation(internal.mentionCounts.importBatch, {
      loadId: 'mentions-x',
      dryRun: false,
      rows: [row('Elmore Pond', { messages: 2 }), row('Lake Elmore', { messages: 2 })],
    });
    expect((await namesOf(mod.as, tie)).names.map((n) => n.suggested)).toEqual([false, false]);
  });

  test('a body with no state on file: nothing could be counted — null, never a *Never*', async () => {
    const t = harness();
    const mod = await moderator(t);
    const body = await conflicted(t, 'Stinson Lake', 'Stinson Pond', []);
    await loaded(t, [row('Stinson Lake', { state: 'NH', messages: 5 })]);
    const { names, span } = await namesOf(mod.as, body);
    // The load stands (its span is read); the body's names say nothing of it.
    expect(span).not.toBeNull();
    expect(names.map((n) => [n.emails, n.suggested])).toEqual([
      [null, false],
      [null, false],
    ]);
    // A place name with no state is the same: no count is served for its spellings.
    const spellings = await t.run((ctx) =>
      placeNameSpellingCounts(
        ctx,
        { name: 'Gull Ledge', aliases: ['Gull Rock'], states: [] },
        { firstWinter: 2023, lastWinter: 2025, loadedAt: 20 },
      ),
    );
    expect(spellings.map((s) => [s.value, s.emails, s.suggested])).toEqual([
      ['Gull Ledge', null, false],
      ['Gull Rock', null, false],
    ]);
  });

  test('a same-state namesake: the emails can’t tell which they mean — unattributed, never suggested', async () => {
    const t = harness();
    const mod = await moderator(t);
    const body = await conflicted(t, 'Long Pond', 'Long Lake', ['ME', 'NH']);
    await namesake(t, 'Long Pond', ['ME']);
    // A namesake in a state the body isn't in changes nothing.
    await namesake(t, 'Long Lake', ['VT']);
    await loaded(t, [
      row('Long Pond', { state: 'ME', messages: 30 }),
      row('Long Lake', { state: 'NH', messages: 2 }),
    ]);
    const { names } = await namesOf(mod.as, body);
    const by = Object.fromEntries(names.map((n) => [n.value, n]));
    expect(by['Long Pond']).toMatchObject({ emails: { unattributed: true }, suggested: false });
    expect(by['Long Lake']).toMatchObject({
      emails: { total: 2, lastWinter: 2025 },
      suggested: true,
    });
  });

  test('until every body’s name keys are written, no claim is credited: the emails can’t tell', async () => {
    const t = harness();
    const mod = await moderator(t);
    const body = await conflicted(t, 'Auburn Lake', 'Lake Auburn', ['ME']);
    await loaded(t, [row('Lake Auburn', { state: 'ME', messages: 4 })], undefined, {
      keys: false,
    });
    const before = (await namesOf(mod.as, body)).names;
    expect(before.map((n) => [n.emails, n.suggested])).toEqual([
      [{ unattributed: true }, false],
      [{ unattributed: true }, false],
    ]);
    await keysReady(t);
    const after = Object.fromEntries((await namesOf(mod.as, body)).names.map((n) => [n.value, n]));
    expect(after['Lake Auburn']).toMatchObject({ emails: { total: 4 }, suggested: true });
  });

  test.each([
    ['a shown name that differs by a leading “the”', 'The Narrows', 'Narrows', {}],
    ['an apostrophe and punctuation', 'Hero’s Welcome', 'Heros Welcome!', {}],
    ['an alias', 'Lake Auburn', 'Big Pond', { moderatorAliases: ['Lake Auburn'] }],
    [
      'a catalog claim',
      'Lake Auburn',
      'Big Pond',
      {
        nameClaims: [
          { source: 'osm' as const, value: 'Big Pond' },
          { source: 'nhd' as const, value: 'lake auburn' },
        ],
      },
    ],
  ])(
    'another body going by the same folded key through %s: unattributed, never suggested',
    async (_how, claim, other, extra) => {
      const t = harness();
      const mod = await moderator(t);
      const body = await conflicted(t, claim, 'Some Other Name', ['ME']);
      await namesake(t, other, ['ME'], extra as Partial<Doc<'waterBodies'>>);
      await loaded(t, [row(claim, { state: 'ME', messages: 9 })]);
      const by = Object.fromEntries((await namesOf(mod.as, body)).names.map((n) => [n.value, n]));
      expect(by[claim]).toMatchObject({ emails: { unattributed: true }, suggested: false });
    },
  );

  test('a namesake removed, or in another state, blocks nothing', async () => {
    const t = harness();
    const mod = await moderator(t);
    const body = await conflicted(t, 'The Narrows', 'Narrows Lake', ['ME']);
    await namesake(t, 'Narrows', ['ME'], { removedAt: 1, removalReason: 'other' });
    await namesake(t, 'Narrows', ['NH']);
    await loaded(t, [row('The Narrows', { state: 'ME', messages: 9 })]);
    const by = Object.fromEntries((await namesOf(mod.as, body)).names.map((n) => [n.value, n]));
    expect(by['The Narrows']).toMatchObject({ emails: { total: 9 }, suggested: true });
  });

  test(
    'never credits a claim while another listed body in its states goes by its folded key (property)',
    async () => {
      // Spellings in groups that fold to one key each, and one alone.
      const GROUPS = [
        ['The Narrows', 'Narrows', 'narrows.'],
        ['Hero’s Welcome', 'Heros Welcome'],
        ['Lake Auburn', 'lake auburn'],
        ['Mud Pond'],
      ];
      const SPELLINGS = GROUPS.flat();
      const STATES = ['ME', 'NH'];
      const statesArb = fc.subarray(STATES, { minLength: 1 });
      const other = fc.record({
        name: fc.constantFrom(...SPELLINGS),
        alias: fc.option(fc.constantFrom(...SPELLINGS), { nil: undefined }),
        states: fc.subarray(STATES),
        removed: fc.boolean(),
      });
      const spec = fc.record({
        groups: fc.shuffledSubarray([0, 1, 2, 3], { minLength: 2, maxLength: 2 }),
        pick: fc.tuple(fc.nat(2), fc.nat(2)),
        states: statesArb,
        others: fc.array(other, { maxLength: 3 }),
      });
      await fc.assert(
        fc.asyncProperty(spec, async ({ groups, pick, states, others }) => {
          const [ga, gb] = groups.map((g) => GROUPS[g] as string[]) as [string[], string[]];
          const a = ga[pick[0] % ga.length] as string;
          const b = gb[pick[1] % gb.length] as string;
          const t = harness();
          const mod = await moderator(t);
          const body = await conflicted(t, a, b, states);
          for (const o of others) {
            await namesake(t, o.name, o.states, {
              ...(o.alias !== undefined ? { moderatorAliases: [o.alias] } : {}),
              ...(o.removed ? { removedAt: 1, removalReason: 'other' as const } : {}),
            });
          }
          await loaded(
            t,
            [...new Set(SPELLINGS.map(mentionKey))].flatMap((key) =>
              STATES.map((state) => ({ ...row(key, { state, messages: 1 }), spellingKey: key })),
            ),
          );
          const names = (await namesOf(mod.as, body)).names;
          for (const value of [a, b]) {
            const key = mentionKey(value);
            const shared = others.some(
              (o) =>
                !o.removed &&
                o.states.some((s) => states.includes(s)) &&
                [o.name, ...(o.alias !== undefined ? [o.alias] : [])].some(
                  (n) => mentionKey(n) === key,
                ),
            );
            const drawn = names.find((n) => n.value === value);
            expect(drawn, `${value} drawn`).toBeDefined();
            if (shared) {
              expect(drawn?.emails, `${value}: shared, so unattributed`).toEqual({
                unattributed: true,
              });
              expect(drawn?.suggested).toBe(false);
            } else {
              expect(drawn?.emails, `${value}: its own, so credited`).toMatchObject({
                total: states.length,
              });
            }
          }
        }),
        { numRuns: 25 * RUNS },
      );
    },
    120_000 * RUNS,
  );

  test('the load is the newest applied run: a dry run or a failed one is passed over', async () => {
    const t = harness();
    const run = (extra: Partial<Doc<'importRuns'>>) =>
      t.run((ctx) =>
        ctx.db.insert('importRuns', {
          kind: 'mention_counts' as const,
          label: 'mentions',
          deployment: 'test',
          isProd: false,
          status: 'succeeded' as const,
          startedAt: 1,
          counts: [
            { name: 'firstWinter', value: 2023 },
            { name: 'lastWinter', value: 2025 },
          ],
          stages: [],
          failures: [],
          failuresTotal: 0,
          ...extra,
        }),
      );
    expect(await t.run((ctx) => mentionLoadOf(ctx))).toBeNull();
    await run({ startedAt: 5, finishedAt: 6 });
    await run({ startedAt: 7, notes: ['dry run — nothing written'] });
    await run({ startedAt: 8, status: 'failed' });
    await run({ startedAt: 9, counts: [] });
    expect(await t.run((ctx) => mentionLoadOf(ctx))).toEqual({
      firstWinter: 2023,
      lastWinter: 2025,
      loadedAt: 6,
    });
    // However many dry runs follow it, the applied load still stands (Greptile, PR #200).
    for (let i = 0; i < 15; i++) {
      await run({ startedAt: 10 + i, notes: ['dry run — nothing written'] });
    }
    expect(await t.run((ctx) => mentionLoadOf(ctx))).toMatchObject({ loadedAt: 6 });
  });
});
