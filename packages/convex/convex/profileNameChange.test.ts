/**
 * **A name changed on request** (`profileNameChange.changeName`, D476): the three fields by
 * onboarding's rule, the People row and the search with them, one audit row that names neither
 * name, then Clerk's first and last name, its answer in the result; refused for an account that is
 * leaving or gone and for a named staffer who can't. A staffer's own name may be changed.
 */

import { DELETED_DISPLAY_NAME, NAME_REFUSAL_MESSAGES } from '@skating/core';
import { ConvexError } from 'convex/values';
import { convexTest } from 'convex-test';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { accountDecisionWords } from './dataExport';
import { NOTIFICATION_PREF_DEFAULTS } from './lib/enums';
import { refreshPersonRow } from './lib/peopleRows';
import { CHANGE_NAME_REASON, CHANGE_NAME_REFUSALS } from './profileNameChange';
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
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function profile(
  t: T,
  username: string,
  extra: Partial<Doc<'profiles'>> = {},
): Promise<Id<'profiles'>> {
  return t.run(async (ctx) => {
    const id = await ctx.db.insert('profiles', {
      clerkUserId: `user_${username}`,
      displayName: 'Kate Donovan',
      givenName: 'Kate',
      familyName: 'Donovan',
      username,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public',
      notificationPrefs: { ...NOTIFICATION_PREF_DEFAULTS },
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role: 'member',
      status: 'active',
      createdAt: T0,
      ...extra,
    });
    await refreshPersonRow(ctx, id);
    return id;
  });
}

const change = (
  t: T,
  args: Partial<Record<'username' | 'givenName' | 'familyName' | 'staff', string>>,
) =>
  t.action(internal.profileNameChange.changeName, {
    username: 'kate',
    givenName: 'Kate',
    familyName: 'Lacasse',
    staff: 'mod',
    ...args,
  });

async function refusal(promise: Promise<unknown>): Promise<unknown> {
  const err = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(ConvexError);
  return (err as ConvexError<string | Record<string, string>>).data;
}

const audits = (t: T) => t.run((ctx) => ctx.db.query('moderationActions').collect());

describe('changeName', () => {
  test('writes the three fields by the rule, moves the People row and the search, and audits no name', async () => {
    const t = harness();
    const kate = await profile(t, 'kate');
    const mod = await profile(t, 'mod', { displayName: 'Mo Staff', role: 'moderator' });
    expect(
      await change(t, { username: '@Kate', givenName: '  Mary  Ann ', familyName: 'Lacasse' }),
    ).toEqual({ changed: true, clerk: 'skipped', why: 'no_key' });

    expect(await t.run((ctx) => ctx.db.get(kate))).toMatchObject({
      displayName: 'Mary Ann Lacasse',
      givenName: 'Mary Ann',
      familyName: 'Lacasse',
    });
    const row = await t.run((ctx) =>
      ctx.db
        .query('peopleRows')
        .withIndex('by_user', (q) => q.eq('userId', kate))
        .unique(),
    );
    expect(row).toMatchObject({
      displayName: 'Mary Ann Lacasse',
      searchText: 'Mary Ann Lacasse kate',
    });
    const found = await t.run((ctx) =>
      ctx.db
        .query('profiles')
        .withSearchIndex('search_profile', (s) => s.search('displayName', 'Lacasse'))
        .collect(),
    );
    expect(found.map((p) => p._id)).toEqual([kate]);

    const [row0, ...rest] = await audits(t);
    expect(rest).toEqual([]);
    expect(row0).toMatchObject({
      actorId: mod,
      action: 'change_name',
      targetType: 'user',
      targetId: kate,
      reason: CHANGE_NAME_REASON,
    });
    expect(row0?.metadata).toBeUndefined();
    // The person's own export says so, in words that name nothing.
    expect(accountDecisionWords(row0 as Doc<'moderationActions'>)).toBe(
      'Your name was changed, as you asked',
    );
    // Neither the old name nor the new one is kept in the log.
    expect(JSON.stringify(row0)).not.toMatch(/Kate|Donovan|Mary|Lacasse/);
  });

  test('the same name again writes nothing and audits nothing', async () => {
    const t = harness();
    const kate = await profile(t, 'kate');
    await profile(t, 'mod', { displayName: 'Mo Staff', role: 'admin' });
    const before = await t.run((ctx) => ctx.db.get(kate));
    expect(await change(t, { familyName: ' Donovan ' })).toEqual({
      changed: false,
      clerk: 'skipped',
      why: 'no_key',
    });
    expect(await t.run((ctx) => ctx.db.get(kate))).toEqual(before);
    expect(await audits(t)).toEqual([]);
  });

  test('refuses a name onboarding would refuse, in the two fields’ words', async () => {
    const t = harness();
    await profile(t, 'kate');
    await profile(t, 'mod', { displayName: 'Mo Staff', role: 'moderator' });
    expect(await refusal(change(t, { familyName: '  ' }))).toEqual({
      code: 'name_invalid',
      reason: 'family_missing',
      message: NAME_REFUSAL_MESSAGES.family_missing,
    });
    expect(await refusal(change(t, { givenName: '--' }))).toMatchObject({
      reason: 'given_no_letter',
    });
    // The name a deleted account reads as is the app's, here as at onboarding.
    expect(await refusal(change(t, { givenName: 'deleted', familyName: 'Skater' }))).toEqual({
      code: 'name_invalid',
      reason: 'not_allowed',
      message: NAME_REFUSAL_MESSAGES.not_allowed,
    });
    expect(await audits(t)).toEqual([]);
  });

  test('refuses an account that is leaving, gone or emptied, and one that isn’t there', async () => {
    const t = harness();
    await profile(t, 'mod', { displayName: 'Mo Staff', role: 'moderator' });
    await profile(t, 'leaving', {
      displayName: DELETED_DISPLAY_NAME,
      deletionRequestedAt: T0 - 1000,
    });
    await profile(t, 'erasing', { status: 'deleting' });
    await profile(t, 'gone', { status: 'deleted' });
    await profile(t, 'emptied', { displayName: DELETED_DISPLAY_NAME });
    for (const username of ['leaving', 'erasing', 'gone', 'emptied']) {
      expect(await refusal(change(t, { username }))).toBe(CHANGE_NAME_REFUSALS.notLiving);
    }
    expect(await refusal(change(t, { username: 'nobody' }))).toBe(CHANGE_NAME_REFUSALS.noPerson);
    expect(await audits(t)).toEqual([]);
  });

  test('refuses a named staffer who can’t, and changes a staffer’s own name', async () => {
    const t = harness();
    await profile(t, 'kate');
    await profile(t, 'member', { displayName: 'Mem Ber' });
    await profile(t, 'banned', { displayName: 'Ban Ned', role: 'moderator', status: 'banned' });
    await profile(t, 'going', {
      displayName: 'Go Ing',
      role: 'admin',
      deletionRequestedAt: T0 - 1000,
    });
    const mod = await profile(t, 'mod', { displayName: 'Mo Staff', role: 'moderator' });
    expect(await refusal(change(t, { staff: 'nobody' }))).toBe(CHANGE_NAME_REFUSALS.noStaff);
    for (const staff of ['member', 'banned', 'going']) {
      expect(await refusal(change(t, { staff }))).toBe(CHANGE_NAME_REFUSALS.staffCannot);
    }
    expect(await audits(t)).toEqual([]);
    expect(await change(t, { username: 'mod', givenName: 'Morgan', familyName: 'Staff' })).toEqual({
      changed: true,
      clerk: 'skipped',
      why: 'no_key',
    });
    expect(await t.run((ctx) => ctx.db.get(mod))).toMatchObject({ displayName: 'Morgan Staff' });
    expect(await audits(t)).toMatchObject([{ actorId: mod, targetId: mod }]);
  });

  test('sets Clerk’s first and last name once the profile has committed', async () => {
    const t = harness();
    await profile(t, 'kate');
    await profile(t, 'mod', { displayName: 'Mo Staff', role: 'moderator' });
    vi.stubEnv('CLERK_SECRET_KEY', 'sk_test');
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await change(t, { givenName: 'Mary Ann', familyName: ' Lacasse ' })).toEqual({
      changed: true,
      clerk: 'updated',
    });
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.clerk.com/v1/users/user_kate');
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(String(init.body))).toEqual({ first_name: 'Mary Ann', last_name: 'Lacasse' });
    // Run again: the profile writes nothing, and Clerk is asked again, so a failure can be put right.
    expect(await change(t, { givenName: 'Mary Ann', familyName: 'Lacasse' })).toEqual({
      changed: false,
      clerk: 'updated',
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test('a Clerk refusal is in the result and the log by its status alone; the profile stands', async () => {
    const t = harness();
    const kate = await profile(t, 'kate');
    await profile(t, 'mod', { displayName: 'Mo Staff', role: 'moderator' });
    vi.stubEnv('CLERK_SECRET_KEY', 'sk_test');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{}', { status: 422, statusText: 'Unprocessable Entity' })),
    );
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await change(t, {})).toEqual({
      changed: true,
      clerk: 'failed',
      status: '422 Unprocessable Entity',
    });
    expect(await t.run((ctx) => ctx.db.get(kate))).toMatchObject({ displayName: 'Kate Lacasse' });
    const logged = error.mock.calls.map((c) => c.map(String).join(' ')).join('\n');
    expect(logged).toContain('422');
    expect(logged).not.toMatch(/Kate|Lacasse|user_kate/);
    error.mockRestore();
  });

  test('a fake person from the dev seed has no Clerk account to ask', async () => {
    const t = harness();
    await profile(t, 'kate', { clerkUserId: 'seed_inbox_kate' });
    await profile(t, 'mod', { displayName: 'Mo Staff', role: 'moderator' });
    vi.stubEnv('CLERK_SECRET_KEY', 'sk_test');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    expect(await change(t, {})).toEqual({ changed: true, clerk: 'skipped', why: 'seed' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
