import {
  type DraftPhoto,
  dropPhoto,
  openPostSheet,
  type PostSheet,
  type SheetAction,
  sheetReducer,
  updateReport,
} from '@skating/core';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetAccountScoped } from '@/lib/accountScoped';
import {
  getSheet,
  resetSheetStoreForTests,
  setSheet,
  updateSheet,
  useSheet,
} from '@/lib/sheetStore';
import { authoredEndMs } from './endGuess';
import { seedFromFile } from './GpxImport';
import { MovedNotes } from './MovedNotes';
import { forgetMoved, sayTracksMoved } from './movedAside';
import { addSheetPhotos } from './PhotoSorter';
import { reportForTrack, type TrackMisfit } from './trackReport';

vi.mock('@/lib/bodyOutlines', () => ({ useBodyOutlines: () => ({}), bodyOutlines: () => ({}) }));

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/**
 * Saturday, January 16, 2027, early afternoon where these tests run: the zone the photos are sorted
 * by, so an hour earlier is still that day.
 */
const NOW = new Date(2027, 0, 16, 13).getTime();
const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
const mascoma = { waterBodyId: 'mascoma', name: 'Mascoma Lake' };
const crystal = { waterBodyId: 'crystal', name: 'Crystal Lake' };
/** The day an instant is on where these tests run, which is whose day the photos are said to be from. */
const day = (ms: number) =>
  new Date(ms).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
let n = 0;
const mint = () => `id-${n++}`;

const good: SheetAction = { type: 'select', field: 'quality', key: 'good', value: 'good' };
const ended = (ms: number): SheetAction => ({
  type: 'select',
  field: 'endTime',
  key: 'chosen',
  value: { ms, precision: 'minute' },
});
/** What others said of the lake, offered as soon as a report there is looked at. */
const others: SheetAction = {
  type: 'suggest',
  field: 'iceTypes',
  source: 'peer',
  values: [{ key: 'black_ice', value: { value: 'black_ice' } }],
};
const north: SheetAction = {
  type: 'select',
  field: 'thickness',
  key: 'r1',
  value: { method: 'drilled', valueCm: 10, where: { sector: 'N' } },
};
/** A Report on Mascoma with these answers, open on the sheet. */
function open(...actions: SheetAction[]): string {
  const post = openPostSheet(
    'body',
    { waterBodyId: 'mascoma', bodyName: 'Mascoma Lake' },
    NOW,
    mint,
  );
  const id = post.reports[0]?.id as string;
  setSheet(updateReport(post, id, (r) => ({ ...r, sheet: actions.reduce(sheetReducer, r.sheet) })));
  return id;
}
const sheet = () => getSheet() as PostSheet;
const report = (id: string) => sheet().reports.find((r) => r.id === id);

const onActivate = vi.fn();
function Notes({ activeId }: { activeId: string }) {
  const post = useSheet();
  return post === null ? null : (
    <div data-slot="report-sheet">
      <MovedNotes post={post} activeId={activeId} onActivate={onActivate} />
    </div>
  );
}
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  onActivate.mockReset();
});
afterEach(() => {
  forgetMoved();
  resetSheetStoreForTests();
  vi.useRealTimers();
});

describe('photos from another day', () => {
  const photo = (id: string, takenAtMs: number): DraftPhoto => ({
    id,
    fullUri: id,
    thumbUri: id,
    placeOnMap: false,
    coord: { lat: 43.61, lng: -72.12 },
    takenAtMs,
  });
  const square = {
    type: 'Polygon' as const,
    coordinates: [
      [
        [-72.2, 43.5],
        [-72.0, 43.5],
        [-72.0, 43.7],
        [-72.2, 43.7],
        [-72.2, 43.5],
      ],
    ],
  };
  const add = (...photos: DraftPhoto[]) => act(() => addSheetPhotos(photos, { mascoma: square }));
  const photosOn = (id: string) => report(id)?.photos.map((p) => p.id);

  it('are said to have their own report, and one press puts them back with the answers', () => {
    const home = open(good, ended(NOW - HOUR));
    render(<Notes activeId={home} />);
    add(photo('a', NOW - DAY - HOUR), photo('b', NOW - DAY - 2 * HOUR));
    expect(sheet().reports).toHaveLength(2);
    expect(screen.getByRole('status')).toHaveTextContent(
      `Those photos are from ${day(NOW - DAY - HOUR)}, so they have their own report.`,
    );
    // Friday's tab comes first, so the author's is the second.
    press('Put them on report 2');
    expect(sheet().reports.map((r) => r.id)).toEqual([home]);
    expect(photosOn(home)?.slice().sort()).toEqual(['a', 'b']);
    expect(report(home)?.sheet.fields.quality.chips).toHaveLength(1);
    expect(authoredEndMs(report(home) as never)).toBe(NOW - HOUR);
    expect(onActivate).toHaveBeenCalledExactlyOnceWith(home);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('come back once the day is put right, from the same line', () => {
    const home = open(ended(NOW - HOUR));
    render(<Notes activeId={home} />);
    add(photo('a', NOW - DAY));
    act(() =>
      updateSheet((p) =>
        updateReport(p, home, (r) => ({ ...r, sheet: sheetReducer(r.sheet, ended(NOW - DAY)) })),
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: /^Put it on report/ }));
    expect(photosOn(home)).toEqual(['a']);
    expect(sheet().reports).toHaveLength(1);
  });

  it('says how many of them, and goes to the report they started', () => {
    const home = open(ended(NOW - HOUR));
    render(<Notes activeId={home} />);
    add(photo('today', NOW - 2 * HOUR), photo('a', NOW - DAY));
    expect(photosOn(home)).toEqual(['today']);
    expect(screen.getByRole('status')).toHaveTextContent(
      `1 of those photos is from ${day(NOW - DAY)}, so it has its own report.`,
    );
    press('Go to report 1');
    const started = sheet().reports.find((r) => r.id !== home)?.id;
    expect(onActivate).toHaveBeenCalledExactlyOnceWith(started);
    // Going there undoes nothing, and the line stays for a change of mind.
    expect(photosOn(started as string)).toEqual(['a']);
    expect(screen.getByRole('status')).toBeInTheDocument();
  });

  it('of two days are still news once one day’s are taken off, in the words for one', () => {
    const home = open(good, ended(NOW - HOUR));
    render(<Notes activeId={home} />);
    add(photo('a', NOW - DAY), photo('b', NOW - 2 * DAY), photo('c', NOW - 2 * DAY + HOUR));
    expect(screen.getByRole('status')).toHaveTextContent(/^Your 3 photos were taken on one lake/);
    act(() => updateSheet((p) => dropPhoto(p, 'b')));
    expect(screen.getByRole('status')).toHaveTextContent(/^Your 2 photos were taken on one lake/);
    act(() => updateSheet((p) => dropPhoto(p, 'a')));
    expect(screen.getByRole('status')).toHaveTextContent(
      `That photo is from ${day(NOW - 2 * DAY)}, so it has its own report.`,
    );
    fireEvent.click(screen.getByRole('button', { name: /^Put it on report/ }));
    expect(photosOn(home)).toEqual(['c']);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('leave a report behind that something has been said on since', () => {
    const home = open(ended(NOW - HOUR));
    render(<Notes activeId={home} />);
    add(photo('a', NOW - DAY));
    const started = sheet().reports.find((r) => r.id !== home)?.id as string;
    act(() =>
      updateSheet((p) =>
        updateReport(p, started, (r) => ({ ...r, sheet: sheetReducer(r.sheet, good) })),
      ),
    );
    press('Put it on report 2');
    expect(photosOn(home)).toEqual(['a']);
    expect(photosOn(started)).toEqual([]);
  });

  it('take the report opened for them along, though it has been looked at', () => {
    const home = open(ended(NOW - HOUR));
    render(<Notes activeId={home} />);
    add(photo('a', NOW - DAY));
    const started = sheet().reports.find((r) => r.id !== home)?.id as string;
    act(() =>
      updateSheet((p) =>
        updateReport(p, started, (r) => ({ ...r, sheet: sheetReducer(r.sheet, others) })),
      ),
    );
    press('Put it on report 2');
    expect(sheet().reports.map((r) => r.id)).toEqual([home]);
  });

  it('put back from a report that was there already leave it as it was', () => {
    const home = open(ended(NOW - HOUR));
    // Another visit to the lake, with no time yet: Friday's photos give it one.
    const other = 'other';
    act(() =>
      updateSheet((p) => {
        const [r] = p.reports;
        if (r === undefined) return p;
        const { endTime } = r.sheet.fields;
        const blank = {
          ...r,
          id: other,
          idempotencyKey: other,
          sheet: { ...r.sheet, fields: { ...r.sheet.fields, endTime: { ...endTime, chips: [] } } },
        };
        return { ...p, reports: [...p.reports, blank] };
      }),
    );
    const was = JSON.stringify(report(other)?.sheet);
    render(<Notes activeId={home} />);
    add(photo('a', NOW - DAY));
    expect(photosOn(other)).toEqual(['a']);
    expect(screen.getByRole('status')).toHaveTextContent('so it’s on the report for that day.');
    fireEvent.click(screen.getByRole('button', { name: /^Put it on report/ }));
    expect(photosOn(home)).toEqual(['a']);
    expect(JSON.stringify(report(other)?.sheet)).toBe(was);
  });

  it('is not said once they have been moved by hand, or dismissed, or by somebody else', () => {
    const home = open(ended(NOW - HOUR));
    render(<Notes activeId={home} />);
    add(photo('a', NOW - DAY));
    act(() => updateSheet((p) => ({ ...p, reports: p.reports.filter((r) => r.id === home) })));
    expect(screen.queryByRole('status')).toBeNull();
    add(photo('b', NOW - DAY));
    press('Dismiss');
    expect(screen.queryByRole('status')).toBeNull();
    add(photo('c', NOW - 2 * DAY));
    expect(screen.getByRole('status')).toBeInTheDocument();
    act(() => forgetAccountScoped());
    expect(screen.queryByRole('status')).toBeNull();
  });
});

describe('a track that has its own report', () => {
  type Lake = typeof mascoma | null;
  const track = (lake: Lake, endTime: number) => ({
    activityId: 'act',
    plan: { startTime: endTime - HOUR, endTime },
    lake,
  });
  /** A file given to a Report, as `GpxImport` lands it. */
  function give(home: string, t: ReturnType<typeof track>): { on: string; misfit: TrackMisfit } {
    let out = { on: '', misfit: 'other' as TrackMisfit };
    act(() => {
      let say = () => {};
      updateSheet((p) => {
        const on = reportForTrack(p, home, t, { timeZone: ZONE, now: NOW, mint });
        if (typeof on === 'string' || on.misfit === null) throw new Error('fits');
        const seed = (post: PostSheet, id: string) =>
          seedFromFile(post, id, t.activityId, t.plan, t.lake);
        const next = seed(on.post, on.reportId);
        const after = next.reports.find((r) => r.id === on.reportId);
        if (after === undefined) throw new Error('gone');
        out = { on: on.reportId, misfit: on.misfit };
        const elsewhere = {
          ...t,
          misfit: on.misfit,
          aside: { ...t, went: { before: on.before, after }, seed },
        };
        say = () => sayTracksMoved(p.draftId, home, [elsewhere], ZONE);
        return next;
      });
      say();
    });
    return out;
  }

  it('from another day: put back, its times replace theirs and every other answer stays', () => {
    const home = open(good, north, ended(NOW - HOUR));
    render(<Notes activeId={home} />);
    give(home, track(mascoma, NOW - DAY));
    expect(
      screen.getByText(/^That track is from Friday, January 15, so it has its own report\.$/),
    ).toBeInTheDocument();
    expect(screen.getByText(/its times would replace the ones you gave/)).toBeInTheDocument();
    press('Put it on report 2');
    expect(sheet().reports.map((r) => r.id)).toEqual([home]);
    const now = report(home);
    expect(now?.activityId).toBe('act');
    expect(now?.sheet.fields.endTime.chips[0]?.value.ms).toBe(NOW - DAY);
    expect(now?.sheet.scalars.skateStartTime).toBe(NOW - DAY - HOUR);
    expect(now?.sheet.fields.quality.chips).toHaveLength(1);
    expect(now?.sheet.fields.thickness.chips[0]?.value.where).toEqual({ sector: 'N' });
    expect(onActivate).toHaveBeenCalledExactlyOnceWith(home);
  });

  it('from another lake: put back, the report is on that lake, and it says what goes first', () => {
    const home = open(good, north, ended(NOW - HOUR));
    render(<Notes activeId={home} />);
    give(home, track(crystal, NOW - 2 * HOUR));
    expect(screen.getByText(/it would move that report to Crystal Lake\./)).toHaveTextContent(
      'Your answers there stay. The thickness you gave for a place there keeps its number and loses the place.',
    );
    press('Put it on report 2');
    const now = report(home);
    expect(sheet().reports).toHaveLength(1);
    expect(now).toMatchObject({ bodyName: 'Crystal Lake', trackBodyId: 'crystal' });
    expect(now?.sheet.fields.quality.chips).toHaveLength(1);
    expect(now?.sheet.fields.thickness.chips[0]?.value).toEqual({ method: 'drilled', valueCm: 10 });
    // Their time is that day's too, so it stands.
    expect(authoredEndMs(now as never)).toBe(NOW - HOUR);
  });

  it('from another lake and day: both are said', () => {
    const home = open(ended(NOW - HOUR));
    render(<Notes activeId={home} />);
    give(home, track(crystal, NOW - DAY));
    expect(screen.getByText(/to Crystal Lake and set its times\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Put it on report/ }));
    expect(report(home)?.sheet.fields.endTime.chips[0]?.value.ms).toBe(NOW - DAY);
  });

  it('on no lake we know: put back, their lake and time stay', () => {
    const home = open(good, ended(NOW - HOUR));
    render(<Notes activeId={home} />);
    give(home, track(null, NOW - HOUR));
    expect(screen.getByText(/We couldn't place that track on a lake/)).toBeInTheDocument();
    expect(screen.queryByText(/would/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Put it on report/ }));
    expect(report(home)).toMatchObject({ activityId: 'act', bodyName: 'Mascoma Lake' });
    expect(authoredEndMs(report(home) as never)).toBe(NOW - HOUR);
  });

  it('can still be put back once its report has been looked at, and not once it has an answer', () => {
    const home = open(ended(NOW - HOUR));
    render(<Notes activeId={home} />);
    const { on } = give(home, track(mascoma, NOW - DAY));
    const say = (action: SheetAction) =>
      act(() =>
        updateSheet((p) =>
          updateReport(p, on, (r) => ({ ...r, sheet: sheetReducer(r.sheet, action) })),
        ),
      );
    say(others);
    expect(screen.getByRole('button', { name: 'Put it on report 2' })).toBeInTheDocument();
    say(good);
    expect(screen.queryByRole('button', { name: /^Put it/ })).toBeNull();
  });

  it('brings the photos its times had brought', () => {
    const home = open(ended(NOW - HOUR));
    render(<Notes activeId={home} />);
    const { on } = give(home, track(mascoma, NOW - DAY));
    const photo = { id: 'a', fullUri: 'a', thumbUri: 'a', placeOnMap: false };
    act(() => updateSheet((p) => updateReport(p, on, (r) => ({ ...r, photos: [photo] }))));
    press('Put it on report 2');
    expect(report(home)?.photos).toEqual([photo]);
  });

  it('put back from a report nobody had begun leaves that one waiting as it was', () => {
    const home = open(ended(NOW - HOUR));
    act(() =>
      updateSheet((p) => ({
        ...p,
        reports: [...p.reports, ...openPostSheet('page', {}, NOW, mint).reports],
      })),
    );
    const blank = sheet().reports[1];
    render(<Notes activeId={home} />);
    expect(give(home, track(crystal, NOW - HOUR)).on).toBe(blank?.id);
    fireEvent.click(screen.getByRole('button', { name: /^Put it on report/ }));
    expect(report(blank?.id as string)).toEqual(blank);
    expect(report(home)?.activityId).toBe('act');
  });

  it('can’t go where there’s a track already, nor from a report they’ve answered since', () => {
    const home = open(ended(NOW - HOUR));
    render(<Notes activeId={home} />);
    const { on } = give(home, track(crystal, NOW - HOUR));
    act(() =>
      updateSheet((p) =>
        updateReport(p, on, (r) => ({ ...r, sheet: sheetReducer(r.sheet, good) })),
      ),
    );
    expect(screen.queryByRole('button', { name: /^Put it/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Go to report/ }));
    expect(onActivate).toHaveBeenCalledExactlyOnceWith(on);
    act(() => updateSheet((p) => updateReport(p, home, (r) => ({ ...r, activityId: 'mine' }))));
    expect(screen.queryByRole('button', { name: /^Put it/ })).toBeNull();
  });

  it('several given together are said in words alone, and none says nothing', () => {
    const home = open(ended(NOW - HOUR));
    render(<Notes activeId={home} />);
    act(() => sayTracksMoved(sheet().draftId, home, [], ZONE));
    expect(screen.queryByRole('button')).toBeNull();
    const one = { misfit: 'lake' as const, plan: { endTime: NOW }, lake: crystal };
    act(() => sayTracksMoved(sheet().draftId, home, [one, one], ZONE));
    expect(screen.getByRole('status')).toHaveTextContent(
      '2 of those tracks have their own reports, for Crystal Lake.',
    );
    expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([
      'Dismiss',
    ]);
  });
});
