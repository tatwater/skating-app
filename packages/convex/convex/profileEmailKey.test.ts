/**
 * **`profiles.emailKey` follows `profiles.email` through every writer** (B06, D430): onboarding
 * (`consent.acceptTerms`, a new row and a re-introduced one), the Clerk mirror (`syncFromClerk` on
 * the token, `applyClerkMirrors` on the webhook, both through `applyClerkMirrorsTo`), the Clerk
 * lookup's cache (`notificationDelivery.cacheEmail`), and account deletion's two scrubs (the request,
 * `requestDeletion`, and the tombstone, `writeTombstone`). The inventory is
 * `packages/guards/src/profileEmailWriters.test.ts`; the property at the end runs the writers in any
 * order and holds `emailKey === profileEmailKeyOf(email)` (both absent together) after every step.
 */

import {
  DELETED_DISPLAY_NAME,
  MAX_EMAIL_ADDRESS_LENGTH,
  PRIVACY_NOTICE_SHA256,
  PRIVACY_NOTICE_VERSION,
  TERMS,
  TERMS_SHA256,
} from '@skating/core';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { NOTIFICATION_PREF_DEFAULTS } from './lib/enums';
import { profileEmailFields, profileEmailKeyOf } from './lib/profileEmail';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const T0 = Date.UTC(2026, 11, 14, 15, 0, 0);
const ADULT_DOB = Date.UTC(1990, 5, 15);

function harness() {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  return convexTest(schema, modules);
}
type T = ReturnType<typeof harness>;

beforeEach(() => {
  // What the acceptance and the finalize schedule stays offline.
  vi.stubEnv('CLERK_SECRET_KEY', '');
  vi.stubEnv('RESEND_API_KEY', '');
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

async function profile(t: T, subject: string, extra: Partial<Doc<'profiles'>> = {}) {
  return t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: `${subject} Person`,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public',
      notificationPrefs: { ...NOTIFICATION_PREF_DEFAULTS },
      dateOfBirth: ADULT_DOB,
      reputationPoints: 0,
      role: 'member',
      status: 'active',
      createdAt: T0,
      ...extra,
    }),
  );
}

const read = (t: T, id: Id<'profiles'>) => t.run((ctx) => ctx.db.get(id));

/** The two fields, as the invariant reads them. */
async function pair(t: T, id: Id<'profiles'>) {
  const p = await read(t, id);
  return { email: p?.email, emailKey: p?.emailKey };
}

describe('the key a profile stores', () => {
  test('is the address trimmed and lowercased, and absent for anything not one plausible address', () => {
    expect(profileEmailKeyOf('Sam@Example.TEST')).toBe('sam@example.test');
    expect(profileEmailKeyOf('  sam@example.test \n')).toBe('sam@example.test');
    expect(profileEmailKeyOf(undefined)).toBeUndefined();
    expect(profileEmailKeyOf('')).toBeUndefined();
    expect(profileEmailKeyOf('   ')).toBeUndefined();
    expect(profileEmailKeyOf('not an address')).toBeUndefined();
    expect(profileEmailKeyOf('Sam <sam@example.test>')).toBeUndefined();
    expect(profileEmailKeyOf('a@b@example.test')).toBeUndefined();
    expect(profileEmailKeyOf('@example.test')).toBeUndefined();
    const longest = `${'a'.repeat(MAX_EMAIL_ADDRESS_LENGTH - '@x.test'.length)}@x.test`;
    expect(profileEmailKeyOf(longest.toUpperCase())).toBe(longest);
    expect(profileEmailKeyOf(`a${longest}`)).toBeUndefined();
  });

  test('the pair clears both together', () => {
    expect(profileEmailFields(undefined)).toEqual({ email: undefined, emailKey: undefined });
    expect(profileEmailFields('Sam@X.test')).toEqual({
      email: 'Sam@X.test',
      emailKey: 'sam@x.test',
    });
  });
});

describe('every writer of profiles.email writes the key', () => {
  test('consent.acceptTerms: a new account', async () => {
    const t = harness();
    const as = t.withIdentity({ subject: 'user_ada', email: ' Ada@Example.TEST' });
    await as.mutation(api.consent.openTerms, {
      termsVersion: TERMS.version,
      termsHash: TERMS_SHA256,
      surface: 'web',
    });
    await as.mutation(api.consent.reachTermsEnd, {
      termsVersion: TERMS.version,
      termsHash: TERMS_SHA256,
      via: 'inline',
    });
    await as.mutation(api.consent.acceptTerms, {
      termsVersion: TERMS.version,
      termsHash: TERMS_SHA256,
      privacyVersion: PRIVACY_NOTICE_VERSION,
      privacyHash: PRIVACY_NOTICE_SHA256,
      surface: 'web',
      account: { displayName: 'Ada Lovelace', username: 'ada_l', dateOfBirth: ADULT_DOB },
    });
    const row = await t.run((ctx) =>
      ctx.db
        .query('profiles')
        .withIndex('by_clerk_user_id', (q) => q.eq('clerkUserId', 'user_ada'))
        .unique(),
    );
    expect(row?.email).toBe(' Ada@Example.TEST');
    expect(row?.emailKey).toBe('ada@example.test');
    // A new account is born with the new toggle on: only rows from before it wait on the backfill.
    expect(row?.notificationPrefs.supportEmailReceived).toBe(true);
  });

  test('consent.acceptTerms: a canceled deletion’s emptied row, re-introduced', async () => {
    const t = harness();
    const id = await profile(t, 'user_back', {
      displayName: DELETED_DISPLAY_NAME,
      profileVisibility: 'private',
    });
    const as = t.withIdentity({ subject: 'user_back', email: 'Back@Example.test' });
    await as.mutation(api.consent.openTerms, {
      termsVersion: TERMS.version,
      termsHash: TERMS_SHA256,
      surface: 'web',
    });
    await as.mutation(api.consent.reachTermsEnd, {
      termsVersion: TERMS.version,
      termsHash: TERMS_SHA256,
      via: 'inline',
    });
    await as.mutation(api.consent.acceptTerms, {
      termsVersion: TERMS.version,
      termsHash: TERMS_SHA256,
      privacyVersion: PRIVACY_NOTICE_VERSION,
      privacyHash: PRIVACY_NOTICE_SHA256,
      surface: 'web',
      account: { displayName: 'Back Again', username: 'user_back', dateOfBirth: ADULT_DOB },
    });
    expect(await pair(t, id)).toEqual({
      email: 'Back@Example.test',
      emailKey: 'back@example.test',
    });
  });

  test('profiles.syncFromClerk: set, changed, left alone, and a stale key repaired', async () => {
    const t = harness();
    const id = await profile(t, 'user_sam');
    const sync = (email?: string) =>
      t
        .withIdentity({ subject: 'user_sam', ...(email !== undefined ? { email } : {}) })
        .mutation(api.profiles.syncFromClerk, {});
    await sync('Sam@Example.test');
    expect(await pair(t, id)).toEqual({ email: 'Sam@Example.test', emailKey: 'sam@example.test' });
    await sync('SAM.NEW@example.test');
    expect(await pair(t, id)).toEqual({
      email: 'SAM.NEW@example.test',
      emailKey: 'sam.new@example.test',
    });
    // An unmapped claim leaves both alone.
    await sync(undefined);
    expect((await pair(t, id)).emailKey).toBe('sam.new@example.test');
    // A key gone wrong beside an unchanged address is set right by the next sync.
    await t.run((ctx) => ctx.db.patch(id, { emailKey: 'stale@example.test' }));
    await sync('SAM.NEW@example.test');
    expect((await pair(t, id)).emailKey).toBe('sam.new@example.test');
  });

  test('profiles.applyClerkMirrors (the webhook): set, and cleared with a null claim', async () => {
    const t = harness();
    const id = await profile(t, 'user_wes');
    await t.mutation(internal.profiles.applyClerkMirrors, {
      clerkUserId: 'user_wes',
      email: 'Wes@Example.test',
      updatedAt: T0,
    });
    expect(await pair(t, id)).toEqual({ email: 'Wes@Example.test', emailKey: 'wes@example.test' });
    await t.mutation(internal.profiles.applyClerkMirrors, {
      clerkUserId: 'user_wes',
      email: null,
      updatedAt: T0 + 1,
    });
    expect(await pair(t, id)).toEqual({ email: undefined, emailKey: undefined });
  });

  test('an implausible address is mirrored as before, with no key', async () => {
    const t = harness();
    const id = await profile(t, 'user_odd');
    await t.mutation(internal.profiles.applyClerkMirrors, {
      clerkUserId: 'user_odd',
      email: 'not an address',
    });
    expect(await pair(t, id)).toEqual({ email: 'not an address', emailKey: undefined });
  });

  test('notificationDelivery.cacheEmail writes the pair', async () => {
    const t = harness();
    const id = await profile(t, 'user_cal');
    await t.mutation(internal.notificationDelivery.cacheEmail, {
      userId: id,
      email: 'Cal@Example.test',
    });
    expect(await pair(t, id)).toEqual({ email: 'Cal@Example.test', emailKey: 'cal@example.test' });
  });

  test('accountDeletion.requestDeletion scrubs both', async () => {
    const t = harness();
    const id = await profile(t, 'user_lea', {
      email: 'Lea@Example.test',
      emailKey: 'lea@example.test',
    });
    await t.withIdentity({ subject: 'user_lea' }).mutation(api.accountDeletion.requestDeletion, {});
    expect(await pair(t, id)).toEqual({ email: undefined, emailKey: undefined });
  });

  test('accountDeletion’s tombstone (writeTombstone) scrubs both', async () => {
    const t = harness();
    // Straight to the finalize, which stamps the request without the request's own scrub: the
    // tombstone has to clear the pair itself.
    const id = await profile(t, 'user_tom', {
      email: 'Tom@Example.test',
      emailKey: 'tom@example.test',
    });
    await t.mutation(internal.accountDeletion.finalizeNow, { userId: id });
    expect((await pair(t, id)).emailKey).toBe('tom@example.test');
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const row = await read(t, id);
    expect(row?.status).toBe('deleted');
    expect({ email: row?.email, emailKey: row?.emailKey }).toEqual({
      email: undefined,
      emailKey: undefined,
    });
  });
});

/** Addresses as a Clerk claim may carry them: mixed case, padded, empty, junk. */
const address = fc.oneof(
  fc.constantFrom(
    'Sam@Example.test',
    ' sam@example.TEST ',
    'other@x.test',
    '',
    '   ',
    'not an address',
    'Sam <sam@example.test>',
    'a@b@c.test',
  ),
  fc
    .tuple(fc.emailAddress(), fc.boolean(), fc.constantFrom('', ' ', '\t'))
    .map(([e, upper, pad]) => `${pad}${upper ? e.toUpperCase() : e}${pad}`),
);

type Op =
  | { kind: 'sync'; email: string | undefined }
  | { kind: 'webhook'; email: string | null | undefined }
  | { kind: 'cache'; email: string }
  | { kind: 'delete' };

const op: fc.Arbitrary<Op> = fc.oneof(
  fc.record({ kind: fc.constant('sync' as const), email: fc.option(address, { nil: undefined }) }),
  fc.record({
    kind: fc.constant('webhook' as const),
    email: fc.oneof(address, fc.constant(null), fc.constant(undefined)),
  }),
  fc.record({ kind: fc.constant('cache' as const), email: address }),
  fc.record({ kind: fc.constant('delete' as const) }),
);

describe('the property', () => {
  test('after any sequence of the writers, emailKey is exactly the key of email, or both are absent', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.option(address, { nil: undefined }),
        fc.array(op, { maxLength: 8 }),
        async (start, ops) => {
          const t = harness();
          const id = await profile(
            t,
            'user_p',
            start === undefined ? {} : profileEmailFields(start),
          );
          const as = (email?: string) =>
            t.withIdentity({ subject: 'user_p', ...(email !== undefined ? { email } : {}) });
          for (const o of ops) {
            if (o.kind === 'sync') await as(o.email).mutation(api.profiles.syncFromClerk, {});
            else if (o.kind === 'webhook') {
              await t.mutation(internal.profiles.applyClerkMirrors, {
                clerkUserId: 'user_p',
                ...(o.email !== undefined ? { email: o.email } : {}),
              });
            } else if (o.kind === 'cache') {
              await t.mutation(internal.notificationDelivery.cacheEmail, {
                userId: id,
                email: o.email,
              });
            } else {
              const row = await read(t, id);
              if (row?.deletionRequestedAt === undefined) {
                await as().mutation(api.accountDeletion.requestDeletion, {});
              }
            }
            const { email, emailKey } = await pair(t, id);
            expect(emailKey).toBe(profileEmailKeyOf(email));
          }
          vi.useRealTimers();
        },
      ),
      { numRuns: 40 },
    );
  });
});
