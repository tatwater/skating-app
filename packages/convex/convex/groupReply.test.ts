/**
 * **The group reply address** (B08-3b; D460): it starts as the sign-in address, stored as nothing;
 * a change is checked (one address), held pending, and stored only once Clerk says the skater
 * confirmed it by code and it is no other account's; the sign-in address puts it back. Clerk's user read is
 * stubbed; nothing else is reached.
 */

import { ACCOUNT_CLAIM, GROUP_REPLY_WORDS, isGroupReplyRefusal } from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api } from './_generated/api';
import { GROUP_REPLY_PENDING_MS } from './lib/authEmail';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const NOW = Date.parse('2026-12-16T17:00:00Z');
let verified: Record<string, boolean> = {};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  verified = {};
  vi.stubEnv('CLERK_SECRET_KEY', 'sk_test_fake');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.startsWith('https://api.clerk.com/v1/users/')) {
        return Response.json({
          email_addresses: Object.entries(verified).map(([email_address, ok]) => ({
            email_address,
            verification: { status: ok ? 'verified' : 'unverified' },
          })),
        });
      }
      throw new Error(`unexpected fetch: ${url}`);
    }),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function profileRow(subject: string, email: string) {
  return {
    clerkUserId: subject,
    displayName: subject,
    username: subject,
    email,
    emailKey: email,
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
    role: 'member' as const,
    status: 'active' as const,
    createdAt: NOW,
  };
}

async function world() {
  const t = convexTest(schema, modules);
  const patId = await t.run((ctx) =>
    ctx.db.insert('profiles', profileRow('user_pat', 'pat@example.test')),
  );
  await t.run((ctx) => ctx.db.insert('profiles', profileRow('user_sam', 'sam@example.test')));
  const pat = t.withIdentity({ subject: 'user_pat' });
  const profile = () => t.run((ctx) => ctx.db.get(patId));
  return { t, pat, profile };
}

describe('the group reply address', () => {
  test('starts as the sign-in address, stored as nothing', async () => {
    const w = await world();
    expect(await w.pat.query(api.groupReply.current, {})).toEqual({
      address: 'pat@example.test',
      chosen: false,
      sharing: false,
    });
    vi.stubEnv('GROUP_MEMBER_EMAIL', 'groups@post.example.test');
    expect(await w.pat.query(api.groupReply.current, {})).toMatchObject({ sharing: true });
    vi.stubEnv('GROUP_MEMBER_EMAIL', '');
    expect((await w.profile())?.groupReplyEmail).toBeUndefined();
    expect(await w.t.query(api.groupReply.current, {})).toBeNull();
  });

  test('a change is stored only once Clerk says it was confirmed', async () => {
    const w = await world();
    expect(
      await w.pat.mutation(api.groupReply.begin, { address: ' Pat.Groups@Example.test ' }),
    ).toEqual({
      kind: 'pending',
      address: 'pat.groups@example.test',
    });
    expect(await w.profile()).toMatchObject({ groupReplyPendingEmail: 'pat.groups@example.test' });
    expect(((await w.profile())?.groupReplyPendingAt ?? 0) - NOW).toBeLessThan(1_000);
    verified = { 'pat.groups@example.test': false };
    await expect(w.pat.action(api.groupReply.confirm, {})).rejects.toThrow(
      GROUP_REPLY_WORDS.notConfirmed,
    );
    expect((await w.profile())?.groupReplyEmail).toBeUndefined();
    verified = { 'pat.groups@example.test': true };
    expect(await w.pat.action(api.groupReply.confirm, {})).toEqual({
      address: 'pat.groups@example.test',
    });
    expect(await w.profile()).toMatchObject({ groupReplyEmail: 'pat.groups@example.test' });
    expect((await w.profile())?.groupReplyPendingEmail).toBeUndefined();
    expect(await w.pat.query(api.groupReply.current, {})).toEqual({
      address: 'pat.groups@example.test',
      chosen: true,
      sharing: false,
    });
    // A second confirm has nothing pending.
    await expect(w.pat.action(api.groupReply.confirm, {})).rejects.toThrow(
      GROUP_REPLY_WORDS.noPending,
    );
  });

  test('each try asks Clerk, so the day’s tries are limited; a try with nothing pending is free (B07-2)', async () => {
    const w = await world();
    // Nothing pending: refused before the limit, and nothing counted.
    await expect(w.pat.action(api.groupReply.confirm, {})).rejects.toThrow(
      GROUP_REPLY_WORDS.noPending,
    );
    expect(await w.t.run((ctx) => ctx.db.query('personLimits').collect())).toEqual([]);
    await w.pat.mutation(api.groupReply.begin, { address: 'pat.groups@example.test' });
    verified = { 'pat.groups@example.test': false };
    for (let i = 0; i < 20; i++) {
      await expect(w.pat.action(api.groupReply.confirm, {})).rejects.toThrow(
        GROUP_REPLY_WORDS.notConfirmed,
      );
    }
    const asked = vi.mocked(fetch).mock.calls.length;
    verified = { 'pat.groups@example.test': true };
    await expect(w.pat.action(api.groupReply.confirm, {})).rejects.toMatchObject({
      data: { code: 'rate_limited', limit: 'groupReplyConfirm' },
    });
    expect(vi.mocked(fetch).mock.calls.length).toBe(asked);
    expect((await w.profile())?.groupReplyEmail).toBeUndefined();
  });

  test('a pending change goes stale', async () => {
    const w = await world();
    await w.pat.mutation(api.groupReply.begin, { address: 'pat.groups@example.test' });
    verified = { 'pat.groups@example.test': true };
    vi.setSystemTime(NOW + GROUP_REPLY_PENDING_MS + 60_000);
    await expect(w.pat.action(api.groupReply.confirm, {})).rejects.toThrow(
      GROUP_REPLY_WORDS.noPending,
    );
  });

  test('refuses what isn’t one address, and another account’s', async () => {
    const w = await world();
    await expect(
      w.pat.mutation(api.groupReply.begin, { address: 'not an address' }),
    ).rejects.toThrow(GROUP_REPLY_WORDS.invalid);
    await expect(
      w.pat.mutation(api.groupReply.begin, { address: 'a@example.test, b@example.test' }),
    ).rejects.toThrow(GROUP_REPLY_WORDS.invalid);
    await expect(w.t.action(api.groupReply.confirm, {})).rejects.toThrow('Not authenticated');
  });

  test('begins with another account’s address exactly as with a free one, so it can’t be asked who has an account (D475)', async () => {
    const w = await world();
    const taken = await w.pat.mutation(api.groupReply.begin, { address: 'SAM@example.test' });
    const takenRow = await w.profile();
    const free = await w.pat.mutation(api.groupReply.begin, { address: 'nobody@example.test' });
    expect(taken).toEqual({ kind: 'pending', address: 'sam@example.test' });
    expect(free).toEqual({ kind: 'pending', address: 'nobody@example.test' });
    expect(Object.keys(taken)).toEqual(Object.keys(free));
    expect(takenRow).toMatchObject({ groupReplyPendingEmail: 'sam@example.test' });
  });

  test('says whose an address is only in the words for after a right code (D475)', () => {
    for (const [key, words] of Object.entries(GROUP_REPLY_WORDS)) {
      if (key === 'taken') expect(words).toMatch(ACCOUNT_CLAIM);
      else expect(words, key).not.toMatch(ACCOUNT_CLAIM);
    }
  });

  test('refuses another account’s address at confirm, once a right code has proved it is theirs', async () => {
    const w = await world();
    await w.pat.mutation(api.groupReply.begin, { address: 'sam@example.test' });
    verified = { 'sam@example.test': true };
    // Thrown as its words, as every refusal here is: a page from an older build toasts them as they
    // are, and the web knows this one by them (core's `isGroupReplyRefusal`).
    const refusal = await w.pat.action(api.groupReply.confirm, {}).catch((e: unknown) => e);
    expect(refusal).toMatchObject({ data: GROUP_REPLY_WORDS.taken });
    expect(isGroupReplyRefusal(refusal, 'taken')).toBe(true);
    const row = await w.profile();
    expect(row?.groupReplyEmail).toBeUndefined();
    expect(row?.groupReplyPendingEmail).toBeUndefined();
  });

  test('limits the changes started in a day; one that goes back to the sign-in address, or is refused, is free', async () => {
    const w = await world();
    await expect(
      w.pat.mutation(api.groupReply.begin, { address: 'not an address' }),
    ).rejects.toThrow(GROUP_REPLY_WORDS.invalid);
    await w.pat.mutation(api.groupReply.begin, { address: 'pat@example.test' });
    expect(await w.t.run((ctx) => ctx.db.query('personLimits').collect())).toEqual([]);
    for (let i = 0; i < 20; i++) {
      await w.pat.mutation(api.groupReply.begin, { address: `pat.${i}@example.test` });
    }
    await expect(
      w.pat.mutation(api.groupReply.begin, { address: 'sam@example.test' }),
    ).rejects.toMatchObject({ data: { code: 'rate_limited', limit: 'groupReplyBegin' } });
    expect((await w.profile())?.groupReplyPendingEmail).toBe('pat.19@example.test');
  });

  test('the sign-in address, or "use my sign-in address", puts it back', async () => {
    const w = await world();
    await w.t.run(async (ctx) => {
      const [p] = await ctx.db.query('profiles').collect();
      if (p) await ctx.db.patch(p._id, { groupReplyEmail: 'pat.groups@example.test' });
    });
    expect(await w.pat.mutation(api.groupReply.begin, { address: 'PAT@example.test' })).toEqual({
      kind: 'signIn',
    });
    expect((await w.profile())?.groupReplyEmail).toBeUndefined();
    await w.t.run(async (ctx) => {
      const [p] = await ctx.db.query('profiles').collect();
      if (p) await ctx.db.patch(p._id, { groupReplyEmail: 'pat.groups@example.test' });
    });
    await w.pat.mutation(api.groupReply.useSignIn, {});
    expect((await w.profile())?.groupReplyEmail).toBeUndefined();
  });
});
