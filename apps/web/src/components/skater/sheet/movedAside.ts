import {
  type AssignCandidate,
  type ChipTier,
  findPhoto,
  type Mint,
  movePhotoToReport,
  type PostSheet,
  removeReport,
  type SheetReport,
  updateReport,
} from '@skating/core';
import { useSyncExternalStore } from 'react';
import { spotOf } from '@/lib/accidentSpot';
import { accountScoped } from '@/lib/accountScoped';
import { withoutGuess } from './endGuess';
import { withoutLake } from './offItsLake';
import { type PhotoTab, sortNote } from './photoSort';
import {
  longDay,
  ownReportsWords,
  ownReportWords,
  type TrackElsewhere,
  type TrackToPlace,
  trackMisfit,
} from './trackReport';

/**
 * **What went to another Report than the one it was given to** (D541). One skate is one Report, so a
 * track from another lake, or photos from another day, start one of their own (`reportForTrack`,
 * `addPhotosByLakeAndDay`). That is said on the sheet, and stays said until it's dismissed or undone,
 * beside the one press that puts it where they meant: on the Report they gave it to, with its answers.
 *
 * In this tab's memory only. The Post itself holds where everything is; this is what was said of it.
 */

/** A Report something went to: as it was before (`null`: opened for this), and with it on. */
interface Went {
  before: SheetReport | null;
  after: SheetReport;
}

interface Aside {
  id: string;
  draftId: string;
  words: string;
  /** Where the photos the words count went, when they count them: said of the ones still there. */
  sorted?: Sorted;
  /** The Report it was given to. */
  homeId: string;
}
interface Sorted {
  tabs: readonly PhotoTab[];
  /** By photo. */
  on: ReadonlyMap<string, string | null>;
}
/** Several things went several ways, with no one place to put them back to. */
export type WordsAside = Aside & { kind: 'words' };
export type PhotosAside = Aside & {
  kind: 'photos';
  photoIds: readonly string[];
  went: readonly Went[];
  /** What to say once one lot is all that's left of several: why it's on the Report it's on. */
  alone?: (tab: PhotoTab) => string;
};
export type TrackAside = Aside &
  Pick<TrackToPlace, 'activityId' | 'plan' | 'lake'> & {
    kind: 'track';
    went: Went;
    /** The track onto a Report, by the door it came in through (`seedFromFile`, `withWatchSkate`). */
    seed: (post: PostSheet, reportId: string) => PostSheet;
  };
export type MovedAside = WordsAside | PhotosAside | TrackAside;

/** `Omit` over each kind, rather than what they share. */
type Unsaid<T> = T extends MovedAside ? Omit<T, 'id'> : never;

const asides: MovedAside[] = [];
let snapshot: readonly MovedAside[] = [];
const listeners = new Set<() => void>();
/** The most kept: what was said before that is long settled. */
const KEPT = 10;

function publish(): void {
  snapshot = [...asides];
  for (const l of listeners) l();
}

export function sayMoved(aside: Unsaid<MovedAside>): void {
  asides.push({ ...aside, id: crypto.randomUUID() });
  asides.splice(0, asides.length - KEPT);
  publish();
}

export function dismissMoved(id: string): void {
  const at = asides.findIndex((a) => a.id === id);
  if (at === -1) return;
  asides.splice(at, 1);
  publish();
}

export function forgetMoved(): void {
  asides.splice(0);
  publish();
}
accountScoped(forgetMoved);

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
export function useMoved(): readonly MovedAside[] {
  return useSyncExternalStore(
    subscribe,
    () => snapshot,
    () => snapshot,
  );
}

/**
 * What the author has said on a Report: not its folds, nor an end time the sheet only guessed, nor what
 * it offers them, such as others' answers, which come in as soon as it's looked at.
 */
function said(report: SheetReport): string {
  const { collapsed: _folds, fields, ...sheet } = withoutGuess(report).sheet;
  const answers = Object.entries(fields).map(([key, field]) => [
    key,
    { ...field, chips: (field.chips as { tier: ChipTier }[]).filter((c) => c.tier !== 'ghost') },
  ]);
  return JSON.stringify([sheet, answers, spotOf(report) ?? null, report.activityId ?? null]);
}

/** Sorted photos as they were laid onto the Post, for the line that counts them to stay true. */
export const sortedOnto = (post: PostSheet, tabs: readonly PhotoTab[]): Sorted => ({
  tabs,
  on: new Map(
    tabs.flatMap((t) =>
      t.photoIds.map((id) => [id, findPhoto(post, id)?.reportId ?? null] as const),
    ),
  ),
});

/**
 * What it says on the Post as it stands, or `null` when that's no longer so: photos taken off, or put
 * on another Report, aren't counted, and photos on one Report didn't start two. One lot left on another
 * Report than it was given to is still news, in the words for one.
 */
export function wordsNow(post: PostSheet, aside: MovedAside): string | null {
  const { words, sorted, homeId } = aside;
  if (sorted === undefined) return words;
  const there = (id: string) => {
    const now = findPhoto(post, id);
    return now !== null && now.reportId === sorted.on.get(id);
  };
  const tabs = sorted.tabs
    .map((t) => ({ ...t, photoIds: t.photoIds.filter(there) }))
    .filter((t) => t.photoIds.length > 0);
  const [only] = tabs;
  if (aside.kind === 'photos' && tabs.length === 1 && only !== undefined) {
    return sorted.on.get(only.photoIds[0] as string) === homeId
      ? null
      : (aside.alone?.(only) ?? null);
  }
  return sortNote(tabs);
}

const at = (post: PostSheet, id: string) => post.reports.find((r) => r.id === id);

/** Is it still so, on the Post as it stands? What's been moved or taken off since isn't news. */
export function stillAside(post: PostSheet, aside: MovedAside): boolean {
  if (post.draftId !== aside.draftId || wordsNow(post, aside) === null) return false;
  if (aside.kind === 'words') return true;
  if (at(post, aside.homeId) === undefined) return false;
  return aside.kind === 'track'
    ? at(post, aside.went.after.id)?.activityId === aside.activityId
    : photosThere(post, aside).length > 0;
}

/** The photos still on a Report they went to. */
export const photosThere = (post: PostSheet, { photoIds, went }: PhotosAside) =>
  photoIds.filter((id) => {
    const on = findPhoto(post, id)?.reportId;
    return went.some((w) => w.after.id === on);
  });

// ── Photos ──────────────────────────────────────────────────────────────────────────────────────

/** What to say of photos just sorted, or `null` when every one stayed on the Report it was given to. */
export function photosAside(
  before: PostSheet,
  after: PostSheet,
  {
    homeId,
    tabs,
    added,
    timeZone,
  }: { homeId: string; tabs: readonly PhotoTab[]; added: number; timeZone: string },
): Unsaid<PhotosAside> | null {
  const where = new Map(
    tabs.flatMap((t) => t.photoIds.map((id) => [id, findPhoto(after, id)?.reportId] as const)),
  );
  const moved = [...where].flatMap(([id, on]) =>
    typeof on === 'string' && on !== homeId ? [{ id, on }] : [],
  );
  const home = at(after, homeId);
  if (home === undefined || moved.length === 0) return null;
  const went = [...new Set(moved.map((m) => m.on))].map((id) => ({
    before: at(before, id) ?? null,
    after: at(after, id) as SheetReport,
  }));
  const tab = tabs.find((t) => t.photoIds.includes(moved[0]?.id as string)) as PhotoTab;
  const counted = sortNote(tabs);
  const one = (of: PhotoTab, moved: number, added: number) =>
    ownReportPhotoWords({
      moved,
      added,
      opened: went.find((w) => w.after.id === where.get(of.photoIds[0] as string))?.before === null,
      from:
        of.waterBodyId === home.sheet.waterBodyId && of.startMs !== undefined
          ? { day: longDay(of.startMs, timeZone) }
          : { lake: of.name },
    });
  return {
    kind: 'photos',
    draftId: after.draftId,
    homeId,
    photoIds: moved.map((m) => m.id),
    went,
    ...(counted !== null
      ? {
          sorted: sortedOnto(after, tabs),
          alone: (left: PhotoTab) => one(left, left.photoIds.length, left.photoIds.length),
        }
      : tabs.length === 1
        ? {
            sorted: sortedOnto(after, tabs),
            // Those that stayed where they were given are still beside the ones left.
            alone: (left: PhotoTab) =>
              one(left, left.photoIds.length, left.photoIds.length + added - moved.length),
          }
        : {}),
    words: counted ?? one(tab, moved.length, added),
  };
}

function ownReportPhotoWords({
  moved,
  added,
  opened,
  from,
}: {
  moved: number;
  added: number;
  opened: boolean;
  from: { day: string } | { lake: string };
}): string {
  const one = moved === 1;
  const which = moved < added ? `${moved} of those photos` : one ? 'That photo' : 'Those photos';
  const verb = 'day' in from ? (one ? 'is' : 'are') : one ? 'was' : 'were';
  const where = 'day' in from ? `from ${from.day}` : `taken at ${from.lake}`;
  const report = opened
    ? one
      ? 'it has its own report'
      : 'they have their own report'
    : `${one ? 'it’s' : 'they’re'} on the report for that ${'day' in from ? 'day' : 'lake'}`;
  return `${which} ${verb} ${where}, so ${report}.`;
}

/**
 * The photos on the Report they were given to after all, and a Report opened only for them gone again,
 * unless the author has said something on it since.
 */
export function photosHome(
  post: PostSheet,
  aside: PhotosAside,
  candidates: readonly AssignCandidate[],
): PostSheet {
  let next = post;
  for (const id of photosThere(post, aside)) {
    next = movePhotoToReport(next, id, aside.homeId, candidates);
  }
  for (const { before, after } of aside.went) {
    const now = at(next, after.id);
    if (now === undefined || said(now) !== said(after)) continue;
    if (before === null) {
      if (now.photos.length === 0) next = removeReport(next, now.id);
    } else {
      next = updateReport(next, now.id, (r) => ({
        ...r,
        sheet: { ...before.sheet, collapsed: r.sheet.collapsed },
      }));
    }
  }
  return next;
}

// ── A track ─────────────────────────────────────────────────────────────────────────────────────

/**
 * Say on the sheet, as the toast does, that tracks given to one Report have their own. One can be put
 * where it was given after all; of several, no one of them is the Report's more than another.
 */
export function sayTracksMoved(
  draftId: string,
  homeId: string,
  tracks: readonly TrackElsewhere[],
  timeZone: string,
): void {
  const [first, ...more] = tracks;
  if (first === undefined) return;
  if (more.length > 0 || first.aside === undefined) {
    sayMoved({ kind: 'words', draftId, homeId, words: ownReportsWords(tracks) });
    return;
  }
  const words = ownReportWords(first, timeZone);
  sayMoved({ kind: 'track', draftId, homeId, words, ...first.aside });
}

/** Could the track go on the Report it was given to: it has none, and nothing's been said on the other. */
export function trackCanGoHome(post: PostSheet, aside: TrackAside): boolean {
  const home = at(post, aside.homeId);
  const now = at(post, aside.went.after.id);
  return (
    home !== undefined &&
    home.activityId === undefined &&
    now !== undefined &&
    said(now) === said(aside.went.after)
  );
}

/** Do the times on it stand beside the track's? Told apart from the lake, which it brings with it. */
function timesFit(report: SheetReport, { plan }: TrackAside, timeZone: string): boolean {
  const { waterBodyId: _lake, ...sheet } = report.sheet;
  return trackMisfit({ ...report, sheet }, { plan, lake: null }, timeZone) === null;
}

/** What putting the track on the Report it was given to changes there. */
export function homeChanges(
  report: SheetReport,
  aside: TrackAside,
  timeZone: string,
): { lake: string | null; times: boolean } {
  const { lake } = aside;
  const on = report.sheet.waterBodyId;
  return {
    lake: lake !== null && on !== undefined && on !== lake.waterBodyId ? lake.name : null,
    times: !timesFit(report, aside, timeZone),
  };
}

/** The Report with no word of when, for a track's times to say it. */
function withoutTimes(report: SheetReport): SheetReport {
  const { endDayMs: _day, ...sheet } = report.sheet;
  const { skateStartTime: _start, ...scalars } = sheet.scalars;
  const { skateStartTime: _touched, ...touchedScalars } = sheet.touchedScalars;
  const { endTime } = sheet.fields;
  return {
    ...report,
    sheet: {
      ...sheet,
      scalars,
      touchedScalars,
      fields: { ...sheet.fields, endTime: { ...endTime, chips: [], touched: false } },
    },
  };
}

/**
 * The track on the Report it was given to after all, with every answer there: its lake is the track's
 * then, and its times too where theirs don't fit it. A Report opened only for the track goes again;
 * photos its times had brought come along.
 */
export function trackHome(
  post: PostSheet,
  aside: TrackAside,
  timeZone: string,
  mint: Mint,
): PostSheet {
  const now = at(post, aside.went.after.id);
  const home = at(post, aside.homeId);
  if (now === undefined || home === undefined || !trackCanGoHome(post, aside)) return post;
  const { before } = aside.went;
  const off =
    before === null
      ? removeReport(post, now.id)
      : updateReport(post, now.id, () => ({ ...before, photos: [] }));
  const { lake, times } = homeChanges(home, aside, timeZone);
  const ready = updateReport(off, home.id, (r) => {
    const placed = lake === null ? r : withoutLake(r, mint());
    return times ? withoutTimes(placed) : placed;
  });
  return updateReport(aside.seed(ready, home.id), home.id, (r) => ({
    ...r,
    photos: [...r.photos, ...now.photos],
  }));
}
