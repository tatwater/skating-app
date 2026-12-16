/**
 * **Every staff member reads and answers support** (B06): the founder's ruling of 2026-12-14 lowered
 * `inbox.support.read` and `inbox.support` from admin to moderator. A moderator reads the lane and a
 * ticket, notes it, replies (the reply sent once it settles), resolves and reopens it, each write
 * audited as the moderator's; a skater and a signed-out caller still get none of it.
 */

import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { SETTLE_MS } from './lib/notificationQueue';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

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

async function person(t: T, subject: string, role: 'member' | 'moderator' | 'admin' = 'member') {
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: `${subject} Test-Person`,
      username: subject,
      email: `${subject}@example.test`,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: PREFS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status: 'active' as const,
      createdAt: Date.now(),
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

async function world() {
  const t = harness();
  const mod = await person(t, 'mod', 'moderator');
  const skater = await person(t, 'skater');
  const ticketId = await skater.as.mutation(api.support.create, {
    category: 'feedback',
    body: 'I can’t find where to change my home lake.',
  });
  const rowsOn = (id: Id<'supportTickets'>) =>
    t.run((ctx) =>
      ctx.db
        .query('moderationActions')
        .withIndex('by_target', (q) => q.eq('targetType', 'supportTicket').eq('targetId', id))
        .collect(),
    );
  return { t, mod, skater, ticketId, rowsOn };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(new Date('2026-12-01T12:00:00Z'));
  // Placeholders only: no real key, no real address.
  vi.stubEnv('RESEND_API_KEY', 're_test_placeholder');
  vi.stubEnv('RESEND_FROM_EMAIL', 'Gli Updates <updates@example.test>');
  vi.stubEnv('SUPPORT_FROM_EMAIL', 'Gli Support <support@example.test>');
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ id: 'sent' }), { status: 200 })),
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('a moderator in the Support lane', () => {
  test('reads the lane, its tabs and a ticket by every ref', async () => {
    const { mod, ticketId } = await world();
    const lane = await mod.as.query(api.inbox.listPage, { lane: 'support' });
    expect(lane.rows.map((r) => r.kind)).toEqual(['ticket']);
    const tab = await mod.as.query(api.inbox.listPage, { lane: 'support', facet: 'feedback' });
    expect(tab.rows).toHaveLength(1);
    const read = await mod.as.query(api.inbox.item, { ref: `ticket:${ticketId}` });
    if (read.item?.kind !== 'ticket') throw new Error('not a ticket');
    expect(JSON.stringify(read.item.ticket)).toContain('change my home lake');
    // What the moderator may do is what the writes will let them do.
    expect(read.item.can).toMatchObject({ note: null, reply: null, resolve: null });
  });

  test('notes, replies, resolves and reopens, each audited as theirs', async () => {
    const { t, mod, ticketId, rowsOn } = await world();
    const note = await mod.as.mutation(api.support.addNote, {
      ticketId,
      body: 'Asked about Settings',
    });
    expect(note).toMatchObject({ ticketId, undoable: true });
    const reply = await mod.as.mutation(api.support.reply, {
      ticketId,
      body: 'It’s under Settings, then Home lake.',
    });
    expect(reply.status).toBe('settling');
    vi.advanceTimersByTime(SETTLE_MS + 1);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await t.run((ctx) => ctx.db.get(reply.messageId)))?.status).toBe('sent');
    await mod.as.mutation(api.support.resolve, { ticketId });
    expect((await t.run((ctx) => ctx.db.get(ticketId)))?.status).toBe('resolved');
    await mod.as.mutation(api.support.reopen, { ticketId });
    expect((await t.run((ctx) => ctx.db.get(ticketId)))?.status).toBe('open');
    const rows = await rowsOn(ticketId);
    expect(rows.map((r) => r.action).sort()).toEqual([
      'reopen_ticket',
      'resolve_ticket',
      'support_note',
      'support_reply',
    ]);
    expect(rows.every((r) => r.actorId === mod.id)).toBe(true);
  });
});

describe('below staff, nothing', () => {
  test('a skater is refused the lane, the ticket and every write', async () => {
    const { skater, ticketId } = await world();
    const refused = 'Requires moderator role';
    await expect(skater.as.query(api.inbox.listPage, { lane: 'support' })).rejects.toThrow(refused);
    await expect(skater.as.query(api.inbox.item, { ref: `ticket:${ticketId}` })).rejects.toThrow(
      refused,
    );
    await expect(skater.as.mutation(api.support.addNote, { ticketId, body: 'n' })).rejects.toThrow(
      refused,
    );
    await expect(skater.as.mutation(api.support.reply, { ticketId, body: 'r' })).rejects.toThrow(
      refused,
    );
    await expect(skater.as.mutation(api.support.resolve, { ticketId })).rejects.toThrow(refused);
    await expect(skater.as.mutation(api.support.reopen, { ticketId })).rejects.toThrow(refused);
  });

  test('a signed-out caller is refused the lane, the ticket and every write', async () => {
    const { t, ticketId } = await world();
    await expect(t.query(api.inbox.listPage, { lane: 'support' })).rejects.toThrow();
    await expect(t.query(api.inbox.item, { ref: `ticket:${ticketId}` })).rejects.toThrow();
    await expect(t.mutation(api.support.addNote, { ticketId, body: 'n' })).rejects.toThrow();
    await expect(t.mutation(api.support.reply, { ticketId, body: 'r' })).rejects.toThrow();
    await expect(t.mutation(api.support.resolve, { ticketId })).rejects.toThrow();
    await expect(t.mutation(api.support.reopen, { ticketId })).rejects.toThrow();
    // Nothing was written by any of them.
    const messages = await t.run((ctx) => ctx.db.query('supportMessages').collect());
    expect(messages).toEqual([]);
  });
});
