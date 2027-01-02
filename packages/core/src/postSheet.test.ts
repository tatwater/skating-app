import fc from 'fast-check';
import type { Polygon } from 'geojson';
import { describe, expect, it } from 'vitest';
import {
  createPostDraft,
  createReportDraft,
  type DraftPhoto,
  type PostDraft,
  type ReportDraft,
  revivePostDraft,
} from './draftQueue';
import { haversineMeters } from './geometry';
import { withoutStart } from './nextReport';
import { byTheLake, onWater, trackPositionAt } from './photoAssignment';
import {
  ACCESS_LINE_TOO_LONG,
  addEarlierVisit,
  addLake,
  addPostPhotos,
  assignCandidates,
  bundledIds,
  dropPhoto,
  editedAccess,
  editTried,
  editUndone,
  findPhoto,
  movePhotoToReport,
  openPostSheet,
  type PostSheet,
  photoCounts,
  placeAlongTracks,
  placePhotoOnLake,
  postRefusals,
  postSheetForEdit,
  postSheetFromDraft,
  reassignPool,
  removeReport,
  reportCandidate,
  reportEndMs,
  reportsInTimeOrder,
  revivePostSheet,
  SHEET_SECTION_COUNT,
  type SheetReport,
  sectionsFilled,
  sendPhotoToAccess,
  sheetLabel,
  sheetRefusals,
  toPostDraft,
  unassignedPhotos,
  unplacePhotoByHand,
  updateReport,
  withBundleCandidates,
} from './postSheet';
import {
  FUTURE_REPORT_MESSAGE,
  REPORT_CHIP_NOTE_MAX_CHARS,
  SIGHTING_NEEDS_VANTAGE_WORDS,
  STALE_REPORT_MESSAGE,
} from './report';
import { emptyReportForm } from './reportForm';
import {
  placedUnsaid,
  type ReportSheetState,
  type SheetAction,
  selectedValues,
  sheetFromReport,
  sheetReducer,
  toReportInput,
} from './reportSheet';
import { SKATE_WINDOW_WORDS } from './skateWindow';
import { PUT_IN_CLIP_M } from './track';
import {
  asTaken,
  heldOff,
  offTheTrack,
  ownLocation,
  placeOnReportLake,
  putOnTheMap,
  sendablePlacement,
  spotRule,
  takenOffTheMap,
  unplacedByTheApp,
} from './trackPlacement';
import { ACCESS_LINE_MAX_CHARS } from './writeCaps';

const NOW = Date.UTC(2026, 0, 10, 20);
let seq = 0;
const mint = () => `id-${++seq}`;

function filled(post: ReturnType<typeof openPostSheet>) {
  const first = post.reports[0];
  if (!first) throw new Error('no report');
  return updateReport(post, first.id, (r) => ({
    ...r,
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
    ].reduce(sheetReducer, r.sheet),
  }));
}

describe('openPostSheet', () => {
  it('opens one Report on the body with the door, keys minted, nothing dirty', () => {
    const post = openPostSheet('body', { waterBodyId: 'wb1', bodyName: 'Morey' }, NOW, mint);
    expect(post.reports).toHaveLength(1);
    expect(post.reports[0]?.sheet.waterBodyId).toBe('wb1');
    expect(post.reports[0]?.bodyName).toBe('Morey');
    expect(post.door).toBe('body');
    expect(post.dirty).toBe(false);
    expect(post.draftId).not.toBe(post.idempotencyKey);
    expect(sheetLabel(post)).toBe('Morey');
  });

  it('a track door stamps the GPS end (and start) exactly (D192)', () => {
    const post = openPostSheet(
      'track',
      {
        waterBodyId: 'wb1',
        trackDraftId: 't1',
        gpsWindow: { endMs: NOW - 3600e3, startMs: NOW - 7200e3 },
      },
      NOW,
      mint,
    );
    const sheet = post.reports[0]?.sheet;
    expect(selectedValues(sheet as NonNullable<typeof sheet>, 'endTime')).toEqual([
      { ms: NOW - 3600e3, precision: 'gps' },
    ]);
    expect(sheet?.scalars.skateStartTime).toBe(NOW - 7200e3);
    expect(post.reports[0]?.trackDraftId).toBe('t1');
  });

  it('a GPS end with no start leaves the start unasked, not zero', () => {
    const post = openPostSheet(
      'track',
      { waterBodyId: 'wb1', gpsWindow: { endMs: NOW - 3600e3 } },
      NOW,
      mint,
    );
    const sheet = post.reports[0]?.sheet;
    expect(selectedValues(sheet as NonNullable<typeof sheet>, 'endTime')).toEqual([
      { ms: NOW - 3600e3, precision: 'gps' },
    ]);
    expect(sheet?.scalars.skateStartTime).toBeUndefined();
    expect(sheet?.touchedScalars.skateStartTime).toBeUndefined();
  });
});

describe('the multi-Report sheet (§4.3)', () => {
  it('adds a lake after the last, an earlier visit right after its source on the same body, never removes the last', () => {
    let post = openPostSheet(
      'body',
      { waterBodyId: 'wb1', bodyName: 'Morey', showPutIn: false },
      NOW,
      mint,
    );
    post = addLake(post, { waterBodyId: 'wb2', bodyName: 'Fairlee' }, NOW, mint);
    expect(post.reports.map((r) => r.bodyName)).toEqual(['Morey', 'Fairlee']);
    expect(post.reports[1]?.sheet.scalars.showPutIn).toBe(false); // the switch carries
    const first = post.reports[0] as NonNullable<(typeof post.reports)[0]>;
    post = addEarlierVisit(post, first.id, NOW, mint);
    expect(post.reports.map((r) => r.bodyName)).toEqual(['Morey', 'Morey', 'Fairlee']);
    expect(post.reports[1]?.sheet.waterBodyId).toBe('wb1');
    expect(post.dirty).toBe(true);
    expect(sheetLabel(post)).toBe('Morey · Morey · Fairlee');
    expect(addEarlierVisit(post, 'nope', NOW, mint)).toBe(post);
    const two = removeReport(post, first.id);
    expect(two.reports).toHaveLength(2);
    const one = removeReport(removeReport(two, two.reports[0]?.id ?? ''), two.reports[1]?.id ?? '');
    expect(one.reports).toHaveLength(1);
  });

  it('updateReport marks dirty only when the update changed something', () => {
    const post = openPostSheet('body', { waterBodyId: 'wb1' }, NOW, mint);
    const id = post.reports[0]?.id ?? '';
    expect(updateReport(post, id, (r) => r)).toBe(post);
    expect(updateReport(post, 'other', (r) => ({ ...r })).dirty).toBe(false);
    expect(updateReport(post, id, (r) => ({ ...r, bodyName: 'X' })).dirty).toBe(true);
    // The sheet's own doing — a ghost offered, a default preselected — applies but is not the author's.
    const quiet = updateReport(post, id, (r) => ({ ...r, bodyName: 'X' }), { quiet: true });
    expect(quiet.reports[0]?.bodyName).toBe('X');
    expect(quiet.dirty).toBe(false);
  });
});

describe('toPostDraft / postSheetFromDraft — the round trip', () => {
  it('carries the pins a server failure sent on their own, the stored ones winning (B07)', () => {
    const post = filled(openPostSheet('body', { waterBodyId: 'wb1' }, NOW, mint));
    const id = post.reports[0]?.id ?? '';
    const pins = [{ key: 'k1', id: 'pin-1' }];
    const stored = toPostDraft(post, 'pending', NOW);
    const withPins = {
      ...stored,
      reports: stored.reports.map((r) => ({ ...r, sentPins: pins, sentPinIds: ['old'] })),
    };
    const reopened = postSheetFromDraft(withPins, NOW) as NonNullable<
      ReturnType<typeof postSheetFromDraft>
    >;
    expect(reopened.reports[0]).toMatchObject({ sentPins: pins, sentPinIds: ['old'] });
    // Saved again: the sheet's copy, or the draft's if a flush has sent more since.
    expect(toPostDraft(reopened, 'pending', NOW).reports[0]?.sentPins).toEqual(pins);
    const more = [...pins, { key: 'k2', id: 'pin-2' }];
    const later = {
      ...withPins,
      reports: withPins.reports.map((r) => (r.id === id ? { ...r, sentPins: more } : r)),
    };
    expect(toPostDraft(reopened, 'pending', NOW, later).reports[0]?.sentPins).toEqual(more);
    expect(toPostDraft(post, 'pending', NOW).reports[0]).not.toHaveProperty('sentPins');
  });

  it('reopens still knowing what a lake was started with from what its author said of it', () => {
    let post = openPostSheet('body', { waterBodyId: 'wb1' }, NOW, mint);
    post = updateReport(post, post.reports[0]?.id ?? '', (r) => ({
      ...r,
      sheet: sheetReducer(r.sheet, {
        type: 'select',
        field: 'observedFrom',
        key: 'shore',
        value: 'shore',
      }),
    }));
    post = addLake(
      post,
      { waterBodyId: 'wb2', bodyName: 'Fairlee' },
      NOW,
      mint,
      'America/New_York',
    );
    const held = JSON.parse(JSON.stringify(toPostDraft(post, 'draft', NOW))) as PostDraft;
    const [first, second] = postSheetFromDraft(held, NOW)?.reports ?? [];
    expect(first).not.toHaveProperty('startedWith');
    expect(second?.startedWith).toEqual({ observedFrom: 'shore' });
    // So a track brought in after that still says how it was seen, over what came from the lake before.
    const own = withoutStart(second as SheetReport);
    expect(selectedValues((second as SheetReport).sheet, 'observedFrom')).toEqual(['shore']);
    expect(selectedValues(own.sheet, 'observedFrom')).toEqual([]);
    // And what they'd said themselves stays.
    const said = withoutStart(first as SheetReport);
    expect(selectedValues(said.sheet, 'observedFrom')).toEqual(['shore']);
  });

  it('saves held or queued, carries photos, the track and the bundle choice, and reopens as itself', () => {
    let post = filled(openPostSheet('body', { waterBodyId: 'wb1', bodyName: 'Morey' }, NOW, mint));
    const id = post.reports[0]?.id ?? '';
    post = updateReport(post, id, (r) => ({
      ...r,
      photos: [{ id: 'p1', fullUri: 'f', thumbUri: 't', placeOnMap: false }],
      trackDraftId: 'track-1',
      bundleCandidateIds: ['h1', 'local:q1'],
      unbundledHazardIds: ['h1'],
    }));
    post = { ...post, title: ' Morey ', body: 'Glass. ' };
    const held = toPostDraft(post, 'draft', NOW);
    expect(held.status).toBe('draft');
    expect(held.title).toBe('Morey');
    expect(held.body).toBe('Glass.');
    expect(held.reports[0]).toMatchObject({
      id,
      waterBodyId: 'wb1',
      bodyName: 'Morey',
      trackDraftId: 'track-1',
      hazardRefs: [{ localId: 'q1' }],
    });
    expect(held.reports[0]?.photos).toHaveLength(1);
    expect(bundledIds(post.reports[0] as NonNullable<(typeof post.reports)[0]>)).toEqual([
      'local:q1',
    ]);

    const reopened = postSheetFromDraft(held, NOW + 1000);
    expect(reopened?.door).toBe('draft');
    expect(reopened?.title).toBe('Morey');
    expect(reopened?.reports[0]?.sheet).toEqual(post.reports[0]?.sheet);
    expect(reopened?.reports[0]?.savedHazardRefs).toEqual([{ localId: 'q1' }]);
    expect(reopened?.reports[0]?.sheet.openedAtMs).toBe(NOW); // the pinned minute survives a resume

    // Queued, with a prior row's clock and resolved track kept.
    const queued = toPostDraft(reopened as NonNullable<typeof reopened>, 'pending', NOW + 2000, {
      ...held,
      createdAt: NOW - 5000,
      reports: [
        { ...(held.reports[0] as NonNullable<(typeof held.reports)[0]>), activityId: 'act-1' },
      ],
    });
    expect(queued.status).toBe('pending');
    expect(queued.createdAt).toBe(NOW - 5000);
    expect(queued.updatedAt).toBe(NOW + 2000);
    expect(queued.reports[0]?.activityId).toBe('act-1');
    // Before the candidates load, a reopened draft keeps the refs it saved.
    expect(queued.reports[0]?.hazardRefs).toEqual([{ localId: 'q1' }]);
  });

  it('remembers what they unticked, through a reopen before the ones to ask about load', () => {
    let post = filled(openPostSheet('body', { waterBodyId: 'wb1' }, NOW, mint));
    const id = post.reports[0]?.id as string;
    expect(toPostDraft(post, 'draft', NOW).reports[0]?.leftOutHazardRefs).toEqual([]);
    post = updateReport(post, id, (r) => ({
      ...r,
      bundleCandidateIds: ['h1', 'local:q1', 'h2'],
      // One the time they gave since has taken off the list is still one they left out.
      unbundledHazardIds: ['h1', 'local:q1', 'h9'],
    }));
    const held = toPostDraft(post, 'draft', NOW);
    const left = [{ hazardId: 'h1' }, { localId: 'q1' }, { hazardId: 'h9' }];
    expect(held.reports[0]?.leftOutHazardRefs).toEqual(left);
    const reopened = postSheetFromDraft(held, NOW + 1000);
    if (!reopened) throw new Error('the draft did not reopen');
    expect(toPostDraft(reopened, 'pending', NOW).reports[0]?.leftOutHazardRefs).toEqual(left);
  });

  const reopenedWith = (kept: Partial<ReportDraft>, ids: string[]) => {
    const draft = toPostDraft(
      filled(openPostSheet('body', { waterBodyId: 'wb1' }, NOW, mint)),
      'draft',
      NOW,
    );
    const { leftOutHazardRefs: _, ...report } = draft.reports[0] as ReportDraft;
    const opened = postSheetFromDraft({ ...draft, reports: [{ ...report, ...kept }] }, NOW + 1000);
    if (!opened) throw new Error('the draft did not reopen');
    const post = { ...opened, reports: opened.reports.map((r) => withBundleCandidates(r, ids)) };
    const { hazardRefs, leftOutHazardRefs } = toPostDraft(post, 'pending', NOW).reports[0] ?? {};
    return { post, ticked: hazardRefs, leftOut: leftOutHazardRefs };
  };

  it('ticks a hazard they marked after the draft was saved, and never says they left it out', () => {
    const { ticked, leftOut } = reopenedWith(
      { hazardRefs: [{ hazardId: 'h1' }], leftOutHazardRefs: [{ hazardId: 'h2' }] },
      ['h1', 'h2', 'since'],
    );
    expect(ticked).toEqual([{ hazardId: 'h1' }, { hazardId: 'since' }]);
    expect(leftOut).toEqual([{ hazardId: 'h2' }]);
  });

  it('keeps them all unticked when that is how it was saved', () => {
    const { ticked, leftOut } = reopenedWith({ leftOutHazardRefs: [{ hazardId: 'h1' }] }, ['h1']);
    expect(ticked).toBeUndefined();
    expect(leftOut).toEqual([{ hazardId: 'h1' }]);
  });

  it('goes by the ticks alone in a draft from before the unticks were kept, and only once', () => {
    const old = { hazardRefs: [{ hazardId: 'h1' }] };
    const { post, ticked, leftOut } = reopenedWith(old, ['h1', 'h2']);
    expect(ticked).toEqual(old.hazardRefs);
    expect(leftOut).toEqual([{ hazardId: 'h2' }]);
    // Ticked since, and still ticked when the time they give sends the prompt to ask again.
    const [first] = post.reports;
    if (!first) throw new Error('no report');
    const ticks = { ...first, unbundledHazardIds: [] };
    const again = withBundleCandidates(withBundleCandidates(ticks, []), ['h1', 'h2']);
    expect(bundledIds(again)).toEqual(['h1', 'h2']);
    // Saved once more before the prompt knows what to ask, it still has only its ticks to go by.
    expect(reopenedWith(old, []).leftOut).toBeUndefined();
  });

  it('takes from a failed attempt only what is still this Report’s: not a track taken off, nor pins of a lake it left', () => {
    const post = openPostSheet('body', { waterBodyId: 'wb1', activityId: 'act-1' }, NOW, mint);
    const attempt = toPostDraft(post, 'pending', NOW);
    const failed = {
      ...attempt,
      reports: attempt.reports.map((r) => ({ ...r, sentPinIds: ['pin'] })),
    };
    const { activityId: _off, ...rest } = post.reports[0] as SheetReport;
    const again = (r: SheetReport) =>
      toPostDraft({ ...post, reports: [r] }, 'pending', NOW, failed).reports[0];
    expect(again(rest)).toMatchObject({ sentPinIds: ['pin'] });
    expect(again(rest)?.activityId).toBeUndefined();
    expect(again({ ...rest, idempotencyKey: 'another-lake' })?.sentPinIds).toBeUndefined();
  });

  it('takes the hazards drawn from it, beside the ones it was asked about, each once', () => {
    let post = filled(openPostSheet('body', { waterBodyId: 'wb1' }, NOW, mint));
    const id = post.reports[0]?.id as string;
    const draw = (hazardIds: string[]) =>
      updateReport(post, id, (r) => ({
        ...r,
        sheet: sheetReducer(r.sheet, { type: 'setScalar', key: 'hazardIds', value: hazardIds }),
      }));
    post = draw(['drawn-1', 'h1']);
    post = updateReport(post, id, (r) => ({ ...r, bundleCandidateIds: ['h1', 'h2'] }));
    const refs = (p: typeof post) => toPostDraft(p, 'draft', NOW).reports[0]?.hazardRefs;
    expect(refs(post)).toEqual([{ hazardId: 'h1' }, { hazardId: 'h2' }, { hazardId: 'drawn-1' }]);
    // Reopened, before the ones to ask about load: what it saved, and the one drawn since.
    const reopened = postSheetFromDraft(toPostDraft(post, 'draft', NOW), NOW);
    if (!reopened) throw new Error('the draft did not reopen');
    post = reopened;
    post = draw(['drawn-1', 'h1', 'drawn-2']);
    expect(refs(post)).toEqual([
      { hazardId: 'h1' },
      { hazardId: 'h2' },
      { hazardId: 'drawn-1' },
      { hazardId: 'drawn-2' },
    ]);
  });

  it('saves a body-less capture by its coord, and labels the lake it cannot name', () => {
    const post = filled(openPostSheet('body', { coord: { lat: 43.9, lng: -72.1 } }, NOW, mint));
    const draft = toPostDraft(post, 'draft', NOW);
    expect(draft.reports[0]?.coord).toEqual({ lat: 43.9, lng: -72.1 });
    expect(draft.reports[0]?.waterBodyId).toBeUndefined();
    expect(draft.reports[0]?.bodyName).toBeUndefined();
    expect(sheetLabel(post)).toBe('Unknown lake');
  });

  it("carries the sheet's own activity to a first save, with no prior row to read", () => {
    const post = filled(
      openPostSheet('activity', { waterBodyId: 'wb1', activityId: 'act-9' }, NOW, mint),
    );
    expect(toPostDraft(post, 'draft', NOW).reports[0]?.activityId).toBe('act-9');
  });

  it('lifts a pre-sheet form draft into a sheet, keeping the pin and a body-less capture body-less', () => {
    const form = {
      ...emptyReportForm(NOW),
      skateQuality: 'fair' as const,
      surfaceTags: ['glass' as const],
    };
    const legacy = createPostDraft({
      id: 'd1',
      idempotencyKey: 'k1',
      now: NOW,
      reports: [
        createReportDraft({
          id: 'r1',
          idempotencyKey: 'rk1',
          form,
          coord: { lat: 44, lng: -72 },
          putInPin: { lat: 44.1, lng: -72 },
        }),
      ],
    });
    const post = postSheetFromDraft(legacy, NOW);
    const sheet = post?.reports[0]?.sheet;
    expect(sheet?.waterBodyId).toBeUndefined();
    expect(selectedValues(sheet as NonNullable<typeof sheet>, 'quality')).toEqual(['fair']);
    expect(sheet?.scalars.point).toEqual({ lat: 44.1, lng: -72 });
    expect(post?.reports[0]?.coord).toEqual({ lat: 44, lng: -72 });
    expect(postSheetFromDraft({ ...legacy, reports: [] }, NOW)).toBeNull();
    expect(
      postSheetFromDraft(
        {
          ...legacy,
          reports: [
            { ...(legacy.reports[0] as NonNullable<(typeof legacy.reports)[0]>), form: undefined },
          ],
        },
        NOW,
      ),
    ).toBeNull();
  });
});

describe('revivePostSheet / revivePostDraft — what an earlier build stored (D210)', () => {
  /** A Report's chips as a pre-D210 build wrote them: `sighting`, single-select, no `sightings`. */
  function beforeD210(sheet: ReportSheetState): ReportSheetState {
    const { sightings: _absent, ...fields } = sheet.fields;
    const sighting = { chips: [{ key: 'open', value: 'open', tier: 'solid' }], multi: false };
    return {
      ...sheet,
      fields: { ...fields, sighting: { ...sighting, touched: true } },
    } as unknown as ReportSheetState;
  }

  it('brings every stored Report to this build’s fields, keeping the sighting chosen', () => {
    const post = filled(
      openPostSheet('body', { waterBodyId: 'wb1', bodyName: 'Morey' }, NOW, mint),
    );
    const stored: PostSheet = {
      ...post,
      reports: post.reports.map((r) => ({ ...r, sheet: beforeD210(r.sheet) })),
    };
    const revived = revivePostSheet(stored);
    const sheet = revived.reports[0]?.sheet as ReportSheetState;
    expect(toReportInput(sheet).sightings).toEqual([{ type: 'open' }]);
    // A current sheet, and a pre-sheet form draft, come back as they were.
    expect(revivePostSheet(post)).toBe(post);
    const queued = toPostDraft(stored, 'pending', NOW);
    const draft = revivePostDraft(queued);
    expect(draft).not.toBe(queued);
    expect(selectedValues(draft.reports[0]?.sheet as ReportSheetState, 'sightings')).toEqual([
      { type: 'open' },
    ]);
    expect(revivePostDraft(draft)).toBe(draft);
    const formDraft = createPostDraft({
      id: 'd1',
      idempotencyKey: 'k1',
      now: NOW,
      reports: [createReportDraft({ id: 'r1', idempotencyKey: 'rk1', form: emptyReportForm(NOW) })],
    });
    expect(revivePostDraft(formDraft)).toBe(formDraft);
  });
});

describe('postSheetForEdit', () => {
  it('seeds from the published Report and its Post, keeps the attached photos, and edits rather than posts', () => {
    const post = postSheetForEdit(
      {
        reportId: 'rep-1',
        waterBodyId: 'wb1',
        bodyName: 'Morey',
        skateEndTime: NOW - 3600e3,
        skateQuality: 'good',
        photoIds: ['ph1'],
      },
      { postId: 'post-1', title: 'Morey', body: 'Words.' },
      NOW,
      mint,
    );
    expect(post.mode).toMatchObject({ kind: 'edit', reportId: 'rep-1', postId: 'post-1' });
    expect(post.title).toBe('Morey');
    expect(post.reports[0]?.keptPhotoIds).toEqual(['ph1']);
    expect(post.reports[0]?.id).toBe('rep-1');
    // An edit is never held to the create-only rules — an old skate stays editable (D199).
    expect(postRefusals(post, NOW + 30 * 24 * 3600e3)).toEqual([]);
    const noPost = postSheetForEdit(
      { reportId: 'rep-1', skateEndTime: NOW, photoIds: [] },
      null,
      NOW,
      mint,
    );
    expect(noPost.mode).toMatchObject({ kind: 'edit', reportId: 'rep-1' });
    expect(noPost.mode).not.toHaveProperty('postId');
  });

  it('keeps where its author had placed their own spot, and not a launch’s', () => {
    const point = { lat: 43.7, lng: -72.15 };
    const seed = { reportId: 'rep-1', waterBodyId: 'wb1', skateEndTime: NOW, photoIds: [], point };
    const opened = postSheetForEdit(seed, null, NOW, mint);
    expect(opened.reports[0]?.placedAt).toEqual(point);
    const atLaunch = postSheetForEdit({ ...seed, putInId: 'launch' }, null, NOW, mint);
    expect(atLaunch.reports[0]).not.toHaveProperty('placedAt');
  });

  it('lets a Report already past a cap be saved as it is, but not grown (B07)', () => {
    const long = 'x'.repeat(REPORT_CHIP_NOTE_MAX_CHARS + 40);
    const seed = {
      reportId: 'rep-1',
      waterBodyId: 'wb1',
      skateEndTime: NOW - 3600e3,
      iceTypes: [{ type: 'black_ice' as const, note: long }],
      photoIds: [],
    };
    const post = postSheetForEdit(seed, null, NOW, mint);
    expect(post.mode.kind === 'edit' && post.mode.held?.chipNotes.iceTypes).toEqual([long.length]);
    // Opened and saved as it is: nothing to refuse.
    expect(postRefusals(post, NOW)).toEqual([]);
    // The note made longer is refused, at the length it may keep.
    const grown = updateReport(post, 'rep-1', (r) => ({
      ...r,
      sheet: sheetFromReport({ ...seed, iceTypes: [{ type: 'black_ice', note: `${long}y` }] }, NOW),
    }));
    expect(postRefusals(grown, NOW)[0]?.message).toContain(`shorten it to ${long.length} or fewer`);
  });
});

describe('sheetRefusals: the website’s three questions (D783)', () => {
  const answered = (actions: SheetAction[], mode?: PostSheet['mode']): PostSheet => {
    const post = openPostSheet('page', { waterBodyId: 'wb1', bodyName: 'Lake Morey' }, NOW, mint);
    return {
      ...post,
      ...(mode ? { mode } : {}),
      reports: post.reports.map((r) => ({
        ...r,
        sheet: [
          {
            type: 'select',
            field: 'endTime',
            key: 'chosen',
            value: { ms: NOW - 3600e3, precision: 'minute' },
          } as SheetAction,
          {
            type: 'select',
            field: 'iceTypes',
            key: 'black_ice',
            value: { type: 'black_ice' },
          } as SheetAction,
          ...actions,
        ].reduce(sheetReducer, r.sheet),
      })),
    };
  };
  const good = { type: 'select', field: 'quality', key: 'good', value: 'good' } as SheetAction;
  const from = (value: string) =>
    ({ type: 'select', field: 'observedFrom', key: value, value }) as SheetAction;

  it('asks the website for what the phone posts without', () => {
    const post = answered([good]);
    expect(postRefusals(post, NOW)).toEqual([]);
    expect(sheetRefusals(post, NOW)).toMatchObject([
      {
        gaps: ['howSeen', 'audience'],
        message: 'Before this can post, add how you saw it and who it’s for.',
      },
    ]);
  });

  it('asks nothing more from shore, and nothing of an edit', () => {
    expect(sheetRefusals(answered([from('shore')]), NOW)).toEqual([]);
    expect(sheetRefusals(answered([], { kind: 'edit', reportId: 'r' }), NOW)).toEqual([]);
  });

  it('refuses for everything the phone’s does, whatever they’ve said', () => {
    fc.assert(
      fc.property(
        fc.subarray([
          good,
          from('on_ice'),
          from('secondhand'),
          {
            type: 'select',
            field: 'suitability',
            key: 'dont_go',
            value: 'dont_go',
          } as SheetAction,
          { type: 'setScalar', key: 'accident', value: { who: [] } } as SheetAction,
          { type: 'deselect', field: 'endTime', key: 'chosen' } as SheetAction,
          { type: 'deselect', field: 'iceTypes', key: 'black_ice' } as SheetAction,
        ]),
        (actions) => {
          const post = answered(actions);
          const web = sheetRefusals(post, NOW).flatMap((r) => r.gaps);
          for (const gap of postRefusals(post, NOW).flatMap((r) => r.gaps))
            expect(
              gap === 'howWasIt'
                ? web.includes('quality') && web.includes('audience')
                : web.includes(gap),
            ).toBe(true);
        },
      ),
    );
  });
});

describe('postRefusals (D189 / D199 before Post)', () => {
  it('names the lake and the gaps per Report, in the server’s words; a bundled hazard counts', () => {
    let post = openPostSheet('body', { waterBodyId: 'wb1', bodyName: 'Morey' }, NOW, mint);
    post = addLake(post, { waterBodyId: 'wb2', bodyName: 'Fairlee' }, NOW, mint);
    const refusals = postRefusals(post, NOW);
    expect(refusals.map((r) => r.bodyName)).toEqual(['Morey', 'Fairlee']);
    expect(refusals[0]?.gaps).toEqual(['endTime', 'howWasIt', 'observation']);
    expect(refusals[0]?.message).toMatch(/^Before this can post/);

    const ok = filled(post);
    const second = ok.reports[1] as NonNullable<(typeof ok.reports)[1]>;
    const withHazard = updateReport(ok, second.id, (r) => ({
      ...r,
      bundleCandidateIds: ['h1'],
      sheet: [
        {
          type: 'select' as const,
          field: 'suitability' as const,
          key: 'dont_go',
          value: 'dont_go',
        },
        {
          type: 'select' as const,
          field: 'endTime' as const,
          key: 'pinned',
          value: { ms: NOW - 60_000, precision: 'minute' },
        },
      ].reduce(sheetReducer, r.sheet),
    }));
    expect(postRefusals(withHazard, NOW)).toEqual([]);
  });

  it('a body-less capture with no coord is a gap; with a coord it validates against the flush', () => {
    const post = filled(openPostSheet('page', {}, NOW, mint));
    expect(postRefusals(post, NOW)[0]?.gaps).toEqual(['body']);
    const located = updateReport(post, post.reports[0]?.id ?? '', (r) => ({
      ...r,
      coord: { lat: 44, lng: -72 },
    }));
    expect(postRefusals(located, NOW)).toEqual([]);
  });

  it('a time that can’t post is refused at When: too old, or not come yet', () => {
    const post = filled(openPostSheet('body', { waterBodyId: 'wb1' }, NOW, mint));
    const ending = (ms: number, precision: 'minute' | 'gps' = 'minute') =>
      updateReport(post, post.reports[0]?.id ?? '', (r) => ({
        ...r,
        sheet: sheetReducer(r.sheet, {
          type: 'select',
          field: 'endTime',
          key: 'chosen',
          value: { ms, precision },
        }),
      }));
    const refused = (p: PostSheet) =>
      postRefusals(p, NOW).map(({ gaps, message }) => ({ gaps, message }));
    expect(refused(ending(NOW - 8 * 86_400_000))).toEqual([
      { gaps: ['endTime'], message: STALE_REPORT_MESSAGE },
    ]);
    expect(refused(ending(NOW + 16 * 60_000))).toEqual([
      { gaps: ['endTime'], message: FUTURE_REPORT_MESSAGE },
    ]);
    // Rounded up, as people do.
    expect(refused(ending(NOW + 15 * 60_000))).toEqual([]);
    // A watch's clock may be a few minutes fast, and not hours.
    expect(refused(ending(NOW + 16 * 60_000, 'gps'))).toEqual([]);
    expect(refused(ending(NOW + 86_400_000, 'gps'))[0]?.gaps).toEqual(['endTime']);
    const edit: PostSheet = { ...ending(NOW + 16 * 60_000), mode: { kind: 'edit', reportId: 'r' } };
    expect(refused(edit)[0]?.message).toBe(FUTURE_REPORT_MESSAGE);
  });

  it('a report already posted as no time at all can still be edited, and none can be posted that way', () => {
    const post = filled(openPostSheet('body', { waterBodyId: 'wb1' }, NOW, mint));
    const end = NOW - 3_600_000;
    const instant = updateReport(post, post.reports[0]?.id ?? '', (r) => ({
      ...r,
      sheet: [
        {
          type: 'select' as const,
          field: 'endTime' as const,
          key: 'chosen',
          value: { ms: end, precision: 'minute' },
        },
        { type: 'setScalar' as const, key: 'skateStartTime' as const, value: end },
      ].reduce(sheetReducer, r.sheet),
    }));
    expect(postRefusals(instant, NOW)[0]?.message).toBe(SKATE_WINDOW_WORDS.backward);
    expect(postRefusals({ ...instant, mode: { kind: 'edit', reportId: 'r' } }, NOW)).toEqual([]);
  });

  it('something seen and not how is refused under How did you see it?', () => {
    const post = filled(openPostSheet('body', { waterBodyId: 'wb1' }, NOW, mint));
    const seen = updateReport(post, post.reports[0]?.id ?? '', (r) => ({
      ...r,
      sheet: sheetReducer(r.sheet, {
        type: 'select',
        field: 'sightings',
        key: 'open',
        value: { type: 'open' },
      }),
    }));
    expect(postRefusals(seen, NOW)).toMatchObject([
      { gaps: [], sections: ['observedFrom'], message: SIGHTING_NEEDS_VANTAGE_WORDS },
    ]);
  });

  it('two things to put right are both named, in the order the page has them', () => {
    const post = filled(openPostSheet('body', { waterBodyId: 'wb1' }, NOW, mint));
    const both = updateReport(post, post.reports[0]?.id ?? '', (r) => ({
      ...r,
      sheet: [
        {
          type: 'select' as const,
          field: 'thickness' as const,
          key: 'reading:1',
          value: { method: 'measured' as const },
        },
        {
          type: 'select' as const,
          field: 'sightings' as const,
          key: 'open',
          value: { type: 'open' as const },
        },
      ].reduce(sheetReducer, r.sheet),
    }));
    expect(postRefusals(both, NOW)).toMatchObject([
      { gaps: [], sections: ['observedFrom', 'thickness'] },
    ]);
  });

  it('a reading left without its number is named in words, not by its field', () => {
    const post = filled(openPostSheet('body', { waterBodyId: 'wb1' }, NOW, mint));
    const blank = updateReport(post, post.reports[0]?.id ?? '', (r) => ({
      ...r,
      sheet: sheetReducer(r.sheet, {
        type: 'select',
        field: 'thickness',
        key: 'reading:1',
        value: { method: 'measured', where: { sector: 'N' } },
      }),
    }));
    expect(postRefusals(blank, NOW)[0]?.message).toBe(
      'One of your thickness readings has no number. Add one, say whether the ice held you, or remove the reading.',
    );
  });

  it('a week-old end time is refused with the window sentence; a future one too', () => {
    const post = filled(openPostSheet('body', { waterBodyId: 'wb1' }, NOW, mint));
    const old = updateReport(post, post.reports[0]?.id ?? '', (r) => ({
      ...r,
      sheet: sheetReducer(r.sheet, {
        type: 'select',
        field: 'endTime',
        key: 'old',
        value: { ms: NOW - 8 * 24 * 3600e3, precision: 'half_hour' },
      }),
    }));
    expect(postRefusals(old, NOW)[0]?.message).toMatch(/up to a week/);
    const future = updateReport(post, post.reports[0]?.id ?? '', (r) => ({
      ...r,
      sheet: sheetReducer(r.sheet, {
        type: 'select',
        field: 'endTime',
        key: 'future',
        value: { ms: NOW + 3 * 3600e3, precision: 'half_hour' },
      }),
    }));
    expect(postRefusals(future, NOW)[0]?.message).toMatch(/future/);
  });
});

describe('reportsInTimeOrder / sectionsFilled (A10-6)', () => {
  const NOW = Date.UTC(2026, 0, 10, 20);
  const mint = (() => {
    let n = 0;
    return () => `id${++n}`;
  })();
  const withEnd = (post: PostSheet, reportId: string, ms: number): PostSheet =>
    updateReport(post, reportId, (r) => ({
      ...r,
      sheet: sheetReducer(r.sheet, {
        type: 'select',
        field: 'endTime',
        key: 'chosen',
        value: { ms, precision: 'minute' },
      }),
    }));

  it('sorts by end time, earliest first, and keeps untimed Reports after in their own order', () => {
    let post = openPostSheet('body', { waterBodyId: 'a', bodyName: 'A' }, NOW, mint);
    post = addLake(post, { waterBodyId: 'b', bodyName: 'B' }, NOW, mint);
    post = addLake(post, { waterBodyId: 'c', bodyName: 'C' }, NOW, mint);
    const [a, b, c] = post.reports as [SheetReport, SheetReport, SheetReport];
    post = withEnd(post, a.id, NOW - 3600_000);
    post = withEnd(post, c.id, NOW - 7200_000);
    expect(reportsInTimeOrder(post).map((r) => r.bodyName)).toEqual(['C', 'A', 'B']);
    expect(post.reports.map((r) => r.bodyName)).toEqual(['A', 'B', 'C']);
    expect(reportEndMs(b)).toBeUndefined();
  });

  it('counts the sections with something in them', () => {
    let post = openPostSheet('body', { waterBodyId: 'a', bodyName: 'A' }, NOW, mint);
    const first = post.reports[0] as SheetReport;
    expect(sectionsFilled(first.sheet)).toBe(0);
    post = withEnd(post, first.id, NOW - 60_000);
    post = updateReport(post, first.id, (r) => ({
      ...r,
      sheet: sheetReducer(r.sheet, {
        type: 'select',
        field: 'quality',
        key: 'good',
        value: 'good',
      }),
    }));
    expect(sectionsFilled((post.reports[0] as SheetReport).sheet)).toBe(2);
    expect(SHEET_SECTION_COUNT).toBe(10);
  });
});

describe('the photo pool (A10-7)', () => {
  const NOW = Date.UTC(2026, 0, 10, 20);
  const H = 3600_000;
  let n = 0;
  const mint = () => `p${++n}`;
  const crystal: Polygon = {
    type: 'Polygon',
    coordinates: [
      [
        [-72.15, 43.63],
        [-72.12, 43.63],
        [-72.12, 43.65],
        [-72.15, 43.65],
        [-72.15, 43.63],
      ],
    ],
  };
  const photo = (id: string, over: Partial<DraftPhoto> = {}): DraftPhoto => ({
    id,
    fullUri: `${id}:full`,
    thumbUri: `${id}:thumb`,
    placeOnMap: false,
    ...over,
  });
  const twoLakes = () => {
    let post = openPostSheet('body', { waterBodyId: 'c', bodyName: 'Crystal' }, NOW, mint);
    post = addLake(post, { waterBodyId: 'm', bodyName: 'Mascoma' }, NOW, mint);
    const [c, m] = post.reports as [SheetReport, SheetReport];
    const end = (p: PostSheet, id: string, ms: number, start?: number) =>
      updateReport(p, id, (r) => ({
        ...r,
        sheet: {
          ...sheetReducer(r.sheet, {
            type: 'select',
            field: 'endTime',
            key: 'chosen',
            value: { ms, precision: 'minute' },
          }),
          scalars: {
            ...r.sheet.scalars,
            ...(start !== undefined ? { skateStartTime: start } : {}),
          },
        },
      }));
    post = end(post, c.id, NOW, NOW - 2 * H);
    post = end(post, m.id, NOW - 4 * H, NOW - 5 * H);
    return { post, c, m };
  };

  it('adds photos where the day says, places the ones on the lake, pools the rest', () => {
    const { post, c, m } = twoLakes();
    const candidates = assignCandidates(post, { c: crystal });
    const next = addPostPhotos(
      post,
      [
        photo('a', { takenAtMs: NOW - H, coord: { lat: 43.64, lng: -72.13 } }),
        // On the lake by its box, ~150 m up the bank: Crystal's, and not placed (D42).
        photo('bank', { coord: { lat: 43.6513, lng: -72.13 } }),
        photo('b', { takenAtMs: NOW - 4.5 * H }),
        photo('lunch', { takenAtMs: NOW - 3 * H }),
        photo('nowhere'),
      ],
      candidates,
    );
    const onC = next.reports.find((r) => r.id === c.id)?.photos ?? [];
    const onM = next.reports.find((r) => r.id === m.id)?.photos ?? [];
    expect(onC.map((p) => [p.id, p.placeOnMap])).toEqual([
      ['a', true],
      ['bank', false],
    ]);
    expect(onM.map((p) => p.id)).toEqual(['b']);
    expect(unassignedPhotos(next).map((p) => p.id)).toEqual(['lunch', 'nowhere']);
    expect(next.dirty).toBe(true);
    expect(photoCounts(next)).toEqual({ total: 5, assigned: 3 });
    // The pool is the Post's refusal, ahead of any Report's.
    expect(postRefusals(next, NOW)[0]).toMatchObject({
      reportId: '',
      message: expect.stringMatching(/2 photos aren't on a lake yet/),
    });
  });

  it('a look’s photos are judged by the time it was, not by a start given before they said so', () => {
    const { m } = twoLakes();
    const start = NOW - 5 * 3_600_000;
    const begun = {
      ...m,
      sheet: sheetReducer(m.sheet, { type: 'setScalar', key: 'skateStartTime', value: start }),
    };
    expect(reportCandidate(begun, {}).startMs).toBe(start);
    const looked = sheetReducer(begun.sheet, {
      type: 'select',
      field: 'observedFrom',
      key: 'shore',
      value: 'shore',
    });
    expect(reportCandidate({ ...begun, sheet: looked }, {})).not.toHaveProperty('startMs');
  });

  it('re-runs the rules quietly when a lake’s outline arrives', () => {
    const { post, c } = twoLakes();
    const before = addPostPhotos(
      post,
      [photo('x', { coord: { lat: 43.64, lng: -72.13 } })],
      assignCandidates(post, {}),
    );
    expect(unassignedPhotos(before)).toHaveLength(1);
    const clean = { ...before, dirty: false };
    const after = reassignPool(clean, assignCandidates(clean, { c: crystal }));
    expect(unassignedPhotos(after)).toHaveLength(0);
    expect(after.reports.find((r) => r.id === c.id)?.photos[0]).toMatchObject({
      id: 'x',
      placeOnMap: true,
    });
    expect(after.dirty).toBe(false);
    expect(reassignPool(after, assignCandidates(after, { c: crystal }))).toBe(after);
  });

  it('the author says: this lake, the put-in, leave it out, place it here', () => {
    const { post, c, m } = twoLakes();
    let next = addPostPhotos(post, [photo('q')], assignCandidates(post, {}));
    next = movePhotoToReport(next, 'q', m.id, assignCandidates(next, {}));
    expect(findPhoto(next, 'q')?.reportId).toBe(m.id);
    expect(unassignedPhotos(next)).toHaveLength(0);
    next = sendPhotoToAccess(next, 'q', { kind: 'put_in', id: 'launch-1' });
    expect(findPhoto(next, 'q')?.reportId).toBeNull();
    expect(next.photos?.[0]?.attachTo).toEqual({ kind: 'put_in', id: 'launch-1' });
    expect(next.photos?.[0]?.placeOnMap).toBe(false);
    expect(postRefusals(next, NOW).find((r) => r.reportId === '')).toBeUndefined();
    expect(photoCounts(next)).toEqual({ total: 1, assigned: 1 });
    next = movePhotoToReport(next, 'q', c.id, assignCandidates(next, {}));
    expect(findPhoto(next, 'q')?.photo.attachTo).toBeUndefined();
    next = placePhotoOnLake(next, 'q', crystal, { lat: 43.64, lng: -72.13 });
    expect(findPhoto(next, 'q')?.photo).toMatchObject({
      coord: { lat: 43.64, lng: -72.13 },
      placeOnMap: true,
    });
    // Moved to a lake its coordinate is not on: the placement does not ride along (D42).
    next = movePhotoToReport(next, 'q', m.id, assignCandidates(next, { c: crystal }));
    expect(findPhoto(next, 'q')?.photo).toMatchObject({
      coord: { lat: 43.64, lng: -72.13 },
      placeOnMap: false,
    });
    // And back to the lake it is on: placed by it again, the coordinate having stayed.
    next = sendPhotoToAccess(next, 'q', { kind: 'parking_area', id: 'lot-1' });
    expect(findPhoto(next, 'q')?.photo.coord).toEqual({ lat: 43.64, lng: -72.13 });
    next = movePhotoToReport(next, 'q', c.id, assignCandidates(next, { c: crystal }));
    expect(findPhoto(next, 'q')?.photo.placeOnMap).toBe(true);
    expect(findPhoto(next, 'q')?.photo.attachTo).toBeUndefined();
    next = dropPhoto(next, 'q');
    expect(findPhoto(next, 'q')).toBeNull();
    expect(dropPhoto(next, 'q')).toBe(next);
  });

  it('carries the pool through the draft round trip', () => {
    const { post } = twoLakes();
    const withPool = addPostPhotos(post, [photo('z')], assignCandidates(post, {}));
    const draft = toPostDraft(withPool, 'draft', NOW);
    expect(draft.photos?.map((p) => p.id)).toEqual(['z']);
    const back = postSheetFromDraft(draft, NOW);
    expect(back?.photos?.map((p) => p.id)).toEqual(['z']);
    const empty = toPostDraft(post, 'draft', NOW);
    expect(empty.photos).toBeUndefined();
  });
});

describe('photos placed along a track on a new Post (D478)', () => {
  const H = 3600_000;
  let n = 0;
  const mint = () => `t${++n}`;
  const crystal: Polygon = {
    type: 'Polygon',
    coordinates: [
      [
        [-72.15, 43.63],
        [-72.12, 43.63],
        [-72.12, 43.65],
        [-72.15, 43.65],
        [-72.15, 43.63],
      ],
    ],
  };
  const home = { lat: 43.7, lng: -72.3 };
  const water = { lat: 43.64, lng: -72.13 };
  // A minute out on the water, ~40 m between the fixes.
  const T = NOW - H;
  const track = [
    { lat: 43.645, lng: -72.13, timestamp: T },
    { lat: 43.6454, lng: -72.13, timestamp: T + 60_000 },
  ];
  const photo = (id: string, over: Partial<DraftPhoto> = {}): DraftPhoto => ({
    id,
    fullUri: `${id}:full`,
    thumbUri: `${id}:thumb`,
    placeOnMap: false,
    ...over,
  });
  /** Crystal, its window around the track, and the track's activity linked. */
  const sheet = (activityId = 'act'): PostSheet => {
    const post = openPostSheet('body', { waterBodyId: 'c', bodyName: 'Crystal' }, NOW, mint);
    const id = post.reports[0]?.id as string;
    return updateReport(post, id, (r) => ({
      ...r,
      activityId,
      sheet: {
        ...sheetReducer(r.sheet, {
          type: 'select',
          field: 'endTime',
          key: 'gps',
          value: { ms: T + 60_000, precision: 'gps' },
        }),
        scalars: { ...r.sheet.scalars, skateStartTime: T },
      },
    }));
  };
  const onReport = (p: PostSheet, id: string) => findPhoto(p, id)?.photo;

  it('places a photo with an instant and no location along the track as it is added', () => {
    const post = sheet();
    const next = addPostPhotos(
      post,
      [photo('g', { takenAtMs: T + 30_000, takenAtExact: true })],
      assignCandidates(post, { c: crystal }, { act: track }),
    );
    expect(onReport(next, 'g')).toMatchObject({ placeOnMap: true, placement: 'track' });
    expect(onReport(next, 'g')?.coord?.lat).toBeCloseTo(43.6452, 9);
  });

  it('never places along the track by a clock read in the browser’s zone', () => {
    const post = sheet();
    const next = addPostPhotos(
      post,
      [photo('local', { takenAtMs: T + 30_000 })],
      assignCandidates(post, { c: crystal }, { act: track }),
    );
    expect(onReport(next, 'local')).toMatchObject({ placeOnMap: false });
    expect(onReport(next, 'local')?.placement).toBeUndefined();
    expect(placeAlongTracks(next, assignCandidates(next, { c: crystal }, { act: track }))).toBe(
      next,
    );
  });

  it('its own location on the water wins; one off the water loses to the track', () => {
    const post = sheet();
    const next = addPostPhotos(
      post,
      [
        photo('own', { takenAtMs: T + 30_000, takenAtExact: true, coord: water }),
        photo('off', { takenAtMs: T + 30_000, takenAtExact: true, coord: home }),
      ],
      assignCandidates(post, { c: crystal }, { act: track }),
    );
    expect(onReport(next, 'own')).toMatchObject({ coord: water, placeOnMap: true });
    expect(onReport(next, 'own')?.placement).toBeUndefined();
    expect(onReport(next, 'off')).toMatchObject({ placeOnMap: true, placement: 'track' });
    expect(onReport(next, 'off')?.coord).not.toEqual(home);
    // The file's own is still known, in a draft from before it was kept apart too.
    expect(onReport(next, 'off')?.fileCoord).toEqual(home);
    const again = placeAlongTracks(next, assignCandidates(next, { c: crystal }, { act: track }));
    expect(again).toBe(next);
  });

  it('one by the shore has the spot a track gives it, unless its author put it on the map first (D478, D746)', () => {
    const post = sheet();
    const shore = { lat: 43.6302, lng: -72.13 };
    const timed = { takenAtMs: T + 30_000, takenAtExact: true as const, coord: shore };
    let next = addPostPhotos(
      post,
      [photo('pressed', timed), photo('kept off', timed), photo('nobody’s', timed)],
      assignCandidates(post, { c: crystal }),
    );
    for (const id of ['pressed', 'kept off']) next = placePhotoOnLake(next, id, crystal);
    next = unplacePhotoByHand(next, 'kept off');
    const pressed = onReport(next, 'pressed');
    expect(pressed).toMatchObject({ coord: shore, placeOnMap: true });
    next = placeAlongTracks(next, assignCandidates(next, { c: crystal }, { act: track }));
    const along = { lat: expect.closeTo(43.6452, 9), lng: -72.13 };
    expect(onReport(next, 'pressed')).toBe(pressed);
    expect(onReport(next, 'nobody’s')).toMatchObject({
      coord: along,
      fileCoord: shore,
      placement: 'track',
      placeOnMap: true,
    });
    // Off the map still, and that's where it goes back to.
    expect(onReport(next, 'kept off')).toMatchObject({
      coord: along,
      placement: 'off',
      placeOnMap: false,
    });
    next = placePhotoOnLake(next, 'kept off', crystal);
    expect(onReport(next, 'kept off')).toMatchObject({ coord: along, placeOnMap: true });
    // Another track, and then none: the one they pressed is where it was all along.
    const other = track.map((f) => ({ ...f, lat: f.lat - 0.005 }));
    next = placeAlongTracks(next, assignCandidates(next, { c: crystal }, { act: other }));
    expect(onReport(next, 'nobody’s')?.coord?.lat).toBeCloseTo(43.6402, 9);
    expect(onReport(next, 'pressed')).toBe(pressed);
    next = updateReport(next, post.reports[0]?.id as string, ({ activityId: _gone, ...r }) => ({
      ...r,
      photos: r.photos.map(offTheTrack),
    }));
    next = placeAlongTracks(next, assignCandidates(next, { c: crystal }));
    expect(onReport(next, 'pressed')).toEqual(pressed);
    expect(onReport(next, 'nobody’s')).toMatchObject({ coord: shore, placeOnMap: false });
  });

  it('one sent to a launch and back has the track’s spot again, or its own once the track is gone', () => {
    const post = sheet();
    const known = (p: PostSheet, tracks = {}) => assignCandidates(p, { c: crystal }, tracks);
    const on = post.reports[0]?.id as string;
    const sent = sendPhotoToAccess(
      addPostPhotos(
        post,
        [photo('far', { takenAtMs: T + 30_000, takenAtExact: true, coord: home })],
        known(post, { act: track }),
      ),
      'far',
      { kind: 'put_in', id: 'l' },
    );
    expect(sent.photos).toMatchObject([{ id: 'far', placeOnMap: false }]);
    const back = (tracks?: object) =>
      onReport(movePhotoToReport(sent, 'far', on, known(sent, tracks)), 'far');
    expect(back({ act: track })).toMatchObject({ placement: 'track', placeOnMap: true });
    expect(back()).toMatchObject({ coord: home, placeOnMap: false });
    expect(back()).not.toHaveProperty('placement');
  });

  it('with the put-in hidden, a spot they placed and haven’t finished is still asked for (D746, D748)', () => {
    const where = { sector: 'N' as const };
    const began = sheet();
    const id = began.reports[0]?.id as string;
    const act = (p: PostSheet, ...actions: SheetAction[]) =>
      updateReport(p, id, (r) => ({ ...r, sheet: actions.reduce(sheetReducer, r.sheet) }));
    const known = (p: PostSheet) => assignCandidates(p, { c: crystal }, { act: track });
    const typed = { mode: 'spot', method: 'told', value: '', min: '', max: '', pokes: '', where };
    let p = act(
      began,
      { type: 'typeThickness', key: 'reading:1', typed } as SheetAction,
      { type: 'setScalar', key: 'point', value: { lat: 43.63, lng: -72.13 } },
      { type: 'setScalar', key: 'accessNote', value: 'By the bend.' },
    );
    p = addPostPhotos(
      p,
      [
        photo('by the track', { takenAtMs: T + 30_000, takenAtExact: true }),
        photo('own', { coord: water }),
      ],
      known(p),
    );
    expect(onReport(p, 'by the track')?.placement).toBe('track');
    const steps: SheetAction[] = [
      { type: 'setScalar', key: 'showPutIn', value: false },
      { type: 'setScalar', key: 'parkingAreaId', value: 'lot' },
      { type: 'setScalar', key: 'point', value: undefined },
    ];
    for (const step of steps) {
      p = act(p, step);
      p = placeAlongTracks(p, known(p));
      const now = p.reports[0]?.sheet as ReportSheetState;
      expect(placedUnsaid(now)).toBe('reading:1');
      expect(now.typedThickness?.['reading:1']?.where).toEqual(where);
      // So near both ends of the track it has no spot, and the one on the water is the server's to hold back.
      expect(onReport(p, 'by the track')).toMatchObject({ placeOnMap: false });
      expect(onReport(p, 'own')).toMatchObject({ coord: water, placeOnMap: true });
    }
    // Said, it's in the report, with its place.
    p = act(p, {
      type: 'select',
      field: 'thickness',
      key: 'reading:1',
      value: { method: 'told', supportable: false, where },
    } as SheetAction);
    const said = p.reports[0]?.sheet as ReportSheetState;
    expect(placedUnsaid(said)).toBeNull();
    expect(toReportInput(said)).toMatchObject({
      iceThickness: { readings: [{ supportable: false, where }] },
      showPutIn: false,
      gettingOnNote: null,
    });
  });

  it('one with its own location is on the map at the one spot it has, or off it (D746)', () => {
    const post = sheet();
    const shore = { lat: 43.6302, lng: -72.13 }; // ~22 m out from the south shore: the author's press
    let next = addPostPhotos(
      post,
      [
        photo('own', { coord: water }),
        photo('shore', { coord: shore }),
        photo('far', { coord: home }),
      ],
      assignCandidates(post, { c: crystal }),
    );
    const on = (id: string, at?: { lat: number; lng: number }) =>
      placePhotoOnLake(next, id, crystal, at);
    expect(onReport(next, 'own')).toMatchObject({ coord: water, placeOnMap: true });
    expect(onReport(next, 'shore')).toMatchObject({ coord: shore, placeOnMap: false });
    // Another spot asked for changes nothing, on the map or off it.
    expect(on('own', { lat: 43.641, lng: -72.14 })).toBe(next);
    next = unplacePhotoByHand(next, 'own');
    next = on('own', { lat: 43.641, lng: -72.14 });
    next = on('shore');
    expect(onReport(next, 'own')).toEqual(photo('own', { coord: water, placeOnMap: true }));
    expect(onReport(next, 'shore')).toEqual(
      photo('shore', { coord: shore, placeOnMap: true, pressedOn: 'c' }),
    );
    // With no time the track can say nothing of it, so it stays where it was pressed.
    expect(placeAlongTracks(next, assignCandidates(next, { c: crystal }, { act: track }))).toBe(
      next,
    );
    // Too far out, or no outline to tell by: nothing happens.
    expect(on('far', water)).toBe(next);
    expect(placePhotoOnLake(next, 'far', undefined, water)).toBe(next);
    expect(placePhotoOnLake(next, 'nope', crystal, water)).toBe(next);
  });

  it('comes off the map when its Report’s lake is changed under it, and back with the lake (D746)', () => {
    // As the phone changes a lake: only the id moves.
    const other: Polygon = {
      type: 'Polygon',
      coordinates: [(crystal.coordinates[0] ?? []).map(([lng = 0, lat = 0]) => [lng - 1, lat])],
    };
    const post = sheet();
    const first = assignCandidates(post, { c: crystal });
    const on = addPostPhotos(post, [photo('own', asTaken(water))], first);
    const lake = (p: PostSheet, polygon: Polygon) => {
      const cands = assignCandidates(p, { c: crystal }).map((c) => ({ ...c, polygon }));
      return placeAlongTracks(p, cands);
    };
    const gone = lake(on, other);
    expect(onReport(gone, 'own')).toMatchObject({ coord: water, placeOnMap: false });
    expect(onReport(lake(gone, crystal), 'own')).toEqual({ ...onReport(on, 'own') });
  });

  it('a track photo whose map was closed with nothing pressed is still the track’s (D746)', () => {
    // Also as an older draft has it, with no word on whether the file had a location.
    for (const read of [asTaken(undefined), {}]) {
      const post = sheet();
      const cands = assignCandidates(post, { c: crystal }, { act: track });
      let next = addPostPhotos(
        post,
        [photo('g', { ...read, takenAtMs: T + 30_000, takenAtExact: true })],
        cands,
      );
      const there = onReport(next, 'g')?.coord;
      // The map opened on its spot, and *Done* was pressed without moving it.
      expect(placePhotoOnLake(next, 'g', crystal, there)).toBe(next);
      next = unplacePhotoByHand(next, 'g');
      // So off the map it's still one to place by hand, on this lake and any other.
      const off = onReport(next, 'g') as DraftPhoto;
      expect(off.coord).toBeUndefined();
      for (const lake of [crystal, undefined]) expect(spotRule(off, lake)).toBe('pick');
      next = placePhotoOnLake(next, 'g', crystal, water);
      expect(onReport(next, 'g')).toMatchObject({
        coord: water,
        placeOnMap: true,
        spotPicked: true,
      });
    }
  });

  it('a press by the shore holds for its lake, there and back, until it’s taken off (D746)', () => {
    const shore = { lat: 43.6302, lng: -72.13 };
    const post = addLake(sheet(), { waterBodyId: 'm', bodyName: 'Mascoma' }, NOW, mint);
    const [c, m] = post.reports.map((r) => r.id) as [string, string];
    const cands = (p: PostSheet, known = true) => assignCandidates(p, known ? { c: crystal } : {});
    let next: PostSheet = { ...post, photos: [photo('s', asTaken(shore))] };
    next = movePhotoToReport(next, 's', c, cands(next));
    expect(onReport(next, 's')?.placeOnMap).toBe(false);
    next = placePhotoOnLake(next, 's', crystal);
    next = movePhotoToReport(next, 's', m, cands(next));
    expect(onReport(next, 's')).toMatchObject({ coord: shore, placeOnMap: false });
    // Back before the outline is, and then it arrives.
    next = movePhotoToReport(next, 's', c, cands(next, false));
    expect(onReport(next, 's')?.placeOnMap).toBe(false);
    next = placeAlongTracks(next, cands(next));
    expect(onReport(next, 's')).toMatchObject({ coord: shore, placeOnMap: true });
    expect(onReport(next, 's')).not.toHaveProperty('spotPicked');
    next = unplacePhotoByHand(next, 's');
    next = movePhotoToReport(next, 's', m, cands(next));
    next = movePhotoToReport(next, 's', c, cands(next));
    expect(onReport(next, 's')?.placeOnMap).toBe(false);
  });

  // ~1 km across the middle of Crystal, a fix every 20 m, so a hidden put-in trims part of it.
  const long = Array.from({ length: 51 }, (_, i) => ({
    lat: 43.64,
    lng: -72.1415 + i * 0.00025,
    timestamp: T + i * 10_000,
  }));
  const M = 1 / 111_195;
  const lngs = fc.double({ min: -72.148, max: -72.122, noNaN: true });
  const at = (min: number, max: number) =>
    fc.record({ lat: fc.double({ min, max, noNaN: true }), lng: lngs });
  const mascoma: Polygon = {
    type: 'Polygon',
    coordinates: [
      [
        [-72.2, 43.63],
        [-72.1602, 43.63],
        [-72.1602, 43.65],
        [-72.2, 43.65],
        [-72.2, 43.63],
      ],
    ],
  };
  const steps = fc.array(
    fc.oneof(
      // `done`: the map closed on the spot it opened with.
      fc.record({
        do: fc.constant('place' as const),
        at: fc.option(at(43.62, 43.66), { nil: 'done' as const }),
        known: fc.boolean(),
      }),
      fc.record({ do: fc.constant('off' as const) }),
      fc.record({
        do: fc.constantFrom('move' as const, 'arrive' as const),
        to: fc.constantFrom(0, 1),
        known: fc.boolean(),
        track: fc.boolean(),
      }),
      fc.record({ do: fc.constant('launch' as const) }),
      fc.record({ do: fc.constant('putIn' as const), show: fc.boolean() }),
      fc.record({ do: fc.constant('untrack' as const) }),
      fc.record({ do: fc.constant('otherLake' as const) }),
    ),
    { maxLength: 16 },
  );

  it('whatever anybody does, a photo is where its file says, where the track was, or where they picked (property, D746)', () => {
    const outlines = { c: crystal, m: mascoma };
    // None, on the water, either side of a shore inside the setback, and well out.
    const taken = fc.option(
      fc.oneof(at(43.631, 43.649), at(43.63 - 48 * M, 43.63 + 48 * M), at(43.5, 43.63 - 60 * M)),
      { nil: undefined },
    );
    fc.assert(
      fc.property(taken, fc.integer({ min: -60, max: 560 }), steps, (own, second, moves) => {
        const ms = T + second * 1000;
        let p = addLake(sheet(), { waterBodyId: 'm', bodyName: 'Mascoma' }, NOW, mint);
        const ids = p.reports.map((r) => r.id) as [string, string];
        const cands = (known: boolean, withTrack: boolean) =>
          assignCandidates(p, known ? outlines : {}, withTrack ? { act: long } : {});
        p = {
          ...p,
          photos: [photo('x', { ...asTaken(own), takenAtMs: ms, takenAtExact: true })],
        };
        p = movePhotoToReport(p, 'x', ids[0], cands(true, true));
        const home = () => p.reports.find((r) => r.id === findPhoto(p, 'x')?.reportId);
        const lake = () => home()?.sheet.waterBodyId as 'c' | 'm';
        const along = trackPositionAt(ms, long) ?? undefined;
        const same = (a?: { lat: number; lng: number }, b?: { lat: number; lng: number }) =>
          a !== undefined && a.lat === b?.lat && a.lng === b.lng;
        /** Where the author last picked, and the lake they last put it on by its shore. */
        let picked: { lat: number; lng: number } | undefined;
        let pressed: string | undefined;
        for (const s of moves) {
          const was = onReport(p, 'x') as DraftPhoto;
          const swap = (next: DraftPhoto) =>
            updateReport(p, home()?.id as string, (r) => ({ ...r, photos: [next] }));
          if (s.do === 'place') {
            const spot = s.at === 'done' ? was.coord : s.at;
            p = placePhotoOnLake(p, 'x', s.known ? outlines[lake()] : undefined, spot);
            const now = onReport(p, 'x') as DraftPhoto;
            if (own === undefined && s.at !== 'done' && home()) picked = s.at;
            if (own && !was.placeOnMap && now.placeOnMap)
              pressed =
                same(now.coord, own) && !onWater(own, outlines[lake()]) ? lake() : undefined;
            if (s.at === 'done' && was.placement === 'track' && home() && !own)
              expect(now).toBe(was);
          } else if (s.do === 'off') {
            p = unplacePhotoByHand(p, 'x');
            if (was.placeOnMap) pressed = undefined;
          } else if (s.do === 'move')
            p = movePhotoToReport(p, 'x', ids[s.to] as string, cands(s.known, s.track));
          else if (s.do === 'launch') p = sendPhotoToAccess(p, 'x', { kind: 'put_in', id: 'l' });
          else if (s.do === 'arrive') p = placeAlongTracks(p, cands(s.known, s.track));
          else if (s.do === 'otherLake') {
            if (home()) p = swap(unplacedByTheApp(was));
          } else
            p = updateReport(p, ids[0], ({ activityId, ...r }) => ({
              ...r,
              ...(s.do === 'untrack' || activityId === undefined ? {} : { activityId }),
              ...(s.do === 'untrack' ? { photos: r.photos.map(offTheTrack) } : {}),
              sheet: {
                ...r.sheet,
                scalars: {
                  ...r.sheet.scalars,
                  ...(s.do === 'putIn' ? { showPutIn: s.show } : {}),
                },
              },
            }));
          const now = onReport(p, 'x') as DraftPhoto;
          const here = outlines[lake()];
          // The file's own word is never lost, or taken from anywhere else.
          expect(now.fileCoord).toEqual(own ?? null);
          expect(ownLocation(now)).toEqual(own);
          expect(now.spotPicked === true).toBe(picked !== undefined && same(now.coord, picked));
          if (own) expect(same(now.coord, own) || same(now.coord, along)).toBe(true);
          if (!here) continue;
          // Theirs once they've pressed it on: no track that comes, changes or goes moves it, on that lake.
          if (
            own &&
            pressed === lake() &&
            was?.placeOnMap &&
            ['arrive', 'putIn', 'untrack'].includes(s.do)
          )
            expect(now).toMatchObject({ coord: own, placeOnMap: true });
          if (now.placeOnMap) {
            if (now.placement === 'track') {
              expect(pressed).not.toBe(lake());
              expect(same(now.coord, along)).toBe(true);
              expect(own !== undefined && onWater(own, here)).toBe(false);
            } else if (own) {
              expect(same(now.coord, own)).toBe(true);
              // By the shore it's only ever the author's press that puts it on, and keeps it on.
              if (!onWater(own, here))
                expect([byTheLake(own, here), pressed]).toEqual([true, lake()]);
            } else expect(same(now.coord, picked)).toBe(true);
          }
          if (!own) expect(spotRule(now, here)).toBe('pick');
          if (s.do !== 'arrive' || !s.known || !s.track || !own) continue;
          // All of it here, and its one spot is the rule's: on the map there, or off it and knowing it.
          const held = cands(true, true).find((c) => c.reportId === home()?.id)?.track ?? [];
          const then = trackPositionAt(ms, held);
          const byShore = pressed === lake() && byTheLake(own, here);
          const track = !byShore && !onWater(own, here) && then !== null && onWater(then, here);
          expect(now.coord).toEqual(track ? then : own);
          if (now.placement === 'off') expect(now.placeOnMap).toBe(false);
          else expect(now.placeOnMap).toBe(onWater(own, here) || track || byShore);
          expect(spotRule(now, here)).toBe(track || byTheLake(own, here) ? 'own' : 'none');
          // Off, and back on with no map: the same spot.
          const back = putOnTheMap(takenOffTheMap(now), here);
          expect(back.placeOnMap).toBe(track || byTheLake(own, here));
          expect(back.coord).toEqual(now.coord);
          expect(back.placement).toBe(track ? 'track' : back.placeOnMap ? undefined : 'off');
        }
      }),
      { numRuns: 1000 },
    );
  });

  it('places photos added before the track once the track arrives — and only by the track', () => {
    const post = sheet();
    const added = addPostPhotos(
      post,
      [
        photo('later', { takenAtMs: T + 30_000, takenAtExact: true }),
        photo('outside', { takenAtMs: T + 5 * 60_000, takenAtExact: true }),
        // Off the water with no time: nothing the track can say, nothing else moves it.
        photo('bank', { coord: home }),
      ],
      assignCandidates(post, { c: crystal }),
    );
    expect(onReport(added, 'later')).toMatchObject({ placeOnMap: false, unplacedByApp: true });
    const next = placeAlongTracks(added, assignCandidates(added, { c: crystal }, { act: track }));
    expect(onReport(next, 'later')).toMatchObject({ placeOnMap: true, placement: 'track' });
    expect(onReport(next, 'outside')).toEqual(onReport(added, 'outside'));
    expect(onReport(next, 'bank')).toEqual(onReport(added, 'bank'));
    // Nothing left to do: the same sheet back.
    expect(placeAlongTracks(next, assignCandidates(next, { c: crystal }, { act: track }))).toBe(
      next,
    );
    // No track, or no outline yet: nothing is placed.
    expect(placeAlongTracks(added, assignCandidates(added, { c: crystal }))).toBe(added);
    expect(placeAlongTracks(added, assignCandidates(added, {}, { act: track }))).toBe(added);
  });

  it('never moves a hand placement, nor a photo the author took off the map', () => {
    const post = sheet();
    const added = addPostPhotos(
      post,
      [
        photo('hand', { takenAtMs: T + 30_000, takenAtExact: true }),
        photo('off', { takenAtMs: T + 30_000, takenAtExact: true }),
      ],
      assignCandidates(post, { c: crystal }),
    );
    let next = placePhotoOnLake(added, 'hand', crystal, water);
    expect(onReport(next, 'hand')).toMatchObject({
      coord: water,
      placeOnMap: true,
      placement: 'hand',
    });
    // A track placement, then the author takes it off the map.
    next = placeAlongTracks(next, assignCandidates(next, { c: crystal }, { act: track }));
    next = unplacePhotoByHand(next, 'off');
    expect(onReport(next, 'off')).toMatchObject({ placeOnMap: false, placement: 'off' });
    // A new track, the outline again: the author's calls stand.
    const again = placeAlongTracks(next, assignCandidates(next, { c: crystal }, { act: track }));
    expect(again).toBe(next);
    expect(onReport(again, 'hand')?.coord).toEqual(water);
  });

  it('a track-placed photo is moved or taken off with the tools that exist', () => {
    const post = sheet();
    let next = addPostPhotos(
      post,
      [photo('g', { takenAtMs: T + 30_000, takenAtExact: true })],
      assignCandidates(post, { c: crystal }, { act: track }),
    );
    expect(onReport(next, 'g')?.placement).toBe('track');
    // Moved by hand: the click is its place, and it is the author's from here on.
    next = placePhotoOnLake(next, 'g', crystal, water);
    expect(onReport(next, 'g')).toMatchObject({
      coord: water,
      placeOnMap: true,
      placement: 'hand',
    });
    // Off the map: kept on the Report, unplaced, its coordinate no longer sent.
    next = unplacePhotoByHand(next, 'g');
    expect(onReport(next, 'g')).toMatchObject({ placeOnMap: false, placement: 'off' });
    expect(next.reports[0]?.photos).toHaveLength(1);
    // Already off, or not on a Report: nothing to do.
    expect(unplacePhotoByHand(next, 'g')).toBe(next);
    expect(unplacePhotoByHand(next, 'nope')).toBe(next);
    // A pool photo is on no lake: there is nothing to take it off.
    const pooled = { ...next, photos: [photo('pool', { placeOnMap: true })] };
    expect(unplacePhotoByHand(pooled, 'pool')).toBe(pooled);
  });

  it('a track’s coordinate does not ride along to another Report: the rule runs again there', () => {
    let post = sheet();
    post = addLake(post, { waterBodyId: 'm', bodyName: 'Mascoma' }, NOW, mint);
    const m = post.reports[1]?.id as string;
    post = addPostPhotos(
      post,
      [photo('g', { takenAtMs: T + 30_000, takenAtExact: true })],
      assignCandidates(post, { c: crystal }, { act: track }),
    );
    const moved = movePhotoToReport(
      post,
      'g',
      m,
      assignCandidates(post, { c: crystal }, { act: track }),
    );
    const there = onReport(moved, 'g');
    expect(there?.placeOnMap).toBe(false);
    expect(there?.coord).toBeUndefined();
    expect(there?.placement).toBeUndefined();
  });

  it('a hand placement moved to a lake whose outline is on its way is held, then placed on its water', () => {
    let post = sheet();
    post = addLake(post, { waterBodyId: 'm', bodyName: 'Mascoma' }, NOW, mint);
    const m = post.reports[1]?.id as string;
    post = addPostPhotos(
      post,
      [photo('h', { takenAtMs: T + 30_000 }), photo('far', { takenAtMs: T + 30_000 })],
      assignCandidates(post, { c: crystal }),
    );
    expect(post.reports[0]?.photos).toHaveLength(2);
    post = placePhotoOnLake(post, 'h', crystal, water);
    post = placePhotoOnLake(post, 'far', crystal, water);
    // Moved to Mascoma before its outline loaded: held, unplaced, its coordinate never sent.
    const noOutline = assignCandidates(post, { c: crystal });
    let moved = movePhotoToReport(post, 'h', m, noOutline);
    moved = movePhotoToReport(moved, 'far', m, noOutline);
    expect(onReport(moved, 'h')).toMatchObject({
      coord: water,
      placeOnMap: false,
      placement: 'hand',
    });
    expect(placeAlongTracks(moved, noOutline)).toBe(moved);
    // The outline arrives: on its water, the author's pin stands; off it, it stays held and off.
    const mascoma: Polygon = {
      type: 'Polygon',
      coordinates: [
        [
          [-72.16, 43.62],
          [-72.13, 43.62],
          [-72.13, 43.645],
          [-72.16, 43.645],
          [-72.16, 43.62],
        ],
      ],
    };
    const here = { lat: 43.63, lng: -72.15 };
    moved = updateReport(moved, m, (r) => ({
      ...r,
      photos: r.photos.map((p) => (p.id === 'h' ? { ...p, coord: here } : p)),
    }));
    const placed = placeAlongTracks(
      moved,
      assignCandidates(moved, { c: crystal, m: mascoma }, { act: track }),
    );
    expect(onReport(placed, 'h')).toMatchObject({
      coord: here,
      placeOnMap: true,
      placement: 'hand',
    });
    expect(onReport(placed, 'far')).toEqual(onReport(moved, 'far'));
  });

  it('takes an `off` photo landing on a Report as off, and a hand one only on the water', () => {
    const candidate = { reportId: 'r', polygon: crystal, track };
    expect(
      placeOnReportLake(
        photo('o', { coord: water, placement: 'off', placeOnMap: false }),
        candidate,
      ),
    ).toMatchObject({ placeOnMap: false, placement: 'off' });
    expect(
      placeOnReportLake(
        photo('h', { coord: water, placement: 'hand', placeOnMap: true }),
        candidate,
      ),
    ).toMatchObject({ placeOnMap: true, placement: 'hand' });
    expect(
      placeOnReportLake(
        photo('h', { coord: home, placement: 'hand', placeOnMap: true }),
        candidate,
      ),
    ).toMatchObject({ coord: home, placeOnMap: false, placement: 'hand', unplacedByApp: true });
    // The rule found no place for it: unplaced, and marked as the app's doing.
    expect(placeOnReportLake(photo('x', { coord: home }), undefined)).toEqual(
      photo('x', { coord: home, unplacedByApp: true }),
    );
    // Placed, or taken off: the mark goes.
    expect(
      placeOnReportLake(photo('x', { coord: water, unplacedByApp: true }), candidate),
    ).not.toHaveProperty('unplacedByApp');
    expect(
      placeOnReportLake(
        photo('o', { placement: 'off', placeOnMap: false, unplacedByApp: true }),
        candidate,
      ),
    ).not.toHaveProperty('unplacedByApp');
  });

  it('leaves an edit alone: its photos are placed by hand', () => {
    const edit = postSheetForEdit(
      { reportId: 'rep', waterBodyId: 'c', skateEndTime: T + 60_000, photoIds: [] },
      null,
      NOW,
      mint,
    );
    const withPhoto = updateReport(edit, 'rep', (r) => ({
      ...r,
      activityId: 'act',
      photos: [photo('e', { takenAtMs: T + 30_000, takenAtExact: true })],
    }));
    expect(withPhoto.reports[0]?.photos).toHaveLength(1);
    expect(
      placeAlongTracks(withPhoto, assignCandidates(withPhoto, { c: crystal }, { act: track })),
    ).toBe(withPhoto);
  });
});

describe('the lake’s zone and the hidden put-in (D478, founder 2026-12-19)', () => {
  const ZONE = 'America/New_York';
  let n = 0;
  const mint = () => `z${++n}`;
  const crystal: Polygon = {
    type: 'Polygon',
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
  // 81 fixes 10 s apart heading east along 43.64, ~20 m apart: ~1.6 km, all well on the water.
  const T = Date.parse('2026-01-10T19:00:00Z');
  const track = Array.from({ length: 81 }, (_, i) => ({
    lat: 43.64,
    lng: -72.145 + i * 0.00025,
    timestamp: T + i * 10_000,
  }));
  const END = T + 800_000;
  const photo = (id: string, over: Partial<DraftPhoto> = {}): DraftPhoto => ({
    id,
    fullUri: `${id}:full`,
    thumbUri: `${id}:thumb`,
    placeOnMap: false,
    ...over,
  });
  /** A wall clock, as a camera with no offset tag writes it, for the instant `ms` at Crystal. */
  const wallAt = (ms: number) => {
    const d = new Date(ms - 5 * 3_600_000);
    return d.toISOString().slice(0, 19);
  };
  const sheet = (showPutIn?: boolean): PostSheet => {
    const post = openPostSheet('body', { waterBodyId: 'c', bodyName: 'Crystal' }, NOW, mint);
    const id = post.reports[0]?.id as string;
    return updateReport(post, id, (r) => ({
      ...r,
      activityId: 'act',
      sheet: {
        ...sheetReducer(r.sheet, {
          type: 'select',
          field: 'endTime',
          key: 'gps',
          value: { ms: END, precision: 'gps' },
        }),
        scalars: {
          ...r.sheet.scalars,
          skateStartTime: T,
          ...(showPutIn !== undefined ? { showPutIn } : {}),
        },
      },
    }));
  };
  const at = (p: PostSheet, id: string) => findPhoto(p, id)?.photo;
  const setPutIn = (p: PostSheet, showPutIn: boolean) =>
    updateReport(p, p.reports[0]?.id as string, (r) => ({
      ...r,
      sheet: { ...r.sheet, scalars: { ...r.sheet.scalars, showPutIn } },
    }));
  const cands = (p: PostSheet, zones: Record<string, string> = { c: ZONE }) =>
    assignCandidates(p, { c: crystal }, { act: track }, zones);

  it('places a zone-less time by the lake’s zone, and waits for the zone to know it', () => {
    const mid = T + 400_000;
    const wall = photo('w', { takenAtMs: mid, takenAtWall: wallAt(mid) });
    const post = sheet();
    // No zone yet: on the Report by its time, not placed.
    const added = addPostPhotos(post, [wall], cands(post, {}));
    expect(at(added, 'w')).toMatchObject({ placeOnMap: false });
    expect(placeAlongTracks(added, cands(added, {}))).toBe(added);
    // The zone arrives: placed where the track was at 14:06:40 at Crystal.
    const placed = placeAlongTracks(added, cands(added));
    expect(at(placed, 'w')).toMatchObject({ placeOnMap: true, placement: 'track' });
    expect(at(placed, 'w')?.coord?.lng).toBeCloseTo(-72.145 + 40 * 0.00025, 9);
    // The same clock read in another zone would be hours off the track: nothing.
    const elsewhere = placeAlongTracks(added, cands(added, { c: 'Europe/Paris' }));
    expect(elsewhere).toBe(added);
  });

  it('a track placement by a wall clock is not judged again until the zone is here', () => {
    const mid = T + 400_000;
    const post = sheet();
    const placed = addPostPhotos(
      post,
      [photo('w', { takenAtMs: mid, takenAtWall: wallAt(mid) })],
      cands(post),
    );
    expect(at(placed, 'w')?.placement).toBe('track');
    // A reload: the track is back before the zone. The photo stays where it was.
    expect(placeAlongTracks(placed, cands(placed, {}))).toBe(placed);
  });

  it('keys a phone recording’s track by its draft, and a candidate built for one Report', () => {
    const post = updateReport(sheet(), sheet().reports[0]?.id as string, (r) => r);
    const recorded = updateReport(post, post.reports[0]?.id as string, (r) => {
      const { activityId: _a, ...rest } = r;
      return { ...rest, trackDraftId: 'rec-1' };
    });
    const [c] = assignCandidates(recorded, { c: crystal }, { 'rec-1': track }, { c: ZONE });
    expect(c?.track).toBe(track);
    expect(c?.timeZone).toBe(ZONE);
    const one = reportCandidate(recorded.reports[0] as SheetReport, {
      polygon: null,
      track,
      timeZone: null,
    });
    expect(one).not.toHaveProperty('polygon');
    expect(one).not.toHaveProperty('timeZone');
    expect(one.track).toBe(track);
  });

  it('with the put-in hidden, the trimmed ends place nothing; shown again, they place again', () => {
    const early = T + 30_000; // ~60 m from the start: inside the trim
    const middle = T + 400_000;
    const post = sheet();
    let p = addPostPhotos(
      post,
      [
        photo('early', { takenAtMs: early, takenAtExact: true }),
        photo('mid', { takenAtMs: middle, takenAtExact: true }),
        photo('hand', { takenAtMs: early, takenAtExact: true }),
      ],
      cands(post),
    );
    p = placePhotoOnLake(p, 'hand', crystal, { lat: 43.64, lng: -72.1447 });
    expect(at(p, 'early')?.placement).toBe('track');
    // Hidden: the photo on the trimmed stretch comes off, free; the middle one and the pin stay.
    p = setPutIn(p, false);
    p = placeAlongTracks(p, cands(p));
    expect(at(p, 'early')).toMatchObject({ placeOnMap: false });
    expect(at(p, 'early')?.placement).toBeUndefined();
    expect(at(p, 'early')?.coord).toBeUndefined();
    expect(at(p, 'mid')).toMatchObject({ placeOnMap: true, placement: 'track' });
    expect(at(p, 'hand')).toMatchObject({ placeOnMap: true, placement: 'hand' });
    expect(placeAlongTracks(p, cands(p))).toBe(p);
    // Shown again: placed again by the track.
    p = setPutIn(p, true);
    p = placeAlongTracks(p, cands(p));
    expect(at(p, 'early')).toMatchObject({ placeOnMap: true, placement: 'track' });
    // A photo added while it is hidden is never placed on the trim at all.
    const hidden = sheet(false);
    const added = addPostPhotos(
      hidden,
      [photo('late', { takenAtMs: END - 10_000, takenAtExact: true })],
      cands(hidden),
    );
    expect(at(added, 'late')).toMatchObject({ placeOnMap: false });
    // Without the track here (a reload that lost it) the device can't judge a track placement
    // against the trim, so with the put-in hidden every one comes off — fail closed — and the
    // author's pin stays. With the put-in shown, nothing is judged.
    const lost = assignCandidates(setPutIn(p, false), { c: crystal }, {}, { c: ZONE });
    const closed = placeAlongTracks(setPutIn(p, false), lost);
    expect(at(closed, 'early')).toMatchObject({ placeOnMap: false });
    expect(at(closed, 'mid')).toMatchObject({ placeOnMap: false });
    expect(at(closed, 'mid')?.coord).toBeUndefined();
    expect(at(closed, 'hand')).toMatchObject({ placeOnMap: true, placement: 'hand' });
    const shownLost = assignCandidates(p, { c: crystal }, {}, { c: ZONE });
    expect(placeAlongTracks(p, shownLost)).toBe(p);
    // The track back: the middle one is placed again; the early one stays off the trim.
    const back = placeAlongTracks(closed, cands(closed));
    expect(at(back, 'mid')).toMatchObject({ placeOnMap: true, placement: 'track' });
    expect(at(back, 'early')).toMatchObject({ placeOnMap: false });
  });

  it('with the put-in hidden, no photo is placed within the trim of either end (property)', () => {
    const cum = [0];
    for (let i = 1; i < track.length; i++) {
      cum.push((cum[i - 1] as number) + haversineMeters(track[i - 1] as never, track[i] as never));
    }
    const total = cum.at(-1) as number;
    /** How far along the track the skater was at `t`, by the same interpolation. */
    const alongAt = (t: number) => {
      const i = Math.min(Math.floor((t - T) / 10_000), track.length - 2);
      const f = (t - T - i * 10_000) / 10_000;
      return (cum[i] as number) + f * ((cum[i + 1] as number) - (cum[i] as number));
    };
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: T - 60_000, max: END + 60_000 }), {
          minLength: 1,
          maxLength: 8,
        }),
        fc.boolean(),
        (times, viaToggle) => {
          const photos = times.map((t, i) => photo(`p${i}`, { takenAtMs: t, takenAtExact: true }));
          let p: PostSheet;
          if (viaToggle) {
            const shown = sheet(true);
            p = setPutIn(addPostPhotos(shown, photos, cands(shown)), false);
            p = placeAlongTracks(p, cands(p));
          } else {
            const hidden = sheet(false);
            p = placeAlongTracks(addPostPhotos(hidden, photos, cands(hidden)), cands(hidden));
          }
          return (p.reports[0]?.photos ?? []).every((ph) => {
            if (ph.placement !== 'track') return true;
            const along = alongAt(ph.takenAtMs as number);
            return along >= PUT_IN_CLIP_M && total - along >= PUT_IN_CLIP_M;
          });
        },
      ),
    );
  });
});

describe('an unplaced photo the app did not unplace stays off (D478, review 13)', () => {
  const ZONE = 'America/New_York';
  let n = 0;
  const mint = () => `u${++n}`;
  const crystal: Polygon = {
    type: 'Polygon',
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
  const elsewhere: Polygon = {
    type: 'Polygon',
    coordinates: [
      [
        [-71.5, 44.0],
        [-71.4, 44.0],
        [-71.4, 44.1],
        [-71.5, 44.1],
        [-71.5, 44.0],
      ],
    ],
  };
  const T = Date.parse('2026-01-10T19:00:00Z');
  const track = Array.from({ length: 81 }, (_, i) => ({
    lat: 43.64,
    lng: -72.145 + i * 0.00025,
    timestamp: T + i * 10_000,
  }));
  const END = T + 800_000;
  const water = { lat: 43.64, lng: -72.13 };
  const home = { lat: 43.7, lng: -72.3 };
  const photo = (id: string, over: Partial<DraftPhoto> = {}): DraftPhoto => ({
    id,
    fullUri: `${id}:full`,
    thumbUri: `${id}:thumb`,
    placeOnMap: false,
    ...over,
  });
  /** Crystal, its window around the track, holding `photos` as a stored draft would give them back. */
  const sheetWith = (photos: DraftPhoto[], showPutIn = true): PostSheet => {
    const post = openPostSheet('body', { waterBodyId: 'c', bodyName: 'Crystal' }, NOW, mint);
    const id = post.reports[0]?.id as string;
    return updateReport(post, id, (r) => ({
      ...r,
      activityId: 'act',
      photos,
      sheet: {
        ...sheetReducer(r.sheet, {
          type: 'select',
          field: 'endTime',
          key: 'gps',
          value: { ms: END, precision: 'gps' },
        }),
        scalars: { ...r.sheet.scalars, skateStartTime: T, showPutIn },
      },
    }));
  };
  const at = (p: PostSheet, id: string) => findPhoto(p, id)?.photo;

  it('leaves a photo taken off the map on an earlier build unplaced: its own location never posts', () => {
    // The reviewer's case: the earlier phone's *Placed* chip took it off as `placeOnMap: false`,
    // its coordinate kept and no `off` written. The outline is here, no track.
    const post = sheetWith([photo('own', { coord: water })]);
    expect(placeAlongTracks(post, assignCandidates(post, { c: crystal }))).toBe(post);
    // A track and the zone arriving change nothing either, nor the put-in hidden.
    const timed = sheetWith([
      photo('own', { coord: water, takenAtMs: T + 400_000, takenAtExact: true }),
    ]);
    expect(
      placeAlongTracks(timed, assignCandidates(timed, { c: crystal }, { act: track }, { c: ZONE })),
    ).toBe(timed);
    const hidden = sheetWith([photo('own', { coord: water })], false);
    expect(placeAlongTracks(hidden, assignCandidates(hidden, { c: crystal }, { act: track }))).toBe(
      hidden,
    );
    expect(sendablePlacement(at(post, 'own') as DraftPhoto, false, { polygon: crystal })).toEqual({
      placeOnMap: false,
      coord: water,
    });
  });

  it('leaves a hand pin taken off on an earlier build unplaced, with or without a track', () => {
    // An earlier build's pin had no `hand` stamp: its coordinate is the click, taken off the same way.
    const pin = photo('pin', {
      coord: { lat: 43.641, lng: -72.12 },
      takenAtMs: T + 30_000,
      takenAtExact: true,
    });
    const post = sheetWith([pin]);
    for (const c of [
      assignCandidates(post, { c: crystal }),
      assignCandidates(post, { c: crystal }, { act: track }, { c: ZONE }),
    ]) {
      expect(placeAlongTracks(post, c)).toBe(post);
    }
    expect(at(post, 'pin')).toEqual(pin);
  });

  it('places again what a lake change unplaced, on a return to the lake it was on', () => {
    // Added before the outline and the track were here: the app's rule left each unplaced.
    const marked = sheetWith([
      photo('own', { coord: water, unplacedByApp: true }),
      photo('trk', { takenAtMs: T + 400_000, takenAtExact: true, unplacedByApp: true }),
      photo('pin', { coord: { lat: 43.641, lng: -72.12 }, placement: 'hand', unplacedByApp: true }),
    ]);
    const c = assignCandidates(marked, { c: crystal }, { act: track }, { c: ZONE });
    // They arrive: placed by its own location, along the track, and at the pin.
    const placed = placeAlongTracks(marked, c);
    expect(at(placed, 'own')).toMatchObject({ coord: water, placeOnMap: true });
    expect(at(placed, 'trk')).toMatchObject({ placeOnMap: true, placement: 'track' });
    expect(at(placed, 'pin')).toMatchObject({ placeOnMap: true, placement: 'hand' });
    for (const id of ['own', 'trk', 'pin'])
      expect(at(placed, id)).not.toHaveProperty('unplacedByApp');
    const pinned = placed;
    // The lake changes under them (the web's `unplaced`): each comes off, marked as the app's.
    const off = updateReport(pinned, pinned.reports[0]?.id as string, (r) => ({
      ...r,
      photos: r.photos.map(unplacedByTheApp),
    }));
    for (const id of ['own', 'trk', 'pin']) {
      expect(at(off, id)).toMatchObject({ placeOnMap: false, unplacedByApp: true });
    }
    // Another lake's outline places none of them (the track's point goes, the mark stays); their
    // own lake's places each back.
    const away = placeAlongTracks(
      off,
      assignCandidates(off, { c: elsewhere }, { act: track }, { c: ZONE }),
    );
    for (const id of ['own', 'trk', 'pin']) {
      expect(at(away, id)).toMatchObject({ placeOnMap: false, unplacedByApp: true });
    }
    expect(at(away, 'trk')?.coord).toBeUndefined();
    const back = placeAlongTracks(away, c);
    expect(at(back, 'own')).toEqual(at(pinned, 'own'));
    expect(at(back, 'trk')).toEqual(at(pinned, 'trk'));
    expect(at(back, 'pin')).toEqual(at(pinned, 'pin'));
    // One the author took off before the change stays off through it and the return.
    const theirs = updateReport(pinned, pinned.reports[0]?.id as string, (r) => ({
      ...r,
      photos: r.photos.map((p) => unplacedByTheApp(p.id === 'own' ? takenOffTheMap(p) : p)),
    }));
    expect(at(placeAlongTracks(theirs, c), 'own')).toMatchObject({
      placeOnMap: false,
      placement: 'off',
    });
  });

  it('never places an unplaced photo without the app’s mark, whatever passes run (property)', () => {
    const coordArb = fc.constantFrom(undefined, water, home, { lat: 43.64, lng: -72.135 });
    const placementArb = fc.constantFrom(
      undefined,
      'track' as const,
      'hand' as const,
      'off' as const,
    );
    const timeArb = fc.oneof(
      fc.constant({}),
      fc
        .integer({ min: -60_000, max: 900_000 })
        .map((d) => ({ takenAtMs: T + d, takenAtExact: true as const })),
      fc.integer({ min: 0, max: 800_000 }).map((d) => ({
        takenAtMs: T + d,
        takenAtWall: new Date(T + d - 5 * 3_600_000).toISOString().slice(0, 19),
      })),
      fc
        .integer({ min: 0, max: 800_000 })
        .map((d) => ({ takenAtMs: T + d, takenAtInstantMs: T + d })),
    );
    const passArb = fc.record({
      outline: fc.constantFrom('crystal', 'elsewhere', 'none'),
      track: fc.boolean(),
      zone: fc.boolean(),
      showPutIn: fc.boolean(),
    });
    fc.assert(
      fc.property(
        coordArb,
        placementArb,
        timeArb,
        fc.array(passArb, { minLength: 1, maxLength: 8 }),
        (coord, placement, time, passes) => {
          const start = photo('p', {
            ...(coord !== undefined ? { coord } : {}),
            ...(placement !== undefined ? { placement } : {}),
            ...time,
          });
          let post = sheetWith([start]);
          for (const pass of passes) {
            post = updateReport(post, post.reports[0]?.id as string, (r) => ({
              ...r,
              sheet: { ...r.sheet, scalars: { ...r.sheet.scalars, showPutIn: pass.showPutIn } },
            }));
            const polygon =
              pass.outline === 'crystal'
                ? crystal
                : pass.outline === 'elsewhere'
                  ? elsewhere
                  : undefined;
            const known = {
              ...(polygon !== undefined ? { polygon } : {}),
              ...(pass.track ? { track } : {}),
              ...(pass.zone ? { timeZone: ZONE } : {}),
            };
            post = placeAlongTracks(
              post,
              assignCandidates(
                post,
                polygon !== undefined ? { c: polygon } : {},
                pass.track ? { act: track } : {},
                pass.zone ? { c: ZONE } : {},
              ),
            );
            const now = at(post, 'p') as DraftPhoto;
            expect(now.placeOnMap).toBe(false);
            expect(heldOff(now)).toBe(true);
            expect(sendablePlacement(now, !pass.showPutIn, known).placeOnMap).toBe(false);
          }
        },
      ),
      { numRuns: 300 },
    );
  });
});

describe('an edit put back as it was', () => {
  type Action = Parameters<typeof sheetReducer>[1];
  const opened = (access?: { conditions: string[] }) =>
    postSheetForEdit(
      {
        reportId: 'rep-1',
        waterBodyId: 'wb1',
        skateEndTime: NOW,
        skateQuality: 'good',
        iceTypes: ['black_ice', 'snow_ice'],
        iceThickness: { readings: [{ minCm: 10, method: 'measured' }] },
        notes: 'Smooth by the island',
        photoIds: ['ph1', 'ph2'],
        ...(access !== undefined ? { access } : {}),
      },
      { postId: 'post-1', title: 'Morey', body: 'Words.' },
      NOW,
      mint,
    );
  /** One change of the author's, as the sheet's store makes it. */
  const change = (post: PostSheet, update: (post: PostSheet) => PostSheet) =>
    editUndone(post, update(post));
  const act = (post: PostSheet, ...actions: Action[]) =>
    actions.reduce(
      (p, action) =>
        change(p, (q) =>
          updateReport(q, 'rep-1', (r) => ({ ...r, sheet: sheetReducer(r.sheet, action) })),
        ),
      post,
    );
  const answered = { type: 'answerPassed', hazardId: 'h1', verdict: 'fully_healed' } as const;
  const takenBack = { type: 'unanswerPassed', hazardId: 'h1' } as const;

  it('has nothing to save once an answer about a hazard is taken back', () => {
    const pressed = act(opened(), answered);
    expect(pressed.dirty).toBe(true);
    const back = act(pressed, takenBack);
    expect(back.dirty).toBe(false);
    // And the same the second time around.
    expect(act(back, answered).dirty).toBe(true);
    expect(act(back, answered, takenBack).dirty).toBe(false);
    // Another change stands, whichever came first.
    const words = change(pressed, (p) => ({ ...p, title: 'Morey, east side', dirty: true }));
    expect(act(words, takenBack).dirty).toBe(true);
    expect(
      change(act(words, takenBack), (p) => ({ ...p, title: 'Morey', dirty: true })).dirty,
    ).toBe(false);
  });

  it.each<[string, Action[], Action[]]>([
    [
      'a kind of ice, whatever order it comes back in',
      [{ type: 'deselect', field: 'iceTypes', key: 'black_ice' }],
      [{ type: 'select', field: 'iceTypes', key: 'black_ice', value: { type: 'black_ice' } }],
    ],
    [
      'the notes',
      [{ type: 'setScalar', key: 'notes', value: 'Smooth' }],
      [{ type: 'setScalar', key: 'notes', value: 'Smooth by the island' }],
    ],
    [
      'where they parked',
      [{ type: 'setScalar', key: 'parkingAreaId', value: 'lot-1' }],
      [{ type: 'setScalar', key: 'parkingAreaId', value: undefined }],
    ],
    [
      'the put-in, shown again',
      [{ type: 'setScalar', key: 'showPutIn', value: false }],
      [{ type: 'setScalar', key: 'showPutIn', value: true }],
    ],
  ])('%s', (_, there, andBack) => {
    const changed = act(opened(), ...there);
    expect(changed.dirty).toBe(true);
    expect(act(changed, ...andBack).dirty).toBe(false);
  });

  it('counts the section for somebody who went through, before anything in it is said', () => {
    const added = act(opened(), { type: 'setScalar', key: 'accident', value: { who: [] } });
    expect(added.dirty).toBe(true);
    expect(act(added, { type: 'setScalar', key: 'accident', value: undefined }).dirty).toBe(false);
  });

  it('counts every other thing a save would send or lose', () => {
    const on = (update: (r: SheetReport) => SheetReport) => (p: PostSheet) =>
      updateReport(p, 'rep-1', update);
    // Changed and then changed again: the second look is the one that asks what was posted.
    const twice = (update: (post: PostSheet) => PostSheet) => {
      const first = change(opened(), (p) => ({ ...p, body: 'Other words.', dirty: true }));
      return change(first, (p) => ({ ...update(p), body: 'Words.' })).dirty;
    };
    expect(twice((p) => p)).toBe(false);
    for (const update of [
      on((r) => ({ ...r, keptPhotoIds: ['ph1'] })),
      on((r) => ({ ...r, keptPhotoIds: ['ph2', 'ph1'] })),
      on((r) => ({ ...r, photos: [{ id: 'new', fullUri: 'a', thumbUri: 'b' } as never] })),
      on((r) => ({ ...r, unbundledHazardIds: ['h9'] })),
      // What a later sheet learns to say is a change until it's named as none.
      on((r) => ({ ...r, somethingNew: 1 }) as SheetReport),
      on((r) => ({ ...r, sheet: { ...r.sheet, didntCheck: true as const } })),
      // A line typed with nothing to go with isn't sent, and is still theirs to lose.
      on((r) => ({
        ...r,
        sheet: sheetReducer(r.sheet, {
          type: 'setScalar',
          key: 'accessNote',
          value: 'By the ramp',
        }),
      })),
      on((r) => ({ ...r, sheet: sheetReducer(r.sheet, answered) })),
    ])
      expect(twice(update)).toBe(true);
    for (const update of [
      on((r) => ({ ...r, bundleCandidateIds: ['h9'] })),
      // On the map already, whatever becomes of the edit.
      on((r) => ({
        ...r,
        hazardsChanged: true as const,
        sheet: sheetReducer(r.sheet, { type: 'setScalar', key: 'hazardIds', value: ['h9'] }),
      })),
      on((r) => ({
        ...r,
        sheet: sheetReducer(r.sheet, { type: 'setCollapsed', section: 'snow', collapsed: false }),
      })),
    ])
      expect(twice(update)).toBe(false);
  });

  it('is what the sheet had come to by itself before the first change', () => {
    const quiet = updateReport(
      opened(),
      'rep-1',
      (r) => ({ ...r, sheet: { ...r.sheet, endDayMs: NOW } }),
      { quiet: true },
    );
    const settled = editUndone(opened(), quiet);
    expect(settled).toBe(quiet);
    expect(act(settled, answered, takenBack).dirty).toBe(false);
  });

  it('isn’t known any more once a save has failed', () => {
    const tried = editTried(act(opened(), answered));
    expect(act(tried, takenBack).dirty).toBe(true);
    const fresh = openPostSheet('body', { waterBodyId: 'wb1' }, NOW, mint);
    expect(editTried(fresh)).toBe(fresh);
  });

  it('leaves a new report as touched as it is', () => {
    const fresh = openPostSheet('body', { waterBodyId: 'wb1' }, NOW, mint);
    const id = fresh.reports[0]?.id ?? '';
    const by = (p: PostSheet, action: Action) =>
      editUndone(
        p,
        updateReport(p, id, (r) => ({ ...r, sheet: sheetReducer(r.sheet, action) })),
      );
    expect(by(by(fresh, answered), takenBack).dirty).toBe(true);
  });

  it('never calls an edit clean that would save something else', () => {
    const hazardId = fc.constantFrom('h1', 'h2', 'h3');
    const action: fc.Arbitrary<Action> = fc.oneof(
      fc.record({
        type: fc.constant('answerPassed' as const),
        hazardId,
        verdict: fc.constantFrom(
          'still_there' as const,
          'didnt_look' as const,
          'fully_healed' as const,
        ),
      }),
      fc.record({ type: fc.constant('unanswerPassed' as const), hazardId }),
      fc.record({
        type: fc.constant('setScalar' as const),
        key: fc.constant('notes' as const),
        value: fc.constantFrom('', 'Smooth by the island', 'Rough'),
      }),
      fc.constantFrom<Action>(
        { type: 'deselect', field: 'quality', key: 'good' },
        { type: 'select', field: 'quality', key: 'good', value: 'good' },
        { type: 'select', field: 'quality', key: 'poor', value: 'poor' },
      ),
    );
    const sends = (post: PostSheet) => {
      const sheet = post.reports[0]?.sheet as ReportSheetState;
      return { ...toReportInput(sheet), answers: sheet.scalars.passedVerdicts };
    };
    fc.assert(
      fc.property(fc.array(action, { maxLength: 12 }), (actions) => {
        const start = opened();
        const after = act(start, ...actions);
        const same = JSON.stringify(sends(after)) === JSON.stringify(sends(start));
        if (!after.dirty) expect(sends(after)).toEqual(sends(start));
        // Nothing done, or all of it put back, and it's clean.
        if (same) expect(after.dirty).toBe(false);
      }),
    );
  });
});

describe('what was found getting on, in an edit (D538)', () => {
  const opened = (access?: { conditions: string[]; note?: string }) =>
    postSheetForEdit(
      {
        reportId: 'rep-1',
        waterBodyId: 'wb1',
        skateEndTime: NOW,
        skateQuality: 'good',
        iceTypes: ['black_ice'],
        putInId: 'pi-1',
        parkingAreaId: 'lot-1',
        photoIds: [],
        ...(access !== undefined ? { access } : {}),
      },
      null,
      NOW,
      mint,
    );
  const change = (post: PostSheet, ...actions: Parameters<typeof sheetReducer>[1][]) =>
    updateReport(post, 'rep-1', (r) => ({ ...r, sheet: actions.reduce(sheetReducer, r.sheet) }));

  it('is what was filed, and an edit of anything else sends none of it', () => {
    const post = opened({
      conditions: ['icy_lot', 'gate_locked', 'road_closed', 'plank_needed'],
      note: 'By the ramp',
    });
    const [report] = post.reports;
    // A closed road is the lake page's to say. A locked gate is the report's too (D743).
    expect(report && selectedValues(report.sheet, 'accessConditions')).toEqual([
      'icy_lot',
      'gate_locked',
      'plank_needed',
    ]);
    expect(report?.sheet.scalars.accessNote).toBe('By the ramp');
    expect(editedAccess(post)).toBeUndefined();
    expect(
      editedAccess(change(post, { type: 'setScalar', key: 'notes', value: 'Glass.' })),
    ).toBeUndefined();
    // Taken off and put back is what it was, whatever order the chips are in now.
    expect(
      editedAccess(
        change(
          post,
          { type: 'deselect', field: 'accessConditions', key: 'icy_lot' },
          { type: 'select', field: 'accessConditions', key: 'icy_lot', value: 'icy_lot' },
        ),
      ),
    ).toBeUndefined();
  });

  it('is sent whole once any of it changes: a condition, the line, the launch, or the lot', () => {
    const post = opened({ conditions: ['icy_lot', 'plank_needed'], note: 'By the ramp' });
    expect(
      editedAccess(change(post, { type: 'deselect', field: 'accessConditions', key: 'icy_lot' })),
    ).toEqual({ conditions: ['plank_needed'], note: 'By the ramp', noteAbout: 'place' });
    expect(
      editedAccess(change(post, { type: 'setScalar', key: 'accessNote', value: ' ' })),
    ).toEqual({ conditions: ['icy_lot', 'plank_needed'] });
    expect(
      editedAccess(change(post, { type: 'setScalar', key: 'putInId', value: 'pi-2' })),
    ).toEqual({ conditions: ['icy_lot', 'plank_needed'], note: 'By the ramp', noteAbout: 'place' });
    // Nowhere to say it of: there is nothing left to keep.
    expect(
      editedAccess(
        change(
          post,
          { type: 'setScalar', key: 'putInId', value: undefined },
          { type: 'setScalar', key: 'parkingAreaId', value: undefined },
        ),
      ),
    ).toEqual({ conditions: [] });
  });

  it('a line with no condition opens as the line alone, and is changed or taken off like one (D620)', () => {
    const post = opened({ conditions: ['other_condition'], note: 'Park on the left.' });
    const [report] = post.reports;
    expect(report && selectedValues(report.sheet, 'accessConditions')).toEqual([]);
    expect(report?.sheet.scalars.accessNote).toBe('Park on the left.');
    expect(editedAccess(post)).toBeUndefined();
    const say = (value: string) => ({
      type: 'setScalar' as const,
      key: 'accessNote' as const,
      value,
    });
    expect(editedAccess(change(post, say('Park on the road.')))).toEqual({
      conditions: ['other_condition'],
      note: 'Park on the road.',
      noteAbout: 'place',
    });
    expect(editedAccess(change(post, say('')))).toEqual({ conditions: [] });
    // A condition picked beside it takes the line over.
    expect(
      editedAccess(
        change(post, {
          type: 'select',
          field: 'accessConditions',
          key: 'walk_in',
          value: 'walk_in',
        }),
      ),
    ).toEqual({ conditions: ['walk_in'], note: 'Park on the left.', noteAbout: 'place' });
  });

  it('is left as it was filed once the report names no launch or lot: the phone moved it', () => {
    const seed = {
      reportId: 'rep-1',
      waterBodyId: 'wb1',
      skateEndTime: NOW,
      skateQuality: 'good' as const,
      point: { lat: 44, lng: -72 },
      gettingOnNote: 'Park by the red house.',
      photoIds: [],
    };
    const edit = (access: { conditions: string[]; note?: string }) =>
      postSheetForEdit({ ...seed, access }, null, NOW, mint);
    const post = edit({ conditions: ['icy_lot'], note: 'By the ramp' });
    const [report] = post.reports;
    expect(post.mode).not.toHaveProperty('access');
    expect(post.mode).toMatchObject({ gettingOnNote: 'Park by the red house.' });
    expect(report && selectedValues(report.sheet, 'accessConditions')).toEqual([]);
    // The line about the spot it has now, never the older one about the launch.
    expect(report && toReportInput(report.sheet).gettingOnNote).toBe('Park by the red house.');
    expect(
      editedAccess(change(post, { type: 'setScalar', key: 'notes', value: 'Glass.' })),
    ).toBeUndefined();
    // With nothing filed there's nothing to leave alone, so a launch picked now can be filed at.
    expect(edit({ conditions: [] }).mode).toMatchObject({ access: '[]' });
  });

  it('is never sent by an edit that couldn’t read it, or by a new report', () => {
    const plank = {
      type: 'select' as const,
      field: 'accessConditions' as const,
      key: 'plank_needed',
      value: 'plank_needed',
    };
    expect(editedAccess(change(opened(), plank))).toBeUndefined();
    expect(editedAccess(openPostSheet('page', {}, NOW, mint))).toBeUndefined();
    expect(editedAccess(change(opened({ conditions: [] }), plank))).toEqual({
      conditions: ['plank_needed'],
    });
  });

  it('a reading with no number says which section it’s in', () => {
    const empty = {
      type: 'select' as const,
      field: 'thickness' as const,
      key: 'reading:1',
      value: { method: 'measured' },
    };
    expect(postRefusals(change(opened(), empty), NOW)).toEqual([
      {
        reportId: 'rep-1',
        gaps: [],
        sections: ['thickness'],
        message: expect.stringMatching(/^One of your thickness readings has no number\./),
      },
    ]);
  });

  it('so does one about a spot placed by hand, which goes on the report (D742)', () => {
    const long = 'x'.repeat(ACCESS_LINE_MAX_CHARS + 1);
    const edit = change(
      opened(),
      { type: 'setScalar', key: 'putInId', value: undefined },
      { type: 'setScalar', key: 'parkingAreaId', value: undefined },
      { type: 'setScalar', key: 'point', value: { lat: 44, lng: -72 } },
      { type: 'setScalar', key: 'accessNote', value: long },
    );
    expect(postRefusals(edit, NOW)).toEqual([
      {
        reportId: 'rep-1',
        gaps: [],
        sections: ['access'],
        message:
          'The line about where you got on is 281 characters; shorten it to 280 or fewer, under Access.',
      },
    ]);
  });

  it('a line past its limit holds the Post and the save, and says where', () => {
    const long = 'x'.repeat(ACCESS_LINE_MAX_CHARS + 1);
    const line = { type: 'setScalar' as const, key: 'accessNote' as const, value: long };
    const edit = change(opened({ conditions: ['plank_needed'] }), line);
    expect(postRefusals(edit, NOW)).toEqual([
      { reportId: 'rep-1', gaps: [], sections: ['access'], message: ACCESS_LINE_TOO_LONG },
    ]);
    expect(postRefusals({ ...edit, mode: { kind: 'create' } }, NOW)[0]?.sections).toEqual([
      'access',
    ]);
    // With no condition picked it goes up by itself, so it's held to the same.
    const alone = change(opened({ conditions: [] }), line);
    expect(postRefusals(alone, NOW)[0]?.message).toBe(ACCESS_LINE_TOO_LONG);
    // About nowhere, it isn't sent, so it holds nothing.
    expect(
      postRefusals(
        change(
          alone,
          { type: 'setScalar', key: 'putInId', value: undefined },
          { type: 'setScalar', key: 'parkingAreaId', value: undefined },
        ),
        NOW,
      ),
    ).toEqual([]);
    expect(postRefusals(change(edit, { ...line, value: ` ${long.slice(1)} ` }), NOW)).toEqual([]);
  });
});
