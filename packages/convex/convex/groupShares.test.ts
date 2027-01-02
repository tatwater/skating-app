/**
 * **Sharing a post to the skating groups** (B08-3b; D451, D459, D460, D461, D462): the sheet's "Post and share"
 * and the post's own share, the ten-minute window (cancel, an edit that goes out, a flag or a hide
 * that stops it), the day's three, the switch, the dev allowlist, the send (sender, reply-to, one
 * email per group, the send log, the stored map), the watch, and what a deletion takes with it.
 *
 * No test reaches a provider: `fetch` is stubbed (Resend's send and Clerk's user read only). The
 * rasterizer is stubbed here (`groupShareMap.test.ts` proves the real one on the real drawing). The
 * scheduler is driven by hand ({@link runDue}), each job at its time.
 */

import {
  ACCIDENT_OUTCOMES,
  type Accident,
  GROUP_SHARE_WINDOW_MS,
  groupShareDayOf,
  POST_MAX_REPORTS,
  THIN_ICE_TITLE,
} from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { MAX_TRACK_POINTS } from './gpsActivities';
import { DEV_HOST } from './lib/deployment';
import {
  claimedMapSvg,
  GROUP_SHARE_SEND_LIMIT_MS,
  GROUP_SHARE_WATCH_MS,
  MAP_DELETE_LOUD_AFTER,
  REPORT_MAP_SHARES,
  SHARE_REFUSAL_WORDS,
} from './lib/groupShares';
import { AUTHOR_PINS_READ } from './lib/reportMarks';
import schema from './schema';

const draw = vi.hoisted(() => ({ fails: false }));
vi.mock('@resvg/resvg-wasm', () => ({
  initWasm: async () => {},
  Resvg: class {
    render() {
      if (draw.fails) throw new Error('bad svg');
      return { asPng: () => new Uint8Array([0x89, 0x50, 0x4e, 0x47]) };
    }
  },
}));
// Storage refusing a delete, for the ids a test names; everything else deletes as it does.
const refuse = vi.hoisted(() => new Set<string>());
vi.mock('./lib/storageBlobs', async (load) => {
  const real = await load<typeof import('./lib/storageBlobs')>();
  return {
    ...real,
    deleteStoredBlob: (ctx: Parameters<typeof real.deleteStoredBlob>[0], id: string) =>
      refuse.has(id) ? Promise.resolve('refused') : real.deleteStoredBlob(ctx, id as never),
  };
});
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
let clerkStatus = 200;
const logged: string[] = [];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  sent.length = 0;
  logged.length = 0;
  resendStatus = 200;
  clerkVerified = {};
  clerkStatus = 200;
  draw.fails = false;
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
        if (clerkStatus !== 200) return new Response('{}', { status: clerkStatus });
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
    else if (due.name === 'groupShares:dropReportMaps')
      await t.mutation(internal.groupShares.dropReportMaps, args);
    else if (due.name === 'groupShares:deleteMapFiles')
      await t.mutation(internal.groupShares.deleteMapFiles, args);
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
/** A put-in pin the skater placed, on the test lakes' water. */
const PIN = { lat: 43.62, lng: -72.16 };

async function post(
  w: World,
  opts: {
    share?: boolean;
    bodies?: Id<'waterBodies'>[];
    title?: string;
    key?: string;
    /** `false` posts without a put-in pin, so each report's point is its lake's default. */
    pin?: boolean;
  } = {},
) {
  const bodies = opts.bodies ?? [w.mascoma];
  return await w.pat.as.mutation(api.posts.create, {
    ...(opts.title !== undefined ? { title: opts.title } : {}),
    ...(opts.key !== undefined ? { idempotencyKey: opts.key } : {}),
    reports: bodies.map((waterBodyId, i) => ({
      ...REPORT,
      waterBodyId,
      ...(opts.pin === false ? {} : { point: PIN }),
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
  test('the links sign with the author’s given name, a two-word one whole', async () => {
    const w = await world();
    await w.t.run((ctx) =>
      ctx.db.patch(w.pat.id, {
        displayName: 'Mary Ann Lacasse',
        givenName: 'Mary Ann',
        familyName: 'Lacasse',
      }),
    );
    await post(w, { share: true });
    await runDue(w.t, NOW + GROUP_SHARE_WINDOW_MS + GROUP_SHARE_WATCH_MS + MIN);
    const [mail] = sent;
    expect(mail?.from).toBe(`"Mary Ann Lacasse via Gli" <${MEMBER}>`);
    expect(mail?.html).toContain('See Mary Ann’s report on Mascoma Lake');
  });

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
    expect(sent[0]?.html).toContain('alt="Map of Mascoma Lake');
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

  test('a retried "Post and share" never starts the share its author canceled in between', async () => {
    const w = await world();
    const first = await post(w, { share: true, key: 'k-cancel' });
    await w.pat.as.mutation(api.groupShares.cancel, { postId: first.postId });
    const again = await post(w, { share: true, key: 'k-cancel' });
    expect(again.postId).toBe(first.postId);
    expect(again).not.toHaveProperty('share');
    expect((await shares(w.t)).map((s) => s.status)).toEqual(['canceled']);
    await runDue(w.t, NOW + 30 * MIN);
    expect(sent).toHaveLength(0);
  });

  test('a retried "Post and share" whose first try was refused starts nothing either', async () => {
    const w = await world();
    const first = await post(w, { share: true, key: 'k-refused', bodies: [w.george] });
    expect(first).toMatchObject({ share: { kind: 'refused' } });
    const again = await post(w, { share: true, key: 'k-refused', bodies: [w.george] });
    expect(again).not.toHaveProperty('share');
    expect(await shares(w.t)).toHaveLength(0);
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

  test('Clerk’s address, when the profile has none; Clerk down lets the claim go, and it goes later', async () => {
    const w = await world();
    await w.t.run((ctx) => ctx.db.patch(w.pat.id, { email: undefined, emailKey: undefined }));
    clerkVerified = { 'pat.clerk@example.test': true };
    clerkStatus = 500;
    await post(w, { share: true });
    await runDue(w.t, NOW + GROUP_SHARE_WINDOW_MS + MIN);
    expect(sent).toHaveLength(0);
    const [held] = await shares(w.t);
    expect(held).toMatchObject({ status: 'waiting' });
    expect(held?.claimedAt).toBeUndefined();
    clerkStatus = 200;
    await runDue(w.t, NOW + 30 * MIN);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.reply_to).toBe('pat.clerk@example.test');
    expect((await shares(w.t))[0]).toMatchObject({
      status: 'sent',
      replyTo: 'pat.clerk@example.test',
    });
  });

  test('a map that won’t draw leaves its lake without one; the words still go', async () => {
    const w = await world();
    draw.fails = true;
    await post(w, { share: true });
    await runDue(w.t, NOW + 30 * MIN);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.html).not.toContain('Map of Mascoma Lake');
    expect(sent[0]?.html).toContain('Mascoma Lake');
    expect((await shares(w.t))[0]).toMatchObject({ status: 'sent' });
    expect((await shares(w.t))[0]?.maps).toBeUndefined();
    expect(logged.join('\n')).toContain('a map was not drawn Error: bad svg');
  });

  test('a report without a put-in pin draws none, so with nothing else on it there is no map', async () => {
    const w = await world();
    await post(w, { share: true, pin: false });
    await runDue(w.t, NOW + 30 * MIN);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.html).not.toContain('Map of Mascoma Lake');
    expect((await shares(w.t))[0]).toMatchObject({ status: 'sent' });
    expect((await shares(w.t))[0]?.maps).toBeUndefined();
  });

  test('a map that won’t draw still names its hazards, in the facts', async () => {
    const w = await world();
    draw.fails = true;
    const { reportIds } = await post(w, { share: true });
    await w.t.run(async (ctx) => {
      const hazardId = await ctx.db.insert('hazards', {
        waterBodyId: w.mascoma,
        type: 'thin_ice' as const,
        geometryKind: 'point_radius' as const,
        geometry: { type: 'Point', coordinates: [-72.15, 43.625] },
        radiusMeters: 30,
        bbox: { minLat: 43.6, minLng: -72.2, maxLat: 43.64, maxLng: -72.1 },
        createdByUserId: w.pat.id,
        photoIds: [],
        status: 'active' as const,
        moderationStatus: 'visible' as const,
        firstReportedAt: NOW,
        lastConfirmedAt: NOW,
        confirmCount: 1,
        goneCount: 0,
        createdAt: NOW,
      });
      await ctx.db.patch(reportIds[0] as Id<'reports'>, { hazardIdsCreated: [hazardId] });
    });
    await runDue(w.t, NOW + 30 * MIN);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.html).not.toContain('Map of Mascoma Lake');
    expect(sent[0]?.text).toMatch(/Hazards\W+Thin ice/i);
    expect(sent[0]?.text).not.toContain('On the map');
  });

  test('with no mail service set up, the share fails as unconfigured and nothing goes', async () => {
    const w = await world();
    vi.stubEnv('RESEND_API_KEY', '');
    await post(w, { share: true });
    await runDue(w.t, NOW + 30 * MIN);
    expect(sent).toHaveLength(0);
    expect((await shares(w.t))[0]).toMatchObject({ status: 'failed', failedWhy: 'unconfigured' });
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

  test('an open flag already there when they share is refused at the start, with the post kept', async () => {
    const w = await world();
    const { postId } = await post(w);
    const flagger = await person(w.t, 'clerk_flagger_start');
    await w.t.run((ctx) =>
      ctx.db.insert('contentFlags', {
        flaggerId: flagger.id,
        targetType: 'post',
        targetId: postId,
        reason: 'spam',
        status: 'open',
        createdAt: NOW,
      }),
    );
    await expect(w.pat.as.mutation(api.groupShares.share, { postId })).rejects.toThrow(
      'This post can’t be shared.',
    );
    expect(await shares(w.t)).toHaveLength(0);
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

  test('switched off, under 18, suspended or sharing unconfigured: refused with its words', async () => {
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
    // Under 18 (D41): never broadcast, whatever else allows it.
    const adultBirth = (await w.t.run((ctx) => ctx.db.get(w.pat.id)))?.dateOfBirth as number;
    await w.t.run((ctx) => ctx.db.patch(w.pat.id, { dateOfBirth: Date.UTC(2010, 0, 1) }));
    await expect(w.pat.as.mutation(api.groupShares.share, { postId })).rejects.toThrow(
      SHARE_REFUSAL_WORDS.notAllowed,
    );
    await w.t.run((ctx) => ctx.db.patch(w.pat.id, { dateOfBirth: adultBirth }));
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
    vi.stubEnv('DEPLOYMENT_TIER', 'dev');
    const offer = await w.pat.as.query(api.groupShares.sheetOffer, { waterBodyIds: [w.mascoma] });
    expect(offer?.groups.map((g) => g.name)).toEqual(['Gli test (NH)']);
    await post(w, { share: true });
    await runDue(w.t, NOW + 30 * MIN);
    expect(sent.map((m) => [m.to].flat())).toEqual([[NH_TEST]]);
    expect(sent[0]?.subject.startsWith('[DEV] ')).toBe(true);
    expect((await shares(w.t))[0]?.groupIds).toEqual([w.nhTest]);
  });

  test('a deployment with no tier it can trust shares to test groups only (B07 §2.3)', async () => {
    const w = await world();
    for (const [tier, url] of [
      ['', 'https://prod-example.convex.cloud'],
      ['Production', 'https://prod-example.convex.cloud'],
      ['production', `https://${DEV_HOST}`],
    ] as const) {
      vi.stubEnv('DEPLOYMENT_TIER', tier);
      vi.stubEnv('CONVEX_CLOUD_URL', url);
      const offer = await w.pat.as.query(api.groupShares.sheetOffer, {
        waterBodyIds: [w.mascoma],
      });
      expect(offer?.groups.map((g) => g.name)).toEqual(['Gli test (NH)']);
    }
  });
});

// ── The send's answers and the watch ────────────────────────────────────────────────────────────

describe('a report on thin ice (D502)', () => {
  /** Share a post on Crystal then Mascoma, with these readings on Crystal, and take its one email. */
  async function mailed(
    iceThickness: (bay: string) => Doc<'reports'>['iceThickness'],
    thinIceContext?: Doc<'reports'>['thinIceContext'],
    units?: 'metric',
  ) {
    const w = await world();
    if (units) await w.pat.as.mutation(api.profiles.setUnits, { units });
    const { reportIds } = await post(w, {
      share: true,
      bodies: [w.crystal, w.mascoma],
      title: 'Black ice at last',
    });
    await w.t.run(async (ctx) => {
      const bay = await ctx.db.insert('waterBodySubAreas', {
        waterBodyId: w.crystal,
        name: 'Loon Cove',
        searchText: 'Loon Cove',
        polygon: { type: 'Polygon' as const, coordinates: [] },
        bbox: { minLat: 43.61, minLng: -72.19, maxLat: 43.63, maxLng: -72.12 },
        centroid: { lat: 43.62, lng: -72.15 },
        surfaceAreaSqM: 1_000_000,
        displayScore: 0,
        minVisibleZoom: 10,
        createdByUserId: w.pat.id,
        createdAt: NOW,
        updatedAt: NOW,
      });
      await ctx.db.patch(reportIds[0] as Id<'reports'>, {
        iceThickness: iceThickness(bay),
        ...(thinIceContext ? { thinIceContext } : {}),
      });
    });
    await runDue(w.t, NOW + GROUP_SHARE_WINDOW_MS + MIN);
    expect(sent).toHaveLength(1);
    return sent[0] as Sent;
  }
  const count = (text: string, bit: string) => text.split(bit).length - 1;

  test('the email carries the warning under its lake, and the author’s subject unchanged', async () => {
    const mail = await mailed((bay) => ({
      readings: [
        { method: 'measured', valueCm: 3.81, supportable: true, where: { subAreaId: bay } },
      ],
    }));
    expect(mail.subject).toBe('Crystal Lake and Mascoma Lake · Black ice at last');
    expect(mail.html).toContain('Thin ice reported on Crystal Lake: 1.5″. Pat Lacasse was on');
    for (const part of [mail.html, mail.text]) {
      expect(count(part, 'Thin ice reported: 1.5″.')).toBe(1);
      // By the first name its links use, and the day.
      expect(part).toMatch(/1\.5″ \(measured\), held Pat on [A-Z][a-z]{2} \d{1,2}, Loon Cove/);
      expect(count(part, 'Measured once')).toBe(1);
      expect(count(part, 'If someone goes in, call 911 first.')).toBe(1);
    }
    expect(mail.text.indexOf('Thin ice reported')).toBeLessThan(mail.text.indexOf('02 · MASCOMA'));
  });

  test('a group’s email is in US units whatever its author has their app in', async () => {
    const mail = await mailed(
      () => ({ readings: [{ method: 'measured', valueCm: 3.81 }] }),
      undefined,
      'metric',
    );
    for (const part of [mail.html, mail.text]) {
      expect(part).toContain('Thin ice reported: 1.5″.');
      expect(part).not.toMatch(/\d cm/);
    }
  });

  test('it says how the author went about it, from what they answered', async () => {
    const mail = await mailed(() => ({ readings: [{ method: 'measured', valueCm: 3.81 }] }), {
      reach: 'near_shore',
      company: 'with_others',
      gear: ['ice_claws', 'throw_rope'],
    });
    for (const part of [mail.html, mail.text]) {
      expect(part).toContain('Stayed near shore · with others · had ice claws, throw rope');
    }
  });

  test('the author’s page knows whether the email carries the warning', async () => {
    const w = await world();
    const { postId, reportIds } = await post(w, { bodies: [w.crystal, w.mascoma] });
    const thinIce = async () =>
      (await w.pat.as.query(api.groupShares.forPost, { postId }))?.thinIce;
    const read = (...inches: number[]) =>
      w.t.run((ctx) =>
        ctx.db.patch(reportIds[1] as Id<'reports'>, {
          iceThickness: {
            readings: inches.map((n) => ({ method: 'measured' as const, valueCm: n * 2.54 })),
          },
        }),
      );
    expect(await thinIce()).toBe(false);
    await read(5);
    expect(await thinIce()).toBe(false);
    await read(5, 1);
    expect(await thinIce()).toBe(true);
    await read(2);
    expect(await thinIce()).toBe(true);
  });

  test('with no thin reading, nothing about it, and the reading still says where it was', async () => {
    const mail = await mailed((bay) => ({
      readings: [{ method: 'measured', minCm: 7.62, maxCm: 10.16, where: { subAreaId: bay } }],
    }));
    for (const part of [mail.html, mail.text]) expect(part).toContain('3–4″ (measured), Loon Cove');
    expect(`${mail.html}${mail.text}`).not.toMatch(/thin ice|1 reading/i);
  });
});

describe('someone went through the ice (D503)', () => {
  const ACCIDENT: Accident = {
    who: ['companion'],
    at: NOW - 65 * MIN,
    whyWeak: ['snow_cover'],
    gotOut: ['group'],
    gotOutNote: 'They lay down and threw a rope.',
    rescue: { text: 'The town fire department.', updatedAt: NOW },
  };
  /** A post on Crystal then Mascoma, waiting to go, with this accident on Mascoma. */
  async function waiting(accident: Accident | undefined, observedFrom?: 'shore') {
    // Each world starts at the same moment, however far the last one's jobs ran the clock.
    vi.setSystemTime(NOW);
    const w = await world();
    const { reportIds } = await post(w, {
      share: true,
      bodies: [w.crystal, w.mascoma],
      title: 'What we learned',
    });
    await w.t.run((ctx) =>
      ctx.db.patch(reportIds[1] as Id<'reports'>, {
        ...(accident !== undefined ? { accident } : {}),
        ...(observedFrom !== undefined
          ? { observedFrom, skateStartTime: NOW - 3 * 3_600_000 }
          : {}),
      }),
    );
    return w;
  }
  async function mailed(accident: Accident | undefined) {
    const w = await waiting(accident);
    sent.length = 0;
    await runDue(w.t, NOW + GROUP_SHARE_WINDOW_MS + MIN);
    expect(sent).toHaveLength(1);
    return sent[0] as Sent;
  }

  test('the subject says so first, and the block opens under its own lake', async () => {
    const mail = await mailed(ACCIDENT);
    expect(mail.subject).toBe('Accident report: Crystal Lake and Mascoma Lake · What we learned');
    expect(mail.html).toContain(
      'Someone in Pat’s group went through the ice on Mascoma Lake around 11 AM on Wednesday. Pat Lacasse was on two lakes on Wed, Dec 16',
    );
    for (const bit of [
      'Someone in Pat’s group went through the ice around 11 AM on Wednesday.',
      'Snow was hiding it',
      'With help from their group',
      'They lay down and threw a rope.',
      'The town fire department.',
      'Pat may add more later. The report on Gli is the latest version.',
    ]) {
      expect(mail.html).toContain(bit);
      expect(mail.text.indexOf(bit)).toBeGreaterThan(mail.text.indexOf('02 · MASCOMA'));
    }
    // What thin ice means comes with it, though neither report measured any.
    expect(mail.html).toContain(THIN_ICE_TITLE);
    expect(mail.html).not.toContain('Thin ice reported');
  });

  test('how anyone is reaches nothing: every answer, and none, sends the same bytes', async () => {
    const plain = await mailed(ACCIDENT);
    for (const outcome of ACCIDENT_OUTCOMES) {
      // Even with a moderator showing it on the report: an email can't be taken back.
      const { html, text, subject } = await mailed({ ...ACCIDENT, outcome, outcomeShown: true });
      expect(html).toBe(plain.html);
      expect(text).toBe(plain.text);
      expect(subject).toBe(plain.subject);
    }
    // Nor is it in what the send is handed, or in a log line.
    const w = await waiting({ ...ACCIDENT, outcome: 'serious', outcomeShown: true }, 'shore');
    const [share] = await shares(w.t);
    const claim = await w.t.mutation(internal.groupShares.claim, {
      shareId: share?._id as Id<'groupShares'>,
    });
    expect(claim?.email.sections[1]?.accident).toEqual(ACCIDENT);
    // Where it was seen from goes too, so the byline doesn't put someone on the ice who wasn't.
    expect(claim?.email.sections.map((s) => s.observedFrom)).toEqual([undefined, 'shore']);
    // And a look is said to be at one time, not over the hours of a skate.
    expect(claim?.email.sections[1]).not.toHaveProperty('start');
    expect(JSON.stringify(claim)).not.toMatch(/outcome|serious/);
    expect(logged.join('\n')).not.toMatch(/outcome:|serious|hurt/);
  });

  test('without one, the subject and the words are as they were', async () => {
    const mail = await mailed(undefined);
    expect(mail.subject).toBe('Crystal Lake and Mascoma Lake · What we learned');
    expect(`${mail.html}${mail.text}`).not.toMatch(/accident|went through|What happened/i);
    expect(mail.text).toContain('Pat Lacasse was on two lakes');
  });
});

describe('the claim’s map and facts', () => {
  /** A post on Mascoma with everything a map can show, its put-in shown or not. */
  async function full(
    w: World,
    showPutIn: boolean,
    bare = false,
    moderated = false,
    watch?: { deviceModel: string },
    /** What the one placed photo's row says, where a case needs its own. */
    placedPhoto: Partial<Doc<'photos'>> = {},
  ) {
    const { postId, reportIds } = await post(w);
    const reportId = reportIds[0] as Id<'reports'>;
    await w.t.run(async (ctx) => {
      const stored = () => ctx.storage.store(new Blob(['png']));
      // A track across the lake, about 4 km.
      const activityId = await ctx.db.insert('gpsActivities', {
        userId: w.pat.id,
        ...(watch
          ? { provider: 'garmin' as const, deviceModel: watch.deviceModel }
          : { provider: 'native' as const }),
        providerActivityId: `s-${showPutIn}`,
        sportType: 'IceSkate',
        startTime: NOW - 2 * 60 * MIN,
        detectedAt: NOW,
        promptState: 'converted' as const,
        linkedReportId: reportId,
        path: {
          type: 'LineString' as const,
          // A fix every 50 m or so, so the clip drops about 150 m at each end.
          coordinates: Array.from({ length: 81 }, (_, i) => [-72.18 + i * 0.000625, 43.62]),
        },
      });
      const hazard = (geometry: Doc<'hazards'>['geometry'], over: Partial<Doc<'hazards'>> = {}) =>
        ctx.db.insert('hazards', {
          waterBodyId: w.mascoma,
          type: 'pressure_ridge' as const,
          geometryKind: 'point_radius' as const,
          geometry,
          radiusMeters: 30,
          bbox: { minLat: 43.6, minLng: -72.2, maxLat: 43.64, maxLng: -72.1 },
          createdByUserId: w.pat.id,
          photoIds: [],
          status: 'active' as const,
          moderationStatus: 'visible' as const,
          firstReportedAt: NOW,
          lastConfirmedAt: NOW,
          confirmCount: 1,
          goneCount: 0,
          createdAt: NOW,
          ...over,
        });
      const hazards = [
        await hazard({ type: 'Point', coordinates: [-72.15, 43.625] }),
        await hazard({
          type: 'LineString',
          coordinates: [
            [-72.17, 43.615],
            [-72.165, 43.616],
            [-72.16, 43.617],
          ],
        }),
        await hazard({
          type: 'Polygon',
          coordinates: [
            [
              [-72.13, 43.61],
              [-72.12, 43.61],
              [-72.12, 43.615],
              [-72.13, 43.61],
            ],
          ],
        }),
        // Left off: ended, deleted by its author, or no point to draw.
        await hazard({ type: 'Point', coordinates: [-72.14, 43.62] }, { status: 'archived' }),
        await hazard(
          { type: 'Point', coordinates: [-72.14, 43.62] },
          { authorDeletedAt: NOW - MIN },
        ),
        await hazard({ type: 'Point', coordinates: [Number.NaN, 43.62] }),
        await hazard({ type: 'LineString', coordinates: [] }),
        // A moderator hid it: left off, as the app leaves it, and the share still goes.
        ...(moderated
          ? [
              await hazard(
                { type: 'Point', coordinates: [-72.14, 43.62] },
                { moderationStatus: 'hidden' },
              ),
            ]
          : []),
      ];
      const photo = (placeOnMap: boolean, moderationStatus: 'visible' | 'removed' = 'visible') =>
        Promise.all([stored(), stored()]).then(([storageId, thumbStorageId]) =>
          ctx.db.insert('photos', {
            moderationStatus,
            storageId,
            thumbStorageId,
            uploaderId: w.pat.id,
            placeOnMap,
            ...(placeOnMap ? { coord: { lat: 43.622, lng: -72.155 }, ...placedPhoto } : {}),
            createdAt: NOW,
          }),
        );
      const photoIds = [
        await photo(true),
        await photo(false),
        ...(moderated ? [await photo(true, 'removed')] : []),
      ];
      const subAreaId = await ctx.db.insert('waterBodySubAreas', {
        waterBodyId: w.mascoma,
        name: 'North Bay',
        searchText: 'North Bay',
        polygon: {
          type: 'Polygon' as const,
          coordinates: [
            [
              [-72.19, 43.61],
              [-72.12, 43.61],
              [-72.12, 43.63],
              [-72.19, 43.61],
            ],
          ],
        },
        bbox: { minLat: 43.61, minLng: -72.19, maxLat: 43.63, maxLng: -72.12 },
        centroid: { lat: 43.62, lng: -72.15 },
        surfaceAreaSqM: 1_000_000,
        displayScore: 0,
        minVisibleZoom: 10,
        createdByUserId: w.pat.id,
        createdAt: NOW,
        updatedAt: NOW,
      });
      const putInId = await ctx.db.insert('putIns', {
        waterBodyId: w.mascoma,
        coord: { lat: 43.62, lng: -72.18 },
        source: 'osm' as const,
        status: 'visible' as const,
        name: 'Shaker Bridge launch',
        createdAt: NOW,
      });
      await ctx.db.patch(reportId, {
        ...(bare ? {} : { activityId, hazardIdsCreated: hazards, photoIds }),
        subAreaId,
        subAreaName: 'North Bay',
        // Chips located in the bay (its name read for the email) and in one that's gone.
        iceTypes: [
          { type: 'black_ice', where: { subAreaId, sector: 'N' } },
          { type: 'snow_ice', where: { subAreaId: 'not-a-bay' } },
        ],
        putInId,
        point: { lat: 43.62, lng: -72.18 },
        pointPlaced: true,
        gettingOnNote: 'I parked at the pull-off north of the bridge.',
        place: { town: 'Enfield', state: 'NH' } as Doc<'reports'>['place'],
        showPutIn,
      });
    });
    const shareId = await w.t.run(async (ctx) => {
      const p = await ctx.db.get(postId);
      if (!p) throw new Error('no post');
      const now = Date.now();
      return ctx.db.insert('groupShares', {
        postId,
        authorId: w.pat.id,
        status: 'waiting' as const,
        day: groupShareDayOf(now),
        createdAt: now,
        sendAfter: now,
      });
    });
    const claim = await w.t.mutation(internal.groupShares.claim, { shareId });
    const section = claim?.email.sections[0];
    if (!section) throw new Error('no section');
    // Drawn as the send draws it: with the lake's outline, read apart from the claim.
    const svg = section.map
      ? claimedMapSvg(
          section.map,
          await w.t.query(internal.groupShares.outline, { waterBodyId: section.map.waterBodyId }),
        )
      : null;
    return { ...section, svg };
  }

  test('the track, hazards, pins and sub-area are drawn; a hidden put-in clips the track', async () => {
    const w = await world();
    const shown = await full(w, true);
    const hidden = await full(w, false);
    // Three hazards with a point to draw (an ended, a deleted and a pointless one left off).
    expect(shown.hazards).toBe(3);
    expect(shown.photos).toBe(2);
    expect(shown.map?.alt).toBe('Map of Mascoma Lake with the skate’s track');
    expect(shown.facts).toContainEqual({
      label: 'Ice types',
      value: 'Black ice, north end of North Bay; Snow ice',
    });
    expect(shown.map?.waterBodyId).toBe(w.mascoma);
    // The put-in drawn and named only when shown; the track's ends trimmed when it isn't.
    expect(shown.facts).toContainEqual({
      label: 'Put-in',
      value: 'Shaker Bridge launch, Enfield, NH',
    });
    expect(hidden.facts.map((f) => f.label)).not.toContain('Put-in');
    const rects = (svg: string | null) => (svg?.match(/<rect /g) ?? []).length;
    expect(rects(shown.svg) - rects(hidden.svg)).toBe(1);
    expect(shown.trackMiles).toBeGreaterThan(hidden.trackMiles ?? Number.POSITIVE_INFINITY);
    const trimmed = (shown.trackMiles ?? 0) - (hidden.trackMiles ?? 0);
    expect(trimmed).toBeGreaterThan(0.1);
    expect(trimmed).toBeLessThan(0.35);
  });

  test('a hidden put-in’s email lists a photo taken near it with no pin; one placed by hand keeps its own', async () => {
    const w = await world();
    const atLaunch = { lat: 43.6203, lng: -72.1795 };
    const pinsOf = async (showPutIn: boolean, over: Partial<Doc<'photos'>> = {}) => {
      const section = await full(w, showPutIn, false, false, undefined, {
        coord: atLaunch,
        ...over,
      });
      // Both photos are in the email either way.
      expect(section.photos).toBe(2);
      expect(section.thumbs).toHaveLength(2);
      // What they wrote of the spot says where as plainly as a pin, and no email has it (D742).
      expect(JSON.stringify(section)).not.toContain('pull-off');
      return section.map?.input.photos;
    };
    const pin = [{ at: [atLaunch.lng, atLaunch.lat], n: 1 }];
    expect(await pinsOf(true)).toEqual(pin);
    expect(await pinsOf(false)).toEqual([]);
    expect(await pinsOf(false, { placedByHand: true })).toEqual(pin);
  });

  test('a put-in staff have hidden is neither drawn nor named', async () => {
    const w = await world();
    const at = { lat: 43.62, lng: -72.18 };
    expect((await full(w, true)).map?.input.putIn).toEqual([at.lng, at.lat]);
    await w.t.run((ctx) =>
      ctx.db.insert('putIns', {
        waterBodyId: w.mascoma,
        coord: at,
        source: 'derived',
        status: 'hidden',
        createdAt: NOW,
      }),
    );
    const section = await full(w, true);
    expect(section.map?.input.putIn).toBeNull();
    expect(section.facts.map((f) => f.label)).not.toContain('Put-in');
  });

  test('a watch’s skate names its device on the byline, in the map’s plate and in its alt text', async () => {
    const w = await world();
    const plain = await full(w, true);
    expect(plain.credit).toBeUndefined();
    expect(plain.map?.input.credit).toBeUndefined();
    const watch = await full(w, true, false, false, { deviceModel: 'fēnix 8' });
    expect(watch.credit).toBe('Garmin fēnix 8');
    expect(watch.map?.input.credit).toEqual({ maker: 'garmin', model: 'fēnix 8' });
    expect(watch.map?.alt).toBe(
      'Map of Mascoma Lake with the skate’s track, recorded on a Garmin fēnix 8',
    );
    expect(watch.svg).toContain('fēnix 8</text>');
  });

  test('a photo or hazard a moderator hid is left off, and the share still goes', async () => {
    const w = await world();
    const section = await full(w, true, false, true);
    expect(section.hazards).toBe(3);
    expect(section.photos).toBe(2);
    expect(section.thumbs).toHaveLength(2);
  });

  test('the hazards are named in the facts only for a section left without its map', async () => {
    const w = await world();
    const section = await full(w, true);
    expect(section.facts.map((f) => f.label)).not.toContain('Hazards');
    expect(section.factsWithoutMap).toContainEqual({ label: 'Hazards', value: 'Pressure ridge' });
    const bare = await full(w, true, true);
    expect(bare).not.toHaveProperty('factsWithoutMap');
  });

  test('with nothing of the skate to draw, the sub-area frames the map, dashed', async () => {
    const w = await world();
    const bare = await full(w, true, true);
    expect(bare.svg).toContain('stroke-dasharray');
    expect(bare.map?.alt).toBe('Map of Mascoma Lake');
    expect(bare).not.toHaveProperty('trackMiles');
  });
});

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

  test('a rate-limited send lets the claim go, and the watch sends it again', async () => {
    const w = await world();
    resendStatus = 429;
    await post(w, { share: true });
    await runDue(w.t, NOW + 11 * MIN);
    expect(sent).toHaveLength(0);
    const [held] = await shares(w.t);
    expect(held).toMatchObject({ status: 'waiting' });
    expect(held?.claimedAt).toBeUndefined();
    expect(held?.maps).toBeUndefined();
    resendStatus = 200;
    await runDue(w.t, NOW + 60 * MIN);
    expect(sent).toHaveLength(1);
    expect((await shares(w.t))[0]).toMatchObject({ status: 'sent' });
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

    // Removed from the account since: Clerk answers without it, so the sign-in one.
    sent.length = 0;
    clerkVerified = { 'pat@example.test': true };
    await post(w, { share: true });
    await runDue(w.t, NOW + 90 * MIN);
    expect(sent[0]?.reply_to).toBe('pat@example.test');
  });
});

// ── The worst case ──────────────────────────────────────────────────────────────────────────────

describe('a report whose author marked thin ice on the map (D718)', () => {
  const mark = (w: World, over: Partial<Doc<'hazards'>> = {}) =>
    w.t.run((ctx) =>
      ctx.db.insert('hazards', {
        waterBodyId: w.crystal,
        type: 'thin_ice' as const,
        geometryKind: 'point_radius' as const,
        geometry: { type: 'Point', coordinates: [-72.15, 43.625] },
        radiusMeters: 30,
        bbox: { minLat: 43.6, minLng: -72.2, maxLat: 43.64, maxLng: -72.1 },
        createdByUserId: w.pat.id,
        photoIds: [],
        status: 'active' as const,
        moderationStatus: 'visible' as const,
        firstReportedAt: NOW,
        lastConfirmedAt: NOW,
        confirmCount: 1,
        goneCount: 0,
        createdAt: NOW,
        ...over,
      }),
    );
  /** A post on Crystal then Mascoma with these on the map, its author's page asked, and its one email. */
  async function mailed(
    marks: (w: World, reportIds: Id<'reports'>[]) => Promise<unknown>,
    iceThickness?: Doc<'reports'>['iceThickness'],
  ) {
    const w = await world();
    const { postId, reportIds } = await post(w, { share: true, bodies: [w.crystal, w.mascoma] });
    await marks(w, reportIds as Id<'reports'>[]);
    if (iceThickness)
      await w.t.run((ctx) => ctx.db.patch(reportIds[0] as Id<'reports'>, { iceThickness }));
    const told = (await w.pat.as.query(api.groupShares.forPost, { postId }))?.thinIce;
    await runDue(w.t, NOW + GROUP_SHARE_WINDOW_MS + MIN);
    expect(sent).toHaveLength(1);
    const mail = sent[0] as Sent;
    return { told, mail, all: `${mail.html}${mail.text}` };
  }
  const count = (text: string, bit: string) => text.split(bit).length - 1;
  const filed = async (
    w: World,
    [crystal]: Id<'reports'>[],
    over: Partial<Doc<'hazards'>> = {},
  ) => {
    const id = await mark(w, over);
    await w.t.run((ctx) => ctx.db.patch(crystal as Id<'reports'>, { hazardIdsCreated: [id] }));
  };

  test('one filed with the report warns under its lake, and the author is told it will', async () => {
    const { told, mail } = await mailed(filed);
    expect(told).toBe(true);
    expect(mail.html).toContain('Thin ice marked on Crystal Lake. Pat Lacasse was on');
    for (const part of [mail.html, mail.text]) {
      expect(count(part, 'Thin ice marked by Pat.')).toBe(1);
      expect(count(part, 'If someone goes in, call 911 first.')).toBe(1);
      expect(part).not.toContain('Thin ice reported');
    }
    expect(mail.text.indexOf('Thin ice marked by')).toBeLessThan(mail.text.indexOf('02 · MASCOMA'));
  });

  test('one put up from the ice that day, apart from the report, warns as the report’s page does', async () => {
    const { told, all } = await mailed((w) => mark(w));
    expect(told).toBe(true);
    expect(count(all, 'Thin ice marked by Pat.')).toBe(2);
  });

  test('one that has healed since still warns, as on the report’s page', async () => {
    const { told, all } = await mailed((w, ids) => filed(w, ids, { status: 'archived' }));
    expect(told).toBe(true);
    expect(count(all, 'Thin ice marked by Pat.')).toBe(2);
  });

  test('a thin reading is the one told where there is both', async () => {
    const { told, all } = await mailed(filed, {
      readings: [{ method: 'measured', valueCm: 3.81 }],
    });
    expect(told).toBe(true);
    expect(count(all, 'Thin ice reported: 1.5″.')).toBe(2);
    expect(all).not.toContain('Thin ice marked');
  });

  test('not for somebody else’s mark, another kind, or one that was hidden or taken back; and nothing is said of none', async () => {
    const { told, all } = await mailed(async (w) => {
      const other = await person(w.t, 'other');
      await mark(w, { createdByUserId: other.id });
      await mark(w, { type: 'open_water' });
      await mark(w, { moderationStatus: 'hidden' });
      await mark(w, { moderationStatus: 'removed', authorDeletedAt: NOW });
    });
    expect(told).toBe(false);
    expect(all).not.toMatch(/thin ice|may have/i);
  });

  test('more marks than could be read, and none of those thin ice: it says there may be hazards', async () => {
    const { told, mail } = await mailed(async (w) => {
      for (let i = 0; i < AUTHOR_PINS_READ; i++) await mark(w, { type: 'pressure_ridge' });
      await mark(w);
    });
    expect(told).toBe(false);
    for (const part of [mail.html, mail.text]) {
      expect(count(part, 'May have hazards')).toBe(1);
      expect(part).not.toMatch(/thin ice/i);
    }
  });
});

describe('the claim at its edge', () => {
  test('as many reports as a post holds, on as many big lakes, each with the longest track: claimed and drawn inside the limits', async () => {
    const w = await world();
    // A big lake's outline: rings of 8,000 points (a ring is one Convex array), the shore ragged so
    // the simplification has work to do. One ring each is the most a full post can be made on:
    // with two, `posts.create`'s own reads pass Convex's 16 MiB, so no bigger post exists to claim.
    // The claim reads each lake once, where the create reads it more; the drawing is the send's.
    const RINGS = 1;
    const PER_RING = 8_000;
    const lakes: Id<'waterBodies'>[] = [];
    for (let k = 0; k < POST_MAX_REPORTS; k++) {
      const polygons: number[][][][] = [];
      for (let p = 0; p < RINGS; p++) {
        const ring: number[][] = [];
        const cx = -72.15 + (p % 2) * 0.06;
        const cy = 43.62 + Math.floor(p / 2) * 0.03;
        for (let i = 0; i < PER_RING; i++) {
          const a = (i / PER_RING) * Math.PI * 2;
          const r = 1 + 0.02 * Math.sin(i * 7.3) + 0.01 * Math.cos(i * 1.7);
          ring.push([cx + 0.03 * r * Math.cos(a), cy + 0.012 * r * Math.sin(a)]);
        }
        ring.push(ring[0] as number[]);
        polygons.push([ring]);
      }
      lakes.push(
        await w.t.run((ctx) =>
          ctx.db.insert('waterBodies', {
            ...lakeRow(`Big Lake ${k}`, ['NH']),
            polygon: { type: 'MultiPolygon' as const, coordinates: polygons },
          }),
        ),
      );
    }
    const { postId, reportIds } = await post(w, { bodies: lakes });
    await w.t.run(async (ctx) => {
      for (const [k, reportId] of reportIds.entries()) {
        const activityId = await ctx.db.insert('gpsActivities', {
          userId: w.pat.id,
          provider: 'native' as const,
          providerActivityId: `edge-${k}`,
          sportType: 'IceSkate',
          startTime: NOW - 2 * 60 * MIN,
          detectedAt: NOW,
          promptState: 'converted' as const,
          linkedReportId: reportId,
          path: {
            type: 'LineString' as const,
            coordinates: Array.from({ length: MAX_TRACK_POINTS }, (_, i) => [
              -72.19 + (i / MAX_TRACK_POINTS) * 0.08,
              43.62 + 0.008 * Math.sin(i / 40),
            ]),
          },
        });
        await ctx.db.patch(reportId, { activityId, showPutIn: false });
      }
    });
    const shareId = await w.t.run((ctx) =>
      ctx.db.insert('groupShares', {
        postId,
        authorId: w.pat.id,
        status: 'waiting' as const,
        day: groupShareDayOf(NOW),
        createdAt: NOW,
        sendAfter: NOW,
      }),
    );
    const claim = await w.t.mutation(internal.groupShares.claim, { shareId });
    expect(claim?.email.sections).toHaveLength(POST_MAX_REPORTS);
    expect(claim?.email.sections.every((x) => x.map !== undefined)).toBe(true);
    // The result goes back to the action: well under Convex's limit on a function's value.
    expect(JSON.stringify(claim).length).toBeLessThan(8 * 1024 * 1024);
    // And the send draws every one, each lake read on its own (the claim let go, so it claims again).
    await w.t.mutation(internal.groupShares.release, {
      shareId,
      claimedAt: claim?.claimedAt as number,
    });
    sent.length = 0;
    await w.t.action(internal.groupShareSend.send, { shareId });
    expect(sent).toHaveLength(1);
    const row = await w.t.run((ctx) => ctx.db.get(shareId));
    expect(row).toMatchObject({ status: 'sent' });
    expect(row?.maps).toHaveLength(POST_MAX_REPORTS);
  }, 120_000);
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

  test('an erased report’s map leaves every share of its post; the others’ stay', async () => {
    const w = await world();
    const { postId, reportIds } = await post(w, { bodies: [w.mascoma, w.crystal] });
    const [a, b] = reportIds as [Id<'reports'>, Id<'reports'>];
    const [fileA, fileB] = await w.t.run((ctx) =>
      Promise.all([ctx.storage.store(new Blob(['a'])), ctx.storage.store(new Blob(['b']))]),
    );
    const shareId = await w.t.run((ctx) =>
      ctx.db.insert('groupShares', {
        postId,
        authorId: w.pat.id,
        status: 'sent',
        day: groupShareDayOf(NOW),
        createdAt: NOW,
        sendAfter: NOW,
        maps: [
          { reportId: a, storageId: fileA },
          { reportId: b, storageId: fileB },
        ],
      }),
    );
    await w.t.mutation(internal.groupShares.dropReportMaps, { postId, reportId: a });
    expect((await w.t.run((ctx) => ctx.db.get(shareId)))?.maps).toEqual([
      { reportId: b, storageId: fileB },
    ]);
    expect(await w.t.run((ctx) => ctx.storage.getUrl(fileA))).toBeNull();
    expect(await w.t.run((ctx) => ctx.storage.getUrl(fileB))).not.toBeNull();
    // The last one, and the list goes; a report with no map changes nothing.
    await w.t.mutation(internal.groupShares.dropReportMaps, { postId, reportId: b });
    await w.t.mutation(internal.groupShares.dropReportMaps, { postId, reportId: a });
    expect((await w.t.run((ctx) => ctx.db.get(shareId)))?.maps).toBeUndefined();
  });

  test('an erased report’s map leaves a share past the first page of the post’s shares', async () => {
    const w = await world();
    const { postId, reportIds } = await post(w, { bodies: [w.mascoma] });
    const [a] = reportIds as [Id<'reports'>];
    const file = await w.t.run((ctx) => ctx.storage.store(new Blob(['a'])));
    // A season of canceled shares first, then the one that went, with the map.
    const late = await w.t.run(async (ctx) => {
      const row = {
        postId,
        authorId: w.pat.id,
        day: groupShareDayOf(NOW),
        createdAt: NOW,
        sendAfter: NOW,
      };
      for (let i = 0; i < REPORT_MAP_SHARES + 50; i++) {
        await ctx.db.insert('groupShares', { ...row, status: 'canceled' as const });
      }
      return ctx.db.insert('groupShares', {
        ...row,
        status: 'sent' as const,
        maps: [{ reportId: a, storageId: file }],
      });
    });
    await w.t.mutation(internal.groupShares.dropReportMaps, { postId, reportId: a });
    // The first page didn't reach it; the job goes on to the next.
    expect((await w.t.run((ctx) => ctx.db.get(late)))?.maps).toHaveLength(1);
    await runDue(w.t, NOW);
    expect((await w.t.run((ctx) => ctx.db.get(late)))?.maps).toBeUndefined();
    expect(await w.t.run((ctx) => ctx.storage.getUrl(file))).toBeNull();
  });

  test('an erased report’s map that storage refuses stays listed and is tried again', async () => {
    const w = await world();
    const { postId, reportIds } = await post(w, { bodies: [w.mascoma] });
    const [a] = reportIds as [Id<'reports'>];
    const file = await w.t.run((ctx) => ctx.storage.store(new Blob(['a'])));
    const shareId = await w.t.run((ctx) =>
      ctx.db.insert('groupShares', {
        postId,
        authorId: w.pat.id,
        status: 'sent',
        day: groupShareDayOf(NOW),
        createdAt: NOW,
        sendAfter: NOW,
        maps: [{ reportId: a, storageId: file }],
      }),
    );
    refuse.add(file);
    try {
      await w.t.mutation(internal.groupShares.dropReportMaps, { postId, reportId: a });
      expect((await w.t.run((ctx) => ctx.db.get(shareId)))?.maps).toEqual([
        { reportId: a, storageId: file },
      ]);
      expect((await jobs(w.t)).some((j) => j.name === 'groupShares:dropReportMaps')).toBe(true);
      // Still refused at the next try: it waits longer and tries again.
      await runDue(w.t, NOW + 2 * MIN);
      expect(await w.t.run((ctx) => ctx.storage.getUrl(file))).not.toBeNull();
      refuse.delete(file);
      await runDue(w.t, NOW + 60 * MIN);
      expect(await w.t.run((ctx) => ctx.storage.getUrl(file))).toBeNull();
      expect((await w.t.run((ctx) => ctx.db.get(shareId)))?.maps).toBeUndefined();
    } finally {
      refuse.clear();
    }
  });

  test('the retries never stop while storage refuses; past the eighth they log an error', async () => {
    const w = await world();
    const { postId, reportIds } = await post(w, { bodies: [w.mascoma] });
    const [a] = reportIds as [Id<'reports'>];
    const file = await w.t.run((ctx) => ctx.storage.store(new Blob(['a'])));
    await w.t.run((ctx) =>
      ctx.db.insert('groupShares', {
        postId,
        authorId: w.pat.id,
        status: 'sent',
        day: groupShareDayOf(NOW),
        createdAt: NOW,
        sendAfter: NOW,
        maps: [{ reportId: a, storageId: file }],
      }),
    );
    refuse.add(file);
    try {
      await w.t.mutation(internal.groupShares.dropReportMaps, {
        postId,
        reportId: a,
        attempt: MAP_DELETE_LOUD_AFTER + 3,
      });
      const next = (await jobs(w.t)).find((j) => j.name === 'groupShares:dropReportMaps');
      expect(next?.args[0]).toMatchObject({ attempt: MAP_DELETE_LOUD_AFTER + 4 });
      // Six hours apart at most, however many tries it has taken.
      expect((next?.scheduledTime ?? 0) - NOW).toBeCloseTo(6 * 60 * MIN, -1);
      expect(logged.some((l) => l.includes('still not deleted'))).toBe(true);
    } finally {
      refuse.clear();
    }
  });

  test('a map file no share lists is deleted, retried while storage refuses it', async () => {
    const w = await world();
    const file = await w.t.run((ctx) => ctx.storage.store(new Blob(['a'])));
    refuse.add(file);
    try {
      await w.t.mutation(internal.groupShares.deleteMapFiles, { storageIds: [file], attempt: 1 });
      expect(await w.t.run((ctx) => ctx.storage.getUrl(file))).not.toBeNull();
      const next = (await jobs(w.t)).find((j) => j.name === 'groupShares:deleteMapFiles');
      expect(next?.args[0]).toMatchObject({ storageIds: [file], attempt: 2 });
      refuse.delete(file);
      await runDue(w.t, NOW + 60 * MIN);
      expect(await w.t.run((ctx) => ctx.storage.getUrl(file))).toBeNull();
      // Late tries keep going and say so.
      const other = await w.t.run((ctx) => ctx.storage.store(new Blob(['b'])));
      refuse.add(other);
      await w.t.mutation(internal.groupShares.deleteMapFiles, {
        storageIds: [other],
        attempt: MAP_DELETE_LOUD_AFTER,
      });
      expect(logged.some((l) => l.includes('unlisted map file'))).toBe(true);
      const late = (await jobs(w.t)).filter((j) => j.name === 'groupShares:deleteMapFiles');
      expect(
        late.some((j) => (j.args[0] as { storageIds: string[] }).storageIds.includes(other)),
      ).toBe(true);
    } finally {
      refuse.clear();
    }
  });

  test('a map stored after its share is gone, and refused, is handed to the retry job', async () => {
    const w = await world();
    const { postId, reportIds } = await post(w, { bodies: [w.mascoma] });
    const [a] = reportIds as [Id<'reports'>];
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
    await w.t.run((ctx) => ctx.db.delete(shareId));
    const file = await w.t.run((ctx) => ctx.storage.store(new Blob(['a'])));
    refuse.add(file);
    try {
      const kept = await w.t.mutation(internal.groupShares.attachMaps, {
        shareId,
        claimedAt: NOW,
        maps: [{ reportId: a, storageId: file }],
      });
      expect(kept).toBe(false);
      const next = (await jobs(w.t)).find((j) => j.name === 'groupShares:deleteMapFiles');
      expect(next?.args[0]).toMatchObject({ storageIds: [file], attempt: 1 });
    } finally {
      refuse.clear();
    }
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
