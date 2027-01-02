/**
 * Lake cams as a skater reads them (Phase B10): the cameras on a lake, and every mark for the map.
 *
 * Public, like a lake's landmarks: a public webcam is not personal data. Each answer is built through
 * core's rules for what a skater may see (`cameraShows`, `cameraMark`, `shownPlacement`), and names its
 * fields one by one, so a staff field, an owner's "no", an unchecked guess or a source's raw address is
 * never in it. Nothing here says anything about the ice (D3).
 */

import {
  type CameraFacing,
  type CameraKind,
  type CameraMark,
  type CameraShows,
  cameraLink,
  cameraMark,
  cameraShows,
  cameraStanding,
  type LatLng,
  LIMITS,
  limitRefusal,
  shownPlacement,
} from '@skating/core';
import { ConvexError, v } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import { mutation, type QueryCtx, query } from './_generated/server';
import { getCurrentProfile } from './lib/auth';
import { resolveSurvivor } from './lib/bodies';
import { heldDay, isServed } from './lib/lakeCams/day';
import { allCams, camsOfBody, factsOf, mayVisit, rightsOf, showsCams } from './lib/lakeCams/rows';
import { tryTakeLimit } from './lib/limits';
import { mapRowFor } from './lib/mapRows';

/** A camera on a lake's page. */
export interface LakeCamView {
  _id: Id<'lakeCams'>;
  waterBodyId: Id<'waterBodies'>;
  name: string;
  /** Where it stands, in words. */
  place: string | null;
  kind: CameraKind;
  ownerName: string | null;
  /** The credit line its terms ask for, shown with the picture. */
  credit: string | null;
  /** The owner's page. */
  pageUrl: string | null;
  /** Where it stands, once somebody vouches for it; `null` draws no mark. */
  pin: LatLng | null;
  /** Which way it looks, the same way; `null` with a pin is a mark without a wedge. */
  facing: CameraFacing | null;
  /** All it can ever show is its owner's page: its picture or video was taken down, or never allowed. */
  onlyALink: boolean;
  /** We look at it ourselves, so one that's off comes back by itself. */
  checked: boolean;
  /** What may be drawn. Aged on an open page with core's `cameraShowsNow`. */
  shows: Exclude<CameraShows, { as: 'hidden' }>;
}

export interface LakeCamList {
  cams: LakeCamView[];
  /** The server's clock when it answered: what core's `cameraClock` holds the page's to. */
  servedAt: number;
}

/** A camera on the map: never a picture, nor how old one is. */
export interface LakeCamMark {
  _id: Id<'lakeCams'>;
  waterBodyId: Id<'waterBodies'>;
  name: string;
  pin: LatLng;
  facing: CameraFacing | null;
  mark: Exclude<CameraMark, 'hidden'>;
}

/** What a skater may know of one camera, or `null`. */
async function viewOf(
  ctx: QueryCtx,
  camera: Doc<'lakeCams'>,
  now: number,
): Promise<LakeCamView | null> {
  const facts = await factsOf(ctx, camera, now);
  const shows = cameraShows(facts, now);
  if (shows.as === 'hidden' || camera.waterBodyId === undefined) return null;
  return {
    _id: camera._id,
    waterBodyId: camera.waterBodyId,
    name: camera.name,
    place: camera.place ?? null,
    kind: camera.source.kind,
    ownerName: camera.ownerName ?? null,
    credit: camera.credit ?? null,
    pageUrl: cameraLink(camera),
    ...shownPlacement(camera),
    onlyALink: cameraStanding(facts) === 'link',
    checked: mayVisit(camera),
    shows,
  };
}

/** The cameras on one lake by name, those that are off last. */
export const listForBody = query({
  args: { waterBodyId: v.id('waterBodies') },
  handler: async (ctx, { waterBodyId: requested }): Promise<LakeCamList> => {
    const servedAt = Date.now();
    const cams: LakeCamView[] = [];
    // An old link to a lake merged into another reads the one it's part of now. Only an id the map
    // doesn't know is worth reading the whole row for.
    const waterBodyId =
      (await mapRowFor(ctx, requested)) !== null
        ? requested
        : (await resolveSurvivor(ctx, requested))?._id;
    if (waterBodyId !== undefined && (await showsCams(ctx, waterBodyId))) {
      for (const camera of await camsOfBody(ctx, waterBodyId)) {
        const view = await viewOf(ctx, camera, servedAt);
        if (view !== null) cams.push(view);
      }
    }
    const off = (cam: LakeCamView) => (cam.shows.as === 'off' ? 1 : 0);
    cams.sort((a, b) => off(a) - off(b) || a.name.localeCompare(b.name));
    return { cams, servedAt };
  },
});

/**
 * Every camera with a mark, for the map (core's `groupBySpot` puts those on one spot together). It takes
 * nothing, so every map shares one answer: asked by viewport, each pan would read the whole table. That
 * table's cap bounds it. It never reads what a check found: a map left open re-runs when a camera goes
 * on or off, not with every new picture.
 */
export const listMarks = query({
  args: {},
  handler: async (ctx): Promise<LakeCamMark[]> => {
    const marks: LakeCamMark[] = [];
    for (const camera of await allCams(ctx)) {
      const { _id, waterBodyId, name } = camera;
      const { pin, facing } = shownPlacement(camera);
      if (pin === null || waterBodyId === undefined) continue;
      const mark = cameraMark(rightsOf(camera));
      if (mark !== 'hidden') marks.push({ _id, waterBodyId, name, pin, facing, mark });
    }
    // Each lake once, all asked together: a full table is hundreds of lakes.
    const lakes = [...new Set(marks.map((mark) => mark.waterBodyId))];
    const shown = await Promise.all(lakes.map((id) => showsCams(ctx, id)));
    const showing = new Set(lakes.filter((_, i) => shown[i]));
    return marks.filter((mark) => showing.has(mark.waterBodyId));
  },
});

/** An earlier picture there is to go back to. */
export interface EarlierPicture {
  _id: Id<'lakeCamDay'>;
  /** When it changed, as the newest one's time was said while it was up. */
  changedAt: number;
}

/** Whether skaters have a day back of this camera: a picture we may show, on a lake they see. */
async function hasADay(ctx: QueryCtx, camera: Doc<'lakeCams'> | null): Promise<boolean> {
  return (
    camera !== null &&
    camera.source.kind === 'still' &&
    camera.newestOnly !== true &&
    cameraStanding(rightsOf(camera)) === 'play' &&
    camera.waterBodyId !== undefined &&
    (await showsCams(ctx, camera.waterBodyId))
  );
}

/**
 * **The last day of one camera's pictures, by their times alone**, oldest first and without the newest.
 * Asked for the camera that's open and never with the lake's list, so a lake's page doesn't re-run for
 * it. Nothing for a signed-out caller. An open page drops each at 24 hours itself (core's
 * `earlierPictures`); one that's taken down leaves this answer at once, and the page with it.
 */
export const listEarlier = query({
  args: { cameraId: v.id('lakeCams') },
  handler: async (ctx, { cameraId }): Promise<EarlierPicture[]> => {
    if ((await getCurrentProfile(ctx)) === null) return [];
    if (!(await hasADay(ctx, await ctx.db.get(cameraId)))) return [];
    const now = Date.now();
    const held = await heldDay(ctx, cameraId, now);
    return held
      .filter((row) => isServed(row, now))
      .map(({ _id, changedAt }) => ({ _id, changedAt }));
  },
});

/**
 * **One earlier picture's address**, with the time that belongs to it, or `null` once it's gone. A
 * mutation for the limit alone: it's how many a person looks at, over all cameras, counted by the clock's
 * ten minutes as {@link countOpen}'s are, so nothing kept says which camera, which picture or when.
 */
export const openEarlier = mutation({
  args: { pictureId: v.id('lakeCamDay') },
  handler: async (ctx, { pictureId }): Promise<{ url: string; changedAt: number } | null> => {
    const profile = await getCurrentProfile(ctx);
    if (profile === null) return null;
    const row = await ctx.db.get(pictureId);
    const now = Date.now();
    if (row === null || !isServed(row, now)) return null;
    if (!(await hasADay(ctx, await ctx.db.get(row.cameraId)))) return null;
    const refusal = await tryTakeLimit(
      ctx,
      profile,
      'cameraEarlier',
      1,
      clockWindow('cameraEarlier', now),
    );
    if (refusal !== null) {
      // Worked out from the window's start, its words would always be the whole window's wait.
      throw new ConvexError(limitRefusal('cameraEarlier', refusal.retryAt, now));
    }
    const url = await ctx.storage.getUrl(row.fileId);
    return url === null ? null : { url, changedAt: row.changedAt };
  },
});

/** The start of the clock's window `now` is in: what a limit keeps in place of the moment. */
function clockWindow(action: 'cameraOpen' | 'cameraEarlier', now: number): number {
  const { windowMs } = LIMITS[action];
  return Math.floor(now / windowMs) * windowMs;
}

const DAY_MS = 86_400_000;

/**
 * One more open of a camera today (UTC). **A count, never who.** A person's opens are limited over all
 * cameras together, and nothing kept says which camera they were of:
 *
 * - The limit's row is their number of opens in this ten minutes of the clock, never the moment of one. So
 *   it's sixty in each ten minutes, and up to twice that across the turn from one to the next: a limit that
 *   rolls would need the moments.
 * - A camera's first open of the day makes its row, which carries its time. That one doesn't touch the
 *   limit, or the two rows would share a moment. It's one write a camera a day, whoever asks.
 *
 * Anything that can't be counted is let go without a word, since nobody is waiting on it.
 */
export const countOpen = mutation({
  args: { cameraId: v.id('lakeCams') },
  handler: async (ctx, { cameraId }): Promise<null> => {
    const profile = await getCurrentProfile(ctx);
    if (profile === null) return null;
    const camera = await ctx.db.get(cameraId);
    if (camera === null || cameraStanding(rightsOf(camera)) === 'hidden') return null;
    const now = Date.now();
    const day = Math.floor(now / DAY_MS) * DAY_MS;
    const today = await ctx.db
      .query('lakeCamOpens')
      .withIndex('by_camera_day', (q) => q.eq('cameraId', cameraId).eq('day', day))
      .unique();
    if (today === null) {
      await ctx.db.insert('lakeCamOpens', { cameraId, day, count: 1 });
      return null;
    }
    const window = clockWindow('cameraOpen', now);
    if ((await tryTakeLimit(ctx, profile, 'cameraOpen', 1, window)) !== null) return null;
    await ctx.db.patch(today._id, { count: today.count + 1 });
    return null;
  },
});
