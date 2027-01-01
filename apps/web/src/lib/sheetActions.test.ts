import {
  type DraftPhoto,
  filedAccess,
  limitRefusal,
  openPostSheet,
  type PostSheet,
  type SheetAction,
  sheetReducer,
  sheetSightingKey,
  unplacePhotoByHand,
} from '@skating/core';
import type { ConvexReactClient } from 'convex/react';
import { getFunctionName } from 'convex/server';
import { ConvexError } from 'convex/values';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setReportBody } from '../components/skater/sheet/sheetModel';
import { withSpot } from './accidentSpot';
import { ACCIDENT_WEB_WORDS } from './accidentWords';
import { recordBodyOutline, resetBodyOutlinesForTests } from './bodyOutlines';
import { recordLakeZone, resetLakeZonesForTests } from './lakeZones';
import { ANSWERS_LOST_WORDS, postSheetOnWeb, saveSheetEditOnWeb } from './sheetActions';
import { recordSheetTrack, resetSheetTracksForTests } from './sheetTracks';

const NOW = Date.UTC(2026, 0, 10, 20);
let seq = 0;
const mint = () => `id-${++seq}`;

vi.mock('../components/photoPipeline', () => ({
  uploadToStorage: vi.fn(async () => `storage-${Math.random().toString(36).slice(2, 8)}`),
}));

// The blobs behind the sheet's photos live in a module map; the test stands one in.
const blobs = new Map<string, File>();
vi.mock('./sheetPhotos', () => ({
  sheetPhotoBlob: (uri: string) => blobs.get(uri) ?? null,
}));

const store = vi.hoisted(() => ({
  resend: 'none' as 'none' | 'waiting' | 'sending',
  setSheetAttempt: (() => {}) as (draft: unknown) => void,
}));
vi.mock('./sheetStore', () => ({
  getSheetResend: () => store.resend,
  setSheetAttempt: (draft: unknown) => store.setSheetAttempt(draft),
}));

/** A filled one-lake Post: a quality, an ice type and an end time — D189's minimum set. */
function filled(): PostSheet {
  const post = openPostSheet('body', { waterBodyId: 'wb1', bodyName: 'Morey' }, NOW, mint);
  const first = post.reports[0] as NonNullable<(typeof post.reports)[0]>;
  return {
    ...post,
    title: 'Morey',
    body: 'Glass.',
    reports: [
      {
        ...first,
        sheet: [
          { type: 'select' as const, field: 'quality' as const, key: 'good', value: 'good' },
          {
            type: 'select' as const,
            field: 'iceTypes' as const,
            key: 'black_ice',
            value: { type: 'black_ice' },
          },
          {
            type: 'select' as const,
            field: 'endTime' as const,
            key: 'pinned',
            value: { ms: NOW - 60_000, precision: 'minute' },
          },
        ].reduce(sheetReducer, first.sheet),
      },
    ],
  };
}

/** The same Post on 1.5″, with the optional questions answered and a friendlier audience picked. */
function filledThin(): PostSheet {
  const post = filled();
  const [first] = post.reports;
  if (first === undefined) throw new Error('no report');
  const actions: SheetAction[] = [
    { type: 'select', field: 'suitability', key: 'beginner_friendly', value: 'beginner_friendly' },
    {
      type: 'select',
      field: 'thickness',
      key: 'reading:1',
      value: { method: 'measured', valueCm: 3.81 },
    },
    {
      type: 'setScalar',
      key: 'thinIceContext',
      value: { reach: 'near_shore', gear: ['ice_claws'], company: 'with_others' },
    },
  ];
  return { ...post, reports: [{ ...first, sheet: actions.reduce(sheetReducer, first.sheet) }] };
}
const THIN_SENT = {
  suitability: 'experienced_only',
  thinIceContext: { reach: 'near_shore', gear: ['ice_claws'], company: 'with_others' },
};

interface Call {
  name: string;
  args: Record<string, unknown>;
}

/** A Convex client that records every call and answers with canned ids. */
function recorder(overrides: Record<string, (args: Record<string, unknown>) => unknown> = {}) {
  const calls: Call[] = [];
  // `api.posts.create` is a proxy, not a string — `getFunctionName` is how Convex names one.
  const nameOf = (fn: unknown) => getFunctionName(fn as Parameters<typeof getFunctionName>[0]);
  const client = {
    query: vi.fn(async (fn: unknown, args: Record<string, unknown>) => {
      const name = nameOf(fn);
      calls.push({ name, args });
      return overrides[name]?.(args) ?? null;
    }),
    mutation: vi.fn(async (fn: unknown, args: Record<string, unknown>) => {
      const name = nameOf(fn);
      calls.push({ name, args });
      if (overrides[name]) return overrides[name]?.(args);
      if (name.endsWith('generateUploadUrl')) return 'https://upload.test/1';
      if (name.endsWith('create') && name.includes('photos')) return 'photo-1';
      return 'ok';
    }),
  } as unknown as ConvexReactClient;
  return { client, calls, find: (tail: string) => calls.filter((c) => c.name.includes(tail)) };
}

beforeEach(() => {
  blobs.clear();
  vi.clearAllMocks();
  store.resend = 'none';
  store.setSheetAttempt = () => {};
});

describe('postSheetOnWeb — the checkpoints', () => {
  it("writes each checkpoint onto the open sheet's attempt while its send is in flight", async () => {
    store.resend = 'sending';
    const seen: Array<{ status: string }> = [];
    store.setSheetAttempt = (draft) => seen.push(draft as { status: string });
    const { client } = recorder({
      'posts:create': () => ({ postId: 'post-1', reportIds: ['rep-1'] }),
    });
    await postSheetOnWeb(client, filled(), NOW);
    // The `creating` mark is on the record before the create goes out: a tab closed now keeps it.
    expect(seen.some((d) => d.status === 'creating')).toBe(true);
  });

  it('writes nothing when no send of the open sheet is in flight', async () => {
    const seen: unknown[] = [];
    store.setSheetAttempt = (draft) => seen.push(draft);
    const { client } = recorder({
      'posts:create': () => ({ postId: 'post-1', reportIds: ['rep-1'] }),
    });
    await postSheetOnWeb(client, filled(), NOW);
    expect(seen).toEqual([]);
  });
});

describe('postSheetOnWeb', () => {
  it('sends one transactional posts.create with the content whole', async () => {
    const { client, find } = recorder({
      'posts:create': () => ({ postId: 'post-1', reportIds: ['rep-1'] }),
    });
    const outcome = await postSheetOnWeb(client, filled(), NOW);
    expect(outcome).toEqual({ kind: 'posted', postId: 'post-1', reportId: 'rep-1' });
    const create = find('posts:create')[0];
    expect(create?.args.title).toBe('Morey');
    expect(create?.args.body).toBe('Glass.');
    const reports = create?.args.reports as Record<string, unknown>[];
    expect(reports).toHaveLength(1);
    // The content goes through whole — the fields a by-name mapping has historically dropped.
    expect(reports[0]).toMatchObject({
      waterBodyId: 'wb1',
      skateQuality: 'good',
      skateEndTime: NOW - 60_000,
      skateEndPrecision: 'minute',
      iceTypes: [{ type: 'black_ice' }],
    });
    expect(reports[0]?.idempotencyKey).toEqual(expect.any(String));
    // No box ticked, no share asked for.
    expect(create?.args).not.toHaveProperty('shareToGroups');
  });

  it('"Post and share" asks the create to share, and hands its answer back', async () => {
    const { client, find } = recorder({
      'posts:create': () => ({
        postId: 'post-1',
        reportIds: ['rep-1'],
        share: { kind: 'refused', message: 'This post can’t be shared.' },
      }),
    });
    const onShare = vi.fn();
    const outcome = await postSheetOnWeb(client, filled(), NOW, null, {
      shareToGroups: true,
      onShare,
    });
    expect(outcome).toEqual({ kind: 'posted', postId: 'post-1', reportId: 'rep-1' });
    expect(find('posts:create')[0]?.args.shareToGroups).toBe(true);
    expect(onShare).toHaveBeenCalledWith({
      kind: 'refused',
      message: 'This post can’t be shared.',
    });
    // Unticked: nothing asked, and no answer to hand back.
    const plain = recorder({ 'posts:create': () => ({ postId: 'post-2', reportIds: ['rep-2'] }) });
    const quiet = vi.fn();
    await postSheetOnWeb(plain.client, filled(), NOW, null, {
      shareToGroups: false,
      onShare: quiet,
    });
    expect(plain.find('posts:create')[0]?.args).not.toHaveProperty('shareToGroups');
    expect(quiet).not.toHaveBeenCalled();
  });

  it('a failed "Post and share" keeps the choice, and a resend without the sheet still shares', async () => {
    const failing = recorder({
      'posts:create': () => {
        throw new Error('The connection dropped.');
      },
    });
    const first = await postSheetOnWeb(failing.client, filled(), NOW, null, {
      shareToGroups: true,
      onShare: vi.fn(),
    });
    expect(first.kind).toBe('refused');
    if (first.kind !== 'refused') return;
    expect(first.draft.shareToGroups).toBe(true);
    // The host's resend after a reload passes no options: the attempt's choice stands.
    const again = recorder({ 'posts:create': () => ({ postId: 'post-1', reportIds: ['rep-1'] }) });
    const outcome = await postSheetOnWeb(again.client, filled(), NOW, first.draft);
    expect(outcome).toEqual({ kind: 'posted', postId: 'post-1', reportId: 'rep-1' });
    expect(again.find('posts:create')[0]?.args.shareToGroups).toBe(true);
  });

  it('a retry from the sheet unticked drops the share the failed attempt asked for', async () => {
    const failing = recorder({
      'posts:create': () => {
        throw new Error('The connection dropped.');
      },
    });
    const first = await postSheetOnWeb(failing.client, filled(), NOW, null, {
      shareToGroups: true,
      onShare: vi.fn(),
    });
    if (first.kind !== 'refused') throw new Error('expected a refusal');
    const again = recorder({ 'posts:create': () => ({ postId: 'post-1', reportIds: ['rep-1'] }) });
    await postSheetOnWeb(again.client, filled(), NOW, first.draft, {
      shareToGroups: false,
      onShare: vi.fn(),
    });
    expect(again.find('posts:create')[0]?.args).not.toHaveProperty('shareToGroups');
  });

  /**
   * The server's own refusals — D189's set, D199's window — come back as the sentence the server
   * would have used, because the flush asks core's rules before it spends anything.
   */
  it('a Report that cannot post is refused before a single upload', async () => {
    const bare = openPostSheet('body', { waterBodyId: 'wb1', bodyName: 'Morey' }, NOW, mint);
    const { client, find } = recorder();
    const outcome = await postSheetOnWeb(client, bare, NOW);
    expect(outcome.kind).toBe('refused');
    expect(find('posts:create')).toHaveLength(0);
    expect(find('generateUploadUrl')).toHaveLength(0);
  });

  it('a retry resumes from the failed attempt — the photo that landed is not uploaded twice', async () => {
    blobs.set('p1:full', new File([''], 'a.jpg'));
    blobs.set('p1:thumb', new File([''], 'a-t.jpg'));
    const post = filled();
    const first = post.reports[0] as NonNullable<(typeof post.reports)[0]>;
    const withPhoto: PostSheet = {
      ...post,
      reports: [
        {
          ...first,
          photos: [{ id: 'p1', fullUri: 'p1:full', thumbUri: 'p1:thumb', placeOnMap: false }],
        },
      ],
    };

    // Attempt one: the photo uploads, then the create fails.
    const failing = recorder({
      'posts:create': () => {
        throw new Error('Network request failed');
      },
    });
    const refused = await postSheetOnWeb(failing.client, withPhoto, NOW);
    expect(refused.kind).toBe('refused');
    expect(failing.find('generateUploadUrl')).toHaveLength(2); // full + thumb
    const draft = refused.kind === 'refused' ? refused.draft : null;
    expect(draft?.reports[0]?.photos[0]?.photoId).toBe('photo-1');

    // Attempt two, handed the checkpointed draft: nothing re-uploads, and the create carries the id.
    const retry = recorder({ 'posts:create': () => ({ postId: 'post-1', reportIds: ['rep-1'] }) });
    const posted = await postSheetOnWeb(retry.client, withPhoto, NOW, draft);
    expect(posted.kind).toBe('posted');
    expect(retry.find('generateUploadUrl')).toHaveLength(0);
    const reports = retry.find('posts:create')[0]?.args.reports as Record<string, unknown>[];
    expect(reports[0]?.photoIds).toEqual(['photo-1']);
  });

  it('a retry after a failed upload sends a photo taken off the map since with no coordinate (D478)', async () => {
    for (const id of ['p1', 'p2']) {
      blobs.set(`${id}:full`, new File([''], 'a.jpg'));
      blobs.set(`${id}:thumb`, new File([''], 'a-t.jpg'));
    }
    const post = filled();
    const first = post.reports[0] as NonNullable<(typeof post.reports)[0]>;
    const pinned = {
      id: 'p1',
      fullUri: 'p1:full',
      thumbUri: 'p1:thumb',
      coord: { lat: 43.64, lng: -72.13 },
      placeOnMap: true,
      placement: 'hand' as const,
    };
    const other = { id: 'p2', fullUri: 'p2:full', thumbUri: 'p2:thumb', placeOnMap: false };
    const sheetWith = (p1: DraftPhoto): PostSheet => ({
      ...post,
      reports: [{ ...first, photos: [p1, other] }],
    });
    // Attempt one: the first photo's row lands with its pin; the second's row fails.
    let rows = 0;
    const failing = recorder({
      'photos:create': () => {
        rows += 1;
        if (rows === 2) throw new Error('Network request failed');
        return `photo-${rows}`;
      },
    });
    const refused = await postSheetOnWeb(failing.client, sheetWith(pinned), NOW);
    expect(refused.kind).toBe('refused');
    expect(failing.find('photos:create')[0]?.args).toMatchObject({ placeOnMap: true });
    const draft = refused.kind === 'refused' ? refused.draft : null;
    expect(draft?.reports[0]?.photos[0]?.photoId).toBe('photo-1');

    // The author takes it off the map, and posts again.
    const changed = unplacePhotoByHand(sheetWith(pinned), 'p1');
    let fresh = 10;
    const retry = recorder({
      'photos:create': () => `photo-${++fresh}`,
      'posts:create': () => ({ postId: 'post-1', reportIds: ['rep-1'] }),
    });
    expect((await postSheetOnWeb(retry.client, changed, NOW, draft)).kind).toBe('posted');
    const created = retry.find('photos:create').map((c) => c.args);
    expect(created[0]).toMatchObject({ placeOnMap: false });
    expect(created[0]).not.toHaveProperty('coord');
    expect(retry.find('photos:remove').map((c) => c.args.photoId)).toEqual(['photo-1']);
    const reports = retry.find('posts:create')[0]?.args.reports as Record<string, unknown>[];
    expect(reports[0]?.photoIds).not.toContain('photo-1');
    expect(reports[0]?.photoIds).toHaveLength(2);
  });

  /**
   * PR #77 review: a create that went out may have landed, and the server answers its key with the
   * Post it already has — so the retry resends what went, never a draft rebuilt from a changed sheet.
   */
  it('a retry after the create went out resends it as it went', async () => {
    const post = filled();
    const lost = recorder({
      'posts:create': () => {
        throw new Error('Network request failed');
      },
    });
    const refused = await postSheetOnWeb(lost.client, post, NOW);
    const draft = refused.kind === 'refused' ? refused.draft : null;
    expect(draft?.status).toBe('creating');

    const retry = recorder({ 'posts:create': () => ({ postId: 'post-1', reportIds: ['rep-1'] }) });
    const changed: PostSheet = { ...post, title: 'Changed after the send' };
    expect((await postSheetOnWeb(retry.client, changed, NOW, draft)).kind).toBe('posted');
    const create = retry.find('posts:create')[0];
    expect(create?.args.title).toBe('Morey');
    expect(create?.args.idempotencyKey).toBe(post.idempotencyKey);
  });

  it('a retry after a failure before the create sends the sheet as it is now', async () => {
    blobs.set('p1:full', new File([''], 'a.jpg'));
    blobs.set('p1:thumb', new File([''], 'a-t.jpg'));
    const base = filled();
    const first = base.reports[0] as NonNullable<(typeof base.reports)[0]>;
    const post: PostSheet = {
      ...base,
      reports: [
        {
          ...first,
          photos: [{ id: 'p1', fullUri: 'p1:full', thumbUri: 'p1:thumb', placeOnMap: false }],
        },
      ],
    };
    // The photo's upload fails on the wire, so the create never went out.
    const stale = recorder({
      'photos:generateUploadUrl': () => {
        throw new Error('Network request failed');
      },
    });
    const refused = await postSheetOnWeb(stale.client, post, NOW);
    const draft = refused.kind === 'refused' ? refused.draft : null;
    expect(draft?.status).toBe('pending');
    expect(stale.find('posts:create')).toHaveLength(0);

    const retry = recorder({ 'posts:create': () => ({ postId: 'post-1', reportIds: ['rep-1'] }) });
    const fixed: PostSheet = { ...post, title: 'Fixed before the send' };
    expect((await postSheetOnWeb(retry.client, fixed, NOW, draft)).kind).toBe('posted');
    expect(retry.find('posts:create')[0]?.args.title).toBe('Fixed before the send');
  });

  /** D197: the chips file against the put-in once the Report exists to be their provenance. */
  it('files the access conditions after the create, with the new Report as provenance', async () => {
    const post = filled();
    const first = post.reports[0] as NonNullable<(typeof post.reports)[0]>;
    const withCondition: PostSheet = {
      ...post,
      reports: [
        {
          ...first,
          sheet: [
            { type: 'setScalar' as const, key: 'putInId' as const, value: 'put-1' },
            {
              type: 'select' as const,
              field: 'accessConditions' as const,
              key: 'plank_needed',
              value: 'plank_needed',
            },
          ].reduce(sheetReducer, first.sheet),
        },
      ],
    };
    const { client, find } = recorder({
      'posts:create': () => ({ postId: 'post-1', reportIds: ['rep-1'] }),
    });
    await postSheetOnWeb(client, withCondition, NOW);
    const filed = find('accessAlerts:create')[0];
    expect(filed?.args).toMatchObject({
      targetType: 'put_in',
      putInId: 'put-1',
      reason: 'plank_needed',
      reportId: 'rep-1',
    });
    expect(filed?.args.idempotencyKey).toEqual(expect.any(String));
  });

  /**
   * §6.2 / §6 (d): the tick-through's answers are confirmation votes, filed at Post with the end
   * time as the moment. *Didn't look* files nothing — silence is never a vote — and a vote that
   * fails must not turn a Post that landed into a refusal.
   */
  it("files the tick-through's verdicts after the Post, and never *didn't look*", async () => {
    const post = filled();
    const first = post.reports[0] as NonNullable<(typeof post.reports)[0]>;
    const ticked: PostSheet = {
      ...post,
      reports: [
        {
          ...first,
          sheet: [
            { type: 'answerPassed' as const, hazardId: 'hz-1', verdict: 'still_there' as const },
            { type: 'answerPassed' as const, hazardId: 'hz-2', verdict: 'didnt_look' as const },
          ].reduce(sheetReducer, first.sheet),
        },
      ],
    };
    const { client, find } = recorder({
      'posts:create': () => ({ postId: 'post-1', reportIds: ['rep-1'] }),
    });
    expect((await postSheetOnWeb(client, ticked, NOW)).kind).toBe('posted');
    const votes = find('hazardConfirmations:confirm');
    expect(votes).toHaveLength(1);
    expect(votes[0]?.args).not.toHaveProperty('sightings');
    expect(votes[0]?.args).toMatchObject({
      hazardId: 'hz-1',
      verdict: 'still_there',
      via: 'report_flow',
      observedAt: NOW - 60_000,
      // Its day is the report's, now and if the report's is corrected.
      fromReport: ticked.reports[0]?.idempotencyKey,
    });
    expect(ticked.reports[0]?.idempotencyKey).toBeDefined();
  });

  it('files *still there* for the hazard a sighting was said to be, and sends which it was', async () => {
    const post = filled();
    const first = post.reports[0] as NonNullable<(typeof post.reports)[0]>;
    const cove = {
      type: 'open' as const,
      where: { point: { coord: { lat: 44.7, lng: -72.05 }, radiusMeters: 75 } },
    };
    const said = (hazardId: string | null): PostSheet => ({
      ...post,
      reports: [
        {
          ...first,
          sheet: [
            {
              type: 'select' as const,
              field: 'observedFrom' as const,
              key: 'on_ice',
              value: 'on_ice',
            },
            { type: 'select' as const, field: 'sightings' as const, key: 'open', value: cove },
            {
              type: 'answerSame' as const,
              sighting: sheetSightingKey(cove) as string,
              hazardId,
            },
          ].reduce(sheetReducer, first.sheet),
        },
      ],
    });
    const sent = async (hazardId: string | null) => {
      const { client, find } = recorder({
        'posts:create': () => ({ postId: 'post-1', reportIds: ['rep-1'] }),
      });
      await postSheetOnWeb(client, said(hazardId), NOW);
      const created = find('posts:create')[0]?.args as { reports?: { sameAs?: unknown }[] };
      const [report] = created?.reports ?? [];
      return { sameAs: report?.sameAs, votes: find('hazardConfirmations:confirm') };
    };
    const same = await sent('hz-1');
    expect(same.sameAs).toEqual([{ sighting: sheetSightingKey(cove), hazardId: 'hz-1' }]);
    expect(same.votes.map((v) => v.args)).toMatchObject([
      // With the sighting it rests on, for the server to hold it to where that hazard stands by then.
      { hazardId: 'hz-1', verdict: 'still_there', observedAt: NOW - 60_000, sightings: [cove] },
    ]);
    // A different one, or no answer, is word of nobody's hazard.
    expect(await sent(null)).toEqual({ sameAs: undefined, votes: [] });
  });

  it('a vote that fails does not un-post the Post, and is said, on a saved edit too', async () => {
    const post = filled();
    const first = post.reports[0] as NonNullable<(typeof post.reports)[0]>;
    const ticked: PostSheet = {
      ...post,
      reports: [
        {
          ...first,
          sheet: sheetReducer(first.sheet, {
            type: 'answerPassed',
            hazardId: 'hz-1',
            verdict: 'fully_healed',
          }),
        },
      ],
    };
    const { client } = recorder({
      'posts:create': () => ({ postId: 'post-1', reportIds: ['rep-1'] }),
      'hazardConfirmations:confirm': () => {
        throw new Error('Hazard not found');
      },
    });
    expect(await postSheetOnWeb(client, ticked, NOW)).toEqual({
      kind: 'posted',
      postId: 'post-1',
      reportId: 'rep-1',
      notice: ANSWERS_LOST_WORDS,
    });

    const editing: PostSheet = {
      ...ticked,
      mode: { kind: 'edit', reportId: 'rep-1', postId: 'post-1' },
    };
    const said = vi.fn();
    expect(await saveSheetEditOnWeb(client, editing, [], said)).toBe('rep-1');
    expect(said).toHaveBeenCalledExactlyOnceWith(ANSWERS_LOST_WORDS);
    // Nothing to say when it went through.
    await saveSheetEditOnWeb(recorder().client, editing, [], said);
    expect(said).toHaveBeenCalledOnce();
  });
});

describe('postSheetOnWeb — a limit holds the Post (B07-2)', () => {
  const refused = () =>
    Object.assign(new Error('rate_limited'), {
      name: 'ConvexError',
      data: limitRefusal('report', NOW + 3_600_000, NOW),
    });

  it('keeps the Post with the refusal for a toast, and still files the hazard votes in it (D3)', async () => {
    const post = filled();
    const first = post.reports[0] as NonNullable<(typeof post.reports)[0]>;
    const ticked: PostSheet = {
      ...post,
      reports: [
        {
          ...first,
          sheet: sheetReducer(first.sheet, {
            type: 'answerPassed',
            hazardId: 'hz-1',
            verdict: 'still_there',
          }),
        },
      ],
    };
    const { client, find } = recorder({
      'posts:create': () => {
        throw refused();
      },
    });
    const outcome = await postSheetOnWeb(client, ticked, NOW);
    expect(outcome.kind).toBe('refused');
    if (outcome.kind !== 'refused') return;
    expect(outcome.refusal).toMatchObject({ code: 'rate_limited', limit: 'report' });
    // Back to waiting, editable: nothing was posted, so nothing reads as sent.
    expect(outcome.draft.status).toBe('pending');
    expect(find('hazardConfirmations:confirm')).toHaveLength(1);
  });

  it('a refusal that is not a limit files no votes and carries no refusal', async () => {
    const post = filled();
    const first = post.reports[0] as NonNullable<(typeof post.reports)[0]>;
    const ticked: PostSheet = {
      ...post,
      reports: [
        {
          ...first,
          sheet: sheetReducer(first.sheet, {
            type: 'answerPassed',
            hazardId: 'hz-1',
            verdict: 'still_there',
          }),
        },
      ],
    };
    const { client, find } = recorder({
      'posts:create': () => {
        throw new Error('Network down');
      },
    });
    const outcome = await postSheetOnWeb(client, ticked, NOW);
    expect(outcome.kind).toBe('refused');
    if (outcome.kind !== 'refused') return;
    expect(outcome.refusal).toBeUndefined();
    expect(find('hazardConfirmations:confirm')).toHaveLength(0);
  });
});

describe('postSheetOnWeb — a failure inside the server (B07)', () => {
  const serverError = () => new Error('[Request ID: 0123abcd] Server Error');
  function ticked(): PostSheet {
    const post = filled();
    const first = post.reports[0] as NonNullable<(typeof post.reports)[0]>;
    return {
      ...post,
      reports: [
        {
          ...first,
          sheet: sheetReducer(first.sheet, {
            type: 'answerPassed',
            hazardId: 'hz-1',
            verdict: 'still_there',
          }),
        },
      ],
    };
  }

  it('tries again, spaced out, and posts once the server answers; the votes go at the first failure', async () => {
    vi.useFakeTimers();
    try {
      let creates = 0;
      const { client, find } = recorder({
        'posts:create': () => {
          creates++;
          if (creates < 3) throw serverError();
          return { postId: 'post-1', reportIds: ['rep-1'] };
        },
      });
      const sending = postSheetOnWeb(client, ticked(), NOW);
      await vi.advanceTimersByTimeAsync(0);
      expect(creates).toBe(1);
      // The hazard vote does not wait on the retries (D3).
      expect(find('hazardConfirmations:confirm')).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(4_999);
      expect(creates).toBe(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(creates).toBe(2);
      await vi.advanceTimersByTimeAsync(20_000);
      const outcome = await sending;
      expect(outcome).toEqual({ kind: 'posted', postId: 'post-1', reportId: 'rep-1' });
      expect(creates).toBe(3);
      // The same again once there's a Report to have it: one row to a skater, so it counts once.
      const [first, landed, ...more] = find('hazardConfirmations:confirm');
      expect(landed?.args).toEqual(first?.args);
      expect(more).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ['one that got through at first and not again isn’t lost', 1, undefined],
    ['one that never got through is', 0, ANSWERS_LOST_WORDS],
  ])('of the answers sent twice, %s', async (_, taken, notice) => {
    vi.useFakeTimers();
    try {
      let [creates, votes] = [0, 0];
      const { client } = recorder({
        'posts:create': () => {
          creates++;
          if (creates < 2) throw serverError();
          return { postId: 'post-1', reportIds: ['rep-1'] };
        },
        'hazardConfirmations:confirm': () => {
          votes++;
          if (votes > taken) throw new Error('Hazard not found');
          return null;
        },
      });
      const sending = postSheetOnWeb(client, ticked(), NOW);
      await vi.advanceTimersByTimeAsync(25_000);
      expect(await sending).toEqual({
        kind: 'posted',
        postId: 'post-1',
        reportId: 'rep-1',
        ...(notice !== undefined ? { notice } : {}),
      });
      expect(votes).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('comes back with its words after the third failure in a row, the Post kept to send again', async () => {
    vi.useFakeTimers();
    try {
      const { client, find } = recorder({
        'posts:create': () => {
          throw serverError();
        },
      });
      const sending = postSheetOnWeb(client, ticked(), NOW);
      await vi.advanceTimersByTimeAsync(25_000);
      const outcome = await sending;
      expect(find('posts:create')).toHaveLength(3);
      expect(outcome.kind).toBe('refused');
      if (outcome.kind !== 'refused') return;
      expect(outcome.message).toMatch(/couldn.t be sent as it is/);
      expect(outcome.refusal).toBeUndefined();
      expect(outcome.draft.serverFailures).toBe(3);
      expect(find('hazardConfirmations:confirm')).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops after three in a tab even when its open water is not up, and says it is not (D3)', async () => {
    vi.useFakeTimers();
    try {
      const post = ticked();
      const first = post.reports[0] as NonNullable<(typeof post.reports)[0]>;
      const seen = [
        { type: 'select' as const, field: 'observedFrom' as const, key: 'on_ice', value: 'on_ice' },
        {
          type: 'select' as const,
          field: 'sightings' as const,
          key: 'open',
          value: { type: 'open', where: { sector: 'N' } },
        },
      ].reduce(sheetReducer, first.sheet);
      const { client, find } = recorder({
        'posts:create': () => {
          throw serverError();
        },
        'posts:fileSightingPins': () => {
          throw serverError();
        },
      });
      const sending = postSheetOnWeb(
        client,
        { ...post, reports: [{ ...first, sheet: seen }] },
        NOW,
      );
      await vi.advanceTimersByTimeAsync(25_000);
      const outcome = await sending;
      expect(find('posts:create')).toHaveLength(3);
      expect(find('posts:fileSightingPins')).toHaveLength(3);
      expect(outcome.kind).toBe('refused');
      if (outcome.kind !== 'refused') return;
      expect(outcome.message).toMatch(/couldn.t be sent as it is/);
      expect(outcome.message).toMatch(/isn't on the map yet/);
      expect(outcome.message).not.toMatch(/keeps trying|this phone/);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('thin ice in what is sent (D502)', () => {
  it('a new Post carries the answers, and the audience its readings allow', async () => {
    const { client, find } = recorder({
      'posts:create': () => ({ postId: 'post-1', reportIds: ['rep-1'] }),
    });
    await postSheetOnWeb(client, filledThin(), NOW);
    const args = find('posts:create')[0]?.args as { reports: unknown[] };
    expect(args.reports[0]).toMatchObject(THIN_SENT);
  });

  it('a saved edit carries them too', async () => {
    const { client, find } = recorder();
    const post = filledThin();
    await saveSheetEditOnWeb(client, {
      ...post,
      mode: { kind: 'edit', reportId: 'rep-1', postId: 'post-1' },
    });
    expect(find('reports:update')[0]?.args).toMatchObject(THIN_SENT);
  });
});

describe('saveSheetEditOnWeb', () => {
  it('refuses a sheet that is not an edit', async () => {
    const { client } = recorder();
    await expect(saveSheetEditOnWeb(client, filled())).rejects.toThrow('Not an edit');
  });

  it('sends the whole content block with the kept photos leading the new ones', async () => {
    blobs.set('p1:full', new File([''], 'a.jpg'));
    blobs.set('p1:thumb', new File([''], 'a-t.jpg'));
    const base = filled();
    const first = base.reports[0] as NonNullable<(typeof base.reports)[0]>;
    const editing: PostSheet = {
      ...base,
      mode: { kind: 'edit', reportId: 'rep-1', postId: 'post-1' },
      reports: [
        {
          ...first,
          keptPhotoIds: ['photo-kept'],
          photos: [{ id: 'p1', fullUri: 'p1:full', thumbUri: 'p1:thumb', placeOnMap: false }],
        },
      ],
    };
    const { client, find } = recorder();
    expect(await saveSheetEditOnWeb(client, editing)).toBe('rep-1');
    const update = find('reports:update')[0];
    expect(update?.args).toMatchObject({ reportId: 'rep-1', skateQuality: 'good' });
    // Last-write-wins over `photoIds`: an edit that forgot the kept ones would detach them.
    expect(update?.args.photoIds).toEqual(['photo-kept', 'photo-1']);
    expect(update?.args).not.toHaveProperty('waterBodyId');
    // The Post's words ride the same mutation, so a refusal of either half lands neither.
    expect(update?.args.post).toEqual({ title: 'Morey', body: 'Glass.' });
    expect(find('posts:update')).toHaveLength(0);
    // It didn't know what was filed at the launch, so it says nothing of it.
    expect(update?.args).not.toHaveProperty('access');
  });

  it('sends what was found at the launch only when the edit changed it', async () => {
    const base = filled();
    const first = base.reports[0] as NonNullable<(typeof base.reports)[0]>;
    const sheet = [
      { type: 'setScalar' as const, key: 'putInId' as const, value: 'pi-1' },
      {
        type: 'select' as const,
        field: 'accessConditions' as const,
        key: 'walk_in',
        value: 'walk_in',
      },
    ].reduce(sheetReducer, first.sheet);
    const editing = (access: string): PostSheet => ({
      ...base,
      mode: { kind: 'edit', reportId: 'rep-1', access },
      reports: [{ ...first, sheet }],
    });
    const { client, find } = recorder();
    await saveSheetEditOnWeb(client, editing(filedAccess(sheet)));
    await saveSheetEditOnWeb(client, editing(filedAccess(first.sheet)));
    const [same, changed] = find('reports:update');
    expect(same?.args).not.toHaveProperty('access');
    expect(changed?.args.access).toEqual({ conditions: ['walk_in'] });
  });

  it('reuses a photo row only while it says what the photo does now, else makes a fresh one (D478)', async () => {
    blobs.set('p1:full', new File([''], 'a.jpg'));
    blobs.set('p1:thumb', new File([''], 'a-t.jpg'));
    const base = filled();
    const first = base.reports[0] as NonNullable<(typeof base.reports)[0]>;
    const pin = { lat: 43.64, lng: -72.13 };
    const edit = (photo: DraftPhoto): PostSheet => ({
      ...base,
      mode: { kind: 'edit', reportId: 'rep-1', postId: 'post-1' },
      reports: [{ ...first, keptPhotoIds: [], photos: [photo] }],
    });
    const row = {
      id: 'p1',
      fullUri: 'p1:full',
      thumbUri: 'p1:thumb',
      coord: pin,
      photoId: 'photo-old',
      rowPlacement: { placeOnMap: true, coord: pin },
    };
    // Still placed where its row says: reused.
    const same = recorder();
    await saveSheetEditOnWeb(same.client, edit({ ...row, placeOnMap: true, placement: 'hand' }));
    expect(same.find('photos:create')).toHaveLength(0);
    expect(same.find('reports:update')[0]?.args.photoIds).toEqual(['photo-old']);
    // Taken off the map since: a fresh row with no coordinate, and the old one deleted.
    const off = recorder();
    await saveSheetEditOnWeb(off.client, edit({ ...row, placeOnMap: false, placement: 'off' }));
    expect(off.find('photos:create')[0]?.args).toEqual(
      expect.not.objectContaining({ coord: expect.anything() }),
    );
    expect(off.find('photos:create')[0]?.args).toMatchObject({ placeOnMap: false });
    expect(off.find('photos:remove').map((c) => c.args.photoId)).toEqual(['photo-old']);
    expect(off.find('reports:update')[0]?.args.photoIds).toEqual(['photo-1']);
    // The old row may be on the live Report (an earlier save landed, its answer lost): it goes
    // only after the update that replaces it, never before.
    const names = off.calls.map((c) => c.name);
    expect(names.findIndex((n) => n.includes('photos:remove'))).toBeGreaterThan(
      names.findIndex((n) => n.includes('reports:update')),
    );
    // The update fails: the old row stays, so the live Report never names a deleted photo.
    const refused = recorder({
      'reports:update': () => {
        throw new Error('Network request failed');
      },
    });
    await expect(
      saveSheetEditOnWeb(refused.client, edit({ ...row, placeOnMap: false, placement: 'off' })),
    ).rejects.toThrow();
    expect(refused.find('photos:create')).toHaveLength(1);
    expect(refused.find('photos:remove')).toHaveLength(0);
  });

  describe('the words under its photos, and one that is on a hazard too', () => {
    const edit = (over: Partial<PostSheet['reports'][number]>): PostSheet => {
      const base = filled();
      const first = base.reports[0] as NonNullable<(typeof base.reports)[0]>;
      return {
        ...base,
        mode: { kind: 'edit', reportId: 'rep-1' },
        reports: [{ ...first, keptPhotoIds: [], photos: [], ...over }],
      };
    };
    const onHazard: DraftPhoto = {
      id: 'p1',
      fullUri: 'p1:full',
      thumbUri: 'p1:thumb',
      placeOnMap: false,
      caption: ' The  seam ',
      photoId: 'row-1',
      hazardId: 'hz',
    };

    it('sends only what the edit changed to say', async () => {
      const { client, find } = recorder();
      await saveSheetEditOnWeb(client, edit({ keptPhotoIds: ['a', 'b'] }));
      await saveSheetEditOnWeb(
        client,
        edit({ keptPhotoIds: ['a', 'b'], keptCaptions: { a: ' New  words ', b: null, gone: 'x' } }),
      );
      const [same, changed] = find('reports:update');
      expect(same?.args).not.toHaveProperty('photoCaptions');
      expect(changed?.args.photoCaptions).toEqual([
        { photoId: 'a', caption: 'New words' },
        { photoId: 'b', caption: null },
      ]);
    });

    it('a new photo goes up with its line', async () => {
      blobs.set('p1:full', new File([''], 'a.jpg'));
      blobs.set('p1:thumb', new File([''], 'a-t.jpg'));
      const { client, find } = recorder();
      const { photoId: _row, hazardId: _hazard, ...fresh } = onHazard;
      await saveSheetEditOnWeb(client, edit({ photos: [fresh] }));
      expect(find('photos:create')[0]?.args).toMatchObject({ caption: 'The seam' });
    });

    it('puts the hazard’s own photo on the report, and uploads nothing', async () => {
      const { client, find } = recorder({ 'photos:putOnReport': () => true });
      await saveSheetEditOnWeb(client, edit({ photos: [onHazard] }));
      expect(find('photos:putOnReport')[0]?.args).toEqual({
        photoId: 'row-1',
        placeOnMap: false,
        caption: 'The seam',
      });
      expect(find('photos:create')).toHaveLength(0);
      expect(find('photos:remove')).toHaveLength(0);
      expect(find('reports:update')[0]?.args).toMatchObject({
        photoIds: ['row-1'],
        photoCaptions: [{ photoId: 'row-1', caption: 'The seam' }],
      });
    });

    it('sends the photo again when the hazard’s row is gone, and deletes nothing', async () => {
      blobs.set('p1:full', new File([''], 'a.jpg'));
      blobs.set('p1:thumb', new File([''], 'a-t.jpg'));
      const { client, find } = recorder({ 'photos:putOnReport': () => false });
      await saveSheetEditOnWeb(client, edit({ photos: [onHazard] }));
      expect(find('reports:update')[0]?.args.photoIds).toEqual(['photo-1']);
      expect(find('photos:remove')).toHaveLength(0);
    });
  });

  it('a thumbnail refused by a limit frees the full image and goes up as the refusal (B07-2)', async () => {
    blobs.set('p1:full', new File([''], 'a.jpg'));
    blobs.set('p1:thumb', new File([''], 'a-t.jpg'));
    const base = filled();
    const first = base.reports[0] as NonNullable<(typeof base.reports)[0]>;
    const editing: PostSheet = {
      ...base,
      mode: { kind: 'edit', reportId: 'rep-1', postId: 'post-1' },
      reports: [
        {
          ...first,
          photos: [{ id: 'p1', fullUri: 'p1:full', thumbUri: 'p1:thumb', placeOnMap: false }],
        },
      ],
    };
    let urls = 0;
    const refusal = limitRefusal('photoUpload', NOW + 3_600_000, NOW);
    const { client, find } = recorder({
      'photos:generateUploadUrl': () => {
        urls += 1;
        if (urls === 2)
          throw Object.assign(new Error('rate_limited'), { name: 'ConvexError', data: refusal });
        return 'https://upload.test/1';
      },
    });
    await expect(saveSheetEditOnWeb(client, editing)).rejects.toMatchObject({ data: refusal });
    await vi.waitFor(() => expect(find('photos:removeBlob')).toHaveLength(1));
    expect(find('photos:create')).toHaveLength(0);
    expect(find('reports:update')).toHaveLength(0);
  });
});

describe('postSheetOnWeb — one photo on the report and its hazard', () => {
  it('files the Post with the hazard’s own row, its line on it', async () => {
    const base = filled();
    const first = base.reports[0] as NonNullable<(typeof base.reports)[0]>;
    const post: PostSheet = {
      ...base,
      reports: [
        {
          ...first,
          photos: [
            {
              id: 'p1',
              fullUri: 'p1:full',
              thumbUri: 'p1:thumb',
              placeOnMap: false,
              caption: 'The seam',
              photoId: 'row-1',
              hazardId: 'hz',
            },
          ],
        },
      ],
    };
    const { client, find } = recorder({ 'photos:putOnReport': () => true });
    await postSheetOnWeb(client, post, NOW);
    expect(find('photos:putOnReport')[0]?.args).toEqual({
      photoId: 'row-1',
      placeOnMap: false,
      caption: 'The seam',
    });
    expect(find('photos:generateUploadUrl')).toHaveLength(0);
    expect(JSON.stringify(find('posts:create')[0]?.args)).toContain('"photoIds":["row-1"]');
  });
});

/**
 * Review 10's privacy hole: a GPX placed a photo 80 m from the launch, the reload's restore failed
 * (or the post went before the restore or the outline landed), the put-in was hidden — and the
 * photo went up at 80 m from a launch the report hides. The upload is judged as it is built now.
 */
describe('postSheetOnWeb — a track placement on a hidden put-in (D478)', () => {
  const crystal = {
    type: 'Polygon' as const,
    coordinates: [
      [
        [-72.16, 43.63],
        [-72.11, 43.63],
        [-72.11, 43.65],
        [-72.16, 43.65],
        [-72.16, 43.63],
      ],
    ],
  };
  const T = NOW - 3_600_000;
  const points = Array.from({ length: 81 }, (_, i) => ({
    lat: 43.64,
    lng: -72.145 + i * 0.00025,
    t: T + i * 10_000,
  }));
  const at = (ms: number) => ({ lat: 43.64, lng: -72.145 + ((ms - T) / 10_000) * 0.00025 });
  const trackPhoto = (id: string, ms: number) => ({
    id,
    fullUri: `${id}:full`,
    thumbUri: `${id}:thumb`,
    takenAtMs: ms,
    takenAtExact: true as const,
    coord: at(ms),
    placeOnMap: true,
    placement: 'track' as const,
  });
  function hidden(photos: ReturnType<typeof trackPhoto>[]): PostSheet {
    const post = filled();
    const first = post.reports[0] as NonNullable<(typeof post.reports)[0]>;
    for (const p of photos) {
      blobs.set(p.fullUri, new File([''], 'a.jpg'));
      blobs.set(p.thumbUri, new File([''], 'a-t.jpg'));
    }
    return {
      ...post,
      reports: [
        {
          ...first,
          activityId: 'act',
          photos,
          sheet: { ...first.sheet, scalars: { ...first.sheet.scalars, showPutIn: false } },
        },
      ],
    };
  }
  const created = (r: ReturnType<typeof recorder>) =>
    r.find('photos:create').map((c) => c.args as { placeOnMap: boolean; coord?: unknown });

  beforeEach(() => {
    resetSheetTracksForTests();
    resetBodyOutlinesForTests();
    resetLakeZonesForTests();
    recordBodyOutline('wb1', crystal);
    recordLakeZone('wb1', 'America/New_York');
  });

  it('sends no coordinate when the tab lost the track, nor when the outline isn’t here yet', async () => {
    const r = recorder({ 'posts:create': () => ({ postId: 'post-1', reportIds: ['rep-1'] }) });
    await postSheetOnWeb(r.client, hidden([trackPhoto('early', T + 40_000)]), NOW);
    expect(created(r)).toEqual([expect.objectContaining({ placeOnMap: false })]);
    expect(created(r)[0]?.coord).toBeUndefined();

    recordSheetTrack('act', points);
    resetBodyOutlinesForTests();
    const r2 = recorder({ 'posts:create': () => ({ postId: 'post-1', reportIds: ['rep-1'] }) });
    await postSheetOnWeb(r2.client, hidden([trackPhoto('mid', T + 400_000)]), NOW);
    expect(created(r2)[0]).toMatchObject({ placeOnMap: false });
    expect(created(r2)[0]?.coord).toBeUndefined();
  });

  it('with everything here, sends only what the trimmed track still places', async () => {
    recordSheetTrack('act', points);
    const r = recorder({ 'posts:create': () => ({ postId: 'post-1', reportIds: ['rep-1'] }) });
    await postSheetOnWeb(
      r.client,
      hidden([trackPhoto('early', T + 40_000), trackPhoto('mid', T + 400_000)]),
      NOW,
    );
    const [early, mid] = created(r);
    expect(early).toMatchObject({ placeOnMap: false });
    expect(early?.coord).toBeUndefined();
    expect(mid).toMatchObject({ placeOnMap: true });
    expect(mid?.coord).toBeDefined();
  });

  it('sends a placement the sheet shows unplaced (a lake change) as unplaced, though it could judge it', async () => {
    recordSheetTrack('act', points);
    recordBodyOutline('wb2', crystal);
    recordLakeZone('wb2', 'America/New_York');
    const post = hidden([trackPhoto('mid', T + 400_000)]);
    const moved = setReportBody(post, post.reports[0]?.id ?? '', {
      waterBodyId: 'wb2',
      name: 'Morey Pond',
    });
    // The sheet shows it unplaced, its track placement and coordinate kept underneath.
    expect(moved.reports[0]?.photos[0]).toMatchObject({ placeOnMap: false, placement: 'track' });
    const r = recorder({ 'posts:create': () => ({ postId: 'post-1', reportIds: ['rep-1'] }) });
    await postSheetOnWeb(r.client, moved, NOW);
    expect(created(r)).toEqual([expect.objectContaining({ placeOnMap: false })]);
    expect(created(r)[0]?.coord).toBeUndefined();
  });
});

describe('where someone went through (D503)', () => {
  const posted = () => ({ postId: 'post-1', reportIds: ['rep-1'] });
  /** The filled Post, with someone in the water at a picked spot. */
  function withAccident(spot: { hazardId?: string } | null = {}): PostSheet {
    const base = filled();
    return {
      ...base,
      reports: base.reports.map((r) => {
        const told = {
          ...r,
          sheet: sheetReducer(r.sheet, {
            type: 'setScalar',
            key: 'accident',
            value: { who: ['me'], at: NOW - 120_000, whyWeak: ['current'] },
          }),
        };
        return spot === null
          ? told
          : withSpot(told, { coord: { lat: 43.65, lng: -72.32 }, key: mint(), ...spot });
      }),
    };
  }
  const sentReport = (find: ReturnType<typeof recorder>['find']) =>
    (find('posts:create')[0]?.args as { reports: Record<string, unknown>[] } | undefined)
      ?.reports[0];

  it('goes on the map first, and the report takes that pin', async () => {
    const { client, calls, find } = recorder({
      'hazards:create': () => 'h-1',
      'posts:create': posted,
    });
    const outcome = await postSheetOnWeb(client, withAccident(), NOW);
    expect(outcome).toEqual({ kind: 'posted', postId: 'post-1', reportId: 'rep-1' });
    const order = calls.map((c) => c.name).filter((n) => /^(hazards|posts):create$/.test(n));
    expect(order).toEqual(['hazards:create', 'posts:create']);
    expect(find('hazards:create')[0]?.args).toMatchObject({ wentThroughAt: NOW - 120_000 });
    expect(sentReport(find)).toMatchObject({
      accident: { who: ['me'], whyWeak: ['current'] },
      attachHazardIds: ['h-1'],
    });
  });

  it('beside one they unticked, which the server is told of', async () => {
    const { client, find } = recorder({ 'posts:create': posted });
    const post = withAccident(null);
    const [report, ...rest] = post.reports;
    if (report === undefined) throw new Error('no report');
    await postSheetOnWeb(
      client,
      {
        ...post,
        reports: [
          { ...report, bundleCandidateIds: ['h-1', 'h-2'], unbundledHazardIds: ['h-2'] },
          ...rest,
        ],
      },
      NOW,
    );
    expect(sentReport(find)).toMatchObject({
      attachHazardIds: ['h-1'],
      leaveOutHazardIds: ['h-2'],
    });
  });

  it('is only picked up when it’s on the map already, never drawn again', async () => {
    const { client, find } = recorder({ 'posts:create': posted });
    await postSheetOnWeb(client, withAccident({ hazardId: 'h-out' }), NOW);
    expect(find('hazards:create')).toHaveLength(0);
    expect(sentReport(find)?.attachHazardIds).toEqual(['h-out']);
  });

  it('is nothing at all when none was picked', async () => {
    const { client, find } = recorder({ 'posts:create': posted });
    await postSheetOnWeb(client, withAccident(null), NOW);
    expect(find('hazards:create')).toHaveLength(0);
    expect(sentReport(find)).not.toHaveProperty('attachHazardIds');
  });

  it('refused, it never holds the story back, and they’re told', async () => {
    const { client, find } = recorder({
      'hazards:create': () => {
        throw new ConvexError('Not on this lake');
      },
      'posts:create': posted,
    });
    const outcome = await postSheetOnWeb(client, withAccident(), NOW);
    expect(outcome).toMatchObject({ kind: 'posted', notice: ACCIDENT_WEB_WORDS.pinLeftOff });
    expect(sentReport(find)).not.toHaveProperty('attachHazardIds');
  });

  it('with the connection gone, keeps both to try again together', async () => {
    const { client, find } = recorder({
      'hazards:create': () => {
        throw new TypeError('Failed to fetch');
      },
      'posts:create': posted,
    });
    const outcome = await postSheetOnWeb(client, withAccident(), NOW);
    expect(outcome.kind).toBe('refused');
    expect(find('posts:create')).toHaveLength(0);
  });

  it('a hazard drawn from the sheet goes with its report, on a post or an edit', async () => {
    const drawn = (post: PostSheet): PostSheet => ({
      ...post,
      reports: post.reports.map((r) => ({
        ...r,
        sheet: sheetReducer(r.sheet, { type: 'setScalar', key: 'hazardIds', value: ['h-7'] }),
      })),
    });
    const { client, find } = recorder({ 'posts:create': posted });
    await postSheetOnWeb(client, drawn(filled()), NOW);
    expect(sentReport(find)?.attachHazardIds).toEqual(['h-7']);
    const edited: PostSheet = { ...drawn(filled()), mode: { kind: 'edit', reportId: 'rep-1' } };
    await saveSheetEditOnWeb(client, edited, ['h-1', 'h-7']);
    expect(find('reports:update')[0]?.args).toMatchObject({ attachHazardIds: ['h-1', 'h-7'] });
  });

  it('an edit hands the report the pin it put up, and takes the section off when it’s gone', async () => {
    const edit = (post: PostSheet): PostSheet => ({
      ...post,
      mode: { kind: 'edit', reportId: 'rep-1', postId: 'post-1' },
    });
    const { client, find } = recorder();
    await saveSheetEditOnWeb(client, edit(withAccident()), ['h-1']);
    expect(find('reports:update')[0]?.args).toMatchObject({
      accident: { who: ['me'] },
      attachHazardIds: ['h-1'],
    });
    const told = withAccident(null);
    const off = {
      ...told,
      reports: told.reports.map((r) => ({
        ...r,
        sheet: sheetReducer(r.sheet, { type: 'setScalar', key: 'accident', value: undefined }),
      })),
    };
    await saveSheetEditOnWeb(client, edit(off));
    // Said as gone, since an edit that said nothing would keep it.
    expect(find('reports:update')[1]?.args).toMatchObject({ accident: null });
    expect(find('reports:update')[1]?.args).not.toHaveProperty('attachHazardIds');
  });
});
