/**
 * **The name's two parts, backfilled** (`profileNameBackfill`, D476): every living profile with no
 * given name gets its parts from its display name cut at the last space; a one-word name gets a given
 * name only; a profile being deleted or gone is left; a profile with a given name is left; nothing
 * else on the row is written; it pages and reschedules itself past one page; a re-run writes nothing.
 */

import { DELETED_DISPLAY_NAME } from '@skating/core';
import { getDocumentSize } from 'convex/values';
import { convexTest } from 'convex-test';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { NOTIFICATION_PREF_DEFAULTS } from './lib/enums';
import { legacyNameParts } from './lib/profileName';
import { DOC_MAX } from './lib/readBudget';
import { PAGE_ROWS, rowState } from './profileNameBackfill';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const T0 = Date.UTC(2026, 11, 19, 15, 0, 0);

function harness() {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  return convexTest(schema, modules);
}
type T = ReturnType<typeof harness>;

afterEach(() => {
  vi.useRealTimers();
});

let seq = 0;
async function profile(t: T, extra: Partial<Doc<'profiles'>> = {}): Promise<Id<'profiles'>> {
  seq++;
  return t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: `user_${seq}`,
      displayName: `Person Number${seq}`,
      username: `person${seq}`,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public',
      notificationPrefs: { ...NOTIFICATION_PREF_DEFAULTS },
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role: 'member',
      status: 'active',
      createdAt: T0,
      clerkUpdatedAt: T0 - 1000,
      ...extra,
    }),
  );
}

const get = (t: T, id: Id<'profiles'>) => t.run((ctx) => ctx.db.get(id));

async function runToEnd(t: T, pageSize?: number) {
  const first = await t.mutation(internal.profileNameBackfill.backfill, {
    ...(pageSize !== undefined ? { pageSize } : {}),
  });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  return first;
}

describe('legacyNameParts', () => {
  const row = (displayName: string, extra: Partial<Doc<'profiles'>> = {}) => ({
    displayName,
    status: 'active' as const,
    ...extra,
  });

  test('cuts at the last space, and gives a one-word name a given name only', () => {
    expect(legacyNameParts(row('Kate Donovan'))).toEqual({
      givenName: 'Kate',
      familyName: 'Donovan',
    });
    expect(legacyNameParts(row('Mary Ann Smith'))).toEqual({
      givenName: 'Mary Ann',
      familyName: 'Smith',
    });
    expect(legacyNameParts(row('Kate'))).toEqual({ givenName: 'Kate' });
    // The split reads core's whitespace, so a next-line control (U+0085) parts words as a space.
    expect(legacyNameParts(row('Mary\u0085Ann'))).toEqual({ givenName: 'Mary', familyName: 'Ann' });
  });

  test('keeps what the split gives, not held to the rule: a part with no letter stays', () => {
    expect(legacyNameParts(row('- Smith'))).toEqual({ givenName: '-', familyName: 'Smith' });
  });

  test('needs nothing for a row with a given name, a deletion’s name, a gone row, or no name', () => {
    expect(legacyNameParts(row('Kate Donovan', { givenName: 'Kate' }))).toBeNull();
    expect(legacyNameParts(row(DELETED_DISPLAY_NAME))).toBeNull();
    expect(legacyNameParts(row('Kate Donovan', { status: 'deleted' }))).toBeNull();
    expect(legacyNameParts(row('   '))).toBeNull();
  });
});

describe('the backfill', () => {
  test('splits each living name, leaves the rest, writes nothing else, and counts', async () => {
    const t = harness();
    const two = await profile(t, { displayName: 'Kate Donovan' });
    const three = await profile(t, { displayName: 'Mary Ann Smith' });
    const one = await profile(t, { displayName: 'Kate' });
    const ghost = await profile(t, {
      displayName: DELETED_DISPLAY_NAME,
      deletionRequestedAt: T0 - 1000,
    });
    const gone = await profile(t, { displayName: DELETED_DISPLAY_NAME, status: 'deleted' });
    const done = await profile(t, {
      displayName: 'Ada Lovelace',
      givenName: 'Ada',
      familyName: 'Lovelace',
    });
    const before = new Map(
      await Promise.all(
        [two, three, one, ghost, gone, done].map(async (id) => [id, await get(t, id)] as const),
      ),
    );
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await runToEnd(t, 2);

    expect(await get(t, two)).toMatchObject({ givenName: 'Kate', familyName: 'Donovan' });
    expect(await get(t, three)).toMatchObject({ givenName: 'Mary Ann', familyName: 'Smith' });
    expect(await get(t, one)).toMatchObject({ givenName: 'Kate' });
    expect(await get(t, one)).not.toHaveProperty('familyName');
    // Left as they were, to the field.
    for (const id of [ghost, gone, done]) expect(await get(t, id)).toEqual(before.get(id));
    // Only the two parts are written: the name every reader shows, the Clerk stamp and the rest stay.
    for (const id of [two, three, one]) {
      const { givenName: _g, familyName: _f, ...rest } = (await get(t, id)) as Doc<'profiles'>;
      expect(rest).toEqual(before.get(id));
    }
    const lines = log.mock.calls
      .map((c) => String(c[0]))
      .filter((l) => l.startsWith('profileNameBackfill'));
    expect(lines).toEqual([
      'profileNameBackfill: done — 3 pages, 6 profiles, 2 split, 1 one-word, 0 too large to patch',
    ]);
    // Numbers only: never a name.
    expect(lines.join('')).not.toMatch(/Kate|Mary|Ada/);
    log.mockRestore();
  });

  test('a re-run writes nothing', async () => {
    const t = harness();
    const id = await profile(t, { displayName: 'Kate Donovan' });
    await runToEnd(t);
    const first = await get(t, id);
    const again = await runToEnd(t);
    expect(again.totals).toMatchObject({ split: 0, oneWord: 0 });
    expect(await get(t, id)).toEqual(first);
  });

  test('the default page carries a run past one page', async () => {
    const t = harness();
    const ids: Id<'profiles'>[] = [];
    for (let i = 0; i < PAGE_ROWS + 3; i++) ids.push(await profile(t));
    const first = await runToEnd(t);
    expect(first).toMatchObject({ scanned: PAGE_ROWS, isDone: false });
    for (const id of [ids[0], ids.at(-1)] as Id<'profiles'>[]) {
      expect((await get(t, id))?.familyName).toMatch(/^Number\d+$/);
    }
    const rows = await t.run((ctx) => ctx.db.query('profiles').collect());
    expect(rows.every((r) => r.givenName === 'Person')).toBe(true);
  });

  test('a row the parts would push past the document limit is left, and counted', async () => {
    const t = harness();
    const big = await profile(t, { displayName: 'Big Row', bio: '' });
    const small = await profile(t, { displayName: 'Small Row' });
    const row = (await get(t, big)) as Doc<'profiles'>;
    const { _id, _creationTime, ...fields } = row;
    // A bio that brings the row to a few bytes under the limit: no room for the two parts.
    await t.run((ctx) =>
      ctx.db.patch(big, { bio: 'x'.repeat(DOC_MAX - getDocumentSize(fields) - 8) }),
    );
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await runToEnd(t);
    expect(log.mock.calls.map((c) => String(c[0])).join('\n')).toContain('1 too large to patch');
    log.mockRestore();
    expect(await get(t, big)).not.toHaveProperty('givenName');
    expect(await get(t, small)).toMatchObject({ givenName: 'Small', familyName: 'Row' });
  });

  test('a page size is clamped to the page’s rows', async () => {
    const t = harness();
    await profile(t);
    await profile(t);
    const zero = await t.mutation(internal.profileNameBackfill.backfill, { pageSize: 0 });
    expect(zero.scanned).toBe(1);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
  });
});

describe('the check after the run', () => {
  const count = (t: T, pageSize?: number) =>
    t.action(internal.profileNameBackfill.countUnfinished, {
      ...(pageSize !== undefined ? { pageSize } : {}),
    });

  test('counts the living profiles still lacking a given name, page by page, until the run ends', async () => {
    const t = harness();
    await profile(t, { displayName: 'Kate Donovan' });
    await profile(t, { displayName: 'Kate' });
    await profile(t, { displayName: '- Smith' });
    await profile(t, { displayName: DELETED_DISPLAY_NAME, deletionRequestedAt: T0 - 1000 });
    await profile(t, { displayName: DELETED_DISPLAY_NAME, status: 'deleted' });
    await profile(t, { displayName: 'Ada Lovelace', givenName: 'Ada', familyName: 'Lovelace' });
    // No name to cut a given name from: never finished, and counted apart.
    await profile(t, { displayName: '  ' });
    expect(await count(t, 2)).toEqual({
      pages: 4,
      scanned: 7,
      unfinished: 3,
      tooLarge: 0,
      nameless: 1,
    });
    await runToEnd(t, 2);
    expect(await count(t)).toEqual({
      pages: 1,
      scanned: 7,
      unfinished: 0,
      tooLarge: 0,
      nameless: 1,
    });
  });

  test('a row the parts can’t fit is too large, not unfinished', async () => {
    const t = harness();
    const big = await profile(t, { displayName: 'Big Row', bio: '' });
    const { _id, _creationTime, ...fields } = (await get(t, big)) as Doc<'profiles'>;
    await t.run((ctx) =>
      ctx.db.patch(big, { bio: 'x'.repeat(DOC_MAX - getDocumentSize(fields) - 8) }),
    );
    const row = (await get(t, big)) as Doc<'profiles'>;
    expect(rowState(row)).toBe('tooLarge');
    expect(await count(t)).toMatchObject({ unfinished: 0, tooLarge: 1 });
    expect(rowState({ ...row, bio: '' })).toBe('unfinished');
    expect(rowState({ ...row, givenName: 'Big' })).toBe('done');
  });
});
