/**
 * **The Feedback button's tickets** (B06): a `feedback` ticket files through `support.create` like any
 * other — the same identity gate, the same five an hour shared with every category, the same Inbox
 * item — and lands in the Support lane's own *Feedback* tab. It holds its own 2,000-character cap;
 * the page and the screen it was sent from ride in `context`, each held to its shape. The refusals a
 * person can act on are coded, with the words the client's toast shows.
 */

import {
  INBOX_FACETS,
  MAX_FEEDBACK_LENGTH,
  MAX_SUPPORT_BODY_LENGTH,
  MAX_SUPPORT_CONTEXT_LABEL_LENGTH,
  MAX_SUPPORT_ROUTE_LENGTH,
  MAX_SUPPORT_SENTRY_EVENT_ID_LENGTH,
  SUPPORT_REFUSAL_MESSAGES,
} from '@skating/core';
import { ConvexError, getDocumentSize } from 'convex/values';
import { convexTest } from 'convex-test';
import { describe, expect, test } from 'vitest';
import { api } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { SUPPORT_CATEGORIES } from './lib/enums';
import { ROW_MAX } from './lib/readBudget';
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

/** The refusal a promise rejects with, as a client reads it: a coded `ConvexError`'s data. */
async function refusal(promise: Promise<unknown>): Promise<{ code?: string; message?: string }> {
  const err = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(ConvexError);
  return (err as ConvexError<{ code?: string; message?: string }>).data;
}

const tickets = (t: T) => t.run((ctx) => ctx.db.query('supportTickets').collect());

describe('a Feedback ticket files and shows in the Feedback tab', () => {
  test('filed through create, it is a Support item faceted `feedback`, listed and counted there', async () => {
    const t = harness();
    const skater = await person(t, 'skater');
    const staff = await person(t, 'staff', 'admin');
    const ticketId = await skater.as.mutation(api.support.create, {
      category: 'feedback',
      body: 'The map legend is hard to find.',
      context: { platform: 'web', appVersion: 'web', route: '/map', viewport: '1280x720' },
    });
    const ticket = await t.run((ctx) => ctx.db.get(ticketId));
    expect(ticket).toMatchObject({
      category: 'feedback',
      status: 'open',
      body: 'The map legend is hard to find.',
      context: { platform: 'web', appVersion: 'web', route: '/map', viewport: '1280x720' },
    });
    const item = await t.run(async (ctx) => {
      const m = await ctx.db
        .query('inboxItemMembers')
        .withIndex('by_source', (q) =>
          q.eq('sourceTable', 'supportTickets').eq('sourceId', ticketId),
        )
        .first();
      return m ? ctx.db.get(m.itemId) : null;
    });
    expect(item).toMatchObject({ lane: 'support', facet: 'feedback', kind: 'ticket' });

    const tab = await staff.as.query(api.inbox.listPage, { lane: 'support', facet: 'feedback' });
    expect(tab.rows).toHaveLength(1);
    expect(tab.rows[0]).toMatchObject({ kind: 'ticket', category: 'feedback' });
    // Another tab of the lane doesn't carry it.
    const bugs = await staff.as.query(api.inbox.listPage, { lane: 'support', facet: 'bug' });
    expect(bugs.rows).toEqual([]);
    const lanes = await staff.as.query(api.inbox.lanes, { dayStart: Date.now() - 3_600_000 });
    expect(lanes.lanes.find((l) => l.lane === 'support')?.facets).toMatchObject({
      all: 1,
      feedback: 1,
      bug: 0,
    });
  });

  test('every category is a tab of the Support lane, and every tab but All a category', () => {
    expect([...INBOX_FACETS.support].filter((f) => f !== 'all').sort()).toEqual(
      [...SUPPORT_CATEGORIES].sort(),
    );
  });

  test('an anonymous caller is refused, and nothing is filed', async () => {
    const t = harness();
    await expect(
      t.mutation(api.support.create, { category: 'feedback', body: 'Hello there' }),
    ).rejects.toThrow('Sign in to contact support');
    expect(await tickets(t)).toEqual([]);
  });
});

describe('five an hour, every category together', () => {
  test('Feedback counts against the cap the other categories fill, and the reverse', async () => {
    const t = harness();
    const skater = await person(t, 'skater');
    for (const category of ['bug', 'account', 'feedback', 'other', 'feedback'] as const) {
      await skater.as.mutation(api.support.create, { category, body: `About ${category}` });
    }
    // The sixth is refused whatever its category: coded, in the plan's words.
    for (const category of ['feedback', 'bug'] as const) {
      expect(
        await refusal(skater.as.mutation(api.support.create, { category, body: 'One more' })),
      ).toEqual({
        code: 'support_rate_limited',
        message: 'You’ve sent a few already — give us a bit to catch up.',
      });
    }
    expect(await tickets(t)).toHaveLength(5);
    expect(SUPPORT_REFUSAL_MESSAGES.support_rate_limited).toBe(
      'You’ve sent a few already — give us a bit to catch up.',
    );
  });

  test('four of anything leaves room for a fifth Feedback', async () => {
    const t = harness();
    const skater = await person(t, 'skater');
    for (let i = 0; i < 4; i++) {
      await skater.as.mutation(api.support.create, { category: 'bug', body: `Bug ${i}` });
    }
    await expect(
      skater.as.mutation(api.support.create, { category: 'feedback', body: 'Last one' }),
    ).resolves.toBeTruthy();
  });
});

describe('the page and the screen it was sent from', () => {
  test('each is stored as sent; either may be left out', async () => {
    const t = harness();
    const skater = await person(t, 'skater');
    const longest = `/${'a'.repeat(MAX_SUPPORT_ROUTE_LENGTH - 1)}`;
    const a = await skater.as.mutation(api.support.create, {
      category: 'feedback',
      body: 'One',
      context: { route: longest, viewport: '99999x99999' },
    });
    const b = await skater.as.mutation(api.support.create, {
      category: 'feedback',
      body: 'Two',
      context: { route: '/' },
    });
    const c = await skater.as.mutation(api.support.create, {
      category: 'bug',
      body: 'Three',
      context: { viewport: '390x844' },
    });
    const ctxOf = async (id: Id<'supportTickets'>) =>
      (await t.run((ctx) => ctx.db.get(id)))?.context;
    expect(await ctxOf(a)).toEqual({ route: longest, viewport: '99999x99999' });
    expect(await ctxOf(b)).toEqual({ route: '/' });
    expect(await ctxOf(c)).toEqual({ viewport: '390x844' });
  });

  test('a page that is not a bare pathname, or a screen that is not WxH, is refused; nothing filed', async () => {
    const t = harness();
    const skater = await person(t, 'skater');
    const bad: Array<{ route?: string; viewport?: string }> = [
      { route: '' },
      { route: 'map' },
      { route: 'https://skate.report/map' },
      { route: '/map?lake=round-pond' },
      { route: '/map#legend' },
      { route: `/${'a'.repeat(MAX_SUPPORT_ROUTE_LENGTH)}` },
      { viewport: '' },
      { viewport: '1280' },
      { viewport: '1280X720' },
      { viewport: '1280 x 720' },
      { viewport: '-1x720' },
      { viewport: '12.5x720' },
      { viewport: '123456x12345' },
      { route: '/map', viewport: 'wide' },
    ];
    for (const context of bad) {
      expect(
        await refusal(
          skater.as.mutation(api.support.create, { category: 'feedback', body: 'Hi', context }),
        ),
        JSON.stringify(context),
      ).toEqual({ code: 'context_invalid', message: SUPPORT_REFUSAL_MESSAGES.context_invalid });
    }
    expect(await tickets(t)).toEqual([]);
  });

  test('a field the row doesn’t store is refused by the validator', async () => {
    const t = harness();
    const skater = await person(t, 'skater');
    await expect(
      skater.as.mutation(api.support.create, {
        category: 'feedback',
        body: 'Hi',
        // @ts-expect-error — not a context field: the strict object refuses it.
        context: { route: '/', where: { lat: 0, lng: 0 } },
      }),
    ).rejects.toThrow();
    expect(await tickets(t)).toEqual([]);
  });
});

describe('Feedback’s own cap', () => {
  test('2,000 characters land, 2,001 are refused in a person’s words; trimmed first', async () => {
    const t = harness();
    const skater = await person(t, 'skater');
    await skater.as.mutation(api.support.create, {
      category: 'feedback',
      body: `  ${'x'.repeat(MAX_FEEDBACK_LENGTH)}  `,
    });
    const over = await refusal(
      skater.as.mutation(api.support.create, {
        category: 'feedback',
        body: 'x'.repeat(MAX_FEEDBACK_LENGTH + 1),
      }),
    );
    expect(over).toEqual({
      code: 'feedback_too_long',
      message: 'That’s a bit long — could you trim it to 2,000 characters?',
    });
    const stored = await tickets(t);
    expect(stored).toHaveLength(1);
    expect(stored[0]?.body).toHaveLength(MAX_FEEDBACK_LENGTH);
  });

  test('the stricter cap is Feedback’s alone: another category holds the body’s 5,000', async () => {
    const t = harness();
    const skater = await person(t, 'skater');
    await expect(
      skater.as.mutation(api.support.create, {
        category: 'bug',
        body: 'x'.repeat(MAX_FEEDBACK_LENGTH + 1),
      }),
    ).resolves.toBeTruthy();
    await expect(
      skater.as.mutation(api.support.create, {
        category: 'other',
        body: 'x'.repeat(MAX_SUPPORT_BODY_LENGTH),
      }),
    ).resolves.toBeTruthy();
    // Past it, coded, in a person's words, as Feedback's own cap is.
    expect(
      await refusal(
        skater.as.mutation(api.support.create, {
          category: 'other',
          body: 'x'.repeat(MAX_SUPPORT_BODY_LENGTH + 1),
        }),
      ),
    ).toEqual({
      code: 'support_too_long',
      message: 'That’s a bit long — could you trim it to 5,000 characters?',
    });
    // An empty Feedback is refused as any empty ticket is.
    await expect(
      skater.as.mutation(api.support.create, { category: 'feedback', body: '   ' }),
    ).rejects.toThrow('Please describe the issue');
    expect(await tickets(t)).toHaveLength(2);
  });
});

describe('the app version, platform, device model and Sentry event id, each capped', () => {
  const caps = [
    ['appVersion', MAX_SUPPORT_CONTEXT_LABEL_LENGTH],
    ['platform', MAX_SUPPORT_CONTEXT_LABEL_LENGTH],
    ['deviceModel', MAX_SUPPORT_CONTEXT_LABEL_LENGTH],
    ['sentryEventId', MAX_SUPPORT_SENTRY_EVENT_ID_LENGTH],
  ] as const;

  test('what the clients send today lands as sent', async () => {
    const t = harness();
    const skater = await person(t, 'skater');
    const sent = {
      platform: 'android',
      appVersion: '1.4.2',
      deviceModel: 'Pixel 8',
      sentryEventId: crypto.randomUUID().replaceAll('-', ''),
    };
    const id = await skater.as.mutation(api.support.create, {
      category: 'bug',
      body: 'It froze',
      context: sent,
    });
    expect((await t.run((ctx) => ctx.db.get(id)))?.context).toEqual(sent);
  });

  for (const [field, cap] of caps) {
    test(`${field}: ${cap} characters land, ${cap + 1} are refused, and nothing is filed`, async () => {
      const t = harness();
      const skater = await person(t, 'skater');
      const at = await skater.as.mutation(api.support.create, {
        category: 'feedback',
        body: 'At the cap',
        context: { [field]: 'v'.repeat(cap) },
      });
      expect((await t.run((ctx) => ctx.db.get(at)))?.context?.[field]).toHaveLength(cap);
      expect(
        await refusal(
          skater.as.mutation(api.support.create, {
            category: 'feedback',
            body: 'Past the cap',
            context: { [field]: 'v'.repeat(cap + 1) },
          }),
        ),
      ).toEqual({ code: 'context_invalid', message: SUPPORT_REFUSAL_MESSAGES.context_invalid });
      expect(await tickets(t)).toHaveLength(1);
    });
  }

  test('a ticket with every field at its cap weighs within the row budget its reads charge', async () => {
    const t = harness();
    const skater = await person(t, 'skater');
    // `€` is one UTF-16 unit and three bytes in UTF-8: the heaviest a character counted by length gets.
    const heavy = (n: number) => '€'.repeat(n);
    const id = await skater.as.mutation(api.support.create, {
      category: 'other',
      body: heavy(MAX_SUPPORT_BODY_LENGTH),
      context: {
        route: `/${heavy(MAX_SUPPORT_ROUTE_LENGTH - 1)}`,
        viewport: '99999x99999',
        appVersion: heavy(MAX_SUPPORT_CONTEXT_LABEL_LENGTH),
        platform: heavy(MAX_SUPPORT_CONTEXT_LABEL_LENGTH),
        deviceModel: heavy(MAX_SUPPORT_CONTEXT_LABEL_LENGTH),
        sentryEventId: heavy(MAX_SUPPORT_SENTRY_EVENT_ID_LENGTH),
      },
    });
    const row = await t.run((ctx) => ctx.db.get(id));
    expect(row).not.toBeNull();
    expect(getDocumentSize(row as NonNullable<typeof row>)).toBeLessThanOrEqual(
      ROW_MAX.supportTicket,
    );
  });
});
