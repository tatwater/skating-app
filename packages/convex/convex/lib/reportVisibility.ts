/**
 * The shared report-read gate (D3/D13/D32). A report is viewable **iff its moderation status is
 * `visible`** — nothing else. Centralized so every surface that resolves report-derived data makes
 * the *same* decision — in particular a photo's serving URL must never outlive the viewer's access
 * to the report that references it (D42).
 *
 * ⚠️ **Phase 03 (2026-07-16, D3):** a **block NEVER hides a report** — an interpersonal block must
 * not pull a safety observation off the map/feed. So report reads gate on moderation alone; the
 * block set instead hides **comments** by a blocked author, hides **profiles** both ways, and
 * de-emphasizes the report line of somebody the viewer blocked themselves (a "Blocked" chip — a *display*
 * concern the read paths annotate, not a gate). `loadBlockSets` below is the single source of both sets.
 */

import {
  accidentForReaders,
  canViewReport,
  type HiddenPlaces,
  hiddenLaunchPlaces,
  isLeaving,
  type LatLng,
  photoSpotWithheld,
} from '@skating/core';
import type { LineString } from 'geojson';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { hasCapability } from './auth';
import { lakeOf, lessHiddenSpot } from './hiddenSpot';
import { type ResolvedPhoto, resolvePhotoUrls } from './photoAccess';
import { defaultSampleAnchor } from './sampling';

/** A viewer's two block sets. Only `byViewer` may ever be *shown*: nobody is told who blocked them. */
export interface BlockSets {
  /** Blocked either way (D32): what's left out of comments, counts, names and notices. */
  blocked: Set<string>;
  /** The ones they blocked themselves: who wears the "Blocked" chip (D719). */
  byViewer: Set<string>;
}

/** Both of a viewer's block sets. An unauthenticated viewer (`''`) has none. */
export async function loadBlockSets(
  ctx: QueryCtx,
  viewerId: Id<'profiles'> | '',
): Promise<BlockSets> {
  const blocked = new Set<string>();
  const byViewer = new Set<string>();
  if (viewerId === '') return { blocked, byViewer };
  // Users I blocked.
  const asBlocker = await ctx.db
    .query('blocks')
    .withIndex('by_blocker', (q) => q.eq('blockerId', viewerId))
    .collect();
  for (const b of asBlocker) {
    blocked.add(b.blockedId);
    byViewer.add(b.blockedId);
  }
  // Users who blocked me (bidirectional — a block hides both ways, D32).
  const asBlocked = await ctx.db
    .query('blocks')
    .withIndex('by_blocked', (q) => q.eq('blockedId', viewerId))
    .collect();
  for (const b of asBlocked) blocked.add(b.blockerId);
  return { blocked, byViewer };
}

/**
 * The set of author profile ids blocked from `viewerId`, unioned across **both** directions — I
 * blocked them OR they blocked me (D32). Feeds comment filtering, name lines and notices, where leaving
 * something out says nothing of why. Never for a chip or a word about a block ({@link loadBlockSets}).
 */
export const loadBlockedAuthorIds = async (
  ctx: QueryCtx,
  viewerId: Id<'profiles'> | '',
): Promise<Set<string>> => (await loadBlockSets(ctx, viewerId)).blocked;

/**
 * How much of a person a viewer may browse (D13, D32, D62) — the one rule behind a profile page and
 * anything else that lists one skater's history, such as the skater filter on Latest:
 *
 * - `hidden`: gone, or as good as. Deleted, leaving, or blocked in either direction.
 * - `private`: name and avatar, and nothing to browse.
 * - `full`: their history. Always, for your own.
 *
 * This is about the *person*. A block or a private profile never hides a *report* from the feed
 * (D3, D13); it stops the app assembling that person's reports into a list for you.
 */
export async function profileAccess(
  ctx: QueryCtx,
  target: Doc<'profiles'>,
  viewer: Pick<Doc<'profiles'>, '_id'> | null,
): Promise<'hidden' | 'private' | 'full'> {
  if (target.status === 'deleted') return 'hidden';
  if (viewer?._id === target._id) return 'full';
  if (isLeaving(target)) return 'hidden';
  if (viewer !== null && (await blockedEitherWay(ctx, viewer._id, target._id))) return 'hidden';
  return target.profileVisibility === 'private' ? 'private' : 'full';
}

/**
 * Whether either of two people blocked the other (a block hides both ways, D32): two point reads,
 * never either one's whole block list — a moderator many skaters have blocked costs the same.
 */
export async function blockedEitherWay(
  ctx: QueryCtx,
  a: Id<'profiles'>,
  b: Id<'profiles'>,
): Promise<boolean> {
  return (await hasBlocked(ctx, a, b)) || (await hasBlocked(ctx, b, a));
}

/** Whether `blockerId` blocked `blockedId`: one way, one point read. */
export async function hasBlocked(
  ctx: QueryCtx,
  blockerId: Id<'profiles'>,
  blockedId: Id<'profiles'>,
): Promise<boolean> {
  const row = await ctx.db
    .query('blocks')
    .withIndex('by_blocker_blocked', (q) => q.eq('blockerId', blockerId).eq('blockedId', blockedId))
    .first();
  return row !== null;
}

/**
 * Load a report only if the viewer may see it — moderation-`visible` **only** (D3/D13). Blocks never
 * hide a report, so this needs no viewer/block resolution: `reports.get` and `photos.getUrls` share
 * this one moderation gate.
 */
export async function getViewableReport(
  ctx: QueryCtx,
  reportId: Id<'reports'>,
): Promise<Doc<'reports'> | null> {
  const report = await ctx.db.get(reportId);
  if (report === null) return null;
  return canViewReport(report.moderationStatus) ? report : null;
}

/** Author, moderator or admin — the viewers who see a report's put-in regardless of the opt-out. */
export function canSeePutIn(
  viewer: Pick<Doc<'profiles'>, '_id' | 'role'> | null,
  report: Pick<Doc<'reports'>, 'authorId'>,
): boolean {
  return (
    (viewer !== null && viewer._id === report.authorId) ||
    viewer?.role === 'moderator' ||
    viewer?.role === 'admin'
  );
}

/**
 * The report as a viewer may see it: with `showPutIn === false` (Phase 04 decision #7), a non-author,
 * non-moderator gets the **body's** anchor point in place of the report's own `point`. The report row
 * is untouched — hide a marker, never scrub a location — but the served doc no longer carries the
 * launch, because every consumer of a served report (the detail drawer's camera, the profile's history
 * cards, a lake's report list) would otherwise fly straight to the spot the switch promised to keep
 * off the map. The coarse `place` label stays: it names a town, not a driveway.
 *
 * The substitute is `defaultSampleAnchor` — the same interior point every other "where is this
 * body" consumer uses, so a redacted report lands where the lake's own forecast does. A report whose
 * body is gone (a dangling ref) keeps its point: there is nothing to substitute, and the row is
 * unreachable from any surface anyway.
 *
 * A spot staff have hidden goes the same way, whatever its author chose (`lib/hiddenSpot`).
 */
export async function redactPutIn(
  ctx: QueryCtx,
  row: Doc<'reports'>,
  viewer: Pick<Doc<'profiles'>, '_id' | 'role'> | null,
  /** The report's body when the caller already holds it, so the substitute costs no second read. */
  loadedBody?: Doc<'waterBodies'> | null,
): Promise<Doc<'reports'>> {
  if (canSeePutIn(viewer, row)) return row;
  const report = await lessHiddenSpot(ctx, row, loadedBody);
  if (report.showPutIn !== false) return report;
  // The launch's id is its place to anyone who looks it up, and the lot says where as plainly. So does what
  // they wrote of a spot they placed: "the pull-off north of the bridge".
  const { putInId: _launch, parkingAreaId: _lot, gettingOnNote: _line, ...rest } = report;
  const body = loadedBody !== undefined ? loadedBody : await lakeOf(ctx, report.waterBodyId);
  if (body === null) return rest;
  // Only getting there: a thickness reading's `coord` stays, by founder call (D58 amendment, 2026-11-07).
  return { ...rest, point: defaultSampleAnchor(body) };
}

/**
 * **A report's photos as anyone may be handed them**: the one way out of the server for a report's
 * photos and where each was (D746). With `showPutIn === false`, everyone but the author and staff gets
 * a photo taken near the launch, the lot or either end of the track without its spot, unless its author
 * picked that spot on the map. With no launch or track known, a lot or none, that's every photo nobody
 * picked one for (D762). It comes as any photo that was never placed, so nothing says one was kept back.
 * A `null` viewer is someone who may see nothing more: a reader with no account, or an email.
 */
export async function servedReportPhotos(
  ctx: QueryCtx,
  report: Doc<'reports'>,
  viewer: Pick<Doc<'profiles'>, '_id' | 'role'> | null,
  /** The report's track when the caller already holds it, so its ends cost no second read. */
  loadedTrack?: Doc<'gpsActivities'> | null,
): Promise<ResolvedPhoto[]> {
  if (report.showPutIn !== false || canSeePutIn(viewer, report)) {
    return resolvePhotoUrls(ctx, report.photoIds, []);
  }
  const track =
    loadedTrack !== undefined
      ? loadedTrack
      : report.activityId !== undefined
        ? await ctx.db.get(report.activityId)
        : null;
  return resolvePhotoUrls(ctx, report.photoIds, await hiddenPlacesOf(ctx, report, track));
}

/** What a report names of where its author got on, its track in hand (`null`: it has none). */
async function placesNamed(
  ctx: QueryCtx,
  report: Doc<'reports'>,
  track: Doc<'gpsActivities'> | null,
): Promise<{ gotOn: LatLng[]; places: LatLng[]; gone: boolean }> {
  const launch = report.putInId !== undefined ? await ctx.db.get(report.putInId) : undefined;
  const lot =
    report.parkingAreaId !== undefined ? await ctx.db.get(report.parkingAreaId) : undefined;
  const path = track?.path?.type === 'LineString' ? (track.path as LineString) : undefined;
  const gotOn = hiddenLaunchPlaces(
    [report.pointPlaced === true ? report.point : undefined, launch?.coord],
    path,
  );
  const trackGone =
    report.source === 'activity' &&
    path === undefined &&
    (track === null || track.path !== undefined);
  return {
    gotOn,
    places: lot ? [...gotOn, lot.coord] : gotOn,
    gone: launch === null || lot === null || trackGone,
  };
}

/**
 * Where a report that hides its launch keeps its photos away from (D746), its track in hand (`null`: it
 * has none). Asked as the report is read, and once more as an account's deletion erases the track.
 *
 * The launch is measured from both where the report puts it and where the lake has it: a track's first
 * point can be a way along the shore from the launch it was matched to. A `point` nobody placed is the
 * lake's default, where nobody got on, so it isn't one. The lot they parked at says where as plainly.
 *
 * `unknown`, so that every photo is held back, when the report doesn't say where they got on (a lot is
 * where they parked, so by itself it isn't enough, D762), or something it names is gone: a launch or a lot
 * taken off the lake's list, or a track. A spot that was held back must not come out because of that. A
 * watch skate that was only ever kept without its points isn't a track gone: its row is here and has none,
 * and nothing takes a row's points off and leaves it. Once the photos were checked as the track was erased
 * (`trackPhotosChecked`), what's left was already shown, and stays so, even with only a lot left.
 */
export async function hiddenPlacesOf(
  ctx: QueryCtx,
  report: Doc<'reports'>,
  track: Doc<'gpsActivities'> | null,
): Promise<HiddenPlaces> {
  const { gotOn, places, gone } = await placesNamed(ctx, report, track);
  if (report.trackPhotosChecked === true) return places;
  return gone || gotOn.length === 0 ? 'unknown' : places;
}

/**
 * **An edit that leaves the launch hidden never gives a reader a photo's place they didn't have** (D762).
 * A photo near a place the report named before the edit, and no longer names, is marked as kept back
 * (`photos.keptBack`): only that it is, never near what. Its own place stays on it, so its author and staff
 * still have it, and everybody does once the launch is shown.
 *
 * With nothing named before, nothing is marked: saying where you got on is what lets a photo far from
 * there be shown. With something named that's gone, nobody can tell, so every photo is.
 *
 * A photo the edit takes off the report (in `before`'s list and not in `after`'s) is marked if its spot was
 * held back at all, so that added again it's as it was.
 */
export async function keepBackPhotos(
  ctx: MutationCtx,
  before: Doc<'reports'>,
  after: Doc<'reports'>,
): Promise<void> {
  if (before.showPutIn !== false) return;
  const mark = async (photoIds: Id<'photos'>[], held: (photo: Doc<'photos'>) => boolean) => {
    for (const photoId of photoIds) {
      const photo = await ctx.db.get(photoId);
      if (photo === null || photo.keptBack === true || !held(photo)) continue;
      await ctx.db.patch(photoId, { keptBack: true });
    }
  };
  const track = after.activityId !== undefined ? await ctx.db.get(after.activityId) : null;
  const dropped = before.photoIds.filter((id) => !after.photoIds.includes(id));
  if (dropped.length > 0) {
    const hidden = await hiddenPlacesOf(ctx, before, track);
    await mark(dropped, (photo) => photoSpotWithheld(photo, hidden));
  }
  if (after.showPutIn !== false) return;
  const covers = async (report: Doc<'reports'>): Promise<HiddenPlaces> => {
    const { places, gone } = await placesNamed(ctx, report, track);
    return gone ? 'unknown' : places;
  };
  const [was, is] = [await covers(before), await covers(after)];
  const same = (a: LatLng, b: LatLng) => a.lat === b.lat && a.lng === b.lng;
  // Most edits name what was named before, and read no photo.
  if (is === 'unknown' || (was !== 'unknown' && was.every((p) => is.some((q) => same(p, q)))))
    return;
  await mark(
    after.photoIds,
    (photo) => photoSpotWithheld(photo, was) && !photoSpotWithheld(photo, is),
  );
}

/**
 * **A report as anyone may be handed it**: every query that returns a report's row returns this, never
 * the row. On top of {@link redactPutIn}, how everyone is after an accident (D503) is for its author and
 * staff, so it leaves here for nobody else until a moderator shows it — and the stamps that say who was
 * told never do. Nor does what it said of hazards its author has answered on again, "it's gone" among it.
 * Nor that one it put up was moved and then taken off the map, which is its author's and staff's to know.
 */
export async function servedReport(
  ctx: QueryCtx,
  report: Doc<'reports'>,
  viewer: Doc<'profiles'> | null,
  loadedBody?: Doc<'waterBodies'> | null,
): Promise<Doc<'reports'>> {
  const shown = await redactPutIn(ctx, report, viewer, loadedBody);
  if (viewer?._id === report.authorId || hasCapability(viewer, 'content.read')) return shown;
  const {
    accident,
    accidentAlertedAt: _sent,
    accidentAlertedFor: _about,
    accidentAlertSkippedAt: _skipped,
    accidentStaffMailed: _mailed,
    accidentAddedAt: _added,
    answeredAgain: _again,
    movedThenTakenBack: _gone,
    hazardIdsLeftOut: _unticked,
    trackPhotosChecked: _checked,
    ...rest
  } = shown;
  return accident === undefined ? rest : { ...rest, accident: accidentForReaders(accident) };
}
