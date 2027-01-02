/**
 * The feed card and the feed's narrowing, shared by every surface that shows a Report as a card
 * (A10 §2.4 / §12): the Post feed (`posts.listFeed`), the offline read-cache
 * (`reports.recentCardsForBodies`), the recommended strip (`reports.recommended`) and the profile
 * history. One card builder so the surfaces can never drift, one narrowing so a Post and a Report
 * answer a filter the same way.
 */

import {
  asksLeftOut,
  bandForCoord,
  CARD_COUNT_CAP,
  canViewComment,
  clipPathEnds,
  type DriveTimeBands,
  deviceCredit,
  digestIsFresh,
  type FeedAuthor,
  type FeedCardData,
  type FeedFilters,
  type FilterableReport,
  type FilterFit,
  filterFitOf,
  filterGroupOf,
  filtersGroup,
  iceTypeKeys,
  isFavoriteReport,
  type LatLng,
  type LeftOutReport,
  type LngLat,
  lakeAxis,
  leftOutByThickness,
  leftOutItem,
  matchesFilters,
  matchWeatherFilter,
  normalizeUsername,
  notesExcerpt,
  type PostCardData,
  PUT_IN_CLIP_M,
  reportWhereSummary,
  type Season,
  type SilhouetteData,
  sanitizeFeedFilters,
  seasonOf,
  sectorOrigin,
  shownAudience,
  shownQuality,
  shownThickness,
  sightingsOf,
  silhouettePath,
  silhouetteRings,
  standingOf,
  surfaceTagKeys,
  thicknessForCard,
  thicknessSummaryOf,
  thinnestReading,
  viewerDriveTime,
  visiblePostReports,
  type WeatherDiscoveryFilter,
  withUsableRadius,
} from '@skating/core';
import type { Doc, Id } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';
import { subAreaDriveCoordFor } from '../subAreas';
import { loadFavorites, type ViewerFavorites } from '../waterBodyFavorites';
import { getCurrentProfile } from './auth';
import { publicAuthor } from './authorView';
import { spotHidden } from './hiddenSpot';
import { photoVisible } from './photoAccess';
import { type LaunchNamesRead, launchNameOf, launchNamesRead } from './putInNames';
import { type MarksCache, marksCache, rowMarks } from './reportMarks';
import { type BlockSets, canSeePutIn, loadBlockSets, profileAccess } from './reportVisibility';
import { bodyWeatherCell, subAreaWeatherCell } from './sampling';

/** A resolved survivor body's feed-relevant fields: display name + on-water centroid (for band calc). */
export interface BodyInfo {
  name: string;
  centroid: LatLng;
  /**
   * The body's standing (A07b). The global feed shows a report on a *dormant* body (a report there is
   * what brought it back, and the drawer explains the rest) but not on a *removed* one — a
   * landowner's own skate on a taken-down pond is theirs and the pond's, not the feed's. The
   * recommended strip, which *pushes*, wants `active` only.
   */
  standing: 'active' | 'dormant' | 'removed' | 'unlisted';
  /** The body's easiest known approach (A06d/D144) — drives the feed card's Hike-In chip. */
  accessKind?: string;
  /**
   * The body's `filter`-tier weather cell (A06h / D165), for the weather narrow. Absent for a
   * dangling ref. Read off the body doc the cache already loaded, so the narrow costs no extra read
   * beyond one digest per distinct cell on the page.
   */
  filterCellKey?: string;
  /** The parent's elevation, so a report's bay can be keyed the way the registry keyed it. */
  elevationM?: number;
  /**
   * The survivor doc itself, for what a *card* derives from it on demand (the silhouette). Held
   * rather than re-read: it is in memory for this query already. Absent for a dangling ref.
   */
  doc?: Doc<'waterBodies'>;
  /**
   * The outline at card scale and the wedge apex (A10 §12.3), once per body per page — filled by
   * `silhouetteBaseOf` the first time a card on this body asks, not here: the standing check, the
   * recommended scan and a Post's sibling list all resolve bodies through this cache and never draw
   * one, and simplifying a big outline and casting its sector rays is the one expensive thing in
   * it. `null` once asked and found unusable.
   */
  silhouette?: SilhouetteBase | null;
}

type SilhouetteBase = Pick<SilhouetteData, 'rings' | 'bbox' | 'origin'>;

/** Resolve a report's surviving water-body name + centroid, following `mergedIntoId` (D36); cached. */
export async function bodyInfoFor(
  ctx: QueryCtx,
  waterBodyId: Id<'waterBodies'>,
  cache: Map<string, BodyInfo>,
): Promise<BodyInfo> {
  const cached = cache.get(waterBodyId);
  if (cached !== undefined) return cached;
  let body = await ctx.db.get(waterBodyId);
  for (let hops = 0; body?.mergedIntoId !== undefined && hops < 8; hops++) {
    body = await ctx.db.get(body.mergedIntoId);
  }
  const info: BodyInfo = {
    name: body?.name ?? 'Unknown water body',
    standing: body ? standingOf(body).standing : 'unlisted',
    // A resolvable body always has a centroid; the fallback keeps the type total for a dangling ref.
    centroid: body?.centroid ?? { lat: 0, lng: 0 },
    // The Hike-In chip (A06d/D87). Free here — the body doc is already loaded and cached per query, so
    // a page of thirty reports over five lakes costs five reads either way.
    ...(body?.accessKind !== undefined ? { accessKind: body.accessKind } : {}),
    ...(body ? { filterCellKey: bodyWeatherCell(body, 'filter').key } : {}),
    ...(body?.elevationM !== undefined ? { elevationM: body.elevationM } : {}),
    ...(body ? { doc: body } : {}),
  };
  cache.set(waterBodyId, info);
  return info;
}

/** The per-body half of a card's silhouette, computed on first ask and memoized on the cache row. */
function silhouetteBaseOf(info: BodyInfo): SilhouetteBase | null {
  if (info.silhouette === undefined)
    info.silhouette = info.doc ? silhouetteBaseFor(info.doc) : null;
  return info.silhouette;
}

/**
 * The simplified rings, the bbox, the center. `null` for an outline that is not a
 * polygon — the schema's `polygon` is the broad GeoJSON union, and a card must never be the read
 * that fails the whole page over one odd row.
 */
function silhouetteBaseFor(body: Doc<'waterBodies'>): SilhouetteBase | null {
  if (body.polygon.type !== 'Polygon' && body.polygon.type !== 'MultiPolygon') return null;
  const geom = body.polygon as unknown as Parameters<typeof silhouetteRings>[0];
  const { rings, bbox } = silhouetteRings(geom);
  if (rings.length === 0) return null;
  // The parts of the lake a card shades come off its rings, where it's drawn: the full outline's are
  // too much work for every lake on a page of cards.
  const origin = sectorOrigin(geom as never, body.interiorPoint ?? undefined);
  return {
    rings,
    bbox,
    origin: origin ?? body.interiorPoint ?? body.centroid,
  };
}

/**
 * Resolve a report author's public attribution + cosmetic trust (D13/D50); cached per query. Carries the
 * `TrustAvatar` ring inputs — `profileImageUrl` + the derived `trustClass` (never the raw score) — so a
 * feed card can ring its author. `now` is the per-query clock threaded into the class derivation.
 */
async function authorFor(
  ctx: QueryCtx,
  authorId: Id<'profiles'>,
  cache: Map<string, FeedAuthor>,
  now: number,
): Promise<FeedAuthor> {
  const cached = cache.get(authorId);
  if (cached !== undefined) return cached;
  const author = publicAuthor(await ctx.db.get(authorId), now);
  cache.set(authorId, author);
  return author;
}

interface CardBay {
  name: string;
  ring: LngLat[] | null;
}

/** Per-query enrichment caches shared across a page of feed cards (body info + author attribution). */
export interface FeedCardCaches {
  bodyInfo: Map<string, BodyInfo>;
  authors: Map<string, FeedAuthor>;
  /** A named bay and its ring at card scale, per bay id; `null` caches a bay that is gone (A10 §12.3). */
  bays?: Map<string, CardBay | null>;
  /** The viewer, for the put-in rule (Phase 04 #7): author and moderators see it regardless. */
  viewer?: Doc<'profiles'> | null;
  /** A put-in's display name, per put-in id; `null` caches one that is gone or hidden (B03 §11). */
  putInNames?: Map<string, string | null>;
  /** The launches named so far, by lake. */
  launchNames?: LaunchNamesRead;
  /** Each lake and its clock, for what a report's author marked there that day (D655). */
  marks?: MarksCache;
}

/**
 * Does this report's lake satisfy the weather filter (A06h / D165, D166)?
 *
 * The report's own bay when it has one — a report from Malletts Bay is about Malletts Bay's cell,
 * which is not Champlain's — else the body's anchor cell, then one digest read per distinct cell on
 * the page. `undefined` when the cell has no digest: out of season, or a lake nobody has swept, and
 * `matchesFilters` treats that as not a match rather than as unknown-passes, because a weather
 * filter is a claim about the lake and a lake nobody checked cannot make it.
 */
async function weatherMatchedFor(
  ctx: QueryCtx,
  r: Doc<'reports'>,
  body: BodyInfo,
  filter: WeatherDiscoveryFilter,
  caches: { bayCells: Map<string, string | null>; digests: Map<string, boolean> },
): Promise<boolean | undefined> {
  let cellKey = body.filterCellKey;
  if (r.subAreaId !== undefined) {
    let bayCell = caches.bayCells.get(r.subAreaId);
    if (bayCell === undefined) {
      const bay = await ctx.db.get(r.subAreaId);
      bayCell =
        bay && bay.removedAt === undefined
          ? subAreaWeatherCell(bay, { elevationM: body.elevationM }, 'filter').key
          : null;
      caches.bayCells.set(r.subAreaId, bayCell);
    }
    if (bayCell !== null) cellKey = bayCell;
  }
  if (cellKey === undefined) return undefined;
  const cached = caches.digests.get(cellKey);
  if (cached !== undefined) return cached;
  const digest = await ctx.db
    .query('weatherCellDigests')
    .withIndex('by_key', (q) => q.eq('cellKey', cellKey))
    .first();
  // Fresh or nothing — a digest the sweep stopped updating in April must not narrow a July feed.
  const matched =
    digest !== null &&
    digestIsFresh(digest, Date.now()) &&
    matchWeatherFilter(digest, filter) !== null;
  caches.digests.set(cellKey, matched);
  return matched;
}

/** What a whole page may read of hazards, one allowance however its reports are used, with this lake in hand. */
function marksFor(caches: FeedCardCaches, r: Doc<'reports'>, body: BodyInfo): MarksCache {
  caches.marks ??= marksCache();
  caches.marks.lakes.set(r.waterBodyId, body.doc ?? null);
  return caches.marks;
}

/**
 * Shape one visible report into a `FeedCardData` — the single source of truth for the feed-card
 * payload, shared by the global `listFeed` and the offline-cache `recentCardsForBodies` so the two
 * can never drift. `blocked` de-emphasizes a blocked author but never hides the report (D3); a block
 * is not moderation.
 */
export async function toFeedCard(
  ctx: QueryCtx,
  r: Doc<'reports'>,
  caches: FeedCardCaches,
  sets: BlockSets & { favorites: ViewerFavorites },
  now: number,
): Promise<FeedCardData> {
  const body = await bodyInfoFor(ctx, r.waterBodyId, caches.bodyInfo);
  const marks = marksFor(caches, r, body);
  const found = shownThickness(r);
  const thickness = thicknessSummaryOf(found);
  const thicknessFound = thicknessForCard(found);
  const excerpt = notesExcerpt(r.notes);
  const audience = shownAudience(r);
  const quality = shownQuality(r);
  return {
    reportId: r._id,
    waterBodyId: r.waterBodyId,
    bodyName: body.name,
    // The bay name, when the lake has one (A02/D60) — `buildFeedCardView` composes it ahead of the
    // body and the town through `formatLocationLine`, so the card can't disagree with report detail.
    ...(r.subAreaName !== undefined ? { subAreaName: r.subAreaName } : {}),
    // The list form for a two-bay skate (A09) — the names travel with the report, so this costs no
    // read; `formatLocationLine` prefers the list when it is present.
    ...(r.subAreaNames !== undefined ? { subAreaNames: r.subAreaNames } : {}),
    ...(r.place !== undefined ? { place: r.place } : {}),
    skateEndTime: r.skateEndTime,
    ...(r.skateStartTime !== undefined ? { skateStartTime: r.skateStartTime } : {}),
    // The card wants the keys; the located shape is a §12.2 read enhancement, later.
    iceTypes: iceTypeKeys(r.iceTypes),
    surfaceTags: surfaceTagKeys(r.surfaceTags),
    ...(quality !== undefined ? { skateQuality: quality } : {}),
    // The A10 axes a reader needs at a glance (§12.1): how they saw it, who it is for, and what the
    // author saw rather than skated (D210). Absent means unstated, and the card says nothing.
    ...(audience !== undefined ? { suitability: audience } : {}),
    ...(r.observedFrom !== undefined ? { observedFrom: r.observedFrom } : {}),
    ...(r.sightings !== undefined ? { sightings: r.sightings } : {}),
    ...(r.movedSightings !== undefined ? { movedSightings: r.movedSightings } : {}),
    ...(r.editedAt !== undefined ? { edited: true as const } : {}),
    ...(r.conflicting === true ? { conflicting: true as const } : {}),
    photoThumbUrls: await thumbUrlsFor(ctx, r.photoIds),
    author: await authorFor(ctx, r.authorId, caches.authors, now),
    // Their own blocks alone: nobody is told that somebody blocked them (D719).
    blocked: sets.byViewer.has(r.authorId),
    // A lake favorite takes the whole lake; a bay favorite takes only the reports in the bay (A09).
    isFavorite: isFavoriteReport(sets.favorites, r),
    ...(body.accessKind !== undefined ? { accessKind: body.accessKind } : {}),
    ...(await silhouetteFieldFor(ctx, r, body, caches)),
    // After the silhouette, which has read the bay it shades.
    ...bayNamesFor(r, caches),
    // The B03 card (§11): the readings at a glance, the start of the notes, the two tallies and the
    // put-in's name. The excerpt is author content and rides only because the card does — a card is
    // only ever built for a visible report, the same gate the full report sits behind.
    ...(thickness ? { thickness } : {}),
    ...(thicknessFound.length > 0 ? { thicknessFound } : {}),
    // From the readings as stored, so a report from before the warning carries it too (D502).
    ...(await rowMarks(ctx, r, marks)),
    ...(excerpt ? { notesExcerpt: excerpt } : {}),
    ...(await cardCountsFor(ctx, r, caches.viewer?._id ?? '', sets.blocked)),
    ...(await putInNameFor(ctx, r, body, caches)),
  };
}

/**
 * The card's two tallies, each read up to `CARD_COUNT_CAP` (+1 to know there were more). Helpful
 * thumbs are a public count (`ratings.summaryForTarget` shows the same); comments count only what
 * this viewer's thread would show — moderation-visible and not a blocked author's (`canViewComment`).
 */
async function cardCountsFor(
  ctx: QueryCtx,
  r: Doc<'reports'>,
  viewerId: string,
  blocked: Set<string>,
): Promise<{
  helpfulCount: number;
  helpfulCountCapped?: true;
  commentCount: number;
  commentCountCapped?: true;
}> {
  const [ratings, comments] = await Promise.all([
    ctx.db
      .query('reportRatings')
      .withIndex('by_target', (q) => q.eq('targetType', 'report').eq('targetId', r._id))
      .take(CARD_COUNT_CAP + 1),
    ctx.db
      .query('comments')
      .withIndex('by_report', (q) => q.eq('reportId', r._id))
      .take(CARD_COUNT_CAP + 1),
  ]);
  const helpful = ratings.filter((x) => x.verdict === 'helpful').length;
  const visible = comments.filter((c) =>
    canViewComment(viewerId, c.authorId, c.moderationStatus, blocked),
  ).length;
  return {
    helpfulCount: Math.min(helpful, CARD_COUNT_CAP),
    ...(ratings.length > CARD_COUNT_CAP ? { helpfulCountCapped: true as const } : {}),
    commentCount: Math.min(visible, CARD_COUNT_CAP),
    ...(comments.length > CARD_COUNT_CAP ? { commentCountCapped: true as const } : {}),
  };
}

/**
 * `{ putInName }` when the report names a put-in the viewer may see: the same rule as the
 * silhouette's put-in (Phase 04 #7 — withheld from everyone but the author and moderators), and
 * never a launch a moderator hid. One read per distinct put-in on the page.
 */
async function putInNameFor(
  ctx: QueryCtx,
  r: Doc<'reports'>,
  body: BodyInfo,
  caches: FeedCardCaches,
): Promise<{ putInName?: string }> {
  if (r.putInId === undefined) return {};
  if (r.showPutIn === false && !canSeePutIn(caches.viewer ?? null, r)) return {};
  if (!caches.putInNames) caches.putInNames = new Map();
  let name = caches.putInNames.get(r.putInId);
  if (name === undefined) {
    caches.launchNames ??= launchNamesRead();
    const names = caches.launchNames;
    const putIn = await ctx.db.get(r.putInId);
    name =
      putIn && putIn.status === 'visible'
        ? ((await launchNameOf(ctx, putIn, body.doc?.interiorPoint, names)) ?? null)
        : null;
    caches.putInNames.set(r.putInId, name);
  }
  return name !== null ? { putInName: name } : {};
}

/** `{ silhouette }` when the body has a usable outline, else nothing — the card's optional field. */
async function silhouetteFieldFor(
  ctx: QueryCtx,
  r: Doc<'reports'>,
  body: BodyInfo,
  caches: FeedCardCaches,
): Promise<{ silhouette?: SilhouetteData }> {
  const base = silhouetteBaseOf(body);
  return base ? { silhouette: await silhouetteFor(ctx, r, base, caches) } : {};
}

/**
 * The per-report half of the silhouette (A10 §12.3): the put-in, when there is one and the viewer may see
 * it (Phase 04 #7 — the author and moderators always, everyone else unless withheld or hidden by staff), the
 * recorded skate with its ends trimmed when the put-in is withheld (D58, the same clip the map applies), the
 * chips' sector, and the named bay's ring. One activity read per report that has one; one bay read
 * per distinct bay on the page.
 */
async function silhouetteFor(
  ctx: QueryCtx,
  r: Doc<'reports'>,
  base: SilhouetteBase,
  caches: FeedCardCaches,
): Promise<SilhouetteData> {
  const viewer = caches.viewer ?? null;
  const privileged = canSeePutIn(viewer, r);
  const withheld = r.showPutIn === false && !privileged;
  const out: SilhouetteData = { ...base };
  // With none picked, `point` is the lake's own middle, where nobody got on.
  if (!withheld && r.pointPlaced === true && (privileged || !(await spotHidden(ctx, r))))
    out.putIn = r.point;
  if (r.activityId !== undefined) {
    const activity = await ctx.db.get(r.activityId);
    if (activity?.path?.type === 'LineString') {
      const line = activity.path as { type: 'LineString'; coordinates: number[][] };
      const path = withheld ? clipPathEnds(line, PUT_IN_CLIP_M) : line;
      if (path) {
        out.path = silhouettePath(path.coordinates, base.bbox);
        const credit = deviceCredit(activity.provider, activity.deviceModel);
        if (credit !== null) out.pathCredit = credit;
      }
    }
  }
  const where = reportWhereSummary(r);
  if (where.sector !== undefined) out.sector = where.sector;
  if (where.subAreaId !== undefined) {
    caches.bays ??= new Map();
    const bays = caches.bays;
    let shaded = bays.get(where.subAreaId);
    if (shaded === undefined) {
      const bayId = ctx.db.normalizeId('waterBodySubAreas', where.subAreaId);
      const bay = bayId ? await ctx.db.get(bayId) : null;
      shaded =
        bay && bay.removedAt === undefined
          ? { name: bay.name, ring: silhouetteRings(bay.polygon as never).rings[0] ?? null }
          : null;
      bays.set(where.subAreaId, shaded);
    }
    if (shaded?.ring) out.bayRing = shaded.ring;
  }
  return out;
}

/**
 * `{ bayNames }`: the bays its sightings name that are known without another read. That's the one the
 * silhouette has just shaded, so the card's words name what its map shades, and the report's own, stamped
 * on it with their names. Another is still "part of the lake" (`describeSightingPlace`).
 */
function bayNamesFor(
  r: Doc<'reports'>,
  caches: FeedCardCaches,
): { bayNames?: Record<string, string> } {
  const stamped = new Map<string, string | undefined>(
    (r.subAreaIds ?? []).map((id, i) => [id, r.subAreaNames?.[i]]),
  );
  if (r.subAreaId !== undefined) stamped.set(r.subAreaId, r.subAreaName);
  const shaded = reportWhereSummary(r).subAreaId;
  const names: Record<string, string> = {};
  for (const { where } of sightingsOf(r)) {
    const id = where?.subAreaId;
    if (id === undefined) continue;
    const read = id === shaded ? caches.bays?.get(id) : undefined;
    const name = read === undefined ? stamped.get(id) : read?.name;
    if (name !== undefined) names[id] = name;
  }
  return Object.keys(names).length > 0 ? { bayNames: names } : {};
}

/**
 * Resolve a report's photo **thumbnail** serving URLs for the feed carousel; missing files and photos
 * that aren't visible (`photoVisible`) skipped.
 */
async function thumbUrlsFor(
  ctx: QueryCtx,
  photoIds: Doc<'reports'>['photoIds'],
): Promise<string[]> {
  // Resolve every photo concurrently — a page of reports each carrying a few photos would otherwise
  // serialize into dozens of round-trips per `listFeed` call. Missing files resolve to null, dropped.
  const urls = await Promise.all(
    photoIds.map(async (photoId) => {
      const photo = await ctx.db.get(photoId);
      // A hidden or removed photo is no skater's to see (B01-5e, D222): no thumbnail, no slot.
      if (!photo || !photoVisible(photo)) return null;
      return ctx.storage.getUrl(photo.thumbStorageId as Id<'_storage'>);
    }),
  );
  return urls.filter((url): url is string => url !== null);
}

/**
 * Everything the feed knows about the viewer for one page: their blocks, their favorites, their
 * drive-time bands and home, the sanitized filters, the clock, and the per-page caches. Loaded once
 * per query and threaded through the narrowing and the card builder.
 */
export interface FeedViewer extends BlockSets {
  favorites: ViewerFavorites;
  bands: DriveTimeBands;
  /** Where drive time is measured from: the travel base while it's in force, else home. */
  home: LatLng | undefined;
  filters: FeedFilters;
  now: number;
  caches: FeedCardCaches;
  weatherCaches: { bayCells: Map<string, string | null>; digests: Map<string, boolean> };
  /** Kept as the page is read, when it was asked for: the reports the thickness alone kept out (D676). */
  leftOut?: LeftOutReport[];
  /** What a reading's bay is called, for the card that says where it was; `null` caches one that is gone. */
  bayNames: Map<string, string | null>;
  /** The bay's own drive-time coordinate (A09 kickoff call 2); `null` caches a bay that is gone. */
  bayCoords: Map<string, LatLng | null>;
}

export async function loadFeedViewer(ctx: QueryCtx, rawFilters: unknown): Promise<FeedViewer> {
  const viewer = await getCurrentProfile(ctx);
  const viewerId = viewer?._id ?? '';
  const [blocks, favorites] = await Promise.all([
    loadBlockSets(ctx, viewerId),
    loadFavorites(ctx, viewerId),
  ]);
  const now = Date.now();
  // Measured from the travel base while it's in force, else home (B03 §11) — `viewerDriveTime` is
  // the one place that rule lives.
  const { bands, origin } = viewerDriveTime(viewer, now);
  return {
    ...blocks,
    favorites,
    bands,
    home: origin,
    filters: withUsableRadius(sanitizeFeedFilters(rawFilters), origin),
    now,
    caches: { bodyInfo: new Map(), authors: new Map(), bays: new Map(), viewer },
    weatherCaches: { bayCells: new Map(), digests: new Map() },
    ...(asksLeftOut(rawFilters) ? { leftOut: [] } : {}),
    bayNames: new Map(),
    bayCoords: new Map(),
  };
}

/**
 * Does one visible Report survive the viewer's filters (Phase 04, additive; A06h weather; A09 bay
 * banding)? `matchesFilters` is include-unknown for optional attributes, distance is hard and
 * favorites are exempt; an empty `filters` matches everything. The body is passed in because the
 * caller has already resolved it for the standing check.
 */
export async function reportMatchesFeed(
  ctx: QueryCtx,
  r: Doc<'reports'>,
  body: BodyInfo,
  viewer: FeedViewer,
): Promise<boolean> {
  const isFavorite = isFavoriteReport(viewer.favorites, r);
  let coord: LatLng = body.centroid;
  if (r.subAreaId !== undefined) {
    let bayCoord = viewer.bayCoords.get(r.subAreaId);
    if (bayCoord === undefined) {
      bayCoord = await subAreaDriveCoordFor(ctx, r.subAreaId);
      viewer.bayCoords.set(r.subAreaId, bayCoord);
    }
    if (bayCoord !== null) coord = bayCoord;
  }
  const band = bandForCoord(coord, viewer.bands, viewer.home);
  // The weather narrow (D165): resolved here, applied inside `matchesFilters` with the rest.
  const weatherMatched =
    viewer.filters.weather === undefined
      ? undefined
      : await weatherMatchedFor(ctx, r, body, viewer.filters.weather, viewer.weatherCaches);
  const report = filterable(r);
  const context = {
    band,
    isFavorite,
    now: viewer.now,
    ...(weatherMatched !== undefined ? { weatherMatched } : {}),
  };
  if (matchesFilters(report, viewer.filters, context)) return true;
  if (viewer.leftOut && leftOutByThickness(report, viewer.filters, context)) {
    // Out of the same room as the page's cards: it has no card of its own (D655).
    const marks = marksFor(viewer.caches, r, body);
    const { thinIce, thinIceMarked, wentThrough } = await rowMarks(ctx, r, marks);
    viewer.leftOut.push({
      reportId: r._id,
      ...(r.suitability !== undefined ? { suitability: r.suitability } : {}),
      ...(thinIce ? { thinIce } : {}),
      ...(thinIceMarked ? { thinIceMarked } : {}),
      ...(wentThrough ? { wentThrough } : {}),
    });
  }
  return false;
}

/** A page's posts, and at its end what the thickness kept out of it, when it was asked and there's any. */
export const withLeftOut = (page: PostCardData[], { leftOut }: FeedViewer): PostCardData[] =>
  leftOut && leftOut.length > 0 ? [...page, leftOutItem(leftOut)] : page;

/** A Report as the filters read it. */
function filterable(r: Doc<'reports'>): FilterableReport {
  // A rating a card doesn't show (D703), or that it held them (D728), is none to a filter, nor to the heading it
  // goes under.
  const quality = shownQuality(r);
  const thickness = shownThickness(r);
  return {
    skateEndTime: r.skateEndTime,
    ...(quality !== undefined ? { skateQuality: quality } : {}),
    iceTypes: iceTypeKeys(r.iceTypes),
    surfaceTags: surfaceTagKeys(r.surfaceTags),
    ...(thickness !== undefined ? { iceThickness: thickness } : {}),
    ...(r.snow !== undefined ? { snow: r.snow } : {}),
    ...(sightingsOf(r).some((seen) => seen.type === 'snow_covered') ? { sawSnow: true } : {}),
  };
}

/**
 * Which of the list's headings a Report that passed the filters goes under (D675), and in the middle one
 * the two readings its card gives. Nothing when the filters ask for no detail. The thinnest's place is
 * sent in words alone: its bay's name is at most one read a report, and one per distinct bay on the page,
 * and how the lake lies comes off the outline the card already has.
 */
async function filterFitFor(
  ctx: QueryCtx,
  r: Doc<'reports'>,
  body: BodyInfo,
  viewer: FeedViewer,
): Promise<{ filterFit?: FilterFit }> {
  const { filters } = viewer;
  if (!filtersGroup(filters)) return {};
  const report = filterable(r);
  if (filterGroupOf(report, filters) !== 'someUnder')
    return { filterFit: filterFitOf(report, filters) };
  const bayNames: Record<string, string> = {};
  const id = thinnestReading(shownThickness(r)?.readings ?? [])?.where?.subAreaId;
  if (id !== undefined) {
    let name = viewer.bayNames.get(id);
    if (name === undefined) {
      const bayId = ctx.db.normalizeId('waterBodySubAreas', id);
      const bay = bayId ? await ctx.db.get(bayId) : null;
      name = bay && bay.removedAt === undefined ? bay.name : null;
      viewer.bayNames.set(id, name);
    }
    if (name !== null) bayNames[id] = name;
  }
  return {
    filterFit: filterFitOf(report, filters, {
      bayNames,
      axisDeg: lakeAxis(silhouetteBaseOf(body)),
    }),
  };
}

/**
 * Which season the feed serves when nobody asked for one: **this season, or the newest one that has a
 * Post in it** (D63, kickoff decision 3).
 *
 * Season-scoping the feed the way the lake list is scoped would empty the home screen on July 1 and
 * leave it empty until first ice — five months, not a July curiosity. The plain fix ("if the current
 * season is empty, show the previous one") is subtly wrong for a longer gap and needs a probe read to
 * decide. This is one read that answers both: the newest visible Post in the app. If it's from this
 * season, that's what we serve; if the app has been asleep since March, we serve March's season rather
 * than an empty one behind it.
 *
 * **Stable across a paginated scroll**, which is what makes this safe to compute per page: it depends
 * only on the newest Post in the app, not on the page being read. The one thing that changes it is
 * the *first* Post of a new season landing mid-scroll, which reactively re-answers the feed to the
 * live season — the correct outcome for the one moment a year it can happen.
 */
export async function servedFeedSeason(
  ctx: QueryCtx,
  current: Season,
  /** Narrow to one skater (B03 §11): this season, or the newest one *they* posted in. */
  authorId?: Id<'profiles'>,
): Promise<Season> {
  const newest =
    authorId === undefined
      ? await ctx.db
          .query('posts')
          .withIndex('by_moderation_and_latest_skate_end_time', (q) =>
            q.eq('moderationStatus', 'visible'),
          )
          .order('desc')
          .first()
      : await ctx.db
          .query('posts')
          .withIndex('by_author_latest_skate_end_time', (q) => q.eq('authorId', authorId))
          .order('desc')
          .filter((q) => q.eq(q.field('moderationStatus'), 'visible'))
          .first();
  if (!newest) return current;
  // Clamped to the current season because `SKATE_TIME_FUTURE_TOLERANCE_MS` allows an hour of overhang:
  // within an hour of July 1 the newest Post can legitimately be *next* season's, and serving a
  // season that hasn't started would hide everything anyone skated in the one that has.
  return Math.min(seasonOf(newest.latestSkateEndTime), current);
}

/**
 * The skater filter on Latest (B03 §11): whose Posts to list, by username. `undefined` means the
 * filter is off (absent or blank). `null` means it can't be honored, and is one answer for "no such
 * skater", "deleted", "blocked either way" and "private", so the filter can't tell those apart for
 * anyone. A list of one person's reports is their history, so it answers to the profile's rule
 * (`profileAccess`), not the feed's: the same Posts stay in the unfiltered feed either way (D3, D13).
 */
export async function resolveFeedSkater(
  ctx: QueryCtx,
  username: string | undefined,
  viewer: Doc<'profiles'> | null,
): Promise<Id<'profiles'> | null | undefined> {
  const handle = normalizeUsername(username ?? '');
  if (handle === '') return undefined;
  const target = await ctx.db
    .query('profiles')
    .withIndex('by_username', (q) => q.eq('username', handle))
    .unique();
  if (!target) return null;
  return (await profileAccess(ctx, target, viewer)) === 'full' ? target._id : null;
}

/**
 * One Post as the feed shows it, or `null` when the viewer would see nothing under the header: the
 * members a moderator hid are not shown and not counted (`visiblePostReports`); the members the
 * viewer's filters hid are not shown and *are* counted; a body a takedown removed (A07b) drops its
 * Report the way the report feed always did. Shared by the feed and the profile history.
 */
export async function toPostCard(
  ctx: QueryCtx,
  post: Doc<'posts'>,
  viewer: FeedViewer,
): Promise<PostCardData | null> {
  const members: Doc<'reports'>[] = [];
  for (const id of post.reportIds) {
    const member = await ctx.db.get(id);
    if (member) members.push(member);
  }
  const reports = [];
  let omittedCount = 0;
  for (const r of visiblePostReports(post, members)) {
    const body = await bodyInfoFor(ctx, r.waterBodyId, viewer.caches.bodyInfo);
    // A takedown reaches the feed (A07b) — see `BodyInfo.standing`.
    if (body.standing === 'removed') continue;
    if (!(await reportMatchesFeed(ctx, r, body, viewer))) {
      omittedCount++;
      continue;
    }
    const card = await toFeedCard(ctx, r, viewer.caches, viewer, viewer.now);
    reports.push({ ...card, ...(await filterFitFor(ctx, r, body, viewer)) });
  }
  const first = reports[0];
  if (!first) return null;
  return {
    postId: post._id,
    ...(post.title !== undefined ? { title: post.title } : {}),
    ...(post.body !== undefined ? { body: post.body } : {}),
    ...(post.editedAt !== undefined ? { edited: true as const } : {}),
    latestSkateEndTime: post.latestSkateEndTime,
    author: first.author,
    blocked: first.blocked,
    isFavorite: reports.some((r) => r.isFavorite === true),
    reports,
    omittedCount,
  };
}

/**
 * One Post by its name and its link alone (D705), for a page that couldn't be read even one Post long: its
 * words, its author, the first Report a reader may open, and whether there is another. No more is read, so nothing is
 * said of what they hold, warnings included; the card says it didn't load. The viewer's filters aren't
 * asked for the same reason. `null` where the Post would show nothing, as `toPostCard`.
 */
export async function toPlainPostCard(
  ctx: QueryCtx,
  post: Doc<'posts'>,
  viewer: FeedViewer,
): Promise<PostCardData | null> {
  let first: NonNullable<PostCardData['notLoaded']> | undefined;
  for (const id of post.reportIds) {
    const r = await ctx.db.get(id);
    if (!r || visiblePostReports(post, [r]).length === 0) continue;
    const body = await bodyInfoFor(ctx, r.waterBodyId, viewer.caches.bodyInfo);
    if (body.standing === 'removed') continue;
    if (first === undefined) first = { reportId: r._id, bodyName: body.name, others: false };
    else {
      first.others = true;
      break;
    }
  }
  return first === undefined
    ? null
    : {
        postId: post._id,
        ...(post.title !== undefined ? { title: post.title } : {}),
        ...(post.body !== undefined ? { body: post.body } : {}),
        ...(post.editedAt !== undefined ? { edited: true as const } : {}),
        latestSkateEndTime: post.latestSkateEndTime,
        author: await authorFor(ctx, post.authorId, viewer.caches.authors, viewer.now),
        blocked: viewer.byViewer.has(post.authorId),
        isFavorite: false,
        reports: [],
        omittedCount: 0,
        notLoaded: first,
      };
}
