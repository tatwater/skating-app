/**
 * **Machinery › Lists's own reads** (B01-8i, board 6.12): `head` (the queue's counts, bounded and
 * lower-bounded; the drift laps; the drain's busy spell; the Corpus tasks drift found) and `parked`
 * (the parked library bodies, named from their rows, never from the body document) — the gate, the
 * bounds and the caller's clock. And the Lists crons' reports: a run exactly when a changed count is
 * above zero, the drift repairs' *fixed* only for a row that changed.
 */

import {
  CORPUS_DRIFT_KEYS,
  changedSomething,
  cronReportOf,
  LISTS_COUNTS,
  LISTS_JOBS,
  MACHINERY_READ_SLACK_MS,
  SCOPE_ALL,
} from '@skating/core';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import type { Polygon } from 'geojson';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { BODY_PHASES } from './corpusTaskJobs';
import { MAX_REFRESH_ATTEMPTS, markRead } from './lib/bodyLibrary';
import { NOTIFICATION_PREF_DEFAULTS } from './lib/enums';
import {
  DRIFT_RUNS,
  drainSpellOf,
  PARKED_LISTED,
  QUEUE_COUNT_CAP,
  SPELL_GAP_MS,
  SPELL_RUNS,
} from './machineryLists';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const T0 = Date.UTC(2026, 11, 10, 14, 12);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(T0);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function square(half: number): Polygon {
  return {
    type: 'Polygon',
    coordinates: [
      [
        [-72 - half, 44 - half],
        [-72 + half, 44 - half],
        [-72 + half, 44 + half],
        [-72 - half, 44 + half],
        [-72 - half, 44 - half],
      ],
    ],
  };
}

async function seedBody(t: T, name: string): Promise<Id<'waterBodies'>> {
  return (await t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      name,
      searchText: name,
      type: 'lakePond' as const,
      source: 'osm' as const,
      polygon: square(0.01),
      bbox: { minLat: 43.99, minLng: -72.01, maxLat: 44.01, maxLng: -71.99 },
      centroid: { lat: 44.0, lng: -72.0 },
      states: ['VT'],
      dedupStatus: 'clean' as const,
      createdAt: Date.now(),
    }),
  )) as Id<'waterBodies'>;
}

async function seedPerson(t: T, subject: string, role: 'moderator' | 'admin') {
  await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: `${subject} Person`,
      username: subject,
      email: `${subject}@example.test`,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIFICATION_PREF_DEFAULTS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status: 'active' as const,
      createdAt: T0 - 400 * DAY,
    }),
  );
  return t.withIdentity({ subject });
}

const admin = (t: T) => seedPerson(t, 'staff-admin', 'admin');

type QueueFields = Omit<Doc<'bodyLibraryQueue'>, '_id' | '_creationTime'>;
const queue = (t: T, rows: QueueFields[]) =>
  t.run(async (ctx) => {
    for (const row of rows) await ctx.db.insert('bodyLibraryQueue', row);
  });

const run = (job: string, startedAt: number, counts: Record<string, number>) => ({
  job,
  startedAt,
  finishedAt: startedAt + 900,
  outcome: 'ok' as const,
  trigger: 'cron' as const,
  counts,
  keepUntil: startedAt + 30 * DAY,
});

const DRAIN = 'drain the bodies library queue';
const CORPUS = 'repair corpus tasks drift';

// ─── head ───────────────────────────────────────────────────────────────────────────────────────

describe('head', () => {
  test('is machinery.read: a moderator is refused, and so is a stranger', async () => {
    const t = harness();
    const mod = await seedPerson(t, 'staff-mod', 'moderator');
    await expect(mod.query(api.machineryLists.head, {})).rejects.toThrow();
    await expect(mod.query(api.machineryLists.parked, {})).rejects.toThrow();
    await expect(t.query(api.machineryLists.head, {})).rejects.toThrow();
  });

  test('an empty library: nothing waiting, no lap, no spell, no drift — never made up', async () => {
    const t = harness();
    const as = await admin(t);
    expect(await as.query(api.machineryLists.head, { now: T0 })).toEqual({
      answeredAt: T0,
      queue: {
        waiting: { count: 0, capped: false },
        parked: { count: 0, capped: false },
        oldestQueuedAt: null,
      },
      library: { bodies: 0, oldestRefreshedAt: null },
      corpusLap: null,
      drainSpell: null,
      corpusDrift: null,
    });
  });

  test('waiting and parked apart, by the non-sparse index: an entry with no parkedAt is never parked', async () => {
    const t = harness();
    const a = await seedBody(t, 'Alpha');
    const b = await seedBody(t, 'Bravo');
    const c = await seedBody(t, 'Charlie');
    await queue(t, [
      { waterBodyId: a, queuedAt: T0 - 3 * MINUTE },
      { waterBodyId: b, queuedAt: T0 - 9 * MINUTE, attempts: 1, lastErrorClass: 'TypeError' },
      { waterBodyId: c, queuedAt: T0 - DAY, attempts: 3, parkedAt: T0 - DAY },
    ]);
    const as = await admin(t);
    const head = await as.query(api.machineryLists.head, { now: T0 });
    expect(head.queue).toEqual({
      waiting: { count: 2, capped: false },
      parked: { count: 1, capped: false },
      // The drain's next: the oldest waiting entry, never the parked one.
      oldestQueuedAt: T0 - 9 * MINUTE,
    });
  });

  test(`counts stop at ${QUEUE_COUNT_CAP} and say so (*500+*)`, async () => {
    const t = harness();
    const id = await seedBody(t, 'Crowded');
    await queue(
      t,
      Array.from({ length: QUEUE_COUNT_CAP + 1 }, (_, i) => ({
        waterBodyId: id,
        queuedAt: T0 - i,
      })),
    );
    const as = await admin(t);
    const head = await as.query(api.machineryLists.head, { now: T0 });
    expect(head.queue.waiting).toEqual({ count: QUEUE_COUNT_CAP, capped: true });
    expect(head.queue.parked).toEqual({ count: 0, capped: false });
  });

  test('the library lap reads its corpus and the row read longest ago', async () => {
    const t = harness();
    const a = await seedBody(t, 'Old');
    const b = await seedBody(t, 'New');
    await t.mutation(internal.bodyLibrary.refreshOne, { waterBodyId: a, now: T0 - 3 * DAY });
    await t.mutation(internal.bodyLibrary.refreshOne, { waterBodyId: b, now: T0 - HOUR });
    const as = await admin(t);
    const head = await as.query(api.machineryLists.head, { now: T0 });
    expect(head.library).toEqual({ bodies: 2, oldestRefreshedAt: T0 - 3 * DAY });
  });

  test('the Corpus tasks lap is its run row’s part of the walk', async () => {
    const t = harness();
    await t.run((ctx) =>
      ctx.db.insert('corpusTaskJobRuns', {
        job: 'repair',
        phase: BODY_PHASES[2] as string,
        cursor: 'c',
        done: false,
        startedAt: T0 - 2 * DAY,
        updatedAt: T0 - MINUTE,
      }),
    );
    const as = await admin(t);
    const head = await as.query(api.machineryLists.head, { now: T0 });
    expect(head.corpusLap).toEqual({
      part: 3,
      parts: BODY_PHASES.length,
      startedAt: T0 - 2 * DAY,
      done: false,
    });
    // A phase this build doesn't know reads as the walk's first part, never as past its end.
    await t.run(async (ctx) => {
      const row = await ctx.db.query('corpusTaskJobRuns').first();
      if (row) await ctx.db.patch(row._id, { phase: 'retired:phase' });
    });
    expect((await as.query(api.machineryLists.head, { now: T0 })).corpusLap?.part).toBe(1);
  });

  test('the drain’s busy spell: the newest runs a minute apart, summed; an older burst left out', async () => {
    const t = harness();
    await t.run(async (ctx) => {
      // This morning's burst, then this afternoon's three minutes.
      for (const at of [T0 - 3 * HOUR - 2 * MINUTE, T0 - 3 * HOUR - MINUTE]) {
        await ctx.db.insert('cronRuns', run(DRAIN, at, { refreshed: 10, failed: 0 }));
      }
      for (const [i, at] of [T0 - 3 * MINUTE, T0 - 2 * MINUTE, T0 - MINUTE].entries()) {
        await ctx.db.insert('cronRuns', run(DRAIN, at, { refreshed: 10, failed: i === 1 ? 1 : 0 }));
      }
      // Another cron's runs never count.
      await ctx.db.insert('cronRuns', run(CORPUS, T0 - MINUTE / 2, { fixed: 3 }));
    });
    const as = await admin(t);
    const head = await as.query(api.machineryLists.head, { now: T0 });
    expect(head.drainSpell).toEqual({
      startedAt: T0 - 3 * MINUTE,
      lastAt: T0 - MINUTE,
      runs: 3,
      refreshed: 30,
      failed: 1,
      capped: false,
    });
  });

  test('a run stamped past the caller’s clock is not read', async () => {
    const t = harness();
    await t.run((ctx) => ctx.db.insert('cronRuns', run(DRAIN, T0 + HOUR, { refreshed: 4 })));
    const as = await admin(t);
    expect((await as.query(api.machineryLists.head, { now: T0 })).drainSpell).toBeNull();
  });

  test('the Corpus tasks drift found: the newest run that found any, by kind', async () => {
    const t = harness();
    await t.run(async (ctx) => {
      await ctx.db.insert(
        'cronRuns',
        run(CORPUS, T0 - HOUR, { fixed: 3, orphanTask: 1, missingTask: 1, staleTask: 1 }),
      );
      // Newer, but it only failed: no drift found in it.
      await ctx.db.insert('cronRuns', run(CORPUS, T0 - MINUTE, { failed: 1 }));
    });
    const as = await admin(t);
    const head = await as.query(api.machineryLists.head, { now: T0 });
    expect(head.corpusDrift).toEqual({
      at: T0 - HOUR,
      counts: { orphanTask: 1, missingTask: 1, staleTask: 1, passDrift: 0, laneCounts: 0 },
    });
  });

  test(`the drift found is looked for in the newest ${DRIFT_RUNS} runs only`, async () => {
    const t = harness();
    await t.run(async (ctx) => {
      await ctx.db.insert('cronRuns', run(CORPUS, T0 - DAY, { fixed: 1, laneCounts: 1 }));
      for (let i = 0; i < DRIFT_RUNS; i++) {
        await ctx.db.insert('cronRuns', run(CORPUS, T0 - HOUR + i, { failed: 1 }));
      }
    });
    const as = await admin(t);
    expect((await as.query(api.machineryLists.head, { now: T0 })).corpusDrift).toBeNull();
  });

  test('answers on the caller’s clock within the slack, and the server’s past it', async () => {
    const t = harness();
    const as = await admin(t);
    expect((await as.query(api.machineryLists.head, { now: T0 - MINUTE })).answeredAt).toBe(
      T0 - MINUTE,
    );
    const skewed = await as.query(api.machineryLists.head, {
      now: T0 - 10 * MACHINERY_READ_SLACK_MS,
    });
    expect(skewed.answeredAt).toBe(T0 - MACHINERY_READ_SLACK_MS);
  });
});

// ─── drainSpellOf (pure) ────────────────────────────────────────────────────────────────────────

describe('drainSpellOf', () => {
  test('none before a run', () => {
    expect(drainSpellOf([])).toBeNull();
  });

  test('capped only when the read stopped with the spell still going', () => {
    const minuteRuns = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        startedAt: T0 - i * MINUTE,
        counts: { refreshed: 1 },
      }));
    expect(drainSpellOf(minuteRuns(SPELL_RUNS + 1))).toMatchObject({
      runs: SPELL_RUNS,
      refreshed: SPELL_RUNS,
      capped: true,
    });
    expect(drainSpellOf(minuteRuns(SPELL_RUNS))).toMatchObject({ runs: SPELL_RUNS, capped: false });
    // A whole spell of exactly the bound, then an older burst past the gap: complete, not a floor.
    const older = {
      startedAt: T0 - SPELL_RUNS * MINUTE - 2 * SPELL_GAP_MS,
      counts: { refreshed: 9 },
    };
    expect(drainSpellOf([...minuteRuns(SPELL_RUNS), older])).toMatchObject({
      runs: SPELL_RUNS,
      refreshed: SPELL_RUNS,
      capped: false,
    });
  });

  test('its sums are exactly the spell’s runs’ (property)', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            gap: fc.integer({ min: 1, max: 2 * SPELL_GAP_MS }),
            refreshed: fc.nat(10),
            failed: fc.nat(3),
          }),
          { minLength: 1, maxLength: SPELL_RUNS + 10 },
        ),
        (steps) => {
          let at = T0;
          const runs = steps.map((s) => {
            at -= s.gap;
            return { startedAt: at, counts: { refreshed: s.refreshed, failed: s.failed } };
          });
          const spell = drainSpellOf(runs);
          if (spell === null) return false;
          // The spell is a prefix: each run in it no more than the gap after the next older one.
          const inSpell = runs.slice(0, spell.runs);
          for (let i = 1; i < inSpell.length; i++) {
            const newer = inSpell[i - 1]?.startedAt ?? 0;
            const older = inSpell[i]?.startedAt ?? 0;
            if (newer - older > SPELL_GAP_MS) return false;
          }
          const next = runs[spell.runs];
          const ended =
            next !== undefined &&
            spell.runs < SPELL_RUNS &&
            (inSpell.at(-1)?.startedAt ?? 0) - next.startedAt > SPELL_GAP_MS;
          return (
            spell.runs <= SPELL_RUNS &&
            spell.refreshed === inSpell.reduce((n, r) => n + r.counts.refreshed, 0) &&
            spell.failed === inSpell.reduce((n, r) => n + r.counts.failed, 0) &&
            spell.lastAt === runs[0]?.startedAt &&
            spell.startedAt === inSpell.at(-1)?.startedAt &&
            (next === undefined || ended || spell.runs === SPELL_RUNS) &&
            // A floor only when the run past what it summed would have continued the spell.
            spell.capped ===
              (next !== undefined &&
                (inSpell.at(-1)?.startedAt ?? 0) - next.startedAt <= SPELL_GAP_MS)
          );
        },
      ),
    );
  });
});

// ─── parked ─────────────────────────────────────────────────────────────────────────────────────

describe('parked', () => {
  test('lists parked bodies oldest first, named from their rows; a body with no row is not read', async () => {
    const t = harness();
    const listed = await seedBody(t, 'Lake Champlain');
    const unlisted = await seedBody(t, 'Heavy Unlisted Lake');
    const waiting = await seedBody(t, 'Still Waiting');
    await t.mutation(internal.bodyLibrary.refreshOne, { waterBodyId: listed, now: T0 - 4 * DAY });
    await queue(t, [
      {
        waterBodyId: listed,
        queuedAt: T0 - 2 * DAY,
        attempts: MAX_REFRESH_ATTEMPTS,
        lastErrorClass: 'OverBudget',
        parkedAt: T0 - 2 * DAY,
      },
      // Tried twice by the daily retry since: re-stamped as when it last failed.
      {
        waterBodyId: unlisted,
        queuedAt: T0 - 3 * DAY,
        attempts: MAX_REFRESH_ATTEMPTS + 2,
        lastErrorClass: 'TypeError',
        parkedAt: T0 - 4 * HOUR,
      },
      { waterBodyId: waiting, queuedAt: T0 - MINUTE, attempts: 1 },
    ]);
    const as = await admin(t);
    const out = await as.query(api.machineryLists.parked, { now: T0 });
    expect(out).toEqual({
      answeredAt: T0,
      count: { count: 2, capped: false },
      maxTries: MAX_REFRESH_ATTEMPTS,
      rows: [
        {
          waterBodyId: listed,
          name: 'Lake Champlain',
          rowsFrom: T0 - 4 * DAY,
          rowsBefore: false,
          attempts: MAX_REFRESH_ATTEMPTS,
          lastErrorClass: 'OverBudget',
          parkedAt: T0 - 2 * DAY,
          dailyTries: 0,
        },
        {
          waterBodyId: unlisted,
          // The body has a name, but it has no library row: the read never opens the body itself.
          name: null,
          rowsFrom: null,
          rowsBefore: false,
          attempts: MAX_REFRESH_ATTEMPTS + 2,
          lastErrorClass: 'TypeError',
          parkedAt: T0 - 4 * HOUR,
          dailyTries: 2,
        },
      ],
    });
  });

  test('rows the drift repair passed over since it parked are from before it was queued, said as a bound', async () => {
    const t = harness();
    // Each write on its day: a document's creation time is the clock's when it is written.
    vi.setSystemTime(T0 - 21 * DAY);
    const id = await seedBody(t, 'Passed Over');
    await t.mutation(internal.bodyLibrary.refreshOne, { waterBodyId: id, now: T0 - 21 * DAY });
    vi.setSystemTime(T0 - 20 * DAY);
    await queue(t, [
      {
        waterBodyId: id,
        queuedAt: T0 - 20 * DAY,
        attempts: MAX_REFRESH_ATTEMPTS,
        parkedAt: T0 - 20 * DAY,
      },
    ]);
    // The drift repair moves a parked body's rows on without reading it (`markRead`).
    vi.setSystemTime(T0);
    await t.run((ctx) => markRead(ctx, id, T0 - HOUR));
    const as = await admin(t);
    const [row] = (await as.query(api.machineryLists.parked, { now: T0 })).rows;
    expect(row).toMatchObject({ rowsFrom: T0 - 20 * DAY, rowsBefore: true });
  });

  test('library rows near a MiB each: the list stops before one the budget can’t hold, each listed named', async () => {
    const t = harness();
    // A library row's aliases are uncapped: 20 near a MiB, past the 16 MiB a query reads.
    const aliases = Array.from({ length: 11 }, (_, i) => `${i}`.padEnd(80 * 1024, 'x'));
    const ids: Id<'waterBodies'>[] = [];
    for (let i = 0; i < PARKED_LISTED; i++) {
      const id = await seedBody(t, `Heavy ${i}`);
      await t.mutation(internal.bodyLibrary.refreshOne, { waterBodyId: id, now: T0 - DAY });
      await t.run(async (ctx) => {
        const row = await ctx.db
          .query('bodyLibraryRows')
          .withIndex('by_body', (q) => q.eq('waterBodyId', id).eq('scope', SCOPE_ALL))
          .first();
        if (row !== null) await ctx.db.patch(row._id, { aliases });
      });
      ids.push(id);
    }
    await queue(
      t,
      ids.map((id, i) => ({
        waterBodyId: id,
        queuedAt: T0 - DAY,
        attempts: MAX_REFRESH_ATTEMPTS,
        parkedAt: T0 - DAY + i,
      })),
    );
    const as = await admin(t);
    const out = await as.query(api.machineryLists.parked, { now: T0 });
    // The count is the queue's own, exact; the list is shorter, and never says *Not listed yet*.
    expect(out.count).toEqual({ count: PARKED_LISTED, capped: false });
    expect(out.rows.length).toBeGreaterThanOrEqual(1);
    expect(out.rows.length).toBeLessThan(PARKED_LISTED);
    expect(out.rows.every((r) => r.name?.startsWith('Heavy '))).toBe(true);
  }, 60_000);

  test(`lists at most ${PARKED_LISTED}, and says there are more`, async () => {
    const t = harness();
    const id = await seedBody(t, 'Many');
    await queue(
      t,
      Array.from({ length: PARKED_LISTED + 3 }, (_, i) => ({
        waterBodyId: id,
        queuedAt: T0 - DAY,
        attempts: MAX_REFRESH_ATTEMPTS,
        parkedAt: T0 - DAY + i,
      })),
    );
    const as = await admin(t);
    const out = await as.query(api.machineryLists.parked, { now: T0 });
    expect(out.count).toEqual({ count: PARKED_LISTED, capped: true });
    expect(out.rows).toHaveLength(PARKED_LISTED);
    expect(out.rows[0]?.parkedAt).toBe(T0 - DAY);
  });
});

// ─── the reports ────────────────────────────────────────────────────────────────────────────────

describe('the Lists crons’ reports', () => {
  test('a run exactly when a changed count is above zero; the drain’s queue left is never work', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...LISTS_JOBS),
        fc.dictionary(
          fc.constantFrom(
            'refreshed',
            'failed',
            'parked',
            'waiting',
            'closed',
            'checked',
            'decidedChecked',
            'fixed',
            'skipped',
            'retried',
            'freed',
            'lapped',
            ...CORPUS_DRIFT_KEYS,
          ),
          fc.nat(50),
        ),
        (job, counts) => {
          const spec = LISTS_COUNTS[job];
          const report = cronReportOf(spec, counts);
          const changed = spec.changed.some((k) => (counts[k] ?? 0) > 0);
          // Every kept count is a spec key; `worked` is core's rule, and the founder's.
          return (
            report.worked === changed &&
            report.worked === changedSomething(spec, report.counts ?? {}) &&
            Object.keys(report.counts ?? {}).every((k) => spec.keys.includes(k)) &&
            !spec.changed.includes('waiting') &&
            !spec.changed.includes('checked') &&
            !spec.changed.includes('retried')
          );
        },
      ),
    );
  });

  test('the drift repairs count a fix only when a row changed', () => {
    for (const job of [
      'repair bodies library drift',
      'repair inbox items drift',
      'repair corpus tasks drift',
    ] as const) {
      expect(cronReportOf(LISTS_COUNTS[job], { checked: 10, lapped: 25 }).worked).toBe(false);
      expect(cronReportOf(LISTS_COUNTS[job], { checked: 10, fixed: 1 }).worked).toBe(true);
    }
  });

  test('the drain’s tick that found the queue empty is quiet, and reads no waiting count', async () => {
    const t = harness();
    expect(await t.mutation(internal.bodyLibrary.drainQueue, {})).toEqual({
      refreshed: 0,
      failed: 0,
      parked: 0,
      more: false,
      cronReport: { worked: false, counts: { refreshed: 0, failed: 0, parked: 0, waiting: 0 } },
    });
  });

  test('the drain reports the bodies still waiting after its batch', async () => {
    const t = harness();
    const ids: Id<'waterBodies'>[] = [];
    for (let i = 0; i < 12; i++) ids.push(await seedBody(t, `Lake ${i}`));
    await queue(
      t,
      ids.map((waterBodyId, i) => ({ waterBodyId, queuedAt: T0 - (20 - i) * MINUTE })),
    );
    const out = await t.mutation(internal.bodyLibrary.drainQueue, {});
    expect(out.cronReport).toEqual({
      worked: true,
      counts: { refreshed: 10, failed: 0, parked: 0, waiting: 2 },
    });
  });
});
