/**
 * Report functions (the core read/write loop, D3/D13/D22–D25/D41).
 *
 * The validation + normalization contract lives in `@skating/core` `validateReportInput` and is
 * **re-enforced here** at the trust boundary (D37) — the client runs the same check before submit,
 * but the server never trusts it. **All reports are public (D13)** — there is no visibility field;
 * minors can't post at all (D41). Reads gate on **moderation only** — a block never hides a report
 * (D3, safety-first); the block set instead annotates a blocked author's line (a Phase-03 "Blocked"
 * chip, Workstream 2/C) and hides comments/profiles, never a report.
 */

import {
  type Accident,
  type AccidentInput,
  accidentInputOf,
  accidentToStore,
  type ChipInput,
  capsHeldBy,
  drawnHazardOf,
  type FeedCardData,
  type IceType,
  iceTypeKeys,
  isFormRoundTripOf,
  locatedNamedSpots,
  locatedParts,
  locatedSubAreaIds,
  memberSubAreaIds,
  namedSpotsAreSamePlace,
  noteIsOfSpot,
  RECOMMENDED_MIN_PHOTOS,
  RECOMMENDED_RECENCY_HOURS,
  type RecommendableReport,
  reportErrorWords,
  reportPhotosRefusal,
  resolveSeason,
  type Season,
  type Sighting,
  type SurfaceTag,
  sameLine,
  seasonEndMs,
  seasonOf,
  seasonStartMs,
  seasonsBetween,
  seenOffIce,
  selectRecommended,
  sightingKey,
  type TrustClass,
  toLocatedChip,
  validateAccident,
  validateReportInput,
  weatherHourOf,
  withoutSpotLine,
} from '@skating/core';
import { type PaginationResult, paginationOptsValidator } from 'convex/server';
import { ConvexError, type ObjectType, v } from 'convex/values';
import type { MultiPolygon, Polygon } from 'geojson';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { internalMutation, mutation, type QueryCtx, query } from './_generated/server';
import { resolvePlaceForCoord } from './adminAreas';
import { attachHazardsOnEdit, HAZARD_MAX_PER_REPORT } from './hazards';
import { noteAccident, noteTurnedGrave } from './lib/accidentAlerts';
import { promotedAccidents, syncAccidentNotice } from './lib/accidentNotices';
import { getCurrentProfile, hasCapability, requireContributor, requireProfile } from './lib/auth';
import { resolveSurvivor } from './lib/bodies';
import { recomputeBodySummary } from './lib/bodySummary';
import {
  type BodyInfo,
  bodyInfoFor,
  type FeedCardCaches,
  loadFeedViewer,
  toFeedCard,
} from './lib/feedCards';
import { followAnswers } from './lib/hazardVotes';
import { fileLandmarkProposals } from './lib/landmarkProposals';
import { resolveLocatedLandmarks } from './lib/landmarkRows';
import { tryTakeLimit } from './lib/limits';
import { isListed } from './lib/listing';
import { lotOfBody } from './lib/lots';
import {
  assertOwnedPhotos,
  photoVisible,
  shownPhotoIds,
  syncReportPhotoLinks,
} from './lib/photoAccess';
import { keepAndWithdrawHeld } from './lib/photoWithdraw';
import { refreshPostLatestSkateEnd, refreshPostSearchText, syncPostPhotos } from './lib/postSync';
import {
  accessNoteOf,
  alertsOfReport,
  followReportAccess,
  gotOnByHand,
  reportAccessArgs,
} from './lib/reportAccess';
import { marksCache, type RowMarks, rowMarks } from './lib/reportMarks';
import { followReport } from './lib/reportPins';
import { syncReportSubAreas } from './lib/reportSubAreas';
import {
  getViewableReport,
  keepBackPhotos,
  loadBlockSets,
  servedReport,
} from './lib/reportVisibility';
import {
  assertLocatedSubAreas,
  assertPutInOfBody,
  createPost,
  editPostWords,
  inlineReportArgs,
  placedPutIn,
  postWordsArgs,
  reportContent,
  toReportInput,
} from './lib/reportWrite';
import { trustClassFor } from './lib/reputation';
import { recordRevision, reportSnapshotOf } from './lib/revisions';
import {
  addedSightings,
  deriveSightingHazards,
  reportPinsUp,
  takeBackSightingPins,
} from './lib/sightingHazards';
import { NO_PAGE, signedOut } from './lib/signedIn';
import { recordTextLength } from './lib/textLengths';
import { authorRemoveReport } from './moderation';
import { resolveReportSubAreas, stampCandidates } from './subAreas';
import { loadFavorites, type ViewerFavorites } from './waterBodyFavorites';

/**
 * Create a report — as the one-Report Post it always is now (A10 / D186). The pre-sheet forms on
 * both surfaces and the queue's pre-A10 drafts call this; the sheet calls `posts.create` with its
 * Reports inline. Same path, same rules (`lib/reportWrite.ts`): the Post-level key and the
 * Report's key are the one key this caller has, and the return stays the report id.
 */
export const create = mutation({
  args: inlineReportArgs,
  handler: async (ctx, args) => {
    // The pre-A10-2 replay rule, kept for the Reports that predate it (Phase 02a §6.2 / D30): a
    // Report written before every create went through a Post carries its key on the *row* and none
    // on the Post the backfill gave it, so `createPost`'s Post-key lookup misses and the per-Report
    // check would refuse the retry as a second Post claiming the Report — a lost-ack flush from
    // before the deploy would park for ever instead of returning the Report it already made.
    // Author-scoped like every other short-circuit; a stranger's key is still a conflict, below.
    if (args.idempotencyKey !== undefined) {
      const profile = await requireContributor(ctx);
      const existing = await ctx.db
        .query('reports')
        .withIndex('by_idempotency_key', (q) => q.eq('idempotencyKey', args.idempotencyKey))
        .unique();
      if (existing && existing.authorId === profile._id) return existing._id;
    }
    const { reportIds } = await createPost(ctx, {
      ...(args.idempotencyKey !== undefined ? { idempotencyKey: args.idempotencyKey } : {}),
      reports: [args],
    });
    const reportId = reportIds[0];
    if (reportId === undefined) throw new Error('createPost returned no report');
    return reportId;
  },
});

/** The arguments the two body lists share (`listByWaterBody`, `listCardsByWaterBody`). */
const listByWaterBodyArgs = {
  waterBodyId: v.id('waterBodies'),
  /**
   * Narrow to one named bay (A02 / D60) — the lake page's sub-area filter.
   *
   * Served by `by_sub_area_moderation_and_skate_end_time`, the same index the bounty gate uses, so
   * this is a *narrower* read rather than the same read with rows dropped after: on Champlain,
   * paginating the whole lake and filtering to Malletts Bay in JS would hand back short pages (or
   * empty ones) while still paying for every report on 200 km of ice. The moderation gate stays
   * inside the index for the reason its body-scoped sibling documents.
   */
  subAreaId: v.optional(v.id('waterBodySubAreas')),
  /**
   * Which season to list (D63) — the calendar year it starts in, `2024` being `'24/'25`. Absent ⇒
   * **this** season, which is the map's and the list's only default state.
   *
   * Bounded on **both** sides even for the current season. `SKATE_TIME_FUTURE_TOLERANCE_MS` lets a
   * report be filed up to an hour ahead, so within an hour of the boundary a report can legitimately
   * carry next season's `skateEndTime` — and it belongs to next season, by the only definition of
   * season there is. A lower-bound-only range would show it in June.
   */
  season: v.optional(v.number()),
  paginationOpts: paginationOptsValidator,
};

/**
 * A water body's report feed — newest **skate-end time** first (D28), **paginated** for infinite
 * scroll so a popular lake's history never `.collect()`s an unbounded set. All reports are public
 * (D13) and a block never hides a report (D3), so the filter is moderation-only (excludes
 * hidden/removed, D32) — applied *in* the index (`moderationStatus: 'visible'`) so a page is never
 * emptied by the gate. The blocked-author "Blocked"-chip annotation is layered on in the client.
 *
 * **Scoped to one season (D63/A05a), defaulting to this one.** The bound rides the index's own range
 * field, so this is a *narrower* read than it used to be rather than the same read with rows dropped —
 * seasonal visibility costs nothing and refunds something. Hiding is not unreachability: a report from
 * a past season still resolves by permalink through `get`, labeled with the season it belongs to.
 */
export const listByWaterBody = query({
  args: listByWaterBodyArgs,
  handler: async (ctx, args) => {
    if (await signedOut(ctx)) return NO_PAGE;
    const viewer = await getCurrentProfile(ctx);
    const result = await pageBodyReports(ctx, args);
    const marks = marksCache();
    // Served docs honor the put-in opt-out and keep an accident's staff answer back (`servedReport`);
    // the rows themselves are untouched.
    const served = await Promise.all(result.page.map((r) => servedReport(ctx, r, viewer)));
    // What each author marked comes beside them, as a card has it (D657). The phone's list is this one.
    const page: ((typeof served)[number] & RowMarks)[] = [];
    for (const [i, r] of result.page.entries()) {
      page.push({ ...(served[i] as (typeof served)[number]), ...(await rowMarks(ctx, r, marks)) });
    }
    return { ...result, page };
  },
});

/**
 * The same page as `listByWaterBody` — same season, same bay narrowing, same moderation gate —
 * as **cards** (B03 §11): each report through `toFeedCard`, the builder `toPostCard` and every other
 * card surface share, so the lake's list carries the thickness summary, the notes excerpt, the
 * tallies, the put-in name and the silhouette with every visibility rule those already honor (the
 * put-in opt-out, the blocked-author flag). Per report rather than per Post: a Post can span lakes,
 * and a lake's list is that lake's reports. Each says its post's title, the same one on each lake of a
 * post over several (D607), and never the post's story.
 *
 * Beside `listByWaterBody` rather than replacing it: installed mobile builds read the raw documents
 * from that one, and a deployed function's shape is a contract with every APK in the field.
 */
export const listCardsByWaterBody = query({
  args: listByWaterBodyArgs,
  handler: async (ctx, args) => {
    if (await signedOut(ctx)) return NO_PAGE;
    const result = await pageBodyReports(ctx, args);
    const viewer = await loadFeedViewer(ctx, undefined);
    const page: FeedCardData[] = [];
    // One post's reports of the lake (a morning and an afternoon) are one read.
    const titles = new Map<Id<'posts'>, string | undefined>();
    for (const r of result.page) {
      const card = await toFeedCard(ctx, r, viewer.caches, viewer, viewer.now);
      if (r.postId !== undefined && !titles.has(r.postId)) {
        titles.set(r.postId, postTitleOf(await ctx.db.get(r.postId)));
      }
      const postTitle = r.postId === undefined ? undefined : titles.get(r.postId);
      page.push({ ...card, ...(postTitle !== undefined ? { postTitle } : {}) });
    }
    return { ...result, page };
  },
});

/** A post's title for the cards of its reports, and none from one that is hidden or withdrawn (D607). */
function postTitleOf(post: Doc<'posts'> | null): string | undefined {
  if (post === null || post.moderationStatus !== 'visible') return undefined;
  return post.authorDeletedAt === undefined ? post.title : undefined;
}

/** One page of a body's (or bay's) visible reports for a season — the read both lists share. */
async function pageBodyReports(
  ctx: QueryCtx,
  { waterBodyId, subAreaId, season, paginationOpts }: ObjectType<typeof listByWaterBodyArgs>,
): Promise<PaginationResult<Doc<'reports'>>> {
  // `v.number()` admits `NaN` and `1e15`; both become index bounds that match nothing, so an empty
  // lake would be the answer to a malformed question. `resolveSeason` lands those on the same
  // default as no argument at all.
  const target: Season = resolveSeason(season, seasonOf(Date.now()));
  const from = seasonStartMs(target);
  const to = seasonEndMs(target);
  if (subAreaId !== undefined) {
    // The bay index is keyed by sub-area alone, so `waterBodyId` contributes nothing to that read —
    // which is exactly what makes an unvalidated pair a cross-lake leak: ask for Lake Morey while
    // naming a Champlain bay and the page hands back Champlain's reports under Morey's header. Both
    // clients only offer bays that came from `listForBody` for the body on screen, but that's a UI
    // courtesy, not an authority (§7c) — the pairing is decided here.
    //
    // Checked against the **survivor** (D36): a merge repoints the loser's bays onto the survivor
    // (`repointSubAreasOnMerge`), so a link still naming the merged-away body is a legitimate pair
    // and shouldn't 400 someone's bookmark.
    //
    // A *delisted* bay is deliberately still filterable, unlike `bounties.create`, which rejects
    // one: a bounty on an invisible bay is unfulfillable, whereas a bay's reports are the lake's
    // reports either way — nothing is exposed by narrowing to them, and erroring a feed mid-scroll
    // because a moderator delisted the bay is worse than serving it until the client's own bay list
    // catches up and drops the filter.
    const survivor = await resolveSurvivor(ctx, waterBodyId);
    const subArea = await ctx.db.get(subAreaId);
    if (!survivor || !subArea || subArea.waterBodyId !== survivor._id) {
      throw new ConvexError('That sub-area is not on this water body');
    }
    // Off the `reportSubAreas` join since A09: a report can be a member of two bays (the two-bay
    // skate), and a per-report index could only ever find it under one. The join carries the
    // moderation gate and the skate time as mirrors precisely so this read stays *in* the index;
    // the page is then hydrated one `get` per row, bounded by the page size.
    const joined = await ctx.db
      .query('reportSubAreas')
      .withIndex('by_sub_area_moderation_skate_end', (q) =>
        q
          .eq('subAreaId', subAreaId)
          .eq('moderationStatus', 'visible')
          .gte('skateEndTime', from)
          .lt('skateEndTime', to),
      )
      .order('desc')
      .paginate(paginationOpts);
    const page: Doc<'reports'>[] = [];
    for (const row of joined.page) {
      const report = await ctx.db.get(row.reportId);
      // A mirror that has fallen behind the row it mirrors is the only way to reach here; the
      // report's own status is the authority, so it is re-checked rather than trusted.
      if (report && report.moderationStatus === 'visible') page.push(report);
    }
    return { ...joined, page };
  }
  const result = await ctx.db
    .query('reports')
    .withIndex('by_water_body_moderation_and_skate_end_time', (q) =>
      q
        .eq('waterBodyId', waterBodyId)
        .eq('moderationStatus', 'visible')
        .gte('skateEndTime', from)
        .lt('skateEndTime', to),
    )
    .order('desc')
    .paginate(paginationOpts);
  return result;
}

/**
 * A single report for its detail view — moderation-checked (hidden/removed excluded, D32).
 *
 * **Deliberately not season-scoped** (A05a design review). Hiding governs the default view, not
 * reachability: someone may hold a link, a bookmark or an old notification, and a 404 on a URL that
 * used to work is a worse lie than an old report clearly marked old. The client derives the label from
 * `skateEndTime` with `seasonOf`, so there is nothing to keep in sync here.
 *
 * Takes a string: it reads the id in a `/report/$id` link, so a mistyped one is `null` and not a
 * refused call (as `waterBodies.get`).
 */
export const get = query({
  args: { reportId: v.string() },
  handler: async (ctx, args) => {
    if (await signedOut(ctx)) return null;
    const reportId = ctx.db.normalizeId('reports', args.reportId);
    if (reportId === null) return null;
    const report = await getViewableReport(ctx, reportId);
    if (report === null) return null;
    // The bays the chips and readings name (A10 / D193), as names — a `where` is stored by id and
    // the detail says "north end of Malletts Bay", never the id. A bay that is gone is left out.
    const bayNames: Record<string, string> = {};
    for (const id of locatedSubAreaIds(report)) {
      const bayId = ctx.db.normalizeId('waterBodySubAreas', id);
      const bay = bayId ? await ctx.db.get(bayId) : null;
      if (bay && bay.removedAt === undefined) bayNames[id] = bay.name;
    }
    // The put-in opt-out and an accident's staff answer are kept at the API, not left to the drawer
    // (`servedReport`).
    const viewer = await getCurrentProfile(ctx);
    const shown = await servedReport(ctx, report, viewer);
    // A hidden or removed photo's id is staff's alone (B01-5e): anyone else learns of the visible.
    const photoIds = hasCapability(viewer, 'content.read')
      ? report.photoIds
      : await shownPhotoIds(ctx, report.photoIds);
    return { ...shown, photoIds, bayNames };
  },
});

/**
 * **The lake a report's link is about, for somebody signed out** (D672): its name, and nothing else of
 * the report. The sign-in card says it, so a person sent a link knows what they're signing in to see.
 *
 * `null` for a report nobody may read, for an id that is no report's, and for a lake with no name to
 * give, all alike: the card then says what it says for a mistyped link, and can't be used to find out
 * that a report was hidden. Never add a field here; who, when and what it said are for signed-in people.
 */
export const lakeOfLink = query({
  args: { reportId: v.string() },
  handler: async (ctx, args): Promise<string | null> => {
    const reportId = ctx.db.normalizeId('reports', args.reportId);
    if (reportId === null) return null;
    const report = await getViewableReport(ctx, reportId);
    if (report === null) return null;
    const lake = await resolveSurvivor(ctx, report.waterBodyId);
    if (lake === null || !isListed(lake)) return null;
    return lake.name.trim() || null;
  },
});

/**
 * The seasons a water body has anything to show — the season selector's option list, newest first.
 *
 * **One read.** The oldest visible report on the body, taken *ascending* off the index the lake page
 * already uses, and every season from there to now. A "which seasons actually have data" query would
 * be a scan of the body's whole history for a control that has to render instantly, and the answer
 * would be barely different: a season with nothing in it lands on the same empty state as a lake that
 * was quiet that winter, which is the honest thing to show either way.
 *
 * Reports, not hazards, because reports are what a lake overwhelmingly has more of — a body whose only
 * '23/'24 artifact is a hazard offers one season too few, which is a missing menu entry rather than
 * missing data (the hazard is still reachable from a season that *is* offered, by permalink, and from
 * the admin promotion list).
 */
export const seasonsForBody = query({
  args: { waterBodyId: v.id('waterBodies') },
  handler: async (ctx, { waterBodyId }): Promise<{ seasons: Season[]; current: Season }> => {
    const now = Date.now();
    const current = seasonOf(now);
    const body = await resolveSurvivor(ctx, waterBodyId);
    if (!body) return { seasons: [current], current };
    const oldest = await ctx.db
      .query('reports')
      .withIndex('by_water_body_moderation_and_skate_end_time', (q) =>
        q.eq('waterBodyId', body._id).eq('moderationStatus', 'visible'),
      )
      .order('asc')
      .first();
    // Clamped to `now` for the same reason `servedFeedSeason` clamps: an hour of allowed future skate
    // time must never put a season that hasn't started into the menu.
    return { seasons: seasonsBetween(Math.min(oldest?.skateEndTime ?? now, now), now), current };
  },
});

/** Offline read-cache bounds (decision #8): the freshest few reports per body, within a recent window. */
export const OFFLINE_CACHE_MAX_PER_BODY = 5;
const OFFLINE_CACHE_WINDOW_MS = 72 * 60 * 60 * 1000; // 72h

/**
 * Recent reports for a set of bodies as ready-to-cache `FeedCardData` (Phase 04, decision #8) — the
 * data the mobile offline read-cache stores so an **opened lake** and the viewer's **favorites** read
 * back on the ice with no signal. Per body: the freshest ≤5 visible reports within the last 72h
 * (whichever bound is smaller), enriched identically to the feed via `toFeedCard`. Empty ids → empty.
 *
 * **A blocked author's report is here, flagged, never dropped (D3, D13).** A block de-emphasizes at
 * render time; it never hides a safety observation, and it never changes a count. Anything that
 * counts these cards counts the flagged ones too — the same answer search gives. A surface that only
 * needs the count reads `recentCountsForBodies` instead.
 */
export const recentCardsForBodies = query({
  args: { waterBodyIds: v.array(v.id('waterBodies')) },
  handler: async (ctx, { waterBodyIds }) => {
    if (await signedOut(ctx)) return [];
    const viewer = await getCurrentProfile(ctx);
    const viewerId = viewer?._id ?? '';
    const [blocks, favorites] = await Promise.all([
      loadBlockSets(ctx, viewerId),
      loadFavorites(ctx, viewerId),
    ]);
    const now = Date.now();
    // The season bound only ever *tightens* the 72h window, and only for the few days after July 1 —
    // but on exactly those days it's the difference between a phone that went offline in June coming
    // back with last season's ice on it and coming back honest. Whichever bound is later wins.
    const cutoff = Math.max(now - OFFLINE_CACHE_WINDOW_MS, seasonStartMs(seasonOf(now)));
    const caches: FeedCardCaches = { bodyInfo: new Map(), authors: new Map(), viewer };
    const cards: FeedCardData[] = [];
    for (const waterBodyId of [...new Set(waterBodyIds)]) {
      const recent = await ctx.db
        .query('reports')
        .withIndex('by_water_body_moderation_and_skate_end_time', (q) =>
          q
            .eq('waterBodyId', waterBodyId)
            .eq('moderationStatus', 'visible')
            .gte('skateEndTime', cutoff),
        )
        .order('desc')
        .take(OFFLINE_CACHE_MAX_PER_BODY);
      for (const r of recent) {
        cards.push(await toFeedCard(ctx, r, caches, { ...blocks, favorites }, now));
      }
    }
    return cards;
  },
});

/** The most bodies one `recentCountsForBodies` call may ask about — a map pan labels about 24. */
export const RECENT_COUNTS_MAX_BODIES = 100;

/**
 * How many recent reports each body has (B03 §11) — the map's lake labels ("3 reports · today") and
 * anything else that needs the number and not the cards. Same window and per-body cap as
 * `recentCardsForBodies` (72h or the season, whichever is later; at most 5), so the two can't
 * disagree; `capped` says there were more than the cap. `newestSkateEndTime` is what "today" is
 * judged from.
 *
 * **Viewer-free, so blocks can't enter into it (D13).** A block never hides a report, so it never
 * changes a count; and with no viewer read, every viewer's subscription to the same ids shares one
 * cached answer — the map re-asks this on every pan. Every asked id gets an entry, so a missing one
 * on the client means "not read yet", never "none".
 */
export const recentCountsForBodies = query({
  args: { waterBodyIds: v.array(v.id('waterBodies')) },
  handler: async (
    ctx,
    { waterBodyIds },
  ): Promise<Record<string, { count: number; capped: boolean; newestSkateEndTime?: number }>> => {
    const ids = [...new Set(waterBodyIds)];
    if (ids.length > RECENT_COUNTS_MAX_BODIES) {
      throw new ConvexError(`At most ${RECENT_COUNTS_MAX_BODIES} water bodies per call`);
    }
    const now = Date.now();
    const cutoff = Math.max(now - OFFLINE_CACHE_WINDOW_MS, seasonStartMs(seasonOf(now)));
    const out: Record<string, { count: number; capped: boolean; newestSkateEndTime?: number }> = {};
    for (const waterBodyId of ids) {
      const recent = await ctx.db
        .query('reports')
        .withIndex('by_water_body_moderation_and_skate_end_time', (q) =>
          q
            .eq('waterBodyId', waterBodyId)
            .eq('moderationStatus', 'visible')
            .gte('skateEndTime', cutoff),
        )
        .order('desc')
        .take(OFFLINE_CACHE_MAX_PER_BODY + 1);
      const newest = recent[0];
      out[waterBodyId] = {
        count: Math.min(recent.length, OFFLINE_CACHE_MAX_PER_BODY),
        capped: recent.length > OFFLINE_CACHE_MAX_PER_BODY,
        ...(newest ? { newestSkateEndTime: newest.skateEndTime } : {}),
      };
    }
    return out;
  },
});

/**
 * Hard ceiling on the recommended candidate scan. The 48h recency floor already bounds the window in the
 * index; this caps the pathological busy-window case so the read stays well under Convex's per-query
 * limits (the `listInViewport` read-cap lesson, PRs #10/#11). Newest-first `.take()`, so a truncation only
 * ever drops the *oldest* in-window reports — the least likely to be the freshest exceptional ice.
 */
const RECOMMENDED_SCAN_CAP = 500;

/**
 * The **recommended** filter-breaking feed (decisions 13–15) — a *separate* query the client interleaves
 * near the top of `listFeed`, never spliced into the paginated stream (decision 13). Returns 0–2 visually
 * distinct cards of *exceptional, corroborated* ice that a viewer's own distance/quality/thickness filters
 * would hide — gated on trust + corroboration, never a lone great report (D3), so we never amplify one
 * unverified claim into a wasted trip.
 *
 * The pure bar + bundling/cap live in `@skating/core` (`selectRecommended`); this query only assembles the
 * candidate bag and hydrates the winners. Cheap doc-level gates (recency floor, `great`, black ice, ≥
 * `RECOMMENDED_MIN_PHOTOS` photos) filter first; only survivors pay for the author-trust lookup and the
 * corroboration tally (`report_corroborated` rows on the `by_ref` index). Blocks + moderation are honored
 * (never broken): non-visible reports are excluded in-index and a blocked author's report is dropped here.
 *
 * **Caps (decision 15):** stateless for Phase 06 — `selectRecommended` bundles the top reports per body and
 * caps at `RECOMMENDED_MAX_BODIES_PER_DAY` unique bodies *per fetch*. A qualifying report is vanishingly
 * rare (all gates at once), so a flood can't occur at alpha volume. The server-tracked cross-fetch/day
 * dedup + hard per-day cap (a per-user impressions store + an ack mutation) is a logged fast-follow —
 * built when the feature proves it fires often enough to need pacing.
 */
export const recommended = query({
  args: {},
  handler: async (ctx) => {
    if (await signedOut(ctx)) return [];
    const viewer = await getCurrentProfile(ctx);
    // A personalized filter-breaker — no viewer, no "outside *your* usual range". Signed-out feed is plain.
    if (!viewer) return [];
    const now = Date.now();
    const cutoff = now - RECOMMENDED_RECENCY_HOURS * 60 * 60 * 1000;
    const blocks = await loadBlockSets(ctx, viewer._id);

    // Recent visible reports, **newest first** and hard-capped — the recency floor bounds the window in
    // the index, but a busy 48h across every lake could still be large, so we `.take()` a ceiling rather
    // than an unbounded `.collect()` (the same read-cap discipline as `bounties.listOpen`; a qualifying
    // report is rare, so the freshest slice never omits a real candidate at alpha). Truncation is logged.
    const recent = await ctx.db
      .query('reports')
      .withIndex('by_moderation_and_skate_end_time', (q) =>
        q.eq('moderationStatus', 'visible').gte('skateEndTime', cutoff),
      )
      .order('desc')
      .take(RECOMMENDED_SCAN_CAP);
    if (recent.length === RECOMMENDED_SCAN_CAP) {
      console.warn(
        `reports.recommended hit the ${RECOMMENDED_SCAN_CAP}-row scan cap; older in-window candidates may be omitted.`,
      );
    }

    const recentById = new Map<string, Doc<'reports'>>();
    const candidates: RecommendableReport[] = [];
    const authorTrust = new Map<string, TrustClass | null>();
    const recommendedBodies = new Map<string, BodyInfo>();
    // A lake is not praised while an accident on it leads Latest, for this reader or any other (D503),
    // and the report of one is never a recommendation.
    const accidentLakes = new Set(
      (await promotedAccidents(ctx, now)).map((r) => r.waterBodyId as string),
    );
    for (const r of recent) {
      recentById.set(r._id, r);
      if (r.accident !== undefined || accidentLakes.has(r.waterBodyId)) continue;
      // Cheap mandatory gates first (each also re-checked by `isRecommendable`): never break blocks (D3),
      // then the exact quality / ice / photo bar — so we only pay for trust + corroboration on survivors.
      if (blocks.blocked.has(r.authorId)) continue;
      if (r.skateQuality !== 'great' || seenOffIce(r.observedFrom)) continue;
      if (!iceTypeKeys(r.iceTypes).includes('black_ice')) continue;
      if (r.photoIds.length < RECOMMENDED_MIN_PHOTOS) continue;
      // The strip *recommends* a lake, so the lake has to be one we push (A07b). Cached per body
      // for the page, like the feed's own lookup.
      const bodyInfo = await bodyInfoFor(ctx, r.waterBodyId, recommendedBodies);
      if (bodyInfo.standing !== 'active') continue;

      let trust = authorTrust.get(r.authorId);
      if (trust === undefined) {
        const author = await ctx.db.get(r.authorId);
        trust = author ? trustClassFor(author, now) : null;
        authorTrust.set(r.authorId, trust);
      }

      // Corroborators for this report = `report_corroborated` ledger rows keyed to it (by_ref).
      const refEvents = await ctx.db
        .query('pointEvents')
        .withIndex('by_ref', (q) => q.eq('refId', r._id))
        .collect();
      const corroborationCount = refEvents.filter((e) => e.reason === 'report_corroborated').length;

      candidates.push({
        reportId: r._id,
        waterBodyId: r.waterBodyId,
        skateEndTime: r.skateEndTime,
        ...(r.skateQuality !== undefined ? { skateQuality: r.skateQuality } : {}),
        observedFrom: r.observedFrom,
        // The located chips, so the bar can ask whether black ice was claimed of the lake (§12.2).
        iceTypes: r.iceTypes,
        // The bar leaves out a report under 2″ (D502).
        iceThickness: r.iceThickness,
        photoCount: r.photoIds.length,
        corroborationCount,
        authorTrust: trust,
      });
    }

    // Pure selection: filter to the exceptional bar, bundle top reports per body, cap unique bodies.
    // **Only visible photos count** (B01-5e, D222). The candidates went in with their listed count,
    // an upper bound; each winner's visible photos are then counted (a few point reads each, never
    // every candidate's) and the selection re-run with the true counts until every card it returns
    // rests on counted photos — a count can only fall, so a report never wins on a hidden photo.
    const cards = await selectOnVisiblePhotos(ctx, candidates, recentById, now);

    // Hydrate each winning report into a full `FeedCardData` so the client renders it like a feed card
    // (author ring, chips, thumbnails) inside the distinct "Recommended" wrapper. Reuses `toFeedCard`.
    const caches: FeedCardCaches = { bodyInfo: new Map(), authors: new Map(), viewer };
    // Recommended breaks filters; the favorite boost is irrelevant here.
    const noFavorites: ViewerFavorites = { bodyIds: new Set(), subAreaIds: new Set() };
    const result: { waterBodyId: string; cards: FeedCardData[] }[] = [];
    for (const card of cards) {
      const cardData: FeedCardData[] = [];
      for (const reportId of card.reportIds) {
        const r = recentById.get(reportId);
        if (r)
          cardData.push(
            await toFeedCard(ctx, r, caches, { ...blocks, favorites: noFavorites }, now),
          );
      }
      if (cardData.length > 0) result.push({ waterBodyId: card.waterBodyId, cards: cardData });
    }
    return result;
  },
});

/** A winner's photos read at most to count its visible ones (a floor past it, as the rank allows). */
export const RECOMMENDED_PHOTO_READ = 8;
/** Selection rounds at most; a winner still uncounted after them is left out, never shown unverified. */
const RECOMMENDED_PHOTO_ROUNDS = 4;

/**
 * {@link recommended}'s selection over **visible** photo counts (B01-5e): select, count each new
 * winner's visible photos (`photoVisible`, at most {@link RECOMMENDED_PHOTO_READ} of its ids read),
 * re-select with the counts, until no card names an uncounted report. A card that still does after
 * {@link RECOMMENDED_PHOTO_ROUNDS} rounds drops its uncounted reports. Reads at most rounds × cards ×
 * bundle × the read cap photo rows — the cards, never the 500 candidates.
 */
export async function selectOnVisiblePhotos(
  ctx: QueryCtx,
  candidates: RecommendableReport[],
  byId: ReadonlyMap<string, Doc<'reports'>>,
  now: number,
): Promise<ReturnType<typeof selectRecommended>> {
  const counted = new Set<string>();
  const byReport = new Map(candidates.map((c) => [c.reportId as string, c]));
  for (let round = 0; round < RECOMMENDED_PHOTO_ROUNDS; round++) {
    const cards = selectRecommended(candidates, { now });
    const fresh = cards.flatMap((c) => c.reportIds).filter((id) => !counted.has(id));
    if (fresh.length === 0) return cards;
    for (const id of fresh) {
      counted.add(id);
      const report = byId.get(id);
      const candidate = byReport.get(id);
      if (!report || !candidate) continue;
      let visible = 0;
      for (const photoId of report.photoIds.slice(0, RECOMMENDED_PHOTO_READ)) {
        const photo = await ctx.db.get(photoId);
        if (photo && photoVisible(photo)) visible++;
      }
      candidate.photoCount = visible;
    }
  }
  return selectRecommended(candidates, { now })
    .map((c) => ({ ...c, reportIds: c.reportIds.filter((id) => counted.has(id)) }))
    .filter((c) => c.reportIds.length > 0);
}

/**
 * Author-only edit (D25): last-write-wins over the content fields + a fresh `updatedAt`. Re-runs the
 * full `@skating/core` contract. The target water body isn't editable here; an unprovided put-in pin
 * preserves the existing `point` rather than silently clearing it, and `null` clears it.
 */
export const update = mutation({
  args: {
    reportId: v.id('reports'),
    ...reportContent,
    /**
     * The words of the Post this Report belongs to, edited in the same transaction (A10-3): the
     * sheet's *Save changes* is one edit, so a refusal of either half — a Post taken down since,
     * a title past its bound — lands neither, and the history never holds half of it.
     */
    post: v.optional(postWordsArgs),
    /** The author's own pins to add to it, dropped while editing (D503). Absent leaves its pins alone. */
    attachHazardIds: v.optional(v.array(v.id('hazards'))),
    /** What they found at the launch and lot, all of it. Absent leaves what was filed alone (D538). */
    access: v.optional(reportAccessArgs),
  },
  handler: async (ctx, args) => {
    const profile = await requireContributor(ctx);
    const existing = await ctx.db.get(args.reportId);
    if (!existing) throw new ConvexError('Report not found');
    if (existing.authorId !== profile._id)
      throw new ConvexError('Only the author can edit a report');
    // Don't let an author keep editing content a moderator has taken down (hidden/removed, D32) —
    // the edit path doesn't touch `moderationStatus`, so re-appearing it would require re-moderation.
    if (existing.moderationStatus !== 'visible')
      throw new ConvexError('This report has been moderated and can no longer be edited');

    const now = Date.now();
    // A Report already past a cap may be corrected or cut down, never grown (B07, `CapsHeld`).
    const held = capsHeldBy(existing);
    // An edit that says nothing about an accident keeps the one the report has.
    const accident =
      args.accident === undefined && existing.accident !== undefined
        ? keptAccident(existing.accident, args.skateEndTime)
        : args.accident;
    const result = validateReportInput(toReportInput({ ...args, accident }, existing.waterBodyId), {
      now,
      held,
    });
    if (!result.ok) {
      throw new ConvexError({
        code: 'invalid_report',
        message: reportErrorWords(result.errors, args.observedFrom),
        errors: result.errors.map((e) => `${e.field}: ${e.message}`),
      });
    }
    const n = result.normalized;
    // An edit records the new length (the old one stays counted: the record is of writes).
    await recordTextLength(ctx, 'report_notes', n.notes, now);

    // An edit's photos are capped as a create's are (B07), or at as many as the Report holds, when
    // that is more. Only the Report's own set: the edit reads and links only these, so the Post's
    // whole-set cap (a create's one transaction) is not asked.
    if (args.photoIds !== undefined) {
      const photosRefusal = reportPhotosRefusal(
        new Set(args.photoIds).size,
        existing.photoIds.length,
      );
      if (photosRefusal !== null) throw new ConvexError(photosRefusal);
    }

    // An author can't drop evidence by editing (D248, B01-5e): a photo the edit leaves out that is
    // moderated, flagged or under a decision stays on the report, after the ones sent.
    const photoIds = await keepAndWithdrawHeld(
      ctx,
      profile,
      [...new Set(args.photoIds ?? existing.photoIds)],
      existing.photoIds,
      now,
    );
    await assertOwnedPhotos(ctx, photoIds, profile._id, { reportId: args.reportId });

    // Re-resolve the point-derived place (Phase 05) from the final point — an edited put-in pin moves
    // the location label with it. `place` is cleared to undefined when the new point resolves nowhere.
    const body = await ctx.db.get(existing.waterBodyId);
    const putInId = await assertPutInOfBody(ctx, n.putInId, existing.waterBodyId);
    // The lot it already names stays as it is, one a moderator has hidden since included.
    const parkingAreaId =
      args.parkingAreaId === undefined || args.parkingAreaId === existing.parkingAreaId
        ? existing.parkingAreaId
        : n.parkingAreaId === undefined
          ? undefined
          : await lotOfBody(ctx, n.parkingAreaId, existing.waterBodyId);
    // A sheet sends back the point it was given, the lake's default included (an older phone's still is), so
    // a point is newly placed only when it moved; a placed one stays placed.
    const moved =
      n.point !== undefined &&
      (n.point.lat !== existing.point.lat || n.point.lng !== existing.point.lng);
    const placed = moved && body !== null ? placedPutIn(n.point, putInId, body) : undefined;
    // Taken off, the report is as one that never said where they got on: nothing may go by the old spot, its
    // marker and its photos included (D746). An app from before `null` leaves the point out, and has said so
    // only if the listed launch it was at went with it.
    const cleared =
      args.point === null ||
      (args.point === undefined && existing.putInId !== undefined && putInId === undefined);
    // Their line goes up with what they found as soon as there's a launch or lot to file it against, so it
    // isn't kept here as well. An edit that says nothing of the one or the other loses nobody's words. But
    // it's about the spot, so it goes when that does: a lot chosen or not, whatever the app says of the line.
    // While the launch is hidden it never goes up, whatever app sends it, so it's kept (D746).
    const hides = args.showPutIn === false;
    const point = placed ?? (cleared && body !== null ? body.centroid : existing.point);
    const pointPlaced = placed !== undefined || (existing.pointPlaced === true && !cleared);
    const sent = args.access;
    const standing =
      sent?.note === undefined && !hides ? [] : await alertsOfReport(ctx, args.reportId);
    const filedOfSpot = standing.flatMap((alert) =>
      alert.noteOfSpot && alert.note ? [alert.note] : [],
    );
    const lines = [existing.gettingOnNote, n.gettingOnNote, ...filedOfSpot];
    // An app from before they said opens its one box on what was filed at the launch or lot, so what it sends is
    // about that. With nothing of theirs there, and a spot placed by hand, it may be about the spot.
    const noteOfSpot = noteIsOfSpot(sent?.note, sent?.noteAbout, {
      lines,
      unsaid:
        (gotOnByHand(existing) || gotOnByHand({ pointPlaced, putInId })) &&
        accessNoteOf(standing.filter((alert) => !alert.noteOfSpot)) === undefined,
    });
    const knownAsSpots =
      noteOfSpot && noteIsOfSpot(sent?.note, sent?.noteAbout, { lines, unsaid: false });
    const line = noteOfSpot ? sent?.note?.trim() : undefined;
    const filedNow =
      !hides &&
      line !== undefined &&
      (putInId !== undefined || parkingAreaId !== undefined) &&
      (args.gettingOnNote === undefined || line === n.gettingOnNote);
    const gettingOnNote =
      filedNow || cleared
        ? undefined
        : args.gettingOnNote !== undefined
          ? n.gettingOnNote
          : hides && line !== undefined && !sameLine(line, existing.gettingOnNote)
            ? line
            : // Filed while the launch was shown, it comes back here now that it isn't.
              (existing.gettingOnNote ?? (hides ? filedOfSpot[0] : undefined));
    const access = sent && {
      ...(noteOfSpot && (hides || (cleared && knownAsSpots))
        ? withoutSpotLine(sent, [sent.note])
        : sent),
      noteOfSpot,
    };
    const place = await resolvePlaceForCoord(ctx, point);
    // Moving the put-in pin can move the report into (or out of) a bay, so the membership is
    // re-resolved alongside `place` — through the same rule as create, so an activity-sourced
    // report keeps its track's list rather than collapsing to the pin's bay on its first edit.
    // Cleared to undefined when the new point sits in none.
    const candidates = await stampCandidates(ctx, existing.waterBodyId);
    assertLocatedSubAreas(n, candidates);
    // Landmark ids settled as at create (D202); an edit never counts toward prominence.
    await resolveLocatedLandmarks(
      ctx,
      body ?? { _id: existing.waterBodyId },
      locatedParts(n).map((part) => part.where),
      locatedParts(existing).map((part) => part.where),
    );
    const subAreas = await resolveReportSubAreas(
      ctx,
      {
        waterBodyId: existing.waterBodyId,
        point,
        pointPlaced,
        ...(existing.activityId !== undefined ? { activityId: existing.activityId } : {}),
      },
      candidates,
      body?.polygon as unknown as Polygon | MultiPolygon,
    );

    // The Post's words, when the edit carries them — through the same helper as `posts.update`,
    // inside this transaction, so a refusal there rolls back the Report's half too.
    if (args.post !== undefined) {
      if (existing.postId === undefined) throw new ConvexError('This report has no post to edit');
      await editPostWords(ctx, existing.postId, args.post, profile, now);
    }

    // What it said before this edit, for a moderator (A10-3) — written before the patch, in the
    // same transaction, so the history and the row can never disagree about the order of events.
    await recordRevision(
      ctx,
      { targetType: 'report', targetId: args.reportId, snapshot: reportSnapshotOf(existing) },
      profile._id,
      now,
    );

    const weather = editedWeather(existing, n);
    const has = (sightings: typeof n.sightings, key: string) =>
      sightings?.some((s) => sightingKey(s) === key) ?? false;
    // Before and after: one that stayed up when its answer was changed can be moved while nothing here says it.
    const stillSaid = (key: string) => has(existing.sightings, key) && has(n.sightings, key);
    await ctx.db.patch(args.reportId, {
      point,
      pointPlaced: pointPlaced ? true : undefined,
      // Last-write-wins like the pin it names: the sheet re-sends the put-in it shows, and clearing
      // the put-in is an edit like any other.
      putInId,
      parkingAreaId,
      gettingOnNote,
      skateEndTime: n.skateEndTime,
      skateStartTime: n.skateStartTime,
      place,
      subAreaId: subAreas.subAreaId,
      subAreaName: subAreas.subAreaName,
      subAreaIds: subAreas.subAreaIds,
      subAreaNames: subAreas.subAreaNames,
      skateEndPrecision: n.skateEndPrecision,
      observedFrom: n.observedFrom,
      sightings: n.sightings,
      // One taken off, or put somewhere else, is another answer if it's ever given again.
      movedSightings: existing.movedSightings?.filter(stillSaid),
      movedThenTakenBack: existing.movedThenTakenBack?.filter(
        (key) => stillSaid(key) || drawnHazardOf(key) !== undefined,
      ),
      iceTypes: n.iceTypes,
      surfaceTags: n.surfaceTags,
      skateQuality: n.skateQuality,
      suitability: n.suitability,
      iceThickness: n.iceThickness,
      thinIceContext: n.thinIceContext,
      accident:
        n.accident === undefined ? undefined : accidentToStore(n.accident, existing.accident, now),
      snow: n.snow,
      conditions: weather.conditions,
      notes: n.notes,
      // Last-write-wins like every other content field, not "keep unless sent": the form only ever
      // sends the opt-out (`buildReportInput` omits `showPutIn` when shown), so preserving the stored
      // value on absence would make hidden → shown an edit that silently never lands.
      showPutIn: args.showPutIn,
      photoIds,
      // Distinct from `updatedAt` on purpose (A06f). `updatedAt` moves for reasons the author had
      // nothing to do with — the conditions autofill backfills the weather hours later — so a byline
      // reading "edited" off it would accuse people of edits they never made. This moves only here.
      editedAt: now,
      updatedAt: now,
    });
    // Counted with the weather they look up themselves. Past a day's worth the edit is still saved, and
    // the report says nothing of the weather, as when it can't be looked up.
    if (weather.lookUp && (await tryTakeLimit(ctx, profile, 'weatherMiss')) === null) {
      await ctx.scheduler.runAfter(0, internal.conditions.autofillConditions, {
        reportId: args.reportId,
      });
    }
    // A spot the edit newly names that no map has is proposed like one posted with the Report —
    // on a lake still on the map, never one removed or merged away since (D202). "Newly" is by place,
    // a name *and* a spot: moving "Long Point" to the other Long Point names a new place (#84).
    if (body && isListed(body)) {
      const before = locatedNamedSpots(existing);
      const added = locatedNamedSpots(n).filter(
        (spot) => !before.some((was) => namedSpotsAreSamePlace(was, spot)),
      );
      await fileLandmarkProposals(
        ctx,
        profile._id,
        body,
        args.reportId,
        added,
        candidates.flatMap(({ ref }) => [ref.name, ...(ref.aliases ?? [])]),
      );
    }
    // A photo near a place the report no longer names stays without its spot for everybody else (D762), and
    // so does one that had none for them and is left out, if it's added again.
    const saved = await ctx.db.get(args.reportId);
    if (saved) await keepBackPhotos(ctx, existing, saved);
    // The list is replaced wholesale, so the back-links follow it both ways (A10 / D186), and the
    // Post's album is the union over its members, so it follows too.
    await syncReportPhotoLinks(ctx, args.reportId, existing.photoIds, photoIds);
    if (existing.postId !== undefined) {
      await syncPostPhotos(ctx, existing.postId, { reportId: args.reportId, photoIds });
    }
    // The join mirrors both things this edit can move — the membership and the skate time (A09).
    await syncReportSubAreas(
      ctx,
      {
        _id: args.reportId,
        waterBodyId: existing.waterBodyId,
        moderationStatus: existing.moderationStatus,
        skateEndTime: n.skateEndTime,
      },
      memberSubAreaIds(subAreas),
    );
    // And the Post's sort key (A10 / D186): `latestSkateEndTime` is the max over its Reports, so
    // re-dating this one can move the Post in the feed. Absent only on a Report the backfill has
    // not yet reached.
    if (existing.postId !== undefined && n.skateEndTime !== existing.skateEndTime) {
      await refreshPostLatestSkateEnd(ctx, existing.postId, {
        reportId: args.reportId,
        skateEndTime: n.skateEndTime,
      });
    }
    // And what a search finds in the Post (B03 §11): the notes above are part of it.
    if (existing.postId !== undefined) await refreshPostSearchText(ctx, existing.postId);

    // What the edit no longer says goes with the pin it put up: the author never drew that one, and
    // the answer that made it was the only sign of it here.
    await takeBackSightingPins(ctx, existing, addedSightings(n.sightings, existing.sightings), now);

    // **An edit changes the card's inputs, so the card is recomputed (A06c §5).** `skateEndTime` and
    // `skateQuality` are both patched above and both feed the summary directly: re-dating a report
    // can move it in or out of the 14-day window, and re-rating it moves the D86 mean. Without this
    // the card would be wrong until the sweep next reached it (which, now that it reads only due
    // cards, may be never) — and the module doc for
    // `lib/bodySummary.ts` claims the write paths are "exact by construction rather than
    // exact-until-a-path-is-missed", which was untrue for exactly this path.
    //
    // The body cannot change here (`update` reads `existing.waterBodyId` and never takes one), so
    // there is a single card to refresh rather than an old one and a new one.
    await recomputeBodySummary(ctx, existing.waterBodyId);

    // As the row has them now: a pin taken back above has left it, and its room with it.
    const kept = (await ctx.db.get(args.reportId))?.hazardIdsCreated ?? [];
    // Pins dropped while editing join it, before the time below is given to every pin it has.
    const attached =
      args.attachHazardIds === undefined
        ? []
        : await attachHazardsOnEdit(
            ctx,
            profile,
            { ...existing, hazardIdsCreated: kept },
            args.attachHazardIds,
          );
    const hazardIds = [...new Set([...kept, ...attached])];
    if (attached.length > 0) await ctx.db.patch(args.reportId, { hazardIdsCreated: hazardIds });

    // The pins it made say when it says, and the mark goes with the section (D503).
    const edited = await ctx.db.get(args.reportId);
    if (edited) {
      await followReport(ctx, edited, existing, now);
      // So do its answers about hazards that aren't its own.
      await followAnswers(ctx, edited, existing, now);
      // And what it found at the launch, by the same day, on the launch and lot it names now.
      await followReportAccess(ctx, profile, edited, existing, access, now);
    }
    // A section the edit adds is told like one posted with the Report. Nothing else an edit does tells
    // anyone.
    if (edited && (edited.accident !== undefined || existing.accident !== undefined)) {
      const addedNow = existing.accident === undefined;
      await syncAccidentNotice(ctx, edited, addedNow, now);
      if (addedNow) await noteAccident(ctx, edited, profile, body, now);
      else await noteTurnedGrave(ctx, edited, profile, body);
    }

    // A sighting the edit adds pins its hazard like one posted with the Report (D210); the ones it
    // kept already have theirs, with their own confirmations and decay, which an edit never restarts.
    const added = addedSightings(existing.sightings, n.sightings);
    if (added.length > 0 && body && profile.canPostHazards !== false) {
      const up = await reportPinsUp(ctx, existing);
      const derived = await deriveSightingHazards(ctx, {
        body,
        sightings: added,
        sameAs: args.sameAs,
        drawn: up.drawn,
        filed: (sighting) => up.answers.has(sightingKey(sighting)),
        authorId: profile._id,
        reportId: args.reportId,
        now,
        seenAt: n.skateEndTime,
        budget: HAZARD_MAX_PER_REPORT - hazardIds.length,
      });
      if (derived.length > 0) {
        await ctx.db.patch(args.reportId, {
          hazardIdsCreated: [...new Set([...hazardIds, ...derived])],
        });
      }
    }
    return args.reportId;
  },
});

/**
 * An author deleting their own Report (A10-3). Soft: the row stays, `removed`, with an
 * `author_delete` audit row; the Post goes with its last member (D186). A hidden one may still be
 * deleted by its author — it is theirs — and so may one a moderator already removed: it stays
 * removed, and the deletion is final all the same (D248).
 */
export const remove = mutation({
  args: { reportId: v.id('reports') },
  handler: async (ctx, { reportId }) => {
    const profile = await requireProfile(ctx);
    const existing = await ctx.db.get(reportId);
    if (!existing) throw new ConvexError('Report not found');
    if (existing.authorId !== profile._id)
      throw new ConvexError('Only the author can delete a report');
    await authorRemoveReport(ctx, existing, profile, Date.now());
    return reportId;
  },
});

/**
 * An accident an edit didn't mention, as it stays (D503). An older app doesn't know it is there, so an
 * edit that moves the skate past the time it gave keeps the story and lets that time go: it is never
 * refused over an answer its author can't see.
 */
function keptAccident(stored: Accident, skateEndTime: number): AccidentInput {
  const { at, ...rest } = accidentInputOf(stored);
  if (at === undefined) return rest;
  const errors: { field: string; message: string }[] = [];
  const whole = { ...rest, at };
  validateAccident(whole, skateEndTime, errors);
  return errors.some((e) => e.field === 'accident.at') ? rest : whole;
}

/**
 * An edit's weather, and whether to look it up. Looked-up weather belongs to its hour, so a report moved
 * to another one loses it at once and is given the new hour's (`conditions.autofillConditions`): in
 * between, and when nothing can be looked up, it says nothing rather than the wrong day's. What the author
 * gave is theirs, and stays wherever the report goes. Taking theirs back asks for the looked-up one again.
 *
 * An edit that sends none has none of its author's: the sheet opened before the lookup landed, or they
 * went back to the looked-up weather. That never takes off what was looked up for this very hour.
 */
function editedWeather(
  existing: Pick<Doc<'reports'>, 'conditions' | 'skateEndTime'>,
  next: { conditions?: Doc<'reports'>['conditions']; skateEndTime: number },
): { conditions: Doc<'reports'>['conditions']; lookUp: boolean } {
  const conditions = mergeEditedConditions(existing.conditions, next.conditions);
  const moved = weatherHourOf(next.skateEndTime) !== weatherHourOf(existing.skateEndTime);
  if (conditions === undefined) {
    const lookedUp = existing.conditions?.source === 'openmeteo';
    if (lookedUp && !moved) return { conditions: existing.conditions, lookUp: false };
    return { conditions, lookUp: moved || existing.conditions !== undefined };
  }
  if (moved && conditions.source === 'openmeteo') return { conditions: undefined, lookUp: true };
  return { conditions, lookUp: false };
}

/**
 * Merge an edited conditions block over the stored one, keeping both the measurement and its
 * provenance where the author didn't actually touch the weather.
 *
 * **The bug this fixes is silent and one-directional.** A report's conditions are often filled in by
 * `internal.conditions.autofillConditions` from Open-Meteo, stamped `source: 'openmeteo'`. The edit
 * form has no slot for provenance and `buildReportInput` stamps everything it emits `source: 'user'`
 * — so an author fixing a typo in their notes would re-mark the *weather* as personally observed,
 * turning a model's number into a human's claim with nobody deciding that.
 *
 * The comparison is on the values, not on a dirty flag the client could get wrong: if every weather
 * figure came back identical, nothing about the weather was edited, whatever else was. Change one and
 * the block becomes the author's, which is the honest reading of someone typing over it.
 *
 * ⚠ **It asks whether the number came back off the form untouched, not whether it is close.** The
 * two are stored in precise metric and edited in whole °F / whole mph, so an untouched −3.4 °C comes
 * back as −3.33; a bare `stored === next` would call every edit a weather edit and defeat the whole
 * function. `isFormRoundTripOf` predicts the form's exact arithmetic instead of allowing a tolerance
 * — deliberately, because the inputs take decimals and a tolerance would swallow a real 0.4° edit.
 * The stored number is then kept verbatim for each field that survived, so a round-trip can't nudge a
 * measurement the author never opened.
 *
 * Only ever *downgrades* toward the stored source, so it cannot launder a user's number into an
 * observation.
 */
function mergeEditedConditions(
  stored: Doc<'reports'>['conditions'],
  next: Doc<'reports'>['conditions'],
): Doc<'reports'>['conditions'] {
  if (!stored || !next) return next;
  const sameTemp = isFormRoundTripOf('airTempC', stored.airTempC, next.airTempC);
  const sameWind = isFormRoundTripOf('windSpeedKph', stored.windSpeedKph, next.windSpeedKph);
  // Undo the rounding drift field by field, independently of the source decision below: a value the
  // author couldn't have changed shouldn't move, even on an edit that *did* touch the rest of the block.
  const merged = {
    ...next,
    ...(sameTemp && stored.airTempC !== undefined ? { airTempC: stored.airTempC } : {}),
    ...(sameWind && stored.windSpeedKph !== undefined ? { windSpeedKph: stored.windSpeedKph } : {}),
  };
  if (stored.source === next.source) return merged;
  const unchanged =
    sameTemp &&
    sameWind &&
    stored.windDir === next.windDir &&
    stored.sky === next.sky &&
    stored.precip === next.precip;
  return unchanged ? { ...merged, source: stored.source } : merged;
}

/**
 * One-time migration (Phase 05): copy each report's legacy `skateTime` → `skateEndTime`, drop the old
 * field, and stamp the point-derived `place` (against the imported `adminAreas`). A field **rename**
 * isn't migration-free, so run this via the Phase-03 strict-schema dance on a deployment with data:
 * temporarily `schemaValidation: false` → push → `pnpm exec convex run reports:renameSkateTimeToSkateEndTime`
 * → revert → redeploy strict. Run it **after** the `adminAreas` import so `place` resolves. Idempotent:
 * a report already carrying `skateEndTime` keeps it, and re-running only backfills a still-missing
 * `place`. Dev has a handful of test reports; prod is uninitialized. `collect()` suits that scale — a
 * large corpus would need pagination.
 */
export const renameSkateTimeToSkateEndTime = internalMutation({
  args: { cursor: v.optional(v.string()), batchSize: v.optional(v.number()) },
  handler: async (ctx, { cursor, batchSize }) => {
    const page = await ctx.db
      .query('reports')
      .paginate({ cursor: cursor ?? null, numItems: Math.min(500, Math.max(1, batchSize ?? 100)) });
    const reports = page.page;
    let renamed = 0;
    let placed = 0;
    for (const r of reports) {
      // The legacy field is off the typed schema now, so read it through a narrow cast.
      const legacy = (r as { skateTime?: number }).skateTime;
      const patch: Record<string, unknown> = {};
      if (r.skateEndTime === undefined && typeof legacy === 'number') {
        patch.skateEndTime = legacy;
      }
      // Drop the dangling old field so strict validation passes once re-enabled.
      if (legacy !== undefined) patch.skateTime = undefined;
      if (r.place === undefined) {
        const place = await resolvePlaceForCoord(ctx, r.point);
        if (place !== undefined) {
          patch.place = place;
          placed++;
        }
      }
      if (Object.keys(patch).length > 0) {
        await ctx.db.patch(r._id, patch as Partial<Doc<'reports'>>);
        // Count only an actual copy — a cleanup-only patch (report already had `skateEndTime`, we
        // just drop a dangling legacy `skateTime`) isn't a rename and mustn't inflate the count.
        if ('skateEndTime' in patch) renamed++;
      }
    }
    return {
      total: reports.length,
      renamed,
      placed,
      cursor: page.continueCursor,
      isDone: page.isDone,
    };
  },
});

/**
 * The A10-1 shape backfill: lift every bare-key chip to `{ type }`, fold `snowCoverCm` into
 * `snow.depthCm`, and clear the old field — the "backfill" step of widen → deploy → backfill →
 * narrow, after which the schema drops the string form and `snowCoverCm`. Pure, so the migration
 * and its test agree on exactly what changes: returns the patch, or `null` for a row already in
 * the new shape (the migration is idempotent by construction).
 */
export function a10ShapePatch(report: Doc<'reports'>): Partial<Doc<'reports'>> | null {
  // The pre-A10 shapes are off the typed schema now (narrowed after the dev backfill), so the
  // legacy forms are read through a narrow cast — the same move the `skateTime` rename made.
  const legacy = report as unknown as {
    iceTypes: ChipInput<IceType>[];
    surfaceTags: ChipInput<SurfaceTag>[];
    snowCoverCm?: number;
    sighting?: Sighting;
  };
  const patch: Record<string, unknown> = {};
  if (legacy.iceTypes.some((chip) => typeof chip === 'string')) {
    patch.iceTypes = legacy.iceTypes.map(toLocatedChip);
  }
  if (legacy.surfaceTags.some((chip) => typeof chip === 'string')) {
    patch.surfaceTags = legacy.surfaceTags.map(toLocatedChip);
  }
  if (legacy.snowCoverCm !== undefined) {
    // A row with both (an edit under the widened schema) keeps the object's depth.
    patch.snow =
      report.snow?.depthCm !== undefined
        ? report.snow
        : { ...(report.snow ?? {}), depthCm: legacy.snowCoverCm };
    patch.snowCoverCm = undefined;
  }
  if (legacy.sighting !== undefined) {
    // D210 (A10-9): the single sighting joins the located list. A row with both (an edit under the
    // widened schema) keeps its list — the edit wrote the author's current answer.
    patch.sightings = report.sightings ?? [{ type: legacy.sighting }];
    patch.sighting = undefined;
  }
  return Object.keys(patch).length > 0 ? (patch as Partial<Doc<'reports'>>) : null;
}

/** `pnpm exec convex run reports:backfillA10Shapes` — paginated, self-scheduling, idempotent. */
export const backfillA10Shapes = internalMutation({
  args: { cursor: v.optional(v.string()), batchSize: v.optional(v.number()) },
  handler: async (ctx, { cursor, batchSize }) => {
    const page = await ctx.db
      .query('reports')
      .paginate({ cursor: cursor ?? null, numItems: Math.min(500, Math.max(1, batchSize ?? 200)) });
    let patched = 0;
    for (const r of page.page) {
      const patch = a10ShapePatch(r);
      if (patch === null) continue;
      await ctx.db.patch(r._id, patch);
      patched++;
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.reports.backfillA10Shapes, {
        cursor: page.continueCursor,
        ...(batchSize !== undefined ? { batchSize } : {}),
      });
    }
    return { scanned: page.page.length, patched, isDone: page.isDone };
  },
});
