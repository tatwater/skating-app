/**
 * The way in's server (D295–D298, B03 §9.5): the reading, the acceptance that creates, re-introduces
 * or re-accepts, Know Before You Go and its season rule, the welcome steps, the receipt, and the two
 * retention sweeps. Every clock is pinned (D243); nothing here reads the wall clock.
 */

import {
  CONSENT_REFUSAL_MESSAGES,
  type ConsentRefusalCode,
  DELETED_DISPLAY_NAME,
  KNOW_BEFORE_YOU_GO,
  KNOW_BEFORE_YOU_GO_EARLY_MS,
  KNOW_BEFORE_YOU_GO_SHA256,
  knowBeforeYouGoDue,
  meetsMinimumAge,
  NAME_REFUSAL_MESSAGES,
  type NameRefusalReason,
  ONE_FIELD_NAME_REFUSAL_MESSAGES,
  PRIVACY_NOTICE_SHA256,
  PRIVACY_NOTICE_VERSION,
  resolveEntryRoute,
  TERMS,
  TERMS_HASHES,
  TERMS_SHA256,
} from '@skating/core';
import { ConvexError } from 'convex/values';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { CONSENT_SWEEP_PAGE, LOOKUP_CAP, READING_TTL_MS, termsCopyOf } from './consent';
import { NOTIFICATION_PREF_DEFAULTS } from './lib/enums';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');

/**
 * The questions' ledger as it will stand after a summer's edit: one older published version beside
 * this build's, so the server's "any published version" rule is exercised against a real second line.
 * Every other export is core's own.
 */
const LAST_YEAR = vi.hoisted(() => ({ version: '2025-11-01', hash: 'c'.repeat(64) }));
vi.mock('@skating/core', async (importOriginal) => {
  const core = await importOriginal<typeof import('@skating/core')>();
  const ledger = { ...core.KNOW_BEFORE_YOU_GO_HASHES, [LAST_YEAR.version]: LAST_YEAR.hash };
  return {
    ...core,
    isPublishedKnowBeforeYouGo: (claim: { version: string; hash: string }) =>
      core.isPublishedKnowBeforeYouGo(claim, ledger),
  };
});

/** Tuesday 24 November 2026, 15:00 UTC — the build's own day, pinned. */
const T0 = Date.UTC(2026, 10, 24, 15, 0, 0);
const DAY = 24 * 60 * 60 * 1000;
const ADULT_DOB = Date.UTC(1990, 5, 15);

const TERMS_CLAIM = { termsVersion: TERMS.version, termsHash: TERMS_SHA256 };
const PRIVACY_CLAIM = {
  privacyVersion: PRIVACY_NOTICE_VERSION,
  privacyHash: PRIVACY_NOTICE_SHA256,
};
const QUESTIONS_CLAIM = { version: KNOW_BEFORE_YOU_GO.version, hash: KNOW_BEFORE_YOU_GO_SHA256 };
/** The Account step's fields as the acceptance takes them: the name in its two parts (D476). */
interface AccountArg {
  givenName?: string;
  familyName?: string;
  /** What an older client sends in place of the parts. */
  displayName?: string;
  username: string;
  dateOfBirth: number;
}
const ACCOUNT: AccountArg = {
  givenName: '  Ada ',
  familyName: ' Lovelace  ',
  username: 'Ada_L',
  dateOfBirth: ADULT_DOB,
};

function harness(now = T0) {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  return convexTest(schema, modules);
}

type T = ReturnType<typeof harness>;

beforeEach(() => {
  // The two actions the acceptance schedules run in the teardown drain: keep them offline.
  vi.stubEnv('CLERK_SECRET_KEY', '');
  vi.stubEnv('RESEND_API_KEY', '');
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

/** A signed-in caller with a token that carries an email (`null`: a token without one). */
function caller(t: T, subject = 'user_ada', email: string | null = 'ada@example.test') {
  return t.withIdentity({ subject, ...(email !== null ? { email } : {}) });
}

/** Open the terms and reach their end, as the reader does. */
async function readToEnd(
  as: ReturnType<T['withIdentity']>,
  via: 'inline' | 'fullscreen' = 'inline',
) {
  await as.mutation(api.consent.openTerms, { ...TERMS_CLAIM, surface: 'web' });
  await as.mutation(api.consent.reachTermsEnd, { ...TERMS_CLAIM, via });
}

function accept(
  as: ReturnType<T['withIdentity']>,
  extra: Partial<{
    account: AccountArg;
    userAgent: string;
    clientSessionId: string;
    termsHash: string;
    privacyHash: string;
  }> = {},
) {
  return as.mutation(api.consent.acceptTerms, {
    ...TERMS_CLAIM,
    ...PRIVACY_CLAIM,
    surface: 'web',
    ...extra,
  });
}

/** A profile row as the fixtures elsewhere write one: an account from before the terms existed. */
async function existingProfile(
  t: T,
  subject: string,
  extra: Partial<Doc<'profiles'>> = {},
): Promise<Id<'profiles'>> {
  return t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: 'Bea Old-Timer',
      username: subject.replace('user_', ''),
      driveTimePrefMinutes: 60,
      profileVisibility: 'public',
      notificationPrefs: { ...NOTIFICATION_PREF_DEFAULTS },
      dateOfBirth: ADULT_DOB,
      // The retired acknowledgment (D45), as an account from before the terms carries it.
      riskAckVersion: '2026-07-11',
      riskAckAt: T0 - 100 * DAY,
      reputationPoints: 12,
      role: 'member',
      status: 'active',
      createdAt: T0 - 100 * DAY,
      ...extra,
    }),
  );
}

async function refusal(promise: Promise<unknown>): Promise<{ code?: string; message?: string }> {
  const err = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(ConvexError);
  return (err as ConvexError<{ code?: string; message?: string }>).data;
}

async function expectRefusal(promise: Promise<unknown>, code: ConsentRefusalCode) {
  expect(await refusal(promise)).toEqual({ code, message: CONSENT_REFUSAL_MESSAGES[code] });
}

/** A name refused (D476): the code every client routes on, the reason beside it, its words. */
/** A name refusal: its code and reason, in the two fields' words, or a single field's (`oneField`). */
async function expectNameRefusal(
  promise: Promise<unknown>,
  reason: NameRefusalReason,
  oneField = false,
) {
  expect(await refusal(promise)).toEqual({
    code: 'name_invalid',
    reason,
    message: (oneField ? ONE_FIELD_NAME_REFUSAL_MESSAGES : NAME_REFUSAL_MESSAGES)[reason],
  });
}

const records = (t: T) => t.run((ctx) => ctx.db.query('consentRecords').collect());
const readings = (t: T) => t.run((ctx) => ctx.db.query('termsReadings').collect());
const scheduled = (t: T) => t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect());

/** A season-watch row as `imageryIngest.recordSeasonOpen` writes one. */
function seasonRow(season: string, detectedAt: number) {
  return {
    season,
    opensOn: '2026-11-10',
    openedBy: ['sentinel'],
    winterFrom: null,
    sitesSampled: 3,
    detectedAt,
  };
}

describe('watchAnchor', () => {
  test('null before any season has opened', async () => {
    const t = harness();
    expect(await t.query(api.consent.watchAnchor, {})).toBeNull();
  });

  test("the newest live row's detectedAt, with its label; a superseded row never anchors", async () => {
    const t = harness();
    const admin = await existingProfile(t, 'user_admin');
    await t.run(async (ctx) => {
      await ctx.db.insert('imageryIngestSeasons', seasonRow('winter-2025-26', T0 - 380 * DAY));
      await ctx.db.insert('imageryIngestSeasons', seasonRow('winter-2024-25', T0 - 740 * DAY));
      // This winter's opening was reset: postponed, so it is not the anchor.
      await ctx.db.insert('imageryIngestSeasonsSuperseded', {
        ...seasonRow('winter-2026-27', T0 - 5 * DAY),
        supersededAt: T0 - 4 * DAY,
        supersededBy: admin,
      });
    });
    expect(await t.query(api.consent.watchAnchor, {})).toEqual({
      season: 'winter-2025-26',
      label: 'Winter 2025–26',
      openedAt: T0 - 380 * DAY,
    });
  });

  test('a row whose key is not a season label still anchors, under its own key', async () => {
    const t = harness();
    await t.run((ctx) => ctx.db.insert('imageryIngestSeasons', seasonRow('winter-x', T0)));
    expect(await t.query(api.consent.watchAnchor, {})).toEqual({
      season: 'winter-x',
      label: 'winter-x',
      openedAt: T0,
    });
  });
});

describe('the reading', () => {
  test('needs a signed-in identity', async () => {
    const t = harness();
    await expect(
      t.mutation(api.consent.openTerms, { ...TERMS_CLAIM, surface: 'web' }),
    ).rejects.toThrow(/not authenticated/i);
  });

  test('opening stamps once: a second open keeps the first openedAt', async () => {
    const t = harness();
    const as = caller(t);
    await as.mutation(api.consent.openTerms, { ...TERMS_CLAIM, surface: 'android' });
    vi.setSystemTime(T0 + 60_000);
    await as.mutation(api.consent.openTerms, { ...TERMS_CLAIM, surface: 'web' });
    const [reading, ...more] = await readings(t);
    expect(more).toEqual([]);
    expect(reading).toMatchObject({
      clerkUserId: 'user_ada',
      termsVersion: TERMS.version,
      openedAt: T0,
      surface: 'android',
    });
    expect(reading?.reachedEndAt).toBeUndefined();
  });

  test('the end is stamped once, with the reader it was reached in', async () => {
    const t = harness();
    const as = caller(t);
    await as.mutation(api.consent.openTerms, { ...TERMS_CLAIM, surface: 'web' });
    vi.setSystemTime(T0 + 90_000);
    await as.mutation(api.consent.reachTermsEnd, { ...TERMS_CLAIM, via: 'fullscreen' });
    vi.setSystemTime(T0 + 120_000);
    await as.mutation(api.consent.reachTermsEnd, { ...TERMS_CLAIM, via: 'inline' });
    expect(await readings(t)).toMatchObject([
      { openedAt: T0, reachedEndAt: T0 + 90_000, reachedEndVia: 'fullscreen' },
    ]);
  });

  test('a banned or finalizing account gains no reading: one written after `erase` would outlive it', async () => {
    const t = harness();
    for (const status of ['banned', 'deleting'] as const) {
      const subject = `user_${status}`;
      await existingProfile(t, subject, { status });
      const as = caller(t, subject);
      await expect(
        as.mutation(api.consent.openTerms, { ...TERMS_CLAIM, surface: 'web' }),
      ).rejects.toThrow(/not active/i);
      await t.run((ctx) =>
        ctx.db.insert('termsReadings', {
          clerkUserId: subject,
          termsVersion: TERMS.version,
          openedAt: T0 - 60_000,
          surface: 'web',
        }),
      );
      await expect(
        as.mutation(api.consent.reachTermsEnd, { ...TERMS_CLAIM, via: 'inline' }),
      ).rejects.toThrow(/not active/i);
    }
    expect((await readings(t)).every((r) => r.reachedEndAt === undefined)).toBe(true);
    // Suspended and pending-deletion accounts still read (their acceptance refuses on its own).
    await existingProfile(t, 'user_susp', { status: 'suspended', suspendedUntil: T0 + DAY });
    await readToEnd(caller(t, 'user_susp'));
  });

  test('an older build can’t open or finish the terms it carries, once newer ones are accepted', async () => {
    // A phone still bundling the last published version, its skater having accepted today's on the
    // web. Both of its words and hash are real: the ledger holds them, and they still aren't current.
    const [version, hash] = Object.entries(TERMS_HASHES).at(-2) as [string, string];
    const t = harness();
    await existingProfile(t, 'user_ada', { termsVersion: TERMS.version });
    const as = caller(t);
    const older = { termsVersion: version, termsHash: hash };
    await expectRefusal(
      as.mutation(api.consent.openTerms, { ...older, surface: 'android' }),
      'client_outdated',
    );
    await expectRefusal(
      as.mutation(api.consent.reachTermsEnd, { ...older, via: 'inline' }),
      'client_outdated',
    );
    expect(await readings(t)).toEqual([]);
  });

  test('other words are refused, and the end needs an opening', async () => {
    const t = harness();
    const as = caller(t);
    await expectRefusal(
      as.mutation(api.consent.openTerms, {
        termsVersion: '2020-01-01',
        termsHash: TERMS_SHA256,
        surface: 'web',
      }),
      'client_outdated',
    );
    await expectRefusal(
      as.mutation(api.consent.reachTermsEnd, { ...TERMS_CLAIM, termsHash: 'f00', via: 'inline' }),
      'client_outdated',
    );
    await expectRefusal(
      as.mutation(api.consent.reachTermsEnd, { ...TERMS_CLAIM, via: 'inline' }),
      'terms_not_opened',
    );
  });
});

describe('acceptTerms: a new account', () => {
  test('creates the profile with the defaults, the terms fields and the Home step', async () => {
    const t = harness();
    const as = t.withIdentity({
      subject: 'user_ada',
      email: 'ada@example.test',
      pictureUrl: 'https://img.clerk.com/ada',
    });
    await as.mutation(api.consent.openTerms, { ...TERMS_CLAIM, surface: 'web' });
    vi.setSystemTime(T0 + 45_000);
    await as.mutation(api.consent.reachTermsEnd, { ...TERMS_CLAIM, via: 'inline' });
    vi.setSystemTime(T0 + 60_000);
    const { recordId } = await accept(as, {
      account: ACCOUNT,
      userAgent: `  Mozilla/5.0 ${'x'.repeat(600)}`,
      clientSessionId: 'sess_abc123',
    });

    const profile = await as.query(api.profiles.current, {});
    expect(profile).toMatchObject({
      clerkUserId: 'user_ada',
      displayName: 'Ada Lovelace',
      givenName: 'Ada',
      familyName: 'Lovelace',
      username: 'ada_l',
      email: 'ada@example.test',
      profileImageUrl: 'https://img.clerk.com/ada',
      dateOfBirth: ADULT_DOB,
      profileVisibility: 'public',
      role: 'member',
      status: 'active',
      reputationPoints: 0,
      createdAt: T0 + 60_000,
      termsVersion: TERMS.version,
      termsAcceptedAt: T0 + 60_000,
      welcomeStep: 'home',
    });
    expect(profile?.knowBeforeYouGoAt).toBeUndefined();
    expect(profile?.riskAckVersion).toBeUndefined();

    const record = await t.run((ctx) => ctx.db.get(recordId));
    expect(record).toMatchObject({
      kind: 'terms',
      profileId: profile?._id,
      clerkUserId: 'user_ada',
      identity: { fullName: 'Ada Lovelace', email: 'ada@example.test', dateOfBirth: ADULT_DOB },
      version: TERMS.version,
      contentHash: TERMS_SHA256,
      privacyVersion: PRIVACY_NOTICE_VERSION,
      privacyHash: PRIVACY_NOTICE_SHA256,
      context: 'first_run',
      openedAt: T0,
      reachedEndAt: T0 + 45_000,
      reachedEndVia: 'inline',
      recordedAt: T0 + 60_000,
      surface: { value: 'web', source: 'client_reported' },
      ipStatus: 'pending',
      copyEmail: { status: 'pending' },
    });
    // Client-reported, trimmed and capped at 512 characters.
    expect(record?.userAgent?.source).toBe('client_reported');
    expect(record?.userAgent?.value).toHaveLength(512);
    expect(record?.userAgent?.value.startsWith('Mozilla/5.0')).toBe(true);
    // The reading is consumed; its stamps live on in the record.
    expect(await readings(t)).toEqual([]);
    // The People row exists.
    const row = await t.run((ctx) =>
      ctx.db
        .query('peopleRows')
        .withIndex('by_user', (q) => q.eq('userId', profile?._id as Id<'profiles'>))
        .first(),
    );
    expect(row?.username).toBe('ada_l');
  });

  test('schedules the IP capture and the emailed copy, with the session hints', async () => {
    const t = harness();
    const as = t.withIdentity({ subject: 'user_ada', sid: 'sess_fromtoken' });
    await readToEnd(as);
    const { recordId } = await accept(as, { account: ACCOUNT, clientSessionId: 'sess_client' });
    // The acceptance's own moment: the record's, which the copy's stamp is.
    const acceptedAt = (await t.run((ctx) => ctx.db.get(recordId)))?.recordedAt ?? Number.NaN;
    const jobs = (await scheduled(t)).filter((j) => j.state.kind === 'pending');
    expect(jobs.map((j) => [j.name, j.args[0]])).toEqual(
      expect.arrayContaining([
        [
          'consent:captureIp',
          {
            recordId,
            clerkUserId: 'user_ada',
            tokenSessionId: 'sess_fromtoken',
            clientSessionId: 'sess_client',
          },
        ],
        [
          'consent:sendTermsCopy',
          // The copy, fixed from the accepted words at the acceptance (Greptile on #180).
          {
            recordId,
            clerkUserId: 'user_ada',
            copy: termsCopyOf(TERMS, acceptedAt),
          },
        ],
      ]),
    );
  });

  test('a session id that is not one is dropped before it can reach a request path', async () => {
    const t = harness();
    const as = caller(t);
    await readToEnd(as);
    const { recordId } = await accept(as, { account: ACCOUNT, clientSessionId: '../users/x' });
    const capture = (await scheduled(t)).find((j) => j.name === 'consent:captureIp');
    expect(capture?.args[0]).toEqual({ recordId, clerkUserId: 'user_ada' });
  });

  test('no email on the token: the record waits for the copy to find one', async () => {
    const t = harness();
    const as = caller(t, 'user_ada', null);
    await readToEnd(as);
    const { recordId } = await accept(as, { account: ACCOUNT, userAgent: '   ' });
    const record = await t.run((ctx) => ctx.db.get(recordId));
    expect(record?.identity).toEqual({ fullName: 'Ada Lovelace', dateOfBirth: ADULT_DOB });
    // An empty user agent is no user agent.
    expect(record?.userAgent).toBeUndefined();
  });

  test('every refusal before a row exists', async () => {
    const t = harness();
    const as = caller(t);
    await expect(
      t.mutation(api.consent.acceptTerms, { ...TERMS_CLAIM, ...PRIVACY_CLAIM, surface: 'web' }),
    ).rejects.toThrow(/not authenticated/i);
    await expectRefusal(accept(as, { account: ACCOUNT }), 'terms_not_read');
    await as.mutation(api.consent.openTerms, { ...TERMS_CLAIM, surface: 'web' });
    await expectRefusal(accept(as, { account: ACCOUNT }), 'terms_not_read');
    await as.mutation(api.consent.reachTermsEnd, { ...TERMS_CLAIM, via: 'inline' });
    await expectRefusal(accept(as, { account: ACCOUNT, termsHash: 'nope' }), 'client_outdated');
    await expectRefusal(accept(as, { account: ACCOUNT, privacyHash: 'nope' }), 'client_outdated');
    await expectRefusal(accept(as), 'account_required');
    await expectRefusal(
      accept(as, { account: { ...ACCOUNT, dateOfBirth: Date.UTC(2010, 0, 1) } }),
      'underage',
    );
    await expectNameRefusal(
      accept(as, { account: { ...ACCOUNT, givenName: '   ' } }),
      'given_missing',
    );
    await expectRefusal(
      accept(as, { account: { ...ACCOUNT, username: 'a!' } }),
      'username_invalid',
    );
    // Nothing was written by any of them, and the reading is still there to accept with.
    expect(await records(t)).toEqual([]);
    expect(await as.query(api.profiles.current, {})).toBeNull();
    expect(await readings(t)).toHaveLength(1);
  });

  test('a username free at Account but taken by Terms is refused, and the reading survives', async () => {
    const t = harness();
    const as = caller(t);
    await readToEnd(as);
    expect(
      (await as.query(api.profiles.usernameAvailable, { username: ACCOUNT.username })).available,
    ).toBe(true);
    // Someone else takes it between the two steps.
    const bob = caller(t, 'user_bob', 'bob@example.test');
    await readToEnd(bob);
    await accept(bob, { account: { ...ACCOUNT, givenName: 'Bob', familyName: 'Builder' } });

    await expectRefusal(accept(as, { account: ACCOUNT }), 'username_taken');
    expect(await as.query(api.profiles.current, {})).toBeNull();
    // Back at Account with another name, the same reading carries the acceptance.
    await accept(as, { account: { ...ACCOUNT, username: 'ada_2' } });
    expect((await as.query(api.profiles.current, {}))?.username).toBe('ada_2');
  });

  test('the 18+ gate through this mutation is exactly core’s rule at the server’s clock (D294)', async () => {
    // A birthday within three days of the 18th, either side, at any hour of the server's day.
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: -3, max: 3 }),
        fc.integer({ min: 0, max: 23 }),
        async (days, hour) => {
          const now = Date.UTC(2026, 10, 24, hour);
          const dob = Date.UTC(2008, 10, 24 + days);
          const t = harness(now);
          const as = caller(t);
          await readToEnd(as);
          const outcome = await accept(as, { account: { ...ACCOUNT, dateOfBirth: dob } }).then(
            () => 'accepted',
            (e: unknown) => (e as ConvexError<{ code: string }>).data.code,
          );
          expect(outcome).toBe(meetsMinimumAge(dob, now) ? 'accepted' : 'underage');
        },
      ),
      { numRuns: 25 },
    );
  });

  test('the 18th birthday itself: refused until noon UTC, accepted after (D294)', async () => {
    const dob = Date.UTC(2008, 10, 24);
    for (const [hour, expected] of [
      [11, 'underage'],
      [12, 'accepted'],
    ] as const) {
      const t = harness(Date.UTC(2026, 10, 24, hour));
      const as = caller(t);
      await readToEnd(as);
      const outcome = await accept(as, { account: { ...ACCOUNT, dateOfBirth: dob } }).then(
        () => 'accepted',
        (e: unknown) => (e as ConvexError<{ code: string }>).data.code,
      );
      expect(outcome).toBe(expected);
    }
  });
});

describe('acceptTerms: an existing row', () => {
  test('an account from before the terms accepts without account fields: returning', async () => {
    const t = harness();
    const id = await existingProfile(t, 'user_bea', { email: 'bea@mirror.test' });
    const as = caller(t, 'user_bea', null);
    await readToEnd(as);
    vi.setSystemTime(T0 + 30_000);
    const { recordId } = await accept(as);
    const profile = await t.run((ctx) => ctx.db.get(id));
    expect(profile).toMatchObject({
      termsVersion: TERMS.version,
      termsAcceptedAt: T0 + 30_000,
      displayName: 'Bea Old-Timer',
      reputationPoints: 12,
    });
    // Never the Home and Profile steps for an existing account.
    expect(profile?.welcomeStep).toBeUndefined();
    const record = await t.run((ctx) => ctx.db.get(recordId));
    expect(record).toMatchObject({
      context: 'returning',
      profileId: id,
      // The profile's identity, and its mirrored email when the token carries none.
      identity: { fullName: 'Bea Old-Timer', email: 'bea@mirror.test', dateOfBirth: ADULT_DOB },
    });
  });

  test('a bumped terms version is a version_change', async () => {
    const t = harness();
    await existingProfile(t, 'user_bea', { termsVersion: '2026-01-01', termsAcceptedAt: T0 - DAY });
    const as = caller(t, 'user_bea');
    await readToEnd(as);
    const { recordId } = await accept(as);
    expect((await t.run((ctx) => ctx.db.get(recordId)))?.context).toBe('version_change');
  });

  test("the copy is fixed with the acceptance's moment and the profile's own zone, for its stamp", async () => {
    const t = harness();
    await existingProfile(t, 'user_bea', { timezone: 'America/Chicago' });
    const as = caller(t, 'user_bea');
    await readToEnd(as);
    const { recordId } = await accept(as);
    const acceptedAt = (await t.run((ctx) => ctx.db.get(recordId)))?.recordedAt ?? Number.NaN;
    const copyJob = (await scheduled(t)).find((j) => j.name === 'consent:sendTermsCopy');
    expect(copyJob?.args[0]).toEqual({
      recordId,
      clerkUserId: 'user_bea',
      copy: termsCopyOf(TERMS, acceptedAt, 'America/Chicago'),
    });
  });

  test('an acceptance of the version already accepted returns it: no second record, email or lookup', async () => {
    const t = harness();
    const id = await existingProfile(t, 'user_bea');
    const as = caller(t, 'user_bea');
    await readToEnd(as);
    const first = await accept(as);
    // The first one recorded something; the repeats say they didn't (the web counts the event once).
    expect(first.repeat).toBe(false);
    const again = { recordId: first.recordId, repeat: true };
    const jobs = (await scheduled(t)).length;
    const acceptedAt = (await t.run((ctx) => ctx.db.get(id)))?.termsAcceptedAt;
    // A retry after a lost answer (the reading already consumed), and a second tab's press later.
    vi.setSystemTime(T0 + 30_000);
    expect(await accept(as)).toEqual(again);
    vi.setSystemTime(T0 + 60_000);
    expect(await accept(as)).toEqual(again);
    expect((await records(t)).map((r) => r._id)).toEqual([first.recordId]);
    // Nothing scheduled: no second copy sent, no second IP lookup.
    expect((await scheduled(t)).length).toBe(jobs);
    expect((await t.run((ctx) => ctx.db.get(id)))?.termsAcceptedAt).toBe(acceptedAt);
    // Account fields are still refused for a live row.
    await expectRefusal(accept(as, { account: ACCOUNT }), 'account_unexpected');
  });

  test('account fields for a live row are refused', async () => {
    const t = harness();
    await existingProfile(t, 'user_bea');
    const as = caller(t, 'user_bea');
    await readToEnd(as);
    await expectRefusal(accept(as, { account: ACCOUNT }), 'account_unexpected');
  });

  test("the gate's refusals: banned, being finalized, suspended, and a pending deletion", async () => {
    const t = harness();
    const cases: [string, Partial<Doc<'profiles'>>, RegExp | ConsentRefusalCode][] = [
      ['user_banned', { status: 'banned' }, /not active/i],
      ['user_deleting', { status: 'deleting' }, /not active/i],
      ['user_susp', { status: 'suspended', suspendedUntil: T0 + DAY }, /suspended/i],
      ['user_leaving', { deletionRequestedAt: T0 - DAY }, 'deletion_pending'],
    ];
    for (const [subject, extra, expected] of cases) {
      await existingProfile(t, subject, extra);
      const as = caller(t, subject);
      // A reading as one left from before the gate closed (a locked-out caller can't open one now).
      await t.run((ctx) =>
        ctx.db.insert('termsReadings', {
          clerkUserId: subject,
          termsVersion: TERMS.version,
          openedAt: T0 - 60_000,
          reachedEndAt: T0 - 30_000,
          reachedEndVia: 'inline',
          surface: 'web',
        }),
      );
      if (typeof expected === 'string') await expectRefusal(accept(as), expected);
      else await expect(accept(as)).rejects.toThrow(expected);
    }
    expect(await records(t)).toEqual([]);
  });

  test("a canceled deletion's emptied row is re-introduced in place, its old records kept", async () => {
    const t = harness();
    const id = await existingProfile(t, 'user_back', {
      displayName: DELETED_DISPLAY_NAME,
      username: 'back',
      profileVisibility: 'private',
      termsVersion: TERMS.version,
      termsAcceptedAt: T0 - 50 * DAY,
      knowBeforeYouGoAt: T0 - 50 * DAY,
    });
    const old = await t.run((ctx) =>
      ctx.db.insert('consentRecords', {
        kind: 'terms',
        profileId: id,
        clerkUserId: 'user_back',
        identity: { fullName: 'Old Name', dateOfBirth: ADULT_DOB },
        version: TERMS.version,
        contentHash: TERMS_SHA256,
        context: 'returning',
        recordedAt: T0 - 50 * DAY,
        surface: { value: 'web', source: 'client_reported' },
        ipStatus: 'unavailable',
        ipUnavailable: 'no_key',
      }),
    );
    const as = caller(t, 'user_back', 'back@example.test');
    await readToEnd(as);
    await expectRefusal(accept(as), 'account_required');
    vi.setSystemTime(T0 + 30_000);
    const { recordId } = await accept(as, {
      account: { givenName: 'Back', familyName: 'Again', username: 'back', dateOfBirth: ADULT_DOB },
    });
    const profile = await t.run((ctx) => ctx.db.get(id));
    expect(profile).toMatchObject({
      // All three, as a new profile's (D476).
      displayName: 'Back Again',
      givenName: 'Back',
      familyName: 'Again',
      username: 'back',
      email: 'back@example.test',
      // Private, as the deletion request left it: someone who asked to be deleted is never made
      // public by a default (D298). The Profile step shows it off; only its switch changes it.
      profileVisibility: 'private',
      welcomeStep: 'home',
      termsAcceptedAt: T0 + 30_000,
      // This season's answers still stand.
      knowBeforeYouGoAt: T0 - 50 * DAY,
    });
    expect(profile?.usernameChangedAt).toBeUndefined();
    const all = await records(t);
    expect(all.map((r) => r._id).sort()).toEqual([old, recordId].sort());
    expect(all.find((r) => r._id === old)?.identity.fullName).toBe('Old Name');
    expect(all.find((r) => r._id === recordId)?.context).toBe('reintroduced');
  });

  test('re-introducing under a new handle is a rename, under the cooldown', async () => {
    const t = harness();
    const id = await existingProfile(t, 'user_back', {
      displayName: DELETED_DISPLAY_NAME,
      username: 'back',
      usernameChangedAt: T0 - DAY,
    });
    const as = caller(t, 'user_back');
    await readToEnd(as);
    const cooled = await refusal(
      accept(as, { account: { ...ACCOUNT, givenName: 'B', username: 'fresh' } }),
    );
    expect(cooled.code).toBe('username_cooldown');
    await t.run((ctx) => ctx.db.patch(id, { usernameChangedAt: T0 - 31 * DAY }));
    vi.setSystemTime(T0 + 30_000);
    await accept(as, { account: { ...ACCOUNT, givenName: 'B', username: 'fresh' } });
    expect(await t.run((ctx) => ctx.db.get(id))).toMatchObject({
      username: 'fresh',
      usernameChangedAt: T0 + 30_000,
    });
  });
});

describe('acceptTerms: the name (D476)', () => {
  /** The new account's profile and its one record, after an acceptance with `account`. */
  async function acceptedWith(account: AccountArg) {
    const t = harness();
    const as = caller(t);
    await readToEnd(as);
    await accept(as, { account });
    const profile = await as.query(api.profiles.current, {});
    const [record] = await records(t);
    return { profile, fullName: record?.identity.fullName };
  }

  test('takes the two parts, and stores the name three ways that agree', async () => {
    const { profile, fullName } = await acceptedWith({
      ...ACCOUNT,
      givenName: ' Mary   Ann ',
      familyName: 'van der  Berg',
    });
    expect(profile).toMatchObject({
      givenName: 'Mary Ann',
      familyName: 'van der Berg',
      displayName: 'Mary Ann van der Berg',
    });
    // The record keeps the name as one, as it always has.
    expect(fullName).toBe('Mary Ann van der Berg');
  });

  test('an older client’s one full name is cut at its last space', async () => {
    const { profile, fullName } = await acceptedWith({
      displayName: '  Mary Ann   Smith ',
      username: 'mary',
      dateOfBirth: ADULT_DOB,
    });
    expect(profile).toMatchObject({
      givenName: 'Mary Ann',
      familyName: 'Smith',
      displayName: 'Mary Ann Smith',
    });
    expect(fullName).toBe('Mary Ann Smith');
  });

  test('a pasted next-line control (U+0085) is stored as one plain space, in either form', async () => {
    const { profile } = await acceptedWith({
      ...ACCOUNT,
      givenName: 'Mary\u0085Ann',
      familyName: '\u0085Smith',
    });
    expect(profile).toMatchObject({
      givenName: 'Mary Ann',
      familyName: 'Smith',
      displayName: 'Mary Ann Smith',
    });
  });

  test('an older client’s one full name is cut at a next-line control (U+0085) as at a space', async () => {
    const { profile } = await acceptedWith({
      displayName: 'Mary\u0085Ann\u0085Smith',
      username: 'mary',
      dateOfBirth: ADULT_DOB,
    });
    expect(profile).toMatchObject({
      givenName: 'Mary Ann',
      familyName: 'Smith',
      displayName: 'Mary Ann Smith',
    });
  });

  test('the parts win over a full name sent beside them', async () => {
    const { profile } = await acceptedWith({ ...ACCOUNT, displayName: 'Someone Else' });
    expect(profile).toMatchObject({
      givenName: 'Ada',
      familyName: 'Lovelace',
      displayName: 'Ada Lovelace',
    });
  });

  test('refuses each name problem with its reason, and writes nothing', async () => {
    const t = harness();
    const as = caller(t);
    await readToEnd(as);
    const legacy = { username: 'ada_l', dateOfBirth: ADULT_DOB };
    // The last of each case: whether the name came as an older client's one field, which is
    // refused with the same reason in words for that one field.
    const cases: [AccountArg, NameRefusalReason, boolean][] = [
      // An older client's one-word name gets the reason a two-field client would.
      [{ ...legacy, displayName: 'Ada' }, 'family_missing', true],
      [{ ...legacy, displayName: '   ' }, 'given_missing', true],
      [{ ...legacy, displayName: `${'A'.repeat(30)} ${'L'.repeat(20)}` }, 'too_long', true],
      // Neither the parts nor a full name.
      [legacy, 'given_missing', true],
      [{ ...ACCOUNT, givenName: '' }, 'given_missing', false],
      [{ ...ACCOUNT, givenName: '--' }, 'given_no_letter', false],
      [{ ...legacy, givenName: 'Ada' }, 'family_missing', false],
      [{ ...legacy, familyName: 'Lovelace' }, 'given_missing', false],
      // A part sent beside the full name: the parts are what was asked, so the two fields' words.
      [{ ...legacy, givenName: 'Ada', displayName: 'Ada Lovelace' }, 'family_missing', false],
      [{ ...ACCOUNT, familyName: '42' }, 'family_no_letter', false],
      [{ ...ACCOUNT, givenName: 'A'.repeat(30), familyName: 'L'.repeat(20) }, 'too_long', false],
      // The name a deleted account reads as is the app's, by either form, however it is cased.
      [{ ...ACCOUNT, givenName: 'Deleted', familyName: 'Skater' }, 'not_allowed', false],
      [{ ...legacy, displayName: 'deleted  SKATER' }, 'not_allowed', true],
      // No letter, said in the one field's words.
      [{ ...legacy, displayName: '-- Lovelace' }, 'given_no_letter', true],
    ];
    for (const [account, reason, oneField] of cases) {
      await expectNameRefusal(accept(as, { account }), reason, oneField);
    }
    expect(await records(t)).toEqual([]);
    expect(await as.query(api.profiles.current, {})).toBeNull();
    // The reading is still there: the same visit accepts once the name is put right.
    await accept(as, { account: { ...legacy, displayName: 'Ada Lovelace' } });
    expect((await as.query(api.profiles.current, {}))?.familyName).toBe('Lovelace');
  });
});

describe('completeKnowBeforeYouGo', () => {
  async function accepted(t: T, subject = 'user_ada') {
    const as = caller(t, subject);
    await readToEnd(as);
    await accept(as, { account: { ...ACCOUNT, username: subject.replace('user_', '') } });
    return as;
  }
  const complete = (
    as: ReturnType<T['withIdentity']>,
    claim = QUESTIONS_CLAIM,
    terms: typeof TERMS_CLAIM = TERMS_CLAIM,
  ) =>
    as.mutation(api.consent.completeKnowBeforeYouGo, {
      ...claim,
      ...terms,
      surface: 'ios',
      userAgent: 'Gli/1.0',
      clientSessionId: 'sess_q',
    });

  test('before any season opens: a record with season null, and the two fields', async () => {
    const t = harness();
    const as = await accepted(t);
    vi.setSystemTime(T0 + 5 * 60_000);
    expect(await complete(as)).toEqual({ season: null, repeat: false });
    const profile = await as.query(api.profiles.current, {});
    expect(profile).toMatchObject({
      knowBeforeYouGoAt: T0 + 5 * 60_000,
      knowBeforeYouGoVersion: KNOW_BEFORE_YOU_GO.version,
    });
    const record = (await records(t)).find((r) => r.kind === 'questions');
    expect(record).toMatchObject({
      kind: 'questions',
      profileId: profile?._id,
      clerkUserId: 'user_ada',
      identity: { fullName: 'Ada Lovelace', email: 'ada@example.test', dateOfBirth: ADULT_DOB },
      version: KNOW_BEFORE_YOU_GO.version,
      contentHash: KNOW_BEFORE_YOU_GO_SHA256,
      context: 'first_run',
      season: null,
      recordedAt: T0 + 5 * 60_000,
      surface: { value: 'ios', source: 'client_reported' },
      userAgent: { value: 'Gli/1.0', source: 'client_reported' },
      ipStatus: 'pending',
    });
    // No copy for the questions; terms-only fields absent.
    expect(record?.copyEmail).toBeUndefined();
    expect(record?.privacyVersion).toBeUndefined();
    const capture = (await scheduled(t)).filter((j) => j.name === 'consent:captureIp');
    expect(capture.map((j) => j.args[0])).toContainEqual({
      recordId: record?._id,
      clerkUserId: 'user_ada',
      clientSessionId: 'sess_q',
    });
  });

  test('with a live season: the season is recorded, and the next answer is a season one', async () => {
    const t = harness();
    await t.run((ctx) =>
      ctx.db.insert('imageryIngestSeasons', seasonRow('winter-2026-27', T0 - 3 * DAY)),
    );
    const as = await accepted(t);
    expect(await complete(as)).toEqual({ season: 'winter-2026-27', repeat: false });
    // The next winter opens; this skater's answers are last season's, so they are due again.
    await t.run((ctx) =>
      ctx.db.insert('imageryIngestSeasons', seasonRow('winter-2027-28', T0 + 360 * DAY)),
    );
    vi.setSystemTime(T0 + 400 * DAY);
    expect(await complete(as)).toEqual({ season: 'winter-2027-28', repeat: false });
    const contexts = (await records(t)).filter((r) => r.kind === 'questions').map((r) => r.context);
    expect(contexts).toEqual(['first_run', 'season']);
  });

  test('a reset season is not the season: the previous live one is recorded', async () => {
    const t = harness();
    const admin = await existingProfile(t, 'user_admin');
    await t.run(async (ctx) => {
      await ctx.db.insert('imageryIngestSeasons', seasonRow('winter-2025-26', T0 - 370 * DAY));
      await ctx.db.insert('imageryIngestSeasonsSuperseded', {
        ...seasonRow('winter-2026-27', T0 - 2 * DAY),
        supersededAt: T0 - DAY,
        supersededBy: admin,
      });
    });
    const as = await accepted(t);
    expect(await complete(as)).toEqual({ season: 'winter-2025-26', repeat: false });
  });

  test('a repeat while the questions aren’t due returns the last answer and writes nothing', async () => {
    const t = harness();
    await t.run((ctx) =>
      ctx.db.insert('imageryIngestSeasons', seasonRow('winter-2026-27', T0 - DAY)),
    );
    const as = await accepted(t);
    const first = T0 + 10_000;
    vi.setSystemTime(first);
    await complete(as);
    const questions = async () => (await records(t)).filter((r) => r.kind === 'questions');
    const scheduledIps = async () =>
      (await scheduled(t)).filter((j) => j.name === 'consent:captureIp').length;
    const ips = await scheduledIps();
    // A double tap, and a season row that lands under it: the answers still count toward it (they
    // are inside its 30 days), so the repeat answers what was recorded and writes nothing.
    await t.run((ctx) =>
      ctx.db.insert('imageryIngestSeasons', seasonRow('winter-2027-28', first + 1)),
    );
    vi.setSystemTime(first + 1_000);
    // Said to be a repeat, so a second tab doesn't count the completion again.
    expect(await complete(as)).toEqual({ season: 'winter-2026-27', repeat: true });
    // A minute on, an hour on, a month on — still not due, still nothing written.
    for (const later of [60_000, 60 * 60_000, 29 * DAY]) {
      vi.setSystemTime(first + later);
      expect(await complete(as)).toEqual({ season: 'winter-2026-27', repeat: true });
    }
    expect(await questions()).toHaveLength(1);
    expect(await scheduledIps()).toBe(ips);
    expect((await as.query(api.profiles.current, {}))?.knowBeforeYouGoAt).toBe(first);
    // Due again only when the season rule says so: a season opening past the 30 days.
    await t.run((ctx) =>
      ctx.db.insert('imageryIngestSeasons', seasonRow('winter-2028-29', first + 300 * DAY)),
    );
    vi.setSystemTime(first + 301 * DAY);
    expect(await complete(as)).toEqual({ season: 'winter-2028-29', repeat: false });
    expect(await questions()).toHaveLength(2);
  });

  test('a canceled deletion’s emptied row is refused until it is re-introduced', async () => {
    const t = harness();
    await existingProfile(t, 'user_back', {
      displayName: DELETED_DISPLAY_NAME,
      termsVersion: TERMS.version,
      termsAcceptedAt: T0 - DAY,
    });
    await expectRefusal(complete(caller(t, 'user_back')), 'account_required');
    expect(await records(t)).toEqual([]);
  });

  test('the terms first, the current questions, and the contributor gate', async () => {
    const t = harness();
    const beaId = await existingProfile(t, 'user_bea');
    const bea = caller(t, 'user_bea');
    await expectRefusal(complete(bea), 'terms_first');
    await t.run((ctx) => ctx.db.patch(beaId, { termsVersion: '2026-01-01' }));
    await expectRefusal(complete(bea), 'terms_first');
    expect(await records(t)).toEqual([]);
    const as = await accepted(t);
    await expectRefusal(complete(as, { ...QUESTIONS_CLAIM, hash: 'beef' }), 'client_outdated');
    await expectRefusal(
      complete(as, { ...QUESTIONS_CLAIM, version: '2020-01-01' }),
      'client_outdated',
    );
    await existingProfile(t, 'user_leaving', {
      termsVersion: TERMS.version,
      deletionRequestedAt: T0 - DAY,
    });
    await expect(complete(caller(t, 'user_leaving'))).rejects.toThrow(/scheduled for deletion/i);
    expect(await complete(caller(t, 'user_nobody')).catch((e: Error) => e.message)).toMatch(
      /not authenticated/i,
    );
  });

  test('an older build whose bundled terms are the profile’s old ones is told to update, not sent to the terms', async () => {
    const t = harness();
    // Accepted the 2026-01-01 terms on a build that bundled them; the server has moved on since.
    const OLD_TERMS = { termsVersion: '2026-01-01', termsHash: 'a'.repeat(64) };
    await existingProfile(t, 'user_bea', { termsVersion: OLD_TERMS.termsVersion });
    const bea = caller(t, 'user_bea');
    // That build routes itself to the questions (its version is the profile's). `terms_first`
    // would send it to terms its own reader can't open: it is told it is out of date instead.
    await expectRefusal(complete(bea, QUESTIONS_CLAIM, OLD_TERMS), 'client_outdated');
    // The server's version under another hash is no current claim either, nor the unpublished
    // sentinel.
    await expectRefusal(
      complete(bea, QUESTIONS_CLAIM, { termsVersion: TERMS.version, termsHash: 'beef' }),
      'client_outdated',
    );
    await expectRefusal(
      complete(bea, QUESTIONS_CLAIM, { termsVersion: TERMS.version, termsHash: 'unpublished' }),
      'client_outdated',
    );
    expect(await records(t)).toEqual([]);
    // A profile that has accepted the server's terms isn't asked about the client's: an old build
    // there never reaches the questions (its gate sends it to the terms, which refuse it), and the
    // questions don't depend on the terms' words.
    const as = await accepted(t);
    expect(await complete(as, QUESTIONS_CLAIM, OLD_TERMS)).toEqual({ season: null, repeat: false });
  });

  test('an older build’s published questions count, and the record names the words answered', async () => {
    const t = harness();
    const as = await accepted(t);
    // A phone built before the summer's edit: last year's words, by last year's hash.
    expect(await complete(as, LAST_YEAR)).toEqual({ season: null, repeat: false });
    const record = (await records(t)).find((r) => r.kind === 'questions');
    expect(record).toMatchObject({ version: LAST_YEAR.version, contentHash: LAST_YEAR.hash });
    expect((await as.query(api.profiles.current, {}))?.knowBeforeYouGoVersion).toBe(
      LAST_YEAR.version,
    );
    // A published version under another version's hash, or a version nobody published: refused.
    await expectRefusal(
      complete(as, { version: LAST_YEAR.version, hash: KNOW_BEFORE_YOU_GO_SHA256 }),
      'client_outdated',
    );
    await expectRefusal(
      complete(as, { version: '2099-01-01', hash: 'unpublished' }),
      'client_outdated',
    );
  });

  test('the season rule’s 30-day window, as the route reads it after a completion', async () => {
    // Answered 30 days before the opening, to the millisecond: it counts.
    const t = harness(T0 - KNOW_BEFORE_YOU_GO_EARLY_MS - 60_000);
    const as = await accepted(t);
    vi.setSystemTime(T0 - KNOW_BEFORE_YOU_GO_EARLY_MS);
    await complete(as);
    await t.run((ctx) => ctx.db.insert('imageryIngestSeasons', seasonRow('winter-2026-27', T0)));
    const profile = await as.query(api.profiles.current, {});
    const watch = await as.query(api.consent.watchAnchor, {});
    expect(profile?.knowBeforeYouGoAt).toBe(T0 - KNOW_BEFORE_YOU_GO_EARLY_MS);
    expect(knowBeforeYouGoDue(profile?.knowBeforeYouGoAt, watch)).toBeNull();
    // One millisecond earlier would not have.
    expect(knowBeforeYouGoDue((profile?.knowBeforeYouGoAt ?? 0) - 1, watch)).toBe('season');
  });
});

describe('advanceWelcome', () => {
  test('home → profile → done; a stale step is a no-op', async () => {
    const t = harness();
    const as = caller(t);
    await readToEnd(as);
    await accept(as, { account: ACCOUNT });
    expect(await as.mutation(api.consent.advanceWelcome, { from: 'profile' })).toEqual({
      welcomeStep: 'home',
    });
    expect(await as.mutation(api.consent.advanceWelcome, { from: 'home' })).toEqual({
      welcomeStep: 'profile',
    });
    expect(await as.mutation(api.consent.advanceWelcome, { from: 'home' })).toEqual({
      welcomeStep: 'profile',
    });
    expect(await as.mutation(api.consent.advanceWelcome, { from: 'profile' })).toEqual({
      welcomeStep: null,
    });
    expect((await as.query(api.profiles.current, {}))?.welcomeStep).toBeUndefined();
    expect(await as.mutation(api.consent.advanceWelcome, { from: 'profile' })).toEqual({
      welcomeStep: null,
    });
  });

  test('the contributor gate', async () => {
    const t = harness();
    await existingProfile(t, 'user_leaving', { deletionRequestedAt: T0, welcomeStep: 'home' });
    await expect(
      caller(t, 'user_leaving').mutation(api.consent.advanceWelcome, { from: 'home' }),
    ).rejects.toThrow(/scheduled for deletion/i);
  });
});

describe('latestTermsReceipt', () => {
  test('null without a profile or an acceptance', async () => {
    const t = harness();
    expect(await caller(t).query(api.consent.latestTermsReceipt, {})).toBeNull();
    await existingProfile(t, 'user_bea');
    expect(await caller(t, 'user_bea').query(api.consent.latestTermsReceipt, {})).toBeNull();
  });

  test("maps the copy's send: pending, sent for accepted and unknown, not_sent for rejected", async () => {
    const t = harness();
    const as = caller(t);
    await readToEnd(as);
    const { recordId } = await accept(as, { account: ACCOUNT });
    expect(await as.query(api.consent.latestTermsReceipt, {})).toEqual({
      email: 'ada@example.test',
      copy: 'pending',
    });
    for (const [status, copy] of [
      ['accepted', 'sent'],
      ['unknown', 'sent'],
      ['rejected', 'not_sent'],
    ] as const) {
      await t.run((ctx) => ctx.db.patch(recordId, { copyEmail: { status, at: T0 } }));
      expect(await as.query(api.consent.latestTermsReceipt, {})).toEqual({
        email: 'ada@example.test',
        copy,
      });
    }
  });

  test('the newest acceptance answers, and a missing address reads null', async () => {
    const t = harness();
    const id = await existingProfile(t, 'user_bea');
    const as = caller(t, 'user_bea', null);
    await readToEnd(as);
    await accept(as);
    expect(await as.query(api.consent.latestTermsReceipt, {})).toEqual({
      email: null,
      copy: 'pending',
    });
    await t.run((ctx) => ctx.db.patch(id, { termsVersion: '2026-01-01', email: 'bea@new.test' }));
    vi.setSystemTime(T0 + DAY);
    await readToEnd(as);
    await accept(as);
    expect((await as.query(api.consent.latestTermsReceipt, {}))?.email).toBe('bea@new.test');
  });
});

describe('a record whose hash is not in the ledger', () => {
  /**
   * The general rule: routing, the questions, the receipt and the export never read a record's stored
   * hash — the route and the questions compare versions, and the record is shown and exported as it
   * was sealed — so a record whose hash no ledger line names changes nothing for its account. What
   * prompted it: the 2026-11-24 terms were corrected in place before launch (the one exception
   * `TERMS_HASHES` records), and the founder's dev acceptance kept the earlier text's hash. The
   * fixture borrows that hash and today's version; the rule doesn't depend on either.
   */
  const EARLIER_HASH = 'dba06b83fd70e1b8376fc420df5b3a623d4bd9c6dc6f9dbd990f3e9e420e3010';

  test('routes past the terms, answers the questions, and keeps the record as sealed', async () => {
    const t = harness();
    expect(Object.values(TERMS_HASHES)).not.toContain(EARLIER_HASH);
    const id = await existingProfile(t, 'user_founder', {
      termsVersion: TERMS.version,
      termsAcceptedAt: T0 - 60_000,
    });
    const recordId = await t.run((ctx) =>
      ctx.db.insert('consentRecords', {
        kind: 'terms',
        profileId: id,
        clerkUserId: 'user_founder',
        identity: { fullName: 'Bea Old-Timer', email: 'f@example.test', dateOfBirth: ADULT_DOB },
        version: TERMS.version,
        contentHash: EARLIER_HASH,
        privacyVersion: PRIVACY_NOTICE_VERSION,
        privacyHash: PRIVACY_NOTICE_SHA256,
        context: 'returning',
        openedAt: T0 - 120_000,
        reachedEndAt: T0 - 90_000,
        recordedAt: T0 - 60_000,
        surface: { value: 'web', source: 'client_reported' },
        ipStatus: 'unavailable',
        ipUnavailable: 'no_key',
        copyEmail: { status: 'accepted', at: T0 - 30_000 },
      }),
    );
    const as = caller(t, 'user_founder', 'f@example.test');
    const route = async () =>
      resolveEntryRoute({
        isLoaded: true,
        isSignedIn: true,
        convex: 'confirmed',
        profile: await as.query(api.profiles.current, {}),
        watch: await as.query(api.consent.watchAnchor, {}),
        now: T0,
      });

    // The route compares versions, so the terms are not asked for again: the questions are next.
    expect(await route()).toBe('questions');
    // The receipt reads the record as it is.
    expect(await as.query(api.consent.latestTermsReceipt, {})).toEqual({
      email: 'f@example.test',
      copy: 'sent',
    });
    // The questions take the current build's claim, and a stale tab's earlier-words claim too: the
    // terms claim is only consulted when the profile's version is behind.
    expect(await complete(as)).toEqual({ season: null, repeat: false });
    expect(await route()).toBe('app');
    await t.run((ctx) => ctx.db.patch(id, { knowBeforeYouGoAt: undefined }));
    expect(await complete(as, { termsVersion: TERMS.version, termsHash: EARLIER_HASH })).toEqual({
      season: null,
      repeat: false,
    });

    // Accepting again records nothing: the acceptance at this version is returned, and a reading
    // left from before the reader stopped writing for an accepted account (dev holds one beside the
    // 2026-11-24 record) is discarded rather than kept for a later acceptance.
    const before = (await records(t)).length;
    await t.run((ctx) =>
      ctx.db.insert('termsReadings', {
        clerkUserId: 'user_founder',
        termsVersion: TERMS.version,
        openedAt: T0 - 20_000,
        reachedEndAt: T0 - 10_000,
        reachedEndVia: 'inline',
        surface: 'web',
      }),
    );
    expect(await accept(as)).toEqual({ recordId, repeat: true });
    expect((await records(t)).length).toBe(before);
    expect((await t.run((ctx) => ctx.db.get(recordId)))?.contentHash).toBe(EARLIER_HASH);
    expect(await readings(t)).toEqual([]);

    // The export carries the record with the hash it was sealed with.
    const bundle = await t.query(internal.dataExport.collect, { userId: id });
    expect(bundle.consentRecords.find((r) => r.kind === 'terms')).toMatchObject({
      version: TERMS.version,
      contentHash: EARLIER_HASH,
    });
  });

  function complete(
    as: ReturnType<T['withIdentity']>,
    terms: { termsVersion: string; termsHash: string } = TERMS_CLAIM,
  ) {
    return as.mutation(api.consent.completeKnowBeforeYouGo, {
      ...QUESTIONS_CLAIM,
      ...terms,
      surface: 'web',
    });
  }
});

describe('a reading never outlives the acceptance it was for', () => {
  /**
   * A reading is the evidence for one acceptance. An account that has already accepted this version
   * has nothing for a reading to become, so none is written for it, and a repeat acceptance discards
   * any it finds; a canceled deletion discards the subject's readings, since its emptied row must
   * accept again on a reading made after the cancel. Otherwise a leftover row would wait — the 30-day
   * prune, or the finalize stage — for the next acceptance that needs one: a canceled deletion's
   * re-introduction, which would seal a record with an earlier visit's stamps and no fresh reading.
   * Each of the three is held by a test below that fails without it.
   */
  async function acceptedAccount(t: T) {
    const as = caller(t);
    await readToEnd(as);
    const { recordId } = await accept(as, { account: ACCOUNT });
    return { as, recordId };
  }

  async function deleteAndCancel(as: ReturnType<T['withIdentity']>, at: number) {
    vi.setSystemTime(at);
    await as.mutation(api.accountDeletion.requestDeletion, {});
    vi.setSystemTime(at + DAY);
    await as.mutation(api.accountDeletion.cancelDeletion, {});
  }

  const REINTRODUCED = { displayName: 'Ada Again', username: 'Ada_L', dateOfBirth: ADULT_DOB };

  test('a canceled deletion re-accepts only on a fresh reading, stamped by the new visit', async () => {
    const t = harness();
    const { as } = await acceptedAccount(t);
    // A reading left after the acceptance, written before the reader stopped writing for an
    // accepted account (dev holds one): opened and read to the end a minute on.
    await t.run((ctx) =>
      ctx.db.insert('termsReadings', {
        clerkUserId: 'user_ada',
        termsVersion: TERMS.version,
        openedAt: T0 + 60_000,
        reachedEndAt: T0 + 60_000,
        reachedEndVia: 'inline',
        surface: 'web',
      }),
    );

    await deleteAndCancel(as, T0 + 2 * DAY);
    const profile = await as.query(api.profiles.current, {});
    expect(profile?.termsVersion).toBe(TERMS.version);
    expect(
      resolveEntryRoute({
        isLoaded: true,
        isSignedIn: true,
        convex: 'confirmed',
        profile,
        watch: null,
        now: T0,
      }),
    ).toBe('account');

    // The re-introduction finds no reading from the earlier visit: it must read the terms again.
    vi.setSystemTime(T0 + 5 * DAY);
    await expectRefusal(accept(as, { account: REINTRODUCED }), 'terms_not_read');
    await readToEnd(as);
    vi.setSystemTime(T0 + 5 * DAY + 30_000);
    const again = await accept(as, { account: REINTRODUCED });
    expect(again.repeat).toBe(false);
    expect(await t.run((ctx) => ctx.db.get(again.recordId))).toMatchObject({
      context: 'reintroduced',
      openedAt: T0 + 5 * DAY,
      reachedEndAt: T0 + 5 * DAY,
      recordedAt: T0 + 5 * DAY + 30_000,
    });
    expect(await readings(t)).toEqual([]);
  });

  test('a reading from before a deletion request never seals the re-introduction', async () => {
    // An account that owed an acceptance reads the terms to the end and leaves without accepting;
    // then it asks to be deleted and cancels. Its emptied row must accept again, on a new reading.
    const t = harness();
    await existingProfile(t, 'user_bea');
    const bea = caller(t, 'user_bea');
    vi.setSystemTime(T0 + 60_000);
    await readToEnd(bea);
    expect(await readings(t)).toHaveLength(1);
    await deleteAndCancel(bea, T0 + 2 * DAY);
    expect(await readings(t)).toEqual([]);

    const back = { displayName: 'Bea Again', username: 'bea', dateOfBirth: ADULT_DOB };
    vi.setSystemTime(T0 + 4 * DAY);
    await expectRefusal(accept(bea, { account: back }), 'terms_not_read');
    await readToEnd(bea);
    vi.setSystemTime(T0 + 4 * DAY + 30_000);
    const { recordId } = await accept(bea, { account: back });
    expect(await t.run((ctx) => ctx.db.get(recordId))).toMatchObject({
      context: 'reintroduced',
      openedAt: T0 + 4 * DAY,
      reachedEndAt: T0 + 4 * DAY,
    });
  });

  test('a cancel discards only the canceling account’s readings', async () => {
    const t = harness();
    await existingProfile(t, 'user_bea');
    await existingProfile(t, 'user_cy');
    const bea = caller(t, 'user_bea');
    await readToEnd(bea);
    await readToEnd(caller(t, 'user_cy'));
    await deleteAndCancel(bea, T0 + DAY);
    expect((await readings(t)).map((r) => r.clerkUserId)).toEqual(['user_cy']);
  });

  test('an accepted account’s open and end write no reading, and answer as they do today', async () => {
    const t = harness();
    const { as } = await acceptedAccount(t);
    expect(await readings(t)).toEqual([]);
    vi.setSystemTime(T0 + 60_000);
    expect(await as.mutation(api.consent.openTerms, { ...TERMS_CLAIM, surface: 'web' })).toBeNull();
    expect(
      await as.mutation(api.consent.reachTermsEnd, { ...TERMS_CLAIM, via: 'fullscreen' }),
    ).toBeNull();
    expect(await readings(t)).toEqual([]);
    // Words other than the server's are still refused first: the build is out of date either way.
    await expectRefusal(
      as.mutation(api.consent.openTerms, { ...TERMS_CLAIM, termsHash: 'beef', surface: 'web' }),
      'client_outdated',
    );
    // A pending deletion at this version is accepted too: nothing is written while it waits.
    await as.mutation(api.accountDeletion.requestDeletion, {});
    await as.mutation(api.consent.openTerms, { ...TERMS_CLAIM, surface: 'web' });
    expect(await readings(t)).toEqual([]);
    // Canceled, the emptied row has to accept again, so its reading is written as for anyone.
    await as.mutation(api.accountDeletion.cancelDeletion, {});
    await as.mutation(api.consent.openTerms, { ...TERMS_CLAIM, surface: 'web' });
    expect(await readings(t)).toHaveLength(1);
  });

  test('a row at this version with no acceptance on record still reads, and accepts', async () => {
    // The inbox seed's people are born routed, with a version and no record: nothing here is a
    // repeat, so their readings and acceptances work as for an account from before the terms.
    const t = harness();
    await existingProfile(t, 'user_bea', { termsVersion: TERMS.version });
    const as = caller(t, 'user_bea');
    await readToEnd(as);
    expect(await readings(t)).toHaveLength(1);
    const { recordId, repeat } = await accept(as);
    expect(repeat).toBe(false);
    expect(await readings(t)).toEqual([]);
    // No version changed: an existing account's first acceptance on record is `returning`.
    expect((await t.run((ctx) => ctx.db.get(recordId)))?.context).toBe('returning');
  });

  test('a leftover reading is discarded by a repeat acceptance', async () => {
    const t = harness();
    const { as, recordId } = await acceptedAccount(t);
    // A row written before this rule, as dev holds one: opened and read to the end after the
    // acceptance.
    await t.run((ctx) =>
      ctx.db.insert('termsReadings', {
        clerkUserId: 'user_ada',
        termsVersion: TERMS.version,
        openedAt: T0 + 60_000,
        reachedEndAt: T0 + 90_000,
        reachedEndVia: 'inline',
        surface: 'web',
      }),
    );
    // Another account's reading is not this caller's to discard.
    await t.run((ctx) =>
      ctx.db.insert('termsReadings', {
        clerkUserId: 'user_other',
        termsVersion: TERMS.version,
        openedAt: T0 + 60_000,
        surface: 'web',
      }),
    );
    expect(await accept(as)).toEqual({ recordId, repeat: true });
    expect((await readings(t)).map((r) => r.clerkUserId)).toEqual(['user_other']);
  });
});

describe('the retention sweeps', () => {
  test('pruneReadings deletes readings opened more than 30 days ago, and no others', async () => {
    const t = harness();
    await t.run(async (ctx) => {
      for (const [who, openedAt] of [
        ['old', T0 - READING_TTL_MS - 1],
        ['edge', T0 - READING_TTL_MS],
        ['new', T0 - DAY],
      ] as const) {
        await ctx.db.insert('termsReadings', {
          clerkUserId: who,
          termsVersion: TERMS.version,
          openedAt,
          surface: 'web',
        });
      }
    });
    expect(await t.mutation(internal.consent.pruneReadings, {})).toMatchObject({ deleted: 1 });
    expect((await readings(t)).map((r) => r.clerkUserId).sort()).toEqual(['edge', 'new']);
  });

  test('pruneReadings goes again at once when its page was full', async () => {
    const t = harness();
    await t.run(async (ctx) => {
      for (let i = 0; i < CONSENT_SWEEP_PAGE + 3; i++) {
        await ctx.db.insert('termsReadings', {
          clerkUserId: `u${i}`,
          termsVersion: TERMS.version,
          openedAt: T0 - READING_TTL_MS - 1 - i,
          surface: 'web',
        });
      }
    });
    expect(await t.mutation(internal.consent.pruneReadings, {})).toMatchObject({
      deleted: CONSENT_SWEEP_PAGE,
    });
    expect((await scheduled(t)).map((j) => j.name)).toContain('consent:pruneReadings');
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await readings(t)).toEqual([]);
  });

  /** A record as finalization leaves one (severed, `purgeAt` set), or live (neither). */
  function recordFixture(purgeAt?: number) {
    return {
      kind: 'terms' as const,
      identity: { fullName: 'X', dateOfBirth: ADULT_DOB },
      version: TERMS.version,
      contentHash: TERMS_SHA256,
      context: 'first_run' as const,
      recordedAt: T0 - 3000 * DAY,
      surface: { value: 'web' as const, source: 'client_reported' as const },
      ipStatus: 'unavailable' as const,
      ...(purgeAt !== undefined ? { severedAt: purgeAt - 2191 * DAY, purgeAt } : {}),
    };
  }

  test('purgeDue deletes due records and never one without purgeAt (the optional-index trap)', async () => {
    const t = harness();
    const ids = await t.run(async (ctx) => ({
      live: await ctx.db.insert('consentRecords', recordFixture()),
      due: await ctx.db.insert('consentRecords', recordFixture(T0 - 1)),
      now: await ctx.db.insert('consentRecords', recordFixture(T0)),
      later: await ctx.db.insert('consentRecords', recordFixture(T0 + 1)),
    }));
    expect(await t.mutation(internal.consent.purgeDue, {})).toMatchObject({ deleted: 2 });
    const left = (await records(t)).map((r) => r._id).sort();
    expect(left).toEqual([ids.live, ids.later].sort());
  });

  test('purgeDue never loops on a full page its re-check skips whole', async () => {
    const t = harness();
    await t.run(async (ctx) => {
      // Dated but never severed: no writer makes one (the guard), and the re-check keeps it.
      for (let i = 0; i < CONSENT_SWEEP_PAGE; i++) {
        const { severedAt: _s, ...unsevered } = recordFixture(T0 - 1 - i);
        await ctx.db.insert('consentRecords', unsevered);
      }
    });
    expect(await t.mutation(internal.consent.purgeDue, {})).toMatchObject({ deleted: 0 });
    expect((await scheduled(t)).map((j) => j.name)).not.toContain('consent:purgeDue');
    expect(await records(t)).toHaveLength(CONSENT_SWEEP_PAGE);
  });

  test('purgeDue is bounded, and goes again at once when its page was full', async () => {
    const t = harness();
    await t.run(async (ctx) => {
      for (let i = 0; i < 40; i++) await ctx.db.insert('consentRecords', recordFixture());
      for (let i = 0; i < CONSENT_SWEEP_PAGE + 2; i++) {
        await ctx.db.insert('consentRecords', recordFixture(T0 - 1 - i));
      }
    });
    expect(await t.mutation(internal.consent.purgeDue, {})).toMatchObject({
      deleted: CONSENT_SWEEP_PAGE,
    });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    // Only the forty live records are left.
    const left = await records(t);
    expect(left).toHaveLength(40);
    expect(left.every((r) => r.purgeAt === undefined)).toBe(true);
  });
});

describe('the CLI lookups', () => {
  test('by account and by email, newest first, including a severed record', async () => {
    const t = harness();
    const as = caller(t, 'user_ada', 'Ada@Example.test');
    await readToEnd(as);
    const { recordId: first } = await accept(as, { account: ACCOUNT });
    const profile = await as.query(api.profiles.current, {});
    const severed = await t.run((ctx) =>
      ctx.db.insert('consentRecords', {
        kind: 'questions',
        identity: { fullName: 'Ada', email: 'ada@example.test', dateOfBirth: ADULT_DOB },
        version: KNOW_BEFORE_YOU_GO.version,
        contentHash: KNOW_BEFORE_YOU_GO_SHA256,
        context: 'first_run',
        recordedAt: T0 + DAY,
        season: null,
        surface: { value: 'web', source: 'client_reported' },
        ipStatus: 'pending',
        severedAt: T0 + 2 * DAY,
        purgeAt: T0 + 3 * DAY,
      }),
    );
    expect(
      (
        await t.query(internal.consent.recordsFor, { profileId: profile?._id as Id<'profiles'> })
      ).map((r) => r._id),
    ).toEqual([first]);
    expect(
      (await t.query(internal.consent.recordsByEmail, { email: ' Ada@Example.test ' })).map(
        (r) => r._id,
      ),
    ).toEqual([severed, first]);
  });

  test('past the cap, the newest records come back — of either kind, by account and by email', async () => {
    const t = harness();
    const id = await existingProfile(t, 'user_many', { email: 'many@example.test' });
    // Twice the cap, the kinds interleaved in time: the newest LOOKUP_CAP are the top half.
    const total = LOOKUP_CAP * 2;
    await t.run(async (ctx) => {
      for (let i = 0; i < total; i++) {
        const kind = i % 2 === 0 ? ('terms' as const) : ('questions' as const);
        await ctx.db.insert('consentRecords', {
          kind,
          profileId: id,
          clerkUserId: 'user_many',
          identity: { fullName: 'Many', email: 'many@example.test', dateOfBirth: ADULT_DOB },
          version: kind === 'terms' ? TERMS.version : KNOW_BEFORE_YOU_GO.version,
          contentHash: kind === 'terms' ? TERMS_SHA256 : KNOW_BEFORE_YOU_GO_SHA256,
          context: kind === 'terms' ? 'returning' : 'season',
          recordedAt: T0 + i * 1000,
          ...(kind === 'questions' ? { season: null } : {}),
          surface: { value: 'web', source: 'client_reported' },
          ipStatus: 'pending',
        });
      }
    });
    const newest = Array.from({ length: LOOKUP_CAP }, (_, k) => T0 + (total - 1 - k) * 1000);
    const byAccount = await t.query(internal.consent.recordsFor, { profileId: id });
    expect(byAccount.map((r) => r.recordedAt)).toEqual(newest);
    const byEmail = await t.query(internal.consent.recordsByEmail, { email: 'many@example.test' });
    expect(byEmail.map((r) => r.recordedAt)).toEqual(newest);
  });
});
