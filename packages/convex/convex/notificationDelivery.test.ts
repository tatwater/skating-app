import { SKATE_INVITE_PUSH } from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { aMinuteLater } from './clock.testing';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);

const NOTIF_PREFS = {
  activityDetected: true,
  bountyRequest: true,
  hazardConfirmation: true,
  bountyAnswered: true,
  reportRated: true,
  reportCommented: true,
  contentFlagResolved: true,
  favoriteReport: true,
  nearbyReportDigest: true,
  greatReportNearby: false,
  moderatorDecision: true,
  supportEmailReceived: false,
};

async function seedUser(
  t: ReturnType<typeof harness>,
  subject: string,
  over: { email?: string; channelPrefs?: { push: boolean; email: boolean } } = {},
) {
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIF_PREFS,
      ...(over.email !== undefined ? { email: over.email } : {}),
      ...(over.channelPrefs !== undefined ? { channelPrefs: over.channelPrefs } : {}),
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role: 'member' as const,
      status: 'active' as const,
      createdAt: Date.now(),
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

/** A delivered inbox row of a given type, straight into the table (the flush is tested elsewhere). */
async function seedNotification(
  t: ReturnType<typeof harness>,
  userId: Id<'profiles'>,
  type:
    | 'content_flag_resolved'
    | 'report_rated'
    | 'nearby_report_digest'
    | 'activity_detected'
    | 'moderator_decision',
  payload: Record<string, unknown>,
) {
  return t.run((ctx) =>
    ctx.db.insert('notifications', { userId, type, payload, createdAt: Date.now() }),
  );
}

interface FetchCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

/** A `fetch` stub answering by URL, recording every call with its parsed JSON body. */
function stubFetch(routes: Array<{ match: RegExp; body: unknown; ok?: boolean }>) {
  const calls: FetchCall[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      calls.push({
        url,
        method: init?.method ?? 'GET',
        headers: (init?.headers as Record<string, string>) ?? {},
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body,
      });
      const route = routes.find((r) => r.match.test(url));
      if (!route) throw new Error(`unstubbed fetch: ${url}`);
      return {
        ok: route.ok ?? true,
        status: route.ok === false ? 500 : 200,
        statusText: route.ok === false ? 'Internal Server Error' : 'OK',
        json: async () => (typeof route.body === 'function' ? route.body() : route.body),
      } as Response;
    }),
  );
  return calls;
}

beforeEach(() => {
  vi.stubEnv('RESEND_API_KEY', 're_test');
  vi.stubEnv('RESEND_FROM_EMAIL', 'Gli Updates <updates@example.test>');
  vi.stubEnv('WEB_APP_URL', 'https://app.example.test');
  vi.stubEnv('CONVEX_SITE_URL', 'https://example.convex.site');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const FLAG_PAYLOAD = {
  kind: 'flag_resolved',
  flagId: 'x',
  resolution: 'actioned',
  coalesceKey: 'k',
};

describe('pushTokens', () => {
  test('register is owner-scoped, idempotent per token, and re-homes a token to whoever is signed in', async () => {
    const t = harness();
    const a = await seedUser(t, 'a');
    const b = await seedUser(t, 'b');
    const token = 'ExponentPushToken[abc123]';
    const first = await a.as.mutation(api.pushTokens.register, { token, platform: 'android' });
    const again = await a.as.mutation(api.pushTokens.register, { token, platform: 'android' });
    expect(again).toBe(first);
    await expect(
      a.as.mutation(api.pushTokens.register, { token: 'not-a-token', platform: 'android' }),
    ).rejects.toThrow(/Expo push token/);

    // Same phone, different account: the row moves — and a device name given on this register
    // lands, while a later register without one leaves it in place rather than blanking it.
    await b.as.mutation(api.pushTokens.register, {
      token,
      platform: 'android',
      deviceName: 'Pixel',
    });
    let rows = await t.run((ctx) => ctx.db.query('pushTokens').collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ userId: b.id, deviceName: 'Pixel' });
    await b.as.mutation(api.pushTokens.register, { token, platform: 'android' });
    rows = await t.run((ctx) => ctx.db.query('pushTokens').collect());
    expect(rows[0]?.deviceName).toBe('Pixel');

    // Unregister is owner-only: a's attempt on b's row is a no-op.
    await a.as.mutation(api.pushTokens.unregister, { token });
    expect(await t.run((ctx) => ctx.db.query('pushTokens').collect())).toHaveLength(1);
    await b.as.mutation(api.pushTokens.unregister, { token });
    expect(await t.run((ctx) => ctx.db.query('pushTokens').collect())).toHaveLength(0);
  });

  test('release needs no session: the token is the credential, and a stranger holding one can only silence that phone', async () => {
    const t = harness();
    const a = await seedUser(t, 'a');
    const token = 'ExponentPushToken[abc123]';
    await a.as.mutation(api.pushTokens.register, { token, platform: 'android' });

    // Signed out — the case it exists for: Clerk's session is gone before a queued unregister lands.
    await t.mutation(api.pushTokens.release, { token });
    expect(await t.run((ctx) => ctx.db.query('pushTokens').collect())).toHaveLength(0);

    // Not a token, or a token nobody registered: nothing happens and nothing throws, so a retried
    // release from an old launch can never fail a sign-out.
    await t.mutation(api.pushTokens.release, { token: 'not-a-token' });
    await t.mutation(api.pushTokens.release, { token: 'ExponentPushToken[never-registered]' });
  });
});

describe('notificationDelivery', () => {
  test('the flush hands its inserts to deliverBatch', async () => {
    const t = harness();
    const me = await seedUser(t, 'me');
    await t.run(async (ctx) => {
      const flagId = await ctx.db.insert('contentFlags', {
        flaggerId: me.id,
        targetType: 'report',
        targetId: 'r',
        reason: 'spam',
        status: 'actioned',
        origin: 'user',
        createdAt: Date.now(),
      });
      await ctx.db.insert('notificationQueue', {
        userId: me.id,
        kind: 'flag_resolved',
        type: 'content_flag_resolved',
        coalesceKey: `${me.id}:f:flag_resolved`,
        count: 1,
        flushAfter: Date.now() - 1,
        createdAt: Date.now() - 1,
        trigger: { kind: 'flag_resolved', flagId, resolution: 'actioned' },
      });
    });
    await t.mutation(internal.notifications.flushNotificationQueue, {});
    const scheduled = await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect());
    expect(scheduled.some((f) => f.name.includes('notificationDelivery'))).toBe(true);
  });

  test('a watch skate’s invitation goes under its category, naming the skate; any other skate’s does not', async () => {
    const t = harness();
    const me = await seedUser(t, 'me');
    await me.as.mutation(api.pushTokens.register, {
      token: 'ExponentPushToken[phone]',
      platform: 'android',
    });
    const watch = await seedNotification(t, me.id, 'activity_detected', {
      kind: 'activity',
      activityId: 'skate-1',
      startTime: Date.now() - 3 * 60 * 60 * 1000,
      endTime: Date.now() - 60 * 60 * 1000,
      credit: 'Garmin fēnix 8',
      coalesceKey: 'k1',
    });
    const phone = await seedNotification(t, me.id, 'activity_detected', {
      kind: 'activity',
      activityId: 'skate-2',
      startTime: Date.now() - 3 * 60 * 60 * 1000,
      coalesceKey: 'k2',
    });
    const calls = stubFetch([
      {
        match: /exp\.host.*push\/send/,
        body: () => ({
          data: [
            { status: 'ok', id: 't1' },
            { status: 'ok', id: 't2' },
          ],
        }),
      },
    ]);
    await t.action(internal.notificationDelivery.deliverBatch, { notificationIds: [watch, phone] });
    const messages = calls.find((c) => /push\/send/.test(c.url))?.body as {
      body?: string;
      categoryId?: string;
      data: { target: unknown; url?: string };
    }[];
    expect(messages).toHaveLength(2);
    const [invite, recorded] = messages;
    expect(invite?.categoryId).toBe(SKATE_INVITE_PUSH.categoryId);
    expect(invite?.data.target).toEqual({ kind: 'unreported_skates', activityId: 'skate-1' });
    expect(invite?.data.url).toBe('https://app.example.test/latest?postSkate=skate-1');
    expect(invite?.body).toMatch(/^[A-Z][a-z]+, \d.* [AP]M · Garmin fēnix 8$/);
    expect(recorded?.categoryId).toBeUndefined();
    expect(recorded?.data.target).toEqual({ kind: 'unreported_skates' });
  });

  test('pushes to every live token, emails the eligible type with an unsubscribe link, stamps both', async () => {
    const t = harness();
    const me = await seedUser(t, 'me', { email: 'me@example.test' });
    const phone = 'ExponentPushToken[phone]';
    const tablet = 'ExponentPushToken[tablet]';
    const dead = 'ExponentPushToken[dead]';
    await me.as.mutation(api.pushTokens.register, { token: phone, platform: 'android' });
    await me.as.mutation(api.pushTokens.register, { token: tablet, platform: 'ios' });
    await me.as.mutation(api.pushTokens.register, { token: dead, platform: 'android' });
    const flag = await seedNotification(t, me.id, 'content_flag_resolved', FLAG_PAYLOAD);
    // A thumb is push-and-inbox only — never an email.
    const thumb = await seedNotification(t, me.id, 'report_rated', {
      kind: 'thumb',
      targetType: 'report',
      targetId: 'r',
      actorIds: [],
      count: 1,
      coalesceKey: 'k2',
    });

    const calls = stubFetch([
      {
        match: /exp\.host.*push\/send/,
        body: () => ({
          data: [
            { status: 'ok', id: 't1' },
            { status: 'ok', id: 't2' },
            { status: 'error', message: 'gone', details: { error: 'DeviceNotRegistered' } },
            { status: 'ok', id: 't4' },
            { status: 'ok', id: 't5' },
            { status: 'error', message: 'gone', details: { error: 'DeviceNotRegistered' } },
          ],
        }),
      },
      { match: /api\.resend\.com/, body: { id: 'email-1' } },
    ]);

    // A token registered since the send is never turned off.
    aMinuteLater();
    const result = await t.action(internal.notificationDelivery.deliverBatch, {
      notificationIds: [flag, thumb],
    });
    expect(result).toMatchObject({
      rows: 2,
      pushMessages: 6,
      pushed: 2,
      emailed: 1,
      deadTokens: 1,
    });

    const push = calls.find((c) => /push\/send/.test(c.url));
    const messages = push?.body as {
      to: string;
      title: string;
      collapseId: string;
      data: unknown;
    }[];
    expect(messages).toHaveLength(6);
    expect(messages.map((m) => m.to).sort()).toEqual(
      [dead, dead, phone, phone, tablet, tablet].sort(),
    );
    expect(messages[0]?.title).toMatch(/moderator reviewed/);
    expect(messages.every((m) => m.collapseId.length <= 64)).toBe(true);

    const mail = calls.find((c) => /resend/.test(c.url));
    const sent = mail?.body as {
      to: string;
      subject: string;
      html: string;
      headers: Record<string, string>;
    };
    expect(sent.to).toBe('me@example.test');
    expect(sent.subject).toMatch(/moderator reviewed/);
    expect(sent.headers['List-Unsubscribe']).toMatch(/example\.convex\.site\/unsubscribe\?u=.*&t=/);
    expect(sent.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    expect(sent.html).toContain('/unsubscribe?u=');
    expect(calls.filter((c) => /resend/.test(c.url))).toHaveLength(1); // the thumb was not emailed

    const rows = await t.run((ctx) => ctx.db.query('notifications').collect());
    expect(rows.find((r) => r._id === flag)).toMatchObject({
      pushedAt: expect.any(Number),
      emailedAt: expect.any(Number),
    });
    const thumbRow = rows.find((r) => r._id === thumb);
    expect(thumbRow?.pushedAt).toEqual(expect.any(Number));
    expect(thumbRow?.emailedAt).toBeUndefined();
    const tokens = await t.run((ctx) => ctx.db.query('pushTokens').collect());
    expect(tokens.find((k) => k.token === dead)?.disabledAt).toEqual(expect.any(Number));
    expect(tokens.filter((k) => k.disabledAt === undefined)).toHaveLength(2);

    // The receipt check is scheduled for the ok tickets, and running twice sends nothing twice.
    const scheduled = await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect());
    expect(scheduled.some((f) => f.name.includes('checkPushReceipts'))).toBe(true);
    const again = await t.action(internal.notificationDelivery.deliverBatch, {
      notificationIds: [flag, thumb],
    });
    expect(again).toMatchObject({ pushMessages: 0, pushed: 0, emailed: 0 });
  });

  test('a moderator’s decision is pushed and emailed in core’s words, its note escaped, its tap the lake (D285)', async () => {
    const t = harness();
    const me = await seedUser(t, 'me', { email: 'me@example.test' });
    await me.as.mutation(api.pushTokens.register, {
      token: 'ExponentPushToken[phone]',
      platform: 'android',
    });
    const lake = (await t.run((ctx) =>
      ctx.db.insert('waterBodies', {
        name: 'Lake Morey',
        searchText: 'Lake Morey',
        type: 'lakePond',
        source: 'osm',
        dedupStatus: 'clean',
        polygon: {
          type: 'Polygon',
          coordinates: [
            [
              [0, 0],
              [0, 1],
              [1, 1],
              [0, 0],
            ],
          ],
        },
        centroid: { lat: 0.5, lng: 0.5 },
        bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
        createdAt: Date.now(),
      } as never),
    )) as Id<'waterBodies'>;
    const decision = await seedNotification(t, me.id, 'moderator_decision', {
      kind: 'request_decided',
      about: 'name_bay',
      outcome: 'declined',
      waterBodyId: lake,
      note: 'Already on the map as <Long Bay>',
      coalesceKey: 'k-decision',
    });
    const calls = stubFetch([
      { match: /exp\.host.*push\/send/, body: () => ({ data: [{ status: 'ok', id: 't1' }] }) },
      { match: /api\.resend\.com/, body: { id: 'email-1' } },
    ]);
    const result = await t.action(internal.notificationDelivery.deliverBatch, {
      notificationIds: [decision],
    });
    expect(result).toMatchObject({ rows: 1, pushed: 1, emailed: 1 });
    const messages = calls.find((c) => /push\/send/.test(c.url))?.body as
      | { title: string; body?: string; data: { target: unknown; url?: string } }[]
      | undefined;
    const message = messages?.[0];
    expect(message?.title).toBe('Your request to name a bay on Lake Morey was declined');
    expect(message?.body).toBe('Already on the map as <Long Bay>');
    expect(message?.data.target).toEqual({ kind: 'water', id: lake });
    const sent = calls.find((c) => /resend/.test(c.url))?.body as { subject: string; html: string };
    expect(sent.subject).toBe('Your request to name a bay on Lake Morey was declined');
    expect(sent.html).toContain('Already on the map as &lt;Long Bay&gt;');
    expect(sent.html).not.toContain('<Long Bay>');
  });

  test.each([
    ['us', '1.5″', '4 cm'],
    ['metric', '4 cm', '1.5″'],
  ] as const)(
    'a push and an email are in the units of the person they go to: %s',
    async (units, says, other) => {
      const t = harness();
      const me = await seedUser(t, 'me', { email: 'me@example.test' });
      await me.as.mutation(api.profiles.setUnits, { units });
      await me.as.mutation(api.pushTokens.register, {
        token: 'ExponentPushToken[phone]',
        platform: 'android',
      });
      const author = await seedUser(t, 'author');
      const lake = await t.run(async (ctx) => {
        const lake = await ctx.db.insert('waterBodies', {
          name: 'Loon Pond',
          searchText: 'Loon Pond',
          type: 'lakePond',
          source: 'osm',
          dedupStatus: 'clean',
          polygon: {
            type: 'Polygon',
            coordinates: [
              [
                [0, 0],
                [0, 1],
                [1, 1],
                [0, 0],
              ],
            ],
          },
          centroid: { lat: 0.5, lng: 0.5 },
          bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
          createdAt: Date.now(),
        } as never);
        return lake as Id<'waterBodies'>;
      });
      const reportId = await author.as.mutation(api.reports.create, {
        waterBodyId: lake,
        skateEndTime: Date.now() - 1000,
        iceTypes: ['black_ice'],
        surfaceTags: ['glass'],
        skateQuality: 'great',
        suitability: 'experienced_only',
        iceThickness: { readings: [{ method: 'measured', valueCm: 3.81 }] },
      });
      const thin = await t.run((ctx) =>
        ctx.db.insert('notifications', {
          userId: me.id,
          type: 'thin_ice_report',
          payload: { waterBodyId: lake, reportId, count: 1 },
          createdAt: Date.now(),
        }),
      );
      const digest = await seedNotification(t, me.id, 'nearby_report_digest', {
        bodies: [{ waterBodyId: lake, reportId, reportIds: [reportId], count: 1 }],
        totalCount: 1,
      });
      const calls = stubFetch([
        { match: /exp\.host.*push\/send/, body: () => ({ data: [{ status: 'ok', id: 't1' }] }) },
        { match: /api\.resend\.com/, body: { id: 'email-1' } },
      ]);
      await t.action(internal.notificationDelivery.deliverBatch, {
        notificationIds: [thin, digest],
      });
      const sent = calls.find((c) => /push\/send/.test(c.url))?.body as { title: string }[];
      expect(sent.map((message) => message.title)).toContain(
        `Thin ice reported on Loon Pond: ${says}`,
      );
      const mail = calls
        .filter((c) => /resend/.test(c.url))
        .map((c) => c.body as { html: string; text: string })
        .find((m) => m.html.includes('Loon Pond'));
      for (const part of [mail?.html, mail?.text]) {
        expect(part).toContain(`Thin ice: ${says}`);
        expect(part).not.toContain(other);
      }
    },
  );

  test('channel switches and a dead unsubscribe path: off means nothing goes out', async () => {
    const t = harness();
    const me = await seedUser(t, 'me', {
      email: 'me@example.test',
      channelPrefs: { push: false, email: false },
    });
    await me.as.mutation(api.pushTokens.register, {
      token: 'ExponentPushToken[p]',
      platform: 'ios',
    });
    const flag = await seedNotification(t, me.id, 'content_flag_resolved', FLAG_PAYLOAD);
    const calls = stubFetch([]);
    const result = await t.action(internal.notificationDelivery.deliverBatch, {
      notificationIds: [flag],
    });
    expect(result).toMatchObject({ pushMessages: 0, emailed: 0 });
    expect(calls).toHaveLength(0);

    // Flip email back on through the setting, then off again through the unsubscribe secret.
    await me.as.mutation(api.profiles.setChannelPrefs, { email: true });
    expect((await me.as.query(api.profiles.current, {}))?.channelPrefs).toEqual({
      push: false,
      email: true,
    });
    const secret = await t.mutation(internal.notificationDelivery.ensureUnsubscribeSecret, {
      userId: me.id,
    });
    expect(secret).toMatch(/^[0-9a-f]{48}$/);
    expect(
      await t.mutation(internal.profiles.unsubscribeEmailBySecret, {
        userId: me.id,
        secret: 'nope',
      }),
    ).toBe(false);
    expect(
      await t.mutation(internal.profiles.unsubscribeEmailBySecret, {
        userId: me.id,
        secret: secret ?? '',
      }),
    ).toBe(true);
    expect((await me.as.query(api.profiles.current, {}))?.channelPrefs).toEqual({
      push: false,
      email: false,
    });
  });

  test('the unsubscribe route: GET asks and changes nothing, POST does it', async () => {
    const t = harness();
    const me = await seedUser(t, 'me', { email: 'me@example.test' });
    const secret = await t.mutation(internal.notificationDelivery.ensureUnsubscribeSecret, {
      userId: me.id,
    });
    const link = `/unsubscribe?u=${me.id}&t=${secret}`;
    // A link scanner following the footer URL must not unsubscribe anyone.
    const page = await t.fetch(link);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('<form method="post">');
    expect((await me.as.query(api.profiles.current, {}))?.channelPrefs?.email).not.toBe(false);

    // A wrong secret is a 200 no-op either way, and a browser is told the link didn't work.
    const bad = await t.fetch(`/unsubscribe?u=${me.id}&t=wrong`, {
      method: 'POST',
      headers: { Accept: 'text/html' },
    });
    expect(bad.status).toBe(200);
    expect(await bad.text()).toContain('didn’t work');
    expect((await me.as.query(api.profiles.current, {}))?.channelPrefs?.email).not.toBe(false);

    // The mail client's RFC 8058 one-click POST: bare 200, channel off.
    const good = await t.fetch(link, { method: 'POST' });
    expect(good.status).toBe(200);
    expect(await good.text()).toBe('');
    expect((await me.as.query(api.profiles.current, {}))?.channelPrefs?.email).toBe(false);

    // The confirm page's own button: a browser POST with the right secret is told it worked.
    await me.as.mutation(api.profiles.setChannelPrefs, { email: true });
    const browser = await t.fetch(link, { method: 'POST', headers: { Accept: 'text/html' } });
    expect(browser.status).toBe(200);
    expect(await browser.text()).toContain('You’re unsubscribed');
    expect((await me.as.query(api.profiles.current, {}))?.channelPrefs?.email).toBe(false);
  });

  test('a ticket error that is ours, not the device’s, stamps nothing and disables nothing', async () => {
    // `InvalidCredentials` is what a missing FCM key looks like. The row must stay unstamped so a
    // later batch can try again once the key exists, and the token must survive — the phone is fine.
    const t = harness();
    const me = await seedUser(t, 'me');
    await me.as.mutation(api.pushTokens.register, {
      token: 'ExponentPushToken[p]',
      platform: 'android',
    });
    const flag = await seedNotification(t, me.id, 'content_flag_resolved', FLAG_PAYLOAD);
    stubFetch([
      {
        match: /push\/send/,
        body: {
          data: [
            {
              status: 'error',
              message: 'no FCM key for ExponentPushToken[p]',
              details: { error: 'InvalidCredentials' },
            },
          ],
        },
      },
    ]);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const result = await t.action(internal.notificationDelivery.deliverBatch, {
      notificationIds: [flag],
    });
    expect(result).toMatchObject({ pushMessages: 1, pushed: 0, deadTokens: 0 });
    // Logged by its class, never by Expo's message, which can name the token (the push's `to`).
    const logged = warn.mock.calls.map((c) => c.map(String).join(' '));
    expect(logged).toContain('Expo push ticket error: InvalidCredentials');
    for (const l of logged) expect(l).not.toContain('ExponentPushToken');
    warn.mockRestore();
    expect((await t.run((ctx) => ctx.db.get(flag)))?.pushedAt).toBeUndefined();
    const tokens = await t.run((ctx) => ctx.db.query('pushTokens').collect());
    expect(tokens[0]?.disabledAt).toBeUndefined();
    // No ok ticket ⇒ nothing to check receipts for.
    const scheduled = await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect());
    expect(scheduled.some((f) => f.name.includes('checkPushReceipts'))).toBe(false);
  });

  test('one row whose sentence cannot compose costs that row’s push, not the batch', async () => {
    // A stored zone the runtime no longer knows (`setTimezone` validated it against an older ICU)
    // makes `Intl` throw while formatting the skate time. The activity row loses its push; the flag
    // row beside it goes out untouched, and the batch reports honestly. The email tells time in a
    // zone the runtime knows (`hudMail.recipientZone`), so both rows' emails still go.
    const t = harness();
    const me = await seedUser(t, 'me', { email: 'me@example.test' });
    await t.run((ctx) => ctx.db.patch(me.id, { timezone: 'Not/AZone' }));
    await me.as.mutation(api.pushTokens.register, {
      token: 'ExponentPushToken[p]',
      platform: 'android',
    });
    const flag = await seedNotification(t, me.id, 'content_flag_resolved', FLAG_PAYLOAD);
    const skate = await seedNotification(t, me.id, 'activity_detected', {
      kind: 'activity',
      activityId: 'a',
      startTime: Date.UTC(2026, 0, 10, 19, 0),
      coalesceKey: 'k3',
    });
    const calls = stubFetch([
      { match: /push\/send/, body: { data: [{ status: 'ok', id: 't1' }] } },
      { match: /api\.resend\.com/, body: { id: 'email-1' } },
    ]);
    const result = await t.action(internal.notificationDelivery.deliverBatch, {
      notificationIds: [flag, skate],
    });
    expect(result).toMatchObject({ rows: 2, pushMessages: 1, pushed: 1, emailed: 2 });
    const messages = calls.find((c) => /push\/send/.test(c.url))?.body as
      | { title: string }[]
      | undefined;
    expect(messages?.[0]?.title).toMatch(/moderator reviewed/);
    const subjects = calls
      .filter((c) => /resend/.test(c.url))
      .map((c) => (c.body as { subject: string }).subject);
    expect(subjects).toContain('You recorded a skate. Add a report?');
    const rows = await t.run((ctx) => ctx.db.query('notifications').collect());
    expect(rows.find((r) => r._id === flag)).toMatchObject({
      pushedAt: expect.any(Number),
      emailedAt: expect.any(Number),
    });
    const skateRow = rows.find((r) => r._id === skate);
    expect(skateRow?.pushedAt).toBeUndefined();
    expect(skateRow?.emailedAt).toEqual(expect.any(Number));
  });

  test('without WEB_APP_URL a push carries its target but no link', async () => {
    const t = harness();
    vi.stubEnv('WEB_APP_URL', '');
    const me = await seedUser(t, 'me');
    await me.as.mutation(api.pushTokens.register, {
      token: 'ExponentPushToken[p]',
      platform: 'android',
    });
    const flag = await seedNotification(t, me.id, 'content_flag_resolved', FLAG_PAYLOAD);
    const calls = stubFetch([
      { match: /push\/send/, body: { data: [{ status: 'ok', id: 't1' }] } },
    ]);
    await t.action(internal.notificationDelivery.deliverBatch, { notificationIds: [flag] });
    const messages = calls.find((c) => /push\/send/.test(c.url))?.body as
      | { data: { url?: string; target: unknown } }[]
      | undefined;
    expect(messages?.[0]?.data.url).toBeUndefined();
    expect(messages?.[0]?.data).toHaveProperty('target');
  });

  test('a receipt error other than a dead device is logged and forgotten', async () => {
    const t = harness();
    const me = await seedUser(t, 'me');
    const tokenId = await me.as.mutation(api.pushTokens.register, {
      token: 'ExponentPushToken[p]',
      platform: 'ios',
    });
    stubFetch([
      {
        match: /getReceipts/,
        body: {
          data: {
            t1: {
              status: 'error',
              message: 'APNs hiccup for ExponentPushToken[p]',
              details: { error: 'MessageRateExceeded' },
            },
          },
        },
      },
    ]);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const result = await t.action(internal.notificationDelivery.checkPushReceipts, {
      tickets: [{ id: 't1', tokenId: tokenId as Id<'pushTokens'> }],
      sentAt: Date.now() + 1,
    });
    expect(result).toEqual({ checked: 1, errors: 1, deadTokens: 0 });
    const logged = warn.mock.calls.map((c) => c.map(String).join(' '));
    expect(logged).toContain('Expo push receipt error: MessageRateExceeded');
    for (const l of logged) expect(l).not.toContain('ExponentPushToken');
    warn.mockRestore();
    expect(
      (await t.run((ctx) => ctx.db.get(tokenId as Id<'pushTokens'>)))?.disabledAt,
    ).toBeUndefined();
  });

  test('a recipient who departed between the flush and the send gets nothing, and a ghost is never re-cached', async () => {
    const t = harness();
    const me = await seedUser(t, 'me');
    await me.as.mutation(api.pushTokens.register, {
      token: 'ExponentPushToken[p]',
      platform: 'android',
    });
    const flag = await seedNotification(t, me.id, 'content_flag_resolved', FLAG_PAYLOAD);
    await t.run((ctx) => ctx.db.patch(me.id, { deletionRequestedAt: Date.now() }));
    const calls = stubFetch([]);
    const result = await t.action(internal.notificationDelivery.deliverBatch, {
      notificationIds: [flag],
    });
    expect(result).toMatchObject({ rows: 0, pushMessages: 0, emailed: 0 });
    expect(calls).toHaveLength(0);
    // The two writers of the mirror refuse a ghost outright.
    expect(
      await t.mutation(internal.notificationDelivery.ensureUnsubscribeSecret, { userId: me.id }),
    ).toBeNull();
    await t.mutation(internal.notificationDelivery.cacheEmail, {
      userId: me.id,
      email: 'ghost@example.test',
    });
    expect((await t.run((ctx) => ctx.db.get(me.id)))?.email).toBeUndefined();
  });

  test('a missing email mirror falls back to one Clerk lookup and caches it', async () => {
    const t = harness();
    const me = await seedUser(t, 'me'); // no email on the profile
    const flag = await seedNotification(t, me.id, 'content_flag_resolved', FLAG_PAYLOAD);
    vi.stubEnv('CLERK_SECRET_KEY', 'sk_test');
    const calls = stubFetch([
      {
        match: /api\.clerk\.com\/v1\/users\/me/,
        body: {
          primary_email_address_id: 'e2',
          email_addresses: [
            { id: 'e1', email_address: 'work@example.test' },
            { id: 'e2', email_address: 'home@example.test' },
          ],
        },
      },
      { match: /api\.resend\.com/, body: { id: 'email-1' } },
    ]);
    const result = await t.action(internal.notificationDelivery.deliverBatch, {
      notificationIds: [flag],
    });
    expect(result).toMatchObject({ emailed: 1 });
    const mail = calls.find((c) => /resend/.test(c.url));
    expect((mail?.body as { to: string } | undefined)?.to).toBe('home@example.test');
    expect((await t.run((ctx) => ctx.db.get(me.id)))?.email).toBe('home@example.test');
  });

  test('the receipt pass disables a token Expo reports dead — unless the device re-registered since', async () => {
    const t = harness();
    const me = await seedUser(t, 'me');
    const tokenId = await me.as.mutation(api.pushTokens.register, {
      token: 'ExponentPushToken[p]',
      platform: 'ios',
    });
    stubFetch([
      {
        match: /getReceipts/,
        body: {
          data: {
            t1: { status: 'error', message: 'gone', details: { error: 'DeviceNotRegistered' } },
          },
        },
      },
    ]);
    const tickets = [
      { id: 't1', tokenId: tokenId as Id<'pushTokens'> },
      { id: 't2', tokenId: tokenId as Id<'pushTokens'> },
    ];
    // The send predates the registration above: the app has spoken since, and the receipt is stale.
    const stale = await t.action(internal.notificationDelivery.checkPushReceipts, {
      tickets,
      sentAt: Date.now() - 60_000,
    });
    expect(stale).toEqual({ checked: 2, errors: 1, deadTokens: 1 });
    expect(
      (await t.run((ctx) => ctx.db.get(tokenId as Id<'pushTokens'>)))?.disabledAt,
    ).toBeUndefined();

    // A send after the last registration: the receipt is the newer word.
    const result = await t.action(internal.notificationDelivery.checkPushReceipts, {
      tickets,
      sentAt: Date.now() + 1,
    });
    expect(result).toEqual({ checked: 2, errors: 1, deadTokens: 1 });
    expect((await t.run((ctx) => ctx.db.get(tokenId as Id<'pushTokens'>)))?.disabledAt).toEqual(
      expect.any(Number),
    );
  });
});
