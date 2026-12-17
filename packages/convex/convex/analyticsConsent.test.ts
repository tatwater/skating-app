/**
 * A skater's answer on usage analytics (B07-4): saved with its time and wording, a no taken from
 * anyone who still has an account, a yes from anyone not banned and not leaving, suspended included.
 */
import {
  ACCOUNT_NOT_ACTIVE_MESSAGE,
  ANALYTICS_CONSENT_VERSION,
  analyticsAllowed,
  analyticsAnswerDue,
} from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { api } from './_generated/api';
import type { Doc } from './_generated/dataModel';
import { ANALYTICS_WHILE_LEAVING, ANALYTICS_WORDS_OUTDATED } from './analyticsConsent';
import { NOTIFICATION_PREF_DEFAULTS } from './lib/enums';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const T0 = Date.UTC(2026, 11, 17, 15, 0, 0);

afterEach(() => {
  vi.useRealTimers();
});

function harness() {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  return convexTest(schema, modules);
}

async function seed(
  t: ReturnType<typeof convexTest>,
  extra: Partial<Doc<'profiles'>> = {},
  subject = 'u_skater',
) {
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: 'Skater',
      username: 'skater',
      driveTimePrefMinutes: 60,
      profileVisibility: 'public',
      notificationPrefs: { ...NOTIFICATION_PREF_DEFAULTS },
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role: 'member',
      status: 'active',
      createdAt: Date.UTC(2026, 0, 1),
      ...extra,
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

const read = (t: ReturnType<typeof convexTest>, id: Doc<'profiles'>['_id']) =>
  t.run((ctx) => ctx.db.get(id));

describe('analyticsConsent.set', () => {
  test('a yes is saved with when it was given and which wording it answered', async () => {
    const t = harness();
    const me = await seed(t);
    const res = await me.as.mutation(api.analyticsConsent.set, {
      answer: 'yes',
      version: ANALYTICS_CONSENT_VERSION,
    });
    expect(res).toEqual({ answer: 'yes', at: T0 });
    const profile = await read(t, me.id);
    expect(profile?.analyticsConsent).toEqual({
      answer: 'yes',
      at: T0,
      version: ANALYTICS_CONSENT_VERSION,
    });
    expect(profile && analyticsAllowed(profile)).toBe(true);
    expect(profile && analyticsAnswerDue(profile)).toBe(false);
  });

  test('a no replaces a yes, and turns analytics off', async () => {
    const t = harness();
    const me = await seed(t, {
      analyticsConsent: { answer: 'yes', at: T0 - 1000, version: ANALYTICS_CONSENT_VERSION },
    });
    await me.as.mutation(api.analyticsConsent.set, {
      answer: 'no',
      version: ANALYTICS_CONSENT_VERSION,
    });
    const profile = await read(t, me.id);
    expect(profile?.analyticsConsent).toEqual({
      answer: 'no',
      at: T0,
      version: ANALYTICS_CONSENT_VERSION,
    });
    expect(profile && analyticsAllowed(profile)).toBe(false);
  });

  test('an answer to older wording is refused, so nobody says yes to words they never saw', async () => {
    const t = harness();
    const me = await seed(t);
    await expect(
      me.as.mutation(api.analyticsConsent.set, { answer: 'yes', version: '2020-01-01' }),
    ).rejects.toThrow(ANALYTICS_WORDS_OUTDATED);
    expect((await read(t, me.id))?.analyticsConsent).toBeUndefined();
  });

  test('a version that names no wording Gli asked is refused, and nothing is stored', async () => {
    const t = harness();
    const me = await seed(t);
    for (const version of ['', 'anything', '9999-12-31', 'x'.repeat(5000)]) {
      for (const answer of ['yes', 'no'] as const) {
        await expect(me.as.mutation(api.analyticsConsent.set, { answer, version })).rejects.toThrow(
          ANALYTICS_WORDS_OUTDATED,
        );
      }
    }
    expect((await read(t, me.id))?.analyticsConsent).toBeUndefined();
  });

  test('signed out, neither answer is taken', async () => {
    const t = harness();
    for (const answer of ['yes', 'no'] as const) {
      await expect(
        t.mutation(api.analyticsConsent.set, { answer, version: ANALYTICS_CONSENT_VERSION }),
      ).rejects.toThrow('Not authenticated');
    }
  });

  test('a suspended account answers either way: an answer on analytics is not a contribution', async () => {
    const t = harness();
    const me = await seed(t, { status: 'suspended', suspendedUntil: T0 + 86_400_000 });
    for (const answer of ['yes', 'no'] as const) {
      await me.as.mutation(api.analyticsConsent.set, {
        answer,
        version: ANALYTICS_CONSENT_VERSION,
      });
      expect((await read(t, me.id))?.analyticsConsent?.answer).toBe(answer);
    }
  });

  test('a banned account can say no, and a yes is refused', async () => {
    const t = harness();
    const me = await seed(t, { status: 'banned' });
    await expect(
      me.as.mutation(api.analyticsConsent.set, {
        answer: 'yes',
        version: ANALYTICS_CONSENT_VERSION,
      }),
    ).rejects.toThrow(ACCOUNT_NOT_ACTIVE_MESSAGE);
    await me.as.mutation(api.analyticsConsent.set, {
      answer: 'no',
      version: ANALYTICS_CONSENT_VERSION,
    });
    expect((await read(t, me.id))?.analyticsConsent?.answer).toBe('no');
  });

  test('a no from a page with older words is still taken, and the newer words are asked again', async () => {
    const t = harness();
    const me = await seed(t, {
      analyticsConsent: { answer: 'yes', at: T0 - 1000, version: ANALYTICS_CONSENT_VERSION },
    });
    await me.as.mutation(api.analyticsConsent.set, { answer: 'no', version: '2020-01-01' });
    const profile = await read(t, me.id);
    expect(profile?.analyticsConsent).toEqual({ answer: 'no', at: T0, version: '2020-01-01' });
    expect(profile && analyticsAllowed(profile)).toBe(false);
    expect(profile && analyticsAnswerDue(profile)).toBe(true);
  });

  test('an account waiting out its deletion can say no, and a yes is refused in words', async () => {
    const t = harness();
    const me = await seed(t, { deletionRequestedAt: T0 - 1000 });
    await expect(
      me.as.mutation(api.analyticsConsent.set, {
        answer: 'yes',
        version: ANALYTICS_CONSENT_VERSION,
      }),
    ).rejects.toThrow(ANALYTICS_WHILE_LEAVING);
    await me.as.mutation(api.analyticsConsent.set, {
      answer: 'no',
      version: ANALYTICS_CONSENT_VERSION,
    });
    expect((await read(t, me.id))?.analyticsConsent?.answer).toBe('no');
  });

  test('an account being finalized takes neither answer', async () => {
    const t = harness();
    const me = await seed(t, { status: 'deleting' });
    for (const answer of ['yes', 'no'] as const) {
      await expect(
        me.as.mutation(api.analyticsConsent.set, { answer, version: ANALYTICS_CONSENT_VERSION }),
      ).rejects.toThrow(ACCOUNT_NOT_ACTIVE_MESSAGE);
    }
  });

  test('requesting deletion wipes the answer, so a cancel asks again', async () => {
    const t = harness();
    const me = await seed(t, {
      analyticsConsent: { answer: 'yes', at: T0 - 1000, version: ANALYTICS_CONSENT_VERSION },
    });
    await me.as.mutation(api.accountDeletion.requestDeletion, {});
    const profile = await read(t, me.id);
    expect(profile?.analyticsConsent).toBeUndefined();
    expect(profile && analyticsAllowed(profile)).toBe(false);
  });
});
