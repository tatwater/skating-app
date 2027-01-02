/**
 * **Sharing a post to the skating groups** (B08 §8, §17; D446, D451, D459, D460, D461, D462): the one writer of
 * `groupShares`. The rules themselves (the window, the day's three, which groups, the words) are
 * core's (`groupShare.ts`, `shareMap.ts`); this file reads the database for them.
 *
 * - **Start** ({@link startShare}): the author only, allowed (not suspended, banned, barred from
 *   posting or switched off), on a post that has groups, with a slot left today. Stored `waiting`
 *   with `sendAfter` one window on; its send and its watch are scheduled by the caller.
 * - **Cancel** ({@link cancelShare}): while it waits and no send has claimed it.
 * - **Claim** ({@link claimShare}): the send's re-check, as a mutation. Stamps `claimedAt` (from then
 *   on a cancel is refused), checks everything again — the post and every report still there and
 *   visible, nothing in it under an open flag (a photo or hazard a moderator hid is left off, as the
 *   app leaves it), the author still allowed, a
 *   group still to send to — and reads the email's words and what each report's map shows from the
 *   post as it is now, so an edit made in the window goes out (the send draws the maps, off the
 *   mutation's clock: {@link ClaimedMap}). A check that fails fails the share.
 * - **Finish** ({@link finishShare}) and **the watch** ({@link watchShare}): support's pattern (a
 *   send that dies never leaves a share waiting for good; an answer that never came is
 *   `outcomeUnknown`, never sent again).
 * - **Deletion**: a share's maps go with a failed share (here), with their report
 *   (`erasure.eraseReport`, {@link dropReportMapsPage}), with the post (`erasure.erasePost`) and with the
 *   author's account (`accountDeletion`'s erase stage). A file storage won't delete stays pointed at.
 *
 * Nothing here logs an address, a name or a subject: outcomes only.
 */

import {
  accidentWithoutOutcome,
  CONVEX_NODE_ACTION_LIMIT_MS,
  canActNow,
  clipPathEnds,
  deviceCredit,
  formatPlaceLabel,
  GROUP_SHARE_WINDOW_MS,
  type GroupShareFailedWhy,
  groupShareCalls,
  groupShareDayOf,
  groupShareFacts,
  groupShareSubject,
  type HazardType,
  heldWords,
  holdsShareSlot,
  isMinor,
  isWatchMaker,
  type LngLat,
  MAY_HAVE_HAZARDS,
  MAY_HAVE_MORE_HAZARDS,
  PUT_IN_CLIP_M,
  representativePoint,
  type ShareMapCredit,
  type ShareMapInput,
  type ShareMapPhoto,
  seenOffIce,
  shareGroupsFor,
  shareMapFrame,
  shareMapSvg,
  sharerFirstName,
  shareStates,
  sharesLeftToday,
  type ThinIceWarning,
  thinIceOf,
  trackMiles,
} from '@skating/core';
import type { GroupPostInput, GroupPostSection } from '@skating/email';
import type { LineString, MultiPolygon, Polygon } from 'geojson';
import { internal } from '../_generated/api';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { ridgeGone } from './crossingTies';
import { isProduction } from './deployment';
import { type BodyInfo, bodyInfoFor } from './feedCards';
import { allGroups, groupMemberAddress } from './groupMail';
import { spotHidden } from './hiddenSpot';
import { lakeClock } from './lakeTimeZone';
import { OPEN_FLAG_STATUSES } from './openFlags';
import { photoNamesFile } from './photoFiles';
import { launchNameOf } from './putInNames';
import {
  MARKS_BYTES,
  type MarksCache,
  oneReportCache,
  reportMarks,
  thinIceMarkedIn,
} from './reportMarks';
import { servedReportPhotos } from './reportVisibility';
import { deleteStoredBlob } from './storageBlobs';
import { REPLY_SEND_ATTEMPTS, REPLY_WATCH_MS } from './supportThread';

/** How long after its send is due a share's watch looks at it (support's reply watch). */
export const GROUP_SHARE_WATCH_MS = REPLY_WATCH_MS;
/**
 * How long a claimed send may still answer: longer than `groupShareSend.send` can run — a
 * `"use node"` action, measured to stop at 25 minutes (core's `CONVEX_NODE_ACTION_LIMIT_MS`;
 * Convex's docs say 10) — and a minute's slack. Its own value, not support's: the runtimes differ.
 */
export const GROUP_SHARE_SEND_LIMIT_MS = CONVEX_NODE_ACTION_LIMIT_MS + 60 * 1000;
/** How many sends the watch schedules for a share no send claimed, before it gives up. */
export const GROUP_SHARE_SEND_ATTEMPTS = REPLY_SEND_ATTEMPTS;
/**
 * The most share rows one person starts in a day, canceled ones included: a cancel gives its slot
 * back (the founder's rule), so without this a share-and-cancel loop could write without end.
 */
export const GROUP_SHARE_ROWS_PER_DAY = 20;
/** The most thumbnails a section shows; the rest are counted. */
export const GROUP_SHARE_THUMBS = 3;

// ── Who may share ────────────────────────────────────────────────────────────────────────────────

/** Whether sharing is on for this deployment: `GROUP_MEMBER_EMAIL` holds one plausible address. */
export function sharingConfigured(): boolean {
  return groupMemberAddress() !== null;
}

/**
 * Whether `profile` may share at `now`: not on their way out, not locked out or suspended, not under
 * 18 (D41: a minor never broadcasts, as every other public surface refuses them), not barred from
 * posting reports, and their switch not turned off by staff (`canShareToGroups`, absent ⇒ on, as
 * every posting right is).
 */
export function mayShare(profile: Doc<'profiles'>, now: number): boolean {
  return (
    profile.deletionRequestedAt === undefined &&
    canActNow(profile, now) &&
    !isMinor(profile.dateOfBirth, now) &&
    profile.canPostReports !== false &&
    profile.canShareToGroups !== false
  );
}

/**
 * The address replies to a share go to, as stored: the confirmed group reply address, else the
 * sign-in address the profile mirrors. `null`: none known here (the send asks Clerk).
 */
export function replyAddressOf(profile: Doc<'profiles'>): string | null {
  const chosen = profile.groupReplyEmail?.trim();
  if (chosen) return chosen;
  const signIn = profile.email?.trim();
  return signIn ? signIn : null;
}

// ── The post's lakes and groups ──────────────────────────────────────────────────────────────────

/** When the skate started; a look has no start, only when it was seen (`seenOffIce`). */
const skateStart = (r: Doc<'reports'>): number | undefined =>
  seenOffIce(r.observedFrom) ? undefined : r.skateStartTime;
/** The skate order: when they got on (else off), then the report's own order. */
const skateOrder = (r: Doc<'reports'>): number => skateStart(r) ?? r.skateEndTime;

/** The post's reports that exist, in skate order. Never more than `POST_MAX_REPORTS` reads. */
export async function postReports(ctx: QueryCtx, post: Doc<'posts'>): Promise<Doc<'reports'>[]> {
  const reports: Doc<'reports'>[] = [];
  for (const id of post.reportIds) {
    const report = await ctx.db.get(id);
    if (report) reports.push(report);
  }
  return reports.sort((a, b) => skateOrder(a) - skateOrder(b));
}

/** Every state the lakes hold, following merges (D36). */
async function statesOf(
  ctx: QueryCtx,
  waterBodyIds: readonly Id<'waterBodies'>[],
  cache: Map<string, BodyInfo>,
): Promise<Set<string>> {
  const states = new Set<string>();
  for (const id of waterBodyIds) {
    const info = await bodyInfoFor(ctx, id, cache);
    for (const s of info.doc?.states ?? []) states.add(s);
  }
  return states;
}

/**
 * The groups lakes go to, and the states they cover, on this deployment (core's `shareGroupsFor`):
 * real groups only on an explicit `production`; every other deployment, one with no tier included,
 * shares to test groups only and never to a real group (B07 §2.3).
 */
export async function groupsForLakes(
  ctx: QueryCtx,
  waterBodyIds: readonly Id<'waterBodies'>[],
  cache: Map<string, BodyInfo> = new Map(),
): Promise<{ groups: Doc<'skatingGroups'>[]; states: string[] }> {
  const lakeStates = await statesOf(ctx, waterBodyIds, cache);
  const groups = shareGroupsFor(await allGroups(ctx), lakeStates, !isProduction());
  return { groups, states: shareStates(groups, lakeStates) };
}

// ── The day's three ──────────────────────────────────────────────────────────────────────────────

/** The author's share rows on `day`: how many hold a slot, and how many there are. Bounded. */
export async function sharesOn(
  ctx: QueryCtx,
  authorId: Id<'profiles'>,
  day: number,
): Promise<{ held: number; rows: number }> {
  const rows = await ctx.db
    .query('groupShares')
    .withIndex('by_author_day', (q) => q.eq('authorId', authorId).eq('day', day))
    .take(GROUP_SHARE_ROWS_PER_DAY + 1);
  return { held: rows.filter((r) => holdsShareSlot(r.status)).length, rows: rows.length };
}

/** How many shares are left on a day with these rows: none once the day's rows are all written. */
export function sharesLeftOf({ held, rows }: { held: number; rows: number }): number {
  return rows >= GROUP_SHARE_ROWS_PER_DAY ? 0 : sharesLeftToday(held);
}

/** How many shares `authorId` has left today. */
export async function sharesLeftFor(
  ctx: QueryCtx,
  authorId: Id<'profiles'>,
  now: number,
): Promise<number> {
  return sharesLeftOf(await sharesOn(ctx, authorId, groupShareDayOf(now)));
}

/** The post's newest share, or `null`. */
export async function latestShareOf(
  ctx: QueryCtx,
  postId: Id<'posts'>,
): Promise<Doc<'groupShares'> | null> {
  return await ctx.db
    .query('groupShares')
    .withIndex('by_post', (q) => q.eq('postId', postId))
    .order('desc')
    .first();
}

// ── Start and cancel ─────────────────────────────────────────────────────────────────────────────

/** Why a share couldn't start: each one is a toast's words (`SHARE_REFUSAL_WORDS`). */
export type ShareRefusal =
  | 'off'
  | 'notYours'
  | 'notAllowed'
  | 'notVisible'
  | 'noGroups'
  | 'dayFull'
  | 'already';

/** What the skater reads when a share can't start. */
export const SHARE_REFUSAL_WORDS: Record<ShareRefusal, string> = {
  off: 'Sharing to skating groups is off right now.',
  notYours: 'Only the person who posted it can share a post.',
  notAllowed: 'You can’t share to skating groups right now.',
  notVisible: 'This post can’t be shared.',
  noGroups: 'None of these lakes are in a skating group’s area.',
  dayFull: 'You’ve shared three posts today. You can share again tomorrow.',
  already: 'This post is already shared.',
};

export type ShareStart =
  | { kind: 'started'; shareId: Id<'groupShares'>; sendAfter: number }
  | { kind: 'refused'; why: ShareRefusal; message: string };

const refused = (why: ShareRefusal): ShareStart => ({
  kind: 'refused',
  why,
  message: SHARE_REFUSAL_WORDS[why],
});

/** Whether a post (and every report in it) is there and visible to everyone. */
function postVisible(post: Doc<'posts'>, reports: readonly Doc<'reports'>[]): boolean {
  if (post.authorDeletedAt !== undefined || post.moderationStatus !== 'visible') return false;
  if (reports.length !== post.reportIds.length || reports.length === 0) return false;
  return reports.every((r) => r.authorDeletedAt === undefined && r.moderationStatus === 'visible');
}

/**
 * **Start a share** of `post` by `profile` at `now`: the checks in the order a skater would want
 * to hear them, then the row, `waiting` until `sendAfter`. The caller schedules the send
 * (`groupShares.send` at `sendAfter`) and its watch — {@link scheduleShare}.
 */
export async function startShare(
  ctx: MutationCtx,
  profile: Doc<'profiles'>,
  post: Doc<'posts'>,
  now: number,
): Promise<ShareStart> {
  if (!sharingConfigured()) return refused('off');
  if (post.authorId !== profile._id) return refused('notYours');
  if (!mayShare(profile, now)) return refused('notAllowed');
  const reports = await postReports(ctx, post);
  if (!postVisible(post, reports)) return refused('notVisible');
  // What the claim would fail for (an open flag on the post or anything in it), refused up front.
  if (await underReview(ctx, post, reports)) return refused('notVisible');
  const { groups } = await groupsForLakes(
    ctx,
    reports.map((r) => r.waterBodyId),
  );
  if (groups.length === 0) return refused('noGroups');
  const latest = await latestShareOf(ctx, post._id);
  if (latest && holdsShareSlot(latest.status)) return refused('already');
  const day = groupShareDayOf(now);
  if (sharesLeftOf(await sharesOn(ctx, profile._id, day)) === 0) return refused('dayFull');
  const sendAfter = now + GROUP_SHARE_WINDOW_MS;
  const shareId = await ctx.db.insert('groupShares', {
    postId: post._id,
    authorId: profile._id,
    status: 'waiting',
    day,
    createdAt: now,
    sendAfter,
  });
  return { kind: 'started', shareId, sendAfter };
}

/**
 * **Cancel a share** while it waits: refused (`false`) once a send has claimed it, or when it is
 * no longer waiting. Gives its day's slot back.
 */
export async function cancelShare(
  ctx: MutationCtx,
  share: Doc<'groupShares'>,
  now: number,
): Promise<boolean> {
  if (share.status !== 'waiting' || share.claimedAt !== undefined) return false;
  await ctx.db.patch(share._id, { status: 'canceled', canceledAt: now });
  return true;
}

// ── The claim ────────────────────────────────────────────────────────────────────────────────────

/**
 * A report's map, as the claim read it: all but the lake's outline. The send reads the outline
 * (`groupShares.outline`) and draws it — core's `shareMapSvg`, in the Node action, off the claim's
 * clock: twenty big lakes' outlines are too much drawing for one mutation's second.
 */
export interface ClaimedMap {
  /** The lake whose outline frames it (merges followed). */
  waterBodyId: Id<'waterBodies'>;
  /** The skate, put-in, hazards, pins and sub-area, by the privacy rules. */
  input: Omit<ShareMapInput, 'outline'>;
  /** The map's words for a screen reader. */
  alt: string;
}

/** One report's section, before its map is drawn: the words, and what the map shows. */
export interface ClaimedSection extends Omit<GroupPostSection, 'map'> {
  reportId: Id<'reports'>;
  /** The map to draw, when the report has more to show than the lake's outline. */
  map?: ClaimedMap;
  /**
   * The facts with the hazards named, for when the map isn't drawn after all (the send's rasterize
   * or store failed): a hazard the map would have shown is never left out of the email.
   */
  factsWithoutMap?: GroupPostSection['facts'];
}

/** What the send needs, read in the claim's one transaction. */
export interface ShareClaim {
  claimedAt: number;
  /** The author, for the send log. */
  authorId: Id<'profiles'>;
  /** Where it goes: each group's posting address, with its id. */
  groups: Array<{ id: Id<'skatingGroups'>; address: string }>;
  /** The reply address as stored ({@link replyAddressOf}); `null`: ask Clerk. */
  replyTo: string | null;
  /** Whether `replyTo` is the confirmed group reply address (the send re-asks Clerk about it). */
  replyChosen: boolean;
  /** The sign-in address the profile mirrors, the fallback when the chosen one is gone. */
  signIn: string | null;
  clerkUserId: string;
  /** The skater's name, for "Pat Skater via Gli". */
  displayName: string;
  /** The email, all but the maps. */
  email: Omit<GroupPostInput, 'sections'> & { sections: ClaimedSection[] };
}

/** Whether `targetId` has an open flag (any reason): point reads on exact prefixes. */
async function hasOpenFlag(
  ctx: QueryCtx,
  targetType: Doc<'contentFlags'>['targetType'],
  targetId: string,
): Promise<boolean> {
  for (const status of OPEN_FLAG_STATUSES) {
    const flag = await ctx.db
      .query('contentFlags')
      .withIndex('by_target_status_reason', (q) =>
        q.eq('targetType', targetType).eq('targetId', targetId).eq('status', status),
      )
      .first();
    if (flag) return true;
  }
  return false;
}

/**
 * Whether the post, a report in it, or a photo or hazard the app still shows has an open flag: the
 * claim fails a share for it, so the start refuses it too. Point reads, bounded by the post's ten
 * reports and their own photos and hazards.
 */
async function underReview(
  ctx: QueryCtx,
  post: Doc<'posts'>,
  reports: readonly Doc<'reports'>[],
): Promise<boolean> {
  if (await hasOpenFlag(ctx, 'post', post._id)) return true;
  for (const report of reports) {
    if (await hasOpenFlag(ctx, 'report', report._id)) return true;
    for (const id of report.photoIds) {
      const photo = await ctx.db.get(id);
      if (photo?.moderationStatus === 'visible' && (await hasOpenFlag(ctx, 'photo', id)))
        return true;
    }
    for (const id of report.hazardIdsCreated) {
      const hazard = await ctx.db.get(id);
      if (
        hazard?.moderationStatus === 'visible' &&
        hazard.authorDeletedAt === undefined &&
        (await hasOpenFlag(ctx, 'hazard', id))
      ) {
        return true;
      }
    }
  }
  return false;
}

/** A hazard's one point on the map: a point as it is, a line's middle vertex, an area's inside. */
function hazardPoint(geometry: Doc<'hazards'>['geometry']): LngLat | null {
  const g = geometry as { type?: string; coordinates?: unknown };
  if (g.type === 'Point') {
    const [lng, lat] = g.coordinates as number[];
    return Number.isFinite(lng) && Number.isFinite(lat) ? [lng as number, lat as number] : null;
  }
  if (g.type === 'LineString') {
    const line = g.coordinates as number[][];
    const mid = line[Math.floor(line.length / 2)];
    return mid && Number.isFinite(mid[0]) && Number.isFinite(mid[1])
      ? [mid[0] as number, mid[1] as number]
      : null;
  }
  if (g.type === 'Polygon' || g.type === 'MultiPolygon') {
    try {
      const p = representativePoint(g as Polygon | MultiPolygon);
      return [p.lng, p.lat];
    } catch {
      return null;
    }
  }
  return null;
}

/** A sub-area's outer ring, when it is still listed. */
/**
 * The names of the bays a report's chips and readings are located in ("Black ice, north end of
 * Malletts Bay"), so the email says where each was, as the app does. Bounded by the report's own; a bay
 * since removed keeps no name and its chip reads without it.
 */
async function chipBayNames(
  ctx: QueryCtx,
  chips: readonly (string | { where?: { subAreaId?: string } })[],
): Promise<Record<string, string>> {
  const names: Record<string, string> = {};
  for (const chip of chips) {
    const id = typeof chip === 'string' ? undefined : chip.where?.subAreaId;
    if (id === undefined || id in names) continue;
    const normalized = ctx.db.normalizeId('waterBodySubAreas', id);
    const bay = normalized ? await ctx.db.get(normalized) : null;
    names[id] = bay && bay.removedAt === undefined ? bay.name : '';
  }
  for (const id of Object.keys(names)) if (names[id] === '') delete names[id];
  return names;
}

async function subAreaRing(
  ctx: QueryCtx,
  subAreaId: Id<'waterBodySubAreas'> | undefined,
): Promise<LngLat[] | null> {
  if (subAreaId === undefined) return null;
  const sub = await ctx.db.get(subAreaId);
  if (!sub || sub.removedAt !== undefined) return null;
  const g = sub.polygon as { type?: string; coordinates?: unknown };
  const ring =
    g.type === 'Polygon'
      ? (g.coordinates as number[][][])[0]
      : g.type === 'MultiPolygon'
        ? (g.coordinates as number[][][][])[0]?.[0]
        : undefined;
  return ring ? ring.map((p) => [p[0] as number, p[1] as number] as LngLat) : null;
}

/** The web app's base, for the email's links. */
const webBase = (): string => (process.env.WEB_APP_URL ?? '').replace(/\/+$/, '');

/** What one post's reports may read of their author's marks on the map, between them. */
export const postMarks = (): MarksCache => oneReportCache(MARKS_BYTES);

/**
 * The thin-ice warning a report's section carries (D502, D718): its readings', or a thin ice mark its author
 * put on that lake's map that day, by the report page's own rule. Where it has both, the reading is the one
 * told: it says more. No `warning` is none to give, and the email says nothing of it (D3). `unread`: not every
 * mark could be read and none of those that were is thin ice, which mustn't pass for none.
 */
export async function shareThinIce(
  ctx: QueryCtx,
  report: Doc<'reports'>,
  author: Doc<'profiles'>,
  marks: MarksCache,
): Promise<{ warning: ThinIceWarning | null; unread: boolean }> {
  const reading = thinIceOf(report.iceThickness);
  if (reading !== null) return { warning: reading, unread: false };
  const made = await reportMarks(ctx, report, marks);
  return thinIceMarkedIn(made)
    ? { warning: { markedBy: { name: sharerFirstName(author) } }, unread: false }
    : { warning: null, unread: made.cut };
}

/** Why a report's section can't go: the claim fails the share with it. */
type SectionRefusal = Extract<GroupShareFailedWhy, 'flagged'>;

/**
 * One report's section, read now: its words, its thumbnails and its map. The privacy rules are the
 * app's (Phase 04 #7, D58): the put-in only when the report shows it, the track's ends trimmed when
 * it doesn't, the put-in's name only when it shows and a moderator hasn't hidden the launch.
 */
async function sectionFor(
  ctx: MutationCtx,
  report: Doc<'reports'>,
  author: Doc<'profiles'>,
  now: number,
  cache: Map<string, BodyInfo>,
  marks: MarksCache,
): Promise<ClaimedSection | SectionRefusal> {
  if (await hasOpenFlag(ctx, 'report', report._id)) return 'flagged';
  const body = await bodyInfoFor(ctx, report.waterBodyId, cache);
  const shown = report.showPutIn !== false;
  // The report's own hazards, as the app shows them: one its author deleted, a moderator hid or that
  // has ended is left off; one under an open flag stops the share.
  const hazards: { at: LngLat; type: HazardType }[] = [];
  for (const id of report.hazardIdsCreated) {
    const hazard = await ctx.db.get(id);
    if (!hazard || hazard.authorDeletedAt !== undefined) continue;
    if (hazard.moderationStatus !== 'visible') continue;
    if (await hasOpenFlag(ctx, 'hazard', hazard._id)) return 'flagged';
    if (hazard.status !== 'active') continue;
    // A crossing whose ridge has come off the map isn't drawn without it (D546).
    if (await ridgeGone(ctx, hazard)) continue;
    const at = hazardPoint(hazard.geometry);
    if (at) hazards.push({ at, type: hazard.type });
  }
  // The photos, as the app shows them: one a moderator hid or removed (purged ones included) is left
  // off, as `resolvePhotoUrls` leaves it; one under an open flag stops the share.
  for (const id of report.photoIds) {
    const photo = await ctx.db.get(id);
    if (photo?.moderationStatus !== 'visible') continue;
    if (await hasOpenFlag(ctx, 'photo', photo._id)) return 'flagged';
  }
  const activity = report.activityId !== undefined ? await ctx.db.get(report.activityId) : null;
  // The email goes to everyone, so near a hidden launch a photo is listed with no pin (D746).
  const photos = (await servedReportPhotos(ctx, report, null, activity)).filter(
    (p) => p.thumbUrl !== null,
  );
  const pins: ShareMapPhoto[] = [];
  photos.forEach((p, i) => {
    if (p.placeOnMap && p.coord) pins.push({ at: [p.coord.lng, p.coord.lat], n: i + 1 });
  });
  let track: LngLat[] | null = null;
  // A watch maker's skate is credited while its track exists (B09 §6.2, §6.3): in the map's plate,
  // and on the byline.
  let credit: ShareMapCredit | null = null;
  if (activity?.path?.type === 'LineString') {
    const line = activity.path as unknown as LineString;
    const kept = shown ? line : clipPathEnds(line, PUT_IN_CLIP_M);
    if (kept) track = kept.coordinates.map((p) => [p[0] as number, p[1] as number] as LngLat);
    if (isWatchMaker(activity.provider)) {
      credit = {
        maker: activity.provider,
        ...(activity.deviceModel !== undefined ? { model: activity.deviceModel } : {}),
      };
    }
  }
  const creditWords = credit ? deviceCredit(credit.maker, credit.model) : null;
  const input: Omit<ShareMapInput, 'outline'> = {
    subArea: await subAreaRing(ctx, report.subAreaId),
    track,
    // A put-in only where the skater put one: a pinless report's point is the lake's default. Never one that
    // staff have hidden.
    putIn:
      shown && report.pointPlaced === true && !(await spotHidden(ctx, report, body.doc))
        ? [report.point.lng, report.point.lat]
        : null,
    hazards: hazards.map((h) => h.at),
    photos: pins,
    ...(credit !== null && track !== null ? { credit } : {}),
  };
  // Whether there's a map at all turns on the skate and the pins alone, never the outline.
  const drawn = shareMapFrame({ ...input, outline: null }) !== null;
  let putIn: string | undefined;
  if (shown && report.putInId !== undefined) {
    const site = await ctx.db.get(report.putInId);
    const name =
      site && site.status === 'visible'
        ? await launchNameOf(ctx, site, body.doc?.interiorPoint)
        : undefined;
    // Its town and state as the feed writes them; a place with no town adds nothing.
    const place = report.place?.town ? formatPlaceLabel(report.place) : null;
    if (name) putIn = place !== null ? `${name}, ${place}` : name;
  }
  const { warning: thinIce, unread } = await shareThinIce(ctx, report, author, marks);
  // The lake's own day, as its page tells it, and the first name the email's links use.
  const held = (report.iceThickness?.readings ?? []).some((r) => r.supportable !== undefined)
    ? heldWords(report, { author, timeZone: await lakeClock(ctx, body.doc ?? null), now })
    : undefined;
  const words = {
    ...(report.observedFrom !== undefined ? { observedFrom: report.observedFrom } : {}),
    ...(report.sightings !== undefined ? { sightings: report.sightings } : {}),
    ...(report.movedSightings !== undefined ? { movedSightings: report.movedSightings } : {}),
    iceTypes: report.iceTypes,
    surfaceTags: report.surfaceTags,
    ...(report.iceThickness !== undefined ? { iceThickness: report.iceThickness } : {}),
    ...(held !== undefined ? { held } : {}),
    ...(report.thinIceContext !== undefined ? { thinIceContext: report.thinIceContext } : {}),
    ...(report.snow !== undefined ? { snow: report.snow } : {}),
    ...(report.conditions !== undefined ? { conditions: report.conditions } : {}),
    ...(putIn !== undefined ? { putIn } : {}),
    ...(unread
      ? { hazardsUnread: hazards.length > 0 ? MAY_HAVE_MORE_HAZARDS : MAY_HAVE_HAZARDS }
      : {}),
  };
  const bays = await chipBayNames(ctx, [
    ...(report.sightings ?? []),
    ...report.iceTypes,
    ...report.surfaceTags,
    ...(report.iceThickness?.readings ?? []),
  ]);
  // Hazards the map can't show (there is no map) are named in the facts instead.
  const named =
    hazards.length > 0
      ? groupShareFacts({ ...words, hazardTypes: hazards.map((h) => h.type) }, bays)
      : null;
  const facts = !drawn && named !== null ? named : groupShareFacts(words, bays);
  const miles = track && drawn ? trackMiles(track) : null;
  const base = webBase();
  const bodyId = body.doc?._id ?? report.waterBodyId;
  const start = skateStart(report);
  const section: ClaimedSection = {
    reportId: report._id,
    lake: body.name,
    ...(report.subAreaName ? { subArea: report.subAreaName } : {}),
    ...(start !== undefined ? { start } : {}),
    end: report.skateEndTime,
    calls: groupShareCalls(report),
    ...(miles !== null ? { trackMiles: miles } : {}),
    hazards: drawn ? hazards.length : 0,
    photos: photos.length,
    exploreHref: `${base}/water/${bodyId}`,
    ...(report.notes?.trim() ? { notes: report.notes.trim() } : {}),
    thumbs: photos.slice(0, GROUP_SHARE_THUMBS).map((p, i) => ({
      src: p.thumbUrl as string,
      n: i + 1,
      alt: p.caption?.trim() || `Photo ${i + 1} on ${body.name}`,
    })),
    ...(photos.length > GROUP_SHARE_THUMBS ? { more: photos.length - GROUP_SHARE_THUMBS } : {}),
    facts,
    reportHref: `${base}/report/${report._id}`,
    ...(report.observedFrom !== undefined ? { observedFrom: report.observedFrom } : {}),
    ...(creditWords ? { credit: creditWords } : {}),
    ...(thinIce !== null ? { thinIce } : {}),
    // How anyone is stops here, shown on the report or not: nothing the email is built from says whether
    // they answered, and an email can't be taken back (D503).
    ...(report.accident !== undefined ? { accident: accidentWithoutOutcome(report.accident) } : {}),
  };
  if (drawn) {
    section.map = {
      waterBodyId: bodyId,
      input,
      alt: `Map of ${body.name}${track ? ' with the skate’s track' : ''}${track && creditWords ? `, recorded on a ${creditWords}` : ''}`,
    };
    if (named !== null) section.factsWithoutMap = named;
  }
  return section;
}

/** Fail a share at its claim: the slot goes back, nothing was sent. */
async function failAtClaim(
  ctx: MutationCtx,
  shareId: Id<'groupShares'>,
  why: GroupShareFailedWhy,
): Promise<null> {
  await ctx.db.patch(shareId, { status: 'failed', failedWhy: why });
  return null;
}

/**
 * **The send's claim**: a share still waiting and unclaimed is stamped `claimedAt`, re-checked, and
 * read into the email. `null`: canceled, gone, already claimed, or failed here (with its why).
 */
export async function claimShare(
  ctx: MutationCtx,
  shareId: Id<'groupShares'>,
  now: number,
): Promise<ShareClaim | null> {
  const share = await ctx.db.get(shareId);
  if (share?.status !== 'waiting' || share.claimedAt !== undefined) return null;
  await ctx.db.patch(shareId, { claimedAt: now });
  const post = await ctx.db.get(share.postId);
  if (!post) return await failAtClaim(ctx, shareId, 'gone');
  const reports = await postReports(ctx, post);
  if (
    post.authorDeletedAt !== undefined ||
    reports.length !== post.reportIds.length ||
    reports.length === 0 ||
    reports.some((r) => r.authorDeletedAt !== undefined)
  ) {
    return await failAtClaim(ctx, shareId, 'gone');
  }
  if (
    post.moderationStatus !== 'visible' ||
    reports.some((r) => r.moderationStatus !== 'visible')
  ) {
    return await failAtClaim(ctx, shareId, 'moderated');
  }
  if (await hasOpenFlag(ctx, 'post', post._id)) return await failAtClaim(ctx, shareId, 'flagged');
  const author = await ctx.db.get(share.authorId);
  if (!author || !mayShare(author, now)) return await failAtClaim(ctx, shareId, 'notAllowed');
  const member = groupMemberAddress();
  if (member === null) return await failAtClaim(ctx, shareId, 'unconfigured');
  const cache = new Map<string, BodyInfo>();
  const { groups } = await groupsForLakes(
    ctx,
    reports.map((r) => r.waterBodyId),
    cache,
  );
  if (groups.length === 0) return await failAtClaim(ctx, shareId, 'noGroups');
  const sections: ClaimedSection[] = [];
  const marks = postMarks();
  for (const report of reports) {
    const section = await sectionFor(ctx, report, author, now, cache, marks);
    if (typeof section === 'string') return await failAtClaim(ctx, shareId, section);
    sections.push(section);
  }
  const replyTo = replyAddressOf(author);
  const signIn = author.email?.trim() || null;
  const title = post.title?.trim();
  const body = post.body?.trim();
  return {
    claimedAt: now,
    authorId: share.authorId,
    groups: groups.map((g) => ({ id: g._id, address: g.address })),
    replyTo,
    replyChosen: replyTo !== null && replyTo === author.groupReplyEmail?.trim(),
    signIn,
    clerkUserId: author.clerkUserId,
    displayName: author.displayName,
    email: {
      subject: groupShareSubject(
        sections.map((s) => ({ name: s.lake, ...(s.subArea ? { subArea: s.subArea } : {}) })),
        title,
        sections.some((s) => s.accident !== undefined),
      ),
      author: author.displayName.trim() || 'A skater',
      first: sharerFirstName(author),
      ...(title ? { title } : {}),
      ...(body ? { body } : {}),
      timeZone: 'America/New_York',
      now,
      sections,
    },
  };
}

/** A lake's outline, for its map: `null` when it has no usable polygon. */
export async function outlineOf(
  ctx: QueryCtx,
  waterBodyId: Id<'waterBodies'>,
): Promise<Polygon | MultiPolygon | null> {
  const body = await ctx.db.get(waterBodyId);
  const polygon = body?.polygon;
  return polygon && (polygon.type === 'Polygon' || polygon.type === 'MultiPolygon')
    ? (polygon as unknown as Polygon | MultiPolygon)
    : null;
}

/** A report's map as an SVG document, with its lake's outline; `null` when there's nothing to draw. */
export function claimedMapSvg(
  map: ClaimedMap,
  outline: Polygon | MultiPolygon | null,
): string | null {
  const input: ShareMapInput = { ...map.input, outline };
  const frame = shareMapFrame(input);
  return frame === null ? null : shareMapSvg(input, frame);
}

/** Whether a send's answer for `claimedAt` may still land: the share is still that claim's. */
function claimStands(
  share: Doc<'groupShares'> | null,
  claimedAt: number,
): share is Doc<'groupShares'> {
  if (!share || share.claimedAt !== claimedAt) return false;
  return (
    share.status === 'waiting' ||
    (share.status === 'failed' && share.failedWhy === 'outcomeUnknown')
  );
}

type ShareMap = NonNullable<Doc<'groupShares'>['maps']>[number];

/**
 * **The one delete of a share's map files**: PNGs the send drew, never a photo's (the guards'
 * `photoDeleters` list says so). Every path that lets a map go comes through here. Answers the maps
 * whose file is still there (`deleteStoredBlob`'s failure): the caller keeps pointing at those, so
 * a later pass can delete them, and never drops its only pointer to a file.
 */
export async function deleteShareMapFiles<M extends { storageId: string }>(
  ctx: MutationCtx,
  maps: readonly M[],
): Promise<M[]> {
  const kept: M[] = [];
  for (const map of maps) {
    const failure = await deleteStoredBlob(ctx, map.storageId as Id<'_storage'>);
    if (failure !== null) kept.push(map);
  }
  if (kept.length > 0) console.warn(`group share: ${kept.length} map file(s) not deleted; kept`);
  return kept;
}

/** Delete a share's maps (all of them, or those `which` picks), keeping any whose file stayed. */
async function dropMaps(
  ctx: MutationCtx,
  share: Doc<'groupShares'>,
  which: (map: ShareMap) => boolean = () => true,
): Promise<number> {
  const maps = share.maps ?? [];
  const going = maps.filter(which);
  if (going.length === 0) return 0;
  const stayed = await deleteShareMapFiles(ctx, going);
  const left = [...maps.filter((m) => !which(m)), ...stayed];
  await ctx.db.patch(share._id, { maps: left.length > 0 ? left : undefined });
  return stayed.length;
}

/**
 * **Trying again to delete a map file** that storage refused: a minute after the first try, four
 * times longer each time, then every six hours for as long as storage refuses it — never given up,
 * so a map whose report is gone never stays served. From the {@link MAP_DELETE_LOUD_AFTER}th try
 * (about a day and a half) each try that fails is logged as an error, for an admin to look at.
 */
export const MAP_DELETE_LOUD_AFTER = 8;
export function mapDeleteDelayMs(attempt: number): number {
  return Math.min(60_000 * 4 ** attempt, 6 * 60 * 60 * 1000);
}

/**
 * **A share, gone** (the post's erase): its maps' files, then its row. `false` when a file stayed:
 * the row is kept, holding only those, for the erase's next pass.
 */
export async function deleteShare(ctx: MutationCtx, share: Doc<'groupShares'>): Promise<boolean> {
  const kept = await deleteShareMapFiles(ctx, share.maps ?? []);
  if (kept.length > 0) {
    await ctx.db.patch(share._id, { maps: kept });
    return false;
  }
  await ctx.db.delete(share._id);
  return true;
}

/**
 * **An erased report's maps** (`erasure.eraseReport`), a page of the post's shares at a time: every
 * share of its post drops the map drawn of it, so a report gone from the app is gone from the
 * email's picture too. A post's shares are usually few, but cancels and failures add rows over a
 * season, so the job pages through them all ({@link REPORT_MAP_SHARES} a page) rather than trust a
 * first page to hold them. Answers how many files storage refused on this page, and where to go on.
 */
export const REPORT_MAP_SHARES = 200;
export async function dropReportMapsPage(
  ctx: MutationCtx,
  postId: Id<'posts'>,
  reportId: Id<'reports'>,
  cursor: string | null,
): Promise<{ stayed: number; isDone: boolean; continueCursor: string }> {
  const page = await ctx.db
    .query('groupShares')
    .withIndex('by_post', (q) => q.eq('postId', postId))
    .paginate({ cursor, numItems: REPORT_MAP_SHARES });
  let stayed = 0;
  for (const share of page.page) {
    stayed += await dropMaps(ctx, share, (m) => m.reportId === reportId);
  }
  return { stayed, isDone: page.isDone, continueCursor: page.continueCursor };
}

/**
 * **Map files no share lists** (a map stored by a send whose share was gone by the attach, one the
 * send couldn't attach and couldn't delete, or a watch skate's invitation map storage refused):
 * deleted here, the ids that stayed returned for the caller to try again. The scheduled job's
 * arguments are their only pointer until then.
 *
 * An emailed map's address names its file, so its owner could hand it to a photo as an upload
 * between one try and the next: a file a photo names is that photo's now, left to it and let go
 * from the retries, asked on every try at the moment of the delete (`photoNamesFile`).
 */
export async function deleteOrphanMapFiles(
  ctx: MutationCtx,
  storageIds: readonly Id<'_storage'>[],
): Promise<Id<'_storage'>[]> {
  const stayed: Id<'_storage'>[] = [];
  for (const id of storageIds) {
    if (await photoNamesFile(ctx, id)) continue;
    if ((await deleteStoredBlob(ctx, id)) !== null) stayed.push(id);
  }
  return stayed;
}

/**
 * The send's maps, stored: kept on the share while its claim stands (so they go with the post);
 * deleted at once when it no longer does.
 */
export async function attachMaps(
  ctx: MutationCtx,
  shareId: Id<'groupShares'>,
  claimedAt: number,
  maps: Array<{ reportId: Id<'reports'>; storageId: Id<'_storage'> }>,
): Promise<boolean> {
  const share = await ctx.db.get(shareId);
  if (!claimStands(share, claimedAt) || share.status !== 'waiting') {
    // A file that stayed is kept on the share (it outlives this claim), so its erase still finds it.
    const kept = await deleteShareMapFiles(ctx, maps);
    if (share && kept.length > 0)
      await ctx.db.patch(shareId, { maps: [...(share.maps ?? []), ...kept] });
    else if (kept.length > 0)
      // No share left to list them on: the retry job's arguments hold them until they go.
      await ctx.scheduler.runAfter(mapDeleteDelayMs(0), internal.groupShares.deleteMapFiles, {
        storageIds: kept.map((m) => m.storageId),
        attempt: 1,
      });
    return false;
  }
  await ctx.db.patch(shareId, { maps: [...(share.maps ?? []), ...maps] });
  return true;
}

/** How a send ended: sent to some groups, or why not. */
export type ShareFinish =
  | { kind: 'sent'; groupIds: Id<'skatingGroups'>[]; replyTo: string }
  | { kind: 'failed'; why: GroupShareFailedWhy };

/**
 * **The send's answer**, for its claim only. `sent` records where it went and the reply address it
 * carried; a failure that surely sent nothing drops the maps, and `outcomeUnknown` keeps them (the
 * email may hold their addresses).
 */
export async function finishShare(
  ctx: MutationCtx,
  shareId: Id<'groupShares'>,
  claimedAt: number,
  finish: ShareFinish,
  now: number,
): Promise<void> {
  const share = await ctx.db.get(shareId);
  if (!claimStands(share, claimedAt)) return;
  if (finish.kind === 'sent') {
    await ctx.db.patch(shareId, {
      status: 'sent',
      sentAt: now,
      failedWhy: undefined,
      groupIds: finish.groupIds,
      replyTo: finish.replyTo,
    });
    return;
  }
  await ctx.db.patch(shareId, { status: 'failed', failedWhy: finish.why });
  if (finish.why !== 'outcomeUnknown') await dropMaps(ctx, share);
}

/** Let a claim go when the send learned nothing (a Clerk lookup that errored): the watch sends again. */
export async function releaseShare(
  ctx: MutationCtx,
  shareId: Id<'groupShares'>,
  claimedAt: number,
): Promise<void> {
  const share = await ctx.db.get(shareId);
  if (share?.status !== 'waiting' || share.claimedAt !== claimedAt) return;
  await dropMaps(ctx, share);
  await ctx.db.patch(shareId, { claimedAt: undefined });
}

/** What the watch decided: nothing, send again (and watch again), or look again at `at`. */
export type ShareWatch =
  | { kind: 'done' }
  | { kind: 'resend'; attempt: number }
  | { kind: 'later'; at: number };

/**
 * **A share's watch**: settled → done. Unclaimed → send again, up to the attempts, then `failed`
 * (`sendFailed`). Claimed with no answer → once older than an action can run, `failed`
 * (`outcomeUnknown`), never sent again; before then, look again when it would be.
 */
export async function watchShare(
  ctx: MutationCtx,
  shareId: Id<'groupShares'>,
  attempt: number,
  now: number,
): Promise<ShareWatch> {
  const share = await ctx.db.get(shareId);
  if (share?.status !== 'waiting') return { kind: 'done' };
  if (share.claimedAt === undefined) {
    if (attempt >= GROUP_SHARE_SEND_ATTEMPTS) {
      await ctx.db.patch(shareId, { status: 'failed', failedWhy: 'sendFailed' });
      return { kind: 'done' };
    }
    await ctx.db.patch(shareId, { attempts: (share.attempts ?? 0) + 1 });
    return { kind: 'resend', attempt: attempt + 1 };
  }
  const deadAt = share.claimedAt + GROUP_SHARE_SEND_LIMIT_MS;
  if (now < deadAt) return { kind: 'later', at: deadAt };
  // Keeps `claimedAt`, so a late answer from that claim still lands.
  await ctx.db.patch(shareId, { status: 'failed', failedWhy: 'outcomeUnknown' });
  return { kind: 'done' };
}

// ── What the app shows ───────────────────────────────────────────────────────────────────────────

/** The share as the author's post shows it (9.1–9.4). */
export interface ShareView {
  status: Doc<'groupShares'>['status'];
  sendAfter: number;
  sentAt?: number;
  /** Whether a cancel can still land: waiting, and no send has claimed it. */
  cancelable: boolean;
  /** The groups' names it went to (sent only). */
  groupNames?: string[];
  /** The reply address it went out with (sent only). */
  replyTo?: string;
  /** Failed with no answer from the mail service: it may have gone out after all. */
  unsure?: boolean;
}

/** The offer: which groups, which states, how many left, where replies go, and whether they may. */
export interface ShareOffer {
  groups: Array<{ id: Id<'skatingGroups'>; name: string }>;
  states: string[];
  left: number;
  replyTo: string | null;
  allowed: boolean;
}

/** The offer for `profile` on these lakes; `null` when sharing is off or no group takes them. */
export async function shareOfferFor(
  ctx: QueryCtx,
  profile: Doc<'profiles'>,
  waterBodyIds: readonly Id<'waterBodies'>[],
  now: number,
): Promise<ShareOffer | null> {
  if (!sharingConfigured()) return null;
  const { groups, states } = await groupsForLakes(ctx, waterBodyIds);
  if (groups.length === 0) return null;
  return {
    groups: groups.map((g) => ({ id: g._id, name: g.name })),
    states,
    left: await sharesLeftFor(ctx, profile._id, now),
    replyTo: replyAddressOf(profile),
    allowed: mayShare(profile, now),
  };
}

/** A share row as the app shows it. */
export async function shareViewOf(ctx: QueryCtx, share: Doc<'groupShares'>): Promise<ShareView> {
  const view: ShareView = {
    status: share.status,
    sendAfter: share.sendAfter,
    cancelable: share.status === 'waiting' && share.claimedAt === undefined,
  };
  if (share.sentAt !== undefined) view.sentAt = share.sentAt;
  if (share.status === 'sent' && share.replyTo !== undefined) view.replyTo = share.replyTo;
  if (share.status === 'failed' && share.failedWhy === 'outcomeUnknown') view.unsure = true;
  if (share.status === 'sent' && share.groupIds) {
    const names: string[] = [];
    for (const id of share.groupIds) {
      const group = await ctx.db.get(id);
      if (group) names.push(group.name);
    }
    view.groupNames = names;
  }
  return view;
}
