/**
 * **Skates a watch delivered, on the phone** (B09 §11): the pure rules the screens read. The device
 * credit beside an author's name, the list of skates still to report on, whether posting from a
 * maker's skates is open to this person, and what the sheet's skate door does with the server's
 * answer. Native glue lives in the components and `sheetDoors`; everything here is tested.
 */

import {
  compareHeldSkates,
  type FeatureFlagKey,
  FRESHNESS_WINDOW_MS,
  freshnessRefusal,
  isWatchMaker,
  type TrackPoint,
  tracksCreditLine,
  WATCH_MAKERS,
  type WatchMakerId,
} from '@skating/core';

// ── The device credit (B09 §6.2) ──────────────────────────────────────────────────────────────────

/**
 * The author's name with the device credit: *Kate Donovan via Garmin fēnix 8*. The credit is the
 * server's, already in the maker's own spelling, and goes through untouched; no credit, the name
 * alone.
 */
export function withCredit(name: string, credit: string | null | undefined): string {
  return credit ? `${name} via ${credit}` : name;
}

/** The report map's key line: *Recorded on Garmin fēnix 8*. */
export function recordedOn(credit: string): string {
  return `Recorded on ${credit}`;
}

/** The key's first line: whose track the line on the map is (*Kate's track*), by their first name. */
export function trackOwnerLabel(name: string | undefined): string {
  const first = name?.trim().split(/\s+/)[0];
  if (!first) return 'Their track';
  return `${first}’${first.toLowerCase().endsWith('s') ? '' : 's'} track`;
}

/** A feed card's own credit: on its silhouette, while its track is drawn. */
interface CreditedCard {
  silhouette?: { pathCredit?: string } | null;
}

/**
 * The credit a Post's byline carries: its first report's, when that one has one (B09 §6.2: "the
 * post's byline names the first"). A first report recorded on the phone leaves the byline bare,
 * and each later report names its own device on its own block.
 */
export function postCredit(reports: readonly CreditedCard[]): string | undefined {
  return reports[0]?.silhouette?.pathCredit || undefined;
}

/**
 * The credit a report's block inside a Post names itself: its own, when the byline above didn't
 * already say it. Two reports from two devices each name theirs; one device is said once.
 */
export function legCredit(own: string | undefined, byline: string | undefined): string | undefined {
  return own !== undefined && own !== byline ? own : undefined;
}

// ── Skates still to report on (B09 §7.3, §11) ──────────────────────────────────────────────────────

/** One of the person's own recordings, as `gpsActivities.listMine` answers it. */
export interface RecordedSkate {
  activityId: string;
  startTime: number;
  endTime?: number | null;
  promptState: string;
  linkedReportId?: string | null;
  waterBodyId?: string | null;
  waterBodyName: string | null;
}

/** One of their watch skates, as `deliveries.myWatchSkates` answers it. */
export interface WatchSkate {
  activityId: string;
  credit: string;
  startTime: number;
  endTime?: number;
  waterBodyId?: string;
  waterBodyName: string | null;
  state: 'postable' | 'reported';
  dismissed: boolean;
}

export type SkateToReport =
  | { kind: 'recorded'; skate: RecordedSkate }
  | { kind: 'watch'; skate: WatchSkate };

/**
 * **The skates still to report on**, in the order they're offered: newest first, every one whose
 * invitation was dismissed below every one that wasn't (the founder's answer 4).
 *
 * - A recording of the phone's own is offered as it always was: not reported, not waved off,
 *   inside the seven days a report can be about (D199). Dismissing one still takes it off the list.
 * - A watch skate is offered while it can be posted, dismissed or not: dismissing only quiets it.
 *   The server's list already holds only those (`state: 'postable'`); one it reports on is not
 *   offered. A watch skate also appears in the owner's recordings list, without its device; it is
 *   offered once, from the watch list.
 */
export function skatesToReport(
  recorded: readonly RecordedSkate[],
  watch: readonly WatchSkate[],
  now: number,
): SkateToReport[] {
  const fromWatch = new Set(watch.map((w) => w.activityId));
  const out: (SkateToReport & { startTime: number; dismissed: boolean })[] = [];
  for (const skate of recorded) {
    if (fromWatch.has(skate.activityId)) continue;
    if (skate.linkedReportId !== undefined && skate.linkedReportId !== null) continue;
    if (skate.promptState === 'dismissed') continue;
    if (freshnessRefusal(skate.endTime ?? skate.startTime, now) !== null) continue;
    out.push({ kind: 'recorded', skate, startTime: skate.startTime, dismissed: false });
  }
  for (const skate of watch) {
    if (skate.state !== 'postable') continue;
    // The server's answer stands still while it's cached: a skate that crosses the seven days
    // meanwhile isn't offered, rather than offering a refusal.
    if (freshnessRefusal(skate.endTime ?? skate.startTime, now) !== null) continue;
    out.push({ kind: 'watch', skate, startTime: skate.startTime, dismissed: skate.dismissed });
  }
  out.sort(compareHeldSkates);
  return out.map(({ startTime: _s, dismissed: _d, ...entry }) => entry as SkateToReport);
}

/**
 * **The first moment one of these offers leaves the list** (the seven days a report can be about,
 * D199), so the list can redraw itself then rather than wait for an unrelated update: a skate is
 * still offered at exactly seven days past its end and gone a millisecond later. `null` for none.
 */
export function offersExpireAt(entries: readonly SkateToReport[]): number | null {
  let first: number | null = null;
  for (const { skate } of entries) {
    const at = (skate.endTime ?? skate.startTime) + FRESHNESS_WINDOW_MS + 1;
    if (first === null || at < first) first = at;
  }
  return first;
}

// ── The Tracks layer's credit (B09 §6.4) ─────────────────────────────────────────────────────────

/**
 * **The Tracks layer's credit line** (*Some tracks recorded on Garmin devices*), by the web's rule: only
 * while the layer draws marks on the open lake (none while one report's own line has the map, or
 * before the lake's outline is in), and only when a maker's skate is among the lake's served tracks
 * (`listTracksForBody`'s `makers`). Never a model, never which mark is whose. `null` otherwise.
 */
export function tracksLayerCredit(
  drawnMarks: number,
  makers: readonly string[] | undefined,
): string | null {
  return drawnMarks > 0 ? tracksCreditLine(makers ?? []) : null;
}

// ── The posting switch (B09 §9) ─────────────────────────────────────────────────────────────────────

/**
 * Whether this person may post from a maker's skates, as the phone can tell before they write:
 * open to everyone, or open to invitees and they are one. The server asks again where the report
 * links its skate, and its answer is the one that holds.
 */
export function watchPostingOpen(
  flags: Partial<Record<FeatureFlagKey, boolean>> | null | undefined,
  provider: string,
  invited: boolean,
): boolean {
  if (!isWatchMaker(provider) || !flags) return false;
  const maker = WATCH_MAKERS[provider];
  return flags[maker.postingFlag] === true || (flags[maker.invitedPostingFlag] === true && invited);
}

// ── The sheet's skate door (B09 §7.1, §7.2) ────────────────────────────────────────────────────────

/**
 * Where the skate door navigates: the report tab with `?skate=`, and a fresh stamp so the same
 * skate opens again after its sheet closed (`sheetDoors`' `doorHref`, which this mirrors so a pure
 * caller, the inbox's routing, can build it).
 */
export function skateDoorHref(
  activityId: string,
  now: number = Date.now(),
): { pathname: '/report'; params: { skate: string; at: string } } {
  return { pathname: '/report', params: { skate: activityId, at: String(now) } };
}

/**
 * A skate door's link with its moment re-minted, for a caller that built it ahead of the tap (an
 * inbox row, built as it draws): two taps on one row are two openings, as the report tab tells them
 * apart by that moment. Any other link comes back as it was.
 */
export function restampDoor<T>(href: T, now: number = Date.now()): T {
  if (typeof href !== 'object' || href === null) return href;
  const { pathname, params } = href as { pathname?: unknown; params?: unknown };
  if (pathname !== '/report' || typeof params !== 'object' || params === null) return href;
  if (!('skate' in params)) return href;
  return { ...href, params: { ...params, at: String(now) } };
}

/** What `deliveries.skateForSheet` answers, as the door reads it. */
export type SkateForSheetAnswer =
  | { state: 'gone' }
  | { state: 'posted'; reportId: string }
  | { state: 'tooOld' }
  | {
      state: 'postable';
      activityId: string;
      provider: string;
      credit: string;
      startTime: number;
      endTime?: number;
      waterBodyId?: string;
      track: { path: { coordinates: number[][] }; times: number[] } | null;
    };

/** The words the door says when it can't open a sheet from the skate. */
export const SKATE_DOOR_WORDS = {
  posted: 'You already posted a report from this skate.',
  tooOld:
    'This skate is more than a week old, so it’s too late to post about it. Reports need to be within seven days of the skate, so the news stays fresh.',
  gone: 'That skate isn’t here anymore.',
} as const;

/** Why the skate door opened no sheet, with the report to go to when it was posted. */
export interface SkateDoorClosed {
  closed: string;
  reportId?: string;
  /**
   * Whether to offer the person's list of skates: a skate that's gone may have been replaced by
   * the same skate from another device (a recording of the phone's own), which waits there.
   */
  toList?: true;
}

/**
 * How long the skate door waits for the server before saying it couldn't open, so a phone with no
 * connection reaches *Try again* rather than a spinner (a one-shot read waits for the server).
 */
export const SKATE_DOOR_READ_MS = 10_000;

/** `promise`, or a rejection once `ms` has passed without it settling. */
export function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('The server didn’t answer in time.')), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/** What the skate door does with the server's answer. */
export type SkateDoorPlan =
  | {
      kind: 'open';
      activityId: string;
      waterBodyId?: string;
      startMs: number;
      /** When the skate ended, when the device said; unknown, the sheet asks as it does for any. */
      endMs?: number;
      /** The track's first point, for snapping the put-in, when a track was kept. */
      start?: { lat: number; lng: number };
      /** The track's timed points, for placing photos (D478); empty when none was kept. */
      points: TrackPoint[];
    }
  | ({ kind: 'closed' } & SkateDoorClosed);

/**
 * The track's points with their times, one to one. A track whose times don't match its points
 * one to one places nothing (no points), rather than a photo at the wrong place.
 */
export function timedPoints(
  track: { path: { coordinates: number[][] }; times: number[] } | null,
): TrackPoint[] {
  if (track === null) return [];
  const { coordinates } = track.path;
  if (coordinates.length !== track.times.length) return [];
  const out: TrackPoint[] = [];
  for (let i = 0; i < coordinates.length; i++) {
    const [lng, lat] = coordinates[i] as number[];
    const t = track.times[i] as number;
    if (!Number.isFinite(lng) || !Number.isFinite(lat) || !Number.isFinite(t)) return [];
    out.push({ lat: lat as number, lng: lng as number, t });
  }
  return out;
}

/**
 * **The skate door's plan** from the server's answer: a sheet with the lake, the day, the start and
 * the end, and the track's times for placing photos when a track was kept (one kept without a
 * track opens with the lake and the times alone); or the words for why not.
 */
export function skateDoorPlan(answer: SkateForSheetAnswer): SkateDoorPlan {
  switch (answer.state) {
    case 'posted':
      return { kind: 'closed', closed: SKATE_DOOR_WORDS.posted, reportId: answer.reportId };
    case 'tooOld':
      return { kind: 'closed', closed: SKATE_DOOR_WORDS.tooOld };
    case 'gone':
      return { kind: 'closed', closed: SKATE_DOOR_WORDS.gone, toList: true };
    case 'postable': {
      const first = answer.track?.path.coordinates[0];
      return {
        kind: 'open',
        activityId: answer.activityId,
        ...(answer.waterBodyId !== undefined ? { waterBodyId: answer.waterBodyId } : {}),
        startMs: answer.startTime,
        ...(answer.endTime !== undefined ? { endMs: answer.endTime } : {}),
        ...(first !== undefined && first.length >= 2
          ? { start: { lat: first[1] as number, lng: first[0] as number } }
          : {}),
        points: timedPoints(answer.track),
      };
    }
  }
}

/** One of the person's own recordings, as `gpsActivities.listMine` lists it. */
export interface OwnRecording {
  activityId: string;
  linkedReportId?: string | null;
  startTime: number;
  endTime?: number;
  waterBodyId?: string;
  waterBodyName: string | null;
}

/** What the skate door does with one of the person's own recordings. */
export type OwnRecordingStep =
  | ({ kind: 'closed' } & SkateDoorClosed)
  | { kind: 'activity'; params: { activity: string; body?: string; name?: string } };

/**
 * **A skate the server doesn't hold as a watch skate** (`skateForSheet` answered `gone`): one of the
 * person's own recordings opens as the `activity` door does, unless it was already posted from or
 * is too old to post about (D199), which the door says up front rather than at Post. `null` when
 * the person has no such recording, and the skate is gone.
 */
export function ownRecordingDoor(
  own: OwnRecording | undefined,
  now: number,
): OwnRecordingStep | null {
  if (own === undefined) return null;
  if (own.linkedReportId !== undefined && own.linkedReportId !== null) {
    return { kind: 'closed', closed: SKATE_DOOR_WORDS.posted, reportId: own.linkedReportId };
  }
  if (freshnessRefusal(own.endTime ?? own.startTime, now) !== null) {
    return { kind: 'closed', closed: SKATE_DOOR_WORDS.tooOld };
  }
  return {
    kind: 'activity',
    params: {
      activity: own.activityId,
      ...(own.waterBodyId !== undefined ? { body: own.waterBodyId } : {}),
      ...(own.waterBodyName !== null ? { name: own.waterBodyName } : {}),
    },
  };
}

// ── The Settings row (B09 §8, §11) ──────────────────────────────────────────────────────────────────

/** Every watch maker, in the registry's order: one Settings row each. */
export const WATCH_MAKER_IDS = Object.keys(WATCH_MAKERS) as WatchMakerId[];

/** Each maker's connection as its owner knows it, by its own name and its trademark line. */
export const WATCH_SERVICE: Record<WatchMakerId, { name: string; trademark: string }> = {
  garmin: {
    name: 'Garmin Connect™',
    trademark: 'Garmin and Garmin Connect are trademarks of Garmin Ltd. or its subsidiaries.',
  },
};

/** The row's words: what a connection does, how to connect, and what a disconnect takes. */
export const WATCH_SETTINGS_WORDS = {
  notConnected: 'Not connected',
  connected: 'Connected',
  connectedBody: (brand: string): string =>
    `Skates you record on your ${brand} watch come into Gli, ready to start a report. Anything that isn’t on or adjacent to a lake we list, in skating season, is thrown away as it arrives. A skate only goes public if you post a report from it.`,
  notConnectedBody: (brand: string): string =>
    `Bring the skates you record on your ${brand} watch into Gli. Each one can start a report with the lake, the day and your track already filled in.`,
  connectOnWeb: 'To connect, sign in to Gli on the web and open Settings.',
  disconnect: 'Disconnect',
  disconnecting: 'Disconnecting…',
  disconnectTitle: (service: string): string => `Disconnect ${service}?`,
  disconnectBody:
    'New skates stop coming in right away, and any we’re holding that you haven’t reported are deleted. Tracks on reports you’ve already posted stay.',
  keep: 'Keep it connected',
  disconnectFailed: 'Couldn’t disconnect just now. Try again in a moment.',
} as const;

/** *Connected · Since January 3, 2027*, the day in the viewer's own zone. */
export function connectedSince(ms: number, timeZone?: string): string {
  const day = new Intl.DateTimeFormat('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    ...(timeZone !== undefined ? { timeZone } : {}),
  }).format(ms);
  return `Connected · Since ${day}`;
}

/** What `connections.status` answers, as the row reads it. */
export interface WatchConnectionView {
  /** Whether Gli can connect to this maker at all yet. */
  available: boolean;
  connected: boolean;
  connectedAt: number | null;
  refusal: string | null;
}

/**
 * Whether the row shows at all. Connected, always (a disconnect stays open, on the way out too);
 * not connected, only to someone who may connect now, to a maker Gli can connect to. Anyone else,
 * an uninvited person among them, sees what the phone showed before: nothing.
 */
export function showWatchRow(status: WatchConnectionView | null | undefined): boolean {
  if (!status) return false;
  return status.connected || (status.available && status.refusal === null);
}
