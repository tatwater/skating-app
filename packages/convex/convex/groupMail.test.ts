/**
 * **The group archive** (B08-3a; D447, D452): the route's second destination (`received_for` read
 * on its own, each destination independent of the other, an email metered once), accept's one row
 * per email id and each group's day cap, the fetch, its watch and its put-off when rate-limited,
 * matching (List-Id, then Sender, then recipients, else unmatched), the day counter, the console's reads and
 * writes (admins only), a deletion by address across pages and past the mail still coming in, the
 * July clear, and a row at every cap inside the harness's transaction limits.
 *
 * No test reaches a provider: `fetch` is stubbed (the receiving API only; anything else throws). The
 * fetch module is wrapped so its key is a placeholder passed in, never a variable this file names.
 * The scheduler is driven by hand ({@link runDue}), each job at its time.
 */

import {
  GROUP_MAIL_DELETE_RECHECK_MS,
  GROUP_MAIL_FETCH_ATTEMPTS,
  GROUP_MAIL_HEADER_MAX,
  GROUP_MAIL_PENDING_MAX_MS,
  GROUP_MAIL_PER_DAY,
  GROUP_MAIL_REFERENCES_MAX,
  GROUP_MAIL_SUBJECT_MAX,
  GROUP_MAIL_TEXT_MAX_BYTES,
  INBOUND_RATE_LIMIT_DEADLINE_MS,
  INBOUND_RETRY_JITTER_MS,
  INBOUND_RETRY_MS,
  MAX_EMAIL_NAME_LENGTH,
  SKATING_GROUPS,
  SKATING_GROUPS_MAX,
} from '@skating/core';
import { convexTest } from 'convex-test';
import { Webhook } from 'standardwebhooks';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { CLEAR_JOB } from './groupMail';
import {
  GROUP_MAIL_PAGE,
  GROUP_MAIL_REFILE_PAGE,
  GROUP_MAIL_SMALL_PAGE,
  groupMailDayOf,
} from './lib/groupMail';
import {
  DAYS_SHOWN,
  GROUP_ADDRESS_TAKEN,
  GROUP_GONE,
  GROUPS_FULL,
  NOT_AN_ADDRESS,
} from './machineryGroups';
import schema from './schema';

const keyState = vi.hoisted(() => ({ set: true }));
const PLACEHOLDER_KEY = 're_test_inbound_placeholder';
vi.mock('./lib/resendInbound', async (importOriginal) => {
  const real = await importOriginal<typeof import('./lib/resendInbound')>();
  return {
    ...real,
    fetchReceivedEmail: (emailId: string) =>
      real.fetchReceivedEmail(emailId, keyState.set ? PLACEHOLDER_KEY : undefined, {
        sleep: async () => {},
      }),
    fetchHeaderShapes: (emailId: string) =>
      real.fetchHeaderShapes(emailId, keyState.set ? PLACEHOLDER_KEY : undefined),
  };
});

/** Email ids whose support (or archive) accept throws, once each: a destination that fails. */
const throwing = vi.hoisted(() => ({ support: new Set<string>(), archive: new Set<string>() }));
vi.mock('./lib/supportInbound', async (importOriginal) => {
  const real = await importOriginal<typeof import('./lib/supportInbound')>();
  return {
    ...real,
    acceptInbound: (...args: Parameters<typeof real.acceptInbound>) => {
      if (throwing.support.delete(args[1].emailId)) throw new Error('support down');
      return real.acceptInbound(...args);
    },
  };
});
vi.mock('./lib/groupMail', async (importOriginal) => {
  const real = await importOriginal<typeof import('./lib/groupMail')>();
  return {
    ...real,
    acceptGroupMail: (...args: Parameters<typeof real.acceptGroupMail>) => {
      if (throwing.archive.delete(args[1].emailId)) throw new Error('archive down');
      return real.acceptGroupMail(...args);
    },
  };
});

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const NOW = Date.parse('2026-12-16T15:00:00Z');
const DAY = 86_400_000;
const TODAY = groupMailDayOf(NOW);
const EPS = 500;
const STEP = INBOUND_RETRY_MS + INBOUND_RETRY_JITTER_MS;

const MEMBER = 'gli@post.skate.report';
const SUPPORT = 'support+dev@skate.report';
const SECRET = `whsec_${btoa('a-32-byte-test-secret-for-mail!!')}`;
const VT = 'vtnordicskating@googlegroups.com';
const NH = 'nhnordicskating@googlegroups.com';

// ── The provider, faked ─────────────────────────────────────────────────────────────────────────

const RECEIVING = 'https://api.resend.com/emails/receiving/';
type Answer = () => Response;
const answers = new Map<string, Answer[]>();
const fetches: string[] = [];
const logged: string[] = [];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(NOW);
  keyState.set = true;
  throwing.support.clear();
  throwing.archive.clear();
  answers.clear();
  fetches.length = 0;
  logged.length = 0;
  vi.stubEnv('RESEND_WEBHOOK_SECRET', SECRET);
  vi.stubEnv('SUPPORT_INBOUND_EMAIL', SUPPORT);
  vi.stubEnv('GROUP_MEMBER_EMAIL', MEMBER);
  for (const level of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(' '));
    });
  }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.startsWith(RECEIVING)) {
        const id = decodeURIComponent(url.slice(RECEIVING.length).split('?')[0] as string);
        fetches.push(id);
        const queue = answers.get(id);
        const next = queue && queue.length > 1 ? queue.shift() : queue?.[0];
        return next ? next() : new Response('{"message":"not found"}', { status: 404 });
      }
      throw new Error(`unexpected fetch: ${url}`);
    }),
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

type Received = {
  from?: string;
  topFrom?: string;
  subject?: string | null;
  text?: string | null;
  html?: string | null;
  headers?: Record<string, string | string[]>;
};
/** What the receiving API answers for an email, in the shape Resend documents. */
function answerWith(id: string, r: Received = {}) {
  const from = r.from ?? "'Pat Skater' via VTNordicskating <vtnordicskating@googlegroups.com>";
  const json = {
    object: 'email',
    id,
    to: [VT],
    from: r.topFrom ?? VT,
    subject: r.subject === undefined ? 'Caspian Lake, Saturday' : r.subject,
    text: r.text === undefined ? 'Black ice along the east shore.' : r.text,
    html: r.html ?? null,
    headers: {
      from,
      'list-id': '<vtnordicskating.googlegroups.com>',
      'x-original-sender': 'pat@example.test',
      'message-id': `<${id}@mail.gmail.com>`,
      received: 'from mail-sor-f41.google.com',
      ...r.headers,
    },
    message_id: `<${id}@mail.gmail.com>`,
    attachments: [{ filename: 'ice.jpg', content_type: 'image/jpeg', size: 10 }],
  };
  answers.set(id, [() => Response.json(json)]);
}

/** `n` answers of 429 with a `Retry-After` of `seconds`, ahead of whatever `id` answers after. */
function rateLimited(id: string, n: number, seconds = 600) {
  const after = answers.get(id) ?? [];
  const limited = Array.from(
    { length: n },
    () => () =>
      new Response('{"message":"rate limited"}', {
        status: 429,
        headers: { 'retry-after': String(seconds) },
      }),
  );
  answers.set(id, [...limited, ...after]);
}

/** A delivery signed the way Svix signs, as Resend sends it. */
function signed(payload: unknown) {
  const body = JSON.stringify(payload);
  const id = `msg_${Math.random().toString(36).slice(2)}`;
  const at = new Date();
  return {
    body,
    headers: {
      'content-type': 'application/json',
      'svix-id': id,
      'svix-timestamp': String(Math.floor(at.getTime() / 1000)),
      'svix-signature': new Webhook(SECRET).sign(id, at, body),
    },
  };
}

type Event = {
  emailId: string;
  from?: string;
  to?: string[];
  cc?: string[];
  receivedFor?: string[];
};
async function deliver(t: T, e: Event) {
  const { body, headers } = signed({
    type: 'email.received',
    created_at: new Date().toISOString(),
    data: {
      email_id: e.emailId,
      from: e.from ?? VT,
      to: e.to ?? [VT],
      cc: e.cc ?? [],
      bcc: [],
      received_for: e.receivedFor ?? [MEMBER],
      message_id: `<${e.emailId}@mail.gmail.com>`,
      subject: 'Caspian Lake, Saturday',
      attachments: [],
    },
  });
  return t.fetch('/resend-inbound', { method: 'POST', headers, body });
}

// ── The scheduler, by hand ──────────────────────────────────────────────────────────────────────

type Job = { _id: string; name: string; scheduledTime: number; args: unknown[] };
const ran = new WeakMap<T, Set<string>>();
const jobs = async (t: T): Promise<Job[]> =>
  (await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect())) as Job[];

async function runDue(t: T, to: number) {
  const done = ran.get(t) ?? new Set<string>();
  ran.set(t, done);
  for (;;) {
    const due = (await jobs(t))
      .filter((j) => !done.has(j._id) && j.scheduledTime <= to + EPS)
      .sort((a, b) => a.scheduledTime - b.scheduledTime)[0];
    if (due === undefined) break;
    done.add(due._id);
    vi.setSystemTime(Math.max(due.scheduledTime, Date.now()));
    const args = due.args[0] as never;
    if (due.name === 'groupMail:ingest') await t.action(internal.groupMail.ingest, args);
    else if (due.name === 'groupMail:watch') await t.mutation(internal.groupMail.watch, args);
    else if (due.name === 'groupMail:clearArchive') {
      await t.mutation(internal.groupMail.clearArchive, args);
    } else if (due.name === 'machineryGroups:continueDelete') {
      await t.mutation(internal.machineryGroups.continueDelete, args);
    }
  }
  vi.setSystemTime(Math.max(to, Date.now()));
}

// ── The world ───────────────────────────────────────────────────────────────────────────────────

const PREFS = {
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
};

async function person(t: T, subject: string, role: 'member' | 'moderator' | 'admin') {
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: PREFS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status: 'active' as const,
      createdAt: NOW - 100 * DAY,
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

/** A harness with the four groups seeded, and the ids by address. */
async function world() {
  const t = harness();
  await t.mutation(internal.machineryGroups.seed, {});
  const groups = await t.run((ctx) => ctx.db.query('skatingGroups').collect());
  const idOf = (address: string) => groups.find((g) => g.address === address)?._id;
  return { t, idOf };
}

const mail = (t: T) => t.run((ctx) => ctx.db.query('groupMail').collect());
const mailOf = async (t: T, emailId: string) => (await mail(t)).find((r) => r.emailId === emailId);
/** The calls on the Cost Ledger's Resend row. */
const metered = async (t: T) =>
  (await t.run((ctx) => ctx.db.query('externalApiCalls').collect()))
    .filter((r) => r.provider === 'resend')
    .reduce((n, r) => n + r.calls, 0);
const support = (t: T) => t.run((ctx) => ctx.db.query('supportInbound').collect());
const dayRows = (t: T) => t.run((ctx) => ctx.db.query('groupMailDays').collect());
const dayOf = (rows: Doc<'groupMailDays'>[], groupId: Id<'skatingGroups'> | null | undefined) =>
  rows.find((r) => r.day === TODAY && r.groupId === (groupId ?? null));

// ── Routing ─────────────────────────────────────────────────────────────────────────────────────

describe('the route', () => {
  test('mail to the member address is accepted with metadata only, then fetched and stored', async () => {
    const { t, idOf } = await world();
    answerWith('em_1');
    expect((await deliver(t, { emailId: 'em_1' })).status).toBe(200);
    const [pending] = await mail(t);
    expect(pending).toMatchObject({
      emailId: 'em_1',
      status: 'pending',
      groupId: idOf(VT),
      matchedBy: 'recipient',
      senderKey: VT,
      attempts: 0,
    });
    expect(pending?.text).toBeUndefined();
    await runDue(t, NOW);
    const [row] = await mail(t);
    expect(row).toMatchObject({
      status: 'stored',
      groupId: idOf(VT),
      matchedBy: 'listId',
      fromEmail: VT,
      fromName: "'Pat Skater' via VTNordicskating",
      senderEmail: 'pat@example.test',
      senderKey: 'pat@example.test',
      subject: 'Caspian Lake, Saturday',
      text: 'Black ice along the east shore.',
      headers: {
        listId: '<vtnordicskating.googlegroups.com>',
        messageId: '<em_1@mail.gmail.com>',
        originalSender: 'pat@example.test',
      },
      attempts: 1,
    });
    // Nothing outside the allowlist, and no attachment, is kept.
    expect(JSON.stringify(row)).not.toContain('mail-sor');
    expect(JSON.stringify(row)).not.toContain('ice.jpg');
    expect(dayOf(await dayRows(t), idOf(VT))).toMatchObject({ count: 1 });
    expect(logged.join('\n')).toContain('resend-inbound: archive pending');
    expect(logged.join('\n')).toContain('group archive: stored');
  });

  test('Gli’s own post from the member address keeps only its id and never counts (B08-3b)', async () => {
    const { t, idOf } = await world();
    await deliver(t, { emailId: 'em_echo', from: MEMBER, to: [VT] });
    expect(await mailOf(t, 'em_echo')).toMatchObject({ status: 'deleted', attempts: 0 });
    const row = await mailOf(t, 'em_echo');
    expect(Object.keys(row ?? {}).sort()).toEqual(
      ['_creationTime', '_id', 'attempts', 'emailId', 'receivedAt', 'status'].sort(),
    );
    expect(dayOf(await dayRows(t), idOf(VT))).toBeUndefined();
    expect(fetches).toEqual([]);
    expect(logged.join('\n')).toContain('resend-inbound: archive echo');
    // A redelivery is a duplicate.
    await deliver(t, { emailId: 'em_echo', from: MEMBER, to: [VT] });
    expect((await mail(t)).filter((r) => r.emailId === 'em_echo')).toHaveLength(1);
  });

  test('one whose From the group rewrote is known by its original sender at the fetch, and its count is given back', async () => {
    const { t, idOf } = await world();
    answerWith('em_echo2', {
      from: "'Pat Lacasse via Gli' via VTNordicskating <vtnordicskating@googlegroups.com>",
      headers: { 'x-original-sender': MEMBER },
    });
    await deliver(t, { emailId: 'em_echo2' });
    expect(dayOf(await dayRows(t), idOf(VT))).toMatchObject({ count: 1, admitted: 1 });
    await runDue(t, NOW);
    expect(await mailOf(t, 'em_echo2')).toMatchObject({ status: 'deleted', attempts: 0 });
    const row = await mailOf(t, 'em_echo2');
    expect(row?.subject).toBeUndefined();
    expect(row?.text).toBeUndefined();
    expect(dayOf(await dayRows(t), idOf(VT))).toMatchObject({ count: 0, admitted: 0 });
    expect(logged.join('\n')).toContain('group archive: echo');
  });

  test('with GROUP_MEMBER_EMAIL unset, nothing is an echo', async () => {
    const { isOwnEcho } = await import('./lib/groupMail');
    vi.stubEnv('GROUP_MEMBER_EMAIL', '');
    expect(isOwnEcho(MEMBER)).toBe(false);
    vi.stubEnv('GROUP_MEMBER_EMAIL', MEMBER);
    expect(isOwnEcho(null)).toBe(false);
    expect(isOwnEcho(`"Gli" <${MEMBER.toUpperCase()}>`)).toBe(true);
  });

  test('logs carry outcomes only: never an address, a name or a subject', async () => {
    const { t } = await world();
    answerWith('em_1');
    await deliver(t, { emailId: 'em_1', to: [VT, SUPPORT] });
    await runDue(t, NOW + 4 * STEP);
    const all = logged.join('\n');
    expect(all).not.toMatch(/@|Pat Skater|Caspian|Black ice/);
  });

  test('with GROUP_MEMBER_EMAIL unset (or not an address), nothing is archived and the log says so', async () => {
    for (const value of ['', '  ', 'not an address']) {
      const { t } = await world();
      vi.stubEnv('GROUP_MEMBER_EMAIL', value);
      logged.length = 0;
      expect((await deliver(t, { emailId: 'em_1' })).status).toBe(200);
      expect(await mail(t)).toEqual([]);
      expect(await dayRows(t)).toEqual([]);
      expect(logged).toContain('resend-inbound: not archived (GROUP_MEMBER_EMAIL is unset)');
    }
  });

  test('only the address exactly: a tag, another address at the domain, or a group alone store nothing', async () => {
    const { t } = await world();
    for (const [i, receivedFor] of [
      ['gli+dev@post.skate.report'],
      ['gli@skate.report'],
      ['other@post.skate.report'],
      [],
    ].entries()) {
      expect((await deliver(t, { emailId: `em_${i}`, receivedFor })).status).toBe(200);
    }
    expect(await mail(t)).toEqual([]);
    expect(await dayRows(t)).toEqual([]);
    expect((await jobs(t)).filter((j) => j.name.startsWith('groupMail:'))).toEqual([]);
  });

  test('mail to the member address in to or cc counts, and support’s routing is untouched', async () => {
    const { t } = await world();
    await deliver(t, { emailId: 'em_to', to: [`Gli <${MEMBER.toUpperCase()}>`], receivedFor: [] });
    await deliver(t, { emailId: 'em_cc', to: [VT], cc: [MEMBER], receivedFor: [] });
    expect((await mail(t)).map((r) => r.emailId).sort()).toEqual(['em_cc', 'em_to']);
    expect(await t.run((ctx) => ctx.db.query('supportInbound').collect())).toEqual([]);
  });

  test('an email to both support and the member address is filed by each, and metered once', async () => {
    const { t } = await world();
    await deliver(t, { emailId: 'em_both', to: [SUPPORT], receivedFor: [MEMBER] });
    expect(await mail(t)).toHaveLength(1);
    expect(await support(t)).toHaveLength(1);
    expect(await metered(t)).toBe(1);
    // A redelivery is a duplicate at both, and counts nothing.
    await deliver(t, { emailId: 'em_both', to: [SUPPORT], receivedFor: [MEMBER] });
    expect(await metered(t)).toBe(1);
  });

  test('received_for is read on its own: a hundred and twenty cc’s can’t crowd out the member address', async () => {
    const { t, idOf } = await world();
    const cc = Array.from({ length: 120 }, (_, i) => `skater${i}@example.test`);
    expect((await deliver(t, { emailId: 'em_crowd', to: [VT], cc })).status).toBe(200);
    expect(await mailOf(t, 'em_crowd')).toMatchObject({ status: 'pending', groupId: idOf(VT) });
    // Support's reading is unchanged: its own address past the hundredth value is still not seen.
    await deliver(t, { emailId: 'em_late_support', to: [VT], cc: [...cc, SUPPORT] });
    expect(await support(t)).toEqual([]);
  });

  test('support throwing doesn’t keep the archive from filing: a 500, and the redelivery files the rest, metered once', async () => {
    const { t } = await world();
    throwing.support.add('em_boom');
    const first = await deliver(t, { emailId: 'em_boom', to: [SUPPORT], receivedFor: [MEMBER] });
    expect(first.status).toBe(500);
    expect(await mail(t)).toHaveLength(1);
    expect(await support(t)).toEqual([]);
    expect(await metered(t)).toBe(1);
    expect(logged).toContain('resend-inbound: support failed (Error)');
    const again = await deliver(t, { emailId: 'em_boom', to: [SUPPORT], receivedFor: [MEMBER] });
    expect(again.status).toBe(200);
    expect(await support(t)).toHaveLength(1);
    expect(await mail(t)).toHaveLength(1);
    expect(logged).toContain('resend-inbound: archive duplicate');
    // Support found the archive's row: the email was already counted.
    expect(await metered(t)).toBe(1);
  });

  test('the archive throwing doesn’t keep support from filing, and the redelivery is counted once', async () => {
    const { t } = await world();
    throwing.archive.add('em_boom');
    const first = await deliver(t, { emailId: 'em_boom', to: [SUPPORT], receivedFor: [MEMBER] });
    expect(first.status).toBe(500);
    expect(await support(t)).toHaveLength(1);
    expect(await mail(t)).toEqual([]);
    expect(logged).toContain('resend-inbound: archive failed (Error)');
    expect(
      (await deliver(t, { emailId: 'em_boom', to: [SUPPORT], receivedFor: [MEMBER] })).status,
    ).toBe(200);
    expect(await mail(t)).toHaveLength(1);
    expect(await metered(t)).toBe(1);
  });

  test('a retried webhook is a duplicate: one row, one count, one fetch scheduled', async () => {
    const { t } = await world();
    await deliver(t, { emailId: 'em_1' });
    await deliver(t, { emailId: 'em_1' });
    expect(await mail(t)).toHaveLength(1);
    expect((await dayRows(t)).reduce((n, r) => n + r.count, 0)).toBe(1);
    expect((await jobs(t)).filter((j) => j.name === 'groupMail:ingest')).toHaveLength(1);
    expect(logged).toContain('resend-inbound: archive duplicate');
  });

  test('a received message is one call on the Cost Ledger’s Resend row', async () => {
    const { t } = await world();
    await deliver(t, { emailId: 'em_1' });
    const calls = await t.run((ctx) => ctx.db.query('externalApiCalls').collect());
    expect(calls.map((r) => [r.provider, r.calls])).toEqual([['resend', 1]]);
  });
});

// ── Matching and the day counter ────────────────────────────────────────────────────────────────

describe('matching a message to its group', () => {
  test('the List-Id wins over the recipients, and the day’s count moves with it', async () => {
    const { t, idOf } = await world();
    answerWith('em_1');
    // Sent to the NH group's address, but its List-Id says VT (a cross-post).
    await deliver(t, { emailId: 'em_1', to: [NH] });
    expect(dayOf(await dayRows(t), idOf(NH))).toMatchObject({ count: 1 });
    await runDue(t, NOW);
    const [row] = await mail(t);
    expect(row).toMatchObject({ groupId: idOf(VT), matchedBy: 'listId' });
    const rows = await dayRows(t);
    expect(dayOf(rows, idOf(NH))).toMatchObject({ count: 0 });
    expect(dayOf(rows, idOf(VT))).toMatchObject({ count: 1 });
  });

  test('with no List-Id the recipients’ match stays; with neither, it is unmatched and kept', async () => {
    const { t, idOf } = await world();
    answerWith('em_nh', { headers: { 'list-id': [] } });
    answerWith('em_none', {
      from: 'Google Groups <noreply@googlegroups.com>',
      headers: { 'list-id': [], 'x-original-sender': [] },
      subject: 'You have been added to VTNordicskating',
    });
    await deliver(t, { emailId: 'em_nh', to: [NH] });
    await deliver(t, { emailId: 'em_none', to: [MEMBER], from: 'noreply@googlegroups.com' });
    await runDue(t, NOW);
    const rows = await mail(t);
    expect(rows.find((r) => r.emailId === 'em_nh')).toMatchObject({
      status: 'stored',
      groupId: idOf(NH),
      matchedBy: 'recipient',
    });
    const none = rows.find((r) => r.emailId === 'em_none');
    expect(none).toMatchObject({ status: 'stored', senderKey: 'noreply@googlegroups.com' });
    expect(none?.groupId).toBeUndefined();
    expect(none?.matchedBy).toBeUndefined();
    expect(dayOf(await dayRows(t), null)).toMatchObject({ count: 1 });
  });

  test('a List-Id no group has falls back to the recipients', async () => {
    const { t, idOf } = await world();
    answerWith('em_1', { headers: { 'list-id': '<someone-else.googlegroups.com>' } });
    await deliver(t, { emailId: 'em_1', to: [NH] });
    await runDue(t, NOW);
    expect((await mail(t))[0]).toMatchObject({ groupId: idOf(NH), matchedBy: 'recipient' });
  });

  test('a List-Id folded into `list`, as the provider sends it, is read and matched', async () => {
    const { t, idOf } = await world();
    answerWith('em_1', {
      headers: {
        'list-id': [],
        list: '{"id":{"id":"vtnordicskating.googlegroups.com"},"post":{"url":"https://example.com"}}',
        references: '["<a@example.com>","<b@example.com>"]',
      },
    });
    await deliver(t, { emailId: 'em_1', to: [NH] });
    await runDue(t, NOW);
    expect((await mail(t))[0]).toMatchObject({
      groupId: idOf(VT),
      matchedBy: 'listId',
      headers: {
        listId: '<vtnordicskating.googlegroups.com>',
        references: '<a@example.com> <b@example.com>',
      },
    });
  });

  test('a message no recipient places is matched by its Sender, and leaves the unmatched count', async () => {
    const { t, idOf } = await world();
    // As Google Groups sends a post its author blind-copied the group on: no group in `to` or `cc`.
    answerWith('em_1', { headers: { 'list-id': [], sender: 'VTNordicSkating@GoogleGroups.com' } });
    await deliver(t, { emailId: 'em_1', to: ['friends@example.com'] });
    expect((await mail(t))[0]?.groupId).toBeUndefined();
    expect(dayOf(await dayRows(t), null)).toMatchObject({ count: 1, admitted: 1 });
    await runDue(t, NOW);
    expect((await mail(t))[0]).toMatchObject({
      status: 'stored',
      groupId: idOf(VT),
      matchedBy: 'sender',
    });
    const rows = await dayRows(t);
    // The count moves; what the unmatched mail let in stays spent.
    expect(dayOf(rows, null)).toMatchObject({ count: 0, admitted: 1 });
    expect(dayOf(rows, idOf(VT))).toMatchObject({ count: 1 });
  });

  test('a post to two groups is filed once under each, by its copies’ Senders', async () => {
    const { t, idOf } = await world();
    for (const [id, group] of [
      ['em_vt', VT],
      ['em_nh', NH],
    ] as const) {
      answerWith(id, { headers: { 'list-id': [], sender: `Example <${group}>` } });
      await deliver(t, { emailId: id, to: [VT, NH] });
    }
    // By recipients alone both are the same group's.
    expect(new Set((await mail(t)).map((r) => r.groupId)).size).toBe(1);
    await runDue(t, NOW);
    expect(await mailOf(t, 'em_vt')).toMatchObject({ groupId: idOf(VT), matchedBy: 'sender' });
    expect(await mailOf(t, 'em_nh')).toMatchObject({ groupId: idOf(NH), matchedBy: 'sender' });
    const rows = await dayRows(t);
    expect(dayOf(rows, idOf(VT))).toMatchObject({ count: 1 });
    expect(dayOf(rows, idOf(NH))).toMatchObject({ count: 1 });
  });

  test('the List-Id wins over the Sender; a Sender that is no group’s whole address changes nothing', async () => {
    const { t, idOf } = await world();
    answerWith('em_list', { headers: { sender: NH } });
    await deliver(t, { emailId: 'em_list', to: [NH] });
    const others = [
      'someone-else@googlegroups.com',
      'x-vtnordicskating@googlegroups.com',
      'vtnordicskating@googlegroups.com.example.com',
      `${VT}, ${NH}`,
      'vtnordicskating',
    ];
    for (const [i, sender] of others.entries()) {
      answerWith(`em_${i}`, { headers: { 'list-id': [], sender } });
      await deliver(t, { emailId: `em_${i}`, to: [NH] });
    }
    await runDue(t, NOW);
    expect(await mailOf(t, 'em_list')).toMatchObject({ groupId: idOf(VT), matchedBy: 'listId' });
    for (const [i, sender] of others.entries()) {
      expect(await mailOf(t, `em_${i}`), sender).toMatchObject({
        groupId: idOf(NH),
        matchedBy: 'recipient',
      });
    }
  });

  test('Gli’s own post come back is still an echo when a Sender names its group', async () => {
    const { t, idOf } = await world();
    answerWith('em_1', {
      headers: { 'list-id': [], sender: VT, 'x-original-sender': MEMBER },
    });
    await deliver(t, { emailId: 'em_1', to: [NH] });
    await runDue(t, NOW);
    const [row] = await mail(t);
    expect(row?.status).toBe('deleted');
    expect(row?.groupId).toBeUndefined();
    // Given back to the group accept counted it under, and never counted under the Sender's.
    const rows = await dayRows(t);
    expect(dayOf(rows, idOf(NH))).toMatchObject({ count: 0, admitted: 0 });
    expect(dayOf(rows, idOf(VT))).toBeUndefined();
  });

  test('a Sender that names a group already at its cap keeps the message by its id alone', async () => {
    const { t, idOf } = await world();
    await t.run((ctx) =>
      ctx.db.insert('groupMailDays', {
        day: TODAY,
        groupId: idOf(VT) ?? null,
        count: GROUP_MAIL_PER_DAY,
        admitted: GROUP_MAIL_PER_DAY,
      }),
    );
    answerWith('em_1', { headers: { 'list-id': [], sender: VT } });
    await deliver(t, { emailId: 'em_1', to: ['friends@example.com'] });
    await runDue(t, NOW);
    const row = await mailOf(t, 'em_1');
    expect(row).toMatchObject({ status: 'capped', groupId: idOf(VT), matchedBy: 'sender' });
    expect(row?.text).toBeUndefined();
    expect(row?.senderKey).toBeUndefined();
    expect(dayOf(await dayRows(t), idOf(VT))).toMatchObject({
      count: GROUP_MAIL_PER_DAY,
      capped: 1,
    });
  });

  test('an HTML-only message is stored as text, never as HTML', async () => {
    const { t } = await world();
    answerWith('em_1', { text: null, html: '<div><p>Good <b>ice</b> today</p><img src=x></div>' });
    await deliver(t, { emailId: 'em_1' });
    await runDue(t, NOW);
    const [row] = await mail(t);
    expect(row?.text).toBe('Good ice today');
    expect(JSON.stringify(row)).not.toContain('<div');
  });
});

describe('looking at a stored message’s header shapes', () => {
  test('the newest stored message, or the one named; only ever one the archive holds', async () => {
    const { t } = await world();
    answerWith('em_old');
    answerWith('em_new', { headers: { 'list-id': [], list: '{"id":{"id":"x.example.com"}}' } });
    await deliver(t, { emailId: 'em_old' });
    await runDue(t, NOW);
    vi.setSystemTime(NOW + 60_000);
    await deliver(t, { emailId: 'em_new' });
    await runDue(t, NOW + 60_000);
    // Newer still, but not stored: nothing to learn from it.
    vi.setSystemTime(NOW + 120_000);
    await deliver(t, { emailId: 'em_pending' });
    fetches.length = 0;

    const newest = await t.action(internal.groupMail.headerShapes, {});
    expect(fetches).toEqual(['em_new']);
    expect(newest).toMatchObject({ ok: true, container: 'object', readsListId: true });
    expect(JSON.stringify(newest)).not.toMatch(/x\.example\.com|pat@|Caspian/);

    await t.action(internal.groupMail.headerShapes, { emailId: 'em_old' });
    expect(fetches).toEqual(['em_new', 'em_old']);
    for (const emailId of ['em_pending', 'em_someone_elses']) {
      expect(await t.action(internal.groupMail.headerShapes, { emailId })).toEqual({
        ok: false,
        error: 'notStored',
      });
    }
    expect(fetches).toHaveLength(2);
  });

  test('an empty archive has none to look at', async () => {
    const { t } = await world();
    expect(await t.action(internal.groupMail.headerShapes, {})).toEqual({
      ok: false,
      error: 'notStored',
    });
  });
});

describe('filing the stored messages again', () => {
  const YESTERDAY = TODAY - DAY;

  /** Rows as they were stored before `Sender` was read, and the day counts they left. */
  async function misfiled() {
    const { t, idOf } = await world();
    const vt = idOf(VT) as Id<'skatingGroups'>;
    const nh = idOf(NH) as Id<'skatingGroups'>;
    await t.run(async (ctx) => {
      const put = (emailId: string, receivedAt: number, over: Partial<Doc<'groupMail'>>) =>
        ctx.db.insert('groupMail', {
          emailId,
          receivedAt,
          status: 'stored' as const,
          attempts: 1,
          text: `Words of ${emailId}`,
          ...over,
        });
      const byRecipient = (groupId: Id<'skatingGroups'>) => ({
        groupId,
        matchedBy: 'recipient' as const,
      });
      await put('unmatched-1', YESTERDAY + 1, { headers: { sender: VT } });
      await put('unmatched-2', TODAY + 1, { headers: { sender: NH.toUpperCase() } });
      await put('cross-post', YESTERDAY + 2, { ...byRecipient(vt), headers: { sender: NH } });
      await put('right', YESTERDAY + 3, { ...byRecipient(vt), headers: { sender: VT } });
      await put('stranger', YESTERDAY + 4, { headers: { sender: 'pat@example.com' } });
      await put('stranger-to-vt', YESTERDAY + 5, {
        ...byRecipient(vt),
        headers: { sender: 'pat@example.com' },
      });
      await put('too-large', YESTERDAY + 6, { ...byRecipient(vt), tooLarge: true });
      await put('not-stored', YESTERDAY + 7, { status: 'failed', headers: { sender: VT } });
      const day = (
        at: number,
        groupId: Id<'skatingGroups'> | null,
        count: number,
        admitted: number,
      ) => ctx.db.insert('groupMailDays', { day: at, groupId, count, admitted });
      await day(YESTERDAY, null, 3, 3);
      await day(YESTERDAY, vt, 4, GROUP_MAIL_PER_DAY);
      await day(TODAY, null, 1, 1);
    });
    return { t, vt, nh };
  }
  const countsOf = async (t: T) =>
    (await dayRows(t))
      .map((r) => [r.day, r.groupId, r.count, r.admitted] as const)
      .sort((a, b) => a[0] - b[0] || String(a[1]).localeCompare(String(b[1])));

  test('a dry run is the default: it counts the unmatched and the cross-posts apart, and writes nothing', async () => {
    const { t } = await misfiled();
    const [rows, days] = [await mail(t), await dayRows(t)];
    const answer = { dryRun: true, scanned: 8, matched: 2, moved: 1 };
    expect(await t.action(internal.groupMail.refile, {})).toEqual(answer);
    expect(await t.action(internal.groupMail.refile, { pageSize: 3 })).toEqual(answer);
    expect(await t.mutation(internal.groupMail.refilePage, {})).toMatchObject({
      matched: 2,
      moved: 1,
      isDone: true,
    });
    expect(await mail(t)).toEqual(rows);
    expect(await dayRows(t)).toEqual(days);
  });

  test('told to, it files them across pages and moves each day’s count; a second run changes nothing', async () => {
    const { t, vt, nh } = await misfiled();
    const was = await mail(t);
    const run = { dryRun: false, pageSize: 3 };
    expect(await t.action(internal.groupMail.refile, run)).toEqual({
      dryRun: false,
      scanned: 8,
      matched: 2,
      moved: 1,
    });
    const rows = await mail(t);
    const now = (emailId: string) => rows.find((r) => r.emailId === emailId);
    expect(now('unmatched-1')).toMatchObject({ groupId: vt, matchedBy: 'sender' });
    expect(now('unmatched-2')).toMatchObject({ groupId: nh, matchedBy: 'sender' });
    expect(now('cross-post')).toMatchObject({ groupId: nh, matchedBy: 'sender' });
    // Everything else about them, and every other row whole, is as it was.
    const moved = new Set(['unmatched-1', 'unmatched-2', 'cross-post']);
    for (const old of was) {
      const { groupId: _g, matchedBy: _m, ...rest } = old;
      expect(now(old.emailId)).toMatchObject(rest);
      if (!moved.has(old.emailId)) expect(now(old.emailId)).toEqual(old);
    }
    // By each message's own day; what a day let in is never given back.
    const days = await dayRows(t);
    const at = (day: number, groupId: Id<'skatingGroups'> | null) =>
      days.find((r) => r.day === day && r.groupId === groupId);
    expect(at(YESTERDAY, null)).toMatchObject({ count: 2, admitted: 3 });
    // One came from the unmatched and one left for the other group.
    expect(at(YESTERDAY, vt)).toMatchObject({ count: 4, admitted: GROUP_MAIL_PER_DAY });
    expect(at(YESTERDAY, nh)?.count).toBe(1);
    expect(at(YESTERDAY, nh)?.admitted).toBeUndefined();
    expect(at(TODAY, null)).toMatchObject({ count: 0, admitted: 1 });
    expect(at(TODAY, nh)?.count).toBe(1);

    const counts = await countsOf(t);
    expect(await t.action(internal.groupMail.refile, run)).toEqual({
      dryRun: false,
      scanned: 8,
      matched: 0,
      moved: 0,
    });
    expect(await mail(t)).toEqual(rows);
    expect(await countsOf(t)).toEqual(counts);
  });

  test('a group at its day cap still takes a stored message, which keeps its words', async () => {
    const { t, idOf } = await world();
    const vt = idOf(VT) as Id<'skatingGroups'>;
    await t.run(async (ctx) => {
      await ctx.db.insert('groupMail', {
        emailId: 'em_1',
        receivedAt: NOW,
        status: 'stored',
        attempts: 1,
        text: 'Kept',
        headers: { sender: VT },
      });
      await ctx.db.insert('groupMailDays', { day: TODAY, groupId: vt, count: GROUP_MAIL_PER_DAY });
    });
    await t.action(internal.groupMail.refile, { dryRun: false });
    expect(await mailOf(t, 'em_1')).toMatchObject({ status: 'stored', groupId: vt, text: 'Kept' });
  });
});

describe('the day cap', () => {
  test('past its group’s GROUP_MAIL_PER_DAY a message is recorded by its id alone, counted capped and metered; nothing is fetched', async () => {
    const { t, idOf } = await world();
    await t.run(async (ctx) => {
      await ctx.db.insert('groupMailDays', {
        day: TODAY,
        groupId: idOf(VT) ?? null,
        count: GROUP_MAIL_PER_DAY - 1,
      });
    });
    await deliver(t, { emailId: 'em_last' });
    await deliver(t, { emailId: 'em_over' });
    const over = await mailOf(t, 'em_over');
    expect(over).toMatchObject({
      status: 'capped',
      groupId: idOf(VT),
      matchedBy: 'recipient',
      attempts: 0,
    });
    // No sender: nothing a deletion by address would need to find.
    expect(over?.senderKey).toBeUndefined();
    expect(over?.fromEmail).toBeUndefined();
    expect(dayOf(await dayRows(t), idOf(VT))).toMatchObject({
      count: GROUP_MAIL_PER_DAY,
      capped: 1,
    });
    expect(logged).toContain('resend-inbound: archive capped');
    const fetched = (await jobs(t)).filter((j) => j.name === 'groupMail:ingest');
    expect(fetched.map((j) => (j.args[0] as { mailId: string }).mailId)).toEqual([
      (await mailOf(t, 'em_last'))?._id,
    ]);
    // Received mail is billed whether kept or not.
    expect(await metered(t)).toBe(2);
    // A redelivery is a duplicate, today and after midnight, and counts nothing.
    logged.length = 0;
    await deliver(t, { emailId: 'em_over' });
    vi.setSystemTime(NOW + DAY);
    await deliver(t, { emailId: 'em_over' });
    expect(logged.filter((l) => l === 'resend-inbound: archive duplicate')).toHaveLength(2);
    expect((await mail(t)).filter((r) => r.emailId === 'em_over')).toHaveLength(1);
    expect(dayOf(await dayRows(t), idOf(VT))).toMatchObject({ capped: 1 });
    expect(await metered(t)).toBe(2);
    // Tomorrow is a new day.
    await deliver(t, { emailId: 'em_next' });
    expect(await mailOf(t, 'em_next')).toMatchObject({ status: 'pending' });
  });

  test('a cross-post into a group already at its cap is kept as capped, and never reopens the group it left', async () => {
    const { t, idOf } = await world();
    await t.run(async (ctx) => {
      await ctx.db.insert('groupMailDays', {
        day: TODAY,
        groupId: idOf(VT) ?? null,
        count: GROUP_MAIL_PER_DAY,
        admitted: GROUP_MAIL_PER_DAY,
      });
      await ctx.db.insert('groupMailDays', {
        day: TODAY,
        groupId: idOf(NH) ?? null,
        count: GROUP_MAIL_PER_DAY - 1,
        admitted: GROUP_MAIL_PER_DAY - 1,
      });
    });
    // Sent to NH (NH's last place today), but its List-Id says VT, which is full.
    answerWith('em_cross');
    await deliver(t, { emailId: 'em_cross', to: [NH] });
    expect(await mailOf(t, 'em_cross')).toMatchObject({ status: 'pending', groupId: idOf(NH) });
    await runDue(t, NOW);
    const cross = await mailOf(t, 'em_cross');
    expect(cross).toMatchObject({ status: 'capped', groupId: idOf(VT), matchedBy: 'listId' });
    for (const field of ['senderKey', 'fromEmail', 'subject', 'text', 'headers'] as const) {
      expect(cross?.[field]).toBeUndefined();
    }
    expect(logged).toContain('group archive: capped');
    const rows = await dayRows(t);
    expect(dayOf(rows, idOf(VT))).toMatchObject({ count: GROUP_MAIL_PER_DAY, capped: 1 });
    // NH shows one fewer, but what it let in today stays spent.
    expect(dayOf(rows, idOf(NH))).toMatchObject({
      count: GROUP_MAIL_PER_DAY - 1,
      admitted: GROUP_MAIL_PER_DAY,
    });
    await deliver(t, { emailId: 'em_nh_next', to: [NH] });
    expect(await mailOf(t, 'em_nh_next')).toMatchObject({ status: 'capped' });
    // Still deduped.
    logged.length = 0;
    await deliver(t, { emailId: 'em_cross', to: [NH] });
    expect(logged).toContain('resend-inbound: archive duplicate');
  });

  test('a day counted before the admission budget existed reads its count as what it let in', async () => {
    const { t, idOf } = await world();
    await t.run((ctx) =>
      ctx.db.insert('groupMailDays', {
        day: TODAY,
        groupId: idOf(VT) ?? null,
        count: GROUP_MAIL_PER_DAY - 1,
      }),
    );
    await deliver(t, { emailId: 'em_1' });
    expect(dayOf(await dayRows(t), idOf(VT))).toMatchObject({
      count: GROUP_MAIL_PER_DAY,
      admitted: GROUP_MAIL_PER_DAY,
    });
    await deliver(t, { emailId: 'em_2' });
    expect(await mailOf(t, 'em_2')).toMatchObject({ status: 'capped' });
  });

  test('each group has its own cap, and the unmatched mail its own', async () => {
    const { t, idOf } = await world();
    await t.run(async (ctx) => {
      await ctx.db.insert('groupMailDays', {
        day: TODAY,
        groupId: idOf(VT) ?? null,
        count: GROUP_MAIL_PER_DAY,
      });
      await ctx.db.insert('groupMailDays', {
        day: TODAY,
        groupId: null,
        count: GROUP_MAIL_PER_DAY,
      });
    });
    await deliver(t, { emailId: 'em_vt', to: [VT] });
    await deliver(t, { emailId: 'em_nh', to: [NH] });
    await deliver(t, { emailId: 'em_none', to: [MEMBER] });
    expect(await mailOf(t, 'em_vt')).toMatchObject({ status: 'capped' });
    expect(await mailOf(t, 'em_nh')).toMatchObject({ status: 'pending', groupId: idOf(NH) });
    expect(await mailOf(t, 'em_none')).toMatchObject({ status: 'capped' });
    const rows = await dayRows(t);
    expect(dayOf(rows, idOf(NH))).toMatchObject({ count: 1 });
    expect(dayOf(rows, null)).toMatchObject({ count: GROUP_MAIL_PER_DAY, capped: 1 });
  });
});

// ── The fetch and its watch ─────────────────────────────────────────────────────────────────────

describe('the fetch and its watch', () => {
  test('a fetch that keeps failing is tried GROUP_MAIL_FETCH_ATTEMPTS times, then kept as failed', async () => {
    const { t, idOf } = await world();
    await deliver(t, { emailId: 'em_404' });
    await runDue(t, NOW + (GROUP_MAIL_FETCH_ATTEMPTS + 1) * STEP);
    expect(fetches.filter((id) => id === 'em_404')).toHaveLength(GROUP_MAIL_FETCH_ATTEMPTS);
    const [row] = await mail(t);
    expect(row).toMatchObject({
      status: 'failed',
      failedWhy: 'fetchFailed',
      attempts: GROUP_MAIL_FETCH_ATTEMPTS,
    });
    expect(dayOf(await dayRows(t), idOf(VT))).toMatchObject({ count: 1, failed: 1 });
  });

  test('a fetch that succeeds on a later try is stored, and its watch then does nothing', async () => {
    const { t } = await world();
    await deliver(t, { emailId: 'em_late' });
    await runDue(t, NOW);
    expect((await mail(t))[0]).toMatchObject({ status: 'pending', attempts: 1 });
    answerWith('em_late');
    await runDue(t, NOW + 4 * STEP);
    expect((await mail(t))[0]).toMatchObject({ status: 'stored', attempts: 2 });
  });

  test('a rate-limited fetch is put off without spending a try, as long as the provider asks, then stored', async () => {
    const { t } = await world();
    answerWith('em_429');
    // Four answers' worth of 429s (each fetch waits a couple out itself): more than the tries.
    const perFetch = 3;
    rateLimited('em_429', (GROUP_MAIL_FETCH_ATTEMPTS + 1) * perFetch);
    await deliver(t, { emailId: 'em_429' });
    await runDue(t, NOW);
    expect(await mailOf(t, 'em_429')).toMatchObject({
      status: 'pending',
      attempts: 0,
      deferrals: 1,
      fetchGen: 1,
    });
    // The provider's Retry-After is honored: the next fetch is ten minutes off, not five.
    const next = (await jobs(t)).filter(
      (j) => j.name === 'groupMail:ingest' && (j.args[0] as { gen?: number }).gen === 1,
    );
    expect(next).toHaveLength(1);
    expect(next[0]?.scheduledTime).toBeGreaterThanOrEqual(NOW + 600_000);
    expect(logged).toContain('group archive: rate limited (deferred)');
    await runDue(t, NOW + 3 * 3_600_000);
    expect(await mailOf(t, 'em_429')).toMatchObject({
      status: 'stored',
      attempts: 1,
      deferrals: GROUP_MAIL_FETCH_ATTEMPTS + 1,
    });
    // The jobs each put-off replaced found themselves stale: no try was spent by a watch.
    expect(fetches).toHaveLength((GROUP_MAIL_FETCH_ATTEMPTS + 1) * perFetch + 1);
  });

  test('past support’s keep window a rate-limited fetch is an ordinary failed try', async () => {
    const { t } = await world();
    rateLimited('em_429', 1_000);
    await deliver(t, { emailId: 'em_429' });
    const late = NOW + INBOUND_RATE_LIMIT_DEADLINE_MS;
    vi.setSystemTime(late);
    await runDue(t, late + (GROUP_MAIL_FETCH_ATTEMPTS + 1) * STEP);
    expect(await mailOf(t, 'em_429')).toMatchObject({
      status: 'failed',
      failedWhy: 'fetchFailed',
      attempts: GROUP_MAIL_FETCH_ATTEMPTS,
    });
    expect(logged).toContain('group archive: rate limited (spent)');
  });

  test('a put-off for a row settled or on another generation changes nothing', async () => {
    const { t } = await world();
    await deliver(t, { emailId: 'em_1' });
    const mailId = (await mailOf(t, 'em_1'))?._id as Id<'groupMail'>;
    const defer = (gen: number) =>
      t.mutation(internal.groupMail.defer, { mailId, round: 1, gen, retryAfterMs: null });
    expect(await defer(1)).toBe('stale');
    expect(await defer(0)).toBe('deferred');
    expect(await defer(0)).toBe('stale');
    expect(await t.mutation(internal.groupMail.claimFetch, { mailId })).toBeNull();
    expect(await t.mutation(internal.groupMail.watch, { mailId, round: 1 })).toBe('done');
    expect(await t.mutation(internal.groupMail.claimFetch, { mailId, gen: 1 })).toEqual({
      emailId: 'em_1',
    });
  });

  test('with no inbound key the message is given up at once', async () => {
    const { t } = await world();
    keyState.set = false;
    await deliver(t, { emailId: 'em_1' });
    await runDue(t, NOW);
    expect((await mail(t))[0]).toMatchObject({ status: 'failed', failedWhy: 'unconfigured' });
    // Its watch finds it settled.
    await runDue(t, NOW + 4 * STEP);
    expect(fetches).toEqual([]);
  });

  test('an answer too large to read keeps the metadata, marked so', async () => {
    const { t } = await world();
    answers.set('em_big', [
      () =>
        new Response('{}', {
          status: 200,
          headers: { 'content-length': String(2 * 1024 * 1024) },
        }),
    ]);
    await deliver(t, { emailId: 'em_big' });
    await runDue(t, NOW);
    const [row] = await mail(t);
    expect(row).toMatchObject({ status: 'stored', tooLarge: true, fromEmail: VT, senderKey: VT });
    expect(row?.text).toBeUndefined();
  });

  test('a store or a claim for a row that is gone or settled does nothing', async () => {
    const { t } = await world();
    await deliver(t, { emailId: 'em_1' });
    const [row] = await mail(t);
    const mailId = row?._id as Id<'groupMail'>;
    await t.run((ctx) => ctx.db.delete(mailId));
    expect(await t.mutation(internal.groupMail.claimFetch, { mailId })).toBeNull();
    expect(
      await t.mutation(internal.groupMail.store, { mailId, archived: { kind: 'tooLarge' } }),
    ).toBe('skipped');
    expect(await t.mutation(internal.groupMail.watch, { mailId, round: 1 })).toBe('done');
    expect(await t.mutation(internal.groupMail.giveUp, { mailId, why: 'badId' })).toBe(false);
  });
});

// ── The console ─────────────────────────────────────────────────────────────────────────────────

describe('the groups list', () => {
  test('the seed adds the four groups once, from core’s list', async () => {
    const t = harness();
    expect(await t.mutation(internal.machineryGroups.seed, {})).toEqual({
      added: 4,
      kept: 0,
      skipped: [],
    });
    expect(await t.mutation(internal.machineryGroups.seed, {})).toEqual({
      added: 0,
      kept: 4,
      skipped: [],
    });
    const admin = await person(t, 'admin', 'admin');
    const groups = await admin.as.query(api.machineryGroups.groups, {});
    expect(groups.map((g) => [g.address, g.states, g.test, g.active])).toEqual(
      [
        ['adknordicskating@googlegroups.com', ['NY'], false, true],
        ['menordicskating@googlegroups.com', ['ME'], false, true],
        [NH, ['NH'], false, true],
        [VT, ['VT'], false, true],
      ].sort((a, b) =>
        String(
          SKATING_GROUPS.find((g) => `${g.slug}@googlegroups.com` === a[0])?.name,
        ).localeCompare(
          String(SKATING_GROUPS.find((g) => `${g.slug}@googlegroups.com` === b[0])?.name),
        ),
      ),
    );
  });

  test('the seed is held to the list’s cap: a group it has no room for is skipped and reported', async () => {
    const t = harness();
    await t.run(async (ctx) => {
      for (let i = 0; i < SKATING_GROUPS_MAX - 2; i++) {
        await ctx.db.insert('skatingGroups', {
          name: `G${i}`,
          address: `g${i}@googlegroups.com`,
          states: ['VT'],
          test: true,
          active: true,
          updatedAt: NOW,
        });
      }
    });
    expect(await t.mutation(internal.machineryGroups.seed, {})).toEqual({
      added: 2,
      kept: 0,
      skipped: ['adknordicskating@googlegroups.com', 'menordicskating@googlegroups.com'],
    });
    expect(await t.run((ctx) => ctx.db.query('skatingGroups').collect())).toHaveLength(
      SKATING_GROUPS_MAX,
    );
    expect(logged).toContain('skating groups: seed skipped 2 (list full)');
  });

  test('admins read and write it; a moderator and a skater are refused', async () => {
    const { t } = await world();
    const moderator = await person(t, 'mod', 'moderator');
    const member = await person(t, 'pat', 'member');
    for (const who of [moderator, member]) {
      await expect(who.as.query(api.machineryGroups.groups, {})).rejects.toThrow();
      await expect(who.as.query(api.machineryGroups.days, { day: NOW })).rejects.toThrow();
      await expect(
        who.as.mutation(api.machineryGroups.saveGroup, {
          name: 'X',
          address: 'x@googlegroups.com',
          states: ['VT'],
          test: true,
          active: true,
        }),
      ).rejects.toThrow();
      await expect(
        who.as.mutation(api.machineryGroups.deleteMailFrom, { address: 'pat@example.test' }),
      ).rejects.toThrow();
    }
  });

  test('an admin adds a test group and changes a group, each audited', async () => {
    const { t, idOf } = await world();
    const admin = await person(t, 'admin', 'admin');
    const added = await admin.as.mutation(api.machineryGroups.saveGroup, {
      name: ' Gli test group ',
      address: 'Gli-Test@GoogleGroups.com',
      states: ['VT', 'NH'],
      test: true,
      active: true,
    });
    const vt = idOf(VT) as Id<'skatingGroups'>;
    await admin.as.mutation(api.machineryGroups.saveGroup, {
      id: vt,
      name: 'VTNordicskating',
      address: VT,
      states: ['VT', 'NY'],
      test: false,
      active: false,
    });
    const groups = await admin.as.query(api.machineryGroups.groups, {});
    expect(groups.find((g) => g.id === added.groupId)).toMatchObject({
      name: 'Gli test group',
      address: 'gli-test@googlegroups.com',
      states: ['NH', 'VT'],
      test: true,
    });
    expect(groups.find((g) => g.id === vt)).toMatchObject({ states: ['NY', 'VT'], active: false });
    const audit = await t.run((ctx) => ctx.db.query('moderationActions').collect());
    expect(audit.map((a) => [a.action, a.targetType, a.reason])).toEqual([
      ['save_skating_group', 'skatingGroup', 'Added the group Gli test group'],
      ['save_skating_group', 'skatingGroup', 'Changed the group VTNordicskating'],
    ]);
  });

  test('each refusal is one sentence: bad fields, a taken address, a full list, a group that’s gone', async () => {
    const { t, idOf } = await world();
    const admin = await person(t, 'admin', 'admin');
    const save = (over: Record<string, unknown>) =>
      admin.as.mutation(api.machineryGroups.saveGroup, {
        name: 'New',
        address: 'new@googlegroups.com',
        states: ['VT'],
        test: true,
        active: true,
        ...over,
      });
    await expect(save({ name: '' })).rejects.toThrow('A group needs a name.');
    await expect(save({ states: [] })).rejects.toThrow('A group needs at least one state.');
    await expect(save({ states: Array(20).fill('VT') })).rejects.toThrow(/states are among/);
    await expect(save({ address: VT })).rejects.toThrow(GROUP_ADDRESS_TAKEN);
    // Its own address is no clash.
    await save({ id: idOf(VT), address: VT, name: 'VTNordicskating' });
    const gone = idOf(NH) as Id<'skatingGroups'>;
    await t.run((ctx) => ctx.db.delete(gone));
    await expect(save({ id: gone })).rejects.toThrow(GROUP_GONE);
    await t.run(async (ctx) => {
      for (
        let i = (await ctx.db.query('skatingGroups').collect()).length;
        i < SKATING_GROUPS_MAX;
        i++
      ) {
        await ctx.db.insert('skatingGroups', {
          name: `G${i}`,
          address: `g${i}@googlegroups.com`,
          states: ['VT'],
          test: true,
          active: true,
          updatedAt: NOW,
        });
      }
    });
    await expect(save({})).rejects.toThrow(GROUPS_FULL);
  });

  test('a dev test group goes in from the command line, once, and its mail matches like any other', async () => {
    const { t } = await world();
    const TEST1 = 'gli-test-group-1@googlegroups.com';
    const first = await t.mutation(internal.machineryGroups.addGroup, {
      name: 'Gli test group 1',
      address: ` ${TEST1.toUpperCase()} `,
      states: ['VT', 'NH'],
    });
    expect(first.added).toBe(true);
    expect(
      await t.mutation(internal.machineryGroups.addGroup, {
        name: 'Again',
        address: TEST1,
        states: ['ME'],
        test: false,
      }),
    ).toEqual({ groupId: first.groupId, added: false });
    const row = await t.run((ctx) => ctx.db.get(first.groupId));
    expect(row).toMatchObject({
      name: 'Gli test group 1',
      address: TEST1,
      states: ['NH', 'VT'],
      test: true,
      active: true,
    });
    await expect(
      t.mutation(internal.machineryGroups.addGroup, { name: 'X', address: 'nope', states: ['VT'] }),
    ).rejects.toThrow(NOT_AN_ADDRESS);
    // Its mail: by recipient on accept, by List-Id once fetched.
    answerWith('em_test', {
      from: "'Pat Skater' via Gli test group 1 <gli-test-group-1@googlegroups.com>",
      headers: { 'list-id': '<gli-test-group-1.googlegroups.com>' },
    });
    await deliver(t, { emailId: 'em_test', to: [TEST1] });
    expect((await mail(t))[0]).toMatchObject({ groupId: first.groupId, matchedBy: 'recipient' });
    await runDue(t, NOW);
    expect((await mail(t))[0]).toMatchObject({
      status: 'stored',
      groupId: first.groupId,
      matchedBy: 'listId',
    });
    expect(dayOf(await dayRows(t), first.groupId)).toMatchObject({ count: 1 });
  });

  test('the command line can’t pass the list’s cap', async () => {
    const { t } = await world();
    await t.run(async (ctx) => {
      for (let i = 4; i < SKATING_GROUPS_MAX; i++) {
        await ctx.db.insert('skatingGroups', {
          name: `G${i}`,
          address: `g${i}@googlegroups.com`,
          states: ['VT'],
          test: true,
          active: true,
          updatedAt: NOW,
        });
      }
    });
    await expect(
      t.mutation(internal.machineryGroups.addGroup, {
        name: 'One more',
        address: 'one-more@googlegroups.com',
        states: ['VT'],
      }),
    ).rejects.toThrow(GROUPS_FULL);
  });

  test('the day counts: the 14 UTC days ending today, each group and the unmatched', async () => {
    const { t, idOf } = await world();
    const admin = await person(t, 'admin', 'admin');
    await t.run(async (ctx) => {
      await ctx.db.insert('groupMailDays', { day: TODAY, groupId: idOf(VT) ?? null, count: 3 });
      await ctx.db.insert('groupMailDays', { day: TODAY, groupId: null, count: 1, failed: 1 });
      await ctx.db.insert('groupMailDays', {
        day: TODAY - (DAYS_SHOWN - 1) * DAY,
        groupId: idOf(NH) ?? null,
        count: 2,
        capped: 4,
      });
      await ctx.db.insert('groupMailDays', {
        day: TODAY - DAYS_SHOWN * DAY,
        groupId: idOf(NH) ?? null,
        count: 9,
      });
      await ctx.db.insert('groupMailDays', { day: TODAY + DAY, groupId: null, count: 9 });
    });
    const read = await admin.as.query(api.machineryGroups.days, { day: NOW });
    expect(read.from).toBe(TODAY - (DAYS_SHOWN - 1) * DAY);
    expect(read.to).toBe(TODAY);
    expect(read.rows.map((r) => [r.day - TODAY, r.count, r.failed, r.capped]).sort()).toEqual(
      [
        [-(DAYS_SHOWN - 1) * DAY, 2, 0, 4],
        [0, 3, 0, 0],
        [0, 1, 1, 0],
      ].sort(),
    );
  });
});

describe('deleting by address', () => {
  async function stored(t: T, n: number, senderKey: string, at = NOW) {
    await t.run(async (ctx) => {
      for (let i = 0; i < n; i++) {
        await ctx.db.insert('groupMail', {
          emailId: `${senderKey}-${i}-${at}`,
          receivedAt: at,
          status: 'stored',
          attempts: 1,
          senderKey,
          text: 'x',
        });
      }
    });
  }

  test('every message from the address goes, across pages, aliases folded; others and the counts stay', async () => {
    const { t } = await world();
    const admin = await person(t, 'admin', 'admin');
    await stored(t, GROUP_MAIL_PAGE * 2 + 5, 'pat@gmail.com');
    await stored(t, 3, 'sam@example.test');
    await t.run((ctx) => ctx.db.insert('groupMailDays', { day: TODAY, groupId: null, count: 7 }));
    const receipt = await admin.as.mutation(api.machineryGroups.deleteMailFrom, {
      address: ' P.A.T+groups@GoogleMail.com ',
    });
    expect(
      await admin.as.query(api.machineryGroups.deletion, { id: receipt.deletionId }),
    ).toMatchObject({ deleted: GROUP_MAIL_PAGE, done: false });
    await runDue(t, NOW);
    expect(
      await admin.as.query(api.machineryGroups.deletion, { id: receipt.deletionId }),
    ).toMatchObject({ deleted: GROUP_MAIL_PAGE * 2 + 5, done: true });
    const left = await mail(t);
    expect(left.filter((r) => r.status !== 'deleted').map((r) => r.senderKey)).toEqual(
      Array(3).fill('sam@example.test'),
    );
    // What stays of each is a tombstone: its id and time, nothing of the person.
    const tombs = left.filter((r) => r.status === 'deleted');
    expect(tombs).toHaveLength(GROUP_MAIL_PAGE * 2 + 5);
    for (const tomb of tombs) {
      const { _id: _i, _creationTime: _c, ...kept } = tomb;
      expect(Object.keys(kept).sort()).toEqual(['attempts', 'emailId', 'receivedAt', 'status']);
    }
    expect((await dayRows(t))[0]?.count).toBe(7);
    const [audit] = await t.run((ctx) => ctx.db.query('moderationActions').collect());
    expect(audit).toMatchObject({
      action: 'delete_group_mail',
      targetType: 'user',
      targetId: admin.id,
    });
    expect(JSON.stringify(audit)).not.toMatch(/pat|gmail/i);
  });

  test('an address with no mail is done at once; one that isn’t an address is refused', async () => {
    const { t } = await world();
    const admin = await person(t, 'admin', 'admin');
    const receipt = await admin.as.mutation(api.machineryGroups.deleteMailFrom, {
      address: 'nobody@example.test',
    });
    expect(
      await admin.as.query(api.machineryGroups.deletion, { id: receipt.deletionId }),
    ).toMatchObject({ deleted: 0, done: true });
    await expect(
      admin.as.mutation(api.machineryGroups.deleteMailFrom, { address: 'nope' }),
    ).rejects.toThrow(NOT_AN_ADDRESS);
    await expect(
      admin.as.mutation(api.machineryGroups.deleteMailFrom, {
        address: `${'a'.repeat(500)}@x.test`,
      }),
    ).rejects.toThrow(NOT_AN_ADDRESS);
    expect(await admin.as.query(api.machineryGroups.deletion, { id: 'not-an-id' })).toBeNull();
  });

  test('a message still coming in when the deletion starts is waited for, and deleted once it is in', async () => {
    const { t } = await world();
    const admin = await person(t, 'admin', 'admin');
    // Pat's post: until it is fetched its sender is the group's address (Google rewrites From).
    answerWith('em_race');
    await deliver(t, { emailId: 'em_race' });
    expect(await mailOf(t, 'em_race')).toMatchObject({ status: 'pending', senderKey: VT });
    // One left pending past its longest life has lost its jobs: never waited on.
    await t.run((ctx) =>
      ctx.db.insert('groupMail', {
        emailId: 'em_lost',
        receivedAt: NOW - GROUP_MAIL_PENDING_MAX_MS - 1,
        status: 'pending',
        attempts: 0,
      }),
    );
    vi.setSystemTime(NOW + 1_000);
    const receipt = await admin.as.mutation(api.machineryGroups.deleteMailFrom, {
      address: 'pat@example.test',
    });
    const read = () => admin.as.query(api.machineryGroups.deletion, { id: receipt.deletionId });
    expect(await read()).toMatchObject({ deleted: 0, done: false, waiting: 1 });
    // The fetch lands: the post is Pat's.
    await runDue(t, NOW + 1_000);
    expect(await mailOf(t, 'em_race')).toMatchObject({
      status: 'stored',
      senderKey: 'pat@example.test',
    });
    expect(await read()).toMatchObject({ done: false });
    // The look again finds nothing pending and makes the last pass.
    await runDue(t, NOW + 1_000 + GROUP_MAIL_DELETE_RECHECK_MS);
    expect(await read()).toMatchObject({ deleted: 1, done: true, waiting: 0 });
    expect(await mailOf(t, 'em_race')).toMatchObject({ status: 'deleted' });
    expect((await mailOf(t, 'em_race'))?.senderKey).toBeUndefined();
    // Done, the record keeps no count of what it waited for.
    expect(await t.run((ctx) => ctx.db.get(receipt.deletionId))).not.toHaveProperty('waiting');
  });

  test('a redelivery after a deletion is a duplicate: not counted, metered or fetched again', async () => {
    const { t, idOf } = await world();
    const admin = await person(t, 'admin', 'admin');
    answerWith('em_1');
    // Support throws, so Resend will send the webhook again; the archive files it meanwhile.
    throwing.support.add('em_1');
    expect((await deliver(t, { emailId: 'em_1', to: [SUPPORT, VT] })).status).toBe(500);
    await runDue(t, NOW);
    expect(await mailOf(t, 'em_1')).toMatchObject({ status: 'stored' });
    const receipt = await admin.as.mutation(api.machineryGroups.deleteMailFrom, {
      address: 'pat@example.test',
    });
    expect(
      await admin.as.query(api.machineryGroups.deletion, { id: receipt.deletionId }),
    ).toMatchObject({ deleted: 1, done: true });
    const ingests = (await jobs(t)).filter((j) => j.name === 'groupMail:ingest').length;
    logged.length = 0;
    expect((await deliver(t, { emailId: 'em_1', to: [SUPPORT, VT] })).status).toBe(200);
    expect(logged).toContain('resend-inbound: archive duplicate');
    expect(await mail(t)).toHaveLength(1);
    expect(await mailOf(t, 'em_1')).toMatchObject({ status: 'deleted' });
    expect(dayOf(await dayRows(t), idOf(VT))).toMatchObject({ count: 1 });
    expect(await metered(t)).toBe(1);
    expect((await jobs(t)).filter((j) => j.name === 'groupMail:ingest')).toHaveLength(ingests);
    // Support's own copy went in on the redelivery, counted by the archive's earlier meter.
    expect(await support(t)).toHaveLength(1);
  });

  test('deleting a group’s own address leaves a member’s post still coming in, which is stored under its real sender', async () => {
    const { t } = await world();
    const admin = await person(t, 'admin', 'admin');
    // Google's own notice, sent as the group: stored under the group's address.
    answerWith('em_notice', {
      from: 'VTNordicskating <vtnordicskating@googlegroups.com>',
      headers: { 'x-original-sender': [] },
    });
    await deliver(t, { emailId: 'em_notice' });
    await runDue(t, NOW);
    expect(await mailOf(t, 'em_notice')).toMatchObject({ status: 'stored', senderKey: VT });
    // A member's post, not yet fetched: its key is the group's rewritten From.
    answerWith('em_post');
    await deliver(t, { emailId: 'em_post' });
    expect(await mailOf(t, 'em_post')).toMatchObject({ status: 'pending', senderKey: VT });
    vi.setSystemTime(NOW + 1_000);
    const receipt = await admin.as.mutation(api.machineryGroups.deleteMailFrom, { address: VT });
    const read = () => admin.as.query(api.machineryGroups.deletion, { id: receipt.deletionId });
    expect(await read()).toMatchObject({ deleted: 1, done: false, waiting: 1 });
    expect(await mailOf(t, 'em_notice')).toMatchObject({ status: 'deleted' });
    expect(await mailOf(t, 'em_post')).toMatchObject({ status: 'pending' });
    await runDue(t, NOW + 1_000 + GROUP_MAIL_DELETE_RECHECK_MS);
    expect(await read()).toMatchObject({ deleted: 1, done: true });
    expect(await mailOf(t, 'em_post')).toMatchObject({
      status: 'stored',
      senderKey: 'pat@example.test',
      text: 'Black ice along the east shore.',
    });
  });

  test('a failed row goes with its address only when it holds nothing but its From', async () => {
    const { t } = await world();
    const admin = await person(t, 'admin', 'admin');
    const key = 'sam@example.test';
    const failed = (emailId: string, more: Partial<Doc<'groupMail'>> = {}) =>
      t.run((ctx) =>
        ctx.db.insert('groupMail', {
          emailId,
          receivedAt: NOW,
          status: 'failed',
          failedWhy: 'fetchFailed',
          attempts: 3,
          senderKey: key,
          fromEmail: key,
          ...more,
        }),
      );
    await failed('em_bare');
    // More than a page of failed rows holding words whose original sender was never read: left
    // for the July clear, and they can't keep the deletion going.
    for (let i = 0; i < GROUP_MAIL_PAGE; i++) await failed(`em_words_${i}`, { subject: 'Ice' });
    const receipt = await admin.as.mutation(api.machineryGroups.deleteMailFrom, { address: key });
    await runDue(t, NOW);
    expect(
      await admin.as.query(api.machineryGroups.deletion, { id: receipt.deletionId }),
    ).toMatchObject({ deleted: 1, done: true });
    expect(await mailOf(t, 'em_bare')).toMatchObject({ status: 'deleted' });
    expect((await mail(t)).filter((r) => r.status === 'failed')).toHaveLength(GROUP_MAIL_PAGE);
  });

  test('a deletion keeps looking while a message from before it stays pending', async () => {
    const { t } = await world();
    const admin = await person(t, 'admin', 'admin');
    await deliver(t, { emailId: 'em_slow' });
    vi.setSystemTime(NOW + 1_000);
    const receipt = await admin.as.mutation(api.machineryGroups.deleteMailFrom, {
      address: 'pat@example.test',
    });
    // Mail that arrives after the press (and also stays pending) isn't waited for.
    await deliver(t, { emailId: 'em_after' });
    const read = () => admin.as.query(api.machineryGroups.deletion, { id: receipt.deletionId });
    // Its fetch keeps failing (a 404) for a while: the deletion looks again each time.
    await runDue(t, NOW + 1_000 + 2 * GROUP_MAIL_DELETE_RECHECK_MS);
    expect(await read()).toMatchObject({ done: false, waiting: 1 });
    // Kept as failed, it is no longer coming in: the deletion finishes.
    await runDue(t, NOW + 1_000 + (GROUP_MAIL_FETCH_ATTEMPTS + 2) * STEP);
    expect(await mailOf(t, 'em_slow')).toMatchObject({ status: 'failed' });
    expect(await read()).toMatchObject({ deleted: 0, done: true, waiting: 0 });
  });

  test('a continuation whose record is gone or done does nothing', async () => {
    const { t } = await world();
    const deletionId = await t.run((ctx) =>
      ctx.db.insert('groupMailDeletes', { startedAt: NOW, deleted: 2, done: true }),
    );
    await stored(t, 2, 'pat@example.test');
    await t.mutation(internal.machineryGroups.continueDelete, {
      deletionId,
      senderKey: 'pat@example.test',
    });
    expect(await mail(t)).toHaveLength(2);
  });
});

// ── The July clear ──────────────────────────────────────────────────────────────────────────────

describe('the July clear', () => {
  const JULY = Date.UTC(2027, 6, 1);

  test('a no-op before July; on the day, everything from the season before goes, across passes', async () => {
    const { t, idOf } = await world();
    await t.run(async (ctx) => {
      for (let i = 0; i < GROUP_MAIL_PAGE + 10; i++) {
        await ctx.db.insert('groupMail', {
          emailId: `old-${i}`,
          receivedAt: JULY - DAY + i,
          status: 'stored',
          attempts: 1,
        });
      }
      await ctx.db.insert('groupMail', {
        emailId: 'old-deleted',
        receivedAt: JULY - DAY,
        status: 'deleted',
        attempts: 0,
      });
      await ctx.db.insert('groupMail', {
        emailId: 'old-capped',
        receivedAt: JULY - DAY,
        status: 'capped',
        attempts: 0,
      });
      await ctx.db.insert('groupMail', {
        emailId: 'new',
        receivedAt: JULY + 1,
        status: 'pending',
        attempts: 0,
      });
      await ctx.db.insert('groupMailDays', {
        day: groupMailDayOf(JULY - DAY),
        groupId: idOf(VT) ?? null,
        count: 9,
      });
      await ctx.db.insert('groupMailDays', { day: groupMailDayOf(JULY), groupId: null, count: 1 });
      await ctx.db.insert('groupMailDeletes', { startedAt: JULY - DAY, deleted: 1, done: true });
    });
    const before = await t.mutation(internal.groupMail.clearArchive, { now: JULY - 1 });
    expect(before).toMatchObject({ deleted: 0, counters: 0, truncated: false });
    vi.setSystemTime(JULY + 6 * 3_600_000);
    const tick = await t.mutation(internal.groupMail.clearArchive, { now: JULY + 6 * 3_600_000 });
    expect(tick).toMatchObject({ deleted: GROUP_MAIL_PAGE, counters: 0, truncated: true });
    expect('cronReport' in tick && tick.cronReport).toMatchObject({
      worked: true,
      counts: { deleted: GROUP_MAIL_PAGE, counters: 0 },
    });
    await runDue(t, JULY + 6 * 3_600_000);
    expect((await mail(t)).map((r) => r.emailId)).toEqual(['new']);
    expect((await dayRows(t)).map((r) => r.day)).toEqual([groupMailDayOf(JULY)]);
    expect(await t.run((ctx) => ctx.db.query('groupMailDeletes').collect())).toEqual([]);
  });

  test('a page of counters past the small page continues too', async () => {
    const { t } = await world();
    await t.run(async (ctx) => {
      for (let i = 0; i < GROUP_MAIL_SMALL_PAGE + 3; i++) {
        await ctx.db.insert('groupMailDays', {
          day: JULY - (i + 1) * DAY,
          groupId: null,
          count: 1,
        });
      }
    });
    const tick = await t.mutation(internal.groupMail.clearArchive, { now: JULY });
    expect(tick).toMatchObject({ counters: GROUP_MAIL_SMALL_PAGE, truncated: true });
    await runDue(t, NOW);
    expect(await dayRows(t)).toEqual([]);
  });

  test('is the Retention cron clear group archive', () => {
    expect(CLEAR_JOB).toBe('clear group archive');
  });
});

// ── The caps, under the harness's limits ────────────────────────────────────────────────────────

describe('a row at every cap', () => {
  /** A string of `n` UTF-16 units, three UTF-8 bytes each: the heaviest a capped field can be. */
  const heavy = (n: number) => '€'.repeat(n);

  test('the store writes one, and the filing, the clear and the deletion each take a full page of them', async () => {
    const { t } = await world();
    const admin = await person(t, 'admin', 'admin');
    // The store, from the fetch, with every field at its cap.
    await deliver(t, { emailId: 'em_max' });
    const [row] = await mail(t);
    const archived = {
      kind: 'email' as const,
      fromEmail: `${'a'.repeat(300)}@x.test`,
      fromName: heavy(MAX_EMAIL_NAME_LENGTH),
      senderEmail: `${'b'.repeat(300)}@x.test`,
      subject: heavy(GROUP_MAIL_SUBJECT_MAX),
      text: heavy(GROUP_MAIL_TEXT_MAX_BYTES / 3),
      textCut: true,
      headers: {
        listId: heavy(GROUP_MAIL_HEADER_MAX),
        messageId: heavy(GROUP_MAIL_HEADER_MAX),
        inReplyTo: heavy(GROUP_MAIL_HEADER_MAX),
        references: heavy(GROUP_MAIL_REFERENCES_MAX),
        date: heavy(GROUP_MAIL_HEADER_MAX),
        sender: heavy(GROUP_MAIL_HEADER_MAX),
        originalSender: heavy(GROUP_MAIL_HEADER_MAX),
      },
    };
    expect(
      await t.mutation(internal.groupMail.store, {
        mailId: row?._id as Id<'groupMail'>,
        archived,
      }),
    ).toBe('stored');
    const [full] = await mail(t);
    // A page of rows like it, all from one sender and from last season.
    await t.run(async (ctx) => {
      const { _id: _i, _creationTime: _c, ...doc } = full as Doc<'groupMail'>;
      for (let i = 0; i < GROUP_MAIL_PAGE * 2; i++) {
        await ctx.db.insert('groupMail', {
          ...doc,
          emailId: `max-${i}`,
          receivedAt: NOW - 200 * DAY,
        });
      }
    });
    // A filing page of them, every one moving.
    await t.run(async (ctx) => {
      for (const r of await ctx.db.query('groupMail').take(GROUP_MAIL_REFILE_PAGE + 1)) {
        if (r.receivedAt < NOW - DAY) {
          await ctx.db.patch(r._id, {
            groupId: undefined,
            matchedBy: undefined,
            headers: { ...r.headers, listId: '<vtnordicskating.googlegroups.com>' },
          });
        }
      }
    });
    expect(await t.mutation(internal.groupMail.refilePage, { dryRun: false })).toMatchObject({
      scanned: GROUP_MAIL_REFILE_PAGE,
      matched: GROUP_MAIL_REFILE_PAGE,
      isDone: false,
    });
    const receipt = await admin.as.mutation(api.machineryGroups.deleteMailFrom, {
      address: full?.senderKey as string,
    });
    expect(
      await admin.as.query(api.machineryGroups.deletion, { id: receipt.deletionId }),
    ).toMatchObject({ deleted: GROUP_MAIL_PAGE });
    // The rest by the July clear, a full page in one pass.
    vi.setSystemTime(Date.UTC(2027, 6, 2));
    const pass = await t.mutation(internal.groupMail.clearArchive, {});
    expect(pass.deleted).toBe(GROUP_MAIL_PAGE);
  });
});
