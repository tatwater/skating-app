import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  edit,
  favorite,
  HOUR,
  harness,
  NOW,
  OFF_ICE,
  type Person,
  pinArgs,
  post,
  seedLake,
  seedPerson,
  type T,
} from '../test/accidentFixtures';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { reportRedaction } from './lib/contentPurge';

/**
 * **How everyone is after an accident is its author's and staff's to read, and nobody else's** (D503),
 * until a moderator shows it, and then only on the report.
 *
 * The first test asks every public query the deployment has, as people who are neither, with arguments
 * built from its own validator and pointed at a report whose answer is the worst one. Nothing they get back
 * may hold it. A query added tomorrow is asked too, so one that hands out a report's row fails here.
 */

const modules = import.meta.glob('./**/*.*s');

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

type Validator =
  | { type: 'object'; value: Record<string, { fieldType: Validator; optional: boolean }> }
  | { type: 'union'; value: Validator[] }
  | { type: 'array'; value: Validator }
  | { type: 'id'; tableName: string }
  | { type: 'literal'; value: unknown }
  | { type: 'string' | 'number' | 'boolean' | 'null' | 'any' | 'bigint' | 'bytes' | 'record' };

/** What each kind of argument is given: ids that lead to the accident, and words that find it. */
interface Pool {
  ids: Record<string, string>;
  words: Record<string, string>;
  /** Fill the optional arguments too, where one could lead to a report. */
  optional: boolean;
}

function argFor(v: Validator, name: string, pool: Pool): unknown {
  switch (v.type) {
    case 'object': {
      const out: Record<string, unknown> = {};
      for (const [key, field] of Object.entries(v.value)) {
        if (field.optional && !(pool.optional && leads(field.fieldType, key, pool))) continue;
        out[key] = argFor(field.fieldType, key, pool);
      }
      return out;
    }
    case 'union': {
      const nothing = v.value.find((m) => m.type === 'null');
      if (nothing) return null;
      const report = v.value.find((m) => m.type === 'literal' && m.value === 'report');
      return argFor(report ?? (v.value[0] as Validator), name, pool);
    }
    case 'array':
      return [argFor(v.value, name, pool)];
    case 'id':
      return pool.ids[v.tableName] ?? `no row in ${v.tableName}`;
    case 'literal':
      return v.value;
    case 'number':
      return NUMBERS[name] ?? NOW;
    case 'boolean':
      return true;
    case 'null':
      return null;
    default:
      return pool.words[name] ?? 'Example';
  }
}
/** Every other number is a time. */
const NUMBERS: Record<string, number> = {
  numItems: 10,
  limit: 10,
  zoom: 12,
  minLat: 0,
  minLng: 0,
  maxLat: 1,
  maxLng: 1,
};
const leads = (v: Validator, name: string, pool: Pool) =>
  (v.type === 'id' && pool.ids[v.tableName] !== undefined) || pool.words[name] !== undefined;

/** Every public query, by `module.name`, with its arguments' validator. */
async function publicQueries() {
  const out: { name: string; fn: unknown; args: Validator }[] = [];
  for (const [path, load] of Object.entries(modules)) {
    if (/_generated|\.test\.|\.testing\./.test(path)) continue;
    const mod = (await load()) as Record<
      string,
      { isQuery?: boolean; isPublic?: boolean; exportArgs?: () => string } | undefined
    >;
    const file = path.slice(2).replace(/\.ts$/, '');
    for (const [name, fn] of Object.entries(mod)) {
      if (fn?.isQuery !== true || fn.isPublic !== true || !fn.exportArgs) continue;
      const ref = file
        .split('/')
        .concat(name)
        .reduce((at: unknown, key) => (at as Record<string, unknown>)[key], api);
      out.push({ name: `${file}.${name}`, fn: ref, args: JSON.parse(fn.exportArgs()) });
    }
  }
  return out;
}

/** The answer, or a stamp that says who was told about it, anywhere in what a query returned. */
const SECRETS = /"serious"|badly hurt|accidentAlert|accidentStaffMailed|"outcome":"(okay|hurt)"/;

type Ask = (fn: unknown, args: unknown) => Promise<unknown>;

/** Ask all of them as `who`. Answers what each gave, and the ones that gave the secret away. */
async function askAll(who: { query: T['query'] }, pool: Omit<Pool, 'optional'>) {
  const answered = new Map<string, string>();
  const told = new Set<string>();
  for (const { name, fn, args } of await publicQueries()) {
    for (const optional of [false, true]) {
      try {
        const given = argFor(args, '', { ...pool, optional });
        const got = JSON.stringify(await (who.query as Ask)(fn, given));
        answered.set(name, (answered.get(name) ?? '') + (got ?? ''));
        if (SECRETS.test(got ?? '')) told.add(name);
      } catch {
        // Refused, or asked for something this world doesn't have: nothing was handed over.
      }
    }
  }
  return { answered, told: [...told].sort() };
}

/** A serious accident, edited since, pinned, talked about, flagged and told to the people around it. */
async function world() {
  const t = harness();
  const lake = await seedLake(t);
  const author = await seedPerson(t, 'Pat');
  const stranger = await seedPerson(t, 'stranger', { nearbyReportDigest: true });
  const blocker = await seedPerson(t, 'blocker');
  const mod = await seedPerson(t, 'mod', {}, { role: 'moderator' });
  for (const p of [stranger, blocker]) await favorite(p, lake);
  await blocker.as.mutation(api.blocks.block, { targetUserId: author.id });
  const accident = {
    who: ['companion'],
    at: OFF_ICE - HOUR,
    outcome: 'serious',
    whyNote: 'Example: snow over a thin spot.',
    rescue: 'The Example Town crew.',
  };
  const reportId = await post(author, lake, {
    accident,
    notes: 'Example of a day out.',
    hazards: [pinArgs({ wentThroughAt: OFF_ICE })],
  });
  await edit(author, reportId, { accident, notes: 'Example of a day out, corrected.' });
  const commentId = await stranger.as.mutation(api.comments.create, {
    reportId,
    body: 'Glad to hear from you.',
  } as never);
  await stranger.as.mutation(api.contentFlags.flag, {
    // On its comment: a flag on the report itself would take it off the reads this has to reach.
    targetType: 'comment',
    targetId: commentId,
    reason: 'other',
    note: 'Example.',
  } as never);
  await t.run(async (ctx) => {
    await ctx.db.patch(reportId, { accidentAlertedAt: NOW });
    await ctx.db.insert('notifications', {
      userId: stranger.id,
      type: 'accident_report',
      payload: { waterBodyId: lake, reportId },
      createdAt: NOW,
    } as never);
  });
  const ids: Record<string, string> = {};
  await t.run(async (ctx) => {
    for (const table of [
      'posts',
      'hazards',
      'comments',
      'contentFlags',
      'contentRevisions',
      'notifications',
      'photos',
    ] as const) {
      const row = await ctx.db.query(table).first();
      if (row) ids[table] = row._id;
    }
  });
  const pool = {
    ids: { ...ids, reports: reportId, waterBodies: lake, profiles: author.id },
    words: {
      knows: 'accident_report',
      targetId: reportId,
      username: 'pat',
      handle: 'pat',
      // The reads a link opens take their id as a string, so it's given by name.
      reportId,
      waterBodyId: lake,
      ...(ids.hazards !== undefined ? { hazardId: ids.hazards } : {}),
      id: reportId,
    },
  };
  return { t, lake, author, stranger, blocker, mod, reportId, pool };
}

describe('how everyone is', () => {
  test('is in nothing any public query gives a reader, a blocker, a newcomer or a visitor', async () => {
    const { t, stranger, blocker, pool, reportId } = await world();
    const viewers: [string, { query: T['query'] }][] = [
      ['a reader', stranger.as],
      ['someone who blocked the author', blocker.as],
      ['someone with no profile yet', t.withIdentity({ subject: 'newcomer' })],
      ['a visitor', t],
    ];
    for (const [who, as] of viewers) {
      const { answered, told } = await askAll(as, pool);
      expect(told, who).toEqual([]);
      expect(answered.size, who).toBeGreaterThan(50);
      if (as !== stranger.as) continue;
      // The walk is worth nothing unless these were asked rightly: each did hand over the report.
      for (const name of [
        'accidents.forBody',
        'hazards.get',
        'hazards.listForBody',
        'notifications.list',
        'accidents.strip',
        'posts.listFeed',
        'posts.searchFeed',
        'reports.get',
        'reports.listByWaterBody',
        'reports.listCardsByWaterBody',
        'reports.recentCardsForBodies',
      ])
        expect(answered.get(name) ?? '', name).toContain(reportId);
    }
  }, 120_000);

  test('once a moderator shows it, is on the report’s own reads and still on nothing else', async () => {
    const { mod, stranger, pool, reportId } = await world();
    await mod.as.mutation(api.accidents.showOutcome, {
      reportId: reportId as Id<'reports'>,
      outcome: 'serious',
      reason: 'Example.',
    });
    // No card, strip, pin, bell or lake line: only the two that hand over the report's own page.
    expect((await askAll(stranger.as, pool)).told).toEqual([
      'reports.get',
      'reports.listByWaterBody',
    ]);
  }, 120_000);

  test('is the author’s and staff’s to read, in the report and its record', async () => {
    const { author, mod, pool } = await world();
    // Each named, so another that gives it to either is a decision and not an accident.
    expect((await askAll(author.as, pool)).told).toEqual([
      'reports.get',
      'reports.listByWaterBody',
    ]);
    expect((await askAll(mod.as, pool)).told).toEqual([
      'accidents.forStaff',
      'contentRecord.item',
      'contentRevisions.listForTarget',
      'reports.get',
      'reports.listByWaterBody',
    ]);
  }, 120_000);

  test('goes in the author’s own copy of their data, and in nobody else’s', async () => {
    const { t, author, stranger } = await world();
    const copyOf = async (person: Person) =>
      JSON.stringify(await t.query(internal.dataExport.collect, { userId: person.id }));
    expect(await copyOf(author)).toContain('"outcome":"serious"');
    expect(await copyOf(stranger)).not.toMatch(SECRETS);
  });

  test('is cleared of its prose when the author leaves, and keeps what was picked', async () => {
    const { t, reportId } = await world();
    const report = await t.run((ctx) => ctx.db.get(reportId));
    if (!report) throw new Error('report vanished');
    expect(reportRedaction(report)).toMatchObject({
      accident: { who: ['companion'], at: OFF_ICE - HOUR, outcome: 'serious' },
    });
    const { notes: _gone, ...rest } = report;
    const bare = { ...rest, accident: { who: ['me' as const], whyWeak: ['current' as const] } };
    expect(reportRedaction(bare)).toBeNull();
    const helped = { ...bare.accident, rescue: { text: 'A crew.', updatedAt: NOW } };
    expect(reportRedaction({ ...bare, accident: helped })?.accident).toEqual(bare.accident);
  });

  test('the rest of the section reads as it was written', async () => {
    const { stranger, reportId } = await world();
    const report = await stranger.as.query(api.reports.get, {
      reportId: reportId as Id<'reports'>,
    });
    expect(report?.accident).toEqual({
      who: ['companion'],
      at: OFF_ICE - HOUR,
      whyNote: 'Example: snow over a thin spot.',
      rescue: { text: 'The Example Town crew.', updatedAt: expect.any(Number) },
    });
  });
});
