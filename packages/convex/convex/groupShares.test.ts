/**
 * **Sharing a post to the skating groups** (B08-3b; D451, D456, D457, D459, D460): the sheet's "Post and share"
 * and the post's own share, the ten-minute window (cancel, an edit that goes out, a flag or a hide
 * that stops it), the day's three, the switch, the dev allowlist, the send (sender, reply-to, one
 * email per group, the send log, the stored map), the watch, and what a deletion takes with it.
 *
 * No test reaches a provider: `fetch` is stubbed (Resend's send and Clerk's user read only). The
 * rasterizer is stubbed here (`groupShareMap.test.ts` proves the real one on the real drawing). The
 * scheduler is driven by hand ({@link runDue}), each job at its time.
 */

import { GROUP_SHARE_WINDOW_MS, groupShareDayOf } from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { DEV_HOST } from './lib/deployment';
import {
  GROUP_SHARE_SEND_LIMIT_MS,
  GROUP_SHARE_WATCH_MS,
  SHARE_REFUSAL_WORDS,
} from './lib/groupShares';
import schema from './schema';

vi.mock('@resvg/resvg-wasm', () => ({
  initWasm: async () => {},
  Resvg: class {
    render() {
      return { asPng: () => new Uint8Array([0x89, 0x50, 0x4e, 0x47]) };
    }
  },
}));
vi.mock('node:module', () => ({ createRequire: () => ({ resolve: () => '/wasm' }) }));
vi.mock('node:fs', () => ({ readFileSync: () => new Uint8Array() }));

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const NOW = Date.parse('2026-12-16T17:00:00Z');
const MIN = 60_000;
const EPS = 500;
const MEMBER = 'gli@post.skate.report';
const WEB = 'https://skate.report';
const NH = 'nhnordicskating@googlegroups.com';
const NH_TEST = 'gli-test-nh@googlegroups.com';
const VT = 'vtnordicskating@googlegroups.com';

type Sent = {
  from: string;
  to: string | string[];
  subject: string;
  reply_to?: string;
  html: string;
  text: string;
};
const sent: Sent[] = [];
let resendStatus = 200;
let clerkVerified: Record<string, boolean> = {};
const logged: string[] = [];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  sent.length = 0;
  logged.length = 0;
  resendStatus = 200;
  clerkVerified = {};
  vi.stubEnv('GROUP_MEMBER_EMAIL', MEMBER);
  vi.stubEnv('RESEND_API_KEY', 're_test_placeholder');
  vi.stubEnv('RESEND_FROM_EMAIL', 'notify@example.test');
  vi.stubEnv('WEB_APP_URL', WEB);
  vi.stubEnv('CLERK_SECRET_KEY', 'sk_test_fake');
  vi.stubEnv('CONVEX_CLOUD_URL', 'https://prod-example.convex.cloud');
  for (const level of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(' '));
    });
  }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url === 'https://api.resend.com/emails') {
        if (resendStatus !== 200) return new Response('{}', { status: resendStatus });
        sent.push(JSON.parse(String(init?.body)) as Sent);
        return new Response('{"id":"re_1"}', { status: 200 });
      }
      if (url.startsWith('https://api.clerk.com/v1/users/')) {
        return Response.json({
          primary_email_address_id: 'e1',
          email_addresses: Object.entries(clerkVerified).map(([address, ok], i) => ({
            id: `e${i + 1}`,
            email_address: address,
            verification: { status: ok ? 'verified' : 'unverified' },
          })),
        });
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
    if (due.name === 'groupShareSend:send') await t.action(internal.groupShareSend.send, args);
    else if (due.name === 'groupShares:watch') await t.mutation(internal.groupShares.watch, args);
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

async function person(
  t: T,
  subject: string,
  extra: { role?: 'member' | 'moderator' | 'admin'; email?: string; displayName?: string } = {},
) {
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: extra.displayName ?? subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: PREFS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role: extra.role ?? 'member',
      status: 'active' as const,
      createdAt: NOW - 100 * 86_400_000,
      ...(extra.email ? { email: extra.email, emailKey: extra.email } : {}),
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

/** An oval lake around Mascoma, in `states`. */
function lakeRow(name: string, states: string[]) {
  const ring: number[][] = [];
  for (let i = 0; i < 40; i++) {
    const a = (i / 40) * Math.PI * 2;
    ring.push([-72.15 + 0.05 * Math.cos(a), 43.62 + 0.02 * Math.sin(a)]);
  }
  ring.push(ring[0] as number[]);
  return {
    source: 'osm' as const,
    name,
    searchText: name,
    type: 'lakePond' as const,
    polygon: { type: 'Polygon' as const, coordinates: [ring] },
    bbox: { minLat: 43.6, minLng: -72.2, maxLat: 43.64, maxLng: -72.1 },
    centroid: { lat: 43.62, lng: -72.15 },
    dedupStatus: 'clean' as const,
    states,
    createdAt: NOW,
  };
}

async function world() {
  const t = harness();
  const pat = await person(t, 'clerk_pat', {
    email: 'pat@example.test',
    displayName: 'Pat Lacasse',
  });
  const mascoma = await t.run((ctx) =>
    ctx.db.insert('waterBodies', lakeRow('Mascoma Lake', ['NH'])),
  );
  const crystal = await t.run((ctx) =>
    ctx.db.insert('waterBodies', lakeRow('Crystal Lake', ['NH'])),
  );
  const george = await t.run((ctx) => ctx.db.insert('waterBodies', lakeRow('Lake George', ['NY'])));
  const group = (name: string, address: string, states: string[], test = false) =>
    t.run((ctx) =>
      ctx.db.insert('skatingGroups', { name, address, states, test, active: true, updatedAt: NOW }),
    );
  const nh = await group('NHNordicSkating', NH, ['NH']);
  const nhTest = await group('Gli test (NH)', NH_TEST, ['NH', 'VT'], true);
  await group('VTNordicSkating', VT, ['VT']);
  return { t, pat, mascoma, crystal, george, nh, nhTest };
}

type World = Awaited<ReturnType<typeof world>>;

const REPORT = { suitability: 'experienced_only' as const, surfaceTags: ['glass' as const] };

async function post(
  w: World,
  opts: { share?: boolean; bodies?: Id<'waterBodies'>[]; title?: string; key?: string } = {},
) {
  const bodies = opts.bodies ?? [w.mascoma];
  return await w.pat.as.mutation(api.posts.create, {
    ...(opts.title !== undefined ? { title: opts.title } : {}),
    ...(opts.key !== undefined ? { idempotencyKey: opts.key } : {}),
    reports: bodies.map((waterBodyId, i) => ({
      ...REPORT,
      waterBodyId,
      skateEndTime: NOW - (bodies.length - i) * 60 * MIN,
      skateStartTime: NOW - (bodies.length - i) * 60 * MIN - 30 * MIN,
      skateQuality: 'good' as const,
      photoIds: [],
    })),
    ...(opts.share ? { shareToGroups: true } : {}),
  });
}

const shares = (t: T) => t.run((ctx) => ctx.db.query('groupShares').collect());
const sentLog = (t: T) => t.run((ctx) => ctx.db.query('sentEmails').collect());

// ── Post and share ──────────────────────────────────────────────────────────────────────────────

describe('post and share', () => {
  test('the post opens waiting; ten minutes on, the whole post goes to its group', async () => {
    const w = await world();
    const created = await post(w, {
      share: true,
      title: 'First real day',
      bodies: [w.mascoma, w.crystal],
    });
    expect(created).toMatchObject({ share: { kind: 'started' } });
    const sendAfter =
      'share' in created && created.share?.kind === 'started' ? created.share.sendAfter : 0;
    expect(sendAfter - NOW).toBeGreaterThanOrEqual(GROUP_SHARE_WINDOW_MS);
    expect(sendAfter - NOW).toBeLessThan(GROUP_SHARE_WINDOW_MS + 1_000);
    const [row] = await shares(w.t);
    expect(row).toMatchObject({ status: 'waiting', authorId: w.pat.id, day: groupShareDayOf(NOW) });
    const view = await w.pat.as.query(api.groupShares.forPost, { postId: created.postId });
    expect(view?.share).toMatchObject({ status: 'waiting', cancelable: true });
    expect(view?.lakes).toBe(2);
    expect(view?.offer).toMatchObject({
      left: 2,
      states: ['NH'],
      replyTo: 'pat@example.test',
      allowed: true,
    });
    expect(view?.offer?.groups.map((g) => g.name)).toEqual(['NHNordicSkating']);

    // Nothing goes before the window ends.
    await runDue(w.t, NOW + GROUP_SHARE_WINDOW_MS - MIN);
    expect(sent).toHaveLength(0);
    await runDue(w.t, NOW + GROUP_SHARE_WINDOW_MS + GROUP_SHARE_WATCH_MS + MIN);
    expect(sent).toHaveLength(1);
    const [mail] = sent;
    expect([mail?.to].flat()).toEqual([NH]);
    expect(mail?.from).toBe(`"Pat Lacasse via Gli" <${MEMBER}>`);
    expect(mail?.reply_to).toBe('pat@example.test');
    expect(mail?.subject).toBe('Mascoma Lake and Crystal Lake · First real day');
    expect(mail?.html).toContain('See Pat’s report on Mascoma Lake');
    expect(mail?.html).toContain('See Pat’s report on Crystal Lake');
    expect(mail?.text).toContain(`${WEB}/report/`);
    expect(mail?.text).not.toMatch(/Comment on/);
    // Skate order: Mascoma was skated first.
    expect(mail?.text.indexOf('01 · MASCOMA LAKE')).toBeGreaterThan(-1);

    const [done] = await shares(w.t);
    expect(done).toMatchObject({ status: 'sent', groupIds: [w.nh], replyTo: 'pat@example.test' });
    // Each report's put-in is shown, so each has a map, stored once and kept on the share.
    expect(done?.maps).toHaveLength(2);
    for (const map of done?.maps ?? []) {
      expect(await w.t.run((ctx) => ctx.storage.getUrl(map.storageId))).not.toBeNull();
    }
    const log = await sentLog(w.t);
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ kind: 'groupPost', profileId: w.pat.id, outcome: 'accepted' });
    const after = await w.pat.as.query(api.groupShares.forPost, { postId: created.postId });
    expect(after?.share).toMatchObject({
      status: 'sent',
      groupNames: ['NHNordicSkating'],
      cancelable: false,
      replyTo: expect.stringContaining('@'),
    });
    expect(after?.share).not.toHaveProperty('unsure');
    // Logs carry outcomes only.
    expect(logged.join('\n')).not.toMatch(/@|Pat|Mascoma/);
  });

  test('a share refused at the post keeps the post, with words for the toast', async () => {
    const w = await world();
    const created = await post(w, { share: true, bodies: [w.george] });
    expect(created).toMatchObject({
      share: { kind: 'refused', message: SHARE_REFUSAL_WORDS.noGroups },
    });
    expect(await w.t.run((ctx) => ctx.db.get(created.postId))).not.toBeNull();
    expect(await shares(w.t)).toHaveLength(0);
    expect(
      await w.pat.as.query(api.groupShares.sheetOffer, { waterBodyIds: [w.george] }),
    ).toBeNull();
    expect(await w.pat.as.query(api.groupShares.forPost, { postId: created.postId })).toBeNull();
  });

  test('a retried "Post and share" (its ack lost) answers with the share its first try started', async () => {
    const w = await world();
    const first = await post(w, { share: true, key: 'k-retry' });
    const again = await post(w, { share: true, key: 'k-retry' });
    expect(again.postId).toBe(first.postId);
    expect(again).toMatchObject({ share: { kind: 'started' } });
    expect(await shares(w.t)).toHaveLength(1);
  });

  test('without the box ticked, nothing is shared', async () => {
    const w = await world();
    const created = await post(w);
    expect(created).not.toHaveProperty('share');
    expect(await shares(w.t)).toHaveLength(0);
  });

  test('a post with no reply address known here asks Clerk, and with none fails as noAddress', async () => {
    const w = await world();
    await w.t.run((ctx) => ctx.db.patch(w.pat.id, { email: undefined, emailKey: undefined }));
    await post(w, { share: true });
    await runDue(w.t, NOW + 30 * MIN);
    expect(sent).toHaveLength(0);
    expect((await shares(w.t))[0]).toMatchObject({ status: 'failed', failedWhy: 'noAddress' });
  });
});

// ── The window ──────────────────────────────────────────────────────────────────────────────────

describe('the window', () => {
  test('canceled inside it, nothing goes and the slot comes back', async () => {
    const w = await world();
    const { postId } = await post(w, { share: true });
    vi.setSystemTime(NOW + 5 * MIN);
    await w.pat.as.mutation(api.groupShares.cancel, { postId });
    expect((await shares(w.t))[0]).toMatchObject({ status: 'canceled', canceledAt: NOW + 5 * MIN });
    await runDue(w.t, NOW + 30 * MIN);
    expect(sent).toHaveLength(0);
    const view = await w.pat.as.query(api.groupShares.forPost, { postId });
    expect(view?.offer?.left).toBe(3);
    // And it can be shared again.
    await w.pat.as.mutation(api.groupShares.share, { postId });
    expect((await shares(w.t)).filter((s) => s.status === 'waiting')).toHaveLength(1);
  });

  test('a cancel with nothing waiting, on another’s post, or after the claim is refused', async () => {
    const w = await world();
    const { postId } = await post(w, { share: true });
    const sam = await person(w.t, 'clerk_sam');
    await expect(sam.as.mutation(api.groupShares.cancel, { postId })).rejects.toThrow(
      'Post not found',
    );
    await expect(sam.as.mutation(api.groupShares.share, { postId })).rejects.toThrow(
      SHARE_REFUSAL_WORDS.notYours,
    );
    await w.t.run(async (ctx) => {
      const [row] = await ctx.db.query('groupShares').collect();
      if (row) await ctx.db.patch(row._id, { claimedAt: NOW });
    });
    await expect(w.pat.as.mutation(api.groupShares.cancel, { postId })).rejects.toThrow(
      'already on its way',
    );
    const other = await post(w);
    await expect(
      w.pat.as.mutation(api.groupShares.cancel, { postId: other.postId }),
    ).rejects.toThrow('no share waiting');
  });

  test('an edit made inside it goes out', async () => {
    const w = await world();
    const { postId } = await post(w, { share: true, title: 'Before' });
    vi.setSystemTime(NOW + 3 * MIN);
    await w.pat.as.mutation(api.posts.update, {
      postId,
      title: 'After',
      body: 'Glass all the way.',
    });
    await runDue(w.t, NOW + 30 * MIN);
    expect(sent[0]?.subject).toBe('Mascoma Lake · After');
    expect(sent[0]?.text).toContain('Glass all the way.');
  });

  test('an open flag on the post, a report or its hazard stops it as couldn’t be shared', async () => {
    for (const target of ['post', 'report'] as const) {
      vi.setSystemTime(NOW);
      const w = await world();
      const { postId, reportIds } = await post(w, { share: true });
      const flagger = await person(w.t, `clerk_flagger_${target}`);
      await w.t.run((ctx) =>
        ctx.db.insert('contentFlags', {
          flaggerId: flagger.id,
          targetType: target,
          targetId: target === 'post' ? postId : (reportIds[0] as string),
          reason: 'spam',
          status: 'open',
          createdAt: NOW + MIN,
        }),
      );
      await runDue(w.t, NOW + 30 * MIN);
      expect(sent).toHaveLength(0);
      const [row] = await shares(w.t);
      expect(row).toMatchObject({ status: 'failed', failedWhy: 'flagged' });
      expect(row?.maps).toBeUndefined();
      const view = await w.pat.as.query(api.groupShares.forPost, { postId });
      expect(view?.share?.status).toBe('failed');
      expect(view?.offer?.left).toBe(3);
    }
  });

  test('a moderator’s hide, a deletion or the author barred stops it', async () => {
    const cases: Array<
      [
        string,
        (w: World, ids: { postId: Id<'posts'>; reportIds: Id<'reports'>[] }) => Promise<void>,
      ]
    > = [
      [
        'moderated',
        (w, { reportIds }) =>
          w.t.run((ctx) =>
            ctx.db.patch(reportIds[0] as Id<'reports'>, { moderationStatus: 'hidden' }),
          ),
      ],
      ['gone', (w, { postId }) => w.pat.as.mutation(api.posts.remove, { postId }).then(() => {})],
      ['notAllowed', (w) => w.t.run((ctx) => ctx.db.patch(w.pat.id, { canShareToGroups: false }))],
      ['notAllowed', (w) => w.t.run((ctx) => ctx.db.patch(w.pat.id, { status: 'suspended' }))],
      ['notAllowed', (w) => w.t.run((ctx) => ctx.db.patch(w.pat.id, { canPostReports: false }))],
    ];
    for (const [why, act] of cases) {
      sent.length = 0;
      vi.setSystemTime(NOW);
      const w = await world();
      const ids = await post(w, { share: true });
      await act(w, ids);
      await runDue(w.t, NOW + 30 * MIN);
      expect(sent).toHaveLength(0);
      expect((await shares(w.t))[0]).toMatchObject({ status: 'failed', failedWhy: why });
    }
  });
});

// ── Who and how many ────────────────────────────────────────────────────────────────────────────

describe('the day’s three and the switch', () => {
  test('three posts a day; a fourth is refused; a canceled one gives its slot back', async () => {
    const w = await world();
    const posts = [];
    for (let i = 0; i < 4; i++) posts.push(await post(w));
    for (const p of posts.slice(0, 3))
      await w.pat.as.mutation(api.groupShares.share, { postId: p.postId });
    await expect(
      w.pat.as.mutation(api.groupShares.share, {
        postId: (posts[3] as { postId: Id<'posts'> }).postId,
      }),
    ).rejects.toThrow(SHARE_REFUSAL_WORDS.dayFull);
    // The same post twice is refused as already shared.
    await expect(
      w.pat.as.mutation(api.groupShares.share, {
        postId: (posts[0] as { postId: Id<'posts'> }).postId,
      }),
    ).rejects.toThrow(SHARE_REFUSAL_WORDS.already);
    await w.pat.as.mutation(api.groupShares.cancel, {
      postId: (posts[0] as { postId: Id<'posts'> }).postId,
    });
    await w.pat.as.mutation(api.groupShares.share, {
      postId: (posts[3] as { postId: Id<'posts'> }).postId,
    });
    // A new Eastern day starts over.
    vi.setSystemTime(Date.parse('2026-12-17T05:30:00Z'));
    const next = await post(w);
    await w.pat.as.mutation(api.groupShares.share, { postId: next.postId });
  });

  test('switched off, suspended or sharing unconfigured: refused with its words', async () => {
    const w = await world();
    const { postId } = await post(w);
    await w.t.run((ctx) => ctx.db.patch(w.pat.id, { canShareToGroups: false }));
    await expect(w.pat.as.mutation(api.groupShares.share, { postId })).rejects.toThrow(
      SHARE_REFUSAL_WORDS.notAllowed,
    );
    expect(
      (await w.pat.as.query(api.groupShares.sheetOffer, { waterBodyIds: [w.mascoma] }))?.allowed,
    ).toBe(false);
    await w.t.run((ctx) => ctx.db.patch(w.pat.id, { canShareToGroups: undefined }));
    vi.stubEnv('GROUP_MEMBER_EMAIL', '');
    await expect(w.pat.as.mutation(api.groupShares.share, { postId })).rejects.toThrow(
      SHARE_REFUSAL_WORDS.off,
    );
    expect(
      await w.pat.as.query(api.groupShares.sheetOffer, { waterBodyIds: [w.mascoma] }),
    ).toBeNull();
  });

  test('a hidden post can’t be shared', async () => {
    const w = await world();
    const { postId } = await post(w);
    await w.t.run((ctx) => ctx.db.patch(postId, { moderationStatus: 'hidden' }));
    await expect(w.pat.as.mutation(api.groupShares.share, { postId })).rejects.toThrow(
      SHARE_REFUSAL_WORDS.notVisible,
    );
  });

  test('staff switch it off and on from the person page, with its audit row', async () => {
    const w = await world();
    const mod = await person(w.t, 'clerk_mod', { role: 'moderator' });
    await mod.as.mutation(api.moderation.setPostingPermission, {
      userId: w.pat.id,
      permission: 'groups',
      allowed: false,
      reason: 'Shared spam to the list',
    });
    expect((await w.t.run((ctx) => ctx.db.get(w.pat.id)))?.canShareToGroups).toBe(false);
    const audit = await w.t.run((ctx) => ctx.db.query('moderationActions').collect());
    expect(audit.some((a) => a.action === 'set_posting_permission')).toBe(true);
    await mod.as.mutation(api.moderation.setPostingPermission, {
      userId: w.pat.id,
      permission: 'groups',
      allowed: true,
    });
    expect((await w.t.run((ctx) => ctx.db.get(w.pat.id)))?.canShareToGroups).toBe(true);
  });
});

// ── Dev ─────────────────────────────────────────────────────────────────────────────────────────

describe('on dev', () => {
  test('only the test groups get it, never a real one', async () => {
    const w = await world();
    vi.stubEnv('CONVEX_CLOUD_URL', `https://${DEV_HOST}`);
    const offer = await w.pat.as.query(api.groupShares.sheetOffer, { waterBodyIds: [w.mascoma] });
    expect(offer?.groups.map((g) => g.name)).toEqual(['Gli test (NH)']);
    await post(w, { share: true });
    await runDue(w.t, NOW + 30 * MIN);
    expect(sent.map((m) => [m.to].flat())).toEqual([[NH_TEST]]);
    expect(sent[0]?.subject.startsWith('[DEV] ')).toBe(true);
    expect((await shares(w.t))[0]?.groupIds).toEqual([w.nhTest]);
  });
});

// ── The send's answers and the watch ────────────────────────────────────────────────────────────

describe('the send and its watch', () => {
  test('a refused send fails it and drops its maps; the slot comes back', async () => {
    const w = await world();
    resendStatus = 422;
    const { postId } = await post(w, { share: true });
    await runDue(w.t, NOW + 30 * MIN);
    const [row] = await shares(w.t);
    expect(row).toMatchObject({ status: 'failed', failedWhy: 'sendFailed' });
    expect(row?.maps).toBeUndefined();
    expect((await w.pat.as.query(api.groupShares.forPost, { postId }))?.offer?.left).toBe(3);
    expect((await sentLog(w.t))[0]).toMatchObject({ kind: 'groupPost', outcome: 'rejected' });
  });

  test('an answer that never came is outcomeUnknown, keeps its maps, and is never sent again', async () => {
    const w = await world();
    resendStatus = 503;
    await post(w, { share: true });
    await runDue(w.t, NOW + 30 * MIN);
    const [row] = await shares(w.t);
    expect(row).toMatchObject({ status: 'failed', failedWhy: 'outcomeUnknown' });
    expect(row?.maps).toHaveLength(1);
    const { postId } = row as Doc<'groupShares'>;
    const view = await w.pat.as.query(api.groupShares.forPost, { postId });
    expect(view?.share).toMatchObject({ status: 'failed', unsure: true });
    expect(view?.share).not.toHaveProperty('replyTo');
  });

  test('no send claimed it: the watch sends again, then gives up', async () => {
    const w = await world();
    const { postId } = await post(w);
    const shareId = await w.t.run((ctx) =>
      ctx.db.insert('groupShares', {
        postId,
        authorId: w.pat.id,
        status: 'waiting',
        day: groupShareDayOf(NOW),
        createdAt: NOW,
        sendAfter: NOW,
      }),
    );
    await w.t.mutation(internal.groupShares.watch, { shareId, attempt: 1 });
    expect((await w.t.run((ctx) => ctx.db.get(shareId)))?.attempts).toBe(1);
    await w.t.mutation(internal.groupShares.watch, { shareId, attempt: 3 });
    expect(await w.t.run((ctx) => ctx.db.get(shareId))).toMatchObject({
      status: 'failed',
      failedWhy: 'sendFailed',
    });
  });

  test('claimed with no answer: watched until an action can’t still be running, then outcomeUnknown', async () => {
    const w = await world();
    const { postId } = await post(w);
    const shareId = await w.t.run((ctx) =>
      ctx.db.insert('groupShares', {
        postId,
        authorId: w.pat.id,
        status: 'waiting',
        day: groupShareDayOf(NOW),
        createdAt: NOW,
        sendAfter: NOW,
        claimedAt: NOW,
      }),
    );
    await w.t.mutation(internal.groupShares.watch, { shareId, attempt: 1 });
    expect((await w.t.run((ctx) => ctx.db.get(shareId)))?.status).toBe('waiting');
    vi.setSystemTime(NOW + GROUP_SHARE_SEND_LIMIT_MS);
    await w.t.mutation(internal.groupShares.watch, { shareId, attempt: 1 });
    expect(await w.t.run((ctx) => ctx.db.get(shareId))).toMatchObject({
      status: 'failed',
      failedWhy: 'outcomeUnknown',
    });
    // A late answer from that claim still lands.
    await w.t.mutation(internal.groupShares.finish, {
      shareId,
      claimedAt: NOW,
      finish: { kind: 'sent', groupIds: [w.nh], replyTo: 'pat@example.test' },
    });
    expect((await w.t.run((ctx) => ctx.db.get(shareId)))?.status).toBe('sent');
    // Another claim's answer doesn't.
    await w.t.mutation(internal.groupShares.finish, {
      shareId,
      claimedAt: NOW + 1,
      finish: { kind: 'failed', why: 'sendFailed' },
    });
    expect((await w.t.run((ctx) => ctx.db.get(shareId)))?.status).toBe('sent');
  });

  test('maps for a claim that no longer stands are deleted at once; a release lets the watch resend', async () => {
    const w = await world();
    const { postId, reportIds } = await post(w);
    const shareId = await w.t.run((ctx) =>
      ctx.db.insert('groupShares', {
        postId,
        authorId: w.pat.id,
        status: 'canceled',
        day: groupShareDayOf(NOW),
        createdAt: NOW,
        sendAfter: NOW,
        claimedAt: NOW,
      }),
    );
    const storageId = await w.t.run((ctx) => ctx.storage.store(new Blob(['png'])));
    const kept = await w.t.mutation(internal.groupShares.attachMaps, {
      shareId,
      claimedAt: NOW,
      maps: [{ reportId: reportIds[0] as Id<'reports'>, storageId }],
    });
    expect(kept).toBe(false);
    expect(await w.t.run((ctx) => ctx.storage.getUrl(storageId))).toBeNull();
    await w.t.run((ctx) => ctx.db.patch(shareId, { status: 'waiting' }));
    await w.t.mutation(internal.groupShares.release, { shareId, claimedAt: NOW });
    expect((await w.t.run((ctx) => ctx.db.get(shareId)))?.claimedAt).toBeUndefined();
  });

  test('a chosen reply address goes out while Clerk still has it verified, else the sign-in one', async () => {
    const w = await world();
    await w.t.run((ctx) => ctx.db.patch(w.pat.id, { groupReplyEmail: 'pat.groups@example.test' }));
    clerkVerified = { 'pat.groups@example.test': true };
    await post(w, { share: true });
    await runDue(w.t, NOW + 30 * MIN);
    expect(sent[0]?.reply_to).toBe('pat.groups@example.test');
    expect((await shares(w.t))[0]?.replyTo).toBe('pat.groups@example.test');

    sent.length = 0;
    clerkVerified = { 'pat.groups@example.test': false };
    await post(w, { share: true });
    await runDue(w.t, NOW + 60 * MIN);
    expect(sent[0]?.reply_to).toBe('pat@example.test');
  });
});

// ── Deletion ────────────────────────────────────────────────────────────────────────────────────

describe('deletion', () => {
  test('the account erase takes the shares and their maps', async () => {
    const w = await world();
    await post(w, { share: true });
    await runDue(w.t, NOW + 30 * MIN);
    const [row] = await shares(w.t);
    const storageId = row?.maps?.[0]?.storageId as Id<'_storage'>;
    expect(await w.t.run((ctx) => ctx.storage.getUrl(storageId))).not.toBeNull();
    await w.t.run((ctx) => ctx.db.patch(w.pat.id, { deletionRequestedAt: NOW - 31 * 86_400_000 }));
    await w.t.mutation(internal.accountDeletion.finalizeAccount, {
      userId: w.pat.id,
      stage: 'erase',
    });
    expect(await shares(w.t)).toHaveLength(0);
    expect(await w.t.run((ctx) => ctx.storage.getUrl(storageId))).toBeNull();
  });

  test('a deletion request clears the group reply address with the sign-in one', async () => {
    const w = await world();
    await w.t.run((ctx) =>
      ctx.db.patch(w.pat.id, {
        groupReplyEmail: 'pat.groups@example.test',
        groupReplyPendingEmail: 'other@example.test',
        groupReplyPendingAt: NOW,
      }),
    );
    await w.pat.as.mutation(api.accountDeletion.requestDeletion, {});
    const profile = await w.t.run((ctx) => ctx.db.get(w.pat.id));
    expect(profile?.groupReplyEmail).toBeUndefined();
    expect(profile?.groupReplyPendingEmail).toBeUndefined();
    expect(profile?.groupReplyPendingAt).toBeUndefined();
  });
});
