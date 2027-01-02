/**
 * Posts (A10 / D186) — the narrative, the photo set, the ordering, and one or more Reports.
 *
 * A10-1 landed the table, the backfill that gives every existing Report a Post of its own, and the
 * shape backfill for the A10 report fields. A10-2 added the transactional `create` (Reports inline,
 * one Post key, per-Report idempotency keys — the path is `lib/reportWrite.ts`), the Post feed and
 * the profile history, and the moderation / purge / export paths — see
 * `plans/phases/A10-reporting-flow.md` §2.4.
 *
 * ## Why a Post per existing Report, rather than leaving `postId` absent
 *
 * The feed becomes a Post feed in A10-2. A Report with no Post would either need a second code
 * path on every reader ("or a bare Report") for ever, or would vanish from the feed the day it
 * flipped. One Post per legacy Report — no title, no body (the report's `notes` stays where it is,
 * as the per-body note D186 allows), the Report's photos as the set — is the shape `posts.create`
 * would have produced for a one-body post, so every reader after A10-2 has exactly one case.
 */

import {
  FAVORITE_LIFT_PER_SECTION,
  favoriteReadWindows,
  favoriteWindowAt,
  isBrowsableSeason,
  isMinor,
  type PostCardData,
  postsThatFit,
  reportErrorWords,
  SIGHTINGS,
  seasonEndMs,
  seasonOf,
  seasonStartMs,
  sightingPinKey,
  sightingPinKeys,
  sightingsMakePins,
  validateReportInput,
} from '@skating/core';
import { paginationOptsValidator } from 'convex/server';
import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { internalMutation, mutation, query } from './_generated/server';
import { startAndSchedule } from './groupShares';
import { HAZARD_MAX_PER_REPORT, isBundleableHazard } from './hazards';
import { assertCanPostHazards, requireContributor, requireProfile } from './lib/auth';
import { resolveSurvivor } from './lib/bodies';
import { recomputeBodySummary } from './lib/bodySummary';
import {
  bodyInfoFor,
  loadFeedViewer,
  resolveFeedSkater,
  servedFeedSeason,
  toPlainPostCard,
  toPostCard,
  withLeftOut,
} from './lib/feedCards';
import { latestShareOf } from './lib/groupShares';
import { resolveHazardSurvivor } from './lib/hazardMerge';
import { isListed } from './lib/listing';
import { refreshPostSearchText } from './lib/postSync';
import { createPost, editPostWords, postArgs, reportContent } from './lib/reportWrite';
import { deriveSightingHazards, drawnHazardOf } from './lib/sightingHazards';
import { NO_PAGE, signedOut } from './lib/signedIn';
import { activateOnEvidence } from './lib/standing';
import { chipInput } from './lib/validators';
import { authorRemovePost } from './moderation';

/**
 * The Post a legacy Report gets: the one-body Post `posts.create` would have written. Pure, so the
 * backfill and its test agree on the shape.
 */
export function legacyPostFor(report: Doc<'reports'>): Omit<Doc<'posts'>, '_id' | '_creationTime'> {
  return {
    authorId: report.authorId,
    reportIds: [report._id],
    photoIds: report.photoIds,
    latestSkateEndTime: report.skateEndTime,
    moderationStatus: report.moderationStatus,
    createdAt: report.createdAt,
    updatedAt: report.updatedAt,
    ...(report.editedAt !== undefined ? { editedAt: report.editedAt } : {}),
  };
}

/**
 * The transactional Post create (A10 §2.4 / D186): the title, the prose and one or more Reports
 * inline, one Post key for the offline queue, a per-Report key beside each member. All in one
 * transaction — a Post-less Report can never exist, and "a Post requires a Report" is enforced
 * rather than hoped. The create-only rules (D189, D199) apply to every member; see
 * `lib/reportWrite.ts` for the path and `reports.create` for the one-Report form of it.
 */
export const create = mutation({
  args: { ...postArgs, shareToGroups: v.optional(v.boolean()) },
  handler: async (ctx, { shareToGroups, ...args }) => {
    // A retried create (the same key, a lost ack) is not a second press: the first try alone may
    // start a share, so a share canceled in between (from another tab, say) never starts again.
    const retried =
      args.idempotencyKey !== undefined &&
      (await ctx.db
        .query('posts')
        .withIndex('by_idempotency_key', (q) => q.eq('idempotencyKey', args.idempotencyKey))
        .unique()) !== null;
    const created = await createPost(ctx, args);
    if (shareToGroups !== true) return created;
    if (retried) {
      // The first try's outcome, as far as the post still has one: its share, if it still waits.
      const latest = await latestShareOf(ctx, created.postId);
      if (latest?.status !== 'waiting') return created;
      return { ...created, share: { kind: 'started' as const, sendAfter: latest.sendAfter } };
    }
    // "Post and share" (B08-3b, D451): the post stands whatever the share's answer; a refusal comes
    // back with its words for the toast, and the post opens on its share waiting otherwise.
    const profile = await requireContributor(ctx);
    const post = await ctx.db.get(created.postId);
    if (!post) return created;
    const started = await startAndSchedule(ctx, profile, post, Date.now());
    if (started.kind === 'started') {
      return { ...created, share: { kind: 'started' as const, sendAfter: started.sendAfter } };
    }
    return { ...created, share: { kind: 'refused' as const, message: started.message } };
  },
});

/**
 * An author editing their Post's words (A10-3): the title and the prose, last-write-wins like
 * `reports.update` — an omitted field is a cleared one. What the Post said before goes to
 * `contentRevisions` first, in the same transaction (`editPostWords`). Members are edited through
 * `reports.update`, which takes the Post's words too, so the sheet's *Save changes* is one
 * transaction; a Post never gains a Report after it is created (founder call
 * 2026-09-21: new Reports come as new Posts — notifications fire at create, the sort key would
 * jump, and anything keyed on a Post later would muddy).
 */
export const update = mutation({
  args: { postId: v.id('posts'), title: v.optional(v.string()), body: v.optional(v.string()) },
  handler: async (ctx, { postId, title, body }) => {
    const profile = await requireContributor(ctx);
    await editPostWords(ctx, postId, { title, body }, profile, Date.now());
    return postId;
  },
});

/**
 * One Report's sighting pins on their own (B07, D3): the open water and skim its located sightings
 * imply, filed as the Post would have filed them but without the Post. The queue sends this when
 * `create` failed inside the server — a Post too heavy for one transaction — so what a person saw
 * reaches the map while their draft waits. Each pin comes back with its sighting's key, so the
 * draft attaches only those whose sighting it still has; a later create finds each sighting's pin
 * by its key and files none twice.
 *
 * The rules are a hazard's: never limited (D3), refused to a minor and to a person whose hazard
 * posting is restricted. `idempotencyKey` is the Report's own; each pin is keyed by it and its
 * sighting (`sightingPinKey`), so a retry returns the pins the first try filed, and files only what
 * a sighting changed since now asks for. `coveredBy` is the Report's bundled hazards, and a pin one
 * covers is not filed again — but only one the Post would attach covers (`isBundleableHazard`: the
 * author's own on this lake, on the map, not merged away nor another report's), so a hazard hidden
 * since it was bundled never stands in for a sighting's warning, and the two paths file the same.
 *
 * Returns one entry per sighting it settled: the key, and the pin's surviving id, or no id when the
 * sighting needed no pin of its own (a covering hazard, one they said it is, no shape, no room).
 */
export const fileSightingPins = mutation({
  args: {
    waterBodyId: v.id('waterBodies'),
    idempotencyKey: v.string(),
    /** When they got off the ice, which dates the pins; an app that predates it sends none. */
    skateEndTime: v.optional(v.number()),
    observedFrom: reportContent.observedFrom,
    sightings: v.array(chipInput(SIGHTINGS)),
    sameAs: reportContent.sameAs,
    coveredBy: v.optional(v.array(v.id('hazards'))),
  },
  handler: async (ctx, args): Promise<{ key: string; id?: Id<'hazards'> }[]> => {
    const profile = await requireContributor(ctx);
    const now = Date.now();
    // The sightings as a Report's (located, capped, and seen from where they could be), before any read.
    const result = validateReportInput(
      {
        waterBodyId: args.waterBodyId,
        // Refused in the future and never for its age: what they saw goes on the map, dated and faded, even
        // where the Post it came with is a day too late.
        skateEndTime: args.skateEndTime ?? now,
        ...(args.observedFrom !== undefined ? { observedFrom: args.observedFrom } : {}),
        sightings: args.sightings,
      },
      { now },
    );
    if (!result.ok) {
      throw new ConvexError({
        code: 'invalid_report',
        message: reportErrorWords(result.errors),
        errors: result.errors.map((e) => `${e.field}: ${e.message}`),
      });
    }
    const coveredBy = [...new Set(args.coveredBy ?? [])];
    if (coveredBy.length > HAZARD_MAX_PER_REPORT) {
      throw new ConvexError('Too many hazards for one report');
    }

    // A retry returns what the first try filed: the pins under these keys, through any merge since.
    const sightings = result.normalized.sightings ?? [];
    const keyOf = (sighting: (typeof sightings)[number]) =>
      sightingPinKey(args.idempotencyKey, args.waterBodyId, sighting);
    const settled = new Map<string, Id<'hazards'> | null>();
    for (const sighting of sightings) {
      const key = keyOf(sighting);
      if (settled.has(key)) continue;
      const pin = await ctx.db
        .query('hazards')
        .withIndex('by_idempotency_key', (q) => q.eq('idempotencyKey', key))
        .first();
      if (!pin) continue;
      if (pin.createdByUserId !== profile._id) throw new ConvexError('Idempotency key conflict');
      settled.set(key, (await resolveHazardSurvivor(ctx, pin._id))?._id ?? pin._id);
    }
    // One entry for each open water or thin ice sighting with a place, as the phone keys them.
    const candidates = new Set(sightingPinKeys(args.idempotencyKey, args.waterBodyId, sightings));
    const entries = () =>
      [...settled].flatMap(([key, id]) =>
        candidates.has(key) ? [id === null ? { key } : { key, id }] : [],
      );
    // Nothing new asked for: the replay, before any gate (as `hazards.create` replays).
    if (sightings.every((s) => settled.has(keyOf(s)) || !sightingsMakePins([s]))) {
      return entries();
    }

    if (isMinor(profile.dateOfBirth, now)) {
      throw new ConvexError('Users under 18 cannot post hazards');
    }
    assertCanPostHazards(profile);
    const body = await resolveSurvivor(ctx, args.waterBodyId);
    if (!body || !isListed(body)) throw new ConvexError('Water body not found');

    const covered = await Promise.all(coveredBy.map((id) => ctx.db.get(id)));
    const drawn = covered.flatMap((h) =>
      isBundleableHazard(h, profile._id, body._id) ? [drawnHazardOf(h)] : [],
    );
    const filedBefore = new Set([...settled.values()].filter((id) => id !== null)).size;
    const pins = await deriveSightingHazards(ctx, {
      body,
      sightings,
      sameAs: args.sameAs,
      drawn,
      authorId: profile._id,
      now,
      drawnInReport: args.idempotencyKey,
      ...(args.skateEndTime !== undefined ? { seenAt: args.skateEndTime } : {}),
      budget: HAZARD_MAX_PER_REPORT - coveredBy.length - filedBefore,
      // The lake is held: it wakes once, and its card is recomputed once, below.
      inPost: true,
      keyOf,
      filed: (sighting) => settled.has(keyOf(sighting)),
      settled,
    });
    if (pins.length > 0) {
      await activateOnEvidence(ctx, body._id, 'hazard', body);
      // No library fact counts hazards: the summary only (B01-3b), as `hazards.create` does.
      await recomputeBodySummary(ctx, body._id, now, undefined, false);
    }
    return entries();
  },
});

/**
 * An author deleting their own Post (A10-3): the Post and every member Report, soft, each with
 * an `author_delete` audit row (see `authorRemovePost`).
 */
export const remove = mutation({
  args: { postId: v.id('posts') },
  handler: async (ctx, { postId }) => {
    const profile = await requireProfile(ctx);
    const existing = await ctx.db.get(postId);
    if (!existing) throw new ConvexError('Post not found');
    if (existing.authorId !== profile._id)
      throw new ConvexError('Only the author can delete a post');
    await authorRemovePost(ctx, existing, profile, Date.now());
    return postId;
  },
});

/**
 * The global cross-body **newsfeed** (Phase 05, D28; a Post feed since A10 / D186) — every visible
 * Post, freshest **skate-end time** first (`latestSkateEndTime`, the max over its visible members),
 * paginated (`usePaginatedQuery`). All reports are public (D13) and a **block never hides a report**
 * (D3, safety-first), so the gate is moderation-only; a blocked author's Post is still returned,
 * carrying `blocked: true` for author de-emphasis + the "Blocked" chip. Each page item is a
 * `PostCardData`: the author's title and prose over the member Reports as `FeedCardData` (survivor
 * body name + point-derived place, author, photo thumbnails) — bounded by page size × members.
 *
 * **Filters stay per-Report (A10 §2.4).** An optional `filters` blob narrows each Post's members via
 * the shared `reportMatchesFeed` (include-unknown for optional attributes; distance is hard and
 * favorites are exempt). A Post appears with only its matching Reports under the header, and not at
 * all when none match; the `posts` indexes carry no filter columns. Favorites carry `isFavorite: true`
 * and the page stays **newest skate first**: the client lifts the ones `listFavoritePosts` names to
 * the top of their recency section (`latestFeedSections`, D292), since a page reordered here split
 * "Today" around older favorites. With no filters the result is exactly the Phase 05 feed, one Post
 * per Report.
 *
 * Narrowing runs *after* `paginate`, so a heavily filtered page can come back short (even empty)
 * with `isDone: false` — `usePaginatedQuery` keeps loading; the client requests the next page. (The
 * moderation gate stays in-index precisely because *it* could empty every page; user filters can't
 * strand the same way since the cursor still advances through visible Posts. A Post whose every
 * member a moderator hid on its own is dropped here too — rare, and the cursor still advances.)
 *
 * **The skater filter (B03 §11)** is its own argument rather than a field of `filters`: `filters` is
 * the saved preference the map also reads (D166), and "show me this person" is a question about one
 * page. It lists one person's Posts, so it answers to the profile's rule, not the feed's
 * (`resolveFeedSkater`): when it can't be honored the page is empty with `skaterUnavailable: true`,
 * and without it the result is what it always was. The season falls back to the newest this skater
 * posted in, for the same reason the whole feed's does.
 */
export const listFeed = query({
  args: {
    paginationOpts: paginationOptsValidator,
    filters: v.optional(v.any()),
    /** Browse one season explicitly. Absent ⇒ {@link servedFeedSeason} decides — see its note. */
    season: v.optional(v.number()),
    /** Only this skater's Posts, by username. Absent or blank ⇒ everyone's. */
    skater: v.optional(v.string()),
    /**
     * The last Post of the page without its Reports: what a client asks for once one alone couldn't be read (D705).
     * A page is live, and any before it are newer and came in since, so nobody has tried those: they come whole.
     */
    plain: v.optional(v.boolean()),
  },
  handler: async (ctx, { paginationOpts, filters: rawFilters, season, skater, plain }) => {
    if (await signedOut(ctx))
      return { ...NO_PAGE, season: seasonOf(Date.now()), isPastSeason: false };
    const viewer = await loadFeedViewer(ctx, rawFilters);
    const skaterId = await resolveFeedSkater(ctx, skater, viewer.caches.viewer ?? null);

    // Which season this page is actually serving (D63) — either the one asked for or the newest one
    // that has anything in it. Resolved before the read so every page of a scroll agrees.
    const current = seasonOf(viewer.now);
    const served =
      season !== undefined && isBrowsableSeason(season)
        ? season
        : await servedFeedSeason(ctx, current, skaterId ?? undefined);
    if (skaterId === null) {
      return {
        page: [] as PostCardData[],
        isDone: true,
        continueCursor: '',
        season: served,
        isPastSeason: served !== current,
        skaterUnavailable: true as const,
      };
    }

    // Moderation-only gate (D32), applied *in* the index rather than after `paginate`. The season
    // bound rides the same index's range field, so it narrows the read rather than filtering its
    // output — the one gate that could empty every page stays in-index for the documented reason.
    // One skater's Posts read that person's own index instead, with the gate as a filter: their
    // hidden Posts are few, and `paginate` applies it before it counts a page.
    const result = await (skaterId === undefined
      ? ctx.db
          .query('posts')
          .withIndex('by_moderation_and_latest_skate_end_time', (q) =>
            q
              .eq('moderationStatus', 'visible')
              .gte('latestSkateEndTime', seasonStartMs(served))
              .lt('latestSkateEndTime', seasonEndMs(served)),
          )
      : ctx.db
          .query('posts')
          .withIndex('by_author_latest_skate_end_time', (q) =>
            q
              .eq('authorId', skaterId)
              .gte('latestSkateEndTime', seasonStartMs(served))
              .lt('latestSkateEndTime', seasonEndMs(served)),
          )
          .filter((q) => q.eq(q.field('moderationStatus'), 'visible'))
    )
      .order('desc')
      .paginate(paginationOpts);

    // A page heavy with Reports is sent back to be read in two (D705), which every client's paging does on
    // its own, and again until each part fits. Only where there's a place to split at: with none, a
    // client would wait on it for good.
    if (plain !== true && postsThatFit(result.page) < result.page.length && result.splitCursor) {
      return {
        ...result,
        page: [] as PostCardData[],
        pageStatus: 'SplitRequired' as const,
        season: served,
        isPastSeason: served !== current,
      };
    }
    const page: PostCardData[] = [];
    for (const post of result.page) {
      const bare = plain === true && post === result.page[result.page.length - 1];
      const card = await (bare ? toPlainPostCard : toPostCard)(ctx, post, viewer);
      if (card) page.push(card);
    }
    // `season` + `isPastSeason` are what let the client label the fallback instead of silently mixing
    // two winters. Sent on every page so a client that started mid-scroll still knows what it's showing.
    return {
      ...result,
      page: withLeftOut(page, viewer),
      season: served,
      isPastSeason: served !== current,
    };
  },
});

/** The most favorites (lakes and bays together) `listFavoritePosts` reads from, newest first. */
export const FAVORITE_SOURCES_CAP = 25;
/** Distinct Reports it looks at per section, past the ones a filter or a repeat Post discards. */
const FAVORITE_CANDIDATES_PER_SECTION = 3 * FAVORITE_LIFT_PER_SECTION;
/**
 * Cards it hydrates in all: each is `listFeed`'s per-Post cost (members, photos, tracks), so the
 * whole read stays near two pages of the feed however the filters fall.
 */
export const FAVORITE_HYDRATIONS_CAP = 40;

/**
 * The viewer's favorite Posts that Latest lifts to the top of their recency sections, read up front
 * (D292): up to `FAVORITE_LIFT_PER_SECTION` per section, newest first. A favorite paged in
 * after its section drew would land above where the reader is scrolled, unseen, so the client lifts
 * only these (`latestFeedSections`); any other favorite keeps its time slot and its star.
 *
 * **The same Posts `listFeed` would show, by the same code.** The same season (D63), the moderation
 * gate, and every card through `toPostCard` under the same filters; a Post is returned only while
 * `toPostCard` still calls it a favorite, so a lake favorite whose only member the filters hid is
 * not here. No skater argument: one skater's list promises newest first and lifts nothing.
 *
 * **Bounded, per section.** For each section's window (`favoriteReadWindows`) it reads each of the
 * viewer's newest {@link FAVORITE_SOURCES_CAP} favorites' newest few visible Reports (a lake by its
 * Reports, a bay by the `reportSubAreas` join), walks the distinct Reports newest first, and builds a
 * card only for a Post that could still rank in its section's newest five; at most
 * {@link FAVORITE_HYDRATIONS_CAP} cards are built in all, with a
 * reserve kept for each later section so one section's rejects can't spend another's. A Post is
 * placed by its own newest member, which may be newer than the favorite Report that found it.
 * Reading a section at a time keeps one busy lake's Today from crowding out every older section.
 */
export const listFavoritePosts = query({
  args: {
    filters: v.optional(v.any()),
    /** Browse one season explicitly. Absent ⇒ {@link servedFeedSeason} decides, as for `listFeed`. */
    season: v.optional(v.number()),
  },
  handler: async (ctx, { filters: rawFilters, season }) => {
    if (await signedOut(ctx)) return [] as PostCardData[];
    const viewer = await loadFeedViewer(ctx, rawFilters);
    const profile = viewer.caches.viewer;
    if (!profile) return [] as PostCardData[];
    const favorites = await ctx.db
      .query('waterBodyFavorites')
      .withIndex('by_user', (q) => q.eq('userId', profile._id))
      .collect();
    if (favorites.length === 0) return [] as PostCardData[];
    const sources = favorites
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, FAVORITE_SOURCES_CAP);
    const current = seasonOf(viewer.now);
    const served =
      season !== undefined && isBrowsableSeason(season)
        ? season
        : await servedFeedSeason(ctx, current);
    const seasonStart = seasonStartMs(served);
    const seasonEnd = seasonEndMs(served);

    const kept = new Map<number, { card: PostCardData; createdAt: number }[]>();
    const seen = new Set<Id<'posts'>>();
    let hydrations = 0;
    const windows = favoriteReadWindows(viewer.now);
    // The windows are judged at this run's `now`; Convex doesn't re-run a query because time passed,
    // so a quiet afternoon can leave them hours old, and they're 24 hours each where a section is a day.
    // The client sections by its own clock and calendar and holds each to the cap: at worst a section
    // lifts a few fewer, or an older one where a newer kept its time slot, never one above a newer section.
    for (const [w, window] of windows.entries()) {
      // A section may spend the card budget down to a reserve for each section after it, enough to
      // fill that one's cap when nothing is filtered out: a filter that rejects most of Today reads
      // past its rejects, but can't spend an older section's share.
      const budgetEnd =
        FAVORITE_HYDRATIONS_CAP - FAVORITE_LIFT_PER_SECTION * (windows.length - w - 1);
      if (hydrations >= budgetEnd) continue;
      const lo = Math.max(window.startMs, seasonStart);
      const hi = Math.min(window.endMs, seasonEnd);
      if (lo >= hi) continue;
      // Keyed by Report: a bay favorite of a favorite lake finds the same Report twice.
      const candidates = new Map<string, { t: number; report: Doc<'reports'> | Id<'reports'> }>();
      for (const source of sources) {
        if (source.subAreaId === undefined) {
          const rows = await ctx.db
            .query('reports')
            .withIndex('by_water_body_moderation_and_skate_end_time', (q) =>
              q
                .eq('waterBodyId', source.waterBodyId)
                .eq('moderationStatus', 'visible')
                .gte('skateEndTime', lo)
                .lt('skateEndTime', hi),
            )
            .order('desc')
            .take(FAVORITE_CANDIDATES_PER_SECTION);
          for (const r of rows) candidates.set(r._id, { t: r.skateEndTime, report: r });
        } else {
          const subAreaId = source.subAreaId;
          const rows = await ctx.db
            .query('reportSubAreas')
            .withIndex('by_sub_area_moderation_skate_end', (q) =>
              q
                .eq('subAreaId', subAreaId)
                .eq('moderationStatus', 'visible')
                .gte('skateEndTime', lo)
                .lt('skateEndTime', hi),
            )
            .order('desc')
            .take(FAVORITE_CANDIDATES_PER_SECTION);
          for (const r of rows) {
            if (!candidates.has(r.reportId)) {
              candidates.set(r.reportId, { t: r.skateEndTime, report: r.reportId });
            }
          }
        }
      }
      const ordered = [...candidates.values()].sort((a, b) => b.t - a.t);
      for (const candidate of ordered.slice(0, FAVORITE_CANDIDATES_PER_SECTION)) {
        if (hydrations >= budgetEnd) break;
        const report =
          typeof candidate.report === 'string'
            ? await ctx.db.get(candidate.report)
            : candidate.report;
        const postId = report?.postId;
        if (postId === undefined || seen.has(postId)) continue;
        seen.add(postId);
        const post = await ctx.db.get(postId);
        if (post?.moderationStatus !== 'visible') continue;
        if (post.latestSkateEndTime < seasonStart || post.latestSkateEndTime >= seasonEnd) continue;
        // Walked by the favorite Report's time, but placed and ranked by the Post's newest member, so
        // a later candidate can still be newer than a full section's five: only one that can't be is
        // skipped, before its card is built.
        const placed = kept.get(favoriteWindowAt(post.latestSkateEndTime, windows)) ?? [];
        const fifthNewest = placed.map((k) => k.card.latestSkateEndTime).sort((a, b) => b - a)[
          FAVORITE_LIFT_PER_SECTION - 1
        ];
        if (fifthNewest !== undefined && fifthNewest >= post.latestSkateEndTime) continue;
        hydrations++;
        const card = await toPostCard(ctx, post, viewer);
        if (!card?.isFavorite) continue;
        // Placed by its own newest member, which can be a newer section than the window that found
        // it; every section keeps its newest five at the end, whichever window found them.
        const key = favoriteWindowAt(card.latestSkateEndTime, windows);
        kept.set(key, [...(kept.get(key) ?? []), { card, createdAt: post._creationTime }]);
      }
    }
    // Newest skate first, ties newest-created first: the order `listFeed`'s index reads them in.
    const newestFirst = (
      a: { card: PostCardData; createdAt: number },
      b: { card: PostCardData; createdAt: number },
    ) => b.card.latestSkateEndTime - a.card.latestSkateEndTime || b.createdAt - a.createdAt;
    return [...kept.values()]
      .flatMap((list) => list.sort(newestFirst).slice(0, FAVORITE_LIFT_PER_SECTION))
      .sort(newestFirst)
      .map(({ card }) => card);
  },
});

/** Matches read per search. Each is one document read, before a page's cards are hydrated. */
const SEARCH_MATCH_CAP = 100;
const SEARCH_QUERY_MAX_CHARS = 200;
const SEARCH_PAGE_MAX = 50;

type SearchKey = { latestSkateEndTime: number; _id: string };

/** Newest skate first, then a stable tie-break, so a cursor can find its place again. */
function compareNewestFirst(a: SearchKey, b: SearchKey): number {
  return (
    b.latestSkateEndTime - a.latestSkateEndTime || (a._id < b._id ? 1 : a._id > b._id ? -1 : 0)
  );
}

function searchCursor(post: SearchKey): string {
  return `${post.latestSkateEndTime}:${post._id}`;
}

/**
 * Where a search page starts: the first match after the cursor's place in the order. A place rather
 * than a row, because this is a live query: a Post hidden or edited mid-scroll can leave the matches,
 * and looking for it by id would start the list over.
 */
function searchPageStart(matches: readonly SearchKey[], cursor: string | null): number {
  if (cursor === null) return 0;
  const split = cursor.indexOf(':');
  const place = {
    latestSkateEndTime: Number(cursor.slice(0, split)),
    _id: cursor.slice(split + 1),
  };
  const next = matches.findIndex((post) => compareNewestFirst(place, post) < 0);
  return next === -1 ? matches.length : next;
}

/**
 * Text search over Latest (B03 §11, board 4.9): the Posts whose words mention the term, newest skate
 * first, under the viewer's filters. It reads `posts.searchText` — the title, the prose and the
 * visible members' typed words (`postSearchText`).
 *
 * **The same visibility as `listFeed`, by the same code.** The moderation gate is in the index, and
 * every result goes through `toPostCard`, so a member a moderator hid or a body a takedown removed
 * drops out exactly as it does from the feed. A blocked author's Post is still returned, with
 * `blocked: true` (D3), and a private author's too (D13): a search finds reports, it doesn't list a
 * person. `skater` narrows to one person, and that does answer to the profile's rule, as in `listFeed`.
 *
 * **Why the pages are built here.** A search index only returns relevance order, and the board reads
 * "newest first", so this takes the most relevant {@link SEARCH_MATCH_CAP} Posts, sorts those by skate
 * time and pages through them with its own cursor. Only the page's cards are hydrated. Past the cap
 * `truncated` says so rather than letting the list read as everything (D5). `matched` counts Posts
 * before the viewer's filters, so it is only "N reports mention this" when no filter is on. Every
 * season is searched: asking for a word is going to look on purpose (D63), and the card shows its date.
 */
export const searchFeed = query({
  args: {
    query: v.string(),
    paginationOpts: paginationOptsValidator,
    filters: v.optional(v.any()),
    /** Only this skater's Posts, by username (see `listFeed`). */
    skater: v.optional(v.string()),
    /** The Posts without their Reports (see `listFeed`). */
    plain: v.optional(v.boolean()),
  },
  handler: async (ctx, { query: rawQuery, paginationOpts, filters, skater, plain }) => {
    const nothing = {
      page: [] as PostCardData[],
      isDone: true,
      continueCursor: '',
      matched: 0,
      truncated: false,
    };
    if (await signedOut(ctx)) return nothing;
    const term = rawQuery.trim().slice(0, SEARCH_QUERY_MAX_CHARS);
    if (term === '') return nothing;

    const viewer = await loadFeedViewer(ctx, filters);
    const skaterId = await resolveFeedSkater(ctx, skater, viewer.caches.viewer ?? null);
    if (skaterId === null) return { ...nothing, skaterUnavailable: true as const };

    const hits = await ctx.db
      .query('posts')
      .withSearchIndex('search_text', (s) => {
        const visible = s.search('searchText', term).eq('moderationStatus', 'visible');
        return skaterId === undefined ? visible : visible.eq('authorId', skaterId);
      })
      .take(SEARCH_MATCH_CAP + 1);
    const truncated = hits.length > SEARCH_MATCH_CAP;
    const matches = hits.slice(0, SEARCH_MATCH_CAP).sort(compareNewestFirst);

    const start = searchPageStart(matches, paginationOpts.cursor);
    const size = Math.min(Math.max(1, paginationOpts.numItems), SEARCH_PAGE_MAX);
    // The pages are cut here, so one heavy with Reports just ends sooner (D705).
    const asked = matches.slice(start, start + size);
    const posts = plain === true ? asked : asked.slice(0, postsThatFit(asked));

    const page: PostCardData[] = [];
    for (const post of posts) {
      const bare = plain === true && post === posts[posts.length - 1];
      const card = await (bare ? toPlainPostCard : toPostCard)(ctx, post, viewer);
      if (card) page.push(card);
    }
    const last = posts[posts.length - 1];
    return {
      page: withLeftOut(page, viewer),
      isDone: start + posts.length >= matches.length,
      continueCursor: last ? searchCursor(last) : '',
      matched: matches.length,
      truncated,
    };
  },
});

/**
 * The Post a Report belongs to, as the report detail shows it (A10 §12.1): the author's title and
 * prose — the words the Report was posted with — and the other lakes in the same Post, so a reader
 * on one leg of a multi-lake day can step to the others. Moderation-gated like the Report itself:
 * a hidden Post (or one whose Report is hidden) is `null`, and hidden siblings are not listed. The
 * Report's own visibility is the caller's check (`reports.get`); this only adds to it.
 */
export const getForReport = query({
  args: { reportId: v.id('reports') },
  handler: async (ctx, { reportId }) => {
    if (await signedOut(ctx)) return null;
    const report = await ctx.db.get(reportId);
    if (!report || report.postId === undefined) return null;
    // Gated here as well as on `reports.get`: this is its own public query, and a hidden Report's
    // id must not be a handle to the Post's words and its siblings.
    if (report.moderationStatus !== 'visible') return null;
    const post = await ctx.db.get(report.postId);
    if (post?.moderationStatus !== 'visible') return null;
    const siblings: { reportId: Id<'reports'>; bodyName: string; skateEndTime: number }[] = [];
    const bodyInfo = new Map();
    for (const id of post.reportIds) {
      if (id === reportId) continue;
      const sibling = await ctx.db.get(id);
      if (sibling?.moderationStatus !== 'visible') continue;
      const body = await bodyInfoFor(ctx, sibling.waterBodyId, bodyInfo);
      if (body.standing === 'removed') continue;
      siblings.push({ reportId: id, bodyName: body.name, skateEndTime: sibling.skateEndTime });
    }
    return {
      postId: post._id,
      ...(post.title !== undefined ? { title: post.title } : {}),
      ...(post.body !== undefined ? { body: post.body } : {}),
      siblings,
    };
  },
});

/**
 * One Post per Report that has none (A10-1 backfill). Paginated over the report table and
 * self-scheduling; idempotent, because a Report with a `postId` is skipped, so a re-run after a
 * partial pass finishes the rest and a run on a finished deployment is a no-op. Also stamps
 * `photos.reportId` on the Report's photos — the back-link `reports.create` and `reports.update`
 * write for every list they store (`syncReportPhotoLinks`).
 *
 * **A photo two legacy reports both list** cannot be back-linked to both. Nothing before A10 stopped
 * an author attaching one photo id to two of their reports, so the case is possible in principle,
 * though no deployment holds one (dev: two reports, no photos; prod: uninitialized). The pass does
 * not guess: the earlier report — table order is creation order — keeps the link, and the id is
 * returned in `photosShared` so the operator sees it rather than a silent skip. `reports.update`
 * refuses to add such a photo to a further report, so the set can only shrink.
 *
 * `pnpm exec convex run posts:backfillFromReports`.
 */
export const backfillFromReports = internalMutation({
  args: { cursor: v.optional(v.string()), batchSize: v.optional(v.number()) },
  handler: async (ctx, { cursor, batchSize }) => {
    const page = await ctx.db
      .query('reports')
      .paginate({ cursor: cursor ?? null, numItems: Math.min(500, Math.max(1, batchSize ?? 100)) });
    let created = 0;
    let photosStamped = 0;
    const photosShared: Id<'photos'>[] = [];
    for (const report of page.page) {
      if (report.postId !== undefined) continue;
      const postId: Id<'posts'> = await ctx.db.insert('posts', legacyPostFor(report));
      await ctx.db.patch(report._id, { postId });
      await refreshPostSearchText(ctx, postId);
      created++;
      for (const photoId of new Set(report.photoIds)) {
        const photo = await ctx.db.get(photoId);
        if (!photo) continue;
        if (photo.reportId === undefined) {
          await ctx.db.patch(photoId, { reportId: report._id });
          photosStamped++;
        } else if (photo.reportId !== report._id) {
          photosShared.push(photoId);
        }
      }
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.posts.backfillFromReports, {
        cursor: page.continueCursor,
        ...(batchSize !== undefined ? { batchSize } : {}),
      });
    }
    return { scanned: page.page.length, created, photosStamped, photosShared, isDone: page.isDone };
  },
});

/**
 * Give every existing Post its `searchText` (B03 §11). Paginated and self-scheduling; idempotent, since
 * a Post whose text is already right writes nothing, so a re-run finishes what a partial pass left.
 * Search works before it has run, and just can't find the older Posts. Each Post costs a read per
 * member, at most `POST_MAX_REPORTS`, and each can want its place on a long shore measured (about 2 ms), so a
 * batch of 10 stays inside one transaction.
 *
 * `pnpm exec convex run posts:backfillSearchText`, after the schema that adds the field has deployed.
 */
export const backfillSearchText = internalMutation({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, { cursor }) => {
    const page = await ctx.db.query('posts').paginate({ cursor: cursor ?? null, numItems: 10 });
    for (const post of page.page) await refreshPostSearchText(ctx, post._id);
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.posts.backfillSearchText, {
        cursor: page.continueCursor,
      });
    }
    return { scanned: page.page.length, isDone: page.isDone };
  },
});
