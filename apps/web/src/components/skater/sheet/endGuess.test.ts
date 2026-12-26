import {
  type DraftPhoto,
  openPostSheet,
  type PostSheet,
  reportEndMs,
  type SheetReport,
  selectedChips,
  sheetReducer,
} from '@skating/core';
import { describe, expect, it } from 'vitest';
import {
  authoredEndMs,
  endFromPhotos,
  guessAgain,
  guessedEndMs,
  withGuess,
  withoutGuess,
  withoutGuesses,
} from './endGuess';
import { addPhotosByLakeAndDay, applyPhotoTabs, dayKey } from './photoSort';

const NH = 'America/New_York';
// Saturday 16 January 2027, 5:21 PM in New Hampshire; the photos are Friday's, 2:05 PM.
const NOW = Date.UTC(2027, 0, 16, 22, 21);
const FRI = Date.UTC(2027, 0, 15, 19, 5);
const THU = FRI - 27 * 3_600_000;
const HOUR = 3_600_000;
const POLY = {
  type: 'Polygon' as const,
  coordinates: [
    [
      [-72.2, 43.6],
      [-72.1, 43.6],
      [-72.1, 43.7],
      [-72.2, 43.7],
      [-72.2, 43.6],
    ],
  ],
};
const ON_LAKE = { lat: 43.65, lng: -72.15 };

let n = 0;
const mint = () => `id-${++n}`;
const photo = (takenAtMs?: number, coord?: typeof ON_LAKE): DraftPhoto => ({
  id: mint(),
  fullUri: '',
  thumbUri: '',
  placeOnMap: false,
  ...(takenAtMs !== undefined ? { takenAtMs } : {}),
  ...(coord !== undefined ? { coord } : {}),
});
const only = (post: PostSheet) => post.reports[0] as SheetReport;
/** A phone's sheet on a lake, "now" already guessed. */
const guessed = (photos: DraftPhoto[] = []): PostSheet => {
  const post = openPostSheet(
    'body',
    { waterBodyId: 'mascoma', bodyName: 'Mascoma Lake' },
    NOW,
    mint,
  );
  return { ...post, photos, reports: [withGuess(only(post), NOW)] };
};
const by = { now: NOW, dayOf: (ms: number) => dayKey(ms, NH) };
const opts = { timeZone: NH, now: NOW, mint, outlines: { mascoma: POLY } };

describe('a guess', () => {
  it('is on the sheet, and is not the author’s', () => {
    const report = only(guessed());
    expect(guessedEndMs(report)).toBe(NOW);
    expect(authoredEndMs(report)).toBeUndefined();
    const off = withoutGuess(report);
    expect(reportEndMs(off)).toBeUndefined();
    // Not their answer either way: the question is as it was.
    expect(off.sheet.fields.endTime.touched).toBe(false);
    expect(withoutGuess(off)).toBe(off);
  });

  it('leaves a sheet with none as it is', () => {
    const post = { ...guessed(), reports: [withoutGuess(only(guessed()))] };
    expect(withoutGuesses(post)).toBe(post);
  });
});

describe('what the photos say of when it ended', () => {
  const says = (...photos: DraftPhoto[]) => {
    const post = guessed(photos);
    return endFromPhotos(post, only(post), by);
  };
  it('the last one’s minute, whichever order they came in', () => {
    expect(says(photo(FRI + 41_000), photo(FRI - 2 * HOUR), photo())).toBe(FRI);
  });
  it('nothing, when none has a time', () => {
    expect(says()).toBeUndefined();
    expect(says(photo(), photo(undefined, ON_LAKE))).toBeUndefined();
  });
  it('can’t say, over two days or from a clock that’s ahead', () => {
    expect(says(photo(FRI), photo(THU))).toBeNull();
    expect(says(photo(NOW + HOUR))).toBeNull();
  });
  it('counts a photo on no Report only where there’s one it could be', () => {
    const post = guessed([photo(FRI)]);
    const two = { ...post, reports: [only(post), only(guessed())] };
    expect(endFromPhotos(two, only(two), by)).toBeUndefined();
  });
  it('doesn’t count one with a place that no Report has taken: it may be another lake’s', () => {
    expect(says(photo(FRI, ON_LAKE))).toBeUndefined();
    expect(says(photo(FRI - HOUR), photo(FRI, ON_LAKE))).toBe(FRI - HOUR);
    // Until it's looked up, and there's no lake there.
    expect(says({ ...photo(FRI, ON_LAKE), coordUnlisted: true })).toBe(FRI);
  });
});

describe('photos against a phone’s guess', () => {
  const ends = (post: PostSheet) =>
    post.reports.map((r) => [reportEndMs(r), selectedChips(r.sheet, 'endTime')[0]?.defaulted]);

  it('yesterday’s, added after the lake: guessed again from them, one Report', () => {
    const { post } = addPhotosByLakeAndDay(guessed(), [photo(FRI, ON_LAKE)], opts);
    expect(ends(post)).toEqual([[FRI, true]]);
    expect(only(post).photos).toHaveLength(1);
  });

  it('two days’, added after the lake: a Report for each, neither of them today', () => {
    const { post } = addPhotosByLakeAndDay(
      guessed(),
      [photo(FRI, ON_LAKE), photo(THU, ON_LAKE)],
      opts,
    );
    expect(ends(post)).toEqual([
      [THU, undefined],
      [FRI, undefined],
    ]);
  });

  it('with no time: the guess stands', () => {
    const { post } = addPhotosByLakeAndDay(guessed(), [photo(undefined, ON_LAKE)], opts);
    expect(ends(post)).toEqual([[NOW, true]]);
  });

  it('from two days and no place: no guess at all', () => {
    const { post } = addPhotosByLakeAndDay(guessed(), [photo(FRI), photo(THU)], opts);
    expect(ends(post)).toEqual([[undefined, undefined]]);
  });

  it('that name the lake: the end is theirs, on the sheet that had guessed', () => {
    const p = photo(FRI, ON_LAKE);
    const tab = {
      waterBodyId: 'mascoma',
      name: 'Mascoma Lake',
      day: dayKey(FRI, NH),
      startMs: FRI - HOUR,
      endMs: FRI,
      photoIds: [p.id],
    };
    const { post } = applyPhotoTabs(guessed([p]), [tab], { ...opts, activeId: '' });
    expect(ends(post)).toEqual([[FRI, undefined]]);
    expect(only(post).sheet.scalars.skateStartTime).toBe(FRI - HOUR);
  });

  it('never move a time the author chose', () => {
    const post = guessed();
    const theirs: PostSheet = {
      ...post,
      reports: post.reports.map((r) => ({
        ...r,
        sheet: sheetReducer(r.sheet, {
          type: 'select',
          field: 'endTime',
          key: 'chosen',
          value: { ms: NOW, precision: 'minute' },
        }),
      })),
    };
    const after = guessAgain(withoutGuesses(theirs), theirs, by);
    expect(authoredEndMs(only(after))).toBe(NOW);
    const { post: added } = addPhotosByLakeAndDay(theirs, [photo(NOW - HOUR, ON_LAKE)], opts);
    expect(authoredEndMs(only(added))).toBe(NOW);
  });
});
