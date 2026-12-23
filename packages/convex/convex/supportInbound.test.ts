/**
 * **Email in** (`supportInbound`, `lib/supportInbound`, the `POST /resend-inbound` route): the signed
 * webhook, routing, the ledger and its one-row-per-email idempotency, the caps (each at the cap and
 * one past it), the fetch and its watch, the filing table (token, chain, new ticket; automated mail;
 * the automatic reopen), the meter, and the ledger's purge.
 *
 * No test reaches a provider: `fetch` is stubbed (the receiving API, Resend's sends, Clerk's users;
 * anything else throws). The fetch module is wrapped so its key is a placeholder passed in, never a
 * variable this file names. The scheduler is driven by hand ({@link runDue}), each job at its time.
 */

import {
  holdWaitMs,
  INBOUND_ACCEPTED_PER_DAY,
  INBOUND_ATTACHMENTS_ONLY_BODY,
  INBOUND_DAY_MS,
  INBOUND_EMAILS_PER_SENDER_DAY,
  INBOUND_FETCH_ATTEMPTS,
  INBOUND_FETCH_MAX_BYTES,
  INBOUND_FIRST_HOLD_MS,
  INBOUND_HOUR_MS,
  INBOUND_LEDGER_KEEP_DAYS,
  INBOUND_LEDGER_KEEP_MS,
  INBOUND_LIST_TICKETS_PER_DAY,
  INBOUND_NEW_TICKETS_PER_SENDER_HOUR,
  INBOUND_PENDING_MAX_MS,
  INBOUND_PER_TICKET_DAY,
  INBOUND_PER_TICKET_TOTAL,
  INBOUND_RATE_LIMIT_DEADLINE_MS,
  INBOUND_RATE_LIMIT_RESCHEDULES,
  INBOUND_RETRY_JITTER_MS,
  INBOUND_RETRY_MS,
  INBOUND_TICKETS_PER_DAY,
  INBOUND_TOO_LARGE_BODY,
  inboundJitterMs,
  isThreadToken,
  MAX_EMAIL_NAME_LENGTH,
  MAX_SUPPORT_BODY_LENGTH,
  replyAddressFor,
  threadHeaders,
} from '@skating/core';
import type { StaffContent } from '@skating/email';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import { Webhook } from 'standardwebhooks';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { RESEND_PROVIDER } from './lib/apiMeter';
import { readCount, SUPPORT_WAITING_KEY, touchTicketItem } from './lib/inboxItems';
import { profileEmailFields } from './lib/profileEmail';
import {
  arrivedBefore,
  fetchFailedAlert,
  GLOBAL_CAP_ALERT,
  GLOBAL_CAP_ALERT_KEY,
} from './lib/supportInbound';
import {
  EMAILED_TICKET_CATEGORY,
  inboundReceivedBefore,
  inboundWithOutcomeSince,
} from './lib/supportLookups';
import { inboundSenders, senderLooksAutomated } from './lib/supportThread';
import { newAnswerAt as newAnswerAtOf, repliedAt as repliedAtOf } from './lib/supportWaiting';
import { undoState } from './lib/undo';
import { INBOUND_REOPEN_NO_UNDO } from './lib/undoHandlersSupport';
import schema from './schema';
import { PURGE_JOB, PURGE_PAGE } from './supportInbound';

/**
 * Whether the deployment "has" an inbound key: the wrapped fetch passes a placeholder, or nothing.
 * A 429's wait inside the fetch is recorded, not slept (the clock here is faked).
 */
const keyState = vi.hoisted(() => ({ set: true, slept: [] as number[] }));
const PLACEHOLDER_KEY = 're_test_inbound_placeholder';
vi.mock('./lib/resendInbound', async (importOriginal) => {
  const real = await importOriginal<typeof import('./lib/resendInbound')>();
  return {
    ...real,
    fetchReceivedEmail: (emailId: string) =>
      real.fetchReceivedEmail(emailId, keyState.set ? PLACEHOLDER_KEY : undefined, {
        sleep: async (ms: number) => {
          keyState.slept.push(ms);
        },
      }),
  };
});

/** A meter that fails, to show a failed count never loses the email. */
const meterState = vi.hoisted(() => ({ fail: false }));
vi.mock('./lib/apiMeter', async (importOriginal) => {
  const real = await importOriginal<typeof import('./lib/apiMeter')>();
  return {
    ...real,
    recordApiCall: (...args: Parameters<typeof real.recordApiCall>) =>
      meterState.fail ? Promise.reject(new Error('meter down')) : real.recordApiCall(...args),
    // The received-mail meter calls its own module's `recordApiCall`, past the mock above: its
    // ledger read is the one that fails, so the real meter's own catch is what's under test.
    meterReceivedEmail: (...args: Parameters<typeof real.meterReceivedEmail>) => {
      const [ctx, ...rest] = args;
      if (!meterState.fail) return real.meterReceivedEmail(ctx, ...rest);
      const db = new Proxy(ctx.db, {
        get(target, key) {
          if (key === 'query') {
            return (table: string) => {
              if (table === 'externalApiCalls') throw new Error('meter down');
              return target.query(table as never);
            };
          }
          const value = Reflect.get(target, key);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
      return real.meterReceivedEmail({ ...ctx, db }, ...rest);
    },
  };
});

const modules = import.meta.glob('./**/*.*s');

/** The fetch-failed email's subject: the same whatever email it names. */
const FETCH_FAILED_SUBJECT = fetchFailedAlert('').subject;

/** Every word a staff email says: its subject, title and each block's text, label and value. */
function wordsOf(content: StaffContent): string {
  const out: string[] = [content.subject, content.title];
  for (const b of content.blocks) {
    if ('text' in b) out.push(b.text);
    if (b.kind === 'facts') for (const r of b.rows) out.push(r.label, r.value);
  }
  return out.join(' ');
}

/** A facts row's value by its label. */
function factOf(content: StaffContent, label: string): string | undefined {
  for (const b of content.blocks) {
    if (b.kind === 'facts') return b.rows.find((r) => r.label === label)?.value;
  }
  return undefined;
}
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const NOW = Date.parse('2026-12-14T15:00:00Z');
const MIN = 60_000;
/** The harness steps its clock a millisecond a transaction: a job is due "at" a moment within this. */
const EPS = 500;
/** A watch's longest wait: five minutes and the most an email's jitter adds. */
const STEP = INBOUND_RETRY_MS + INBOUND_RETRY_JITTER_MS;

const SUPPORT = 'support+dev@skate.report';
const SECRET = `whsec_${btoa('a-32-byte-test-secret-for-mail!!')}`;
const SENDING_KEY = 're_test_sending_only';

// ── The provider, faked ─────────────────────────────────────────────────────────────────────────

type Answer = () => Response;
/** The receiving API's answers, by email id; an id with none is a 404. */
const answers = new Map<string, Answer[]>();
/** Every receiving-API call: its id and the key it carried. */
const fetches: { id: string; auth: string | null }[] = [];
type Mail = { to: string; subject: string; text: string; html: string };
const mailed: Mail[] = [];
let clerkAddresses: Record<string, string> = {};

const RECEIVING = 'https://api.resend.com/emails/receiving/';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(NOW);
  keyState.set = true;
  keyState.slept.length = 0;
  meterState.fail = false;
  answers.clear();
  fetches.length = 0;
  mailed.length = 0;
  clerkAddresses = {};
  vi.stubEnv('RESEND_WEBHOOK_SECRET', SECRET);
  vi.stubEnv('SUPPORT_INBOUND_EMAIL', SUPPORT);
  vi.stubEnv('RESEND_API_KEY', SENDING_KEY);
  vi.stubEnv('RESEND_FROM_EMAIL', 'gli@example.test');
  vi.stubEnv('CLERK_SECRET_KEY', 'sk_test_fake');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.startsWith(RECEIVING)) {
        const id = decodeURIComponent(url.slice(RECEIVING.length).split('?')[0] as string);
        const auth = new Headers(init?.headers).get('authorization');
        fetches.push({ id, auth });
        const queue = answers.get(id);
        const next = queue && queue.length > 1 ? queue.shift() : queue?.[0];
        return next ? next() : new Response('{"message":"not found"}', { status: 404 });
      }
      if (url.startsWith('https://api.resend.com/')) {
        mailed.push(JSON.parse(String(init?.body)) as Mail);
        return new Response('{}', { status: 200 });
      }
      if (url.startsWith('https://api.clerk.com/v1/users/')) {
        const address = clerkAddresses[url.slice('https://api.clerk.com/v1/users/'.length)];
        if (address === undefined) return new Response('{}', { status: 404 });
        return new Response(
          JSON.stringify({
            primary_email_address_id: 'e1',
            email_addresses: [{ id: 'e1', email_address: address }],
          }),
          { status: 200 },
        );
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

/**
 * What the receiving API answers for an email, with sensible defaults — in the shape Resend documents
 * (https://resend.com/docs/api-reference/emails/retrieve-received-email): `from` is the sender's
 * `From` as their mail program wrote it, which the answer carries in `headers.from`, with the bare
 * address alone at the top level. `topFrom` sets the top-level value outright.
 */
type Received = {
  from?: string | null;
  topFrom?: string | null;
  subject?: string | null;
  text?: string | null;
  html?: string | null;
  headers?: Record<string, string | string[]>;
  message_id?: string | null;
  dmarc?: string;
  attachments?: Record<string, unknown>[];
};
function answerWith(id: string, r: Received = {}, extra: Answer[] = []) {
  const from = r.from === undefined ? 'Sam Skater <sam@example.test>' : r.from;
  const json = {
    object: 'email',
    id,
    to: [SUPPORT],
    from: r.topFrom !== undefined ? r.topFrom : from === null ? null : bareOf(from),
    subject: r.subject === undefined ? 'Help with my account' : r.subject,
    text: r.text === undefined ? 'The map will not load for me.' : r.text,
    html: r.html ?? null,
    headers: { ...(from !== null ? { from } : {}), ...r.headers },
    message_id: r.message_id === undefined ? `<${id}@mail.example.test>` : r.message_id,
    authentication: { spf: 'pass', dkim: 'pass', dmarc: r.dmarc ?? 'pass' },
    attachments: r.attachments ?? [],
  };
  answers.set(id, [...extra, () => Response.json(json)]);
}

/**
 * The bare address in a `From` value (`Sam <sam@x.test>` → `sam@x.test`), as Resend puts it in the
 * webhook's and the answer's top-level `from`; a value with no angle brackets is already bare.
 */
function bareOf(from: string): string {
  return /<([^<>]*)>\s*$/u.exec(from)?.[1] ?? from;
}

/** A delivery signed the way Svix signs, as Resend sends it. */
function signed(payload: unknown, secret = SECRET, at = new Date()) {
  const body = JSON.stringify(payload);
  const id = `msg_${Math.random().toString(36).slice(2)}`;
  return {
    body,
    headers: {
      'content-type': 'application/json',
      'svix-id': id,
      'svix-timestamp': String(Math.floor(at.getTime() / 1000)),
      'svix-signature': new Webhook(secret).sign(id, at, body),
    },
  };
}

type Event = {
  emailId: string;
  from?: string;
  to?: string[];
  cc?: string[];
  receivedFor?: string[];
  messageId?: string | null;
};
const eventOf = (e: Event) => ({
  type: 'email.received',
  created_at: new Date(NOW).toISOString(),
  data: {
    email_id: e.emailId,
    created_at: new Date(NOW).toISOString(),
    from: bareOf(e.from ?? 'Sam Skater <sam@example.test>'),
    to: e.to ?? [SUPPORT],
    cc: e.cc ?? [],
    bcc: [],
    received_for: e.receivedFor ?? [],
    message_id: e.messageId === undefined ? `<${e.emailId}@mail.example.test>` : e.messageId,
    subject: 'Help with my account',
    attachments: [],
  },
});

async function deliver(t: T, e: Event, opts: { secret?: string; at?: Date } = {}) {
  const { body, headers } = signed(eventOf(e), opts.secret, opts.at);
  return t.fetch('/resend-inbound', { method: 'POST', headers, body });
}

// ── The scheduler, by hand ──────────────────────────────────────────────────────────────────────

type Job = { _id: string; name: string; scheduledTime: number; args: unknown[] };
const ran = new WeakMap<T, Set<string>>();
const jobs = async (t: T): Promise<Job[]> =>
  (await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect())) as Job[];
const pendingJobs = async (t: T, name: string) =>
  (await jobs(t)).filter((j) => j.name === name && !ran.get(t)?.has(j._id));

/** Run every job of ours due by `to`, in time order, each at its own time; others are skipped. */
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
    if (due.name === 'supportInbound:ingest') await t.action(internal.supportInbound.ingest, args);
    else if (due.name === 'supportInbound:watch') {
      await t.mutation(internal.supportInbound.watch, args);
    } else if (due.name === 'supportInbound:purgeLedger') {
      await t.mutation(internal.supportInbound.purgeLedger, args);
    } else if (due.name === 'operatorAlerts:broadcastToStaff') {
      await t.action(internal.operatorAlerts.broadcastToStaff, args);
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

async function person(t: T, subject: string, role: 'member' | 'admin') {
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
      createdAt: NOW - 100 * 86_400_000,
    }),
  );
  clerkAddresses[subject] = `${subject}@example.test`;
  return id;
}

async function world() {
  const t = harness();
  await person(t, 'user_admin', 'admin');
  return t;
}

const ledger = (t: T) => t.run((ctx) => ctx.db.query('supportInbound').collect());
const ledgerRow = async (t: T, emailId: string) =>
  (await ledger(t)).find((r) => r.emailId === emailId) as Doc<'supportInbound'>;
const tickets = (t: T) => t.run((ctx) => ctx.db.query('supportTickets').collect());
const messagesOf = (t: T, ticketId: Id<'supportTickets'>) =>
  t.run((ctx) =>
    ctx.db
      .query('supportMessages')
      .withIndex('by_ticket_created', (q) => q.eq('ticketId', ticketId))
      .collect(),
  );
const audits = (t: T) => t.run((ctx) => ctx.db.query('moderationActions').collect());
const meterCalls = async (t: T) =>
  (await t.run((ctx) => ctx.db.query('externalApiCalls').collect()))
    .filter((r) => r.provider === RESEND_PROVIDER)
    .reduce((n, r) => n + r.calls, 0);

let seq = 0;
const nextId = () => `0b9c1f4e-6a2d-4c1e-9f7a-${String(++seq).padStart(12, '0')}`;

/** One email, end to end: answered by the provider, delivered, its fetch run. */
async function email(t: T, e: Partial<Event> = {}, r: Received = {}, extra: Answer[] = []) {
  const emailId = e.emailId ?? nextId();
  answerWith(emailId, { ...(e.from !== undefined ? { from: e.from } : {}), ...r }, extra);
  const res = await deliver(t, { ...e, emailId });
  expect(res.status).toBe(200);
  await runDue(t, Date.now());
  return ledgerRow(t, emailId);
}

/** A ledger row as accept would have written it, for setting up the caps. */
const ledgerAt = (
  t: T,
  row: Partial<Doc<'supportInbound'>> & {
    receivedAt: number;
    outcome: Doc<'supportInbound'>['outcome'];
  },
) =>
  t.run((ctx) =>
    ctx.db.insert('supportInbound', {
      emailId: nextId(),
      attempts: 1,
      ...row,
    } as Doc<'supportInbound'>),
  );

/** Accept directly (the route's one mutation), with defaults. */
const accept = (
  t: T,
  over: Partial<{ from: string; token: string | null; strayTag: boolean }> = {},
) =>
  t.mutation(internal.supportInbound.accept, {
    emailId: nextId(),
    from: over.from ?? 'sam@example.test',
    messageId: null,
    token: over.token ?? null,
    strayTag: over.strayTag ?? false,
  });

/** An emailed ticket, opened the real way: its token, its id. */
async function opened(t: T, from = 'Sam Skater <sam@example.test>', r: Received = {}) {
  const row = await email(t, { from }, r);
  expect(row.outcome).toBe('ticket');
  const ticket = (await t.run((ctx) =>
    ctx.db.get(row.ticketId as Id<'supportTickets'>),
  )) as Doc<'supportTickets'>;
  return { ticket, token: ticket.threadToken as string, row };
}
const toToken = (token: string) => [replyAddressFor(SUPPORT, token)];

// ── The webhook ─────────────────────────────────────────────────────────────────────────────────

describe('the webhook', () => {
  test('a secret unset or malformed is a 500, a forged or stale signature a 400: nothing stored', async () => {
    const t = await world();
    vi.stubEnv('RESEND_WEBHOOK_SECRET', '');
    expect((await deliver(t, { emailId: nextId() })).status).toBe(500);
    vi.stubEnv('RESEND_WEBHOOK_SECRET', 'whsec_not*base64!');
    expect((await deliver(t, { emailId: nextId() })).status).toBe(500);
    vi.stubEnv('RESEND_WEBHOOK_SECRET', SECRET);
    const other = `whsec_${btoa('another-32-byte-secret-entirely')}`;
    expect((await deliver(t, { emailId: nextId() }, { secret: other })).status).toBe(400);
    const stale = new Date(NOW - 10 * MIN);
    expect((await deliver(t, { emailId: nextId() }, { at: stale })).status).toBe(400);
    const unsigned = await t.fetch('/resend-inbound', {
      method: 'POST',
      body: JSON.stringify(eventOf({ emailId: nextId() })),
    });
    expect(unsigned.status).toBe(400);
    expect(await ledger(t)).toEqual([]);
    expect(await jobs(t)).toEqual([]);
  });

  test('another event, or one with no readable id, is a 200 with nothing stored', async () => {
    const t = await world();
    const { body, headers } = signed({ type: 'email.sent', data: { email_id: nextId() } });
    expect((await t.fetch('/resend-inbound', { method: 'POST', headers, body })).status).toBe(200);
    const bad = signed({ type: 'email.received', data: { email_id: 'id/../../domains' } });
    expect((await t.fetch('/resend-inbound', { method: 'POST', ...bad })).status).toBe(200);
    expect(await ledger(t)).toEqual([]);
    expect(await meterCalls(t)).toBe(0);
  });

  test('mail not addressed to this deployment, or with no support address set, is a 200 with nothing stored', async () => {
    const t = await world();
    // Production's bare address, another address at the domain, a lookalike.
    for (const to of [
      ['support@skate.report'],
      ['hello@skate.report'],
      ['support+dev@skate.report.evil.test'],
    ]) {
      expect((await deliver(t, { emailId: nextId(), to })).status).toBe(200);
    }
    vi.stubEnv('SUPPORT_INBOUND_EMAIL', '');
    expect((await deliver(t, { emailId: nextId() })).status).toBe(200);
    expect(await ledger(t)).toEqual([]);
    expect(await jobs(t)).toEqual([]);
    expect(await meterCalls(t)).toBe(0);
  });

  test('support’s address in cc or received_for routes; the email is accepted, its fetch and watch scheduled', async () => {
    const t = await world();
    const a = nextId();
    const b = nextId();
    expect((await deliver(t, { emailId: a, to: ['x@example.test'], cc: [SUPPORT] })).status).toBe(
      200,
    );
    expect(
      (await deliver(t, { emailId: b, to: ['list@example.test'], receivedFor: [SUPPORT] })).status,
    ).toBe(200);
    expect((await ledger(t)).map((r) => r.outcome)).toEqual(['pending', 'pending']);
    expect((await pendingJobs(t, 'supportInbound:ingest')).length).toBe(2);
    const watches = await pendingJobs(t, 'supportInbound:watch');
    expect(watches.length).toBe(2);
    // Five minutes on, plus each email's own jitter.
    for (const [w, emailId] of [
      [watches[0], a],
      [watches[1], b],
    ] as const) {
      const at = NOW + INBOUND_RETRY_MS + inboundJitterMs(emailId, 'watch:1');
      expect(Math.abs((w?.scheduledTime ?? 0) - at)).toBeLessThan(EPS);
      expect(w?.args[0]).toMatchObject({ round: 1 });
    }
  });

  test('a redelivery is answered 200 and changes nothing: one row, one fetch, one meter count', async () => {
    // No staff, so nothing is sent: the Resend row counts received mail alone.
    const t = harness();
    const emailId = nextId();
    answerWith(emailId);
    for (let i = 0; i < 3; i++) expect((await deliver(t, { emailId })).status).toBe(200);
    await runDue(t, NOW);
    // And once more after it was filed.
    expect((await deliver(t, { emailId })).status).toBe(200);
    await runDue(t, NOW + 20 * MIN);
    expect((await ledger(t)).length).toBe(1);
    expect(fetches.length).toBe(1);
    expect(await meterCalls(t)).toBe(1);
    expect((await tickets(t)).length).toBe(1);
  });

  test('a bad or own-domain sender is dropped at accept, recorded, metered, never fetched', async () => {
    const t = await world();
    const bad = await email(t, { from: 'not an address' });
    expect(bad).toMatchObject({ outcome: 'dropped', dropWhy: 'badSender' });
    expect(bad.fromEmail).toBeUndefined();
    for (const from of ['Gli <auth@skate.report>', 'post@update.skate.report']) {
      expect(await email(t, { from })).toMatchObject({ outcome: 'dropped', dropWhy: 'ownDomain' });
    }
    expect(fetches).toEqual([]);
    expect(await meterCalls(t)).toBe(3);
  });

  test('the ledger never holds a subject or a word of the body', async () => {
    const t = await world();
    const subject = 'My secret subject line';
    const text = 'A body sentence nobody should find in the ledger.';
    const first = await opened(t, undefined, { subject, text });
    await email(t, { to: toToken(first.token) }, { subject: `Re: ${subject}`, text });
    await email(t, { from: 'not an address' });
    const KEYS = new Set([
      '_id',
      '_creationTime',
      'emailId',
      'receivedAt',
      'fromEmail',
      'messageId',
      'token',
      'strayTag',
      'outcome',
      'dropWhy',
      'ticketId',
      'attempts',
      'accepted',
      'deferrals',
      'fetchGen',
    ]);
    for (const row of await ledger(t)) {
      for (const key of Object.keys(row)) expect(KEYS.has(key), key).toBe(true);
      const json = JSON.stringify(row);
      expect(json).not.toContain('secret subject');
      expect(json).not.toContain('nobody should find');
      expect(json).not.toContain('Sam Skater');
    }
  });
});

// ── Filing ──────────────────────────────────────────────────────────────────────────────────────

describe('a new ticket', () => {
  test('is filed from an email: no person, a minted token, an excerpt on the row, the full text on its opening message', async () => {
    const t = await world();
    const long = `${'Hello there. '.repeat(600)}`.trim();
    const { ticket, row } = await opened(t, 'Sam Skater <Sam@Example.test>', {
      text: long,
      subject: 'Re: Fwd: Lost my map',
      dmarc: 'fail',
      headers: { references: '<a@x.test> <b@x.test>' },
    });
    expect(ticket).toMatchObject({
      category: EMAILED_TICKET_CATEGORY,
      status: 'open',
      origin: 'email',
      fromEmail: 'sam@example.test',
      fromName: 'Sam Skater',
      emailAuth: 'fail',
      emailMessageId: `<${row.emailId}@mail.example.test>`,
      inboundCount: 1,
    });
    expect(ticket.userId).toBeUndefined();
    expect(ticket.clerkUserId).toBeUndefined();
    expect(ticket.strayToken).toBeUndefined();
    expect(isThreadToken(ticket.threadToken as string)).toBe(true);
    expect(ticket.subject).toBe('Re: Fwd: Lost my map');
    expect(ticket.body.length).toBeLessThanOrEqual(MAX_SUPPORT_BODY_LENGTH);
    expect(long.startsWith(ticket.body)).toBe(true);
    expect(ticket.emailReferences).toEqual([
      '<a@x.test>',
      '<b@x.test>',
      `<${row.emailId}@mail.example.test>`,
    ]);
    const [opening, ...rest] = await messagesOf(t, ticket._id);
    expect(rest).toEqual([]);
    expect(opening).toMatchObject({
      kind: 'inbound',
      opening: true,
      body: long,
      fromEmail: 'sam@example.test',
      emailMessageId: `<${row.emailId}@mail.example.test>`,
    });
    expect(opening?.via).toBeUndefined();
    expect(opening?.authorId).toBeUndefined();
    // Its Inbox item, and the lane's staff email; no audit row.
    const members = await t.run((ctx) =>
      ctx.db
        .query('inboxItemMembers')
        .withIndex('by_source', (q) =>
          q.eq('sourceTable', 'supportTickets').eq('sourceId', ticket._id),
        )
        .collect(),
    );
    expect(members).toHaveLength(1);
    expect(await audits(t)).toEqual([]);
    await runDue(t, Date.now());
    const lane = mailed.filter((m) => m.subject.includes('new in Support'));
    expect(lane).toHaveLength(1);
    // Its excerpt, quoted (D441): cut at the excerpt's cap, never the sender's name or address.
    expect(lane[0]?.text).toContain('OTHER · BY EMAIL');
    expect(lane[0]?.text).toContain('> Hello there. Hello there.');
    expect(lane[0]?.text).toContain('Hello there.…');
    expect(lane[0]?.text).not.toContain('Sam');
    expect(lane[0]?.text).not.toContain('@');
    // The key was the inbound placeholder, never the sending key.
    expect(fetches.map((f) => f.auth)).toEqual([`Bearer ${PLACEHOLDER_KEY}`]);
  });

  test('a spam-shaped email’s excerpt in the lane email has its links and addresses replaced', async () => {
    const t = await world();
    await opened(t, 'Prize Desk <win@prizes.example>', {
      subject: 'You won',
      text: 'CLAIM NOW at https://prizes.example/claim or www.prizes.example, bit.ly/x9 and ｐｒｉｚｅ．ｃｏｍ \u202ereversed\u202c — write to win@prizes.example',
    });
    await runDue(t, Date.now());
    const lane = mailed.filter((m) => m.subject.includes('new in Support'));
    expect(lane).toHaveLength(1);
    for (const part of [lane[0]?.text ?? '', lane[0]?.html ?? '']) {
      expect(part).toContain(
        'CLAIM NOW at [link] or [link] [link] and [link] reversed — write to [address]',
      );
      expect(part).not.toContain('prizes');
      expect(part).not.toContain('bit.ly');
      expect(part).not.toContain('\u202e');
    }
    expect(lane[0]?.html).toContain('OTHER · BY EMAIL</p>');
    expect(lane[0]?.text).not.toContain('Prize Desk');
  });

  test('HTML-only mail is filed as text; a display name is kept only when it is the ledger’s own sender', async () => {
    const t = await world();
    const { ticket } = await opened(t, 'sam@example.test', {
      from: 'Someone Else <other@example.test>',
      text: null,
      html: '<p>Hello <b>staff</b></p><script>x()</script>',
      subject: null,
      message_id: null,
    });
    expect(ticket.fromName).toBeUndefined();
    expect(ticket.subject).toBeUndefined();
    expect(ticket.emailMessageId).toBeUndefined();
    expect(ticket.emailReferences).toBeUndefined();
    const [opening] = await messagesOf(t, ticket._id);
    expect(opening?.body).toBe('Hello staff');
  });

  test('what is filed is the cleaned text: no bidi override, NUL or CR in the excerpt, the opening message or an answer', async () => {
    const t = await world();
    // Spelled by code point, so this file itself never carries a bidi override or a control.
    const [RLO, NUL, CR] = [0x202e, 0x0, 0xd].map((c) => String.fromCodePoint(c)) as [
      string,
      string,
      string,
    ];
    const dirty = `Hello ${RLO}staff${NUL},${CR}\nthe map is blank${CR}\n`;
    const clean = 'Hello staff,\nthe map is blank';
    const { ticket, token } = await opened(t, 'sam@example.test', { text: dirty });
    await email(t, { to: toToken(token) }, { text: dirty });
    const [opening, answer] = await messagesOf(t, ticket._id);
    for (const stored of [ticket.body, opening?.body, answer?.body]) {
      expect(stored).toBe(clean);
      for (const c of [RLO, NUL, CR]) expect(stored).not.toContain(c);
    }
    // The same on the HTML path, where the cleaning runs after the entities are decoded.
    const html = await opened(t, 'pat@example.test', {
      text: null,
      html: `<p>Hello &#x202E;staff&#0;,</p>${CR}\n<p>the map is blank</p>`,
    });
    const [htmlOpening] = await messagesOf(t, html.ticket._id);
    for (const stored of [html.ticket.body, htmlOpening?.body]) {
      for (const c of [RLO, NUL, CR]) expect(stored).not.toContain(c);
    }
  });

  test('with no top-level sender, subject or id, the headers’ first values are read', async () => {
    const t = await world();
    const { ticket } = await opened(t, 'sam@example.test', {
      from: null,
      subject: null,
      message_id: null,
      headers: {
        from: ['Sam Header <sam@example.test>', 'Other <o@example.test>'],
        subject: ['From the header', 'second'],
        'message-id': '<hdr@x.test>',
        'in-reply-to': ['<nothing@x.test>', '<nothing2@x.test>'],
      },
    });
    expect(ticket).toMatchObject({
      fromName: 'Sam Header',
      subject: 'From the header',
      emailMessageId: '<hdr@x.test>',
    });
  });

  test('a subject read from the header is decoded first; one that cannot be read is no subject', async () => {
    const subjectOf = async (header: string, subject: string | null = null) => {
      const t = await world();
      const { ticket } = await opened(t, 'sam@example.test', {
        subject,
        headers: { subject: header },
      });
      return ticket.subject;
    };
    expect(await subjectOf('=?UTF-8?B?TGFrZSBNb3JleSDinYQ=?=')).toBe('Lake Morey \u2744');
    expect(await subjectOf('=?UTF-8?Q?Gl=C3=AB_report?=')).toBe('Gl\u00eb report');
    expect(await subjectOf('=?koi8-r?B?8NLJ18XU?=')).toBeUndefined();
    expect(await subjectOf('=?UTF-8?Q?a=E2=80=AE?=')).toBe('a');
    // The email's own subject is text already, and wins: it is not decoded again.
    expect(await subjectOf('=?UTF-8?B?eA==?=', 'Literal =?x?Q?y?= text')).toBe(
      'Literal =?x?Q?y?= text',
    );
  });

  describe('the sender’s name, in the shape Resend documents (bare top-level `from`, the name in `headers.from`)', () => {
    const nameOf = async (r: Received, from = 'sam@example.test') => {
      const t = await world();
      const { ticket } = await opened(t, from, r);
      return ticket.fromName;
    };

    test('is read from the header, the top-level address being bare', async () => {
      expect(await nameOf({ from: 'Sam Skater <Sam@Example.test>' })).toBe('Sam Skater');
      expect(await nameOf({ from: '"Lee, Sam" <sam@example.test>' })).toBe('Lee, Sam');
    });

    test('is no name when the header’s address is not the ledger’s sender', async () => {
      expect(
        await nameOf({ topFrom: 'sam@example.test', headers: { from: 'Pat <pat@example.test>' } }),
      ).toBeUndefined();
    });

    test('uses a repeated header’s first value', async () => {
      expect(
        await nameOf({
          headers: { from: ['Sam First <sam@example.test>', 'Sam Second <sam@example.test>'] },
        }),
      ).toBe('Sam First');
    });

    test('falls back to a top-level value that carries one, when the header has none', async () => {
      expect(
        await nameOf({
          topFrom: 'Sam Top <sam@example.test>',
          headers: { from: 'sam@example.test' },
        }),
      ).toBe('Sam Top');
    });

    test('is decoded from RFC 2047 words, and judged after decoding', async () => {
      expect(await nameOf({ from: '=?UTF-8?B?U8OkbSBTa2F0ZXI=?= <sam@example.test>' })).toBe(
        'Säm Skater',
      );
      expect(
        await nameOf({ from: '=?UTF-8?Q?S=C3=A4m?= =?UTF-8?Q?_Skater?= <sam@example.test>' }),
      ).toBe('Säm Skater');
      // An encoded at sign is no name; an encoded bidi override is removed; an unknown charset is none.
      expect(
        await nameOf({ from: '=?UTF-8?Q?support=40skate.report?= <sam@example.test>' }),
      ).toBeUndefined();
      expect(await nameOf({ from: '=?UTF-8?Q?Sam=E2=80=AELee?= <sam@example.test>' })).toBe(
        'SamLee',
      );
      expect(await nameOf({ from: '=?KOI8-R?Q?abc?= <sam@example.test>' })).toBeUndefined();
    });

    test('is capped at the name’s length', async () => {
      const name = await nameOf({ from: `${'n'.repeat(500)} <sam@example.test>` });
      expect(name).toBe('n'.repeat(MAX_EMAIL_NAME_LENGTH));
    });
  });

  test('a stray tag or a token that finds no ticket opens a new ticket marked strayToken', async () => {
    const t = await world();
    const unknown = 'a'.repeat(26);
    expect(isThreadToken(unknown)).toBe(true);
    const lost = await email(t, { to: toToken(unknown) });
    expect(lost.outcome).toBe('ticket');
    expect(lost.token).toBe(unknown);
    const stray = await email(t, { to: ['support+dev-t-mangled@skate.report'] });
    expect(stray.outcome).toBe('ticket');
    expect(stray.strayTag).toBe(true);
    for (const row of [lost, stray]) {
      const ticket = await t.run((ctx) => ctx.db.get(row.ticketId as Id<'supportTickets'>));
      expect(ticket?.strayToken).toBe(true);
    }
  });

  test('attachments with no words are filed with a line saying so; no words and no attachments are dropped', async () => {
    const t = await world();
    const files = await email(
      t,
      {},
      {
        text: '  ',
        attachments: [
          { filename: 'photo.jpg', content_type: 'image/jpeg', size: 1234 },
          { filename: 'notes.pdf', content_type: 'application/pdf', size: 99 },
        ],
      },
    );
    expect(files.outcome).toBe('ticket');
    const [opening] = await messagesOf(t, files.ticketId as Id<'supportTickets'>);
    expect(opening?.body).toBe(INBOUND_ATTACHMENTS_ONLY_BODY);
    expect(opening?.attachmentsDropped?.map((a) => a.filename)).toEqual(['photo.jpg', 'notes.pdf']);
    const empty = await email(t, {}, { text: '', html: '' });
    expect(empty).toMatchObject({ outcome: 'dropped', dropWhy: 'empty' });
  });

  test('an answer too large to read is filed from its metadata, with a line saying so', async () => {
    const t = await world();
    const emailId = nextId();
    answers.set(emailId, [
      () =>
        new Response('x', {
          status: 200,
          headers: { 'content-length': String(INBOUND_FETCH_MAX_BYTES + 1) },
        }),
    ]);
    await deliver(t, { emailId });
    await runDue(t, NOW);
    const row = await ledgerRow(t, emailId);
    expect(row.outcome).toBe('ticket');
    const ticket = await t.run((ctx) => ctx.db.get(row.ticketId as Id<'supportTickets'>));
    expect(ticket).toMatchObject({ emailAuth: 'unknown', fromEmail: 'sam@example.test' });
    expect(ticket?.subject).toBeUndefined();
    const [opening] = await messagesOf(t, row.ticketId as Id<'supportTickets'>);
    expect(opening?.body).toBe(INBOUND_TOO_LARGE_BODY);
  });

  test('an auto-reply or a bounce with no ticket never opens one', async () => {
    const t = await world();
    expect(await email(t, {}, { headers: { 'auto-submitted': 'auto-replied' } })).toMatchObject({
      outcome: 'dropped',
      dropWhy: 'automated',
    });
    expect(
      await email(
        t,
        { from: 'MAILER-DAEMON@mx.example.test' },
        { from: 'MAILER-DAEMON@mx.example.test' },
      ),
    ).toMatchObject({ outcome: 'dropped', dropWhy: 'automated' });
    expect(await tickets(t)).toEqual([]);
  });

  test.each([
    ['an unsubscribe header', { 'list-unsubscribe': '<https://x.test/u>' }],
    ['a list’s id', { 'list-id': '<news.example.test>' }],
    // As the provider really sends the List-* headers: folded into one `list`, as text.
    ['folded headers', { list: '{"unsubscribe":{"url":"https://example.com/leave"}}' }],
    ['a bulk precedence', { precedence: 'bulk' }],
    [
      'a list’s id, sent by a machine',
      { 'list-id': '<x.test>', 'auto-submitted': 'auto-generated' },
    ],
  ])('list mail opens a ticket, where staff see it: %s', async (_, headers) => {
    const t = await world();
    expect((await email(t, {}, { headers })).outcome).toBe('ticket');
    expect(await tickets(t)).toHaveLength(1);
  });

  test.each([
    ['a bulk precedence', { precedence: 'bulk', 'auto-submitted': 'auto-replied' }],
    ['a list’s id', { 'list-id': '<x.test>', 'x-autoreply': 'yes' }],
  ])('an out-of-office marked as list mail opens no ticket: %s', async (_, headers) => {
    const t = await world();
    expect(await email(t, {}, { headers })).toMatchObject({
      outcome: 'dropped',
      dropWhy: 'automated',
    });
    expect(await tickets(t)).toEqual([]);
  });

  test('a ticket a machine’s list mail opened says so on its first message; one from a person’s mail service doesn’t', async () => {
    const t = await world();
    const machine = await email(
      t,
      { from: 'no-reply@shop.example.test' },
      { headers: { 'list-id': '<x.test>' } },
    );
    const sent = await messagesOf(t, machine.ticketId as Id<'supportTickets'>);
    expect(sent.map((m) => [m.opening, m.automated])).toEqual([[true, 'autoReply']]);
    const ticket = (await tickets(t))[0] as Doc<'supportTickets'>;
    expect(senderLooksAutomated(ticket, sent)).toBe(true);
    const written = await email(t, {}, { headers: { 'list-unsubscribe': '<https://x.test/u>' } });
    const own = await messagesOf(t, written.ticketId as Id<'supportTickets'>);
    expect(own.map((m) => [m.opening, m.automated])).toEqual([[true, undefined]]);
  });

  test(`list mail opens ${INBOUND_LIST_TICKETS_PER_DAY} tickets a day at most, and never takes a person’s room`, async () => {
    const t = await world();
    const list = { headers: { 'list-id': '<x.test>' } };
    for (let i = 0; i < INBOUND_LIST_TICKETS_PER_DAY - 1; i++) {
      await ledgerAt(t, {
        fromEmail: `l${i}@example.test`,
        receivedAt: Date.now() - MIN,
        outcome: 'ticket',
        listMail: true,
      });
    }
    // Yesterday's list mail and today's people: neither counts.
    await ledgerAt(t, {
      fromEmail: 'old@example.test',
      receivedAt: Date.now() - INBOUND_DAY_MS - MIN,
      outcome: 'ticket',
      listMail: true,
    });
    await ledgerAt(t, {
      fromEmail: 'person@example.test',
      receivedAt: Date.now() - MIN,
      outcome: 'ticket',
    });
    const last = await email(t, { from: 'a@news.example.test' }, list);
    expect(last).toMatchObject({ outcome: 'ticket', listMail: true });
    expect(await email(t, { from: 'b@news.example.test' }, list)).toMatchObject({
      outcome: 'dropped',
      dropWhy: 'bulk',
    });
    // A person still opens one, and an answer marked as list mail still joins its ticket.
    const person = await email(t, { from: 'sam@example.test' });
    expect(person.outcome).toBe('ticket');
    expect(person.listMail).toBeUndefined();
    const ticket = await t.run((ctx) => ctx.db.get(person.ticketId as Id<'supportTickets'>));
    const answer = await email(
      t,
      { from: 'sam@example.test', to: toToken(ticket?.threadToken as string) },
      list,
    );
    expect(answer.outcome).toBe('threaded');
  });

  test('an app ticket stores no address and no token, so no email ever finds it', async () => {
    const t = await world();
    await person(t, 'user_sam', 'member');
    const appId = await t
      .withIdentity({ subject: 'user_sam' })
      .mutation(api.support.create, { category: 'bug', body: 'The map is blank' });
    const appTicket = await t.run((ctx) => ctx.db.get(appId as Id<'supportTickets'>));
    // An answer whose chain names nothing, from an address, opens its own ticket.
    const row = await email(
      t,
      {},
      { headers: { 'in-reply-to': '<nothing@x.test>', references: '<nothing@x.test>' } },
    );
    expect(row.outcome).toBe('ticket');
    expect(row.ticketId).not.toBe(appId);
    expect(await messagesOf(t, appId as Id<'supportTickets'>)).toEqual([]);
    expect(await t.run((ctx) => ctx.db.get(appId as Id<'supportTickets'>))).toEqual(appTicket);
  });
});

describe('an answer to a ticket', () => {
  test('by its token: one message, the count and the chain grow, the ledger points at it', async () => {
    const t = await world();
    const { ticket, token } = await opened(t);
    const row = await email(
      t,
      { to: toToken(token) },
      { text: 'Thanks, it works now', headers: { references: '<c@x.test>' } },
    );
    expect(row).toMatchObject({ outcome: 'threaded', ticketId: ticket._id, token });
    const after = await t.run((ctx) => ctx.db.get(ticket._id));
    expect(after?.inboundCount).toBe(2);
    expect(after?.emailReferences).toEqual([
      ticket.emailMessageId,
      '<c@x.test>',
      `<${row.emailId}@mail.example.test>`,
    ]);
    const msgs = await messagesOf(t, ticket._id);
    expect(msgs).toHaveLength(2);
    expect(msgs[1]).toMatchObject({ kind: 'inbound', via: 'token', body: 'Thanks, it works now' });
    expect(msgs[1]?.opening).toBeUndefined();
    expect(await audits(t)).toEqual([]);
    // The console's thread view, read the way the Inbox reads it: the email that opened the ticket
    // says so, and the answer does not, so its words are drawn once.
    const view = await t
      .withIdentity({ subject: 'user_admin' })
      .query(api.inbox.item, { ref: `ticket:${ticket._id}` });
    if (view.item?.kind !== 'ticket') throw new Error('not a ticket');
    expect(view.item.messages.map((m) => m.inbound?.opening)).toEqual([true, false]);
  });

  test('by its token from a different sender still joins, with that sender on the message', async () => {
    const t = await world();
    const { ticket, token } = await opened(t);
    const row = await email(t, { to: toToken(token), from: 'Pat <pat@example.test>' });
    expect(row).toMatchObject({ outcome: 'threaded', ticketId: ticket._id });
    const msgs = await messagesOf(t, ticket._id);
    expect(msgs[1]?.fromEmail).toBe('pat@example.test');
    expect((await t.run((ctx) => ctx.db.get(ticket._id)))?.fromEmail).toBe('sam@example.test');
  });

  test('by its chain only from the ticket’s own sender: a stranger quoting the id opens their own', async () => {
    const t = await world();
    const { ticket } = await opened(t);
    const quoted = ticket.emailMessageId as string;
    const same = await email(t, {}, { headers: { 'in-reply-to': quoted } });
    expect(same).toMatchObject({ outcome: 'threaded', ticketId: ticket._id });
    expect((await messagesOf(t, ticket._id))[1]?.via).toBe('chain');
    const stranger = await email(
      t,
      { from: 'Mallory <mallory@example.test>' },
      { headers: { 'in-reply-to': quoted, references: quoted } },
    );
    expect(stranger.outcome).toBe('ticket');
    expect(stranger.ticketId).not.toBe(ticket._id);
  });

  test('by its chain only when the sender check didn’t fail: a failed check opens a ticket marked for staff', async () => {
    const t = await world();
    const { ticket } = await opened(t);
    const quoted = ticket.emailMessageId as string;
    // Unknown matches, as most mail does.
    const unknown = await email(t, {}, { headers: { 'in-reply-to': quoted }, dmarc: 'gray' });
    expect(unknown).toMatchObject({ outcome: 'threaded', ticketId: ticket._id });
    // A forged From with the right Message-ID fails the check: its own ticket.
    const forged = await email(t, {}, { headers: { 'in-reply-to': quoted }, dmarc: 'fail' });
    expect(forged.outcome).toBe('ticket');
    expect(forged.ticketId).not.toBe(ticket._id);
    const fresh = await t.run((ctx) => ctx.db.get(forged.ticketId as Id<'supportTickets'>));
    expect(fresh).toMatchObject({ emailAuth: 'fail', fromEmail: 'sam@example.test' });
    expect(fresh?.strayToken).toBeUndefined();
    expect(await messagesOf(t, ticket._id)).toHaveLength(2);
  });

  test('pinned as decided: a forged From with the first email’s id joins and reopens when the check is unknown, and opens its own ticket when it failed', async () => {
    // Someone copied on Sam's first email knows Sam's address and that email's Message-ID. The plan
    // (§5.2) lets the chain match on a check that didn't fail; tightening it to `pass` is a decision
    // for after the first live delivery, so this test changes with it, never by accident.
    const t = await world();
    const { ticket } = await opened(t);
    const quoted = ticket.emailMessageId as string;
    await t.run((ctx) => ctx.db.patch(ticket._id, { status: 'resolved', resolvedAt: Date.now() }));
    const forged = { headers: { 'in-reply-to': quoted }, text: 'Not really Sam' };
    const unknown = await email(t, {}, { ...forged, dmarc: 'unknown' });
    expect(unknown).toMatchObject({ outcome: 'threaded', ticketId: ticket._id });
    expect((await t.run((ctx) => ctx.db.get(ticket._id)))?.status).toBe('open');
    const msgs = await messagesOf(t, ticket._id);
    expect(msgs.at(-1)).toMatchObject({
      body: 'Not really Sam',
      via: 'chain',
      emailAuth: 'unknown',
    });
    // The same forgery from a domain that makes DMARC fail it: a ticket of its own.
    const failed = await email(t, {}, { ...forged, dmarc: 'fail' });
    expect(failed.outcome).toBe('ticket');
    expect(failed.ticketId).not.toBe(ticket._id);
    expect(await messagesOf(t, ticket._id)).toHaveLength(2);
  });

  test('by its token whatever the sender check said: the token is the secret', async () => {
    const t = await world();
    const { ticket, token } = await opened(t);
    const row = await email(t, { to: toToken(token) }, { dmarc: 'fail' });
    expect(row).toMatchObject({ outcome: 'threaded', ticketId: ticket._id });
  });

  test('every emailed message records its sender check and when it arrived, the opening one and one too large to read included', async () => {
    const t = await world();
    const { ticket, token } = await opened(t, undefined, { dmarc: 'pass' });
    await email(t, { to: toToken(token) }, { dmarc: 'fail' });
    await email(t, { to: toToken(token) }, { dmarc: 'processing_failed' });
    const tooBig = nextId();
    answers.set(tooBig, [() => new Response('x'.repeat(INBOUND_FETCH_MAX_BYTES + 1))]);
    await deliver(t, { emailId: tooBig, to: toToken(token) });
    await runDue(t, Date.now());
    const msgs = await messagesOf(t, ticket._id);
    expect(msgs.map((m) => [m.opening ?? false, m.emailAuth])).toEqual([
      [true, 'pass'],
      [false, 'fail'],
      [false, 'unknown'],
      [false, 'unknown'],
    ]);
    // Each carries its own ledger row's arrival, whatever path filed it.
    const rows = (await ledger(t)).filter((r) => r.ticketId === ticket._id);
    expect(rows).toHaveLength(4);
    expect(msgs.map((m) => m.receivedAt)).toEqual(
      [...rows].sort((a, b) => a.receivedAt - b.receivedAt).map((r) => r.receivedAt),
    );
  });

  test('the chain reads References newest first, ten ids at most; a stray tag never tries it', async () => {
    const t = await world();
    const { ticket } = await opened(t);
    const quoted = ticket.emailMessageId as string;
    const filler = (n: number) => Array.from({ length: n }, (_, i) => `<f${i}@x.test>`).join(' ');
    // The quoted id tenth from the newest end: found.
    const tenth = await email(t, {}, { headers: { references: `${quoted} ${filler(9)}` } });
    expect(tenth.ticketId).toBe(ticket._id);
    // With an In-Reply-To read first, the same id is eleventh: past the ten read.
    const eleventh = await email(
      t,
      {},
      { headers: { 'in-reply-to': '<irt@x.test>', references: `${quoted} ${filler(9)}` } },
    );
    expect(eleventh.outcome).toBe('ticket');
    expect(eleventh.ticketId).not.toBe(ticket._id);
    const stray = await email(
      t,
      { to: ['support+dev-t-mangled@skate.report'] },
      { headers: { 'in-reply-to': quoted } },
    );
    expect(stray.outcome).toBe('ticket');
    expect(stray.ticketId).not.toBe(ticket._id);
  });

  test('by its chain however many others reuse the id: the lookup is the id and the sender together', async () => {
    const t = await world();
    const { ticket } = await opened(t);
    const quoted = ticket.emailMessageId as string;
    // Newer rows from other senders carrying the same Message-ID (set aside, so naming no ticket),
    // more than a chain id reads.
    for (let i = 0; i < 6; i++) {
      await ledgerAt(t, {
        // Senders that sort after the real one too, so no order of the index lets it through.
        fromEmail: `zz-other${i}@example.test`,
        messageId: quoted,
        receivedAt: NOW + i,
        outcome: 'dropped',
        dropWhy: 'senderCap',
      });
    }
    const row = await email(t, {}, { headers: { 'in-reply-to': quoted } });
    expect(row).toMatchObject({ outcome: 'threaded', ticketId: ticket._id });
  });

  test('the ledger keeps the fetched email’s own id when the webhook carried none, so the chain finds it', async () => {
    const t = await world();
    const first = nextId();
    answerWith(first, { message_id: '<own@mail.example.test>' });
    await deliver(t, { emailId: first, messageId: null });
    await runDue(t, Date.now());
    const row = await ledgerRow(t, first);
    expect(row).toMatchObject({ outcome: 'ticket', messageId: '<own@mail.example.test>' });
    const forgot = await email(t, {}, { headers: { 'in-reply-to': '<own@mail.example.test>' } });
    expect(forgot).toMatchObject({ outcome: 'threaded', ticketId: row.ticketId });
    // A dropped email is kept the same way; a webhook's own id is never replaced.
    const empty = nextId();
    answerWith(empty, { text: '', message_id: '<empty@mail.example.test>' });
    await deliver(t, { emailId: empty, messageId: null });
    const given = nextId();
    answerWith(given, { message_id: '<fetched@mail.example.test>' });
    await deliver(t, { emailId: given, messageId: '<webhook@mail.example.test>' });
    await runDue(t, Date.now());
    expect(await ledgerRow(t, empty)).toMatchObject({
      outcome: 'dropped',
      messageId: '<empty@mail.example.test>',
    });
    expect((await ledgerRow(t, given)).messageId).toBe('<webhook@mail.example.test>');
  });

  test('a ticket’s chain takes In-Reply-To as well as References and the email’s own id, newest last', async () => {
    const t = await world();
    const { ticket, token } = await opened(t);
    const row = await email(
      t,
      { to: toToken(token) },
      { headers: { references: '<a@x.test> <b@x.test>', 'in-reply-to': '<parent@x.test>' } },
    );
    const after = await t.run((ctx) => ctx.db.get(ticket._id));
    expect(after?.emailReferences).toEqual([
      ticket.emailMessageId,
      '<a@x.test>',
      '<b@x.test>',
      '<parent@x.test>',
      `<${row.emailId}@mail.example.test>`,
    ]);
    // An In-Reply-To already in References is kept once, at the newest end.
    const again = await email(
      t,
      { to: toToken(token) },
      { headers: { references: '<a@x.test> <b@x.test>', 'in-reply-to': '<a@x.test>' } },
    );
    const chain = (await t.run((ctx) => ctx.db.get(ticket._id)))?.emailReferences ?? [];
    expect(chain.filter((id) => id === '<a@x.test>')).toHaveLength(1);
    expect(chain.slice(-2)).toEqual(['<a@x.test>', `<${again.emailId}@mail.example.test>`]);
  });

  test('an id named in References and In-Reply-To is kept once, newest last, and a reply sends that chain as stored', async () => {
    const t = await world();
    const { ticket } = await opened(t);
    const quoted = ticket.emailMessageId as string;
    const row = await email(
      t,
      {},
      {
        headers: {
          references: `<a@x.test> ${quoted} <f@x.test> <f@x.test> ${quoted} <b@x.test>`,
          'in-reply-to': quoted,
        },
      },
    );
    expect(row).toMatchObject({ outcome: 'threaded', ticketId: ticket._id });
    expect((await messagesOf(t, ticket._id))[1]?.via).toBe('chain');
    // One order everywhere: each id once at its newest mention (the parent, named last by
    // In-Reply-To, after the References), the email's own id last of all.
    const own = `<${row.emailId}@mail.example.test>`;
    const chain = (await t.run((ctx) => ctx.db.get(ticket._id)))?.emailReferences ?? [];
    expect(chain).toEqual(['<a@x.test>', '<f@x.test>', '<b@x.test>', quoted, own]);
    // A reply to that email sends that chain as it is: nothing moves, nothing is lost.
    expect(threadHeaders({ inReplyTo: own, references: chain })).toEqual({
      'In-Reply-To': own,
      References: chain.join(' '),
    });
  });

  test('the chain lookup tries every id named, however often one repeats', async () => {
    const t = await world();
    const { ticket } = await opened(t);
    const quoted = ticket.emailMessageId as string;
    // The ticket's id oldest in References, then one id named twelve times: counted once, it leaves
    // the ticket's id inside the ten ids the chain reads.
    const filler = Array.from({ length: 12 }, () => '<f@x.test>').join(' ');
    const row = await email(t, {}, { headers: { references: `${quoted} ${filler}` } });
    expect(row).toMatchObject({ outcome: 'threaded', ticketId: ticket._id });
  });

  test('a token wins over the chain', async () => {
    const t = await world();
    const a = await opened(t);
    const b = await opened(t);
    const row = await email(
      t,
      { to: toToken(b.token) },
      { headers: { 'in-reply-to': a.ticket.emailMessageId as string } },
    );
    expect(row.ticketId).toBe(b.ticket._id);
  });

  test('a person’s answer reopens a resolved ticket with an audit row that has no actor and no undo', async () => {
    const t = await world();
    const { ticket, token } = await opened(t);
    await t.run((ctx) =>
      ctx.db.patch(ticket._id, {
        status: 'resolved',
        resolvedAt: NOW,
        resolvedByUserId: undefined,
      }),
    );
    const row = await email(t, { to: toToken(token) });
    expect(row.outcome).toBe('threaded');
    expect((await t.run((ctx) => ctx.db.get(ticket._id)))?.status).toBe('open');
    const [audit, ...more] = await audits(t);
    expect(more).toEqual([]);
    expect(audit).toMatchObject({
      action: 'reopen_ticket',
      targetType: 'supportTicket',
      targetId: ticket._id,
      metadata: { via: 'inboundEmail', prev: { status: 'resolved', resolvedAt: NOW } },
    });
    expect(audit?.actorId).toBeUndefined();
  });

  test('the automatic reopen offers no undo, offer and run alike; a staff reopen still undoes', async () => {
    const t = await world();
    const admin = (await t.run((ctx) =>
      ctx.db
        .query('profiles')
        .withIndex('by_clerk_user_id', (q) => q.eq('clerkUserId', 'user_admin'))
        .unique(),
    )) as Doc<'profiles'>;
    const as = t.withIdentity({ subject: 'user_admin' });
    const offer = (actionId: Id<'moderationActions'>) =>
      t.run(async (ctx) =>
        undoState(ctx, admin, (await ctx.db.get(actionId)) as Doc<'moderationActions'>, 'one'),
      );
    const { ticket, token } = await opened(t);
    await t.run((ctx) => ctx.db.patch(ticket._id, { status: 'resolved', resolvedAt: NOW }));
    await email(t, { to: toToken(token) });
    const auto = (await audits(t)).find((a) => a.action === 'reopen_ticket');
    expect(auto?.actorId).toBeUndefined();
    const autoId = auto?._id as Id<'moderationActions'>;
    expect(await offer(autoId)).toEqual({ state: 'unavailable', why: INBOUND_REOPEN_NO_UNDO });
    await expect(as.mutation(api.undo.run, { actionId: autoId })).rejects.toThrow(
      INBOUND_REOPEN_NO_UNDO,
    );
    expect((await t.run((ctx) => ctx.db.get(ticket._id)))?.status).toBe('open');

    // Resolved again and reopened by staff: that reopen is theirs, and its undo resolves it.
    await as.mutation(api.support.resolve, { ticketId: ticket._id });
    const reopen = await as.mutation(api.support.reopen, { ticketId: ticket._id });
    expect((await offer(reopen.actionId)).state).toBe('available');
    await as.mutation(api.undo.run, { actionId: reopen.actionId });
    expect((await t.run((ctx) => ctx.db.get(ticket._id)))?.status).toBe('resolved');
  });

  test('a bounce joins and reopens; an auto-reply joins and reopens nothing, on a list or not; an answer marked as list mail joins as anyone’s', async () => {
    const t = await world();
    const { ticket, token } = await opened(t);
    const resolve = () =>
      t.run((ctx) => ctx.db.patch(ticket._id, { status: 'resolved', resolvedAt: Date.now() }));
    await resolve();
    const auto = await email(t, { to: toToken(token) }, { headers: { 'x-autoreply': 'yes' } });
    expect(auto.outcome).toBe('threaded');
    expect((await t.run((ctx) => ctx.db.get(ticket._id)))?.status).toBe('resolved');
    expect((await messagesOf(t, ticket._id))[1]?.automated).toBe('autoReply');
    expect(await audits(t)).toEqual([]);
    const bounce = await email(
      t,
      { to: toToken(token) },
      { headers: { 'content-type': 'multipart/report; report-type=delivery-status' } },
    );
    expect(bounce.outcome).toBe('threaded');
    expect((await t.run((ctx) => ctx.db.get(ticket._id)))?.status).toBe('open');
    expect((await messagesOf(t, ticket._id))[2]?.automated).toBe('bounce');
    expect((await audits(t)).map((a) => a.action)).toEqual(['reopen_ticket']);
    await resolve();
    // An out-of-office is often marked bulk as well: it is still an automatic answer.
    const away = await email(
      t,
      { to: toToken(token) },
      { headers: { precedence: 'bulk', 'auto-submitted': 'auto-replied' } },
    );
    expect(away.outcome).toBe('threaded');
    expect((await messagesOf(t, ticket._id))[3]?.automated).toBe('autoReply');
    expect((await t.run((ctx) => ctx.db.get(ticket._id)))?.status).toBe('resolved');
    // A person whose mail service adds an unsubscribe header: their answer is an answer.
    const answer = await email(
      t,
      { to: toToken(token) },
      { headers: { list: '{"unsubscribe":{"url":"https://example.com/leave"}}' } },
    );
    expect(answer.outcome).toBe('threaded');
    expect((await messagesOf(t, ticket._id))[4]?.automated).toBeUndefined();
    expect((await t.run((ctx) => ctx.db.get(ticket._id)))?.status).toBe('open');
    expect(await tickets(t)).toHaveLength(1);
  });

  // A closed record (D458), kept for a legal reason past its account, takes mail the same way.
  test.each([
    ['being erased', { erasingAt: Date.UTC(2026, 0, 1) }],
    ['kept past its account', { legalHold: 'accountGone' as const }],
  ])(
    'a ticket %s takes no mail: it is filed as mail to a ticket already gone, and nothing joins or reopens it',
    async (_, mark) => {
      const t = await world();
      const { ticket, token } = await opened(t);
      const quoted = ticket.emailMessageId as string;
      // Resolved, then an admin's Erase pressed and its passes not yet run (or its account gone while
      // it was kept for a legal reason).
      await t.run((ctx) =>
        ctx.db.patch(ticket._id, {
          status: 'resolved',
          resolvedAt: Date.now(),
          ...mark,
        }),
      );
      const before = await t.run((ctx) => ctx.db.get(ticket._id));
      // A bounce or an auto-reply by its token finds no ticket, so it is dropped as automated.
      const BOUNCE = {
        headers: { 'content-type': 'multipart/report; report-type=delivery-status' },
      };
      expect(await email(t, { to: toToken(token) }, BOUNCE)).toMatchObject({
        outcome: 'dropped',
        dropWhy: 'automated',
      });
      expect(
        await email(t, { to: toToken(token) }, { headers: { 'x-autoreply': 'yes' } }),
      ).toMatchObject({ outcome: 'dropped', dropWhy: 'automated' });
      // A person's answer by its token opens a new ticket, marked as sent to one we no longer have.
      const byToken = await email(t, { to: toToken(token) }, { text: 'Did you get this?' });
      expect(byToken.outcome).toBe('ticket');
      expect(byToken.ticketId).not.toBe(ticket._id);
      const stray = await t.run((ctx) => ctx.db.get(byToken.ticketId as Id<'supportTickets'>));
      expect(stray).toMatchObject({ strayToken: true, status: 'open' });
      expect(stray?.erasingAt).toBeUndefined();
      expect(stray?.legalHold).toBeUndefined();
      // By its chain, a new ticket of its own, not stray.
      const byChain = await email(
        t,
        {},
        { headers: { 'in-reply-to': quoted, references: quoted } },
      );
      expect(byChain.outcome).toBe('ticket');
      expect(byChain.ticketId).not.toBe(ticket._id);
      expect(
        (await t.run((ctx) => ctx.db.get(byChain.ticketId as Id<'supportTickets'>)))?.strayToken,
      ).toBeUndefined();
      // The ticket being erased: no message, not reopened, no audit row.
      expect(await messagesOf(t, ticket._id)).toHaveLength(1);
      expect(await t.run((ctx) => ctx.db.get(ticket._id))).toEqual(before);
      expect(await audits(t)).toEqual([]);
    },
  );

  test('an answer too large to read joins its ticket by token', async () => {
    const t = await world();
    const { ticket, token } = await opened(t);
    const emailId = nextId();
    answers.set(emailId, [() => new Response('x'.repeat(INBOUND_FETCH_MAX_BYTES + 1))]);
    await deliver(t, { emailId, to: toToken(token) });
    await runDue(t, Date.now());
    expect(await ledgerRow(t, emailId)).toMatchObject({
      outcome: 'threaded',
      ticketId: ticket._id,
    });
    expect((await messagesOf(t, ticket._id))[1]?.body).toBe(INBOUND_TOO_LARGE_BODY);
  });
});

// ── The caps ────────────────────────────────────────────────────────────────────────────────────

describe('the caps', () => {
  test(`a sender’s day: ${INBOUND_EMAILS_PER_SENDER_DAY} emails in, the next set aside — dropped ones counted, older ones not`, async () => {
    const t = await world();
    const spread = (i: number) => NOW - 2 * INBOUND_HOUR_MS - i * MIN;
    for (let i = 0; i < INBOUND_EMAILS_PER_SENDER_DAY - 1; i++) {
      await ledgerAt(t, {
        fromEmail: 'sam@example.test',
        receivedAt: spread(i),
        outcome: i % 2 === 0 ? 'threaded' : 'dropped',
      });
    }
    // Older than a day: not counted.
    await ledgerAt(t, {
      fromEmail: 'sam@example.test',
      receivedAt: NOW - INBOUND_DAY_MS - MIN,
      outcome: 'ticket',
    });
    expect(await accept(t)).toEqual({ outcome: 'pending' });
    expect(await accept(t)).toEqual({ outcome: 'dropped', dropWhy: 'senderCap' });
    // Another sender is not affected.
    expect(await accept(t, { from: 'pat@example.test' })).toEqual({ outcome: 'pending' });
  });

  test(`a sender’s hour: ${INBOUND_NEW_TICKETS_PER_SENDER_HOUR} tickets opened, the next set aside — emails still being fetched never count`, async () => {
    const t = await world();
    for (let i = 0; i < INBOUND_NEW_TICKETS_PER_SENDER_HOUR - 1; i++) {
      await ledgerAt(t, {
        fromEmail: 'sam@example.test',
        receivedAt: NOW - 10 * MIN,
        outcome: 'ticket',
      });
    }
    // An answer by token still being fetched, a thread answer, a drop: none opened a ticket.
    await ledgerAt(t, {
      fromEmail: 'sam@example.test',
      receivedAt: NOW - MIN,
      outcome: 'pending',
      token: 'b'.repeat(26),
    });
    await ledgerAt(t, {
      fromEmail: 'sam@example.test',
      receivedAt: NOW - MIN,
      outcome: 'threaded',
    });
    await ledgerAt(t, { fromEmail: 'sam@example.test', receivedAt: NOW - MIN, outcome: 'dropped' });
    // Past the hour: not counted.
    await ledgerAt(t, {
      fromEmail: 'sam@example.test',
      receivedAt: NOW - INBOUND_HOUR_MS - MIN,
      outcome: 'ticket',
    });
    // Four opened: these are accepted, and pending with no token they still don't count — most of
    // a burst never opens a ticket, so a guess would set real mail aside.
    expect(await accept(t)).toEqual({ outcome: 'pending' });
    expect(await accept(t)).toEqual({ outcome: 'pending' });
    expect(await accept(t)).toEqual({ outcome: 'pending' });
    // A fifth ticket actually opened: the next is set aside.
    await ledgerAt(t, { fromEmail: 'sam@example.test', receivedAt: NOW - MIN, outcome: 'ticket' });
    expect(await accept(t)).toEqual({ outcome: 'dropped', dropWhy: 'senderCap' });
    // Another sender is not affected.
    expect(await accept(t, { from: 'pat@example.test' })).toEqual({ outcome: 'pending' });
  });

  test('a sender’s hour is checked again when the ticket would open', async () => {
    const t = await world();
    const emailId = nextId();
    answerWith(emailId);
    await deliver(t, { emailId });
    for (let i = 0; i < INBOUND_NEW_TICKETS_PER_SENDER_HOUR; i++) {
      await ledgerAt(t, {
        fromEmail: 'sam@example.test',
        receivedAt: NOW - MIN,
        outcome: 'ticket',
      });
    }
    await runDue(t, NOW);
    expect(await ledgerRow(t, emailId)).toMatchObject({ outcome: 'dropped', dropWhy: 'senderCap' });
    expect(await tickets(t)).toEqual([]);
  });

  /** The ticket at its total, or one short of it. */
  const fillTo = (t: T, ticket: Doc<'supportTickets'>, inboundCount: number) =>
    t.run((ctx) => ctx.db.patch(ticket._id, { inboundCount }));
  const BOUNCE = { headers: { 'content-type': 'multipart/report; report-type=delivery-status' } };

  test(`a ticket’s total: the ${INBOUND_PER_TICKET_TOTAL}th email joins; past it a person’s opens a new ticket of their own`, async () => {
    const t = await world();
    const { ticket, token } = await opened(t);
    await t.run((ctx) => ctx.db.patch(ticket._id, { status: 'resolved', resolvedAt: Date.now() }));
    await fillTo(t, ticket, INBOUND_PER_TICKET_TOTAL - 1);
    const at = await email(t, { to: toToken(token) });
    expect(at).toMatchObject({ outcome: 'threaded', ticketId: ticket._id });
    expect((await t.run((ctx) => ctx.db.get(ticket._id)))?.inboundCount).toBe(
      INBOUND_PER_TICKET_TOTAL,
    );
    await t.run((ctx) => ctx.db.patch(ticket._id, { status: 'resolved', resolvedAt: Date.now() }));
    const auditsBefore = (await audits(t)).length;

    const past = await email(t, { to: toToken(token) }, { text: 'One more thing' });
    expect(past.outcome).toBe('ticket');
    expect(past.ticketId).not.toBe(ticket._id);
    const fresh = (await t.run((ctx) =>
      ctx.db.get(past.ticketId as Id<'supportTickets'>),
    )) as Doc<'supportTickets'>;
    expect(fresh).toMatchObject({
      origin: 'email',
      fromEmail: 'sam@example.test',
      status: 'open',
      inboundCount: 1,
      body: 'One more thing',
    });
    // Its own token, and not marked as sent to a conversation we no longer have.
    expect(isThreadToken(fresh.threadToken as string)).toBe(true);
    expect(fresh.threadToken).not.toBe(token);
    expect(fresh.strayToken).toBeUndefined();
    const own = await messagesOf(t, fresh._id);
    expect(own).toHaveLength(1);
    expect(own[0]).toMatchObject({ kind: 'inbound', opening: true, body: 'One more thing' });
    // Filed in the Inbox like any new ticket.
    const item = await t.run((ctx) =>
      ctx.db
        .query('inboxItems')
        .withIndex('by_key', (q) => q.eq('key', `ticket:${fresh._id}`).eq('status', 'open'))
        .unique(),
    );
    expect(item).not.toBeNull();
    // The full thread is untouched: no message, no count, no reopen.
    const old = (await t.run((ctx) => ctx.db.get(ticket._id))) as Doc<'supportTickets'>;
    expect(old.inboundCount).toBe(INBOUND_PER_TICKET_TOTAL);
    expect(old.status).toBe('resolved');
    expect(await messagesOf(t, ticket._id)).toHaveLength(2);
    expect(await audits(t)).toHaveLength(auditsBefore);
  });

  test('a bounce at a ticket’s total joins; past it, it is dropped (threadFull) and opens nothing', async () => {
    const t = await world();
    const { ticket, token } = await opened(t);
    await fillTo(t, ticket, INBOUND_PER_TICKET_TOTAL - 1);
    const at = await email(t, { to: toToken(token) }, BOUNCE);
    expect(at).toMatchObject({ outcome: 'threaded', ticketId: ticket._id });
    expect((await messagesOf(t, ticket._id))[1]?.automated).toBe('bounce');
    const past = await email(t, { to: toToken(token) }, BOUNCE);
    expect(past).toMatchObject({ outcome: 'dropped', dropWhy: 'threadFull' });
    const autoReply = await email(t, { to: toToken(token) }, { headers: { 'x-autoreply': 'yes' } });
    expect(autoReply).toMatchObject({ outcome: 'dropped', dropWhy: 'threadFull' });
    expect(await tickets(t)).toHaveLength(1);
    expect(await messagesOf(t, ticket._id)).toHaveLength(2);
  });

  test('a different sender with a valid token: joins at the total, opens their own ticket past it', async () => {
    const t = await world();
    const { ticket, token } = await opened(t);
    await fillTo(t, ticket, INBOUND_PER_TICKET_TOTAL - 1);
    const at = await email(t, { to: toToken(token), from: 'Pat <pat@example.test>' });
    expect(at).toMatchObject({ outcome: 'threaded', ticketId: ticket._id });
    const past = await email(t, { to: toToken(token), from: 'Pat <pat@example.test>' });
    expect(past.outcome).toBe('ticket');
    const fresh = (await t.run((ctx) =>
      ctx.db.get(past.ticketId as Id<'supportTickets'>),
    )) as Doc<'supportTickets'>;
    expect(fresh).toMatchObject({ fromEmail: 'pat@example.test', fromName: 'Pat' });
    expect(fresh.strayToken).toBeUndefined();
    expect(fresh.threadToken).not.toBe(token);
    expect((await t.run((ctx) => ctx.db.get(ticket._id)))?.fromEmail).toBe('sam@example.test');
  });

  test('at accept, an email to a full thread meets the caps on opening a ticket; one with room does not', async () => {
    const t = await world();
    const { ticket, token } = await opened(t);
    // The opening row is one of the sender's tickets this hour; four more make five.
    for (let i = 0; i < INBOUND_NEW_TICKETS_PER_SENDER_HOUR - 1; i++) {
      await ledgerAt(t, {
        fromEmail: 'sam@example.test',
        receivedAt: NOW - 10 * MIN,
        outcome: 'ticket',
      });
    }
    await fillTo(t, ticket, INBOUND_PER_TICKET_TOTAL - 1);
    expect(await accept(t, { token })).toEqual({ outcome: 'pending' });
    await fillTo(t, ticket, INBOUND_PER_TICKET_TOTAL);
    expect(await accept(t, { token })).toEqual({ outcome: 'dropped', dropWhy: 'senderCap' });
    // Another sender's hour is clear, so theirs is accepted (to open a ticket at filing).
    expect(await accept(t, { token, from: 'pat@example.test' })).toEqual({ outcome: 'pending' });
  });

  test('accepted with room, filed full: a person’s opens a ticket, unless everyone’s day is spent', async () => {
    const t = await world();
    const { ticket, token } = await opened(t);
    await fillTo(t, ticket, INBOUND_PER_TICKET_TOTAL - 1);
    const first = nextId();
    answerWith(first);
    await deliver(t, { emailId: first, to: toToken(token) });
    const second = nextId();
    answerWith(second, { from: 'Pat <pat@example.test>' });
    await deliver(t, { emailId: second, to: toToken(token), from: 'Pat <pat@example.test>' });
    await fillTo(t, ticket, INBOUND_PER_TICKET_TOTAL);
    // Everyone's day reaches its cap once one more ticket opens.
    for (let i = 0; i < INBOUND_TICKETS_PER_DAY - 2; i++) {
      await ledgerAt(t, {
        fromEmail: `s${i}@example.test`,
        receivedAt: NOW - MIN,
        outcome: 'ticket',
      });
    }
    await runDue(t, Date.now());
    const a = await ledgerRow(t, first);
    const b = await ledgerRow(t, second);
    const outcomes = [a, b].map((r) => r.outcome).sort();
    expect(outcomes).toEqual(['dropped', 'ticket']);
    expect([a, b].find((r) => r.outcome === 'dropped')?.dropWhy).toBe('globalCap');
    expect(await tickets(t)).toHaveLength(2);
    expect(await messagesOf(t, ticket._id)).toHaveLength(1);
  });

  test('a ticket at its day’s cap drops a person’s email even when it is also full: the day is an abuse bound', async () => {
    const t = await world();
    const { ticket, token } = await opened(t);
    const emailId = nextId();
    answerWith(emailId);
    await deliver(t, { emailId, to: toToken(token) });
    for (let i = 0; i < INBOUND_PER_TICKET_DAY - 1; i++) {
      await ledgerAt(t, {
        ticketId: ticket._id,
        receivedAt: NOW - 2 * INBOUND_HOUR_MS,
        outcome: 'threaded',
      });
    }
    await fillTo(t, ticket, INBOUND_PER_TICKET_TOTAL);
    await runDue(t, Date.now());
    expect(await ledgerRow(t, emailId)).toMatchObject({
      outcome: 'dropped',
      dropWhy: 'threadFull',
    });
    expect(await tickets(t)).toHaveLength(1);
  });

  test(`a ticket’s day: ${INBOUND_PER_TICKET_DAY} emails, then threadFull; yesterday’s don’t count`, async () => {
    const t = await world();
    const { ticket, token } = await opened(t);
    // The opening row is one of today's.
    for (let i = 0; i < INBOUND_PER_TICKET_DAY - 2; i++) {
      await ledgerAt(t, {
        ticketId: ticket._id,
        receivedAt: NOW - 2 * INBOUND_HOUR_MS,
        outcome: 'threaded',
      });
    }
    await ledgerAt(t, {
      ticketId: ticket._id,
      receivedAt: NOW - INBOUND_DAY_MS - MIN,
      outcome: 'threaded',
    });
    const under = await email(t, { to: toToken(token), from: 'pat@example.test' });
    expect(under.outcome).toBe('threaded');
    expect(await accept(t, { token, from: 'lee@example.test' })).toEqual({
      outcome: 'dropped',
      dropWhy: 'threadFull',
    });
  });

  /** `n` ledger rows in one transaction, each from its own sender, received a minute ago. */
  const bulkRows = (t: T, n: number, row: Partial<Doc<'supportInbound'>>, tag: string) =>
    t.run(async (ctx) => {
      for (let i = 0; i < n; i++) {
        await ctx.db.insert('supportInbound', {
          emailId: `${tag}-${i}`,
          fromEmail: `${tag}${i}@example.test`,
          receivedAt: NOW - MIN,
          outcome: 'pending',
          attempts: 0,
          ...row,
        } as Doc<'supportInbound'>);
      }
    });
  const cappedAlerts = async (t: T) =>
    (await jobs(t)).filter(
      (j) =>
        j.name === 'operatorAlerts:broadcastToStaff' &&
        (j.args[0] as { kind: string }).kind === 'inboundCapped',
    );

  test(`everyone’s day: ${INBOUND_TICKETS_PER_DAY} tickets opened, then globalCap with one staff email a day — pending rows never count, answers still come in`, async () => {
    const t = await world();
    const { token } = await opened(t, 'Pat <pat@example.test>');
    await bulkRows(t, INBOUND_TICKETS_PER_DAY - 2, { outcome: 'ticket', accepted: true }, 's');
    // Yesterday's, and drops: not counted.
    await ledgerAt(t, {
      fromEmail: 'old@example.test',
      receivedAt: NOW - INBOUND_DAY_MS - MIN,
      outcome: 'ticket',
    });
    await ledgerAt(t, { fromEmail: 'd@example.test', receivedAt: NOW - MIN, outcome: 'dropped' });
    // A crowd still being fetched with no token, as a fetch outage leaves them: not tickets.
    await bulkRows(t, 200, { outcome: 'pending', accepted: true }, 'p');
    // 149 tickets opened: every new email is still taken in.
    expect(await accept(t, { from: 'a@example.test' })).toEqual({ outcome: 'pending' });
    expect(await accept(t, { from: 'b@example.test' })).toEqual({ outcome: 'pending' });
    expect(await cappedAlerts(t)).toEqual([]);
    // The 150th opened: the next is set aside, and staff are told once.
    await ledgerAt(t, { fromEmail: 'z@example.test', receivedAt: NOW - MIN, outcome: 'ticket' });
    expect(await accept(t, { from: 'c@example.test' })).toEqual({
      outcome: 'dropped',
      dropWhy: 'globalCap',
    });
    expect(await accept(t, { from: 'e@example.test' })).toEqual({
      outcome: 'dropped',
      dropWhy: 'globalCap',
    });
    // An answer by token is not a new ticket.
    expect(await accept(t, { from: 'pat@example.test', token })).toEqual({ outcome: 'pending' });
    const alerts = await cappedAlerts(t);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.args[0]).toMatchObject({
      hud: GLOBAL_CAP_ALERT,
      kind: 'inboundCapped',
    });
    expect(GLOBAL_CAP_ALERT.button).toEqual({
      label: 'Open support',
      path: '/admin/inbox?lane=support',
    });
    await runDue(t, Date.now());
    expect(mailed.filter((m) => m.subject === GLOBAL_CAP_ALERT.subject).map((m) => m.to)).toEqual([
      'user_admin@example.test',
    ]);
    const sent = await t.run((ctx) => ctx.db.query('staffEmails').collect());
    expect(sent.map((s) => s.kind)).toContain('inboundCapped');
    expect(await t.run((ctx) => ctx.db.query('dailyThrottle').collect())).toEqual(
      expect.arrayContaining([expect.objectContaining({ key: GLOBAL_CAP_ALERT_KEY })]),
    );
  });

  test(`accept’s bound on work: ${INBOUND_ACCEPTED_PER_DAY} emails taken in for fetching a day, settled or not, then globalCap`, async () => {
    const t = await world();
    const { token } = await opened(t, 'Pat <pat@example.test>');
    // The opening email is one taken in; with these, one short of the bound. Pending, filed and
    // dropped after their fetch alike — none of them a ticket, so the ticket cap is far off.
    const left = INBOUND_ACCEPTED_PER_DAY - 1 - 1;
    await bulkRows(t, Math.floor(left / 2), { outcome: 'pending', accepted: true }, 'p');
    await bulkRows(
      t,
      left - Math.floor(left / 2),
      { outcome: 'dropped', dropWhy: 'bulk', accepted: true },
      'b',
    );
    // Set aside at accept (no mark), or older than a day: not counted.
    await bulkRows(t, 50, { outcome: 'dropped', dropWhy: 'senderCap' }, 'x');
    await bulkRows(
      t,
      50,
      { outcome: 'ticket', accepted: true, receivedAt: NOW - INBOUND_DAY_MS - MIN },
      'o',
    );
    expect(await accept(t, { from: 'a@example.test' })).toEqual({ outcome: 'pending' });
    expect(await cappedAlerts(t)).toEqual([]);
    // At the bound: a new email is set aside, staff told once — and an answer by token too, since
    // its fetch is work like any other; staff are not told twice.
    expect(await accept(t, { from: 'b@example.test' })).toEqual({
      outcome: 'dropped',
      dropWhy: 'globalCap',
    });
    expect(await accept(t, { from: 'pat@example.test', token })).toEqual({
      outcome: 'dropped',
      dropWhy: 'globalCap',
    });
    expect(await cappedAlerts(t)).toHaveLength(1);
    // The set-aside rows carry no mark, so they never count toward the bound themselves.
    const rows = await ledger(t);
    expect(rows.filter((r) => r.outcome === 'dropped' && r.dropWhy === 'globalCap')).toEqual([
      expect.not.objectContaining({ accepted: true }),
      expect.not.objectContaining({ accepted: true }),
    ]);
    // Nothing was scheduled for the token's email: it is never fetched.
    const tokenRow = rows.find((r) => r.token === token && r.outcome === 'dropped');
    expect(
      (await jobs(t)).filter(
        (j) => (j.args[0] as { inboundId?: string }).inboundId === tokenRow?._id,
      ),
    ).toEqual([]);
  });

  test(`one token’s day at accept: ${INBOUND_PER_TICKET_DAY} rows carrying it, pending ones included, then threadFull and nothing fetched`, async () => {
    const t = await world();
    const { ticket, token } = await opened(t);
    // Twenty answers by one good token from twenty senders (forged, say), every one still pending:
    // none has filed, so none names the ticket yet.
    await bulkRows(t, INBOUND_PER_TICKET_DAY, { outcome: 'pending', accepted: true, token }, 'f');
    const before = (await ledger(t)).length;
    expect(await accept(t, { token, from: 'f-next@example.test' })).toEqual({
      outcome: 'dropped',
      dropWhy: 'threadFull',
    });
    const rows = await ledger(t);
    expect(rows).toHaveLength(before + 1);
    const set = rows.find((r) => r.fromEmail === 'f-next@example.test') as Doc<'supportInbound'>;
    expect(set).toMatchObject({ outcome: 'dropped', dropWhy: 'threadFull', token });
    expect(set.accepted).toBeUndefined();
    expect(
      (await jobs(t)).filter((j) => (j.args[0] as { inboundId?: string }).inboundId === set._id),
    ).toEqual([]);
    // Filed rows count as much as pending ones, and the set-aside row itself counts next time.
    expect(await accept(t, { token, from: 'g@example.test' })).toEqual({
      outcome: 'dropped',
      dropWhy: 'threadFull',
    });
    // The ticket's own count is untouched: nothing was filed.
    expect((await t.run((ctx) => ctx.db.get(ticket._id)))?.inboundCount).toBe(1);
  });

  test('one token’s day: one short of the cap is accepted; yesterday’s rows and other tokens never count', async () => {
    const t = await world();
    const { token } = await opened(t);
    const other = await opened(t, 'Pat <pat@example.test>');
    await bulkRows(t, INBOUND_PER_TICKET_DAY - 1, { outcome: 'threaded', token }, 'f');
    await bulkRows(
      t,
      5,
      { outcome: 'pending', token, receivedAt: NOW - INBOUND_DAY_MS - MIN },
      'old',
    );
    await bulkRows(t, 5, { outcome: 'pending', token: other.token }, 'o');
    expect(await accept(t, { token, from: 'h@example.test' })).toEqual({ outcome: 'pending' });
    expect(await accept(t, { token, from: 'i@example.test' })).toEqual({
      outcome: 'dropped',
      dropWhy: 'threadFull',
    });
    expect(await accept(t, { token: other.token, from: 'j@example.test' })).toEqual({
      outcome: 'pending',
    });
  });

  test('a token that finds no ticket is not held to a token’s day: it opens a stray ticket under the opening caps', async () => {
    const t = await world();
    const made = 'c'.repeat(26);
    await bulkRows(t, INBOUND_PER_TICKET_DAY, { outcome: 'pending', token: made }, 'm');
    expect(await accept(t, { token: made, from: 'k@example.test' })).toEqual({
      outcome: 'pending',
    });
  });

  test('the order of refusals at accept, pinned: the sender’s day, the token’s day, the thread’s room, the opening caps, the bound on work', async () => {
    type Cap =
      | 'senderDay'
      | 'tokenDay'
      | 'threadDay'
      | 'threadTotal'
      | 'senderHour'
      | 'ticketsDay'
      | 'workDay';
    const cases: { caps: Cap[]; byToken: boolean; want: string; alert: boolean }[] = [
      { caps: ['senderDay', 'tokenDay'], byToken: true, want: 'senderCap', alert: false },
      { caps: ['senderDay', 'workDay'], byToken: false, want: 'senderCap', alert: false },
      { caps: ['tokenDay', 'threadTotal'], byToken: true, want: 'threadFull', alert: false },
      { caps: ['tokenDay', 'threadDay'], byToken: true, want: 'threadFull', alert: false },
      { caps: ['tokenDay', 'senderHour'], byToken: true, want: 'threadFull', alert: false },
      { caps: ['tokenDay', 'workDay'], byToken: true, want: 'threadFull', alert: false },
      { caps: ['threadDay', 'senderHour'], byToken: true, want: 'threadFull', alert: false },
      { caps: ['threadTotal', 'senderHour'], byToken: true, want: 'senderCap', alert: false },
      { caps: ['threadTotal', 'ticketsDay'], byToken: true, want: 'globalCap', alert: true },
      { caps: ['senderHour', 'ticketsDay'], byToken: false, want: 'senderCap', alert: false },
      { caps: ['senderHour', 'workDay'], byToken: false, want: 'senderCap', alert: false },
      { caps: ['ticketsDay', 'workDay'], byToken: false, want: 'globalCap', alert: true },
      // A join with room is never held to the cap on tickets opened, only to the bound on work.
      { caps: ['ticketsDay'], byToken: true, want: 'pending', alert: false },
      { caps: ['ticketsDay', 'workDay'], byToken: true, want: 'globalCap', alert: true },
    ];
    for (const c of cases) {
      const t = await world();
      // Sam's ticket, opened the real way: one row from Sam, a ticket, a row taken in, on the ticket.
      const { ticket, token } = await opened(t);
      const has = (cap: Cap) => c.caps.includes(cap);
      const fromSam = (n: number, row: Partial<Doc<'supportInbound'>>) =>
        t.run(async (ctx) => {
          for (let i = 0; i < n; i++) {
            await ctx.db.insert('supportInbound', {
              emailId: nextId(),
              fromEmail: 'sam@example.test',
              receivedAt: NOW - 2 * MIN,
              attempts: 1,
              ...row,
            } as Doc<'supportInbound'>);
          }
        });
      if (has('senderDay')) {
        await fromSam(INBOUND_EMAILS_PER_SENDER_DAY - 1, {
          outcome: 'dropped',
          dropWhy: 'bulk',
          receivedAt: NOW - 2 * INBOUND_HOUR_MS,
        });
      }
      if (has('senderHour')) {
        await fromSam(INBOUND_NEW_TICKETS_PER_SENDER_HOUR - 1, { outcome: 'ticket' });
      }
      if (has('tokenDay')) {
        await bulkRows(t, INBOUND_PER_TICKET_DAY, { outcome: 'pending', token }, 'tok');
      }
      if (has('threadDay')) {
        await bulkRows(
          t,
          INBOUND_PER_TICKET_DAY - 1,
          { outcome: 'threaded', ticketId: ticket._id },
          'thr',
        );
      }
      if (has('threadTotal')) await fillTo(t, ticket, INBOUND_PER_TICKET_TOTAL);
      if (has('ticketsDay')) {
        await bulkRows(t, INBOUND_TICKETS_PER_DAY - 1, { outcome: 'ticket' }, 'tix');
      }
      if (has('workDay')) {
        await bulkRows(
          t,
          INBOUND_ACCEPTED_PER_DAY - 1,
          { outcome: 'pending', accepted: true },
          'work',
        );
      }
      const got = await accept(t, c.byToken ? { token } : {});
      const label = `${c.caps.join(' + ')}${c.byToken ? ', by token' : ''}`;
      expect(got.outcome === 'dropped' ? got.dropWhy : got.outcome, label).toBe(c.want);
      expect((await cappedAlerts(t)).length > 0, label).toBe(c.alert);
    }
  });

  test('the staff email goes once a day, whichever bound trips first', async () => {
    const t = await world();
    await bulkRows(t, INBOUND_ACCEPTED_PER_DAY, { outcome: 'pending', accepted: true }, 'p');
    expect(await accept(t, { from: 'a@example.test' })).toMatchObject({ dropWhy: 'globalCap' });
    expect(await cappedAlerts(t)).toHaveLength(1);
    // Then the ticket cap too, the same day: no second email.
    await bulkRows(t, INBOUND_TICKETS_PER_DAY, { outcome: 'ticket', accepted: true }, 's');
    expect(await accept(t, { from: 'b@example.test' })).toMatchObject({ dropWhy: 'globalCap' });
    expect(await cappedAlerts(t)).toHaveLength(1);
    // The other way round on a fresh deployment: the ticket cap first, then the work bound.
    const u = await world();
    await bulkRows(u, INBOUND_TICKETS_PER_DAY, { outcome: 'ticket', accepted: true }, 's');
    expect(await accept(u, { from: 'a@example.test' })).toMatchObject({ dropWhy: 'globalCap' });
    await bulkRows(u, INBOUND_ACCEPTED_PER_DAY, { outcome: 'pending', accepted: true }, 'p');
    expect(await accept(u, { from: 'b@example.test' })).toMatchObject({ dropWhy: 'globalCap' });
    expect(await cappedAlerts(u)).toHaveLength(1);
  });

  test('the staff email promises only what both bounds keep, and names no count', () => {
    const words = wordsOf(GLOBAL_CAP_ALERT);
    expect(words).not.toMatch(/\d+ (new )?tickets/);
    expect(words).not.toContain(String(INBOUND_TICKETS_PER_DAY));
    // Accept's bound on work sets answers by token aside too, so the email never promises they
    // always come in: only that the cap on tickets doesn't hold them.
    expect(factOf(GLOBAL_CAP_ALERT, 'Answers')).toBe(
      'Answers sent to a ticket’s own reply address keep coming in, unless far more mail than usual has arrived.',
    );
    expect(factOf(GLOBAL_CAP_ALERT, 'Set aside')).toBe(
      'A reply sent some other way, or to a conversation that’s already full, may be set aside with the rest.',
    );
    // Once a day, said on the meta line.
    expect(GLOBAL_CAP_ALERT.meta).toEqual(['ONCE A DAY']);
    expect(words).not.toContain('still come in');
  });

  test('everyone’s day is checked again when the ticket would open', async () => {
    const t = await world();
    const emailId = nextId();
    answerWith(emailId);
    await deliver(t, { emailId });
    for (let i = 0; i < INBOUND_TICKETS_PER_DAY; i++) {
      await ledgerAt(t, {
        fromEmail: `s${i}@example.test`,
        receivedAt: NOW - MIN,
        outcome: 'ticket',
      });
    }
    await runDue(t, NOW);
    expect(await ledgerRow(t, emailId)).toMatchObject({ outcome: 'dropped', dropWhy: 'globalCap' });
  });
});

// ── The fetch and its watch ─────────────────────────────────────────────────────────────────────

describe('the fetch and its watch', () => {
  const fails =
    (status: number, headers: Record<string, string> = {}) =>
    () =>
      new Response('{}', { status, headers });

  test(`a fetch that keeps failing is tried ${INBOUND_FETCH_ATTEMPTS} times, about ${INBOUND_RETRY_MS / MIN} minutes apart, then dropped with one staff email a day`, async () => {
    const t = await world();
    const emailId = nextId();
    answers.set(emailId, [fails(500)]);
    await deliver(t, { emailId });
    await runDue(t, NOW);
    expect(await ledgerRow(t, emailId)).toMatchObject({ outcome: 'pending', attempts: 1 });
    await runDue(t, NOW + STEP);
    expect(await ledgerRow(t, emailId)).toMatchObject({ outcome: 'pending', attempts: 2 });
    await runDue(t, NOW + 2 * STEP);
    expect(await ledgerRow(t, emailId)).toMatchObject({ outcome: 'pending', attempts: 3 });
    await runDue(t, NOW + 3 * STEP);
    expect(await ledgerRow(t, emailId)).toMatchObject({
      outcome: 'dropped',
      dropWhy: 'fetchFailed',
    });
    expect(fetches).toHaveLength(INBOUND_FETCH_ATTEMPTS);
    expect(mailed.filter((m) => m.subject === FETCH_FAILED_SUBJECT)).toHaveLength(1);
    // A second failure today: dropped, no second email.
    const again = nextId();
    answers.set(again, [fails(502)]);
    await deliver(t, { emailId: again });
    await runDue(t, NOW + 7 * STEP);
    expect(await ledgerRow(t, again)).toMatchObject({ outcome: 'dropped', dropWhy: 'fetchFailed' });
    expect(mailed.filter((m) => m.subject === FETCH_FAILED_SUBJECT)).toHaveLength(1);
    expect(
      await jobs(t).then((js) => js.filter((j) => j.name === 'supportInbound:watch')),
    ).toHaveLength(6);
  });

  test('two emails that failed together are not tried again in the same instant', async () => {
    const t = await world();
    const ids = [nextId(), nextId()];
    for (const emailId of ids) answers.set(emailId, [fails(500)]);
    // From two senders: one sender's second email would wait its turn behind the first.
    await deliver(t, { emailId: ids[0] as string });
    await deliver(t, { emailId: ids[1] as string, from: 'Pat <pat@example.test>' });
    await runDue(t, NOW);
    const firstWatches = await pendingJobs(t, 'supportInbound:watch');
    expect(new Set(firstWatches.map((j) => j.scheduledTime)).size).toBe(2);
    // The retries the watches schedule run when each watch does: apart, and apart again next round.
    await runDue(t, NOW + STEP);
    const retries = (await jobs(t)).filter(
      (j) => j.name === 'supportInbound:ingest' && (j.args[0] as { round: number }).round === 2,
    );
    expect(retries).toHaveLength(2);
    const apart = Math.abs((retries[0]?.scheduledTime ?? 0) - (retries[1]?.scheduledTime ?? 0));
    const jitters = ids.map((id) => inboundJitterMs(id as string, 'watch:1'));
    expect(Math.abs(apart - Math.abs((jitters[0] ?? 0) - (jitters[1] ?? 0)))).toBeLessThan(EPS);
    expect(retries[0]?.scheduledTime).not.toBe(retries[1]?.scheduledTime);
  });

  /** A 429 the fetch waits out, then another: `n` of them is `n` answers in a row. */
  const limited = (n: number, after = '2'): Answer[] =>
    Array.from({ length: n }, () => fails(429, { 'retry-after': after }));
  /** Fetches a 429 used up inside one ingest: the first try and its two retries. */
  const PER_INGEST = 3;

  test('a 429 is waited out inside the fetch: the next try files it, and no try is spent on the wait', async () => {
    const t = await world();
    const emailId = nextId();
    answerWith(emailId, {}, limited(1, '2'));
    await deliver(t, { emailId });
    await runDue(t, NOW);
    expect(await ledgerRow(t, emailId)).toMatchObject({ outcome: 'ticket', attempts: 1 });
    expect(fetches).toHaveLength(2);
    // The provider's two seconds, honored.
    expect(keyState.slept).toEqual([2_000]);
  });

  test('rate-limited past the fetch’s own retries: put off without spending a try, filed later', async () => {
    const t = await world();
    const emailId = nextId();
    // Two whole ingests rate-limited, then an answer.
    answerWith(emailId, {}, limited(2 * PER_INGEST, '600'));
    await deliver(t, { emailId });
    await runDue(t, NOW);
    let row = await ledgerRow(t, emailId);
    expect(row).toMatchObject({ outcome: 'pending', attempts: 0, deferrals: 1, fetchGen: 1 });
    // Put off by the provider's ten minutes and the email's jitter; the watch after that.
    const [next] = await pendingJobs(t, 'supportInbound:ingest');
    const wait = 600_000 + inboundJitterMs(emailId, 'defer:0');
    expect(Math.abs((next?.scheduledTime ?? 0) - (NOW + wait))).toBeLessThan(EPS);
    expect(next?.args[0]).toMatchObject({ round: 1, gen: 1 });
    // The first round's watch finds itself replaced and does nothing.
    await runDue(t, NOW + STEP);
    expect(await ledgerRow(t, emailId)).toMatchObject({ attempts: 0, fetchGen: 1 });
    expect(fetches).toHaveLength(PER_INGEST);
    await runDue(t, NOW + 2 * 60 * MIN);
    row = await ledgerRow(t, emailId);
    expect(row).toMatchObject({ outcome: 'ticket', attempts: 1, deferrals: 2, fetchGen: 2 });
    expect(fetches).toHaveLength(2 * PER_INGEST + 1);
    expect(mailed.filter((m) => m.subject === FETCH_FAILED_SUBJECT)).toEqual([]);
    // Every watch left behind is stale or finds it filed: nothing more is fetched.
    await runDue(t, NOW + 4 * 60 * MIN);
    expect(fetches).toHaveLength(2 * PER_INGEST + 1);
  });

  test(`rate-limited for good: put off until ${INBOUND_RATE_LIMIT_DEADLINE_MS / (60 * MIN)} hours from arrival, then given up exactly once with one staff email`, async () => {
    const t = await world();
    const emailId = nextId();
    answers.set(emailId, [fails(429)]);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await deliver(t, { emailId });
    await runDue(t, NOW + INBOUND_RATE_LIMIT_DEADLINE_MS - MIN);
    const before = await ledgerRow(t, emailId);
    expect(before).toMatchObject({ outcome: 'pending', attempts: 0 });
    expect(before.deferrals).toBeGreaterThan(5);
    expect(before.deferrals).toBeLessThan(INBOUND_RATE_LIMIT_RESCHEDULES);
    // Past the deadline each rate-limited try is an ordinary one: the watch's three, then the drop.
    await runDue(t, NOW + INBOUND_RATE_LIMIT_DEADLINE_MS + 2 * 60 * MIN);
    const after = await ledgerRow(t, emailId);
    expect(after).toMatchObject({ outcome: 'dropped', dropWhy: 'fetchFailed' });
    expect(after.attempts).toBe(INBOUND_FETCH_ATTEMPTS);
    expect(after.deferrals).toBe(before.deferrals);
    const broadcasts = (await jobs(t)).filter(
      (j) =>
        j.name === 'operatorAlerts:broadcastToStaff' &&
        (j.args[0] as { kind: string }).kind === 'inboundFailed',
    );
    expect(broadcasts).toHaveLength(1);
    // The email names the one that was given up, by the provider's id.
    expect(broadcasts[0]?.args[0]).toMatchObject({ hud: fetchFailedAlert(emailId) });
    expect(mailed.filter((m) => m.subject === FETCH_FAILED_SUBJECT)).toHaveLength(1);
    expect(warn.mock.calls.filter((c) => String(c[0]).includes('(fetchFailed)'))).toHaveLength(1);
    // Nothing is left to run: no fetch after the drop.
    const fetched = fetches.length;
    await runDue(t, NOW + 2 * INBOUND_RATE_LIMIT_DEADLINE_MS);
    expect(fetches).toHaveLength(fetched);
  });

  test('a put-off is bounded by count as well as time, and never forks the chain', async () => {
    const t = await world();
    const id = await ledgerAt(t, {
      fromEmail: 'sam@example.test',
      receivedAt: NOW,
      outcome: 'pending',
      attempts: 1,
    });
    const defer = (gen: number, round = 1) =>
      t.mutation(internal.supportInbound.defer, { inboundId: id, round, gen, retryAfterMs: null });
    expect(await defer(0)).toBe('deferred');
    // The same failure reported again, or by the chain it replaced: stale, nothing scheduled.
    expect(await defer(0)).toBe('stale');
    expect(await t.mutation(internal.supportInbound.claimFetch, { inboundId: id })).toBeNull();
    expect(await t.mutation(internal.supportInbound.watch, { inboundId: id, round: 1 })).toBe(
      'done',
    );
    const scheduled = async () =>
      (await jobs(t)).filter((j) => (j.args[0] as { inboundId?: string }).inboundId === id);
    expect((await scheduled()).map((j) => j.name).sort()).toEqual([
      'supportInbound:ingest',
      'supportInbound:watch',
    ]);
    // The new generation's claim counts its try; at the bound on put-offs, the try is spent.
    expect(
      await t.mutation(internal.supportInbound.claimFetch, { inboundId: id, gen: 1 }),
    ).not.toBeNull();
    await t.run((ctx) => ctx.db.patch(id, { deferrals: INBOUND_RATE_LIMIT_RESCHEDULES }));
    expect(await defer(1)).toBe('spent');
    expect(
      await ledgerRow(t, (await t.run((ctx) => ctx.db.get(id)))?.emailId as string),
    ).toMatchObject({ attempts: 1, fetchGen: 1, deferrals: INBOUND_RATE_LIMIT_RESCHEDULES });
    expect(await scheduled()).toHaveLength(2);
  });

  test('a fetch that fails once is filed by the retry; the next watch finds nothing to do', async () => {
    const t = await world();
    const emailId = nextId();
    answerWith(emailId, {}, [fails(503)]);
    await deliver(t, { emailId });
    await runDue(t, NOW + 3 * STEP);
    expect(await ledgerRow(t, emailId)).toMatchObject({ outcome: 'ticket', attempts: 2 });
    expect(fetches).toHaveLength(2);
    expect(mailed.filter((m) => m.subject === FETCH_FAILED_SUBJECT)).toEqual([]);
  });

  test('a 404 gets the ordinary tries: an email not readable yet is filed by the next one', async () => {
    const t = await world();
    const emailId = nextId();
    answerWith(emailId, {}, [fails(404)]);
    await deliver(t, { emailId });
    await runDue(t, NOW);
    expect(await ledgerRow(t, emailId)).toMatchObject({ outcome: 'pending', attempts: 1 });
    await runDue(t, NOW + STEP);
    expect(await ledgerRow(t, emailId)).toMatchObject({ outcome: 'ticket', attempts: 2 });
    // One the provider never has is given up after its tries, like any failure.
    const never = nextId();
    await deliver(t, { emailId: never });
    await runDue(t, NOW + 5 * STEP);
    expect(await ledgerRow(t, never)).toMatchObject({
      outcome: 'dropped',
      dropWhy: 'fetchFailed',
      attempts: INBOUND_FETCH_ATTEMPTS,
    });
    expect(fetches.filter((f) => f.id === never)).toHaveLength(INBOUND_FETCH_ATTEMPTS);
  });

  test('with no inbound key nothing is fetched and the email is given up at once, staff told', async () => {
    const t = await world();
    keyState.set = false;
    const emailId = nextId();
    answerWith(emailId);
    await deliver(t, { emailId });
    await runDue(t, NOW);
    expect(await ledgerRow(t, emailId)).toMatchObject({
      outcome: 'dropped',
      dropWhy: 'fetchFailed',
      attempts: 1,
    });
    expect(fetches).toEqual([]);
    expect(mailed.filter((m) => m.subject === FETCH_FAILED_SUBJECT)).toHaveLength(1);
    // Its watch finds nothing to do.
    await runDue(t, NOW + 3 * STEP);
    expect(await ledgerRow(t, emailId)).toMatchObject({ attempts: 1 });
  });

  test('an id that can never be put in a URL is given up at once', async () => {
    const t = await world();
    const inboundId = await ledgerAt(t, {
      emailId: 'not/an/id',
      fromEmail: 'sam@example.test',
      receivedAt: NOW,
      outcome: 'pending',
      attempts: 0,
    });
    await t.action(internal.supportInbound.ingest, { inboundId });
    expect(await t.run((ctx) => ctx.db.get(inboundId))).toMatchObject({
      outcome: 'dropped',
      dropWhy: 'fetchFailed',
    });
    expect(fetches).toEqual([]);
  });

  test('the staff email names no number of tries: it is true however the email was given up', () => {
    const alert = fetchFailedAlert('em_abc123');
    const words = wordsOf(alert);
    expect(words).not.toMatch(/\btr(y|ies)\b/i);
    expect(words).not.toMatch(/\b\d+ times\b/);
    expect(alert.blocks[0]).toEqual({
      kind: 'lede',
      text: 'An email sent to the support address couldn’t be fetched, so it isn’t in the Inbox.',
    });
    // It names the provider's id for the email, so it can be found there, and no sender.
    expect(factOf(alert, 'Email ID')).toBe('em_abc123');
    expect(words).not.toContain('@');
  });

  test('both staff emails name the provider’s keep, the one the ledger is kept by', () => {
    // Core's number, not a copy: change the keep and both emails say so.
    expect(INBOUND_LEDGER_KEEP_DAYS).toBe(30);
    expect(factOf(fetchFailedAlert('em_1'), 'Kept')).toBe('With the mail provider for 30 days');
    expect(factOf(GLOBAL_CAP_ALERT, 'Kept')).toBe('With the mail provider for 30 days');
  });

  test('a filing for a row no longer pending changes nothing; a claim on one fetches nothing', async () => {
    const t = await world();
    const { row } = await opened(t);
    const before = await t.run((ctx) => ctx.db.query('supportMessages').collect());
    const out = await t.mutation(internal.supportInbound.file, {
      inboundId: row._id,
      fetched: { kind: 'tooLarge' },
    });
    expect(out).toEqual({ outcome: 'skipped' });
    expect(await t.mutation(internal.supportInbound.claimFetch, { inboundId: row._id })).toBeNull();
    expect(await t.mutation(internal.supportInbound.watch, { inboundId: row._id, round: 3 })).toBe(
      'done',
    );
    await t.mutation(internal.supportInbound.giveUp, { inboundId: row._id });
    expect(await ledgerRow(t, row.emailId)).toMatchObject({ outcome: 'ticket' });
    expect(await t.run((ctx) => ctx.db.query('supportMessages').collect())).toEqual(before);
  });

  test('a malformed or non-JSON answer is a failure the watch retries', async () => {
    const t = await world();
    const emailId = nextId();
    answers.set(emailId, [() => new Response('not json'), () => Response.json([1, 2])]);
    await deliver(t, { emailId });
    await runDue(t, NOW + 3 * STEP);
    expect(await ledgerRow(t, emailId)).toMatchObject({
      outcome: 'dropped',
      dropWhy: 'fetchFailed',
    });
  });
});

// ── A sender's mail, in arrival order ───────────────────────────────────────────────────────────

describe('a sender’s tokenless mail files in arrival order', () => {
  const HOUR = 60 * MIN;
  /** The `Message-ID` the webhook carries for an email id (`eventOf`'s default). */
  const idOf = (emailId: string) => `<${emailId}@mail.example.test>`;
  /** `n` answers of "too many requests" in a row: two whole ingests at three each put it off twice. */
  const limited = (n: number): Answer[] =>
    Array.from(
      { length: n },
      () => () => new Response('{}', { status: 429, headers: { 'retry-after': '600' } }),
    );
  /** Delivered, not yet run: a provider answer for it, its webhook, at the clock now. */
  async function arrives(t: T, emailId: string, r: Received = {}, extra: Answer[] = []) {
    answerWith(emailId, r, extra);
    expect((await deliver(t, { emailId, ...(r.from ? { from: r.from } : {}) })).status).toBe(200);
    return ledgerRow(t, emailId);
  }
  const fetchesOf = (emailId: string) => fetches.filter((f) => f.id === emailId);
  const jobsOf = async (t: T, inboundId: Id<'supportInbound'>) =>
    (await jobs(t)).filter((j) => (j.args[0] as { inboundId?: string }).inboundId === inboundId);

  test('an answer whose email was put off by a rate limit waits for it: one ticket, both messages in arrival order', async () => {
    const t = await world();
    const first = nextId();
    await arrives(t, first, { text: 'The map will not load.' }, limited(6));
    await runDue(t, NOW);
    expect(await ledgerRow(t, first)).toMatchObject({ outcome: 'pending', deferrals: 1 });
    // A minute on, "forgot to say": an answer to their own email, its parent still pending.
    vi.setSystemTime(NOW + MIN);
    const second = nextId();
    await arrives(t, second, {
      text: 'Forgot to say: it is the Android app.',
      headers: { 'in-reply-to': idOf(first) },
    });
    await runDue(t, Date.now());
    const held = await ledgerRow(t, second);
    // Put off before its fetch: nothing fetched, no try spent, a new generation, no rate limit.
    expect(held).toMatchObject({ outcome: 'pending', attempts: 0, fetchGen: 1 });
    expect(held.deferrals).toBeUndefined();
    expect(fetchesOf(second)).toEqual([]);

    await runDue(t, NOW + HOUR);
    const a = await ledgerRow(t, first);
    const b = await ledgerRow(t, second);
    expect(a.outcome).toBe('ticket');
    expect(b).toMatchObject({ outcome: 'threaded', ticketId: a.ticketId, attempts: 1 });
    expect(await tickets(t)).toHaveLength(1);
    const msgs = await messagesOf(t, a.ticketId as Id<'supportTickets'>);
    expect(msgs.map((m) => [m.opening ?? false, m.body])).toEqual([
      [true, 'The map will not load.'],
      [false, 'Forgot to say: it is the Android app.'],
    ]);
    expect(msgs[1]?.via).toBe('chain');
    // Fetched once, after its parent had filed.
    expect(fetchesOf(second)).toHaveLength(1);
  });

  test('an answer fetched while its email is still on its way waits for it: one ticket', async () => {
    const t = await world();
    const first = nextId();
    const second = nextId();
    await arrives(t, first);
    const row = await arrives(t, second, { headers: { 'in-reply-to': idOf(first) } });
    // The answer's fetch runs first, its parent's not yet filed.
    await t.action(internal.supportInbound.ingest, { inboundId: row._id });
    expect(await ledgerRow(t, second)).toMatchObject({
      outcome: 'pending',
      attempts: 0,
      fetchGen: 1,
    });
    expect(fetches).toEqual([]);
    await runDue(t, NOW + HOUR);
    const a = await ledgerRow(t, first);
    expect(await ledgerRow(t, second)).toMatchObject({
      outcome: 'threaded',
      ticketId: a.ticketId,
    });
    expect(await tickets(t)).toHaveLength(1);
    expect(fetchesOf(second)).toHaveLength(1);
  });

  test('three in a row: each waits for the one before it', async () => {
    const t = await world();
    const ids = [nextId(), nextId(), nextId()];
    await arrives(t, ids[0] as string, { text: 'one' }, limited(6));
    vi.setSystemTime(NOW + MIN);
    await arrives(t, ids[1] as string, {
      text: 'two',
      headers: { 'in-reply-to': idOf(ids[0] as string) },
    });
    vi.setSystemTime(NOW + 2 * MIN);
    await arrives(t, ids[2] as string, {
      text: 'three',
      headers: {
        'in-reply-to': idOf(ids[1] as string),
        references: `${idOf(ids[0] as string)} ${idOf(ids[1] as string)}`,
      },
    });
    await runDue(t, NOW + 2 * HOUR);
    const rows = await Promise.all(ids.map((id) => ledgerRow(t, id)));
    expect(rows.map((r) => r.outcome)).toEqual(['ticket', 'threaded', 'threaded']);
    expect(new Set(rows.map((r) => r.ticketId)).size).toBe(1);
    const msgs = await messagesOf(t, rows[0]?.ticketId as Id<'supportTickets'>);
    expect(msgs.map((m) => m.body)).toEqual(['one', 'two', 'three']);
    expect(msgs.map((m) => m.createdAt)).toEqual(
      [...msgs.map((m) => m.createdAt)].sort((x, y) => x - y),
    );
  });

  test('the wait ends when the older email settles, whatever its outcome: the answer then opens its own ticket', async () => {
    const cases: { why: string; r: Received; extra: Answer[] }[] = [
      { why: 'automated', r: { headers: { 'auto-submitted': 'auto-replied' } }, extra: limited(3) },
      { why: 'empty', r: { text: '' }, extra: limited(3) },
      {
        why: 'fetchFailed',
        r: {},
        extra: Array.from({ length: 5 }, () => () => new Response('{}', { status: 500 })),
      },
    ];
    for (const c of cases) {
      const t = await world();
      // Each case a fresh deployment, on from where the last one's clock stopped.
      const start = Date.now();
      const first = nextId();
      // A 500 for good: the last answer repeats, so this one never comes in.
      if (c.why === 'fetchFailed') answers.set(first, c.extra);
      else answerWith(first, c.r, c.extra);
      await deliver(t, { emailId: first });
      vi.setSystemTime(start + MIN);
      const second = nextId();
      await arrives(t, second, { headers: { 'in-reply-to': idOf(first) } });
      await runDue(t, start + 2 * HOUR);
      expect(await ledgerRow(t, first)).toMatchObject({ outcome: 'dropped', dropWhy: c.why });
      expect((await ledgerRow(t, second)).outcome).toBe('ticket');
      expect(await tickets(t)).toHaveLength(1);
    }
  });

  test('an older email set aside by a cap at its filing ends the wait too', async () => {
    const t = await world();
    const older = await ledgerAt(t, {
      fromEmail: 'sam@example.test',
      messageId: '<older@mail.example.test>',
      receivedAt: NOW - MIN,
      outcome: 'pending',
      accepted: true,
      attempts: 1,
    });
    const second = nextId();
    await arrives(t, second, { headers: { 'in-reply-to': '<older@mail.example.test>' } });
    await runDue(t, NOW + 20 * MIN);
    expect((await ledgerRow(t, second)).outcome).toBe('pending');
    // As filing writes a cap's drop.
    await t.run((ctx) => ctx.db.patch(older, { outcome: 'dropped', dropWhy: 'globalCap' }));
    await runDue(t, NOW + 40 * MIN);
    expect((await ledgerRow(t, second)).outcome).toBe('ticket');
  });

  test(`an older email that never settles holds an answer only until ${INBOUND_RATE_LIMIT_DEADLINE_MS / (60 * MIN)} hours from the answer’s arrival`, async () => {
    const t = await world();
    await ledgerAt(t, {
      fromEmail: 'sam@example.test',
      messageId: '<stuck@mail.example.test>',
      receivedAt: NOW - MIN,
      outcome: 'pending',
      accepted: true,
      attempts: 1,
    });
    const second = nextId();
    const row = await arrives(t, second, {
      headers: { 'in-reply-to': '<stuck@mail.example.test>' },
    });
    await runDue(t, NOW + INBOUND_RATE_LIMIT_DEADLINE_MS - MIN);
    const held = await ledgerRow(t, second);
    expect(held).toMatchObject({ outcome: 'pending', attempts: 0 });
    expect(held.fetchGen).toBeGreaterThan(50);
    expect(fetchesOf(second)).toEqual([]);
    // The last hold is cut to the deadline, never past it.
    const ingests = (await jobsOf(t, row._id)).filter((j) => j.name === 'supportInbound:ingest');
    expect(Math.max(...ingests.map((j) => j.scheduledTime))).toBeLessThanOrEqual(
      row.receivedAt + INBOUND_RATE_LIMIT_DEADLINE_MS,
    );
    await runDue(t, NOW + INBOUND_RATE_LIMIT_DEADLINE_MS + STEP);
    // At the deadline it is fetched and filed as it would be with nothing pending.
    expect(await ledgerRow(t, second)).toMatchObject({ outcome: 'ticket', attempts: 1 });
    expect(fetchesOf(second)).toHaveLength(1);
  });

  test('two emails with the same arrival time never wait on each other', async () => {
    const t = await world();
    const row = {
      fromEmail: 'sam@example.test',
      receivedAt: NOW,
      outcome: 'pending' as const,
      accepted: true as const,
      attempts: 0,
    };
    const a = await ledgerAt(t, row);
    const b = await ledgerAt(t, row);
    const claim = (inboundId: Id<'supportInbound'>, gen?: number) =>
      t.mutation(internal.supportInbound.claimFetch, {
        inboundId,
        ...(gen !== undefined ? { gen } : {}),
      });
    // The one created first goes; the other waits for it, and only it.
    expect(await claim(a)).toMatchObject({ fromEmail: 'sam@example.test' });
    expect(await claim(b)).toBe('held');
    await t.run((ctx) => ctx.db.patch(a, { outcome: 'dropped', dropWhy: 'empty' }));
    expect(await claim(b, 1)).toMatchObject({ fromEmail: 'sam@example.test' });
  });

  test('older is one strict order: arrival, then creation, then id — never both ways, never itself', () => {
    const id = (s: string) => s as Id<'supportInbound'>;
    fc.assert(
      fc.property(
        fc.tuple(fc.integer({ min: 0, max: 2 }), fc.integer({ min: 0, max: 2 }), fc.string()),
        fc.tuple(fc.integer({ min: 0, max: 2 }), fc.integer({ min: 0, max: 2 }), fc.string()),
        ([ra, ca, ia], [rb, cb, ib]) => {
          const a = { receivedAt: ra, _creationTime: ca, _id: id(`a${ia}`) };
          const b = { receivedAt: rb, _creationTime: cb, _id: id(`b${ib}`) };
          expect(arrivedBefore(a, a)).toBe(false);
          expect(arrivedBefore(a, b)).not.toBe(arrivedBefore(b, a));
        },
      ),
    );
    // Same arrival and creation: the id decides.
    const same = { receivedAt: 1, _creationTime: 1 };
    expect(arrivedBefore({ ...same, _id: id('a') }, { ...same, _id: id('b') })).toBe(true);
  });

  test('mail carrying a token, or a stray tag, never waits; nor does another sender’s', async () => {
    const t = await world();
    const { ticket, token } = await opened(t);
    const pending = nextId();
    await arrives(t, pending, {}, limited(6));
    await runDue(t, Date.now());
    expect((await ledgerRow(t, pending)).outcome).toBe('pending');
    const answer = await email(t, { to: toToken(token) }, { text: 'By token' });
    expect(answer).toMatchObject({ outcome: 'threaded', ticketId: ticket._id });
    const stray = await email(t, { to: ['support+dev-t-mangled@skate.report'] });
    expect(stray.outcome).toBe('ticket');
    const other = await email(t, { from: 'Pat <pat@example.test>' });
    expect(other.outcome).toBe('ticket');
    // The one that waits: the same sender with neither.
    const waits = await email(t, {}, { text: 'Tokenless' });
    expect(waits).toMatchObject({ outcome: 'pending', fetchGen: 1, attempts: 0 });
    expect((await ledgerRow(t, pending)).outcome).toBe('pending');
  });

  test('a held email’s replaced jobs do nothing, and a hold keeps its round and spends no try', async () => {
    const t = await world();
    const second = nextId();
    // Its first fetch fails; then an older email of theirs is found pending (as a test can write it).
    const row = await arrives(t, second, {}, [() => new Response('{}', { status: 500 })]);
    await runDue(t, NOW);
    expect(await ledgerRow(t, second)).toMatchObject({ attempts: 1 });
    await ledgerAt(t, {
      fromEmail: 'sam@example.test',
      receivedAt: NOW - MIN,
      outcome: 'pending',
      accepted: true,
      attempts: 1,
    });
    // The watch schedules round 2; its claim holds it (run to the watch, not past its short hold).
    const watchAt = (await jobsOf(t, row._id)).find((j) => j.name === 'supportInbound:watch')
      ?.scheduledTime as number;
    await runDue(t, watchAt);
    expect(await ledgerRow(t, second)).toMatchObject({ attempts: 1, fetchGen: 1, holds: 1 });
    const next = (await pendingJobs(t, 'supportInbound:ingest')).filter(
      (j) => (j.args[0] as { inboundId: string }).inboundId === row._id,
    );
    expect(next.map((j) => j.args[0])).toEqual([{ inboundId: row._id, round: 2, gen: 1 }]);
    // The generation it replaced: its watch, its claim and its fetch do nothing.
    expect(await t.mutation(internal.supportInbound.watch, { inboundId: row._id, round: 2 })).toBe(
      'done',
    );
    expect(
      await t.mutation(internal.supportInbound.claimFetch, { inboundId: row._id, round: 2 }),
    ).toBeNull();
    const before = fetches.length;
    await t.action(internal.supportInbound.ingest, { inboundId: row._id, round: 2 });
    expect(fetches).toHaveLength(before);
    expect(await ledgerRow(t, second)).toMatchObject({ attempts: 1, fetchGen: 1 });
  });

  test('the first hold looks again after about thirty seconds, every later one after the usual watch; a rate limit between never resets the count', async () => {
    const t = await world();
    await ledgerAt(t, {
      fromEmail: 'sam@example.test',
      receivedAt: NOW - MIN,
      outcome: 'pending',
      accepted: true,
      attempts: 1,
    });
    const held = 'em_held_order';
    const row = await ledgerAt(t, {
      emailId: held,
      fromEmail: 'sam@example.test',
      receivedAt: NOW,
      outcome: 'pending',
      accepted: true,
      attempts: 0,
    });
    const ingestsOf = async (gen: number) =>
      (await jobsOf(t, row))
        .filter(
          (j) => j.name === 'supportInbound:ingest' && (j.args[0] as { gen?: number }).gen === gen,
        )
        .map((j) => j.scheduledTime);
    const claim = (gen: number) =>
      t.mutation(internal.supportInbound.claimFetch, {
        inboundId: row,
        ...(gen !== 0 ? { gen } : {}),
      });

    // The first: thirty seconds and a quarter of the email's jitter.
    expect(await claim(0)).toBe('held');
    const first = holdWaitMs(held, 0);
    expect(first).toBeGreaterThanOrEqual(INBOUND_FIRST_HOLD_MS);
    expect(first).toBeLessThan(INBOUND_FIRST_HOLD_MS + INBOUND_RETRY_JITTER_MS / 4);
    // Each mutation's clock runs a millisecond or so past the test's: a second's slack.
    const scheduledFor = async (gen: number, at: number, wait: number) => {
      const [when, ...rest] = await ingestsOf(gen);
      expect(rest).toEqual([]);
      expect((when as number) - wait).toBeGreaterThanOrEqual(at);
      expect((when as number) - wait).toBeLessThan(at + 1_000);
    };
    await scheduledFor(1, NOW, first);
    expect(await ledgerRow(t, held)).toMatchObject({ holds: 1, fetchGen: 1, attempts: 0 });

    // A rate limit puts the fetch off in between: its own wait, and the holds untouched.
    vi.setSystemTime(NOW + MIN);
    expect(
      await t.mutation(internal.supportInbound.defer, {
        inboundId: row,
        round: 1,
        gen: 1,
        retryAfterMs: null,
      }),
    ).toBe('deferred');
    expect(await ledgerRow(t, held)).toMatchObject({ holds: 1, fetchGen: 2, deferrals: 1 });

    // The second hold: the usual watch, five minutes and the jitter.
    vi.setSystemTime(NOW + 3 * MIN);
    expect(await claim(2)).toBe('held');
    const second = holdWaitMs(held, 1);
    expect(second).toBeGreaterThanOrEqual(INBOUND_RETRY_MS);
    expect(second).toBeLessThan(INBOUND_RETRY_MS + INBOUND_RETRY_JITTER_MS);
    await scheduledFor(3, NOW + 3 * MIN, second);
    expect(await ledgerRow(t, held)).toMatchObject({ holds: 2, fetchGen: 3, deferrals: 1 });
  });

  test(`an older row past its longest life (${INBOUND_PENDING_MAX_MS / MIN} minutes from its arrival) is stuck, and holds nothing`, async () => {
    const t = await world();
    // A second inside its life: still waited on. (Each mutation's clock runs a little past the
    // test's, so the two sides are a second either side of the edge.)
    const older = await ledgerAt(t, {
      fromEmail: 'sam@example.test',
      receivedAt: NOW - INBOUND_PENDING_MAX_MS + 1_000,
      outcome: 'pending',
      accepted: true,
      attempts: 1,
    });
    const row = await ledgerAt(t, {
      fromEmail: 'sam@example.test',
      receivedAt: NOW - MIN,
      outcome: 'pending',
      accepted: true,
      attempts: 0,
    });
    expect(await t.mutation(internal.supportInbound.claimFetch, { inboundId: row })).toBe('held');
    // A second past its life: its jobs are lost, and it is not waited on.
    await t.run((ctx) => ctx.db.patch(older, { receivedAt: NOW - INBOUND_PENDING_MAX_MS - 1_000 }));
    expect(
      await t.mutation(internal.supportInbound.claimFetch, { inboundId: row, gen: 1 }),
    ).toMatchObject({ fromEmail: 'sam@example.test' });
  });

  test('the read holds every older row: nineteen settled, then a pending one as the twentieth, ahead of the held email', async () => {
    const t = await world();
    for (let i = 0; i < INBOUND_EMAILS_PER_SENDER_DAY - 1; i++) {
      await ledgerAt(t, {
        fromEmail: 'sam@example.test',
        receivedAt: NOW - 30 * MIN + i * 1_000,
        outcome: i % 2 === 0 ? 'ticket' : 'dropped',
        ...(i % 2 === 0 ? {} : { dropWhy: 'bulk' as const }),
      });
    }
    await ledgerAt(t, {
      fromEmail: 'sam@example.test',
      receivedAt: NOW - 2 * MIN,
      outcome: 'pending',
      accepted: true,
      attempts: 1,
    });
    const row = await ledgerAt(t, {
      fromEmail: 'sam@example.test',
      receivedAt: NOW - MIN,
      outcome: 'pending',
      accepted: true,
      attempts: 0,
    });
    expect(await t.mutation(internal.supportInbound.claimFetch, { inboundId: row })).toBe('held');
  });

  test('a hold at filing keeps the round the fetch ran in', async () => {
    const t = await world();
    const second = nextId();
    // Round 1's fetch fails; round 2's fetches, and an older email of theirs is accepted meanwhile.
    const row = await arrives(t, second, {}, [() => new Response('{}', { status: 500 })]);
    await runDue(t, NOW);
    const [ok] = answers.get(second) ?? [];
    if (ok === undefined) throw new Error('the provider has no answer for the email');
    const meanwhile = (async () => {
      await ledgerAt(t, {
        fromEmail: 'sam@example.test',
        receivedAt: NOW - MIN,
        outcome: 'pending',
        accepted: true,
        attempts: 1,
      });
      return ok();
    }) as unknown as Answer;
    answers.set(second, [meanwhile, ok]);
    const watchAt = (await jobsOf(t, row._id)).find((j) => j.name === 'supportInbound:watch')
      ?.scheduledTime as number;
    await runDue(t, watchAt);
    expect(await ledgerRow(t, second)).toMatchObject({
      outcome: 'pending',
      attempts: 1,
      fetchGen: 1,
      holds: 1,
    });
    const next = (await pendingJobs(t, 'supportInbound:ingest')).filter(
      (j) => (j.args[0] as { inboundId: string }).inboundId === row._id,
    );
    expect(next.map((j) => j.args[0])).toEqual([{ inboundId: row._id, round: 2, gen: 1 }]);
  });

  test('filing checks again: an older email pending at filing puts the email off, its try given back', async () => {
    const t = await world();
    const second = nextId();
    const row = await arrives(t, second);
    expect(
      await t.mutation(internal.supportInbound.claimFetch, { inboundId: row._id }),
    ).toMatchObject({ emailId: second });
    // Between the claim and the filing, an older pending email of theirs (no flow writes one this
    // late; the guard holds whatever does).
    const older = await ledgerAt(t, {
      fromEmail: 'sam@example.test',
      receivedAt: NOW - MIN,
      outcome: 'pending',
      accepted: true,
      attempts: 1,
    });
    expect(
      await t.mutation(internal.supportInbound.file, {
        inboundId: row._id,
        fetched: { kind: 'tooLarge' },
      }),
    ).toEqual({ outcome: 'held' });
    expect(await ledgerRow(t, second)).toMatchObject({
      outcome: 'pending',
      attempts: 0,
      fetchGen: 1,
    });
    expect(await tickets(t)).toEqual([]);
    await t.run((ctx) => ctx.db.patch(older, { outcome: 'dropped', dropWhy: 'empty' }));
    await runDue(t, NOW + 30 * MIN);
    expect(await ledgerRow(t, second)).toMatchObject({ outcome: 'ticket', attempts: 1 });
  });
});

// ── The meter ───────────────────────────────────────────────────────────────────────────────────

describe('the meter', () => {
  test('counts each email id once, filed or dropped, whatever the retries', async () => {
    // No staff, so nothing is sent: the Resend row counts received mail alone.
    const t = harness();
    const ids = [nextId(), nextId(), nextId()];
    answerWith(ids[0] as string);
    answers.set(ids[1] as string, [() => new Response('{}', { status: 500 })]);
    for (const emailId of ids) {
      await deliver(t, { emailId });
      await deliver(t, { emailId });
    }
    await deliver(t, { emailId: nextId(), from: 'nobody' });
    await runDue(t, NOW + 4 * STEP);
    expect(await meterCalls(t)).toBe(4);
    expect(mailed).toEqual([]);
  });
});

describe('a failed meter', () => {
  test('is a gap on a cost page, never a lost email', async () => {
    const t = await world();
    meterState.fail = true;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const row = await email(t);
    expect(row.outcome).toBe('ticket');
    expect(await meterCalls(t)).toBe(0);
    expect(warn.mock.calls.some((c) => String(c[0]).includes('metering failed'))).toBe(true);
  });
});

describe('the ledger’s dense lookups', () => {
  test('a limit of nothing reads nothing; a flood of drops never enters a count of tickets', async () => {
    const t = await world();
    for (let i = 0; i < 5; i++) await ledgerAt(t, { receivedAt: NOW - MIN, outcome: 'dropped' });
    await ledgerAt(t, { receivedAt: NOW - MIN, outcome: 'ticket' });
    await t.run(async (ctx) => {
      expect(await inboundWithOutcomeSince(ctx, 'ticket', 0, 0)).toEqual([]);
      expect(await inboundReceivedBefore(ctx, NOW, 0)).toEqual([]);
      expect(await inboundWithOutcomeSince(ctx, 'ticket', NOW - INBOUND_DAY_MS, 10)).toHaveLength(
        1,
      );
      expect(await inboundWithOutcomeSince(ctx, 'ticket', NOW, 10)).toEqual([]);
      expect(await inboundReceivedBefore(ctx, NOW, 10)).toHaveLength(6);
      expect(await inboundReceivedBefore(ctx, NOW - MIN, 10)).toEqual([]);
    });
  });

  test('giving up on a row that is gone does nothing', async () => {
    const t = await world();
    const id = await ledgerAt(t, { receivedAt: NOW, outcome: 'pending' });
    await t.run((ctx) => ctx.db.delete(id));
    expect(await t.mutation(internal.supportInbound.giveUp, { inboundId: id })).toBeNull();
    expect(await t.mutation(internal.supportInbound.watch, { inboundId: id, round: 1 })).toBe(
      'done',
    );
    expect(await t.mutation(internal.supportInbound.claimFetch, { inboundId: id })).toBeNull();
    expect(
      await t.mutation(internal.supportInbound.defer, {
        inboundId: id,
        round: 1,
        gen: 0,
        retryAfterMs: null,
      }),
    ).toBe('stale');
  });
});

// ── The purge ───────────────────────────────────────────────────────────────────────────────────

describe('the ledger’s purge', () => {
  test('deletes rows received more than 30 days ago, keeps the rest and every ticket', async () => {
    const t = await world();
    const { ticket } = await opened(t);
    const cut = NOW - INBOUND_LEDGER_KEEP_MS;
    const old = await ledgerAt(t, { receivedAt: cut - 1, outcome: 'ticket', ticketId: ticket._id });
    const edge = await ledgerAt(t, { receivedAt: cut, outcome: 'dropped' });
    const zero = await ledgerAt(t, { receivedAt: 0, outcome: 'dropped' });
    const out = await t.mutation(internal.supportInbound.purgeLedger, { now: NOW });
    expect(out).toMatchObject({ deleted: 2, truncated: false });
    expect('cronReport' in out && out.cronReport).toBeTruthy();
    const left = (await ledger(t)).map((r) => r._id);
    expect(left).not.toContain(old);
    expect(left).not.toContain(zero);
    expect(left).toContain(edge);
    expect(left).toHaveLength(2);
    expect(await t.run((ctx) => ctx.db.get(ticket._id))).not.toBeNull();
  });

  test(`goes ${PURGE_PAGE} rows a pass and continues itself, its counts on the tick’s run`, async () => {
    const t = await world();
    await t.run(async (ctx) => {
      for (let i = 0; i <= PURGE_PAGE; i++) {
        await ctx.db.insert('supportInbound', {
          emailId: `old-${i}`,
          receivedAt: NOW - INBOUND_LEDGER_KEEP_MS - 1 - i,
          outcome: 'dropped',
          dropWhy: 'bulk',
          attempts: 1,
        });
      }
    });
    const first = await t.mutation(internal.supportInbound.purgeLedger, {});
    expect(first).toMatchObject({ deleted: PURGE_PAGE, truncated: true });
    const next = await pendingJobs(t, 'supportInbound:purgeLedger');
    expect(next).toHaveLength(1);
    expect(next[0]?.args[0]).toHaveProperty('tickAt');
    await runDue(t, Date.now());
    expect(await ledger(t)).toEqual([]);
    expect(await pendingJobs(t, 'supportInbound:purgeLedger')).toEqual([]);
    expect(PURGE_JOB).toBe('purge support email ledger');
  });

  test('a continuation keeps the clock it was given', async () => {
    const t = await world();
    await t.run(async (ctx) => {
      for (let i = 0; i < PURGE_PAGE; i++) {
        await ctx.db.insert('supportInbound', {
          emailId: `old-${i}`,
          receivedAt: NOW - 1 - i,
          outcome: 'dropped',
          dropWhy: 'bulk',
          attempts: 1,
        });
      }
    });
    const later = NOW + INBOUND_LEDGER_KEEP_MS;
    await t.mutation(internal.supportInbound.purgeLedger, { now: later });
    const [next] = await pendingJobs(t, 'supportInbound:purgeLedger');
    expect(next?.args[0]).toMatchObject({ now: later });
  });
});

describe('an answer is read from when it arrived, not when it was filed', () => {
  test('an answer put off by the provider, filed after the account moved and a later reply went there, is still from where its reply went', async () => {
    vi.stubEnv('SUPPORT_FROM_EMAIL', 'Gli Support <support@skate.report>');
    const t = await world();
    const sam = await person(t, 'user_sam', 'member');
    await t.run((ctx) => ctx.db.patch(sam, profileEmailFields('sam@example.test')));
    const admin = t.withIdentity({ subject: 'user_admin' });
    const ticketId = await t
      .withIdentity({ subject: 'user_sam' })
      .mutation(api.support.create, { category: 'bug', body: 'The map is blank' });
    /** A reply written, its window run, and its send run. */
    const sent = async (body: string) => {
      const out = await admin.mutation(api.support.reply, { ticketId, body });
      vi.setSystemTime(out.sendAfter + 1);
      await t.action(internal.support.sendReply, { messageId: out.messageId });
      return (await t.run((ctx) => ctx.db.get(out.messageId))) as Doc<'supportMessages'>;
    };
    const first = await sent('Could you try again?');
    expect(first).toMatchObject({ status: 'sent', recipientEmail: 'sam@example.test' });
    const token = (await t.run((ctx) => ctx.db.get(ticketId)))?.threadToken as string;

    // The person answers from where it went; the provider rate-limits every fetch of it for now.
    vi.setSystemTime(Date.now() + MIN);
    const emailId = nextId();
    const limited = () => new Response('{}', { status: 429, headers: { 'retry-after': '600' } });
    answerWith(
      emailId,
      { from: 'sam@example.test', text: 'Trying now' },
      Array.from({ length: 3 }, () => limited),
    );
    expect(
      (await deliver(t, { emailId, from: 'sam@example.test', to: toToken(token) })).status,
    ).toBe(200);
    await runDue(t, Date.now());
    const putOff = await ledgerRow(t, emailId);
    expect(putOff).toMatchObject({ outcome: 'pending', deferrals: 1 });

    // While it waits, the account moves, and a second reply is fixed to the new address and sent.
    await t.mutation(internal.profiles.applyClerkMirrors, {
      clerkUserId: 'user_sam',
      email: 'sam.new@example.test',
    });
    const second = await sent('Any luck?');
    expect(second).toMatchObject({ status: 'sent', recipientEmail: 'sam.new@example.test' });

    // The answer is filed only now, after the second reply's recipient was fixed.
    await runDue(t, Date.now() + 60 * MIN);
    expect(await ledgerRow(t, emailId)).toMatchObject({ outcome: 'threaded', ticketId });
    const thread = await messagesOf(t, ticketId);
    const answer = thread.find((m) => m.kind === 'inbound') as Doc<'supportMessages'>;
    expect(answer.createdAt).toBeGreaterThan(second.recipientFixedAt as number);
    expect(answer.receivedAt).toBe(putOff.receivedAt);
    // Read from when it arrived: from where the first reply went, and in the person's export, with
    // when it arrived, not when it was filed.
    expect(putOff.receivedAt).toBeLessThan(answer.createdAt);
    const ticket = (await t.run((ctx) => ctx.db.get(ticketId))) as Doc<'supportTickets'>;
    expect(inboundSenders(ticket, thread).get(answer._id)).toBe('same');
    const bundle = await t.query(internal.dataExport.collect, { userId: sam });
    expect(bundle.supportTickets[0]?.answers).toEqual([
      { body: 'Trying now', receivedAt: putOff.receivedAt, images: [] },
    ]);
  });
});

// ── What an answer does to the Inbox ─────────────────────────────────────────────────────────────

describe('a person’s answer stamps its ticket’s Inbox item', () => {
  const BOUNCE = { headers: { 'content-type': 'multipart/report; report-type=delivery-status' } };
  const AUTO = { headers: { 'x-autoreply': 'yes' } };
  const admin = (t: T) => t.withIdentity({ subject: 'user_admin' });
  const itemOf = async (t: T, ticketId: Id<'supportTickets'>) =>
    (await t.run((ctx) =>
      ctx.db
        .query('inboxItems')
        .withIndex('by_key', (q) => q.eq('key', `ticket:${ticketId}`))
        .first(),
    )) as Doc<'inboxItems'>;
  const ticketOf = async (t: T, ticketId: Id<'supportTickets'>) =>
    (await t.run((ctx) => ctx.db.get(ticketId))) as Doc<'supportTickets'>;
  const supportCounts = (t: T) =>
    t.run(async (ctx) =>
      Object.fromEntries(
        (await ctx.db.query('inboxCounts').collect())
          .filter((c) => c.key.includes('support') && c.count !== 0)
          .map((c) => [c.key, c.count]),
      ),
    );
  /** What the stamp must never move. */
  const fixed = (i: Doc<'inboxItems'>) => ({
    status: i.status,
    filedAt: i.filedAt,
    rankKey: i.rankKey,
    memberCount: i.memberCount,
    facet: i.facet,
  });
  /** The clock moved on, so an arrival is distinguishable from what came before it. */
  const later = (ms = 10 * MIN) => vi.setSystemTime(Date.now() + ms);
  /** A staff reply written, its window run, and its send run. */
  const sentReply = async (t: T, ticketId: Id<'supportTickets'>, body = 'Thanks, looking now') => {
    const out = await admin(t).mutation(api.support.reply, { ticketId, body });
    vi.setSystemTime(Math.max(Date.now(), out.sendAfter + 1));
    await t.action(internal.support.sendReply, { messageId: out.messageId });
    const row = (await t.run((ctx) => ctx.db.get(out.messageId))) as Doc<'supportMessages'>;
    expect(row.status).toBe('sent');
    return row;
  };

  test('a token answer and a chain answer on an open ticket each move only lastActivityAt, to the arrival', async () => {
    const t = await world();
    const { ticket, token } = await opened(t);
    const before = await itemOf(t, ticket._id);
    const counts = await supportCounts(t);
    expect(counts).toMatchObject({ 'open:support': 1 });

    later();
    const byToken = await email(t, { to: toToken(token) });
    expect(byToken).toMatchObject({ outcome: 'threaded', ticketId: ticket._id });
    const afterToken = await itemOf(t, ticket._id);
    expect(byToken.receivedAt).toBeGreaterThan(before.lastActivityAt);
    expect(afterToken.lastActivityAt).toBe(byToken.receivedAt);
    expect(fixed(afterToken)).toEqual(fixed(before));
    expect((await ticketOf(t, ticket._id)).lastInboundAt).toBe(byToken.receivedAt);

    later();
    const byChain = await email(
      t,
      {},
      { headers: { 'in-reply-to': ticket.emailMessageId as string } },
    );
    expect(byChain).toMatchObject({ outcome: 'threaded', ticketId: ticket._id });
    expect((await messagesOf(t, ticket._id)).at(-1)?.via).toBe('chain');
    const afterChain = await itemOf(t, ticket._id);
    expect(afterChain.lastActivityAt).toBe(byChain.receivedAt);
    expect(fixed(afterChain)).toEqual(fixed(before));
    expect(await supportCounts(t)).toEqual(counts);
    expect((await ticketOf(t, ticket._id)).lastInboundAt).toBe(byChain.receivedAt);
  });

  test('an auto-reply that joins moves nothing; a bounce is activity on the item, and no answer', async () => {
    const t = await world();
    const { ticket, token } = await opened(t);
    const before = await itemOf(t, ticket._id);
    later();
    const auto = await email(t, { to: toToken(token) }, AUTO);
    expect(auto.outcome).toBe('threaded');
    expect((await messagesOf(t, ticket._id)).at(-1)?.automated).toBe('autoReply');
    expect(await itemOf(t, ticket._id)).toEqual(before);
    expect((await ticketOf(t, ticket._id)).lastInboundAt).toBeUndefined();

    later();
    const bounce = await email(t, { to: toToken(token) }, BOUNCE);
    expect((await messagesOf(t, ticket._id)).at(-1)?.automated).toBe('bounce');
    const item = await itemOf(t, ticket._id);
    expect(item.lastActivityAt).toBe(bounce.receivedAt);
    expect(fixed(item)).toEqual(fixed(before));
    expect((await ticketOf(t, ticket._id)).lastInboundAt).toBeUndefined();
  });

  test('an answer that reopens a resolved ticket stamps the reopened item with its arrival', async () => {
    const t = await world();
    const { ticket, token } = await opened(t);
    later();
    await admin(t).mutation(api.support.resolve, { ticketId: ticket._id });
    const decided = await itemOf(t, ticket._id);
    expect(decided.status).toBe('decided');
    later();
    const answer = await email(t, { to: toToken(token) }, { text: 'It broke again' });
    expect(answer.outcome).toBe('threaded');
    const item = await itemOf(t, ticket._id);
    expect(item.status).toBe('open');
    expect(item.reopenedAt).toBeDefined();
    expect(item.lastActivityAt).toBe(answer.receivedAt);
    expect(item.lastActivityAt).toBeGreaterThan(decided.lastActivityAt);
    expect(item.filedAt).toBe(decided.filedAt);
    expect(item.rankKey).toBe(decided.rankKey);
  });

  test('the list and the item say a person answered since the newest sent reply, or that the reply is the last word', async () => {
    vi.stubEnv('SUPPORT_FROM_EMAIL', 'Gli Support <support@skate.report>');
    const t = await world();
    const { ticket, token } = await opened(t);
    const rowOf = async () => {
      const page = await admin(t).query(api.inbox.listPage, { lane: 'support' });
      const row = page.rows.find((r) => r.kind === 'ticket' && r.itemId === item._id);
      if (row?.kind !== 'ticket') throw new Error('no ticket row');
      const view = await admin(t).query(api.inbox.item, { ref: `ticket:${ticket._id}` });
      if (view.item?.kind !== 'ticket') throw new Error('not a ticket');
      expect(view.item.ticket.newAnswerAt).toBe(row.newAnswerAt);
      expect(view.item.ticket.repliedAt).toBe(row.repliedAt);
      return { newAnswerAt: row.newAnswerAt, repliedAt: row.repliedAt };
    };
    const item = await itemOf(t, ticket._id);
    // The email that opened the ticket is no answer, and nobody has replied: neither.
    expect(await rowOf()).toEqual({ newAnswerAt: null, repliedAt: null });

    // A second email before any reply: the ticket still waits as never answered, and shows neither.
    later();
    await email(t, { to: toToken(token) }, { text: 'Forgot to say: on Android' });
    expect(await rowOf()).toEqual({ newAnswerAt: null, repliedAt: null });

    later();
    const reply = await sentReply(t, ticket._id);
    expect(await rowOf()).toEqual({ newAnswerAt: null, repliedAt: reply.createdAt });
    // An auto-reply to that reply is no answer either.
    later();
    await email(t, { to: toToken(token) }, AUTO);
    expect(await rowOf()).toEqual({ newAnswerAt: null, repliedAt: reply.createdAt });

    later();
    const second = await email(t, { to: toToken(token) }, { text: 'Still blank' });
    expect(await rowOf()).toEqual({ newAnswerAt: second.receivedAt, repliedAt: null });
  });

  test('a bounce that reopens a resolved ticket is said on its row in place of the reply, and it waits on no one', async () => {
    vi.stubEnv('SUPPORT_FROM_EMAIL', 'Gli Support <support@skate.report>');
    const t = await world();
    const { ticket, token } = await opened(t);
    const rowOf = async () => {
      const page = await admin(t).query(api.inbox.listPage, { lane: 'support' });
      const row = page.rows.find((r) => r.kind === 'ticket' && r.itemId === item._id);
      if (row?.kind !== 'ticket') throw new Error('no ticket row');
      return { newAnswerAt: row.newAnswerAt, repliedAt: row.repliedAt, bouncedAt: row.bouncedAt };
    };
    const item = await itemOf(t, ticket._id);
    later();
    const reply = await sentReply(t, ticket._id);
    later();
    await admin(t).mutation(api.support.resolve, { ticketId: ticket._id });
    const waiting = await t.run((ctx) => readCount(ctx, SUPPORT_WAITING_KEY));
    later();
    const bounce = await email(t, { to: toToken(token) }, BOUNCE);
    expect((await ticketOf(t, ticket._id)).status).toBe('open');
    expect((await ticketOf(t, ticket._id)).lastBounceAt).toBe(bounce.receivedAt);
    expect(await rowOf()).toEqual({
      newAnswerAt: null,
      repliedAt: reply.createdAt,
      bouncedAt: bounce.receivedAt,
    });
    // Reopened, and still waiting on no one: the count didn't move.
    expect(await t.run((ctx) => readCount(ctx, SUPPORT_WAITING_KEY))).toBe(waiting);
    expect((await itemOf(t, ticket._id)).waiting).toBeUndefined();
    // A person's answer after it: the answer is the last word.
    later();
    const answer = await email(t, { to: toToken(token) }, { text: 'Try my other address' });
    expect(await rowOf()).toEqual({
      newAnswerAt: answer.receivedAt,
      repliedAt: null,
      bouncedAt: null,
    });
    expect(await t.run((ctx) => readCount(ctx, SUPPORT_WAITING_KEY))).toBe(waiting + 1);
  });

  test('the stamp only ever moves forward, and a ticket with no item yet is left for its refresh', async () => {
    const t = await world();
    const { ticket } = await opened(t);
    const before = await itemOf(t, ticket._id);
    await t.run((ctx) => touchTicketItem(ctx, ticket._id, before.lastActivityAt - MIN));
    expect(await itemOf(t, ticket._id)).toEqual(before);
    await t.run(async (ctx) => {
      for (const m of await ctx.db.query('inboxItemMembers').collect()) await ctx.db.delete(m._id);
      await touchTicketItem(ctx, ticket._id, Date.now() + MIN);
    });
    expect(await itemOf(t, ticket._id)).toEqual(before);
  });

  test('for any run of answers, replies, resolves and reopens, lastActivityAt never moves back, and the list reads the newest answer only once it follows the newest sent reply', async () => {
    vi.stubEnv('SUPPORT_FROM_EMAIL', 'Gli Support <support@skate.report>');
    const op = fc.constantFrom('token', 'chain', 'auto', 'bounce', 'reply', 'resolve', 'reopen');
    await fc.assert(
      fc.asyncProperty(fc.array(op, { minLength: 1, maxLength: 7 }), async (ops) => {
        vi.setSystemTime(NOW);
        answers.clear();
        const t = await world();
        const { ticket, token } = await opened(t);
        let last = (await itemOf(t, ticket._id)).lastActivityAt;
        let answeredAt: number | null = null;
        let writtenAt: number | null = null;
        for (const o of ops) {
          later(MIN);
          const status = (await ticketOf(t, ticket._id)).status;
          if (o === 'token') answeredAt = (await email(t, { to: toToken(token) })).receivedAt;
          else if (o === 'chain') {
            const row = await email(
              t,
              {},
              { headers: { 'in-reply-to': ticket.emailMessageId as string } },
            );
            answeredAt = row.receivedAt;
          } else if (o === 'auto') await email(t, { to: toToken(token) }, AUTO);
          else if (o === 'bounce') await email(t, { to: toToken(token) }, BOUNCE);
          else if (o === 'reply' && status !== 'resolved') {
            writtenAt = (await sentReply(t, ticket._id)).createdAt;
          } else if (o === 'resolve' && status !== 'resolved') {
            await admin(t).mutation(api.support.resolve, { ticketId: ticket._id });
          } else if (o === 'reopen' && status === 'resolved') {
            await admin(t).mutation(api.support.reopen, { ticketId: ticket._id });
          }
          const now = (await itemOf(t, ticket._id)).lastActivityAt;
          expect(now).toBeGreaterThanOrEqual(last);
          if (o === 'token' || o === 'chain')
            expect(now).toBeGreaterThanOrEqual(answeredAt as number);
          last = now;
          // Here an answer is filed as it arrives, so the two clocks agree.
          const back = answeredAt !== null && writtenAt !== null && writtenAt < answeredAt;
          const stored = await ticketOf(t, ticket._id);
          expect(newAnswerAtOf(stored)).toBe(back ? answeredAt : null);
          expect(repliedAtOf(stored)).toBe(writtenAt !== null && !back ? writtenAt : null);
        }
      }),
      { numRuns: 12 },
    );
  });
});
