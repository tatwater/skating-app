/**
 * **The support queue's reads, at the scale email makes reachable** (B06): Keeping up's *now*, the
 * day's volume and resolution, and the daily depth read each ticket's Inbox item
 * (`lib/supportItems`), never the ticket.
 *
 * Pinned here:
 *
 * - **the answers are the ones the ticket reads gave** — each figure against the old read, kept
 *   below as the oracle, over tickets from every door (the app, email, the seed) in every state
 *   (waiting, in progress, resolved, reopened), Feedback included;
 * - **the reads fit a transaction with the queue long** — 1,100 tickets waiting at about 40 KB a
 *   row, heavier than any writer now makes one (`ROW_MAX.supportTicket`, 29,668 bytes, app or
 *   emailed alike: an emailed ticket's body is an opening excerpt, D440), where reading the tickets
 *   themselves is past Convex's 16 MiB — as it is at the row budget too, by arithmetic. The harness
 *   counts bytes read as the backend does (`vitest.config.ts`), and the old read is shown failing
 *   there;
 * - **the rows they read are small** — a support item with every field set, measured, under
 *   `ROW_MAX.supportItem`, and each link at its caps under a transaction's byte budget by arithmetic.
 *
 * Tickets are written as their writers write them: inserted and filed (`fileMember`, as
 * `support.create` does), resolved and reopened through the verbs' own implementations.
 */
import {
  HOUR_BUCKETS,
  histogram,
  hoursBetween,
  metricDay,
  metricDayStart,
  wasOpenDuring,
} from '@skating/core';
import { getDocumentSize } from 'convex/values';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import type { MutationCtx, QueryCtx } from './_generated/server';
import { ROLLUP_CAPS } from './analyticsRollup';
import { setBusyUntil } from './lib/dailyThrottle';
import { SUPPORT_CATEGORIES, type SupportCategory } from './lib/enums';
import { fileMember, ticketSource } from './lib/inboxItems';
import { ROW_MAX, TX_BUDGET, TX_READ_LIMIT } from './lib/readBudget';
import { SUPPORT_LANE_KEY } from './lib/supportDigest';
import { reopenTicketImpl, resolveTicketImpl } from './lib/supportWrites';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Friday 13 November 2026, 15:00 UTC. */
const NOW = Date.UTC(2026, 10, 13, 15);
const TODAY = metricDay(NOW);
const YESTERDAY = metricDay(NOW - DAY);

const NOTIF_PREFS = {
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

/**
 * About 40 KB of body: 13,000 characters of three bytes each — past the row budget a ticket is now
 * held to (`ROW_MAX.supportTicket`), so the reads are proven with room to spare.
 */
const HEAVY_BODY = '雪'.repeat(13_000);

/**
 * An admin, on a deployment whose Inbox has filed everything (its backfill done): Keeping up reads
 * the queue now only then, and says not recorded before.
 */
async function seedAdmin(t: T): Promise<Id<'profiles'>> {
  await t.run((ctx) =>
    ctx.db.insert('inboxJobRuns', {
      job: 'backfill',
      phase: 'done',
      cursor: null,
      done: true,
      startedAt: NOW - 400 * DAY,
      updatedAt: NOW - 400 * DAY,
    }),
  );
  return t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: 'adm',
      displayName: 'Adm Person',
      username: 'adm',
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIF_PREFS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role: 'admin' as const,
      status: 'active' as const,
      createdAt: NOW - 400 * DAY,
    }),
  );
}

/** Which door a ticket came in by: the app, email (no account named), or the dev seed. */
type Door = 'app' | 'email' | 'seed';

type TicketSpec = {
  door: Door;
  category: SupportCategory;
  createdAt: number;
  inProgress?: boolean;
  resolvedAt?: number;
  /** Reopened after its resolution (`resolvedAt` must be set). */
  reopenedAt?: number;
  /** Resolved again after its reopen (`reopenedAt` must be set). */
  resolvedAgainAt?: number;
  body?: string;
};

let seq = 0;
/** A ticket written as its writers write it: filed, then resolved and reopened by the verbs. */
async function fileTicket(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  spec: TicketSpec,
): Promise<Id<'supportTickets'>> {
  const n = seq++;
  const door =
    spec.door === 'email'
      ? {
          origin: 'email' as const,
          fromEmail: `sender${n}@example.com`,
          subject: 'Help',
          // An email has no topic picked (`EMAILED_TICKET_CATEGORY`).
          category: 'other' as const,
        }
      : {
          clerkUserId: spec.door === 'seed' ? `seed_inbox_person${n}` : `user_${n}`,
          category: spec.category,
        };
  const ticketId = await ctx.db.insert('supportTickets', {
    ...door,
    body: spec.body ?? 'help',
    status: spec.inProgress ? ('in_progress' as const) : ('open' as const),
    createdAt: spec.createdAt,
  });
  await fileMember(ctx, ticketSource(ticketId), { now: spec.createdAt });
  if (spec.resolvedAt !== undefined) {
    await resolveTicketImpl(ctx, actor, { ticketId, now: spec.resolvedAt });
    if (spec.reopenedAt !== undefined) {
      await reopenTicketImpl(ctx, actor, { ticketId, now: spec.reopenedAt });
      if (spec.resolvedAgainAt !== undefined) {
        await resolveTicketImpl(ctx, actor, { ticketId, now: spec.resolvedAgainAt });
      }
    }
  }
  return ticketId;
}

async function seedTickets(t: T, admin: Id<'profiles'>, specs: readonly TicketSpec[], batch = 100) {
  for (let i = 0; i < specs.length; i += batch) {
    await t.run(async (ctx) => {
      const actor = (await ctx.db.get(admin)) as Doc<'profiles'>;
      for (const spec of specs.slice(i, i + batch)) await fileTicket(ctx, actor, spec);
    });
  }
}

// ── The oracle: the reads as they were, over the tickets themselves ──────────────────────────────

/** Keeping up's support *now*, as it read the tickets (each waiting status to 1,000 and one past). */
async function oldKeepingUpNow(ctx: QueryCtx) {
  const waiting: Doc<'supportTickets'>[] = [];
  let capped = false;
  for (const status of ['open', 'in_progress'] as const) {
    const page = await ctx.db
      .query('supportTickets')
      .withIndex('by_status', (q) => q.eq('status', status))
      .take(1_001);
    capped ||= page.length > 1_000;
    waiting.push(...page);
  }
  return {
    open: capped ? null : waiting.length,
    oldestOpenedAt:
      capped || waiting.length === 0 ? null : Math.min(...waiting.map((t) => t.createdAt)),
  };
}

const countBy = (values: readonly string[]) => {
  const out: Record<string, number> = {};
  for (const v of values) out[v] = (out[v] ?? 0) + 1;
  return out;
};

/** A day's volume and resolution, as `rollupDaySupport` read the tickets. */
async function oldDaySupport(ctx: QueryCtx, date: string) {
  const from = metricDayStart(date);
  const to = from + DAY;
  const tickets = await ctx.db
    .query('supportTickets')
    .withIndex('by_created_at', (q) => q.gte('createdAt', from).lt('createdAt', to))
    .take(ROLLUP_CAPS.day);
  const resolved = await ctx.db
    .query('supportTickets')
    .withIndex('by_status_resolved_at', (q) =>
      q.eq('status', 'resolved').gte('resolvedAt', from).lt('resolvedAt', to),
    )
    .take(ROLLUP_CAPS.day);
  return {
    volume: { meta: countBy(tickets.map((t) => t.category)), scalar: tickets.length },
    resolution: histogram(
      resolved.map((t) => hoursBetween(t.createdAt, t.resolvedAt ?? t.createdAt)),
      HOUR_BUCKETS,
    ),
  };
}

/**
 * A ticket's open spans, from its own audit trail: filed, then each resolve and reopen in order.
 *
 * **Where the oracle differs from the old read, deliberately.** The old read took a ticket's span as
 * `[createdAt, resolvedAt)`; a reopen clears `resolvedAt`, so a ticket resolved before yesterday and
 * reopened today read as waiting since it was filed — yesterday included — and so did the item read
 * that replaced it, until the item kept its reopen. The tickets alone can't say better, so the oracle
 * reads what they did from their audit rows (`resolve_ticket`, `reopen_ticket`), which is the truth
 * the new read must match. For every ticket never reopened this is the old read exactly.
 */
async function openSpansOf(ctx: QueryCtx, t: Doc<'supportTickets'>) {
  const acts = (
    await ctx.db
      .query('moderationActions')
      .withIndex('by_target', (q) => q.eq('targetType', 'supportTicket').eq('targetId', t._id))
      .collect()
  )
    .filter((a) => a.action === 'resolve_ticket' || a.action === 'reopen_ticket')
    .sort((a, b) => a.createdAt - b.createdAt);
  const spans: { openedAt: number; closedAt?: number }[] = [];
  let openedAt: number | null = t.createdAt;
  for (const a of acts) {
    if (a.action === 'resolve_ticket' && openedAt !== null) {
      spans.push({ openedAt, closedAt: a.createdAt });
      openedAt = null;
    } else if (a.action === 'reopen_ticket' && openedAt === null) {
      openedAt = a.createdAt;
    }
  }
  if (openedAt !== null) spans.push({ openedAt });
  return spans;
}

/** Today's and yesterday's depth, as `rollupSupportQueue` read the tickets — and their audit trail. */
async function oldQueueDepth(ctx: QueryCtx, now: number) {
  const today = metricDayStart(metricDay(now));
  const yesterday = today - DAY;
  const candidates: Doc<'supportTickets'>[] = [];
  for (const status of ['open', 'in_progress'] as const) {
    candidates.push(
      ...(await ctx.db
        .query('supportTickets')
        .withIndex('by_status', (q) => q.eq('status', status))
        .take(ROLLUP_CAPS.day)),
    );
  }
  candidates.push(
    ...(await ctx.db
      .query('supportTickets')
      .withIndex('by_status_resolved_at', (q) =>
        q.eq('status', 'resolved').gte('resolvedAt', yesterday),
      )
      .take(ROLLUP_CAPS.day)),
  );
  const spans = new Map<string, { openedAt: number; closedAt?: number }[]>();
  for (const t of candidates) spans.set(t._id, await openSpansOf(ctx, t));
  const out: Record<string, { meta: Record<string, number>; scalar: number }> = {};
  for (const from of [yesterday, today]) {
    const open = candidates.filter((t) =>
      (spans.get(t._id) ?? []).some((span) => wasOpenDuring(span, from, from + DAY)),
    );
    out[metricDay(from)] = { meta: countBy(open.map((t) => t.category)), scalar: open.length };
  }
  return out;
}

// ── The new reads, as the deployment runs them ───────────────────────────────────────────────────

const snapshotOf = (t: T, metric: string, date: string) =>
  t.run((ctx) =>
    ctx.db
      .query('metricSnapshots')
      .withIndex('by_metric_date', (q) => q.eq('metric', metric).eq('date', date))
      .unique(),
  );

/** Every figure the changed reads produce, run as registered functions under the harness. */
async function newFigures(t: T) {
  for (const date of [YESTERDAY, TODAY]) {
    await t.mutation(internal.analyticsRollup.rollupLinkWork, {
      link: 'daySupport',
      date,
      now: NOW,
    });
  }
  await t.mutation(internal.analyticsRollup.rollupLinkWork, {
    link: 'supportQueue',
    date: TODAY,
    now: NOW,
  });
  const support = (await t.withIdentity({ subject: 'adm' }).query(api.metrics.keepingUp, {}))
    .keepingUp.support;
  const day = async (date: string) => {
    const volume = await snapshotOf(t, 'support_volume', date);
    const resolution = await snapshotOf(t, 'support_time_to_resolution_h', date);
    const depth = await snapshotOf(t, 'support_queue_depth', date);
    return {
      volume: { meta: volume?.meta, scalar: volume?.scalar },
      resolution: resolution?.buckets,
      depth: { meta: depth?.meta, scalar: depth?.scalar },
    };
  };
  return {
    now: { open: support?.open, oldestOpenedAt: support?.oldestOpenedAt },
    [YESTERDAY]: await day(YESTERDAY),
    [TODAY]: await day(TODAY),
  };
}

async function oldFigures(t: T) {
  return t.run(async (ctx) => {
    const depth = await oldQueueDepth(ctx, NOW);
    const day = async (date: string) => {
      const d = await oldDaySupport(ctx, date);
      return { volume: d.volume, resolution: d.resolution, depth: depth[date] };
    };
    return {
      now: await oldKeepingUpNow(ctx),
      [YESTERDAY]: await day(YESTERDAY),
      [TODAY]: await day(TODAY),
    };
  });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

describe('the answers are the ticket reads’ answers', () => {
  test('every door and every state, Feedback included', async () => {
    const t = harness();
    const admin = await seedAdmin(t);
    await seedTickets(t, admin, [
      // Waiting for days, from the app.
      { door: 'app', category: 'bug', createdAt: NOW - 3 * DAY },
      // Feedback filed this morning.
      { door: 'app', category: 'feedback', createdAt: NOW - 4 * HOUR },
      // Emailed today: one waiting, one answered and resolved.
      { door: 'email', category: 'other', createdAt: NOW - 2 * HOUR },
      { door: 'email', category: 'other', createdAt: NOW - 5 * HOUR, resolvedAt: NOW - HOUR },
      // A seeded appeal someone is on.
      { door: 'seed', category: 'account', createdAt: NOW - DAY, inProgress: true },
      // Filed and resolved yesterday.
      {
        door: 'app',
        category: 'safety',
        createdAt: NOW - DAY - 3 * HOUR,
        resolvedAt: NOW - DAY - HOUR,
      },
      // Resolved before yesterday began: in no figure of these two days.
      { door: 'app', category: 'bug', createdAt: NOW - 5 * DAY, resolvedAt: NOW - 4 * DAY },
      // Resolved yesterday, reopened today: waiting yesterday until its resolution, and today.
      {
        door: 'email',
        category: 'other',
        createdAt: NOW - 2 * DAY,
        resolvedAt: NOW - DAY,
        reopenedAt: NOW - 3 * HOUR,
      },
      // Resolved before yesterday began, reopened today: waiting today only — the one case where
      // the oracle no longer agrees with the old read, which counted it yesterday too.
      {
        door: 'app',
        category: 'bug',
        createdAt: NOW - 2 * DAY - 4 * HOUR,
        resolvedAt: NOW - 2 * DAY,
        reopenedAt: NOW - 2 * HOUR,
      },
    ]);
    const now = await newFigures(t);
    expect(now).toEqual(await oldFigures(t));
    // And the oracle's numbers, so it is pinned too.
    expect(now.now).toEqual({ open: 6, oldestOpenedAt: NOW - 3 * DAY });
    expect(now[TODAY]).toEqual({
      volume: { meta: { feedback: 1, other: 2 }, scalar: 3 },
      resolution: histogram([4], HOUR_BUCKETS),
      depth: { meta: { bug: 2, feedback: 1, other: 3, account: 1 }, scalar: 7 },
    });
    expect(now[YESTERDAY]).toEqual({
      volume: { meta: { account: 1, safety: 1 }, scalar: 2 },
      resolution: histogram([2], HOUR_BUCKETS),
      depth: { meta: { bug: 1, other: 1, account: 1, safety: 1 }, scalar: 4 },
    });
  });

  const spec = fc.record({
    door: fc.constantFrom<Door>('app', 'email', 'seed'),
    category: fc.constantFrom(...SUPPORT_CATEGORIES),
    // Filed within the last four days, to the minute.
    age: fc.integer({ min: 1, max: 4 * 24 * 60 }),
    state: fc.constantFrom('open', 'inProgress', 'resolved', 'reopened', 'resolvedAgain'),
    // Of the time since filing: when it was resolved, when it was reopened after, and resolved again.
    resolvedFrac: fc.double({ min: 0, max: 1, noNaN: true }),
    reopenedFrac: fc.double({ min: 0, max: 1, noNaN: true }),
    againFrac: fc.double({ min: 0, max: 1, noNaN: true }),
  });

  test('any queue: each figure is the one the tickets gave', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(spec, { maxLength: 10 }), async (raw) => {
        const t = harness();
        const admin = await seedAdmin(t);
        const specs = raw.map((r): TicketSpec => {
          const createdAt = NOW - r.age * MINUTE;
          const resolvedAt = createdAt + Math.floor((NOW - createdAt) * r.resolvedFrac);
          const reopenedAt = resolvedAt + Math.floor((NOW - resolvedAt) * r.reopenedFrac);
          const resolvedAgainAt = reopenedAt + Math.floor((NOW - reopenedAt) * r.againFrac);
          const reopened = r.state === 'reopened' || r.state === 'resolvedAgain';
          return {
            door: r.door,
            category: r.category,
            createdAt,
            ...(r.state === 'inProgress' ? { inProgress: true } : {}),
            ...(r.state === 'resolved' || reopened ? { resolvedAt } : {}),
            ...(reopened ? { reopenedAt } : {}),
            ...(r.state === 'resolvedAgain' ? { resolvedAgainAt } : {}),
          };
        });
        await seedTickets(t, admin, specs);
        expect(await newFigures(t)).toEqual(await oldFigures(t));
      }),
      {
        numRuns: 25,
        // Resolved before yesterday and reopened today, waiting or resolved again: the depth's case.
        examples: [
          [
            [
              {
                door: 'app',
                category: 'bug',
                age: 3 * 24 * 60,
                state: 'reopened',
                resolvedFrac: 0.1,
                reopenedFrac: 0.95,
                againFrac: 0,
              },
              {
                door: 'email',
                category: 'other',
                age: 3 * 24 * 60,
                state: 'resolvedAgain',
                resolvedFrac: 0.1,
                reopenedFrac: 0.95,
                againFrac: 0.5,
              },
            ],
          ],
        ],
      },
    );
  });

  test('an empty queue reads as empty: none waiting, no oldest', async () => {
    const t = harness();
    await seedAdmin(t);
    const figures = await newFigures(t);
    expect(figures).toEqual(await oldFigures(t));
    expect(figures.now).toEqual({ open: 0, oldestOpenedAt: null });
  });

  test('a day past its cap is marked partial, never written as the whole', async () => {
    const t = harness();
    const admin = await seedAdmin(t);
    const cap = ROLLUP_CAPS.day;
    ROLLUP_CAPS.day = 3;
    try {
      await seedTickets(t, admin, [
        { door: 'app', category: 'bug', createdAt: NOW - 4 * HOUR },
        { door: 'email', category: 'other', createdAt: NOW - 3 * HOUR },
        { door: 'app', category: 'feedback', createdAt: NOW - 2 * HOUR, resolvedAt: NOW - HOUR },
        { door: 'app', category: 'bug', createdAt: NOW - HOUR },
      ]);
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const day = await t.mutation(internal.analyticsRollup.rollupLinkWork, {
        link: 'daySupport',
        date: TODAY,
        now: NOW,
      });
      expect(day.capsHit).toBe(1);
      expect(day.partial).toEqual(['support_volume']);
      // The waiting first, then the resolved to what is left: three of the four.
      expect((await snapshotOf(t, 'support_volume', TODAY))?.scalar).toBe(3);
      const queue = await t.mutation(internal.analyticsRollup.rollupLinkWork, {
        link: 'supportQueue',
        date: TODAY,
        now: NOW,
      });
      expect(queue.capsHit).toBe(1);
      expect(queue.partial).toEqual(['support_queue_depth']);
    } finally {
      ROLLUP_CAPS.day = cap;
      vi.restoreAllMocks();
    }
  });
});

describe('the reads fit a transaction with 1,100 tickets waiting at about 40 KB each', () => {
  const WAITING = 1_100;
  const RESOLVED = 60;
  let t: T;

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    t = harness();
    const admin = await seedAdmin(t);
    // All filed today — the day's own reads at their worst too: two in three by email, a third from
    // the app; and some resolved today besides.
    const specs: TicketSpec[] = [];
    for (let i = 0; i < WAITING; i++) {
      specs.push({
        door: i % 3 === 2 ? 'app' : 'email',
        category: i % 3 === 2 ? 'bug' : 'other',
        createdAt: NOW - 10 * HOUR + i * 1_000,
        body: HEAVY_BODY,
      });
    }
    for (let i = 0; i < RESOLVED; i++) {
      specs.push({
        door: 'app',
        category: 'feedback',
        createdAt: NOW - 12 * HOUR + i * 1_000,
        resolvedAt: NOW - HOUR,
        body: HEAVY_BODY,
      });
    }
    await seedTickets(t, admin, specs, 50);
    vi.useRealTimers();
  }, 120_000);

  test('the tickets are as heavy as planned, and reading them is past Convex’s 16 MiB', async () => {
    const size = await t.run(async (ctx) => {
      const one = await ctx.db.query('supportTickets').first();
      return getDocumentSize(one as Doc<'supportTickets'>);
    });
    expect(size).toBeGreaterThan(39_000);
    expect(size).toBeLessThan(41_000);
    expect(size).toBeGreaterThan(ROW_MAX.supportTicket);
    // At the row budget itself, the same queue is still past Convex's 16 MiB for the old reads.
    expect(WAITING * ROW_MAX.supportTicket).toBeGreaterThan(TX_READ_LIMIT);
    // Keeping up's old read of the waiting tickets, under the harness's limits.
    await expect(t.run((ctx) => oldKeepingUpNow(ctx))).rejects.toThrow(/Read too much data/);
  });

  test('Keeping up: every ticket counted, the oldest named', async () => {
    const support = (await t.withIdentity({ subject: 'adm' }).query(api.metrics.keepingUp, {}))
      .keepingUp.support;
    expect(support?.open).toBe(WAITING);
    expect(support?.oldestOpenedAt).toBe(NOW - 10 * HOUR);
  });

  test('the day: its volume and its resolutions', async () => {
    await t.mutation(internal.analyticsRollup.rollupLinkWork, {
      link: 'daySupport',
      date: TODAY,
      now: NOW,
    });
    const fromApp = Math.floor(WAITING / 3);
    expect(await snapshotOf(t, 'support_volume', TODAY)).toMatchObject({
      scalar: WAITING + RESOLVED,
      meta: { other: WAITING - fromApp, bug: fromApp, feedback: RESOLVED },
    });
    const hours = Array.from({ length: RESOLVED }, (_, i) =>
      hoursBetween(NOW - 12 * HOUR + i * 1_000, NOW - HOUR),
    );
    expect((await snapshotOf(t, 'support_time_to_resolution_h', TODAY))?.buckets).toEqual(
      histogram(hours, HOUR_BUCKETS),
    );
  });

  test('the depth: every ticket open today', async () => {
    await t.mutation(internal.analyticsRollup.rollupLinkWork, {
      link: 'supportQueue',
      date: TODAY,
      now: NOW,
    });
    expect((await snapshotOf(t, 'support_queue_depth', TODAY))?.scalar).toBe(WAITING + RESOLVED);
  });
});

describe('the rows the reads take are small', () => {
  test('a support item with every field set is under its row bound', async () => {
    const t = harness();
    const admin = await seedAdmin(t);
    const item = await t.run(async (ctx) => {
      const actor = (await ctx.db.get(admin)) as Doc<'profiles'>;
      const id = await fileTicket(ctx, actor, {
        door: 'app',
        category: 'feedback',
        createdAt: NOW - HOUR,
        resolvedAt: NOW,
      });
      await ctx.db.patch(id, { userId: admin });
      await fileMember(ctx, ticketSource(id), { now: NOW });
      // Reopened and resolved again, so its reopen's fields are set too.
      await reopenTicketImpl(ctx, actor, { ticketId: id, now: NOW + 1 });
      await resolveTicketImpl(ctx, actor, { ticketId: id, now: NOW + 2 });
      return ctx.db
        .query('inboxItems')
        .withIndex('by_key', (q) => q.eq('key', `ticket:${id}`).eq('status', 'decided'))
        .unique();
    });
    expect(item?.decisionActionId).toBeDefined();
    expect(item?.decidedByUserId).toBe(admin);
    expect(item).toMatchObject({ reopenedAt: NOW + 1, priorDecidedAt: NOW, decidedAt: NOW + 2 });
    expect(getDocumentSize(item as Doc<'inboxItems'>)).toBeLessThanOrEqual(ROW_MAX.supportItem);
  });

  test('each link at its caps reads under a transaction’s byte budget', () => {
    // `daySupport`: the day's filed and its resolved, each to the day cap; `supportQueue`: the
    // waiting and the resolved since yesterday, likewise (`analyticsRollupRun.test.ts` counts them).
    const atCaps = 2 * ROLLUP_CAPS.day;
    expect(atCaps * ROW_MAX.supportItem).toBeLessThanOrEqual(TX_BUDGET);
    // The tickets themselves, at the same caps and the row budget (29,668 bytes), were past it many
    // times over: about 23 transactions' worth.
    expect(atCaps * ROW_MAX.supportTicket).toBeGreaterThan(20 * TX_BUDGET);
  });
});

describe('the lane’s hourly count reads tickets, bounded by its cap', () => {
  test('a window of 202 tickets at about 40 KB each closes inside a transaction', async () => {
    const t = harness();
    const admin = await seedAdmin(t);
    const from = NOW - HOUR;
    await seedTickets(
      t,
      admin,
      Array.from({ length: 202 }, (_, i) => ({
        door: 'email' as const,
        category: 'other' as const,
        createdAt: from + i * 1_000,
        body: HEAVY_BODY,
      })),
      50,
    );
    await t.run((ctx) => setBusyUntil(ctx, SUPPORT_LANE_KEY, NOW));
    const closed = await t.mutation(internal.operatorAlerts.closeSupportWindow, {
      until: NOW,
      from,
    });
    expect(closed).toBe('sent');
  });
});
