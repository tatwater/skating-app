/**
 * **Email in, over any delivery sequence** (property): webhooks delivered, redelivered and
 * interleaved with the fetch, its failures and its watch, in any order. Whatever happens:
 *
 * - the ledger holds one row per email id, and the meter counted each id once;
 * - once the watch has had its time, no row is left `pending`, and no id was fetched more than three
 *   times;
 * - every ticket has exactly one opening message, its count is its inbound messages, and each of
 *   those is one ledger row that names it;
 * - each filed email id is one ticket or one message, never two — including when a thread is full
 *   and a person's email opens a ticket of its own (D440), which runs prove with the per-ticket
 *   total lowered to one or two, so five emails reach it; no ticket holds more than the total;
 * - a sender's tokenless mail files in the order it arrived: each filed one's message is written no
 *   earlier than the one before it from that sender.
 *
 * `fetch` is stubbed and the scheduler is driven by hand, as in `supportInbound.test.ts`; there is no
 * staff, so nothing is sent and the Resend meter counts received mail alone.
 */

import {
  INBOUND_FETCH_ATTEMPTS,
  INBOUND_PER_TICKET_TOTAL,
  INBOUND_RATE_LIMIT_DEADLINE_MS,
  INBOUND_RETRY_JITTER_MS,
  INBOUND_RETRY_MS,
  replyAddressFor,
} from '@skating/core';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import { Webhook } from 'standardwebhooks';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { internal } from './_generated/api';
import { RESEND_PROVIDER } from './lib/apiMeter';
import { arrivedBefore } from './lib/supportInbound';
import schema from './schema';

/** The per-ticket total the filing reads: the real one, or lowered so a short run fills a thread. */
const total = vi.hoisted(() => ({ lowered: null as number | null }));
vi.mock('@skating/core', async (importOriginal) => {
  const real = await importOriginal<typeof import('@skating/core')>();
  return {
    ...real,
    get INBOUND_PER_TICKET_TOTAL() {
      return total.lowered ?? real.INBOUND_PER_TICKET_TOTAL;
    },
  };
});

vi.mock('./lib/resendInbound', async (importOriginal) => {
  const real = await importOriginal<typeof import('./lib/resendInbound')>();
  return {
    ...real,
    fetchReceivedEmail: (emailId: string) =>
      real.fetchReceivedEmail(emailId, 're_test_placeholder', { sleep: async () => undefined }),
  };
});

const modules = import.meta.glob('./**/*.*s');
const NOW = Date.parse('2026-12-14T15:00:00Z');
const MIN = 60_000;
const SUPPORT = 'support+dev@skate.report';
const SECRET = `whsec_${btoa('a-32-byte-test-secret-for-mail!!')}`;
const RECEIVING = 'https://api.resend.com/emails/receiving/';

/** How the provider answers one email, call by call (the last repeats). */
type Behavior = 'ok' | 'bounce' | 'autoReply' | 'fail' | 'missing' | 'tooLarge';
const behaviors = new Map<string, Behavior[]>();
const fetchCount = new Map<string, number>();

function answer(id: string, from: string): Response {
  fetchCount.set(id, (fetchCount.get(id) ?? 0) + 1);
  const queue = behaviors.get(id) ?? ['missing'];
  const b = (queue.length > 1 ? queue.shift() : queue[0]) as Behavior;
  if (b === 'fail') return new Response('', { status: 500 });
  if (b === 'missing') return new Response('', { status: 404 });
  if (b === 'tooLarge') return new Response('', { headers: { 'content-length': '99999999' } });
  return Response.json({
    from,
    subject: 'Help',
    text: 'Words from a person.',
    message_id: `<${id}@x.test>`,
    // Resend's documented shape: the bare address at the top level, the `From` line in the headers.
    headers: {
      from,
      ...(b === 'bounce'
        ? { 'content-type': 'multipart/report' }
        : b === 'autoReply'
          ? { 'auto-submitted': 'auto-replied' }
          : {}),
    },
    authentication: { dmarc: 'pass' },
  });
}

const senders = ['sam@example.test', 'pat@example.test'];
const fromOf = new Map<string, string>();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(NOW);
  vi.stubEnv('RESEND_WEBHOOK_SECRET', SECRET);
  vi.stubEnv('SUPPORT_INBOUND_EMAIL', SUPPORT);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.startsWith(RECEIVING)) {
        const id = url.slice(RECEIVING.length).split('?')[0] as string;
        return answer(id, fromOf.get(id) ?? 'nobody');
      }
      throw new Error(`unexpected fetch: ${url}`);
    }),
  );
});

afterEach(() => {
  total.lowered = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

type Step =
  | { kind: 'deliver'; email: number; reply: boolean }
  | { kind: 'advance'; minutes: number };

const step: fc.Arbitrary<Step> = fc.oneof(
  fc.record({
    kind: fc.constant('deliver' as const),
    email: fc.integer({ min: 0, max: 4 }),
    reply: fc.boolean(),
  }),
  fc.record({ kind: fc.constant('advance' as const), minutes: fc.integer({ min: 0, max: 12 }) }),
);
const behavior = fc.array(
  fc.constantFrom<Behavior>('ok', 'ok', 'bounce', 'autoReply', 'fail', 'missing', 'tooLarge'),
  { minLength: 1, maxLength: 4 },
);

test('any sequence of deliveries, retries and fetch failures keeps the ledger, the meter and the threads whole', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(step, { minLength: 1, maxLength: 14 }),
      fc.array(behavior, { minLength: 5, maxLength: 5 }),
      fc.array(fc.integer({ min: 0, max: 1 }), { minLength: 5, maxLength: 5 }),
      fc.constantFrom<number | null>(null, 1, 2),
      async (steps, plans, who, lowered) => {
        total.lowered = lowered;
        vi.setSystemTime(NOW);
        behaviors.clear();
        fetchCount.clear();
        fromOf.clear();
        const t = convexTest(schema, modules);
        const done = new Set<string>();
        const ids = plans.map((_, i) => `e${i}-${Math.random().toString(36).slice(2)}`);
        plans.forEach((p, i) => {
          behaviors.set(ids[i] as string, [...p]);
          fromOf.set(ids[i] as string, senders[who[i] as number] as string);
        });

        const runDue = async (to: number) => {
          for (;;) {
            const all = (await t.run((ctx) =>
              ctx.db.system.query('_scheduled_functions').collect(),
            )) as { _id: string; name: string; scheduledTime: number; args: unknown[] }[];
            const due = all
              .filter((j) => !done.has(j._id) && j.scheduledTime <= to + 500)
              .sort((a, b) => a.scheduledTime - b.scheduledTime)[0];
            if (due === undefined) break;
            done.add(due._id);
            vi.setSystemTime(Math.max(due.scheduledTime, Date.now()));
            const args = due.args[0] as never;
            if (due.name === 'supportInbound:ingest') {
              await t.action(internal.supportInbound.ingest, args);
            } else if (due.name === 'supportInbound:watch') {
              await t.mutation(internal.supportInbound.watch, args);
            }
          }
          vi.setSystemTime(Math.max(to, Date.now()));
        };

        const delivered = new Set<string>();
        for (const s of steps) {
          if (s.kind === 'advance') {
            await runDue(Date.now() + s.minutes * MIN);
            continue;
          }
          const id = ids[s.email] as string;
          const first = (await t.run((ctx) => ctx.db.query('supportTickets').first())) ?? null;
          const to =
            s.reply && first?.threadToken
              ? [replyAddressFor(SUPPORT, first.threadToken)]
              : [SUPPORT];
          const body = JSON.stringify({
            type: 'email.received',
            data: { email_id: id, from: fromOf.get(id), to, message_id: `<${id}@x.test>` },
          });
          const at = new Date(Date.now());
          const msgId = `msg_${Math.random().toString(36).slice(2)}`;
          const res = await t.fetch('/resend-inbound', {
            method: 'POST',
            headers: {
              'svix-id': msgId,
              'svix-timestamp': String(Math.floor(at.getTime() / 1000)),
              'svix-signature': new Webhook(SECRET).sign(msgId, at, body),
            },
            body,
          });
          expect(res.status).toBe(200);
          delivered.add(id);
        }
        // Let every watch run out. An email waiting its turn behind its sender's older mail is held
        // at most to its deadline, and then gets its ordinary tries.
        await runDue(
          Date.now() +
            INBOUND_RATE_LIMIT_DEADLINE_MS +
            (INBOUND_FETCH_ATTEMPTS + 1) * (INBOUND_RETRY_MS + INBOUND_RETRY_JITTER_MS),
        );

        const { ledger, tickets, messages, meter } = await t.run(async (ctx) => ({
          ledger: await ctx.db.query('supportInbound').collect(),
          tickets: await ctx.db.query('supportTickets').collect(),
          messages: await ctx.db.query('supportMessages').collect(),
          meter: (await ctx.db.query('externalApiCalls').collect())
            .filter((r) => r.provider === RESEND_PROVIDER)
            .reduce((n, r) => n + r.calls, 0),
        }));
        expect(ledger.map((r) => r.emailId).sort()).toEqual([...delivered].sort());
        expect(meter).toBe(delivered.size);
        expect(ledger.filter((r) => r.outcome === 'pending')).toEqual([]);
        for (const n of fetchCount.values()) expect(n).toBeLessThanOrEqual(INBOUND_FETCH_ATTEMPTS);
        for (const ticket of tickets) {
          const own = messages.filter((m) => m.ticketId === ticket._id && m.kind === 'inbound');
          expect(own.filter((m) => m.opening === true)).toHaveLength(1);
          expect(ticket.inboundCount).toBe(own.length);
          const rows = ledger.filter(
            (r) =>
              r.ticketId === ticket._id && (r.outcome === 'ticket' || r.outcome === 'threaded'),
          );
          expect(rows).toHaveLength(own.length);
          expect(rows.filter((r) => r.outcome === 'ticket')).toHaveLength(1);
        }
        // One ticket or one message per filed email id, never two; no thread past its total.
        const filed = ledger.filter((r) => r.outcome === 'ticket' || r.outcome === 'threaded');
        expect(messages.filter((m) => m.kind === 'inbound')).toHaveLength(filed.length);
        expect(tickets).toHaveLength(filed.filter((r) => r.outcome === 'ticket').length);
        const cap = lowered ?? INBOUND_PER_TICKET_TOTAL;
        for (const ticket of tickets) expect(ticket.inboundCount).toBeLessThanOrEqual(cap);
        // Every filed row names a ticket that exists; no dropped row names one.
        for (const r of ledger) {
          if (r.outcome === 'dropped') expect(r.ticketId).toBeUndefined();
          else expect(tickets.some((x) => x._id === r.ticketId)).toBe(true);
        }
        // A sender's tokenless mail filed in arrival order: each one's message (found by the email's
        // own id; one too large to read carries none, and is left out) written no earlier than the
        // one before it from that sender.
        for (const sender of senders) {
          const filedAt = ledger
            .filter((r) => r.fromEmail === sender && r.token === undefined && r.ticketId)
            .sort((a, b) => (arrivedBefore(a, b) ? -1 : 1))
            .flatMap((r) => {
              const m = messages.find((x) => x.emailMessageId === `<${r.emailId}@x.test>`);
              return m === undefined ? [] : [m.createdAt];
            });
          expect(filedAt).toEqual([...filedAt].sort((a, b) => a - b));
        }
      },
    ),
    {
      numRuns: 40,
      // A thread filled for certain, besides whatever the runs reach: one email opens a ticket, two
      // answers by token from its sender and one from another reach a total of two — the second and
      // third open tickets of their own — and a bounce on the full thread is dropped.
      examples: [
        [
          [
            { kind: 'deliver', email: 0, reply: false },
            { kind: 'advance', minutes: 1 },
            { kind: 'deliver', email: 1, reply: true },
            { kind: 'advance', minutes: 1 },
            { kind: 'deliver', email: 2, reply: true },
            { kind: 'deliver', email: 3, reply: true },
            { kind: 'deliver', email: 4, reply: true },
          ],
          [['ok'], ['ok'], ['ok'], ['ok'], ['bounce']],
          [0, 0, 0, 1, 0],
          2,
        ],
        // A sender's order held for certain: their first email fails once, their second is fine
        // and arrives just after, so filed as it came the second would go first.
        [
          [
            { kind: 'deliver', email: 0, reply: false },
            { kind: 'deliver', email: 1, reply: false },
            { kind: 'advance', minutes: 12 },
          ],
          [['fail', 'ok'], ['ok'], ['ok'], ['ok'], ['ok']],
          [0, 0, 1, 1, 1],
          null,
        ],
      ],
    },
  );
});
