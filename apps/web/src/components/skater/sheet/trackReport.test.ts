import {
  openPostSheet,
  POST_MAX_REPORTS,
  type PostSheet,
  type SheetReport,
  selectedValues,
  sheetReducer,
  updateReport,
} from '@skating/core';

import { describe, expect, it, vi } from 'vitest';
import { addDifferentLake } from './AnotherReport';
import { seedFromTrack } from './GpxImport';
import { setReportBody } from './sheetModel';
import {
  ownReportsWords,
  ownReportWords,
  postFullWords,
  reportForTrack,
  roomForTracks,
  type TrackToPlace,
  trackMisfit,
} from './trackReport';

const NOW = Date.UTC(2026, 0, 15, 18);
const ZONE = 'America/New_York';
const DAY = 86_400_000;
let minted = 0;
const mint = () => `m-${++minted}`;
const crystal = { waterBodyId: 'crystal', name: 'Crystal Lake' };
const mascoma = { waterBodyId: 'mascoma', name: 'Mascoma Lake' };
const track = (over: Partial<TrackToPlace> = {}): TrackToPlace => ({
  activityId: 'act',
  plan: { startTime: NOW - 7_200_000, endTime: NOW - 3_600_000 },
  lake: mascoma,
  ...over,
});
const blankPost = () => openPostSheet('page', {}, NOW, mint);
const first = (p: PostSheet) => p.reports[0] as SheetReport;
const onMascoma = () => {
  const p = blankPost();
  return setReportBody(p, first(p).id, mascoma);
};
const withEnd = (r: SheetReport, ms: number, defaulted = false): SheetReport => ({
  ...r,
  sheet: sheetReducer(r.sheet, {
    type: 'select',
    field: 'endTime',
    key: 'chosen',
    value: { ms, precision: 'minute' },
    ...(defaulted ? { defaulted } : {}),
  }),
});
const withStart = (r: SheetReport, value: number): SheetReport => ({
  ...r,
  sheet: sheetReducer(r.sheet, { type: 'setScalar', key: 'skateStartTime', value }),
});

describe('whether a track fits a Report (`trackMisfit`)', () => {
  const lake = first(onMascoma());
  const { plan } = track();

  it('fits its own lake and day, and a Report with no lake or time yet', () => {
    expect(trackMisfit(lake, track(), ZONE)).toBeNull();
    expect(trackMisfit(withEnd(lake, NOW - 1_800_000), track(), ZONE)).toBeNull();
    expect(trackMisfit(first(blankPost()), track({ lake: null }), ZONE)).toBeNull();
  });

  it('doesn’t fit another lake, no lake, another day, or a Report that has its track', () => {
    expect(trackMisfit(lake, track({ lake: crystal }), ZONE)).toBe('lake');
    expect(trackMisfit(lake, track({ lake: null }), ZONE)).toBe('lake');
    expect(trackMisfit(withEnd(lake, NOW - 3 * DAY), track(), ZONE)).toBe('day');
    expect(trackMisfit({ ...lake, activityId: 'watch' }, track(), ZONE)).toBe('other');
  });

  it('a defaulted end (a phone’s "now") is no answer: another day’s track fits, and its times replace it', () => {
    const post = { ...onMascoma(), reports: [withEnd(lake, NOW, true)] };
    const dayBefore = { startTime: NOW - 26 * 3_600_000, endTime: NOW - 25 * 3_600_000 };
    expect(trackMisfit(first(post), track({ plan: dayBefore }), ZONE)).toBeNull();
    const seeded = first(seedFromTrack(post, lake.id, 'a1', dayBefore, mascoma));
    expect(seeded.sheet.scalars.skateStartTime).toBe(dayBefore.startTime);
  });

  it('the day they picked with no time yet stands: a track from another has its own report', () => {
    const on = (ms: number): SheetReport => ({
      ...lake,
      sheet: sheetReducer(lake.sheet, { type: 'pickEndDay', ms }),
    });
    expect(trackMisfit(on(NOW - DAY), track(), ZONE)).toBe('day');
    expect(trackMisfit(on(NOW), track(), ZONE)).toBeNull();
    const landed = first(
      seedFromTrack({ ...onMascoma(), reports: [on(NOW)] }, lake.id, 'a', plan, mascoma),
    );
    expect(landed.sheet.endDayMs).toBeUndefined();
  });

  it('a start the author chose has to fit the track that would replace a missing or defaulted end', () => {
    const at = (start: number, t = track()) => trackMisfit(withStart(lake, start), t, ZONE);
    expect(at(plan.endTime - 600_000)).toBeNull();
    // Never a start at or after the end.
    expect(at(plan.endTime)).toBe('other');
    expect(at(plan.endTime + 600_000)).toBe('other');
    // The night before a track that runs past midnight fits (Post's rule is only that it's first).
    const overnight = {
      startTime: Date.UTC(2026, 0, 11, 4, 30),
      endTime: Date.UTC(2026, 0, 11, 5, 30),
    };
    expect(at(Date.UTC(2026, 0, 11, 4, 40), track({ plan: overnight }))).toBeNull();
    expect(at(plan.endTime - 2 * DAY)).toBe('day');
  });
});

describe('the Report a track goes on (`reportForTrack`)', () => {
  const how = { timeZone: ZONE, now: NOW, mint };

  it('is the one it was given to, when it fits', () => {
    const post = onMascoma();
    expect(reportForTrack(post, first(post).id, track(), how)).toEqual({
      post,
      reportId: first(post).id,
      misfit: null,
      before: first(post),
    });
  });

  it('is a new one when it doesn’t, and nothing on the one it was given to moves', () => {
    const post = onMascoma();
    const on = reportForTrack(post, first(post).id, track({ lake: crystal }), how);
    if (typeof on === 'string') throw new Error(on);
    expect(on).toMatchObject({ misfit: 'lake', before: null });
    expect(on.post.reports).toHaveLength(2);
    expect(on.post.reports[0]).toBe(first(post));
    expect(on.reportId).toBe(on.post.reports[1]?.id);
  });

  it('is one nobody has begun before a new one, unless a file is on its way to it', () => {
    const post = onMascoma();
    const blank = first(blankPost());
    const two = { ...post, reports: [...post.reports, blank] };
    const given = first(post).id;
    expect(reportForTrack(two, given, track({ lake: crystal }), how)).toEqual({
      post: two,
      reportId: blank.id,
      misfit: 'lake',
      before: blank,
    });
    const on = reportForTrack(two, given, track({ lake: crystal }), {
      ...how,
      expected: (id) => id === blank.id,
    });
    expect(on).toMatchObject({ post: { reports: [{}, {}, {}] } });
    // Nor one whose start the track would contradict.
    const begun = { ...two, reports: [first(post), withStart(blank, NOW)] };
    expect(reportForTrack(begun, given, track({ lake: crystal }), how)).toMatchObject({
      post: { reports: [{}, {}, {}] },
    });
  });

  it('is never another that waits for its lake with photos or an answer on it', () => {
    const post = onMascoma();
    const blank = first(blankPost());
    const given = first(post).id;
    const photo = { id: 'p', uri: 'blob:p' } as unknown as SheetReport['photos'][number];
    const answered = {
      ...blank,
      sheet: sheetReducer(blank.sheet, { type: 'setScalar', key: 'notes', value: 'Two of us.' }),
    };
    for (const begun of [{ ...blank, photos: [photo] }, answered, withEnd(blank, NOW)]) {
      const two = { ...post, reports: [first(post), begun] };
      expect(reportForTrack(two, given, track({ lake: crystal }), how)).toMatchObject({
        post: { reports: [{}, begun, {}] },
      });
      expect(roomForTracks(two, given)).toBe(POST_MAX_REPORTS - 1);
    }
    // The sheet's own guess at an end isn't an answer.
    const guessed = { ...post, reports: [first(post), withEnd(blank, NOW, true)] };
    expect(reportForTrack(guessed, given, track({ lake: crystal }), how)).toMatchObject({
      reportId: blank.id,
    });
  });

  it('takes one only started with the last lake’s answers, and says over them how and when it was', () => {
    const seen = updateReport(onMascoma(), first(onMascoma()).id, (r) => r);
    const post = {
      ...seen,
      reports: seen.reports.map((r) => ({
        ...r,
        sheet: sheetReducer(
          sheetReducer(r.sheet, {
            type: 'select',
            field: 'observedFrom',
            key: 'shore',
            value: 'shore',
          }),
          { type: 'pickEndDay', ms: NOW - 3 * DAY },
        ),
      })),
    };
    const given = first(post).id;
    const { post: two, reportId } = addDifferentLake(post, NOW, mint);
    const begun = two.reports.find((r) => r.id === reportId) as SheetReport;
    expect(selectedValues(begun.sheet, 'observedFrom')).toEqual(['shore']);
    expect(roomForTracks(two, given)).toBe(POST_MAX_REPORTS);
    // Another day's track, whether it was given to that one or to the lake before.
    for (const to of [given, reportId]) {
      const on = reportForTrack(two, to, track({ lake: crystal }), how);
      if (typeof on === 'string') throw new Error(on);
      expect(on.reportId).toBe(reportId);
      expect(on.post.reports).toHaveLength(2);
      const taken = on.post.reports[1] as SheetReport;
      expect(selectedValues(taken.sheet, 'observedFrom')).toEqual([]);
      expect(taken.sheet.endDayMs).toBeUndefined();
    }
    // One its author answered is theirs, and stands.
    const said = updateReport(two, reportId, (r) => ({
      ...r,
      sheet: sheetReducer(r.sheet, {
        type: 'select',
        field: 'observedFrom',
        key: 'shore',
        value: 'shore',
      }),
    }));
    expect(reportForTrack(said, given, track({ lake: crystal }), how)).toMatchObject({
      post: { reports: [{}, {}, {}] },
    });
    // And one a track is given of its own starts with neither.
    const alone = reportForTrack(post, given, track({ lake: crystal }), how);
    if (typeof alone === 'string') throw new Error(alone);
    expect(selectedValues((alone.post.reports[1] as SheetReport).sheet, 'observedFrom')).toEqual(
      [],
    );
  });

  it('is none for a skate the Post has from another source', () => {
    const post = onMascoma();
    const given = first(post).id;
    const onPost = vi.fn(() => true);
    expect(reportForTrack(post, given, track(), { ...how, onPost })).toBe('already');
    expect(onPost).toHaveBeenCalledWith(post);
    onPost.mockReturnValue(false);
    expect(reportForTrack(post, given, track(), { ...how, onPost })).toMatchObject({
      reportId: given,
    });
  });

  it('says when the Report is gone, the track is on the Post already, or the Post is full', () => {
    const post = onMascoma();
    const given = first(post).id;
    expect(reportForTrack(post, 'removed', track(), how)).toBe('gone');
    const has = { ...post, reports: [{ ...first(post), activityId: 'act' }] };
    expect(reportForTrack(has, given, track(), how)).toBe('already');
    const full = {
      ...post,
      reports: Array.from({ length: POST_MAX_REPORTS }, (_, i) =>
        i === 0 ? first(post) : { ...first(post), id: `r${i}` },
      ),
    };
    expect(reportForTrack(full, given, track({ lake: crystal }), how)).toBe('full');
    expect(reportForTrack(full, given, track(), how)).toMatchObject({ reportId: given });
    expect(roomForTracks(full, given)).toBe(1);
    expect(roomForTracks(has, given)).toBe(POST_MAX_REPORTS - 1);
    expect(roomForTracks(blankPost(), 'other')).toBe(POST_MAX_REPORTS);
  });
});

describe('what’s said of a track with its own Report', () => {
  const { plan } = track();

  it('says why it isn’t where it was given, when there’s one', () => {
    expect(ownReportWords({ misfit: 'lake', plan, lake: crystal }, ZONE)).toBe(
      'That track is on Crystal Lake, so it has its own report.',
    );
    expect(ownReportWords({ misfit: 'lake', plan, lake: null }, ZONE)).toBe(
      "We couldn't place that track on a lake, so it has its own report.",
    );
    expect(ownReportWords({ misfit: 'day', plan, lake: mascoma }, ZONE)).toBe(
      'That track is from Thursday, January 15, so it has its own report.',
    );
    expect(ownReportWords({ misfit: 'other', plan, lake: mascoma }, ZONE)).toBe(
      'That track has its own report, for Mascoma Lake.',
    );
    expect(ownReportWords({ misfit: 'other', plan, lake: null }, ZONE)).toBe(
      'That track has its own report.',
    );
  });

  it('covers several files in one sentence, naming up to three lakes it knows', () => {
    const on = (name: string | null) => ({
      misfit: 'lake' as const,
      plan,
      lake: name === null ? null : { name },
    });
    expect(ownReportsWords([on('Crystal Lake')])).toBe(
      '1 of those tracks has its own report, for Crystal Lake.',
    );
    expect(ownReportsWords([on('Crystal Lake'), on('Lake Sunapee'), on('Crystal Lake')])).toBe(
      '3 of those tracks have their own reports, for Crystal Lake and Lake Sunapee.',
    );
    expect(ownReportsWords([on('Crystal Lake'), on(null)])).toBe(
      '2 of those tracks have their own reports.',
    );
    expect(ownReportsWords(['A', 'B', 'C', 'D'].map(on))).toBe(
      '4 of those tracks have their own reports.',
    );
  });

  it('says a full Post for a file and a skate', () => {
    expect(postFullWords('this skate')).toBe(
      "A post can carry at most 20 reports, so this skate wasn't added.",
    );
  });
});
