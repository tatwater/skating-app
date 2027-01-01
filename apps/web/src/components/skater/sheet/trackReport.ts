import {
  type ChipField,
  type Mint,
  POST_MAX_REPORTS,
  type PostSheet,
  type SheetReport,
  sheetSkateStart,
  updateReport,
  withoutStart,
} from '@skating/core';
import { addDifferentLake } from './AnotherReport';
import { authoredEndMs } from './endGuess';
import type { TrackAside } from './movedAside';
import { dayKey, isBlank } from './photoSort';

/**
 * **Which Report a track goes on** — a GPX file's, once the server has taken it in, or a watch skate's
 * (D511). The one it was given to, when it fits there; else one of its own in the same Post. Nothing on
 * the Report it was given to moves for one that doesn't fit.
 */

export interface TrackToPlace {
  activityId: string;
  plan: { startTime: number; endTime: number };
  lake: { waterBodyId: string; name: string } | null;
}

/**
 * Why a track doesn't go on a Report. `lake`: it's on another, or on none we know. `day`: it's from
 * another than the author's. `other`: it ends before the start they chose, or there's a track already.
 */
export type TrackMisfit = 'lake' | 'day' | 'other';

const DAY_MS = 24 * 3_600_000;

/**
 * Whether a track fits a Report that already has answers — `null` when it does. The author's lake and
 * day stand. A Report with no lake yet takes the track's; one with no end time yet — or only the
 * sheet's defaulted "now" — takes the track's times, if a start the author chose fits them.
 */
export function trackMisfit(
  begun: SheetReport,
  { plan, lake }: Pick<TrackToPlace, 'plan' | 'lake'>,
  timeZone: string,
): TrackMisfit | null {
  // The day it was started with was the last lake's, and the track says this one's.
  const report = withoutStart(begun);
  if (report.activityId !== undefined) return 'other';
  const chosen = report.sheet.waterBodyId;
  if (chosen !== undefined && lake?.waterBodyId !== chosen) return 'lake';
  const end = authoredEndMs(report);
  const day = end ?? report.sheet.endDayMs;
  if (day !== undefined && dayKey(day, timeZone) !== dayKey(plan.endTime, timeZone)) return 'day';
  if (end !== undefined) return null;
  // The track's times will replace a missing or defaulted end; a start the author chose stays, so
  // it has to fit them by Post's own rule — strictly before the end (`resolveSkateWindow`), else the
  // Report would hold a start after its end, locked by the track. A start the night before a track
  // that runs past midnight fits; one more than a day before the track's end is another day's.
  const start = sheetSkateStart(report.sheet);
  if (start === undefined) return null;
  if (plan.endTime - start > DAY_MS) return 'day';
  return start >= plan.endTime ? 'other' : null;
}

/**
 * A Report nobody has begun, that a track without one can have. One waiting for its lake with photos
 * or an answer on it is about a skate of its own (`removeLake` and `withoutNoLake` leave these).
 */
const isOpenToAny = (begun: SheetReport) => {
  // What it was started with, from the Report before it, is nothing said on this one.
  const r = withoutStart(begun);
  return (
    isBlank(r) &&
    r.activityId === undefined &&
    r.photos.length === 0 &&
    r.sheet.endDayMs === undefined &&
    Object.keys(r.sheet.touchedScalars).length === 0 &&
    (Object.values(r.sheet.fields) as ChipField<unknown>[]).every(
      (f) => !f.touched && f.chips.every((c) => c.tier === 'ghost' || c.defaulted),
    )
  );
};

/** How many more tracks the Post can take: the Reports that could still have one, and the new ones. */
export function roomForTracks(post: PostSheet, givenTo: string): number {
  const without = post.reports.filter(
    (r) => isOpenToAny(r) || (r.id === givenTo && r.activityId === undefined),
  );
  return POST_MAX_REPORTS - post.reports.length + without.length;
}

/** `before`: the Report as it was, or `null` for one made to take the track. */
export interface TrackPlaced {
  post: PostSheet;
  reportId: string;
  misfit: TrackMisfit | null;
  before: SheetReport | null;
}

/**
 * The Report a track goes on, and the Post with it there to take it — made here the way *Another
 * report* makes one (`addDifferentLake`) when there's none, so there is never one without its track.
 * A Report nobody has begun is used before a new one is made, unless a file is on its way to it
 * (`expected`). `misfit` is why it isn't the one it was given to.
 */
export function reportForTrack(
  post: PostSheet,
  givenTo: string,
  track: TrackToPlace,
  {
    timeZone,
    now,
    mint,
    expected = () => false,
    onPost = () => false,
  }: {
    timeZone: string;
    now: number;
    mint: Mint;
    expected?: (reportId: string) => boolean;
    /** Whether the Post has this skate already, from another source (`isOnPost`). */
    onPost?: (post: PostSheet) => boolean;
  },
): TrackPlaced | 'gone' | 'already' | 'full' {
  const given = post.reports.find((r) => r.id === givenTo);
  if (given === undefined) return 'gone';
  if (post.reports.some((r) => r.activityId === track.activityId) || onPost(post)) return 'already';
  const misfit = trackMisfit(given, track, timeZone);
  // The track says how it was seen and when, over what the Report was started with, which *Remove track*
  // puts back (`reportWithoutTrack`).
  const clear = (id: string) =>
    updateReport(post, id, (r) =>
      r.startedWith === undefined ? r : { ...withoutStart(r), startedWith: r.startedWith },
    );
  if (misfit === null) return { post: clear(givenTo), reportId: givenTo, misfit, before: given };
  const blank = post.reports.find(
    (r) => isOpenToAny(r) && !expected(r.id) && trackMisfit(r, track, timeZone) === null,
  );
  if (blank !== undefined)
    return { post: clear(blank.id), reportId: blank.id, misfit, before: blank };
  if (post.reports.length >= POST_MAX_REPORTS) return 'full';
  const added = addDifferentLake(post, now, mint);
  return {
    ...added,
    post: updateReport(added.post, added.reportId, withoutStart),
    misfit,
    before: null,
  };
}

/** A track on a Report other than the one it was given to. */
export interface TrackElsewhere {
  misfit: TrackMisfit;
  plan: { endTime: number };
  lake: { name: string } | null;
  /** What it takes to put it where it was given after all; none for a draft that isn't to be seen. */
  aside?: Pick<TrackAside, 'activityId' | 'plan' | 'lake' | 'went' | 'seed'>;
}

/** What's said when a track has its own Report, and so isn't where it was given. */
export function ownReportWords({ misfit, plan, lake }: TrackElsewhere, timeZone: string): string {
  if (misfit === 'lake') {
    return lake === null
      ? "We couldn't place that track on a lake, so it has its own report."
      : `That track is on ${lake.name}, so it has its own report.`;
  }
  if (misfit === 'day') {
    return `That track is from ${longDay(plan.endTime, timeZone)}, so it has its own report.`;
  }
  return `That track has its own report${lake === null ? '' : `, for ${lake.name}`}.`;
}

/** The most lakes one toast names. */
const NAMED_LAKES = 3;

/** The same for some of several files given together, in one sentence. */
export function ownReportsWords(tracks: readonly TrackElsewhere[]): string {
  const lakes = [...new Set(tracks.map((t) => t.lake?.name))];
  const named = lakes.filter((name) => name !== undefined);
  const all = named.length === lakes.length && named.length <= NAMED_LAKES;
  const which = all ? `, for ${new Intl.ListFormat('en-US').format(named)}` : '';
  return tracks.length === 1
    ? `1 of those tracks has its own report${which}.`
    : `${tracks.length} of those tracks have their own reports${which}.`;
}

/** The sentence for a skate the Post already has. */
export const ALREADY_WORDS = 'That track is already on this post.';

/** The sentence for a Post at its limit. `what` wasn't added: "this file", "this skate". */
export const postFullWords = (what: string) =>
  `A post can carry at most ${POST_MAX_REPORTS} reports, so ${what} wasn't added.`;

/** "Friday, December 12", in the zone. */
export function longDay(ms: number, timeZone: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  }).format(ms);
}
