import { describe, expect, it } from 'vitest';
import {
  classifyFlushError,
  createPostDraft,
  createReportDraft,
  type DraftPhoto,
  flushablePosts,
  flushErrorMessage,
  flushPost,
  type HazardRefResolution,
  HELD_WAKE_SLACK_MS,
  heldWakeDelayMs,
  isFlushable,
  type PostDraft,
  type PostFlushEffects,
  type PostFlushResult,
  postDraftFromLegacy,
  postDraftLabel,
  postDraftPhotoUris,
  type ReportDraft,
  referencedHazardLocalIds,
  referencedTrackIds,
  WAITING_TO_SEND_COPY,
  waitingToSendLine,
} from './draftQueue';
import { limitRefusal, photosLeftOutWords } from './rateLimits';
import { emptyReportForm, type ReportFormState } from './reportForm';

const NOW = Date.UTC(2026, 0, 10);

function photo(id: string, extra: Partial<DraftPhoto> = {}): DraftPhoto {
  return { id, fullUri: `${id}-full`, thumbUri: `${id}-thumb`, placeOnMap: false, ...extra };
}

/**
 * A form that meets the minimum set (D189, asked at flush since A10-2) — quality and one chip —
 * so the fixtures stay about the queue, not about the rule.
 */
function observedForm(opts?: Parameters<typeof emptyReportForm>[1]): ReportFormState {
  return { ...emptyReportForm(NOW, opts), skateQuality: 'good', iceTypes: ['black_ice'] };
}

function reportWith(overrides: Partial<ReportDraft> = {}, form?: ReportFormState): ReportDraft {
  return {
    ...createReportDraft({
      id: 'r1',
      idempotencyKey: 'rkey-1',
      form: form ?? observedForm(),
      waterBodyId: 'wb-1',
      bodyName: 'Morey',
    }),
    ...overrides,
  };
}

/** A one-Report Post draft — the legacy shape, and what the pre-sheet form still saves. */
function draftWith(
  overrides: Partial<PostDraft> = {},
  report: Partial<ReportDraft> = {},
  form?: ReportFormState,
): PostDraft {
  return {
    ...createPostDraft({
      id: 'd1',
      idempotencyKey: 'key-1',
      now: NOW,
      reports: [reportWith(report, form)],
    }),
    ...overrides,
  };
}

type CreatePostInput = Parameters<PostFlushEffects['createPost']>[0];

/** A recording fake for the injected effects, with optional per-call failure injection. */
function makeEffects(overrides: Partial<PostFlushEffects> = {}): {
  effects: PostFlushEffects;
  calls: {
    uploads: string[];
    rows: Array<Parameters<PostFlushEffects['createPhotoRow']>[0]>;
    posts: CreatePostInput[];
    reports: CreatePostInput['reports'];
    resolves: number;
    persisted: PostDraft[];
  };
} {
  const calls = {
    uploads: [] as string[],
    rows: [] as Array<Parameters<PostFlushEffects['createPhotoRow']>[0]>,
    posts: [] as CreatePostInput[],
    reports: [] as CreatePostInput['reports'],
    resolves: 0,
    persisted: [] as PostDraft[],
  };
  let storageSeq = 0;
  let photoSeq = 0;
  const effects: PostFlushEffects = {
    resolveBody: async () => {
      calls.resolves++;
      return 'wb-resolved';
    },
    uploadPhoto: async (uri) => {
      calls.uploads.push(uri);
      return `storage-${storageSeq++}`;
    },
    createPhotoRow: async (input) => {
      calls.rows.push(input);
      return `photo-${photoSeq++}`;
    },
    createPost: async (input) => {
      calls.posts.push(input);
      calls.reports.push(...input.reports);
      return { postId: 'post-1', reportIds: input.reports.map((_, i) => `report-${i + 1}`) };
    },
    persist: async (d) => {
      calls.persisted.push(d);
    },
    ...overrides,
  };
  return { effects, calls };
}

describe('createPostDraft / createReportDraft / isFlushable / flushablePosts', () => {
  it('creates a pending Post draft over its Reports, with now timestamps', () => {
    const d = createPostDraft({
      id: 'x',
      idempotencyKey: 'k',
      now: NOW,
      title: 'Morey',
      reports: [reportWith()],
    });
    expect(d).toMatchObject({ kind: 'post', status: 'pending', title: 'Morey', createdAt: NOW });
    expect(d.reports[0]?.photos).toEqual([]);
    expect(() => createPostDraft({ id: 'x', idempotencyKey: 'k', now: NOW, reports: [] })).toThrow(
      /at least one report/,
    );
  });

  it('treats done + permanent-error as not flushable, everything else as flushable', () => {
    expect(isFlushable(draftWith({ status: 'pending' }))).toBe(true);
    expect(isFlushable(draftWith({ status: 'uploading' }))).toBe(true);
    expect(isFlushable(draftWith({ status: 'creating' }))).toBe(true);
    expect(isFlushable(draftWith({ status: 'done' }))).toBe(false);
    expect(isFlushable(draftWith({ status: 'error' }))).toBe(false);
  });

  it('returns the flushable subset oldest-first', () => {
    const drafts: PostDraft[] = [
      draftWith({ id: 'b', status: 'pending', createdAt: 200 }),
      draftWith({ id: 'done', status: 'done', createdAt: 50 }),
      draftWith({ id: 'a', status: 'uploading', createdAt: 100 }),
      draftWith({ id: 'err', status: 'error', createdAt: 10 }),
    ];
    expect(flushablePosts(drafts).map((d) => d.id)).toEqual(['a', 'b']);
  });

  it('lists every photo file and every referenced track and hazard across the members', () => {
    const d = draftWith();
    d.reports = [
      reportWith({
        id: 'a',
        photos: [photo('p1')],
        trackDraftId: 't1',
        hazardRefs: [{ localId: 'h1' }],
      }),
      reportWith({
        id: 'b',
        photos: [photo('p2')],
        trackDraftId: 't2',
        hazardRefs: [{ hazardId: 'server-h' }, { localId: 'h2' }],
      }),
    ];
    expect(postDraftPhotoUris(d)).toEqual(['p1-full', 'p1-thumb', 'p2-full', 'p2-thumb']);
    expect([...referencedTrackIds([d])]).toEqual(['t1', 't2']);
    expect([...referencedHazardLocalIds([d])]).toEqual(['h1', 'h2']);
  });

  it('carries an edit’s activityId checkpoint, so a re-save does not re-resolve the track', () => {
    const r = reportWith({ trackDraftId: 't1' });
    expect(createReportDraft({ ...r, activityId: 'act-1' }).activityId).toBe('act-1');
    expect(createReportDraft(r)).not.toHaveProperty('activityId');
  });

  it('labels a queued Post by its title, else by its lakes in the author’s order (§9.2)', () => {
    const d = draftWith();
    d.reports = [
      reportWith({ id: 'a', bodyName: 'Lake Morey' }),
      reportWith({ id: 'b', bodyName: undefined }),
    ];
    expect(postDraftLabel(d)).toBe('Lake Morey · Unknown lake');
    expect(postDraftLabel({ ...d, title: 'Two lakes, one day' })).toBe('Two lakes, one day');
    expect(postDraftLabel({ ...d, title: '' })).toBe('Lake Morey · Unknown lake');
  });
});

describe('postDraftFromLegacy — the on-device migration', () => {
  it('lifts a pre-A10-2b row into the one-Report Post it is, keys and status intact', () => {
    const legacy = {
      ...reportWith({ id: 'old', idempotencyKey: 'old-key' }),
      status: 'error' as const,
      errorMessage: 'Water body not found',
      createdAt: 5,
      updatedAt: 9,
    };
    const post = postDraftFromLegacy(legacy);
    expect(post).toMatchObject({
      kind: 'post',
      id: 'old',
      idempotencyKey: 'old-key',
      status: 'error',
      errorMessage: 'Water body not found',
      createdAt: 5,
      updatedAt: 9,
    });
    expect(post.reports).toHaveLength(1);
    expect(post.reports[0]?.idempotencyKey).toBe('old-key');
    expect(post.reports[0]).not.toHaveProperty('status');
  });
});

describe('classifyFlushError', () => {
  it('classifies a ConvexError (by name) as permanent', () => {
    const e = new Error('invalid_report');
    e.name = 'ConvexError';
    expect(classifyFlushError(e)).toBe('permanent');
  });

  it('classifies a plain error / non-error as transient', () => {
    expect(classifyFlushError(new Error('network'))).toBe('transient');
    expect(classifyFlushError('boom')).toBe('transient');
  });

  it('a limit’s refusal is transient: the draft sends itself once the window clears (B07-2)', () => {
    const e = Object.assign(new Error('rate_limited'), {
      name: 'ConvexError',
      data: limitRefusal('report', NOW + 3_600_000, NOW),
    });
    expect(classifyFlushError(e)).toBe('transient');
  });
});

describe('flushPost — happy path', () => {
  it('uploads full+thumb, rows the photo, and creates the Post with its key and the Report with its own', async () => {
    const draft = draftWith({ title: 'Morey 1/10', body: 'Glass.' }, { photos: [photo('p1')] });
    const { effects, calls } = makeEffects();
    const res = await flushPost(draft, effects, NOW);

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.postId).toBe('post-1');
      expect(res.reportIds).toEqual(['report-1']);
      expect(res.draft.status).toBe('done');
      expect(res.draft.postId).toBe('post-1');
    }
    expect(calls.uploads).toEqual(['p1-full', 'p1-thumb']);
    expect(calls.rows).toHaveLength(1);
    expect(calls.posts).toHaveLength(1);
    expect(calls.posts[0]).toMatchObject({
      idempotencyKey: 'key-1',
      title: 'Morey 1/10',
      body: 'Glass.',
    });
    expect(calls.reports[0]?.waterBodyId).toBe('wb-1');
    expect(calls.reports[0]?.idempotencyKey).toBe('rkey-1');
    expect(calls.reports[0]?.photoIds).toEqual(['photo-0']);
  });

  it('a two-lake Post is one create with both Reports, in the author’s order', async () => {
    const draft = draftWith();
    draft.reports = [
      reportWith({ id: 'a', idempotencyKey: 'ka', waterBodyId: 'wb-a', bodyName: 'Morey' }),
      reportWith({ id: 'b', idempotencyKey: 'kb', waterBodyId: 'wb-b', bodyName: 'Fairlee' }),
    ];
    const { effects, calls } = makeEffects();
    const res = await flushPost(draft, effects, NOW);
    expect(res.ok).toBe(true);
    expect(calls.posts).toHaveLength(1);
    expect(calls.reports.map((r) => [r.waterBodyId, r.idempotencyKey])).toEqual([
      ['wb-a', 'ka'],
      ['wb-b', 'kb'],
    ]);
  });

  it('sends the geotag coord only on the placeOnMap opt-in (D42)', async () => {
    const geo = { lat: 44, lng: -73 };
    const draft = draftWith(
      {},
      { photos: [photo('a', { coord: geo, placeOnMap: true }), photo('b', { coord: geo })] },
    );
    const { effects, calls } = makeEffects();
    await flushPost(draft, effects, NOW);
    expect(calls.rows[0]?.coord).toEqual(geo); // opted in
    expect(calls.rows[1]?.coord).toBeUndefined(); // not opted in
  });

  it('carries the put-in opt-out to the server, and only the opt-out (Phase 04 #7)', async () => {
    const { effects, calls } = makeEffects();
    await flushPost(draftWith({}, {}, observedForm({ showPutIn: false })), effects, NOW);
    await flushPost(draftWith({ id: 'd2' }, {}, observedForm()), effects, NOW);
    expect(calls.reports[0]?.showPutIn).toBe(false); // the choice made offline reaches the row
    expect(calls.reports[1]).not.toHaveProperty('showPutIn'); // shown is the stored default
  });
});

describe('flushPost — coord-only resolution (Layer-2 fallback)', () => {
  it('resolves the lake from the coord and posts against it', async () => {
    const draft = draftWith({}, { waterBodyId: undefined, coord: { lat: 44, lng: -73 } });
    const { effects, calls } = makeEffects();
    const res = await flushPost(draft, effects, NOW);
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.draft.reports[0]?.waterBodyId).toBe('wb-resolved');
    expect(calls.resolves).toBe(1);
    expect(calls.reports[0]?.waterBodyId).toBe('wb-resolved');
  });

  it('parks the draft in error when no lake matches (permanent)', async () => {
    const draft = draftWith({}, { waterBodyId: undefined, coord: { lat: 44, lng: -73 } });
    const { effects, calls } = makeEffects({ resolveBody: async () => null });
    const res = await flushPost(draft, effects, NOW);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.kind).toBe('permanent');
      expect(res.draft.status).toBe('error');
      expect(res.draft.errorMessage).toMatch(/match your location/i);
    }
    expect(calls.posts).toHaveLength(0);
  });
});

describe('flushPost — failures', () => {
  it('a permanently-invalid Report fails the Post before any upload', async () => {
    // A far-future skate-end time is rejected by validateReportInput — a permanent failure.
    const badForm = { ...observedForm(), skateEndTime: NOW + 30 * 24 * 60 * 60 * 1000 };
    const draft = draftWith({}, { photos: [photo('p1')] }, badForm);
    const { effects, calls } = makeEffects();
    const res = await flushPost(draft, effects, NOW);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.kind).toBe('permanent');
      expect(res.draft.status).toBe('error');
    }
    expect(calls.uploads).toHaveLength(0);
    expect(calls.posts).toHaveLength(0);
  });

  it('one bad leg parks the whole Post, named by its lake — a two-lake day never lands as one', async () => {
    const draft = draftWith();
    draft.reports = [
      reportWith({ id: 'a', bodyName: 'Morey' }),
      reportWith({ id: 'b', bodyName: 'Fairlee' }, emptyReportForm(NOW)),
    ];
    const { effects, calls } = makeEffects();
    const res = await flushPost(draft, effects, NOW);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.message).toMatch(/^Fairlee: Before this can post/);
    expect(calls.posts).toHaveLength(0);
  });

  it('every leg is checked before any leg uploads — a sound first leg spends nothing on a Post its second leg sinks', async () => {
    const draft = draftWith();
    draft.reports = [
      reportWith({ id: 'a', bodyName: 'Morey', photos: [photo('p1'), photo('p2')] }),
      // The second leg fails the create-only rules (nothing observed) — known before any upload.
      reportWith({ id: 'b', bodyName: 'Fairlee' }, emptyReportForm(NOW)),
    ];
    const { effects, calls } = makeEffects();
    const res = await flushPost(draft, effects, NOW);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.message).toMatch(/^Fairlee: /);
    expect(calls.uploads).toEqual([]);
    expect(calls.rows).toEqual([]);
    expect(calls.posts).toEqual([]);
    // And the same when the second leg is invalid rather than under-observed.
    const invalid = draftWith();
    invalid.reports = [
      reportWith({ id: 'a', bodyName: 'Morey', photos: [photo('p1')] }),
      reportWith({ id: 'b', bodyName: 'Fairlee', waterBodyId: undefined, coord: undefined }),
    ];
    const second = makeEffects();
    expect((await flushPost(invalid, second.effects, NOW)).ok).toBe(false);
    expect(second.calls.uploads).toEqual([]);
  });

  it('a ConvexError from createPost is permanent (parks in error)', async () => {
    const draft = draftWith();
    const { effects } = makeEffects({
      createPost: async () => {
        const e = new Error('Water body not found');
        e.name = 'ConvexError';
        throw e;
      },
    });
    const res = await flushPost(draft, effects, NOW);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.kind).toBe('permanent');
      expect(res.draft.status).toBe('error');
    }
  });
});

describe('flushPost — checkpointing (no orphaned uploads on retry)', () => {
  it('checkpoints the full storageId when the thumb upload fails, then resumes', async () => {
    const draft = draftWith({}, { photos: [photo('p1')] });
    // First attempt: full uploads, thumb throws a transient (network) error.
    const first = makeEffects({
      uploadPhoto: async (uri) => {
        if (uri === 'p1-thumb') throw new Error('network dropped');
        return 'storage-full';
      },
    });
    const res1 = await flushPost(draft, first.effects, NOW);

    expect(res1.ok).toBe(false);
    if (!res1.ok) {
      expect(res1.kind).toBe('transient');
      expect(res1.draft.status).toBe('pending'); // reset for the next flush
      const p = res1.draft.reports[0]?.photos[0];
      expect(p?.fullStorageId).toBe('storage-full'); // checkpointed…
      expect(p?.thumbStorageId).toBeUndefined(); // …but the thumb didn't land
      expect(p?.photoId).toBeUndefined();
    }

    // Second attempt (reconnected): must NOT re-upload the full — only the thumb.
    const second = makeEffects();
    const res2 = await flushPost(res1.ok ? draft : res1.draft, second.effects, NOW);
    expect(res2.ok).toBe(true);
    expect(second.calls.uploads).toEqual(['p1-thumb']); // full reused from the checkpoint
    expect(second.calls.posts).toHaveLength(1);
  });

  it('reuses a fully-uploaded photo (photoId present) without re-uploading or re-rowing', async () => {
    const draft = draftWith(
      {},
      {
        photos: [
          photo('p1', {
            fullStorageId: 's',
            thumbStorageId: 't',
            photoId: 'existing-photo',
            rowPlacement: { placeOnMap: false },
          }),
        ],
      },
    );
    const { effects, calls } = makeEffects();
    const res = await flushPost(draft, effects, NOW);
    expect(res.ok).toBe(true);
    expect(calls.uploads).toHaveLength(0);
    expect(calls.rows).toHaveLength(0);
    expect(calls.reports[0]?.photoIds).toEqual(['existing-photo']);
  });

  it('uploads again a row from before its placement was recorded, never reusing it on trust (D478)', async () => {
    const draft = draftWith(
      {},
      {
        photos: [
          photo('p1', { fullStorageId: 's', thumbStorageId: 't', photoId: 'existing-photo' }),
        ],
      },
    );
    const removed: string[] = [];
    const { effects, calls } = makeEffects({
      removePhotoRow: async (id) => {
        removed.push(id);
      },
    });
    const res = await flushPost(draft, effects, NOW);
    expect(res.ok).toBe(true);
    expect(calls.uploads).toHaveLength(2);
    expect(calls.rows).toHaveLength(1);
    expect(removed).toEqual(['existing-photo']);
    expect(calls.reports[0]?.photoIds).not.toContain('existing-photo');
  });
});

describe('flushPost — linked recorded track (Phase 08, offline linkage)', () => {
  it('resolves a local track id to an activityId and attaches it to the report', async () => {
    const draft = draftWith({}, { trackDraftId: 'local-track-1' });
    const { effects, calls } = makeEffects({
      resolveActivityId: async (id) => (id === 'local-track-1' ? 'activity-9' : null),
    });
    const res = await flushPost(draft, effects, NOW);
    expect(res.ok).toBe(true);
    expect(calls.reports[0]?.activityId).toBe('activity-9');
  });

  it('a track that cannot be sent NEVER blocks the report — it just goes out without a path (D24)', async () => {
    const draft = draftWith({}, { trackDraftId: 'local-track-1' });
    const { effects, calls } = makeEffects({ resolveActivityId: async () => null });
    const res = await flushPost(draft, effects, NOW);
    expect(res.ok).toBe(true);
    expect(calls.posts).toHaveLength(1);
    expect(calls.reports[0]?.activityId).toBeUndefined();
  });

  it('checkpoints the resolved activityId, so a retry does not re-resolve it', async () => {
    const draft = draftWith({}, { trackDraftId: 'local-track-1' });
    let resolveCalls = 0;
    const { effects } = makeEffects({
      resolveActivityId: async () => {
        resolveCalls++;
        return 'activity-9';
      },
    });
    const first = await flushPost(draft, effects, NOW);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    await flushPost(first.draft, effects, NOW);
    expect(resolveCalls).toBe(1);
  });

  it('does nothing when the draft has no linked track', async () => {
    let called = false;
    const { effects, calls } = makeEffects({
      resolveActivityId: async () => {
        called = true;
        return 'nope';
      },
    });
    await flushPost(draftWith(), effects, NOW);
    expect(called).toBe(false);
    expect(calls.reports[0]?.activityId).toBeUndefined();
  });
});

describe('flushPost — the bundled hazards ride the draft (D55 / A10 §9.1)', () => {
  it('a server id passes through; a local id is resolved through the hazard queue and checkpointed', async () => {
    const draft = draftWith({}, { hazardRefs: [{ hazardId: 'srv-1' }, { localId: 'local-7' }] });
    let resolveCalls = 0;
    const { effects, calls } = makeEffects({
      resolveHazardId: async (localId) => {
        resolveCalls++;
        return localId === 'local-7' ? { kind: 'sent', hazardId: 'srv-7' } : { kind: 'gone' };
      },
    });
    const first = await flushPost(draft, effects, NOW);
    expect(first.ok).toBe(true);
    expect(calls.reports[0]?.attachHazardIds).toEqual(['srv-1', 'srv-7']);
    if (!first.ok) return;
    expect(first.draft.reports[0]?.hazardRefs).toEqual([
      { hazardId: 'srv-1' },
      { localId: 'local-7', hazardId: 'srv-7' },
    ]);
    await flushPost(first.draft, effects, NOW);
    expect(resolveCalls).toBe(1); // checkpointed, so a retry does not ask again
  });

  it('the ones they unticked are named to the server, and one still waiting holds nothing back', async () => {
    const draft = draftWith(
      {},
      { leftOutHazardRefs: [{ hazardId: 'srv-1' }, { localId: 'q7' }, { localId: 'q8' }] },
    );
    const { effects, calls } = makeEffects({
      resolveHazardId: async (localId) =>
        localId === 'q7' ? { kind: 'sent', hazardId: 'srv-7' } : { kind: 'waiting' },
    });
    expect((await flushPost(draft, effects, NOW)).ok).toBe(true);
    expect(calls.reports[0]).toMatchObject({ leaveOutHazardIds: ['srv-1', 'srv-7'] });
    expect(calls.reports[0]).not.toHaveProperty('attachHazardIds');
    // Its queue row is kept while the draft still points at it.
    expect([...referencedHazardLocalIds([draft])]).toEqual(['q7', 'q8']);
  });

  it('a hazard the author deleted from the queue is left out — there is nothing left to attach', async () => {
    const draft = draftWith({}, { hazardRefs: [{ localId: 'gone' }] });
    const { effects, calls } = makeEffects({ resolveHazardId: async () => ({ kind: 'gone' }) });
    const res = await flushPost(draft, effects, NOW);
    expect(res.ok).toBe(true);
    expect(calls.reports[0]).not.toHaveProperty('attachHazardIds');
  });

  it('a checked hazard still waiting holds the Post in the queue — never posted without it', async () => {
    const draft = draftWith(
      {},
      { hazardRefs: [{ hazardId: 'srv-1' }, { localId: 'q7' }], photos: [photo('p1')] },
    );
    let sent = false;
    const { effects, calls } = makeEffects({
      resolveHazardId: async () =>
        sent ? { kind: 'sent', hazardId: 'srv-7' } : { kind: 'waiting' },
    });
    const held = await flushPost(draft, effects, NOW);
    expect(held).toMatchObject({ ok: false, kind: 'transient' });
    expect(held.draft.status).toBe('pending');
    expect(isFlushable(held.draft)).toBe(true);
    expect(calls.uploads).toEqual([]);
    expect(calls.posts).toEqual([]);
    // The hazard sends; the next drain posts the Post with it.
    sent = true;
    const res = await flushPost(held.draft, effects, NOW);
    expect(res.ok).toBe(true);
    expect(calls.reports[0]?.attachHazardIds).toEqual(['srv-1', 'srv-7']);
  });

  it('a checked hazard the server refused parks the Post with a sentence, by lake on a two-lake day', async () => {
    const refused = 'A hazard you checked (Pressure ridge) could not be sent.';
    const base = draftWith({}, { hazardRefs: [{ localId: 'q7' }], photos: [photo('p1')] });
    const [first] = base.reports;
    if (!first) throw new Error('fixture');
    const twoLakes: PostDraft = {
      ...base,
      reports: [
        { ...first, id: 'r1', bodyName: 'Shelburne Pond', hazardRefs: [] },
        { ...first, id: 'r2', bodyName: 'Lake Iroquois' },
      ],
    };
    const { effects, calls } = makeEffects({
      resolveHazardId: async () => ({ kind: 'refused', message: refused }),
    });
    const res = await flushPost(twoLakes, effects, NOW);
    expect(res).toMatchObject({
      ok: false,
      kind: 'permanent',
      message: `Lake Iroquois: ${refused}`,
    });
    expect(res.draft.status).toBe('error');
    expect(res.draft.errorMessage).toBe(`Lake Iroquois: ${refused}`);
    expect(calls.uploads).toEqual([]);
    expect(calls.posts).toEqual([]);
  });

  it('a draft whose create was already sent is not held or parked for a hazard — it may be live', async () => {
    for (const resolution of [
      { kind: 'waiting' },
      { kind: 'refused', message: 'no' },
    ] as const satisfies readonly HazardRefResolution[]) {
      const { effects, calls } = makeEffects({ resolveHazardId: async () => resolution });
      const resumed = draftWith({ status: 'creating' }, { hazardRefs: [{ localId: 'q7' }] });
      const res = await flushPost(resumed, effects, NOW);
      expect(res.ok).toBe(true);
      expect(calls.reports[0]).not.toHaveProperty('attachHazardIds');
    }
  });

  it('a ref that resolves to nothing does not count toward the minimum set — refused before the uploads', async () => {
    const dontGo = { ...emptyReportForm(NOW), skateQuality: 'poor' as const };
    const draft = draftWith(
      {},
      { hazardRefs: [{ localId: 'gone' }], photos: [photo('p1')] },
      dontGo,
    );
    const { effects, calls } = makeEffects({ resolveHazardId: async () => ({ kind: 'gone' }) });
    const res = await flushPost(draft, effects, NOW);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.message).toMatch(/^Before this can post/);
    expect(calls.uploads).toEqual([]);
    expect(calls.posts).toEqual([]);
  });

  it('a bundled hazard is the observation the minimum set asks for (D189)', async () => {
    const dontGo = { ...emptyReportForm(NOW), skateQuality: 'poor' as const };
    const draft = draftWith({}, { hazardRefs: [{ hazardId: 'srv-1' }] }, dontGo);
    const { effects, calls } = makeEffects();
    const res = await flushPost(draft, effects, NOW);
    expect(res.ok).toBe(true);
    expect(calls.posts).toHaveLength(1);
  });
});

describe('the create-only rules at flush (A10 §9.4)', () => {
  it('a week-old draft is surfaced, not posted — and spends no uploads first', async () => {
    const { effects, calls } = makeEffects();
    const stale = draftWith({}, { photos: [photo('p1')] });
    const res = await flushPost(stale, effects, NOW + 8 * 24 * 60 * 60 * 1000);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.kind).toBe('permanent');
      expect(res.message).toBe('Reports can be posted up to a week after you got off the ice.');
    }
    expect(calls.uploads).toEqual([]);
    expect(calls.posts).toEqual([]);
  });

  it('a draft already sent once (found in `creating`) is left to the server’s dedup, not refused here', async () => {
    const { effects, calls } = makeEffects();
    const resumed = draftWith({ status: 'creating' });
    const res = await flushPost(resumed, effects, NOW + 8 * 24 * 60 * 60 * 1000);
    expect(res.ok).toBe(true);
    expect(calls.posts).toHaveLength(1); // the server answers with the existing Post (D30)
  });

  it('a create that lost its ack stays `creating`, so the retry is the server’s call — not a refusal', async () => {
    let attempts = 0;
    const { effects, calls } = makeEffects({
      createPost: async (input) => {
        attempts++;
        if (attempts === 1) throw new Error('Network request failed');
        return { postId: 'post-1', reportIds: input.reports.map((_, i) => `report-${i + 1}`) };
      },
    });
    const first = await flushPost(draftWith(), effects, NOW);
    expect(first).toMatchObject({ ok: false, kind: 'transient' });
    expect(first.draft.status).toBe('creating');
    expect(isFlushable(first.draft)).toBe(true);
    // Eight days on: a fresh create would be refused, but this one may already be live server-side.
    const second = await flushPost(first.draft, effects, NOW + 8 * 24 * 60 * 60 * 1000);
    expect(second.ok).toBe(true);
    expect(calls.uploads).toEqual([]);
  });

  it('a transient failure before the create still resets to `pending`', async () => {
    const { effects } = makeEffects({
      uploadPhoto: async () => {
        throw new Error('offline');
      },
    });
    const res = await flushPost(draftWith({}, { photos: [photo('p1')] }), effects, NOW);
    expect(res).toMatchObject({ ok: false, kind: 'transient' });
    expect(res.draft.status).toBe('pending');
  });

  it('a retry of a `creating` draft keeps the mark through a transient failure before the create', async () => {
    let calls = 0;
    const { effects, calls: made } = makeEffects({
      resolveHazardId: async () => {
        calls++;
        if (calls === 1) throw new Error('Network request failed');
        return { kind: 'sent', hazardId: 'srv-1' };
      },
    });
    const resumed = draftWith({ status: 'creating' }, { hazardRefs: [{ localId: 'q1' }] });
    const again = await flushPost(resumed, effects, NOW);
    expect(again).toMatchObject({ ok: false, kind: 'transient' });
    // Still `creating`: the fact that the create was sent survives, and every persisted step said so.
    expect(again.draft.status).toBe('creating');
    expect(made.persisted.every((d) => d.status === 'creating')).toBe(true);
    // So the next retry, past the window, is still the server's call rather than a refusal.
    const third = await flushPost(again.draft, effects, NOW + 8 * 24 * 60 * 60 * 1000);
    expect(third.ok).toBe(true);
  });

  it('a draft that says nothing is parked with what to add', async () => {
    const { effects, calls } = makeEffects();
    const res = await flushPost(draftWith({}, {}, emptyReportForm(NOW)), effects, NOW);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.message).toMatch(/^Before this can post, add how it was and one thing/);
    expect(calls.posts).toEqual([]);
  });

  it('a server refusal parks the draft with the server’s sentence, not the wire form', () => {
    const wire = new Error(
      '[Request ID: abc] Server Error Uncaught ConvexError: {"code":"minimum_set","message":"Before this can post, add how it was."}',
    );
    wire.name = 'ConvexError';
    (wire as Error & { data: unknown }).data = {
      code: 'minimum_set',
      message: 'Before this can post, add how it was.',
    };
    expect(flushErrorMessage(wire)).toBe('Before this can post, add how it was.');
    const plain = new Error('Water body not found');
    plain.name = 'ConvexError';
    (plain as Error & { data: unknown }).data = 'Water body not found';
    expect(flushErrorMessage(plain)).toBe('Water body not found');
    expect(flushErrorMessage(new TypeError('Network request failed'))).toBe(
      'Network request failed',
    );
  });
});

// ── A10-3: held drafts, sheet-shaped Reports, the condition alerts ─────────────────────────────

import {
  accessConditionFilings,
  accessConditionKey,
  isHeldDraft,
  POST_SENT_COPY,
  postCreateSent,
  reportDraftEndTime,
  reportDraftInput,
  sentWithNoAnswer,
} from './draftQueue';
import {
  emptySheet,
  type ReportSheetState,
  selectedValues,
  sheetReducer,
  sheetSightingKey,
} from './reportSheet';

/** A sheet that meets the minimum set: quality, one chip, an end time. */
function observedSheet(extra: Partial<ReportSheetState['scalars']> = {}): ReportSheetState {
  const base = emptySheet(NOW - 60_000, 'wb-1');
  const s = [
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
  ].reduce(sheetReducer, base);
  return { ...s, scalars: { ...s.scalars, ...extra } };
}

describe('held drafts (A10-3 — a draft never auto-posts)', () => {
  it('a draft is held: not flushable, not in the flush list, and says so', () => {
    const held = createPostDraft({
      id: 'd-held',
      idempotencyKey: 'k-held',
      now: NOW,
      reports: [reportWith()],
      status: 'draft',
    });
    expect(held.status).toBe('draft');
    expect(isHeldDraft(held)).toBe(true);
    expect(isFlushable(held)).toBe(false);
    expect(flushablePosts([held, draftWith()])).toHaveLength(1);
    expect(isHeldDraft(draftWith())).toBe(false);
  });
});

describe('a sent Post (PR #77 review — a change after the send would be dropped)', () => {
  it('is sent once the create went out, answered or not, and not before', () => {
    expect(postCreateSent(null)).toBe(false);
    expect(postCreateSent(undefined)).toBe(false);
    for (const status of ['draft', 'pending', 'uploading', 'error'] as const) {
      expect(postCreateSent(draftWith({ status }))).toBe(false);
    }
    // Sent, no answer: the Post may be live.
    expect(postCreateSent(draftWith({ status: 'creating' }))).toBe(true);
    // Landed, then a later step failed and put it back to `pending`: the Post is live.
    expect(postCreateSent(draftWith({ status: 'pending', postId: 'post-1' }))).toBe(true);
  });

  it('is only worth saying once the send is over, or the answer can’t come', () => {
    const sent = draftWith({ status: 'creating' });
    expect(sentWithNoAnswer(sent, { sending: true, offline: false })).toBe(false);
    expect(sentWithNoAnswer(sent, { sending: false, offline: false })).toBe(true);
    expect(sentWithNoAnswer(sent, { sending: true, offline: true })).toBe(true);
    expect(sentWithNoAnswer(sent, { sending: false, offline: true })).toBe(true);
    // Nothing of it went out, so there's nothing to say with no signal either.
    for (const draft of [null, draftWith({ status: 'pending' }), draftWith({ status: 'error' })]) {
      expect(sentWithNoAnswer(draft, { sending: false, offline: true })).toBe(false);
    }
  });

  it('says it may be up, never that it is, and where a change goes instead', () => {
    expect(POST_SENT_COPY).toMatch(/may already be up/);
    expect(POST_SENT_COPY).toMatch(/edit it from its page/);
  });
});

describe('sheet-shaped Report drafts (A10-3)', () => {
  it('a Report draft carries a sheet or a form, exactly one', () => {
    expect(() => createReportDraft({ id: 'x', idempotencyKey: 'k' })).toThrow(/exactly one/);
    expect(() =>
      createReportDraft({
        id: 'x',
        idempotencyKey: 'k',
        form: observedForm(),
        sheet: observedSheet(),
      }),
    ).toThrow(/exactly one/);
    const r = createReportDraft({ id: 'x', idempotencyKey: 'k', sheet: observedSheet() });
    expect(r.sheet).toBeDefined();
    expect(r.form).toBeUndefined();
  });

  it('reportDraftInput serializes the sheet with the resolved body; a form goes through buildReportInput', () => {
    const sheet = observedSheet({ point: { lat: 44, lng: -72 } });
    const r = createReportDraft({ id: 'x', idempotencyKey: 'k', sheet });
    const input = reportDraftInput(r, 'wb-resolved');
    expect(input?.waterBodyId).toBe('wb-resolved');
    expect(input?.iceTypes).toEqual([{ type: 'black_ice' }]);
    expect(input?.point).toEqual({ lat: 44, lng: -72 });
    expect(reportDraftEndTime(r)).toBe(NOW - 60_000);
    const legacy = reportWith();
    expect(reportDraftInput(legacy, 'wb-1')?.skateEndTime).toBe(NOW);
    expect(reportDraftEndTime(legacy)).toBe(NOW);
    expect(reportDraftInput({ ...legacy, form: undefined }, 'wb-1')).toBeNull();
    expect(reportDraftEndTime({ ...legacy, form: undefined })).toBeNaN();
  });

  it('a sheet draft flushes through the same path — one create, the sheet’s content', async () => {
    const draft = draftWith(
      {},
      createReportDraft({
        id: 'r1',
        idempotencyKey: 'rkey-1',
        sheet: observedSheet(),
        waterBodyId: 'wb-1',
      }),
    );
    const { effects, calls } = makeEffects();
    const res = await flushPost(draft, effects, NOW);
    expect(res.ok).toBe(true);
    expect(calls.reports[0]).toMatchObject({ waterBodyId: 'wb-1', skateQuality: 'good' });
  });

  it('a row with neither shape parks as permanent, before any upload', async () => {
    const draft = draftWith({}, { form: undefined, photos: [photo('p1')] });
    const { effects, calls } = makeEffects();
    const res = await flushPost(draft, effects, NOW);
    expect(res).toMatchObject({ ok: false, kind: 'permanent' });
    expect(calls.uploads).toEqual([]);
  });
});

describe('the condition alerts file after the Post (D197 / §7.2)', () => {
  it('files a line written with no chip by itself, and never beside one (D620)', () => {
    const at = { observedAt: NOW - 60_000 };
    const written = observedSheet({ putInId: 'pi-1', accessNote: ' Park on the left. ' });
    expect(accessConditionFilings(written)).toEqual([
      {
        targetType: 'put_in',
        putInId: 'pi-1',
        reason: 'other_condition',
        note: 'Park on the left.',
        noteAbout: 'place',
        ...at,
      },
    ]);
    expect(
      accessConditionFilings(
        sheetReducer(written, {
          type: 'select',
          field: 'accessConditions',
          key: 'walk_in',
          value: 'walk_in',
        }),
      ).map(({ reason, note }) => [reason, note]),
    ).toEqual([['walk_in', 'Park on the left.']]);
    // Nothing but spaces is nothing, and a line about nowhere has nowhere to go up.
    expect(accessConditionFilings(observedSheet({ putInId: 'pi-1', accessNote: '  ' }))).toEqual(
      [],
    );
    expect(accessConditionFilings(observedSheet({ accessNote: 'Park on the left.' }))).toEqual([]);
  });

  it('says what the line is about: the spot they placed, or the launch or lot (D746)', () => {
    const say = (sheet: ReportSheetState, key: 'accessNote' | 'parkingAreaId', value: string) =>
      sheetReducer(sheet, { type: 'setScalar', key, value });
    const placed = observedSheet({ point: { lat: 44, lng: -72 } });
    const ofSpot = say(say(placed, 'accessNote', 'By the bridge.'), 'parkingAreaId', 'lot-1');
    expect(accessConditionFilings(ofSpot)).toMatchObject([
      { parkingAreaId: 'lot-1', note: 'By the bridge.', noteAbout: 'spot' },
    ]);
    const ofLot = say(say(placed, 'parkingAreaId', 'lot-1'), 'accessNote', 'Two cars fit.');
    expect(accessConditionFilings(ofLot)).toMatchObject([
      { parkingAreaId: 'lot-1', note: 'Two cars fit.', noteAbout: 'place' },
    ]);
  });

  it('files a problem with the launch beside the rest, and Lot plowed against its lot (D743)', () => {
    const s = (['gate_locked', 'lot_full', 'lot_plowed'] as const).reduce<ReportSheetState>(
      (sheet, key) =>
        sheetReducer(sheet, { type: 'select', field: 'accessConditions', key, value: key }),
      observedSheet({ putInId: 'pi-1', parkingAreaId: 'lot-1' }),
    );
    expect(
      accessConditionFilings(s).map((f) => [f.reason, f.putInId ?? null, f.parkingAreaId ?? null]),
    ).toEqual([
      ['gate_locked', 'pi-1', null],
      ['lot_full', null, 'lot-1'],
      ['lot_plowed', null, 'lot-1'],
    ]);
  });

  it('accessConditionFilings targets the put-in, the lot for lot-shaped reasons, nothing with no target', () => {
    const chips = (s: ReportSheetState) =>
      [
        {
          type: 'select' as const,
          field: 'accessConditions' as const,
          key: 'plank_needed',
          value: 'plank_needed',
        },
        {
          type: 'select' as const,
          field: 'accessConditions' as const,
          key: 'icy_lot',
          value: 'icy_lot',
        },
      ].reduce(sheetReducer, s);
    expect(accessConditionFilings(chips(observedSheet()))).toEqual([]);
    expect(
      accessConditionFilings(
        chips(observedSheet({ putInId: 'pi-1', accessNote: ' plank by the ramp ' })),
      ),
    ).toEqual([
      {
        targetType: 'put_in',
        putInId: 'pi-1',
        reason: 'plank_needed',
        note: 'plank by the ramp',
        noteAbout: 'place',
        observedAt: NOW - 60_000,
      },
      {
        targetType: 'put_in',
        putInId: 'pi-1',
        reason: 'icy_lot',
        note: 'plank by the ramp',
        noteAbout: 'place',
        observedAt: NOW - 60_000,
      },
    ]);
    // A report about an accident may have no time but that one: then it's when this was seen as well.
    const at = NOW - 5_400_000;
    const noEnd = chips(observedSheet({ putInId: 'pi-1', accident: { who: ['me'], at } }));
    noEnd.fields.endTime.chips = [];
    expect(accessConditionFilings(noEnd).map((f) => f.observedAt)).toEqual([at, at]);
    // Observed when the skater got off, not when the flush happens to run.
    expect(
      accessConditionFilings(chips(observedSheet({ putInId: 'pi-1', parkingAreaId: 'lot-1' }))),
    ).toEqual([
      { targetType: 'put_in', putInId: 'pi-1', reason: 'plank_needed', observedAt: NOW - 60_000 },
      {
        targetType: 'parking_area',
        parkingAreaId: 'lot-1',
        reason: 'icy_lot',
        observedAt: NOW - 60_000,
      },
    ]);
    expect(accessConditionFilings(chips(observedSheet({ parkingAreaId: 'lot-1' })))).toEqual([
      {
        targetType: 'parking_area',
        parkingAreaId: 'lot-1',
        reason: 'plank_needed',
        observedAt: NOW - 60_000,
      },
      {
        targetType: 'parking_area',
        parkingAreaId: 'lot-1',
        reason: 'icy_lot',
        observedAt: NOW - 60_000,
      },
    ]);
    expect(accessConditionKey('rkey-1', 'icy_lot')).toBe('rkey-1:access:icy_lot');
  });

  it('files each condition with the created Report as provenance, checkpointed by reason', async () => {
    const sheet = [
      {
        type: 'select' as const,
        field: 'accessConditions' as const,
        key: 'plank_needed',
        value: 'plank_needed',
      },
      {
        type: 'select' as const,
        field: 'accessConditions' as const,
        key: 'walk_in',
        value: 'walk_in',
      },
    ].reduce(sheetReducer, observedSheet({ putInId: 'pi-1' }));
    const draft = draftWith(
      {},
      createReportDraft({ id: 'r1', idempotencyKey: 'rkey-1', sheet, waterBodyId: 'wb-1' }),
    );
    const filed: unknown[] = [];
    const { effects, calls } = makeEffects({
      createAccessAlert: async (input) => {
        filed.push(input);
      },
    });
    const res = await flushPost(draft, effects, NOW);
    expect(res.ok).toBe(true);
    expect(filed).toEqual([
      {
        targetType: 'put_in',
        putInId: 'pi-1',
        reason: 'plank_needed',
        observedAt: NOW - 60_000,
        reportId: 'report-1',
        idempotencyKey: 'rkey-1:access:plank_needed',
      },
      {
        targetType: 'put_in',
        putInId: 'pi-1',
        reason: 'walk_in',
        observedAt: NOW - 60_000,
        reportId: 'report-1',
        idempotencyKey: 'rkey-1:access:walk_in',
      },
    ]);
    const last = calls.persisted[calls.persisted.length - 1];
    expect(last?.reports[0]?.filedAccessReasons).toEqual(['plank_needed', 'walk_in']);
    expect(last?.status).toBe('done');
  });

  it('a network failure on an alert leaves the Post id checkpointed; the retry files only the rest and re-asks no create-only rule', async () => {
    const sheet = [
      {
        type: 'select' as const,
        field: 'accessConditions' as const,
        key: 'plank_needed',
        value: 'plank_needed',
      },
      {
        type: 'select' as const,
        field: 'accessConditions' as const,
        key: 'walk_in',
        value: 'walk_in',
      },
    ].reduce(sheetReducer, observedSheet({ putInId: 'pi-1' }));
    const draft = draftWith(
      {},
      createReportDraft({ id: 'r1', idempotencyKey: 'rkey-1', sheet, waterBodyId: 'wb-1' }),
    );
    let attempts = 0;
    const filed: string[] = [];
    const { effects, calls } = makeEffects({
      createAccessAlert: async (input) => {
        attempts++;
        if (attempts === 2) throw new Error('offline');
        filed.push(input.reason);
      },
    });
    const first = await flushPost(draft, effects, NOW);
    expect(first).toMatchObject({ ok: false, kind: 'transient' });
    expect(first.draft.postId).toBe('post-1');
    expect(first.draft.status).toBe('pending');
    expect(first.draft.reports[0]?.filedAccessReasons).toEqual(['plank_needed']);

    // Eight days on: the window would refuse a fresh create, but this Post is live already.
    const second = await flushPost(first.draft, effects, NOW + 8 * 24 * 60 * 60 * 1000);
    expect(second.ok).toBe(true);
    expect(filed).toEqual(['plank_needed', 'walk_in']);
    expect(calls.posts).toHaveLength(2); // the idempotent create ran again and returned the same ids
  });

  it('a server refusal on one alert skips it — the Post is live, and a plank nobody can file is not an error', async () => {
    const sheet = [
      {
        type: 'select' as const,
        field: 'accessConditions' as const,
        key: 'plank_needed',
        value: 'plank_needed',
      },
    ].reduce(sheetReducer, observedSheet({ putInId: 'pi-hidden' }));
    const draft = draftWith(
      {},
      createReportDraft({ id: 'r1', idempotencyKey: 'rkey-1', sheet, waterBodyId: 'wb-1' }),
    );
    const { effects } = makeEffects({
      createAccessAlert: async () => {
        const e = new Error('Put-in not found');
        e.name = 'ConvexError';
        throw e;
      },
    });
    const res = await flushPost(draft, effects, NOW);
    expect(res.ok).toBe(true);
    expect(res.draft.status).toBe('done');
    expect(res.draft.reports[0]?.filedAccessReasons).toEqual(['plank_needed']);
  });

  it('without the effect, nothing files and the flush is unchanged', async () => {
    const sheet = [
      {
        type: 'select' as const,
        field: 'accessConditions' as const,
        key: 'plank_needed',
        value: 'plank_needed',
      },
    ].reduce(sheetReducer, observedSheet({ putInId: 'pi-1' }));
    const draft = draftWith(
      {},
      createReportDraft({ id: 'r1', idempotencyKey: 'rkey-1', sheet, waterBodyId: 'wb-1' }),
    );
    const { effects } = makeEffects();
    const res = await flushPost(draft, effects, NOW);
    expect(res.ok).toBe(true);
    expect(res.draft.reports[0]?.filedAccessReasons).toBeUndefined();
  });
});

describe('the Post’s own photos (A10-7, step 8)', () => {
  const pool = (over: Partial<DraftPhoto>): DraftPhoto => ({
    id: 'pool-1',
    fullUri: 'file:///pool-full.jpg',
    thumbUri: 'file:///pool-thumb.jpg',
    placeOnMap: false,
    ...over,
  });

  it('refuses a pool photo nobody has placed, before any upload', async () => {
    const { effects, calls } = makeEffects();
    const result = await flushPost(draftWith({ photos: [pool({})] }), effects, NOW);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.kind).toBe('permanent');
    expect(result.message).toMatch(/One photo isn't on a lake yet/);
    expect(calls.uploads).toHaveLength(0);
  });

  it('uploads a put-in photo after the Post lands and attaches it, checkpointing as it goes', async () => {
    const attached: Array<{ photoId: string; target: { kind: string; id: string } }> = [];
    const { effects, calls } = makeEffects({
      attachAccessPhoto: async (input) => {
        attached.push(input);
      },
    });
    const draft = draftWith({ photos: [pool({ attachTo: { kind: 'put_in', id: 'launch-1' } })] });
    const result = await flushPost(draft, effects, NOW);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(calls.uploads).toEqual(['file:///pool-full.jpg', 'file:///pool-thumb.jpg']);
    // Never placed and never located: the launch's location is the launch's.
    expect(calls.rows[0]).toEqual({
      storageId: 'storage-0',
      thumbStorageId: 'storage-1',
      placeOnMap: false,
    });
    expect(attached).toEqual([{ photoId: 'photo-0', target: { kind: 'put_in', id: 'launch-1' } }]);
    expect(result.draft.photos?.[0]).toMatchObject({ photoId: 'photo-0', attachedAccess: true });
    expect(result.draft.status).toBe('done');
    // The Post's own photos are not the Report's.
    expect(calls.reports[0]?.photoIds).toEqual([]);
  });

  it('never attaches a placed row to a launch: a Report photo sent there since is uploaded again (D478)', async () => {
    const attached: string[] = [];
    const removed: string[] = [];
    const { effects, calls } = makeEffects({
      attachAccessPhoto: async (input) => {
        attached.push(input.photoId);
      },
      removePhotoRow: async (id) => {
        removed.push(id);
      },
    });
    const placedRow = {
      fullStorageId: 'f-old',
      thumbStorageId: 't-old',
      photoId: 'row-placed',
      rowPlacement: { placeOnMap: true, coord: { lat: 43.6, lng: -72.1 } },
    };
    const keptRow = { photoId: 'row-launch', rowPlacement: { placeOnMap: false } };
    const draft = draftWith({
      photos: [
        pool({ id: 'moved', attachTo: { kind: 'put_in', id: 'launch-1' }, ...placedRow }),
        pool({ id: 'kept', attachTo: { kind: 'put_in', id: 'launch-1' }, ...keptRow }),
      ],
    });
    const result = await flushPost(draft, effects, NOW);
    expect(result.ok).toBe(true);
    expect(removed).toEqual(['row-placed']);
    expect(calls.rows).toEqual([expect.objectContaining({ placeOnMap: false })]);
    expect(attached).toEqual(['photo-0', 'row-launch']);
  });

  it('never deletes an earlier build’s launch row, which may be attached already: a fresh one goes (D478)', async () => {
    // An earlier build attached its row and the answer was lost (`attachedAccess` never written),
    // and it kept no record of what the row was made with. It may be this launch's photo now, so
    // it is left as it is; a fresh, unplaced row is made and attached in its place.
    const attached: string[] = [];
    const removed: string[] = [];
    const { effects, calls } = makeEffects({
      attachAccessPhoto: async (input) => {
        attached.push(input.photoId);
      },
      removePhotoRow: async (id) => {
        removed.push(id);
      },
    });
    const draft = draftWith({
      photos: [
        pool({
          attachTo: { kind: 'put_in', id: 'launch-1' },
          fullStorageId: 'f-old',
          thumbStorageId: 't-old',
          photoId: 'row-earlier',
        }),
      ],
    });
    const result = await flushPost(draft, effects, NOW);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(removed).toEqual([]);
    expect(calls.uploads).toEqual(['file:///pool-full.jpg', 'file:///pool-thumb.jpg']);
    expect(calls.rows).toEqual([expect.objectContaining({ placeOnMap: false })]);
    expect(calls.rows[0]).not.toHaveProperty('coord');
    expect(attached).toEqual(['photo-0']);
    expect(result.draft.photos?.[0]).toMatchObject({
      photoId: 'photo-0',
      rowPlacement: { placeOnMap: false },
      attachedAccess: true,
    });
  });

  it('skips a refused attach (the cap) but retries a transient one, resuming from the checkpoint', async () => {
    let attempts = 0;
    const { effects, calls } = makeEffects({
      attachAccessPhoto: async () => {
        attempts++;
        if (attempts === 1) throw new TypeError('Failed to fetch');
      },
    });
    const draft = draftWith({
      photos: [pool({ attachTo: { kind: 'parking_area', id: 'lot-1' } })],
    });
    const first = await flushPost(draft, effects, NOW);
    expect(first.ok).toBe(false);
    if (first.ok) return;
    expect(first.kind).toBe('transient');
    // The photo is uploaded and its row exists; the retry attaches without re-uploading.
    const second = await flushPost(first.draft, effects, NOW);
    expect(second.ok).toBe(true);
    expect(calls.uploads).toHaveLength(2);
    expect(attempts).toBe(2);

    const refusing = makeEffects({
      attachAccessPhoto: async () => {
        const e = new Error('An access point carries at most 4 photos');
        e.name = 'ConvexError';
        throw e;
      },
    });
    const third = await flushPost(draft, refusing.effects, NOW);
    expect(third.ok).toBe(true);
    if (!third.ok) return;
    expect(third.draft.photos?.[0]?.attachedAccess).toBe(true);
  });

  it('the pool’s files are the draft’s files too — freed with the Reports’ after a flush', () => {
    const draft = draftWith({ photos: [pool({ attachTo: { kind: 'put_in', id: 'launch-1' } })] });
    expect(postDraftPhotoUris(draft)).toEqual(
      expect.arrayContaining(['file:///pool-full.jpg', 'file:///pool-thumb.jpg']),
    );
  });

  it('a photo the sheet never sent anywhere is not a refusal on a draft from before A10-7', async () => {
    const { effects } = makeEffects();
    const result = await flushPost(draftWith({}), effects, NOW);
    expect(result.ok).toBe(true);
  });
});

// ── B07-2: the limits ──────────────────────────────────────────────────────────────────────────

import fc from 'fast-check';
import { postFilesHazard } from './draftQueue';
import type { ReportInput } from './report';

const HOUR_MS = 3_600_000;

/** A limit's refusal as the client receives it: a `ConvexError` whose data is the refusal. */
function limitError(action: 'report' | 'photoUpload' = 'report'): Error {
  return Object.assign(new Error('rate_limited'), {
    name: 'ConvexError',
    data: limitRefusal(action, NOW + HOUR_MS, NOW),
  });
}

describe('flushPost — a limit’s refusal (B07-2)', () => {
  it('a create the report limit refused goes back to `pending`: not sent, editable, its rules asked again', async () => {
    const { effects } = makeEffects({
      createPost: async () => {
        throw limitError();
      },
    });
    const res = await flushPost(draftWith({}, { photos: [photo('p1')] }), effects, NOW);
    expect(res).toMatchObject({ ok: false, kind: 'transient', refusal: { limit: 'report' } });
    expect(res.draft.status).toBe('pending');
    expect(postCreateSent(res.draft)).toBe(false);
    expect(isFlushable(res.draft)).toBe(true);
    // The photos that landed stay checkpointed for the retry.
    expect(res.draft.reports[0]?.photos[0]?.photoId).toBeDefined();
    // Past the week, the retry is refused as stale rather than posted: no Post was ever written.
    const late = makeEffects();
    const again = await flushPost(res.draft, late.effects, NOW + 8 * 24 * HOUR_MS);
    expect(again).toMatchObject({ ok: false, kind: 'permanent' });
    expect(late.calls.posts).toEqual([]);
  });

  it('the queue says the limit’s own words while it holds a Post, never "sending now"', async () => {
    const { effects } = makeEffects({
      createPost: async () => {
        throw limitError();
      },
    });
    const held = await flushPost(draftWith({}), effects, NOW);
    const words = limitRefusal('report', NOW + HOUR_MS, NOW).message;
    expect(held.draft.limitMessage).toBe(words);
    expect(waitingToSendLine([draftWith({ id: 'other' }), held.draft], false)).toBe(words);
    expect(waitingToSendLine([held.draft], true)).toBe(WAITING_TO_SEND_COPY.offline);
    // The next flush that gets through clears it.
    const sent = await flushPost(held.draft, makeEffects().effects, NOW);
    expect(sent.draft.limitMessage).toBeUndefined();
    expect(waitingToSendLine([draftWith({})], false)).toBe(WAITING_TO_SEND_COPY.online);
  });

  it('a draft found in `creating` and then refused by the limit was never written: back to `pending`', async () => {
    const { effects } = makeEffects({
      createPost: async () => {
        throw limitError();
      },
    });
    const res = await flushPost(draftWith({ status: 'creating' }), effects, NOW);
    expect(res.draft.status).toBe('pending');
    expect(postCreateSent(res.draft)).toBe(false);
  });

  it('a photo limit holds a plain post in the queue, sending nothing', async () => {
    const { effects, calls } = makeEffects({
      uploadPhoto: async () => {
        throw limitError('photoUpload');
      },
    });
    const res = await flushPost(draftWith({}, { photos: [photo('p1')] }), effects, NOW);
    expect(res).toMatchObject({ ok: false, kind: 'transient', refusal: { limit: 'photoUpload' } });
    expect(res.draft.status).toBe('pending');
    expect(calls.posts).toEqual([]);
  });

  it('a post with a hazard goes without the photos a limit held back, says so, and frees the halves that landed', async () => {
    const freed: string[] = [];
    let uploads = 0;
    const { effects, calls } = makeEffects({
      // The first photo goes; the second's thumbnail is refused, after its full image landed.
      uploadPhoto: async (uri) => {
        uploads++;
        if (uploads >= 4) throw limitError('photoUpload');
        return `storage-${uri}`;
      },
      removeBlob: async (id) => {
        freed.push(id);
      },
    });
    const draft = draftWith(
      {},
      { hazardRefs: [{ hazardId: 'srv-1' }], photos: [photo('p1'), photo('p2'), photo('p3')] },
    );
    const res = await flushPost(draft, effects, NOW);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(calls.reports[0]?.photoIds).toHaveLength(1);
    expect(calls.reports[0]?.attachHazardIds).toEqual(['srv-1']);
    expect(res.notice).toBe(
      "Your post is up. 2 photos didn't go with it, since you've added a lot of photos this hour. You can add them from your photos later by editing your report.",
    );
    expect(freed).toEqual(['storage-p2-full']);
    // Asked once: the third photo was never tried.
    expect(uploads).toBe(4);
  });

  it('for any photo the limit refuses first, a post with a hazard is sent (property, D3)', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 0, max: 5 }),
        fc.integer({ min: 0, max: 12 }),
        async (photos, refuseFrom) => {
          let uploads = 0;
          const { effects, calls } = makeEffects({
            uploadPhoto: async (uri) => {
              if (uploads++ >= refuseFrom) throw limitError('photoUpload');
              return `s-${uri}`;
            },
            removeBlob: async () => {},
          });
          const draft = draftWith(
            {},
            {
              hazardRefs: [{ hazardId: 'srv-1' }],
              photos: Array.from({ length: photos }, (_, i) => photo(`p${i}`)),
            },
          );
          const res = await flushPost(draft, effects, NOW);
          expect(res.ok).toBe(true);
          expect(calls.posts).toHaveLength(1);
          const sent = calls.reports[0]?.photoIds.length ?? 0;
          expect(sent).toBe(Math.min(photos, Math.floor(refuseFrom / 2)));
          if (res.ok) expect(res.notice !== undefined).toBe(sent < photos);
        },
      ),
    );
  });

  it('files a hazard: a bundled one, or a sighting with a place that pins one', () => {
    const input = (sightings?: ReportInput['sightings']) => ({
      input: sightings !== undefined ? { sightings } : {},
      attachHazardIds: [],
    });
    expect(postFilesHazard([{ input: {}, attachHazardIds: ['h1'] }])).toBe(true);
    expect(postFilesHazard([input([{ type: 'open', where: { sector: 'S' } }])])).toBe(true);
    expect(postFilesHazard([input([{ type: 'open' }]), input(['open'])])).toBe(false);
    expect(postFilesHazard([input([{ type: 'frozen', where: { sector: 'S' } }])])).toBe(false);
    expect(postFilesHazard([])).toBe(false);
    // An author whose hazards are restricted files none, as the server reads it.
    expect(postFilesHazard([{ input: {}, attachHazardIds: ['h1'] }], false)).toBe(false);
  });

  it('a restricted author’s post is held by a photo limit like any plain post, as the server would hold it', async () => {
    let asked = 0;
    const { effects, calls } = makeEffects({
      uploadPhoto: async () => {
        throw limitError('photoUpload');
      },
      canPostHazards: async () => {
        asked++;
        return false;
      },
    });
    const draft = draftWith({}, { hazardRefs: [{ hazardId: 'srv-1' }], photos: [photo('p1')] });
    const res = await flushPost(draft, effects, NOW);
    expect(res).toMatchObject({ ok: false, kind: 'transient', refusal: { limit: 'photoUpload' } });
    expect(calls.posts).toEqual([]);
    expect(asked).toBe(1);
    // Never asked of a post that files no hazard by its content; an answer that fails reads as yes.
    const plain = makeEffects({
      canPostHazards: async () => {
        asked++;
        return true;
      },
    });
    await flushPost(draftWith({}), plain.effects, NOW);
    expect(asked).toBe(1);
    const failing = makeEffects({
      uploadPhoto: async () => {
        throw limitError('photoUpload');
      },
      canPostHazards: async () => {
        throw new TypeError('Failed to fetch');
      },
      removeBlob: async () => {},
    });
    const sent = await flushPost(draft, failing.effects, NOW);
    expect(sent.ok).toBe(true);
  });
});

// ── B07-2: what a live Post's left-out photos leave behind ─────────────────────────────────────

describe('flushPost — left-out photos after the create (B07-2, D3)', () => {
  const launch = (id: string): DraftPhoto => ({
    id,
    fullUri: `${id}-full`,
    thumbUri: `${id}-thumb`,
    placeOnMap: false,
    attachTo: { kind: 'put_in', id: 'launch-1' },
  });
  /** Every storage id a draft still names, on its Reports and in its pool. */
  const named = (d: PostDraft): string[] =>
    [...d.reports.flatMap((r) => r.photos), ...(d.photos ?? [])].flatMap((p) =>
      [p.fullStorageId, p.thumbStorageId].filter((id): id is string => id !== undefined),
    );

  it('a launch photo the limit refuses after the Post landed is left out, not a failed post', async () => {
    const freed: string[] = [];
    let uploads = 0;
    const { effects, calls } = makeEffects({
      // The Report's first photo goes; the second's thumbnail is refused, and so is the pool's.
      uploadPhoto: async (uri) => {
        if (++uploads >= 4) throw limitError('photoUpload');
        return `storage-${uri}`;
      },
      removeBlob: async (id) => {
        freed.push(id);
      },
      attachAccessPhoto: async () => {},
    });
    const draft = draftWith(
      { photos: [launch('l1'), launch('l2')] },
      { hazardRefs: [{ hazardId: 'srv-1' }], photos: [photo('p1'), photo('p2')] },
    );
    const res = await flushPost(draft, effects, NOW);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(calls.posts).toHaveLength(1);
    expect(res.draft.status).toBe('done');
    expect(res.notice).toBe(photosLeftOutWords('post', 3));
    expect(freed).toEqual(['storage-p2-full']);
    expect(res.draft.photos?.map((p) => p.attachedAccess)).toEqual([false, false]);
    // The save that freed a file forgot it first: no later draft names it.
    const at = calls.persisted.findIndex((d) => d.postId !== undefined);
    for (const d of calls.persisted.slice(at)) expect(named(d)).not.toContain('storage-p2-full');
  });

  it('a failure after the create: the retry uploads nothing left out, and still says what didn’t go', async () => {
    let uploads = 0;
    let attaches = 0;
    const { effects, calls } = makeEffects({
      uploadPhoto: async (uri) => {
        // The Report's second photo is refused whole; the pool's photo goes.
        if (uri.startsWith('p2')) throw limitError('photoUpload');
        uploads++;
        return `storage-${uri}`;
      },
      removeBlob: async () => {},
      attachAccessPhoto: async () => {
        if (++attaches === 1) throw new TypeError('Failed to fetch');
      },
      createPost: async (input) => {
        calls.posts.push(input);
        return { postId: 'post-1', reportIds: ['report-1'] };
      },
    });
    const draft = draftWith(
      { photos: [launch('l1')] },
      { hazardRefs: [{ hazardId: 'srv-1' }], photos: [photo('p1'), photo('p2')] },
    );
    const first = await flushPost(draft, effects, NOW);
    expect(first).toMatchObject({ ok: false, kind: 'transient' });
    if (first.ok) return;
    expect(first.draft.postId).toBe('post-1');
    const uploadsBefore = uploads;
    const second = await flushPost(first.draft, effects, NOW);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(uploads).toBe(uploadsBefore);
    expect(second.notice).toBe(photosLeftOutWords('post', 1));
    // The retry's create carried exactly what the first did; the server answered with the same Post.
    expect(calls.posts[1]?.reports[0]?.photoIds).toEqual(calls.posts[0]?.reports[0]?.photoIds);
  });

  it('a create answered but its answer lost: the retry leaves the unsent photos out and frees their halves', async () => {
    const freed: string[] = [];
    let landed = false;
    let uploads = 0;
    const { effects, calls } = makeEffects({
      uploadPhoto: async (uri) => {
        if (++uploads >= 4) throw limitError('photoUpload');
        return `storage-${uri}`;
      },
      removeBlob: async (id) => {
        freed.push(id);
      },
      createPost: async (input) => {
        calls.posts.push(input);
        if (!landed) {
          landed = true;
          throw new TypeError('Failed to fetch');
        }
        return { postId: 'post-1', reportIds: ['report-1'] };
      },
    });
    const draft = draftWith(
      {},
      { hazardRefs: [{ hazardId: 'srv-1' }], photos: [photo('p1'), photo('p2')] },
    );
    const first = await flushPost(draft, effects, NOW);
    expect(first).toMatchObject({ ok: false, kind: 'transient' });
    if (first.ok) return;
    expect(first.draft.status).toBe('creating');
    const second = await flushPost(first.draft, effects, NOW);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(uploads).toBe(4); // nothing more went up for the live Post
    expect(second.notice).toBe(photosLeftOutWords('post', 1));
    expect(freed).toEqual(['storage-p2-full']);
    expect(named(second.draft)).not.toContain('storage-p2-full');
  });

  // Mutation-checked: dropping `createSent` from the left-out test, the cleared ids from the save
  // that frees them, or the limit catch at step 8 each fails a run of this.
  it('wherever a failure falls: a live Post never ends as an error, no freed file is named again, and the person is told (property)', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 0, max: 3 }),
        fc.integer({ min: 0, max: 2 }),
        fc.integer({ min: 0, max: 14 }),
        fc.integer({ min: 0, max: 30 }),
        fc.boolean(),
        fc.boolean(),
        async (reportPhotos, poolPhotos, refuseFrom, failAt, lostAnswer, clears) => {
          const removed = new Set<string>();
          const server: { photoIds: string[] | null; attached: string[] } = {
            photoIds: null,
            attached: [],
          };
          let calls = 0;
          let uploads = 0;
          let seq = 0;
          let failed = false;
          /** Which flush this is: with `clears`, the photo limit's window has emptied after the first. */
          let flush = 0;
          /** One transient failure, at the `failAt`-th call to the outside world. */
          const maybeFail = () => {
            if (!failed && calls++ === failAt) {
              failed = true;
              throw new TypeError('Failed to fetch');
            }
          };
          const effects: PostFlushEffects = {
            resolveBody: async () => 'wb-1',
            uploadPhoto: async () => {
              maybeFail();
              if (uploads++ >= refuseFrom && !(clears && flush > 0))
                throw limitError('photoUpload');
              return `s-${seq++}`;
            },
            createPhotoRow: async (input) => {
              maybeFail();
              expect(removed.has(input.storageId) || removed.has(input.thumbStorageId)).toBe(false);
              return `row-${seq++}`;
            },
            createPost: async (input) => {
              const reportsIn = input.reports;
              const lands = () => {
                if (server.photoIds === null) server.photoIds = reportsIn[0]?.photoIds ?? [];
              };
              if (!failed && calls === failAt && lostAnswer) {
                calls++;
                failed = true;
                lands();
                throw new TypeError('Failed to fetch');
              }
              maybeFail();
              lands();
              return { postId: 'post-1', reportIds: ['report-1'] };
            },
            attachAccessPhoto: async ({ photoId }) => {
              maybeFail();
              if (!server.attached.includes(photoId)) server.attached.push(photoId);
            },
            removeBlob: async (id) => {
              removed.add(id);
            },
            persist: async (d) => {
              for (const id of named(d)) expect(removed.has(id)).toBe(false);
            },
          };
          let d = draftWith(
            {
              photos: Array.from({ length: poolPhotos }, (_, i) => launch(`l${i}`)),
            },
            {
              hazardRefs: [{ hazardId: 'srv-1' }],
              photos: Array.from({ length: reportPhotos }, (_, i) => photo(`p${i}`)),
            },
          );
          let res: PostFlushResult | null = null;
          for (flush = 0; flush < 4; flush++) {
            res = await flushPost(d, effects, NOW);
            d = res.draft;
            if (res.ok) break;
            expect(res.kind).toBe('transient');
          }
          expect(res?.ok).toBe(true);
          if (!res?.ok) return;
          const didntGo =
            reportPhotos + poolPhotos - (server.photoIds?.length ?? 0) - server.attached.length;
          expect(res.notice).toBe(didntGo > 0 ? photosLeftOutWords('post', didntGo) : undefined);
        },
      ),
      { numRuns: 300 },
    );
  });
});

describe('heldWakeDelayMs — when a drain wakes for Posts a limit held (B07-2)', () => {
  it('is null when nothing was held, or no refusal names a time', () => {
    expect(heldWakeDelayMs([], NOW)).toBeNull();
    expect(heldWakeDelayMs([null, null], NOW)).toBeNull();
  });

  it('wakes a little after the soonest window ends', () => {
    expect(heldWakeDelayMs([NOW + 60_000, null, NOW + 3_600_000], NOW)).toBe(
      60_000 + HELD_WAKE_SLACK_MS,
    );
  });

  it('never asks for a past time, and never past what a timer can hold', () => {
    expect(heldWakeDelayMs([NOW - 1_000], NOW)).toBe(HELD_WAKE_SLACK_MS);
    expect(heldWakeDelayMs([NOW + 90 * 86_400_000], NOW)).toBe(2 ** 31 - 1);
  });
});

import {
  DELETE_WITH_PINS_WORDS,
  HAZARD_RETRY_WAITS_MS,
  HAZARD_SERVER_TROUBLE_WORDS,
  isDue,
  nextRetryAt,
  PermanentFlushError,
  postHasPinsOut,
  postPinState,
  postServerFailureWords,
  postStillTryingWords,
  reportPinKeys,
  reportPinState,
  retryKindOf,
  SERVER_FAILURE_MESSAGE,
  SERVER_FAILURE_TRIES,
  SERVER_RETRY_WAITS_MS,
  SERVER_TROUBLE_WORDS,
  STRANDED_PIN_WORDS,
  serverFailureIn,
  serverRetryAt,
} from './draftQueue';
import { retryingAfterServerFailures } from './hazardQueue';
import { POST_MAX_PHOTOS } from './post';
import { REPORT_MAX_PHOTOS } from './report';

/** What a deployment sends back when a function it ran fails (B07): a request id, "Server Error". */
function serverFailure(detail = 'Function execution timed out (maximum duration: 1s)'): Error {
  return new Error(`[CONVEX M(posts:create)] [Request ID: 4d756cbd] Server Error\n${detail}\n`);
}

/** A sheet Report that says it saw open water at the north end: a pin the Post would file. */
function seenOpenSheet(): ReportSheetState {
  return [
    {
      type: 'select' as const,
      field: 'observedFrom' as const,
      key: 'on_ice',
      value: 'on_ice',
    },
    {
      type: 'select' as const,
      field: 'sightings' as const,
      key: 'open',
      value: { type: 'open', where: { sector: 'N' } },
    },
  ].reduce(sheetReducer, observedSheet());
}

/** The pin the server files for `seenOpen(id)`'s sighting, keyed by it. */
function pinFor(id: string, pinId = 'pin-1') {
  const [key] = reportPinKeys(seenOpen(id));
  return { key: key as string, id: pinId };
}

function seenOpen(id: string, extra: Partial<ReportDraft> = {}): ReportDraft {
  return {
    ...createReportDraft({
      id,
      idempotencyKey: `rkey-${id}`,
      sheet: seenOpenSheet(),
      waterBodyId: 'wb-1',
    }),
    ...extra,
  };
}

describe('a failure inside the server (B07)', () => {
  it('is told from a dropped connection and from the server’s own answers', () => {
    expect(serverFailureIn(serverFailure())).toBe(true);
    // A production deployment names nothing more.
    expect(serverFailureIn(new Error('[Request ID: abc] Server Error'))).toBe(true);
    expect(serverFailureIn(new Error('Failed to fetch'))).toBe(false);
    expect(serverFailureIn('[Request ID: abc] Server Error')).toBe(false);
    // A ConvexError carries the same words, and is the server's answer: never one of these.
    const answered = Object.assign(
      new Error('[Request ID: abc] Server Error Uncaught ConvexError'),
      {
        name: 'ConvexError',
      },
    );
    expect(serverFailureIn(answered)).toBe(false);
  });

  it('is its own kind, retried as before wherever tries are not counted, and told in a person’s words', () => {
    expect(classifyFlushError(serverFailure())).toBe('server');
    expect(retryKindOf(serverFailure())).toBe('transient');
    expect(retryKindOf(new PermanentFlushError('no'))).toBe('permanent');
    expect(flushErrorMessage(serverFailure())).toBe(SERVER_FAILURE_MESSAGE);
    for (const words of [SERVER_FAILURE_MESSAGE, SERVER_TROUBLE_WORDS, HAZARD_SERVER_TROUBLE_WORDS])
      expect(words).not.toMatch(/Request ID|Server Error|connection and try/);
    expect(HAZARD_SERVER_TROUBLE_WORDS).toMatch(/isn't on the map/);
  });

  it('before the create and after the Post lands, a server failure is retried as it always was', async () => {
    // An upload the server failed on: back to pending, nothing counted, no wait, nothing parked.
    const draft = draftWith({}, seenOpen('r1', { photos: [photo('p1')] }));
    const upload = makeEffects({
      uploadPhoto: async () => {
        throw serverFailure();
      },
    });
    const first = await flushPost(draft, upload.effects, NOW);
    expect(first).toMatchObject({ ok: false, kind: 'transient', draft: { status: 'pending' } });
    expect(first.draft.serverFailures).toBeUndefined();
    expect(first.ok ? 1 : first.retryAt).toBeUndefined();

    // An access photo after the Post landed: the draft keeps its Post and tries the photo again.
    const landed = draftWith({ postId: 'post-1', reportIds: ['report-1'] }, seenOpen('r1'));
    const alerts = makeEffects({
      createAccessAlert: async () => {
        throw serverFailure();
      },
      attachAccessPhoto: async () => {
        throw serverFailure();
      },
    });
    const pooled: PostDraft = {
      ...landed,
      photos: [{ ...photo('a1'), photoId: 'ph-a1', attachTo: { putInId: 'pi-1' } as never }],
    };
    const after = await flushPost(pooled, alerts.effects, NOW);
    expect(after).toMatchObject({ ok: false, kind: 'transient', draft: { status: 'pending' } });
    expect(after.draft.postId).toBe('post-1');
  });

  it('is tried three times in all, spaced out, then parked', () => {
    expect(SERVER_FAILURE_TRIES).toBe(3);
    expect(serverRetryAt(1, NOW)).toBe(NOW + (SERVER_RETRY_WAITS_MS[0] as number));
    expect(serverRetryAt(2, NOW)).toBe(NOW + (SERVER_RETRY_WAITS_MS[1] as number));
    expect(serverRetryAt(3, NOW)).toBeNull();
    expect(isDue({}, NOW)).toBe(true);
    expect(isDue({ retryAt: NOW + 1 }, NOW)).toBe(false);
    expect(isDue({ retryAt: NOW }, NOW)).toBe(true);
  });

  /** Flush until the draft parks or lands, each try at the time the last one asked for. */
  async function untilSettled(draft: PostDraft, effects: PostFlushEffects) {
    const tries: PostFlushResult[] = [];
    let d = draft;
    let at = NOW;
    for (;;) {
      const res = await flushPost(d, effects, at);
      tries.push(res);
      if (res.ok || res.retryAt === undefined) return tries;
      // Not before its time: a drain in between passes it over.
      expect(flushablePosts([res.draft], res.retryAt - 1)).toEqual([]);
      expect(flushablePosts([res.draft], res.retryAt)).toEqual([res.draft]);
      expect(nextRetryAt([res.draft])).toBe(res.retryAt);
      d = res.draft;
      at = res.retryAt;
    }
  }

  it('a Post the server keeps failing: pins go at the first failure, the Post parks at the third', async () => {
    const draft = draftWith({}, seenOpen('r1'));
    const pinCalls: Parameters<NonNullable<PostFlushEffects['fileSightingPins']>>[0][] = [];
    let creates = 0;
    const failing = makeEffects({
      createPost: async (input) => {
        creates++;
        // The second and third tries bundle the pins sent at the first, by id.
        if (creates > 1) expect(input.reports[0]?.attachHazardIds).toEqual(['pin-1']);
        throw serverFailure();
      },
      fileSightingPins: async (input) => {
        pinCalls.push(input);
        return [pinFor('r1')];
      },
    });
    const tries = await untilSettled(draft, failing.effects);
    expect(creates).toBe(SERVER_FAILURE_TRIES);
    expect(tries.map((t) => (t.ok ? 'ok' : t.kind))).toEqual([
      'transient',
      'transient',
      'permanent',
    ]);
    // Pending between tries — not sent, so still editable — and waiting its turn.
    expect(tries[0]).toMatchObject({ draft: { status: 'pending', serverFailures: 1 } });
    expect(postCreateSent(tries[0]?.draft)).toBe(false);
    // The pins went once, at the first failure.
    expect(pinCalls).toEqual([
      {
        waterBodyId: 'wb-1',
        idempotencyKey: 'rkey-r1',
        // The day they were seen, which dates the pins.
        skateEndTime: expect.any(Number),
        observedFrom: 'on_ice',
        sightings: [{ type: 'open', where: { sector: 'N' } }],
        coveredBy: [],
      },
    ]);
    const last = tries.at(-1);
    const parked = last?.ok ? null : last?.draft;
    expect(last).toMatchObject({
      ok: false,
      kind: 'permanent',
      message: postServerFailureWords(parked as PostDraft),
    });
    expect(last?.ok ? '' : last?.message).toMatch(/is on the map now/);
    expect(parked).toMatchObject({ status: 'error', serverFailures: SERVER_FAILURE_TRIES });
    expect(parked?.retryAt).toBeUndefined();
    expect(parked?.reports[0]?.sentPins).toEqual([pinFor('r1')]);
    expect(nextRetryAt([parked as PostDraft])).toBeNull();

    // The resend (smaller now, say) carries the pins by id, and does not send them again.
    const resend = makeEffects({
      fileSightingPins: async () => {
        throw new Error('not again');
      },
    });
    const sent = await flushPost(
      { ...(parked as PostDraft), status: 'pending' },
      resend.effects,
      NOW,
    );
    expect(sent.ok).toBe(true);
    expect(resend.calls.reports[0]?.attachHazardIds).toEqual(['pin-1']);
  });

  it('one internal error costs nothing: the next try goes through', async () => {
    const draft = draftWith({}, seenOpen('r1'));
    let creates = 0;
    const once = makeEffects({
      createPost: async () => {
        creates++;
        if (creates === 1) throw serverFailure();
        return { postId: 'post-1', reportIds: ['rep-1'] };
      },
      fileSightingPins: async () => [pinFor('r1')],
    });
    const tries = await untilSettled(draft, once.effects);
    expect(tries.map((t) => t.ok)).toEqual([false, true]);
  });

  it('only a Report whose sightings pin, and none for a person who may not post hazards', async () => {
    const draft: PostDraft = {
      ...draftWith(),
      reports: [seenOpen('r1'), reportWith({ id: 'r2', idempotencyKey: 'rkey-2' })],
    };
    let asked = 0;
    const effects = (canPostHazards: boolean) =>
      makeEffects({
        createPost: async () => {
          throw serverFailure();
        },
        canPostHazards: async () => canPostHazards,
        fileSightingPins: async () => {
          asked++;
          return [pinFor('r1')];
        },
      }).effects;
    const res = await flushPost(draft, effects(true), NOW);
    expect(asked).toBe(1);
    expect(res.ok ? null : res.draft.reports.map((r) => r.sentPins)).toEqual([
      [pinFor('r1')],
      undefined,
    ]);
    asked = 0;
    const restricted = await untilSettled(draft, effects(false));
    expect(asked).toBe(0);
    expect(restricted.at(-1)).toMatchObject({ message: postServerFailureWords(draft) });
  });

  it('a Post whose pins cannot go either keeps trying, as a hazard does, and says they are not up (D3)', async () => {
    const draft = draftWith({}, seenOpen('r1'));
    let pinTries = 0;
    const { effects } = makeEffects({
      createPost: async () => {
        throw serverFailure();
      },
      fileSightingPins: async () => {
        pinTries++;
        throw serverFailure();
      },
    });
    const tries: PostFlushResult[] = [];
    let d = draft;
    let at = NOW;
    for (let i = 0; i < 8; i++) {
      const res = await flushPost(d, effects, at);
      tries.push(res);
      expect(res).toMatchObject({ ok: false, kind: 'transient', draft: { status: 'pending' } });
      d = res.draft;
      at = res.ok ? at : (res.retryAt as number);
    }
    // Every failure sends the pins again; none parks the Post; the gaps grow like a hazard's.
    expect(pinTries).toBe(8);
    const retries = tries.map((t) => (t.ok ? 0 : (t.retryAt as number)));
    const gaps = retries.map((r, i) => r - (i === 0 ? NOW : (retries[i - 1] as number)));
    expect(gaps).toEqual(HAZARD_RETRY_WAITS_MS.slice(0, 7).concat([15 * 60_000]));
    // The third failure says so, once, and the draft keeps the words.
    const words = tries.map((t) => (t.ok ? undefined : t.announce));
    expect(words.filter((w) => w !== undefined)).toHaveLength(1);
    expect(words[2]).toBe(postStillTryingWords(d));
    expect(words[2]).toMatch(/isn't on the map yet/);
    expect(words[2]).toMatch(/keeps trying on its own/);
    expect(d.errorMessage).toBe(postStillTryingWords(d));
    expect(retryingAfterServerFailures(d)).toBe(true);
    expect(d.reports[0]?.sentPins).toBeUndefined();

    // Once the pins go, the Post owes the map nothing, and parks with words that say they're up.
    const pinsGo = makeEffects({
      createPost: async () => {
        throw serverFailure();
      },
      fileSightingPins: async () => [pinFor('r1')],
    });
    const parked = await flushPost(d, pinsGo.effects, at);
    expect(parked).toMatchObject({ ok: false, kind: 'permanent', draft: { status: 'error' } });
    expect(parked.ok ? '' : parked.message).toMatch(/is on the map now/);
  });

  it('a retry waits from the failure, not from when the drain began', async () => {
    const draft = draftWith({}, seenOpen('r1'));
    const { effects } = makeEffects({
      clock: () => NOW + 40_000,
      createPost: async () => {
        throw serverFailure();
      },
      fileSightingPins: async () => [pinFor('r1')],
    });
    const res = await flushPost(draft, effects, NOW);
    expect(res.ok ? 0 : res.retryAt).toBe(NOW + 40_000 + (SERVER_RETRY_WAITS_MS[0] as number));
  });

  it('a try that ends offline or held by a limit clears the server wait, so no timer fires at once', async () => {
    const failed = await flushPost(
      draftWith({}, seenOpen('r1')),
      makeEffects({
        createPost: async () => {
          throw serverFailure();
        },
        fileSightingPins: async () => [pinFor('r1')],
      }).effects,
      NOW,
    );
    const waiting = failed.ok ? null : failed.draft;
    expect(waiting?.retryAt).toBe(NOW + (SERVER_RETRY_WAITS_MS[0] as number));
    const due = (waiting?.retryAt ?? 0) + 1;
    // A lost answer stays `creating` (it may have landed); a limit's refusal says it didn't.
    for (const [error, status] of [
      [new Error('Failed to fetch'), 'creating'],
      [limitError(), 'pending'],
    ] as const) {
      const res = await flushPost(
        waiting as PostDraft,
        makeEffects({
          createPost: async () => {
            throw error;
          },
        }).effects,
        due,
      );
      expect(res.ok).toBe(false);
      if (res.ok) continue;
      expect(res.draft.status).toBe(status);
      expect(res.draft.retryAt).toBeUndefined();
      expect(nextRetryAt([res.draft])).toBeNull();
      // Not a server failure: the count stands where the last one left it.
      expect(res.draft.serverFailures).toBe(1);
    }
  });

  it('an app killed while the pins go finds the draft editable, never "sent"', async () => {
    const draft = draftWith({}, seenOpen('r1'));
    let seen: PostDraft | undefined;
    const { effects, calls } = makeEffects({
      createPost: async () => {
        throw serverFailure();
      },
      fileSightingPins: async () => {
        // What a kill right now would leave on the phone.
        seen = calls.persisted.at(-1);
        throw new Error('killed');
      },
    });
    await flushPost(draft, effects, NOW);
    expect(seen?.status).toBe('pending');
    expect(postCreateSent(seen)).toBe(false);
  });

  it('without the effect, a Post that fails so still parks with its words', async () => {
    const draft = draftWith({}, seenOpen('r1'));
    const { effects } = makeEffects({
      createPost: async () => {
        throw serverFailure();
      },
    });
    const tries = await untilSettled(draft, effects);
    const last = tries.at(-1);
    expect(last).toMatchObject({ ok: false, kind: 'permanent' });
    expect(last?.ok === false ? last.message : '').toMatch(/isn't on the map yet/);
  });

  it('a Report moved to another lake after its pin went: that pin stays where it went, and the new lake is owed one', async () => {
    const sent = seenOpen('r1', { sentPins: [pinFor('r1')] });
    const moved: ReportDraft = {
      ...sent,
      waterBodyId: 'wb-2',
      sheet: { ...(sent.sheet as ReportSheetState), waterBodyId: 'wb-2' },
    };
    expect(reportPinState(sent)).toEqual({ onMap: 1, owed: 0, stranded: 0 });
    expect(reportPinState(moved)).toEqual({ onMap: 0, owed: 1, stranded: 1 });
    // The sheet's lake wins over a stale draft's: the web reads a sent Report with the sheet open.
    expect(reportPinState({ ...sent, sheet: moved.sheet })).toEqual(reportPinState(moved));
    // The send never attaches the first lake's pin to the second.
    const ok = makeEffects();
    expect((await flushPost(draftWith({}, moved), ok.effects, NOW)).ok).toBe(true);
    expect(ok.calls.reports[0]?.attachHazardIds).toBeUndefined();
  });

  it('a sighting changed after its pin went: that pin is never attached, and it is said to be up', async () => {
    const sent = seenOpen('r1', { sentPins: [pinFor('r1')] });
    // Now it says thin ice at the south end instead.
    const south = [
      {
        type: 'deselect' as const,
        field: 'sightings' as const,
        key: 'open',
      },
      {
        type: 'select' as const,
        field: 'sightings' as const,
        key: 'skim',
        value: { type: 'skim', where: { sector: 'S' } },
      },
    ].reduce(sheetReducer, sent.sheet as ReportSheetState);
    const changed: ReportDraft = { ...sent, sheet: south };
    expect(reportPinState(sent)).toEqual({ onMap: 1, owed: 0, stranded: 0 });
    expect(reportPinState(changed)).toEqual({ onMap: 0, owed: 1, stranded: 1 });

    // The send leaves the stale pin off; the server pins the new sighting with the Post.
    const ok = makeEffects();
    expect((await flushPost(draftWith({}, changed), ok.effects, NOW)).ok).toBe(true);
    expect(ok.calls.reports[0]?.attachHazardIds).toBeUndefined();

    // A server failure sends the new sighting's pin on its own, and keeps the stale one listed.
    const [newKey] = reportPinKeys(changed);
    const failing = makeEffects({
      createPost: async () => {
        throw serverFailure();
      },
      fileSightingPins: async () => [{ key: newKey as string, id: 'pin-2' }],
    });
    const res = await flushPost(draftWith({}, changed), failing.effects, NOW);
    const report = res.ok ? null : res.draft.reports[0];
    expect(report?.sentPins).toEqual([pinFor('r1'), { key: newKey, id: 'pin-2' }]);
    expect(reportPinState(report as ReportDraft)).toEqual({ onMap: 1, owed: 0, stranded: 1 });
    // And the next send attaches only the new one.
    const next = makeEffects();
    await flushPost({ ...(res.draft as PostDraft), retryAt: undefined }, next.effects, NOW);
    expect(next.calls.reports[0]?.attachHazardIds).toEqual(['pin-2']);
  });

  it("an earlier build's bare ids still go with the send, and count as on the map", async () => {
    const legacy = seenOpen('r1', { sentPinIds: ['pin-1'] });
    expect(reportPinState(legacy)).toEqual({ onMap: 1, owed: 0, stranded: 0 });
    const { effects, calls } = makeEffects();
    expect((await flushPost(draftWith({}, legacy), effects, NOW)).ok).toBe(true);
    expect(calls.reports[0]?.attachHazardIds).toEqual(['pin-1']);
  });

  it('the words come from the draft: a delete and a changed sighting say the pin stays up', () => {
    const none = draftWith({}, seenOpen('r1'));
    expect(postPinState(none)).toEqual({ onMap: 0, owed: 1, stranded: 0 });
    expect(postHasPinsOut(none)).toBe(false);
    expect(postHasPinsOut(draftWith({}, seenOpen('r1', { sentPins: [pinFor('r1')] })))).toBe(true);
    // A sighting a hazard the author drew covers comes back with no pin of its own: not up, not owed.
    const covered = seenOpen('r1', { sentPins: [{ key: pinFor('r1').key }] });
    expect(reportPinState(covered)).toEqual({ onMap: 0, owed: 0, stranded: 0 });
    expect(postHasPinsOut(draftWith({}, covered))).toBe(false);
    for (const words of [STRANDED_PIN_WORDS, DELETE_WITH_PINS_WORDS]) {
      expect(words).toMatch(/under your name/);
      expect(words).toMatch(/Support/);
      expect(words).not.toMatch(/safe|clear/i);
    }
  });

  it('a sighting said to be a hazard already up needs no pin, only for as long as they say so', async () => {
    const plain = seenOpen('r1');
    const said = (hazardId: string | null, over: Partial<ReportDraft> = {}): ReportDraft => {
      const sheet = plain.sheet as ReportSheetState;
      const [sighting] = selectedValues(sheet, 'sightings');
      return {
        ...plain,
        ...over,
        sheet: sheetReducer(sheet, {
          type: 'answerSame',
          sighting: sheetSightingKey(sighting as never) as string,
          hazardId,
        }),
      };
    };
    // The server settles it with no pin, and the draft keeps why.
    const failing = makeEffects({
      createPost: async () => {
        throw serverFailure();
      },
      fileSightingPins: async () => [{ key: pinFor('r1').key }],
    });
    const res = await flushPost(draftWith({}, said('theirs')), failing.effects, NOW);
    const sentPins = res.ok ? undefined : res.draft.reports[0]?.sentPins;
    expect(sentPins).toEqual([{ key: pinFor('r1').key, saidSame: 'theirs' }]);
    const owed = (hazardId: string | null) =>
      reportPinState(said(hazardId, { sentPins: sentPins ?? [] })).owed;
    expect(owed('theirs')).toBe(0);
    // A different one after all, or another of them: it has no warning of its own on the map yet.
    expect(owed(null)).toBe(1);
    expect(owed('another')).toBe(1);
    // One that has its pin keeps it, whatever they say since: it warns, and it's theirs to take back.
    expect(reportPinState(said('theirs', { sentPins: [pinFor('r1')] }))).toEqual({
      onMap: 1,
      owed: 0,
      stranded: 0,
    });
  });

  it('nextRetryAt reads only what is waiting', () => {
    expect(
      nextRetryAt([
        { status: 'pending', retryAt: NOW + 9 },
        { status: 'pending', retryAt: NOW + 3 },
        { status: 'error', retryAt: NOW + 1 },
        { status: 'pending' },
      ]),
    ).toBe(NOW + 3);
    expect(nextRetryAt([])).toBeNull();
  });
});

describe('the photo caps at flush (B07)', () => {
  const many = (n: number, prefix: string) =>
    Array.from({ length: n }, (_, i) => photo(`${prefix}${i}`));

  it('a Report past its cap parks before a photo is spent', async () => {
    const draft = draftWith({}, { photos: many(REPORT_MAX_PHOTOS + 1, 'p') });
    const { effects, calls } = makeEffects();
    const res = await flushPost(draft, effects, NOW);
    expect(res).toMatchObject({ ok: false, kind: 'permanent' });
    expect(res.ok ? '' : res.message).toMatch(`keep it to ${REPORT_MAX_PHOTOS} or fewer`);
    expect(calls.uploads).toEqual([]);
  });

  it('a Post past its whole cap parks before a photo is spent; one at it sends', async () => {
    const per = POST_MAX_PHOTOS / 4;
    const reports = (extra: number) =>
      [0, 1, 2, 3].map((i) =>
        reportWith({
          id: `r${i}`,
          idempotencyKey: `rkey-${i}`,
          photos: many(per + (i === 0 ? extra : 0), `r${i}p`),
        }),
      );
    const over = makeEffects();
    const refused = await flushPost({ ...draftWith(), reports: reports(1) }, over.effects, NOW);
    expect(refused.ok ? '' : refused.message).toMatch('more than one post can carry');
    expect(over.calls.uploads).toEqual([]);
    const at = makeEffects();
    expect((await flushPost({ ...draftWith(), reports: reports(0) }, at.effects, NOW)).ok).toBe(
      true,
    );
  });

  it('a draft whose create was sent is left to the server, cap or not', async () => {
    const draft = draftWith({ status: 'creating' }, { photos: many(REPORT_MAX_PHOTOS + 1, 'p') });
    const { effects } = makeEffects();
    expect((await flushPost(draft, effects, NOW)).ok).toBe(true);
  });
});
