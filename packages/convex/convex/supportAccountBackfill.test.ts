/**
 * **The support match's backfill on `profiles`** (`supportAccountBackfill`, B06): it keys every
 * profile with a plausible address, clears a key where none belongs, fills the new toggle, pages and
 * reschedules itself to the end, counts what it did, writes nothing on a re-run, ends right beside
 * a live write, and leaves a row the patch would push past Convex's document limit (counted). The
 * check (`countUnfinished`) walks bounded pages, counts such a row apart (`tooLarge`), and reads zero
 * after it.
 */

import { getDocumentSize } from 'convex/values';
import { convexTest } from 'convex-test';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { PREFS_OFF, prefsDrifted } from './inboxSeed';
import { NOTIFICATION_PREF_DEFAULTS } from './lib/enums';
import { DOC_MAX } from './lib/readBudget';
import { SEED_CLERK_PREFIX } from './lib/seedPeople';
import schema from './schema';
import {
  backfillPatch,
  PAGE_ROWS,
  rowState,
  WRITE_BYTES_PER_SECOND,
} from './supportAccountBackfill';

const modules = import.meta.glob('./**/*.*s');
const T0 = Date.UTC(2026, 11, 14, 15, 0, 0);

function harness() {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  return convexTest(schema, modules);
}
type T = ReturnType<typeof harness>;

afterEach(() => {
  vi.useRealTimers();
});

const { supportEmailReceived: _, ...OLD_PREFS } = NOTIFICATION_PREF_DEFAULTS;

let seq = 0;
async function profile(t: T, extra: Partial<Doc<'profiles'>> = {}): Promise<Id<'profiles'>> {
  seq++;
  return t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: `user_${seq}`,
      displayName: `Person ${seq}`,
      username: `person${seq}`,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public',
      // As every row stood before this deploy: no new toggle.
      notificationPrefs: { ...OLD_PREFS },
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role: 'member',
      status: 'active',
      createdAt: T0,
      ...extra,
    }),
  );
}

const get = (t: T, id: Id<'profiles'>) => t.run((ctx) => ctx.db.get(id));

async function runToEnd(t: T, pageSize?: number) {
  const first = await t.mutation(internal.supportAccountBackfill.backfill, {
    ...(pageSize !== undefined ? { pageSize } : {}),
  });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  return first;
}

describe('backfillPatch', () => {
  test('is null for a finished row, and names only what is missing or wrong', () => {
    const base = {
      clerkUserId: 'user_x',
      notificationPrefs: NOTIFICATION_PREF_DEFAULTS,
    } as Doc<'profiles'>;
    expect(backfillPatch(base)).toBeNull();
    expect(backfillPatch({ ...base, email: 'A@X.test', emailKey: 'a@x.test' })).toBeNull();
    expect(backfillPatch({ ...base, email: 'A@X.test' })).toEqual({ emailKey: 'a@x.test' });
    expect(backfillPatch({ ...base, email: 'A@X.test', emailKey: 'old@x.test' })).toEqual({
      emailKey: 'a@x.test',
    });
    // A key where none belongs — an empty string included — is cleared.
    expect(backfillPatch({ ...base, emailKey: '' })).toEqual({ emailKey: undefined });
    expect(backfillPatch({ ...base, email: 'junk', emailKey: 'junk' })).toEqual({
      emailKey: undefined,
    });
    expect(
      backfillPatch({
        clerkUserId: 'user_x',
        notificationPrefs: OLD_PREFS,
      } as unknown as Doc<'profiles'>),
    ).toEqual({ notificationPrefs: { ...OLD_PREFS, supportEmailReceived: true } });
    // A fake person's is filled off (D287).
    expect(
      backfillPatch({
        clerkUserId: `${SEED_CLERK_PREFIX}ada`,
        notificationPrefs: OLD_PREFS,
      } as unknown as Doc<'profiles'>),
    ).toEqual({ notificationPrefs: { ...OLD_PREFS, supportEmailReceived: false } });
  });

  test('a fake person’s toggle is filled off, so the seed’s drift check stays quiet', async () => {
    const t = harness();
    // A seeded person as `inboxSeed.ensurePeople` wrote one before the toggle existed: every other
    // toggle and both channels off.
    const { supportEmailReceived: _new, ...oldOff } = PREFS_OFF;
    const fake = await profile(t, {
      clerkUserId: `${SEED_CLERK_PREFIX}ada`,
      notificationPrefs: oldOff as Doc<'profiles'>['notificationPrefs'],
      channelPrefs: { push: false, email: false },
    });
    const real = await profile(t);
    await runToEnd(t);
    const after = (await get(t, fake)) as Doc<'profiles'>;
    expect(after.notificationPrefs.supportEmailReceived).toBe(false);
    expect(prefsDrifted(after)).toBe(false);
    // Everyone else gets the default.
    expect((await get(t, real))?.notificationPrefs.supportEmailReceived).toBe(true);
  });

  test('rowState: done with nothing to write, unfinished with a patch that fits', () => {
    const base = {
      clerkUserId: 'user_x',
      notificationPrefs: NOTIFICATION_PREF_DEFAULTS,
    } as Doc<'profiles'>;
    expect(rowState(base)).toBe('done');
    expect(rowState({ ...base, email: 'A@X.test' })).toBe('unfinished');
  });
});

describe('the backfill', () => {
  test('pages to the end, keys, clears and fills, and counts what it did', async () => {
    const t = harness();
    const mixed = await profile(t, { email: ' Sam@Example.TEST ' });
    const none = await profile(t);
    const stale = await profile(t, { email: 'new@example.test', emailKey: 'old@example.test' });
    const empty = await profile(t, { emailKey: '' });
    const junk = await profile(t, { email: 'not an address' });
    const off = await profile(t, {
      email: 'done@example.test',
      emailKey: 'done@example.test',
      notificationPrefs: { ...OLD_PREFS, supportEmailReceived: false },
    });
    // A row whose toggle is already there and whose key alone is wrong: keyed, its toggle untouched.
    const keyOnly = await profile(t, {
      email: 'Key@Example.test',
      notificationPrefs: { ...OLD_PREFS, supportEmailReceived: false },
    });
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await runToEnd(t, 2);
    expect(await get(t, keyOnly)).toMatchObject({
      emailKey: 'key@example.test',
      notificationPrefs: { supportEmailReceived: false },
    });
    expect((await get(t, mixed))?.emailKey).toBe('sam@example.test');
    expect((await get(t, none))?.emailKey).toBeUndefined();
    expect((await get(t, stale))?.emailKey).toBe('new@example.test');
    expect((await get(t, empty))?.emailKey).toBeUndefined();
    expect(await get(t, empty)).not.toHaveProperty('emailKey');
    expect((await get(t, junk))?.emailKey).toBeUndefined();
    for (const id of [mixed, none, stale, empty, junk]) {
      expect((await get(t, id))?.notificationPrefs.supportEmailReceived).toBe(true);
    }
    // A choice already made is never overwritten by the default.
    expect((await get(t, off))?.notificationPrefs.supportEmailReceived).toBe(false);
    const done = log.mock.calls
      .map((c) => String(c[0]))
      .filter((l) => l.startsWith('supportAccountBackfill'));
    expect(done).toEqual([
      'supportAccountBackfill: done — 4 pages, 7 profiles, 3 keyed, 1 keys cleared, 5 prefs filled, 0 too large to patch',
    ]);
    // Numbers only: never an address.
    expect(done.join('')).not.toMatch(/@/);
    log.mockRestore();

    const check = await t.action(internal.supportAccountBackfill.countUnfinished, { pageSize: 2 });
    expect(check).toEqual({ pages: 4, scanned: 7, unfinished: 0, tooLarge: 0 });
  });

  test('a re-run writes nothing', async () => {
    const t = harness();
    for (let i = 0; i < 5; i++) await profile(t, { email: `P${i}@Example.test` });
    await runToEnd(t, 2);
    const before = await t.run((ctx) => ctx.db.query('profiles').collect());
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await runToEnd(t, 2);
    expect(log.mock.calls.map((c) => String(c[0]))).toContain(
      'supportAccountBackfill: done — 3 pages, 5 profiles, 0 keyed, 0 keys cleared, 0 prefs filled, 0 too large to patch',
    );
    log.mockRestore();
    expect(await t.run((ctx) => ctx.db.query('profiles').collect())).toEqual(before);
  });

  test('an address changed mid-run ends right, whichever write lands last', async () => {
    const t = harness();
    const early = await profile(t, { email: 'early@example.test' });
    await profile(t, { email: 'b@example.test' });
    const late = await profile(t, { email: 'late@example.test' });
    // The first page only.
    await t.mutation(internal.supportAccountBackfill.backfill, { pageSize: 1 });
    // A writer changes both an already-finished row and one not yet reached.
    await t.mutation(internal.profiles.applyClerkMirrors, {
      clerkUserId: (await get(t, early))?.clerkUserId ?? '',
      email: 'Early.New@example.test',
    });
    await t.mutation(internal.profiles.applyClerkMirrors, {
      clerkUserId: (await get(t, late))?.clerkUserId ?? '',
      email: 'LATE.NEW@example.test',
    });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await get(t, early))?.emailKey).toBe('early.new@example.test');
    expect((await get(t, late))?.emailKey).toBe('late.new@example.test');
    expect((await t.action(internal.supportAccountBackfill.countUnfinished, {})).unfinished).toBe(
      0,
    );
  });

  test('a row the patch would push past the document limit is left, counted, and kept out of unfinished', async () => {
    const t = harness();
    const id = await profile(t, { email: 'big@example.test', bio: '' });
    const small = await profile(t, { email: 'small@example.test' });
    const row = await get(t, id);
    if (row === null) throw new Error('no row');
    const { _id, _creationTime, ...fields } = row;
    // A bio that brings the row to a few bytes under the limit: no room for the key.
    const bio = 'x'.repeat(DOC_MAX - getDocumentSize(fields) - 8);
    await t.run((ctx) => ctx.db.patch(id, { bio }));
    const updated = await get(t, id);
    if (updated === null) throw new Error('no row');
    expect(rowState(updated)).toBe('tooLarge');
    // Before the run: the small row is unfinished, the big one counted apart.
    expect(await t.action(internal.supportAccountBackfill.countUnfinished, {})).toEqual({
      pages: 1,
      scanned: 2,
      unfinished: 1,
      tooLarge: 1,
    });
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await runToEnd(t);
    expect(log.mock.calls.map((c) => String(c[0])).join('\n')).toContain('1 too large to patch');
    log.mockRestore();
    expect((await get(t, id))?.emailKey).toBeUndefined();
    expect((await get(t, small))?.emailKey).toBe('small@example.test');
    // So "finished" can read zero: the row no patch fits is counted, not waited on.
    expect(await t.action(internal.supportAccountBackfill.countUnfinished, {})).toEqual({
      pages: 1,
      scanned: 2,
      unfinished: 0,
      tooLarge: 1,
    });
  });

  test('the default page carries a run past one page, and the check walks it the same', async () => {
    const t = harness();
    await t.run(async (ctx) => {
      for (let i = 0; i < PAGE_ROWS + 10; i++) {
        await ctx.db.insert('profiles', {
          clerkUserId: `user_bulk_${i}`,
          displayName: `Bulk ${i}`,
          username: `bulk${i}`,
          ...(i % 2 === 0 ? { email: `Bulk${i}@Example.test` } : {}),
          driveTimePrefMinutes: 60,
          profileVisibility: 'public',
          notificationPrefs: { ...OLD_PREFS },
          dateOfBirth: Date.UTC(1990, 0, 1),
          reputationPoints: 0,
          role: 'member',
          status: 'active',
          createdAt: T0,
        });
      }
    });
    expect((await t.action(internal.supportAccountBackfill.countUnfinished, {})).unfinished).toBe(
      PAGE_ROWS + 10,
    );
    const first = await runToEnd(t);
    expect(first).toMatchObject({ scanned: PAGE_ROWS, isDone: false });
    expect(await t.action(internal.supportAccountBackfill.countUnfinished, {})).toEqual({
      pages: 2,
      scanned: PAGE_ROWS + 10,
      unfinished: 0,
      tooLarge: 0,
    });
  });

  test('the next page waits as long as this one’s writes take at the paced rate', async () => {
    const t = harness();
    for (let i = 0; i < 2; i++) {
      await profile(t, { email: `Heavy${i}@Example.test`, bio: 'x'.repeat(600_000) });
    }
    const out = await t.mutation(internal.supportAccountBackfill.backfill, { pageSize: 1 });
    expect(out.written).toBeGreaterThan(600_000);
    const [next] = await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect());
    const wait = Math.ceil((out.written / WRITE_BYTES_PER_SECOND) * 1000);
    expect(wait).toBeGreaterThan(250);
    expect((next?.scheduledTime ?? 0) - Date.now()).toBeGreaterThanOrEqual(wait - 5);
    expect((next?.scheduledTime ?? 0) - Date.now()).toBeLessThanOrEqual(wait + 5);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await t.action(internal.supportAccountBackfill.countUnfinished, {})).unfinished).toBe(
      0,
    );
  });

  test('a page size is clamped to the page’s rows', async () => {
    const t = harness();
    await profile(t, { email: 'a@example.test' });
    const out = await t.mutation(internal.supportAccountBackfill.backfill, {
      pageSize: PAGE_ROWS * 10,
    });
    expect(out.isDone).toBe(true);
    expect(out.totals.keyed).toBe(1);
    const zero = await t.mutation(internal.supportAccountBackfill.backfill, { pageSize: 0 });
    expect(zero.scanned).toBe(1);
  });
});
