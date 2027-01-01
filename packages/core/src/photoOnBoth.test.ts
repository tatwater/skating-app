import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  createPostDraft,
  createReportDraft,
  type DraftPhoto,
  flushPost,
  type PostDraft,
  type PostFlushEffects,
  type ReportDraft,
} from './draftQueue';
import {
  captionKeptPhoto,
  captionPhoto,
  editUndone,
  findPhoto,
  isOnHazard,
  keptCaptionsToSave,
  movePhotoToReport,
  openPostSheet,
  type PostSheet,
  photosOnHazard,
  postSheetForEdit,
  postSheetFromDraft,
  sendPhotoToAccess,
  toPostDraft,
  updateReport,
} from './postSheet';
import { limitRefusal, photosLeftOutWords } from './rateLimits';
import { emptyReportForm } from './reportForm';
import { rowPlacementOf, rowStillSays, withoutRow, withUploadsOf } from './trackPlacement';

/** A photo's line of words, and one photo on a report and on a hazard: what the two apps share. */

const NOW = Date.UTC(2026, 0, 10);
const PIN = { lat: 43.6, lng: -72.1 };
let seq = 0;
const mint = () => `id-${++seq}`;

function photo(id: string, extra: Partial<DraftPhoto> = {}): DraftPhoto {
  return { id, fullUri: `${id}-full`, thumbUri: `${id}-thumb`, placeOnMap: false, ...extra };
}

/** One filed on a hazard from the sheet: its row is the hazard's, and nothing has been said of it here. */
const onHazard = (id: string, extra: Partial<DraftPhoto> = {}) =>
  photo(id, { photoId: `row-${id}`, hazardId: 'h1', ...extra });

function draft(
  photos: DraftPhoto[],
  report: Partial<ReportDraft> = {},
  post: Partial<PostDraft> = {},
): PostDraft {
  return {
    ...createPostDraft({
      id: 'd1',
      idempotencyKey: 'key-1',
      now: NOW,
      reports: [
        {
          ...createReportDraft({
            id: 'r1',
            idempotencyKey: 'rkey-1',
            form: { ...emptyReportForm(NOW), skateQuality: 'good', iceTypes: ['black_ice'] },
            waterBodyId: 'wb-1',
            bodyName: 'Morey',
          }),
          photos,
          ...report,
        },
      ],
    }),
    ...post,
  };
}

/** A server in miniature: the rows there are, which a flush makes, reuses or deletes. */
function server(rows: string[], overrides: Partial<PostFlushEffects> = {}) {
  const alive = new Set(rows);
  const calls = {
    reused: [] as unknown[],
    made: [] as unknown[],
    removed: [] as string[],
    uploads: 0,
    photoIds: [] as string[][],
  };
  const effects: PostFlushEffects = {
    resolveBody: async () => 'wb-1',
    uploadPhoto: async () => `file-${++calls.uploads}`,
    createPhotoRow: async (input) => {
      calls.made.push(input);
      const id = `new-${calls.made.length}`;
      alive.add(id);
      return id;
    },
    reuseHazardPhoto: async (input) => {
      calls.reused.push(input);
      return alive.has(input.photoId);
    },
    removePhotoRow: async (id) => {
      calls.removed.push(id);
      alive.delete(id);
    },
    createPost: async (input) => {
      for (const r of input.reports) calls.photoIds.push(r.photoIds);
      return { postId: 'post-1', reportIds: input.reports.map((_, i) => `rep-${i}`) };
    },
    persist: async () => {},
    ...overrides,
  };
  return { effects, calls, alive };
}

const limitError = () =>
  Object.assign(new Error('rate_limited'), {
    name: 'ConvexError',
    data: limitRefusal('photoUpload', NOW + 3_600_000, NOW),
  });

describe('a caption goes with its photo', () => {
  it('is cleaned as it goes, and a blank one isn’t sent', async () => {
    const { effects, calls } = server([]);
    await flushPost(
      draft([
        photo('a', { caption: '  The crack,\n  by the inlet ' }),
        photo('b', { caption: ' ' }),
      ]),
      effects,
      NOW,
    );
    expect(calls.made[0]).toMatchObject({ caption: 'The crack, by the inlet' });
    expect(calls.made[1]).not.toHaveProperty('caption');
  });

  it('goes with a launch’s photo too', async () => {
    const { effects, calls } = server([], { attachAccessPhoto: async () => {} });
    const launch = photo('a', { caption: 'Park here', attachTo: { kind: 'put_in', id: 'p1' } });
    const sent = await flushPost(draft([], {}, { photos: [launch] }), effects, NOW);
    expect(sent.ok).toBe(true);
    expect(calls.made).toEqual([
      { storageId: 'file-1', thumbStorageId: 'file-2', placeOnMap: false, caption: 'Park here' },
    ]);
  });

  it('a row from a failed attempt is kept while it says the same, and replaced once the words change', () => {
    const row = rowPlacementOf({ placeOnMap: false }, 'A crack ');
    const sent = photo('a', { photoId: 'row', rowPlacement: row, caption: 'A crack' });
    expect(rowStillSays(sent, rowPlacementOf({ placeOnMap: false }, sent.caption))).toBe(true);
    expect(rowStillSays(sent, rowPlacementOf({ placeOnMap: false }, 'A ridge'))).toBe(false);
    expect(rowStillSays(sent, rowPlacementOf({ placeOnMap: false }))).toBe(false);
    // An attempt an earlier build made has no caption on its row, and a photo with none still matches.
    expect(
      rowStillSays(photo('a', { photoId: 'row', rowPlacement: { placeOnMap: false } }), {
        placeOnMap: false,
      }),
    ).toBe(true);
  });
});

describe('the words under a sheet’s photos', () => {
  const opened = (photos: DraftPhoto[]): PostSheet => {
    const post = openPostSheet('body', { waterBodyId: 'wb1', bodyName: 'Morey' }, NOW, mint);
    return updateReport(post, post.reports[0]?.id as string, (r) => ({ ...r, photos }));
  };

  it('are the photo’s: they move with it, go with it, and come back with a saved draft', () => {
    const post = captionPhoto(opened([photo('a'), photo('b')]), 'b', 'Open water');
    expect(post.dirty).toBe(true);
    expect(post.reports[0]?.photos.map((p) => p.caption)).toEqual([undefined, 'Open water']);
    const stored = JSON.parse(JSON.stringify(toPostDraft(post, 'draft', NOW, null)));
    const back = postSheetFromDraft(stored, NOW);
    expect(findPhoto(back as PostSheet, 'b')?.photo.caption).toBe('Open water');
    const launch = sendPhotoToAccess(post, 'b', { kind: 'put_in', id: 'p1' });
    expect(captionPhoto(launch, 'b', 'The launch').photos?.[0]?.caption).toBe('The launch');
    const first = post.reports[0] as NonNullable<PostSheet['reports'][0]>;
    const two = { ...post, reports: [first, { ...first, id: 'r2', photos: [] }] };
    expect(movePhotoToReport(two, 'b', 'r2', []).reports[1]?.photos[0]?.caption).toBe('Open water');
  });

  it('emptied, leave no caption; the same again, or no such photo, is no change', () => {
    const post = opened([photo('a', { caption: 'Crack' })]);
    expect(captionPhoto(post, 'a', 'Crack')).toBe(post);
    expect(captionPhoto(post, 'zz', 'Crack')).toBe(post);
    expect(captionPhoto(post, 'a', '').reports[0]?.photos[0]).not.toHaveProperty('caption');
  });

  it('a draft an earlier build saved, with no captions in it, opens as it did', () => {
    const stored = toPostDraft(opened([photo('a')]), 'draft', NOW, null) as PostDraft;
    const back = postSheetFromDraft(JSON.parse(JSON.stringify(stored)), NOW);
    expect(back?.reports[0]?.photos).toEqual([photo('a')]);
  });
});

describe('the words under an edit’s kept photos', () => {
  const edit = () =>
    postSheetForEdit(
      { reportId: 'rep-1', waterBodyId: 'wb1', skateEndTime: NOW, photoIds: ['k1', 'k2'] },
      null,
      NOW,
      mint,
    );
  const report = (post: PostSheet) => post.reports[0] as NonNullable<PostSheet['reports'][0]>;

  it('send only what changed, `null` for one cleared, and nothing of a photo taken off', () => {
    let post = captionKeptPhoto(edit(), 'rep-1', 'k1', ' A ridge ', undefined);
    post = captionKeptPhoto(post, 'rep-1', 'k2', '', 'The old one');
    expect(keptCaptionsToSave(report(post))).toEqual([
      { photoId: 'k1', caption: 'A ridge' },
      { photoId: 'k2', caption: null },
    ]);
    const without = updateReport(post, 'rep-1', (r) => ({ ...r, keptPhotoIds: ['k2'] }));
    expect(keptCaptionsToSave(report(without))).toEqual([{ photoId: 'k2', caption: null }]);
    expect(keptCaptionsToSave(report(edit()))).toEqual([]);
  });

  it('put back as they were, leave nothing to save; cleared, they do', () => {
    const before = edit();
    const said = (post: PostSheet, text: string) =>
      editUndone(post, captionKeptPhoto(post, 'rep-1', 'k1', text, 'A crack'));
    const changed = said(before, 'A cracks');
    expect(changed.dirty).toBe(true);
    expect(said(changed, 'A crack').dirty).toBe(false);
    expect(said(before, '').dirty).toBe(true);
    expect(said(said(before, ''), 'A crack').dirty).toBe(false);
  });
});

describe('a photo filed on a hazard from the sheet', () => {
  it('stays on the report, as the hazard’s own row, until the hazard is taken back', () => {
    const post = openPostSheet('body', { waterBodyId: 'wb1', bodyName: 'Morey' }, NOW, mint);
    const id = post.reports[0]?.id as string;
    const tried = photo('a', {
      caption: 'Crack',
      photoId: 'old',
      rowPlacement: { placeOnMap: false },
    });
    const sheet: PostSheet = {
      ...updateReport(post, id, (r) => ({ ...r, photos: [tried, photo('b')] })),
      photos: [photo('c')],
    };
    const marked = photosOnHazard(
      sheet,
      'h1',
      new Map([
        ['a', 'row-a'],
        ['c', 'row-c'],
      ]),
    );
    expect(marked.reports[0]?.photos).toEqual([
      photo('a', { caption: 'Crack', photoId: 'row-a', hazardId: 'h1' }),
      photo('b'),
    ]);
    expect(marked.photos?.[0]).toMatchObject({ photoId: 'row-c', hazardId: 'h1' });
    const [report] = marked.reports;
    const [a, b] = report?.photos ?? [];
    const holding = {
      ...(report as NonNullable<typeof report>),
      sheet: {
        ...(report as NonNullable<typeof report>).sheet,
        scalars: { ...(report as NonNullable<typeof report>).sheet.scalars, hazardIds: ['h1'] },
      },
    };
    expect(isOnHazard(holding, a as DraftPhoto)).toBe(true);
    expect(isOnHazard(holding, b as DraftPhoto)).toBe(false);
    expect(isOnHazard(report, a as DraftPhoto)).toBe(false);
    expect(isOnHazard(undefined, a as DraftPhoto)).toBe(false);
  });

  it('goes on the report as the one photo, saying what the sheet says, with nothing sent again', async () => {
    const { effects, calls } = server(['row-a']);
    const placed = onHazard('a', { caption: 'Crack', placeOnMap: true, coord: PIN });
    const sent = await flushPost(draft([placed]), effects, NOW);
    expect(sent.ok).toBe(true);
    expect(calls.reused).toEqual([
      { photoId: 'row-a', placeOnMap: true, coord: PIN, caption: 'Crack' },
    ]);
    expect(calls.photoIds).toEqual([['row-a']]);
    expect(calls.uploads).toBe(0);
    expect(calls.removed).toEqual([]);
  });

  it('is sent as a photo of its own when it went with its hazard, or the app can’t reuse one', async () => {
    const gone = server([]);
    const sent = await flushPost(draft([onHazard('a')]), gone.effects, NOW);
    expect(gone.calls.photoIds).toEqual([['new-1']]);
    expect(sent.draft.reports[0]?.photos[0]).not.toHaveProperty('hazardId');
    const { reuseHazardPhoto: _none, ...without } = server(['row-a']).effects;
    const older = server(['row-a']);
    await flushPost(
      draft([onHazard('a')]),
      { ...without, createPost: older.effects.createPost },
      NOW,
    );
    expect(older.calls.photoIds).toEqual([['new-1']]);
    expect(older.calls.removed).toEqual([]);
  });

  it('is left off a post that files a hazard when a limit refuses it, and stays the hazard’s', async () => {
    const held = server(['row-a', 'row-b'], {
      reuseHazardPhoto: async () => {
        throw limitError();
      },
    });
    const sent = await flushPost(
      draft([onHazard('a'), onHazard('b'), photo('c')], { hazardRefs: [{ hazardId: 'h1' }] }),
      held.effects,
      NOW,
    );
    expect(sent).toMatchObject({ ok: true, notice: photosLeftOutWords('post', 3) });
    expect(held.calls.photoIds).toEqual([[]]);
    expect(held.calls.removed).toEqual([]);
    for (const p of sent.draft.reports[0]?.photos ?? []) expect(p.photoId).toBeUndefined();
    // A post with no hazard of its own waits for the limit, as it does for any photo.
    const plain = await flushPost(draft([onHazard('a')]), held.effects, NOW);
    expect(plain).toMatchObject({ ok: false, refusal: { limit: 'photoUpload' } });
  });

  it('isn’t added to a post that already went without it', async () => {
    const late = server(['row-a']);
    const sent = await flushPost(
      draft([onHazard('a')], {}, { status: 'creating' }),
      late.effects,
      NOW,
    );
    expect(late.calls.photoIds).toEqual([[]]);
    expect(late.calls.reused).toEqual([]);
    expect(sent).toMatchObject({ ok: true, notice: photosLeftOutWords('post', 1) });
  });

  it('sent to a launch instead goes there as its own, and the hazard keeps its own', async () => {
    const attached: string[] = [];
    const there = server(['row-a'], {
      attachAccessPhoto: async ({ photoId }) => {
        attached.push(photoId);
      },
    });
    const launch = onHazard('a', {
      rowPlacement: { placeOnMap: true, coord: PIN },
      attachTo: { kind: 'put_in', id: 'p1' },
    });
    await flushPost(draft([], {}, { photos: [launch] }), there.effects, NOW);
    expect(attached).toEqual(['new-1']);
    expect(there.calls.removed).toEqual([]);
  });

  it('keeps its hazard’s row over one an attempt made before it was marked', () => {
    const marked = onHazard('a');
    const before = photo('a', { photoId: 'old', rowPlacement: { placeOnMap: false } });
    expect(withUploadsOf(marked, before)).toBe(marked);
    const claimed = onHazard('a', { rowPlacement: { placeOnMap: false } });
    expect(withUploadsOf(marked, claimed)).toEqual(claimed);
    expect(withoutRow(claimed)).toEqual(photo('a'));
  });

  it('a hazard’s photo is never deleted by sending a report, whatever was changed and however it goes', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.record({
            marked: fc.boolean(),
            tried: fc.boolean(),
            placed: fc.boolean(),
            caption: fc.constantFrom(undefined, 'Crack', ''),
            gone: fc.boolean(),
          }),
          { minLength: 1, maxLength: 5 },
        ),
        fc.boolean(),
        fc.boolean(),
        fc.nat(6),
        async (specs, filesHazard, createSent, failAt) => {
          const photos = specs.map((s, i) => {
            const base = photo(`${i}`, {
              placeOnMap: s.placed,
              ...(s.placed ? { coord: PIN } : {}),
              ...(s.caption !== undefined ? { caption: s.caption } : {}),
            });
            return s.marked
              ? {
                  ...base,
                  photoId: `haz-${i}`,
                  hazardId: 'h1',
                  ...(s.tried ? { rowPlacement: { placeOnMap: !s.placed } } : {}),
                }
              : base;
          });
          const rows = specs.flatMap((s, i) => (s.marked && !s.gone ? [`haz-${i}`] : []));
          let n = 0;
          const there = server(rows);
          const limited = (run: (input: never) => Promise<unknown>) => async (input: unknown) => {
            if (++n > failAt) throw limitError();
            return run(input as never);
          };
          const effects = {
            ...there.effects,
            uploadPhoto: limited(there.effects.uploadPhoto as never),
            reuseHazardPhoto: limited(there.effects.reuseHazardPhoto as never),
          } as PostFlushEffects;
          const sent = await flushPost(
            draft(
              photos,
              filesHazard ? { hazardRefs: [{ hazardId: 'h1' }] } : {},
              createSent ? { status: 'creating' } : {},
            ),
            effects,
            NOW,
          );
          for (const row of rows) expect(there.alive.has(row)).toBe(true);
          // And no post names a row that isn't there, or more than one place for the same photo.
          for (const ids of there.calls.photoIds) {
            expect(new Set(ids).size).toBe(ids.length);
            if (!createSent) for (const id of ids) expect(there.alive.has(id)).toBe(true);
          }
          if (filesHazard) expect(sent.ok).toBe(true);
        },
      ),
    );
  });
});
