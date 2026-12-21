/**
 * **The sheet from a watch skate** (B09 §7.1, §7.2): what the skate door (`?postSkate=`) and *Which
 * lake?*'s *Start* both do with one of the owner's held skates, so the two land the same Report.
 *
 * The skate is read whole from `deliveries.skateForSheet`: its lake, its start and end, and, when
 * a track was kept on the ice, the track with a time on every point. The Report takes the skate the
 * way a GPX import does (`seedFromTrack`: the activity linked, the lake and the times seeded where
 * the sheet is blank), and the times go into this tab's track store (`recordSheetTrack`), keyed by
 * the activity, so photos are placed along it by every D478 rule. A skate kept without a track
 * (one that only passed near a lake) brings the lake and the times, and nothing to place along.
 *
 * A skate that can't start a report says so in plain words (`SKATE_DOOR_WORDS`), as a toast. One
 * that can is stamped as opened (`markSkateSheetOpened`), once per door.
 */

import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import {
  openPostSheet,
  type PostSheet,
  resolveShowPutInDefault,
  type TrackPoint,
} from '@skating/core';
import type { ConvexReactClient } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { recordSheetTrack } from '@/lib/sheetTracks';
import { SKATE_DOOR_WORDS } from '@/lib/watchWords';
import { seedFromTrack } from './GpxImport';
import { markSkateSheetOpened } from './skateSheetOpened';

export type SkateForSheet = FunctionReturnType<typeof api.deliveries.skateForSheet>;
export type PostableSkate = Extract<SkateForSheet, { state: 'postable' }>;

/**
 * The track's points with their times, one to one, as the tab's track store holds them. `[]` for a
 * skate with no track, or a track whose times don't line up with it (nothing is placed then).
 */
export function skateTimedPoints(track: PostableSkate['track']): TrackPoint[] {
  if (track === null || track.times.length !== track.path.coordinates.length) return [];
  return track.path.coordinates.map(([lng, lat], i) => ({
    lat: lat as number,
    lng: lng as number,
    t: track.times[i] as number,
  }));
}

/**
 * Put the skate on a Report: linked, its lake and times seeded where the sheet is blank, and its
 * timed points held in this tab for placing photos. Returns the sheet; the caller writes it.
 */
export function withWatchSkate(
  post: PostSheet,
  reportId: string,
  skate: PostableSkate,
  lakeName: string | null,
): PostSheet {
  recordSheetTrack(skate.activityId, skateTimedPoints(skate.track));
  return seedFromTrack(
    post,
    reportId,
    skate.activityId,
    { startTime: skate.startTime, endTime: skate.endTime ?? skate.startTime },
    skate.waterBodyId !== undefined && lakeName !== null
      ? { waterBodyId: skate.waterBodyId, name: lakeName }
      : null,
  );
}

/** Why a skate opens nothing, in its words, and the report it's on when it was posted. */
export type SkateRefusal = { words: string; reportId?: string };

/** The words for a skate that can't start a report. */
export function skateRefusal(skate: Exclude<SkateForSheet, { state: 'postable' }>): SkateRefusal {
  switch (skate.state) {
    case 'gone':
      return { words: SKATE_DOOR_WORDS.gone };
    case 'posted':
      return { words: SKATE_DOOR_WORDS.posted, reportId: skate.reportId };
    case 'tooOld':
      return { words: SKATE_DOOR_WORDS.tooOld };
  }
}

/** The skate, read once for the sheet; a read that fails is said as such, never as gone. */
export async function readSkate(
  convex: Pick<ConvexReactClient, 'query'>,
  activityId: string,
): Promise<SkateForSheet | { state: 'failed' }> {
  try {
    return await convex.query(api.deliveries.skateForSheet, {
      activityId: activityId as Id<'gpsActivities'>,
    });
  } catch {
    // A dropped connection, or an id that isn't one (a mangled link, refused by the validator).
    return { state: 'failed' };
  }
}

/** The lake's name for the sheet's title, or `null` when it can't be read. */
async function lakeNameOf(
  convex: Pick<ConvexReactClient, 'query'>,
  waterBodyId: string | undefined,
) {
  if (waterBodyId === undefined) return null;
  const body = await convex
    .query(api.waterBodies.get, { waterBodyId: waterBodyId as Id<'waterBodies'> })
    .catch(() => null);
  return body?.available ? body.body.name : null;
}

/**
 * **The skate door**: a new Post whose first Report is the skate, or why not. Untouched as it
 * opens (`dirty: false`), so closing it asks nothing; the draft is kept as any is.
 */
export async function openSkateDoor(
  convex: Pick<ConvexReactClient, 'query' | 'mutation'>,
  activityId: string,
  showPutInDefault: boolean | undefined,
  now: number,
): Promise<{ kind: 'sheet'; sheet: PostSheet } | { kind: 'refused'; refusal: SkateRefusal }> {
  const skate = await readSkate(convex, activityId);
  if (skate.state === 'failed')
    return { kind: 'refused', refusal: { words: SKATE_DOOR_WORDS.failed } };
  if (skate.state !== 'postable') {
    return { kind: 'refused', refusal: skateRefusal(skate) };
  }
  const lakeName = await lakeNameOf(convex, skate.waterBodyId);
  const blank = openPostSheet(
    'activity',
    { showPutIn: resolveShowPutInDefault(showPutInDefault) },
    now,
    () => crypto.randomUUID(),
  );
  const first = blank.reports[0];
  /* v8 ignore next -- `openPostSheet` always opens one Report. */
  if (first === undefined) return { kind: 'refused', refusal: { words: SKATE_DOOR_WORDS.failed } };
  const sheet = { ...withWatchSkate(blank, first.id, skate, lakeName), dirty: false };
  markSkateSheetOpened(convex, skate.activityId);
  return { kind: 'sheet', sheet };
}
