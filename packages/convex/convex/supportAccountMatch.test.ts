/**
 * **An emailed ticket's sender matched to an account, and the one thing a match does** (B06, D430,
 * D432): `lib/supportAccountMatch.accountForEmail` (regardless of case, exactly one live account,
 * never through the non-sparse index's `undefined` rows) and `notifyEmailArrived`, reached from email
 * in's own filing (`supportInbound.file`): one in-app notice, only with a passed sender check, a
 * single match and the toggle on; never for an answer in a thread; never twice; nothing written to
 * the ticket; never pushed or emailed (`notificationDelivery.loadForDelivery`).
 */

import {
  describeNotification,
  INBOUND_PER_TICKET_TOTAL,
  MAX_EMAIL_ADDRESS_LENGTH,
  NOTIFICATION_TYPES,
  type NotificationType,
} from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { NOTIFICATION_PREF_DEFAULTS } from './lib/enums';
import { profileEmailKeyOf } from './lib/profileEmail';
import { SEED_CLERK_PREFIX } from './lib/seedPeople';
import { accountForEmail } from './lib/supportAccountMatch';
import type { FetchedEmail } from './lib/supportInbound';
import { inboundByEmailId, profilesByEmailKey, ticketsFromEmail } from './lib/supportLookups';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const T0 = Date.UTC(2026, 11, 14, 15, 0, 0);

function harness() {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  return convexTest(schema, modules);
}
type T = ReturnType<typeof harness>;

beforeEach(() => {
  vi.stubEnv('SUPPORT_INBOUND_EMAIL', 'support+dev@skate.report');
  vi.stubEnv('RESEND_API_KEY', '');
  vi.stubEnv('CLERK_SECRET_KEY', '');
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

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
      notificationPrefs: { ...NOTIFICATION_PREF_DEFAULTS },
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role: 'member',
      status: 'active',
      createdAt: T0,
      ...extra,
    }),
  );
}

const SAM = { email: 'Sam@Example.test', emailKey: 'sam@example.test' };
const match = (t: T, address: string) => t.run((ctx) => accountForEmail(ctx, address));

describe('accountForEmail', () => {
  test('finds the one account beside every profile with no address (the index is not sparse)', async () => {
    const t = harness();
    // Profiles with no address sit in `by_email_key` under `undefined`, sorted first: a bare range
    // would have matched every one of them.
    for (let i = 0; i < 5; i++) await profile(t);
    const sam = await profile(t, { ...SAM, username: 'sam' });
    expect(await match(t, 'sam@example.test')).toEqual({
      profileId: sam,
      username: 'sam',
      standing: 'active',
    });
    // The empty probe and the whitespace probe read nothing at all, not the addressless rows.
    expect(await match(t, '')).toBeNull();
    expect(await match(t, '   ')).toBeNull();
    expect(await t.run((ctx) => profilesByEmailKey(ctx, ''))).toEqual([]);
  });

  test('matches regardless of case and surrounding space', async () => {
    const t = harness();
    const sam = await profile(t, SAM);
    for (const probe of ['SAM@EXAMPLE.TEST', ' sam@Example.test ', '\tSam@example.TEST\n']) {
      expect((await match(t, probe))?.profileId, probe).toBe(sam);
    }
    expect(await match(t, 'sam@example.tes')).toBeNull();
  });

  test('an address on two accounts is no match', async () => {
    const t = harness();
    await profile(t, SAM);
    await profile(t, { email: 'SAM@example.test', emailKey: 'sam@example.test' });
    expect(await match(t, 'sam@example.test')).toBeNull();
  });

  test('never a deleted, deleting or deletion-pending account', async () => {
    const t = harness();
    await profile(t, { ...SAM, status: 'deleted' });
    expect(await match(t, 'sam@example.test')).toBeNull();
    const t2 = harness();
    await profile(t2, { ...SAM, status: 'deleting' });
    expect(await match(t2, 'sam@example.test')).toBeNull();
    const t3 = harness();
    await profile(t3, { ...SAM, deletionRequestedAt: T0 - 1 });
    expect(await match(t3, 'sam@example.test')).toBeNull();
  });

  test('says a suspended or banned account’s standing', async () => {
    const t = harness();
    await profile(t, { ...SAM, status: 'suspended', suspendedUntil: T0 + 1 });
    expect((await match(t, 'sam@example.test'))?.standing).toBe('suspended');
    const t2 = harness();
    await profile(t2, { ...SAM, status: 'banned' });
    expect((await match(t2, 'sam@example.test'))?.standing).toBe('banned');
  });

  test('an address of maximum length, and past it, read without throwing', async () => {
    const t = harness();
    const longest = `${'a'.repeat(MAX_EMAIL_ADDRESS_LENGTH - '@x.test'.length)}@x.test`;
    const id = await profile(t, { email: longest, emailKey: longest });
    expect((await match(t, longest.toUpperCase()))?.profileId).toBe(id);
    expect(await match(t, `${'b'.repeat(100_000)}@x.test`)).toBeNull();
  });
});

// ── The notice, through email in's own filing ───────────────────────────────────────────────────

let mail = 0;
function fetched(emailAuth: FetchedEmail['emailAuth']): FetchedEmail {
  mail++;
  return {
    kind: 'email',
    body: 'Hi, my account is locked.',
    bodyCut: false,
    fromName: 'Sam',
    subject: 'Help',
    emailAuth,
    class: 'person',
    inReplyTo: [],
    references: [],
    messageId: `<m${mail}@example.test>`,
    attachments: [],
  };
}

/** One inbound email from `from`, accepted and pending, then filed. */
async function fileEmail(
  t: T,
  from: string,
  got: FetchedEmail | { kind: 'tooLarge' },
  token?: string,
) {
  mail++;
  const inboundId = await t.run((ctx) =>
    ctx.db.insert('supportInbound', {
      emailId: `e${mail}`,
      receivedAt: Date.now(),
      fromEmail: from,
      ...(token !== undefined ? { token } : {}),
      outcome: 'pending',
      attempts: 0,
    }),
  );
  const outcome = await t.mutation(internal.supportInbound.file, { inboundId, fetched: got });
  return { inboundId, outcome };
}

const notices = (t: T) =>
  t.run((ctx) =>
    ctx.db
      .query('notifications')
      .filter((q) => q.eq(q.field('type'), 'support_email_received'))
      .collect(),
  );

describe('notifyEmailArrived, at the filing of a new emailed ticket', () => {
  test('a passed check and one account: one notice, holding nothing of the email', async () => {
    const t = harness();
    const sam = await profile(t, SAM);
    const { outcome } = await fileEmail(t, 'sam@example.test', fetched('pass'));
    expect(outcome.outcome).toBe('ticket');
    const rows = await notices(t);
    expect(rows).toHaveLength(1);
    const [row] = rows;
    expect(row?.userId).toBe(sam);
    // No address, no subject, no sender-check result, no ticket id.
    expect(row?.payload).toEqual({ kind: 'email_arrived' });
    expect(row?.pushedAt).toBeUndefined();
    expect(row?.emailedAt).toBeUndefined();
    // Nothing scheduled to carry it anywhere: the in-app list is all it reaches.
    const jobs = await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect());
    expect(jobs.some((j) => j.name.includes('notificationDelivery'))).toBe(false);
  });

  test('fail and unknown send nothing; nor does a mail too large to read', async () => {
    const t = harness();
    await profile(t, SAM);
    await fileEmail(t, 'sam@example.test', fetched('fail'));
    await fileEmail(t, 'sam@example.test', fetched('unknown'));
    vi.setSystemTime(T0 + 2 * 3_600_000);
    await fileEmail(t, 'sam@example.test', { kind: 'tooLarge' });
    expect(await notices(t)).toEqual([]);
  });

  test('no match, or two accounts on the address: nothing', async () => {
    const t = harness();
    await profile(t, { email: 'other@example.test', emailKey: 'other@example.test' });
    await fileEmail(t, 'sam@example.test', fetched('pass'));
    await profile(t, SAM);
    await profile(t, SAM);
    await fileEmail(t, 'sam@example.test', fetched('pass'));
    expect(await notices(t)).toEqual([]);
  });

  test('the toggle off: nothing', async () => {
    const t = harness();
    const prefs = { ...NOTIFICATION_PREF_DEFAULTS, supportEmailReceived: false };
    await profile(t, { ...SAM, notificationPrefs: prefs });
    await fileEmail(t, 'sam@example.test', fetched('pass'));
    expect(await notices(t)).toEqual([]);
  });

  test('a suspended and a banned account each still get it; a fake seeded person never does', async () => {
    const t = harness();
    const susp = await profile(t, {
      email: 'sus@example.test',
      emailKey: 'sus@example.test',
      status: 'suspended',
      suspendedUntil: T0 + 86_400_000,
    });
    const banned = await profile(t, {
      email: 'ban@example.test',
      emailKey: 'ban@example.test',
      status: 'banned',
    });
    await profile(t, {
      clerkUserId: `${SEED_CLERK_PREFIX}ada`,
      email: 'seed@example.test',
      emailKey: 'seed@example.test',
    });
    await fileEmail(t, 'sus@example.test', fetched('pass'));
    await fileEmail(t, 'ban@example.test', fetched('pass'));
    await fileEmail(t, 'seed@example.test', fetched('pass'));
    expect((await notices(t)).map((n) => n.userId).sort()).toEqual([susp, banned].sort());
  });

  test('once per ticket: filing the same email again writes no second notice', async () => {
    const t = harness();
    await profile(t, SAM);
    const { inboundId } = await fileEmail(t, 'sam@example.test', fetched('pass'));
    const again = await t.mutation(internal.supportInbound.file, {
      inboundId,
      fetched: fetched('pass'),
    });
    expect(again).toEqual({ outcome: 'skipped' });
    expect(await notices(t)).toHaveLength(1);
  });

  test('an answer that joins its ticket never notifies', async () => {
    const t = harness();
    await profile(t, SAM);
    const { outcome } = await fileEmail(t, 'sam@example.test', fetched('pass'));
    if (outcome.outcome !== 'ticket') throw new Error('not filed');
    const ticket = await t.run((ctx) => ctx.db.get(outcome.ticketId));
    const answer = await fileEmail(t, 'sam@example.test', fetched('pass'), ticket?.threadToken);
    expect(answer.outcome.outcome).toBe('threaded');
    expect(await notices(t)).toHaveLength(1);
  });

  test('a match writes nothing to the ticket: the same fields as a ticket with no match', async () => {
    const t = harness();
    const ticketOf = async (from: string) => {
      const { outcome } = await fileEmail(t, from, fetched('pass'));
      if (outcome.outcome !== 'ticket') throw new Error('not filed');
      return t.run((ctx) => ctx.db.get(outcome.ticketId));
    };
    await profile(t, SAM);
    const matched = await ticketOf('sam@example.test');
    const unmatched = await ticketOf('nobody@example.test');
    expect(matched?.userId).toBeUndefined();
    expect(matched?.clerkUserId).toBeUndefined();
    expect(matched?.fromEmail).toBe('sam@example.test');
    expect(Object.keys(matched ?? {}).sort()).toEqual(Object.keys(unmatched ?? {}).sort());
  });

  test('the person reads it in their list: its words, and nowhere to go', async () => {
    const t = harness();
    await profile(t, { ...SAM, clerkUserId: 'user_sam' });
    await fileEmail(t, 'sam@example.test', fetched('pass'));
    const as = t.withIdentity({ subject: 'user_sam' });
    const list = await as.query(api.notifications.list, {
      paginationOpts: { numItems: 10, cursor: null },
      knows: [...NOTIFICATION_TYPES],
    });
    expect(list.page).toHaveLength(1);
    const [view] = list.page;
    expect(view?.type).toBe('support_email_received');
    if (view === undefined) throw new Error('no view');
    expect(describeNotification(view)).toEqual({
      title: 'We got your email',
      detail: 'It reached Gli support. We’ll answer by email.',
      target: null,
    });
    expect(await as.query(api.notifications.unreadCount, {})).toBe(1);
    // An older build, whose core lacks the type, reads it as the plain unknown row.
    const old = await as.query(api.notifications.list, {
      paginationOpts: { numItems: 10, cursor: null },
    });
    expect(old.page[0]?.type).toBe('unknown');
  });

  test('a stored row of the type in a shape this code does not write reads as unknown', async () => {
    const t = harness();
    const id = await profile(t, { clerkUserId: 'user_x' });
    await t.run((ctx) =>
      ctx.db.insert('notifications', {
        userId: id,
        type: 'support_email_received',
        payload: { kind: 'something_else' },
        createdAt: T0,
      }),
    );
    const list = await t.withIdentity({ subject: 'user_x' }).query(api.notifications.list, {
      paginationOpts: { numItems: 10, cursor: null },
      knows: [...NOTIFICATION_TYPES],
    });
    expect(list.page[0]?.type).toBe('unknown');
  });
});

describe('the push sender', () => {
  test('never pushes or emails the in-app-only type, and every other type still pushes', async () => {
    const t = harness();
    const id = await profile(t, { email: 'p@example.test', emailKey: 'p@example.test' });
    await t.run((ctx) =>
      ctx.db.insert('pushTokens', {
        userId: id,
        token: 'ExponentPushToken[test]',
        platform: 'android',
        createdAt: T0,
        lastSeenAt: T0,
      }),
    );
    const ids = new Map<Id<'notifications'>, NotificationType>();
    for (const type of NOTIFICATION_TYPES) {
      const payload = type === 'support_email_received' ? { kind: 'email_arrived' } : {};
      const row = await t.run((ctx) =>
        ctx.db.insert('notifications', { userId: id, type, payload, createdAt: T0 }),
      );
      ids.set(row, type);
    }
    const out = await t.query(internal.notificationDelivery.loadForDelivery, {
      notificationIds: [...ids.keys()],
    });
    expect(out).toHaveLength(NOTIFICATION_TYPES.length);
    for (const d of out) {
      const type = ids.get(d.notificationId);
      if (type === 'support_email_received') {
        expect(d.push, type).toBeNull();
        expect(d.email, type).toBeNull();
      } else {
        expect(d.push, type).toHaveLength(1);
      }
    }
  });
});

describe('the toggle', () => {
  test('round-trips through setNotificationPrefs', async () => {
    const t = harness();
    const id = await profile(t, { clerkUserId: 'user_set' });
    const as = t.withIdentity({ subject: 'user_set' });
    await as.mutation(api.profiles.setNotificationPrefs, {
      prefs: { supportEmailReceived: false },
    });
    let row = await t.run((ctx) => ctx.db.get(id));
    expect(row?.notificationPrefs.supportEmailReceived).toBe(false);
    // The other toggles are untouched.
    expect(row?.notificationPrefs.moderatorDecision).toBe(true);
    await as.mutation(api.profiles.setNotificationPrefs, { prefs: { supportEmailReceived: true } });
    row = await t.run((ctx) => ctx.db.get(id));
    expect(row?.notificationPrefs.supportEmailReceived).toBe(true);
    expect((await as.query(api.profiles.current, {}))?.notificationPrefs.supportEmailReceived).toBe(
      true,
    );
  });

  test('an older build that has never heard of the key saves without it, and the key is kept', async () => {
    const t = harness();
    const prefs = { ...NOTIFICATION_PREF_DEFAULTS, supportEmailReceived: false };
    const id = await profile(t, { clerkUserId: 'user_old', notificationPrefs: prefs });
    const as = t.withIdentity({ subject: 'user_old' });
    // Every key such a build knows, as one save; then one toggle, as its settings send; then the
    // radii alone. None is refused, and none can store a row without the key.
    const { supportEmailReceived: _, ...known } = NOTIFICATION_PREF_DEFAULTS;
    await as.mutation(api.profiles.setNotificationPrefs, {
      prefs: { ...known, reportRated: false },
    });
    await as.mutation(api.profiles.setNotificationPrefs, { prefs: { favoriteReport: false } });
    await as.mutation(api.profiles.setNotificationPrefs, {
      allRadiusMinutes: 30,
      greatRadiusMinutes: 60,
    });
    const row = await t.run((ctx) => ctx.db.get(id));
    expect(row?.notificationPrefs).toEqual({
      ...prefs,
      reportRated: false,
      favoriteReport: false,
    });
  });

  test('the schema refuses a profile without the key', async () => {
    const t = harness();
    const { supportEmailReceived: _, ...absent } = NOTIFICATION_PREF_DEFAULTS;
    await expect(
      profile(t, { notificationPrefs: absent as Doc<'profiles'>['notificationPrefs'] }),
    ).rejects.toThrow(/supportEmailReceived/);
  });
});

// ── One key for an address, whoever writes or reads it ─────────────────────────────────────────

/** An email accepted through the webhook's own `accept` (which parses `from`), then filed. */
async function acceptAndFile(t: T, from: string, got: FetchedEmail, token?: string) {
  mail++;
  const emailId = `ea${mail}`;
  await t.mutation(internal.supportInbound.accept, {
    emailId,
    from,
    messageId: got.messageId,
    token: token ?? null,
    strayTag: false,
  });
  const row = await t.run((ctx) => inboundByEmailId(ctx, emailId));
  if (row === null) throw new Error('not accepted');
  return t.mutation(internal.supportInbound.file, { inboundId: row._id, fetched: got });
}

describe('a mixed-case, space-padded account address against an emailed ticket', () => {
  /** The account's address as Clerk's mirror writes it, padded and in mixed case. */
  async function padded(t: T) {
    const id = await profile(t, { clerkUserId: 'user_lee', username: 'lee' });
    await t.mutation(internal.profiles.applyClerkMirrors, {
      clerkUserId: 'user_lee',
      email: '  Sam.Lee@Example.TEST ',
    });
    expect(await t.run((ctx) => ctx.db.get(id))).toMatchObject({
      email: '  Sam.Lee@Example.TEST ',
      emailKey: 'sam.lee@example.test',
    });
    return id;
  }

  test('email in stores the sender parsed, trimmed and lowercased: the form every lookup reads', async () => {
    const t = harness();
    const filed = await acceptAndFile(t, 'Sam Lee <SAM.Lee@Example.TEST>', fetched('pass'));
    if (filed.outcome !== 'ticket') throw new Error('not filed');
    const ticket = await t.run((ctx) => ctx.db.get(filed.ticketId));
    expect(ticket?.fromEmail).toBe('sam.lee@example.test');
    expect(profileEmailKeyOf(ticket?.fromEmail)).toBe(ticket?.fromEmail);
    // The ledger row and the opening message hold the same form.
    const ledger = await t.run((ctx) => ctx.db.query('supportInbound').collect());
    expect(ledger.map((r) => r.fromEmail)).toEqual(['sam.lee@example.test']);
    expect(
      (await t.run((ctx) => ticketsFromEmail(ctx, ' SAM.LEE@example.test', { limit: 5 }))).map(
        (r) => r._id,
      ),
    ).toEqual([filed.ticketId]);
  });

  test('the account hint finds the account from the ticket’s stored sender', async () => {
    const t = harness();
    const lee = await padded(t);
    const filed = await acceptAndFile(t, 'Sam Lee <SAM.Lee@Example.TEST>', fetched('fail'));
    if (filed.outcome !== 'ticket') throw new Error('not filed');
    const ticket = await t.run((ctx) => ctx.db.get(filed.ticketId));
    expect((await match(t, ticket?.fromEmail ?? ''))?.profileId).toBe(lee);
    // A hint and nothing more: the ticket stays the address's alone.
    expect(ticket?.userId).toBeUndefined();
  });

  test('the notice reaches the account', async () => {
    const t = harness();
    const lee = await padded(t);
    await acceptAndFile(t, 'Sam Lee <SAM.Lee@Example.TEST>', fetched('pass'));
    expect((await notices(t)).map((n) => n.userId)).toEqual([lee]);
  });
});

describe('the notice and a thread', () => {
  async function opened(t: T) {
    await profile(t, SAM);
    const { outcome } = await fileEmail(t, 'sam@example.test', fetched('pass'));
    if (outcome.outcome !== 'ticket') throw new Error('not filed');
    return outcome.ticketId;
  }

  test('an email that joins a thread at 49 writes no notice', async () => {
    const t = harness();
    const ticketId = await opened(t);
    await t.run((ctx) => ctx.db.patch(ticketId, { inboundCount: INBOUND_PER_TICKET_TOTAL - 1 }));
    const token = (await t.run((ctx) => ctx.db.get(ticketId)))?.threadToken;
    vi.setSystemTime(T0 + 60_000);
    const joined = await acceptAndFile(t, 'sam@example.test', fetched('pass'), token);
    expect(joined).toMatchObject({ outcome: 'threaded', ticketId });
    expect(await notices(t)).toHaveLength(1);
  });

  test('a person’s email to a full thread opens a new emailed ticket, and that ticket’s notice is sent', async () => {
    const t = harness();
    const ticketId = await opened(t);
    await t.run((ctx) => ctx.db.patch(ticketId, { inboundCount: INBOUND_PER_TICKET_TOTAL }));
    const token = (await t.run((ctx) => ctx.db.get(ticketId)))?.threadToken;
    vi.setSystemTime(T0 + 60_000);
    const filed = await acceptAndFile(t, 'sam@example.test', fetched('pass'), token);
    if (filed.outcome !== 'ticket') throw new Error('not a new ticket');
    expect(filed.ticketId).not.toBe(ticketId);
    // Accepted (D440): it is a new emailed ticket, so it is told like one — once more, no more.
    expect(await notices(t)).toHaveLength(2);
  });
});
