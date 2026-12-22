/**
 * The doors onto the sheet (A10 §4.2 / D187) as the tab's params: a body (`?body=`), a finished
 * recording (`?track=`), an unreported skate (`?activity=`), a skate a watch delivered or an
 * invitation names (`?skate=`, B09 §7), a saved draft (`?draft=`), a published Report to edit
 * (`?edit=`), or nothing (the tab: your location's lake, else the picker). Each builds the same `PostSheet` through the pure model; this is where the device's
 * facts — the GPS fix, the queued track, the cached lake — are read. Native glue, untested but
 * for the skate door's reads (`sheetDoors.skate.test.ts`); the model it feeds is.
 */

import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import {
  accidentInputOf,
  openPostSheet,
  type PostSheet,
  postSheetForEdit,
  postSheetFromDraft,
  resolveShowPutInDefault,
  snapPutIn,
  trackStats,
  updateReport,
} from '@skating/core';
import { randomUUID } from 'expo-crypto';
import * as Location from 'expo-location';
import { withAccidentSpot, withoutAccidentRefs } from './accidentPin';
import { markAccidentPublished, openAccident } from './accidentSheet';
import { resolveCachedBody } from './bodyCache';
import { convex } from './convex';
import { getDraft, getTrack, saveImportedTrack } from './draftStore';
import { getSuggestedSkateWindow } from './dwellTracker';
import { getSheet } from './sheetStore';
import { MARK_SKATE_SHEET_OPENED, stampOpenedSheet } from './skateSheetOpened';
import { thinIceContextOf } from './thinIceView';
import {
  ownRecordingDoor,
  SKATE_DOOR_READ_MS,
  type SkateDoorClosed,
  skateDoorPlan,
  withDeadline,
} from './watchSkates';

export interface DoorParams {
  body?: string;
  name?: string;
  track?: string;
  activity?: string;
  /**
   * A skate by its server id (B09 §7.1): a watch skate the person holds, opened from the server's
   * own answer (`deliveries.skateForSheet`), or else one of their own recordings, by the
   * `activity` door. The invitation's push and its bell row open this one.
   */
  skate?: string;
  draft?: string;
  edit?: string;
  /**
   * A report the share handler already put on screen (A10-8 §8.7): its draft id. The tab adopts it
   * rather than parking it — the handler has set aside whatever was open already.
   */
  share?: string;
  /** *Someone went through the ice* (D501), on any door that starts a report: `1`. */
  accident?: string;
  /**
   * The opening's own stamp (`doorHref` mints it): the tab keeps its last params, so the same lake's
   * *Add a report* after a Post, or *Edit report* twice on one Report, would otherwise be the door
   * that is already open and never reopen. Absent on a bare link, which is a door once.
   */
  at?: string;
}

/** A door's identity, so the tab reopens the sheet only when the door — or the opening — changes. */
export function doorKey(p: DoorParams): string {
  return [
    p.edit && `edit:${p.edit}`,
    p.share && `share:${p.share}`,
    p.draft && `draft:${p.draft}`,
    p.track && `track:${p.track}`,
    p.activity && `activity:${p.activity}`,
    p.skate && `skate:${p.skate}`,
    p.body && `body:${p.body}`,
    p.accident && 'accident',
    p.at && `at:${p.at}`,
  ]
    .filter(Boolean)
    .join('|');
}

/** Where a door navigates: the tab, the door's params, and a fresh stamp for this opening. */
export function doorHref(params: Omit<DoorParams, 'at'>): {
  pathname: '/report';
  params: Record<string, string>;
} {
  const out: Record<string, string> = { at: String(Date.now()) };
  for (const [key, value] of Object.entries(params)) if (value !== undefined) out[key] = value;
  return { pathname: '/report', params: out };
}

/**
 * Build the sheet for the door. Async because the track door snaps its start to a launch (D198)
 * and the edit door reads the published Report; the page door reads GPS. `null` when a door
 * names something that is gone (a draft deleted, a Report not the author's); the skate door says
 * why in words of its own (`SkateDoorClosed`).
 */
export async function openDoor(
  params: DoorParams,
  showPutInDefault: boolean | undefined,
  now: number,
): Promise<PostSheet | SkateDoorClosed | null> {
  const opened = await openPlainDoor(params, showPutInDefault, now);
  // The accident's door is the same door with its section open (D501), so what the lake, the track or
  // the phone already knew is kept.
  const starts = !params.edit && !params.share && !params.draft;
  return params.accident && starts && opened !== null && !('closed' in opened)
    ? openAccident(opened)
    : opened;
}

async function openPlainDoor(
  params: DoorParams,
  showPutInDefault: boolean | undefined,
  now: number,
): Promise<PostSheet | SkateDoorClosed | null> {
  const showPutIn = resolveShowPutInDefault(showPutInDefault);

  if (params.edit) {
    const report = await convex.query(api.reports.get, { reportId: params.edit as Id<'reports'> });
    if (!report) return null;
    const words = await convex
      .query(api.posts.getForReport, { reportId: params.edit as Id<'reports'> })
      .catch(() => null);
    const body = await convex
      .query(api.waterBodies.get, { waterBodyId: report.waterBodyId })
      .catch(() => null);
    const thinIceContext = thinIceContextOf(report);
    const spot = report.accident ? await accidentPinOf(report.hazardIdsCreated) : undefined;
    const post = postSheetForEdit(
      {
        reportId: report._id,
        waterBodyId: report.waterBodyId,
        ...(body?.available ? { bodyName: body.body.name } : {}),
        skateEndTime: report.skateEndTime,
        ...(report.skateStartTime !== undefined ? { skateStartTime: report.skateStartTime } : {}),
        ...(report.skateEndPrecision !== undefined
          ? { skateEndPrecision: report.skateEndPrecision }
          : {}),
        ...(report.observedFrom !== undefined ? { observedFrom: report.observedFrom } : {}),
        ...(report.sightings !== undefined ? { sightings: report.sightings } : {}),
        iceTypes: report.iceTypes,
        surfaceTags: report.surfaceTags,
        ...(report.skateQuality !== undefined ? { skateQuality: report.skateQuality } : {}),
        ...(report.suitability !== undefined ? { suitability: report.suitability } : {}),
        ...(report.iceThickness !== undefined ? { iceThickness: report.iceThickness } : {}),
        ...(thinIceContext !== undefined ? { thinIceContext } : {}),
        ...(report.snow !== undefined ? { snow: report.snow } : {}),
        ...(report.conditions !== undefined ? { conditions: report.conditions } : {}),
        ...(report.notes !== undefined ? { notes: report.notes } : {}),
        point: report.point,
        ...(report.putInId !== undefined ? { putInId: report.putInId } : {}),
        ...(report.showPutIn !== undefined ? { showPutIn: report.showPutIn } : {}),
        photoIds: report.photoIds,
        hazardIds: report.hazardIdsCreated,
        ...(report.accident ? { accident: accidentInputOf(report.accident) } : {}),
      },
      words ? { postId: words.postId, title: words.title, body: words.body } : null,
      now,
      randomUUID,
    );
    if (!report.accident) return post;
    return markAccidentPublished({
      ...post,
      reports: post.reports.map((r) => ({ ...r, sheet: withAccidentSpot(r.sheet, spot) })),
    });
  }

  // A share's report is built and set by the share handler; a door here only ever finds it open.
  if (params.share) {
    const open = getSheet();
    return open?.draftId === params.share ? open : null;
  }

  if (params.draft) {
    const draft = getDraft(params.draft);
    const post = draft ? postSheetFromDraft(draft, now) : null;
    return post === null ? null : withoutAccidentRefs(post);
  }

  if (params.track) {
    const track = getTrack(params.track);
    const stats = track ? trackStats(track.points) : null;
    const start = track?.points[0];
    let post = openPostSheet(
      'track',
      {
        ...(params.body !== undefined ? { waterBodyId: params.body } : {}),
        ...(params.name !== undefined ? { bodyName: params.name } : {}),
        trackDraftId: params.track,
        showPutIn,
        ...(stats?.endTime !== null && stats?.endTime !== undefined
          ? {
              gpsWindow: {
                endMs: stats.endTime,
                ...(stats.startTime !== null ? { startMs: stats.startTime } : {}),
              },
            }
          : {}),
      },
      now,
      randomUUID,
    );
    // The start snaps to a known launch inside the radius, else the sheet asks (D198).
    if (start && params.body) {
      post = await withStart(post, params.body, { lat: start.lat, lng: start.lng });
    }
    return post;
  }

  if (params.activity) {
    const mine = await convex.query(api.gpsActivities.listMine, {}).catch(() => []);
    const activity = mine.find((a) => a.activityId === params.activity);
    const path = activity?.path?.type === 'LineString' ? activity.path.coordinates : undefined;
    const start = path?.[0];
    let post = openPostSheet(
      'activity',
      {
        ...(params.body !== undefined ? { waterBodyId: params.body } : {}),
        ...(params.name !== undefined ? { bodyName: params.name } : {}),
        activityId: params.activity,
        showPutIn,
        ...(activity?.endTime !== undefined && activity.endTime !== null
          ? { gpsWindow: { endMs: activity.endTime, startMs: activity.startTime } }
          : {}),
      },
      now,
      randomUUID,
    );
    if (start && params.body) {
      const [lng, lat] = start as [number, number];
      post = await withStart(post, params.body, { lat, lng });
    }
    return post;
  }

  if (params.skate) return openSkateDoor(params.skate, showPutIn, showPutInDefault, now);

  if (params.body) {
    const post = openPostSheet(
      'body',
      {
        waterBodyId: params.body,
        ...(params.name !== undefined ? { bodyName: params.name } : {}),
        showPutIn,
      },
      now,
      randomUUID,
    );
    return withDwell(post, params.body);
  }

  // The tab itself: a body-less sheet, at once. The lake under your feet is found afterwards
  // (`locateTabSheet`) — a GPS fix can take seconds, or never come on an emulator, and a page that
  // waits on it is a spinner where the sheet should be.
  return openPostSheet('page', { showPutIn }, now, randomUUID);
}

/** The published report's own pin for where they went in, so its section doesn't ask again (D501). */
async function accidentPinOf(
  hazardIds: readonly string[],
): Promise<{ hazardId: string } | undefined> {
  for (const hazardId of hazardIds) {
    const hazard = await convex
      .query(api.hazards.get, { hazardId: hazardId as Id<'hazards'> })
      .catch(() => null);
    if (hazard?.wentThroughAt !== undefined) return { hazardId };
  }
  return undefined;
}

/**
 * The second half of the tab door: find the lake under your feet and put it on the open sheet —
 * only while the sheet is still the one that asked and the author has not touched it or picked a
 * lake. The coord rides along either way, so a capture the cache cannot name still resolves at
 * flush (D30). Bounded: a fix that has not come in `LOCATE_TIMEOUT_MS` is not waited for.
 */
export async function locateTabSheet(
  draftId: string,
  read: () => PostSheet | null,
  write: (update: (sheet: PostSheet) => PostSheet) => void,
): Promise<void> {
  const located = await locate();
  if (!located) return;
  const current = read();
  if (current === null || current.draftId !== draftId || current.dirty) return;
  const first = current.reports[0];
  if (!first || first.sheet.waterBodyId !== undefined) return;
  const match = resolveCachedBody(located);
  write((sheet) => {
    const filled = updateReport(sheet, first.id, (r) => ({
      ...r,
      coord: located,
      ...(match
        ? { bodyName: match.name, sheet: { ...r.sheet, waterBodyId: match.waterBodyId } }
        : {}),
    }));
    const withEnd = match ? withDwell(filled, match.waterBodyId) : filled;
    return { ...withEnd, dirty: false };
  });
}

/** Today's dwell on the lake (Phase 09b) as the end time — editable, never authoritative. */
function withDwell(post: PostSheet, waterBodyId: string): PostSheet {
  const suggestion = getSuggestedSkateWindow(waterBodyId);
  if (suggestion.end === undefined) return post;
  const first = post.reports[0];
  if (!first) return post;
  const start =
    suggestion.start !== undefined && suggestion.start < suggestion.end
      ? suggestion.start
      : undefined;
  const next = updateReport(post, first.id, (r) => ({
    ...r,
    sheet: {
      ...r.sheet,
      fields: {
        ...r.sheet.fields,
        endTime: {
          ...r.sheet.fields.endTime,
          chips: [
            {
              key: 'dwell',
              value: { ms: suggestion.end as number, precision: 'half_hour' },
              tier: 'solid',
            },
          ],
        },
      },
      ...(start !== undefined ? { scalars: { ...r.sheet.scalars, skateStartTime: start } } : {}),
    },
  }));
  return { ...next, dirty: false };
}

/** The track's first point as the Report's point, and the put-in it snaps to (D198), if any. */
async function withStart(
  post: PostSheet,
  waterBodyId: string,
  start: { lat: number; lng: number },
): Promise<PostSheet> {
  const snapped = await snapStart(waterBodyId, start);
  const first = post.reports[0];
  if (!first) return post;
  const next = updateReport(post, first.id, (r) => ({
    ...r,
    sheet: {
      ...r.sheet,
      scalars: {
        ...r.sheet.scalars,
        point: start,
        ...(snapped !== null ? { putInId: snapped } : {}),
      },
    },
  }));
  return { ...next, dirty: false };
}

/**
 * **The skate door** (B09 §7.1, §7.2): the person's held watch skate, from the server's answer — the
 * lake, the day, the start and the end, and, when a track was kept, its times written beside the
 * phone's imported tracks (`saveImportedTrack`), so photos place along it as along a GPX import.
 * One kept without a track opens with the lake and the times alone, and an opened one is stamped so
 * no evening reminder follows (`stampOpenedSheet`). Posted, too old or gone, it says so. A skate the
 * server doesn't hold as a watch skate may be one of the person's own recordings, which opens as the
 * `activity` door does (`ownRecordingDoor`).
 */
async function openSkateDoor(
  activityId: string,
  showPutIn: boolean,
  showPutInDefault: boolean | undefined,
  now: number,
): Promise<PostSheet | SkateDoorClosed | null> {
  // A read that fails, or doesn't come back (no connection), reaches the tab's Try again.
  const answer = await withDeadline(
    convex.query(api.deliveries.skateForSheet, {
      activityId: activityId as Id<'gpsActivities'>,
    }),
    SKATE_DOOR_READ_MS,
  );
  if (answer.state === 'gone') {
    // Not "gone" for a failed read either.
    const mine = await withDeadline(
      convex.query(api.gpsActivities.listMine, {}),
      SKATE_DOOR_READ_MS,
    );
    const step = ownRecordingDoor(
      mine.find((a) => a.activityId === activityId),
      now,
    );
    if (step?.kind === 'activity') return openDoor(step.params, showPutInDefault, now);
    if (step?.kind === 'closed') {
      return {
        closed: step.closed,
        ...(step.reportId !== undefined ? { reportId: step.reportId } : {}),
      };
    }
  }
  const plan = skateDoorPlan(answer);
  if (plan.kind === 'closed') {
    return {
      closed: plan.closed,
      ...(plan.reportId !== undefined ? { reportId: plan.reportId } : {}),
      ...(plan.toList ? { toList: plan.toList } : {}),
    };
  }
  stampOpenedSheet(answer, (args) => convex.mutation(MARK_SKATE_SHEET_OPENED, args));
  // The times reach the phone and are never sent back (D478); posting drops the server's copy. A
  // failed write costs only the photos' placement, never the sheet.
  if (plan.points.length >= 2) {
    try {
      saveImportedTrack(plan.activityId, plan.points);
    } catch {
      // The sheet opens without placement.
    }
  }
  const post = openPostSheet(
    'activity',
    {
      ...(plan.waterBodyId !== undefined ? { waterBodyId: plan.waterBodyId } : {}),
      activityId: plan.activityId,
      showPutIn,
      ...(plan.endMs !== undefined
        ? { gpsWindow: { endMs: plan.endMs, startMs: plan.startMs } }
        : {}),
    },
    now,
    randomUUID,
  );
  return plan.start && plan.waterBodyId !== undefined
    ? withStart(post, plan.waterBodyId, plan.start)
    : post;
}

async function snapStart(
  waterBodyId: string,
  start: { lat: number; lng: number },
): Promise<string | null> {
  // Bounded: a put-in is a nicety, so a read that doesn't come back opens the sheet without one.
  const access = await withDeadline(
    convex.query(api.accessPoints.accessForBody, {
      waterBodyId: waterBodyId as Id<'waterBodies'>,
    }),
    SKATE_DOOR_READ_MS,
  ).catch(() => null);
  if (!access) return null;
  const hit = snapPutIn(
    access.putIns.map((p) => ({ id: p.id as string, coord: p.coord })),
    start,
  );
  return hit?.id ?? null;
}

/** How long the tab waits for a fresh fix before going on without one. */
export const LOCATE_TIMEOUT_MS = 6_000;

async function locate(): Promise<{ lat: number; lng: number } | null> {
  try {
    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status !== 'granted') return null;
    const last = await Location.getLastKnownPositionAsync({ maxAge: 5 * 60_000 });
    if (last) return { lat: last.coords.latitude, lng: last.coords.longitude };
    const pos = await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), LOCATE_TIMEOUT_MS)),
    ]);
    return pos ? { lat: pos.coords.latitude, lng: pos.coords.longitude } : null;
  } catch {
    return null;
  }
}
