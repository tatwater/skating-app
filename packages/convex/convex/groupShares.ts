/**
 * **Sharing a post to the skating groups** (B08 §8, §17; D446, D451, D459, D460, D461, D462): the app's calls —
 * share, cancel, and the two reads the screens draw from — and the send's internal steps (claim,
 * maps, finish, release, watch). The rules are `lib/groupShares.ts`'s; the send itself is
 * `groupShareSend.send` (Node, for the map's rasterizer).
 */

import { GROUP_SHARE_FAILED_WHYS, POST_MAX_REPORTS } from '@skating/core';
import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import {
  internalMutation,
  internalQuery,
  type MutationCtx,
  mutation,
  type QueryCtx,
  query,
} from './_generated/server';
import { getCurrentProfile, requireContributor } from './lib/auth';
import {
  attachMaps as attachShareMaps,
  cancelShare,
  claimShare,
  deleteOrphanMapFiles,
  dropReportMapsPage,
  finishShare,
  GROUP_SHARE_WATCH_MS,
  latestShareOf,
  MAP_DELETE_LOUD_AFTER,
  mapDeleteDelayMs,
  outlineOf,
  postMarks,
  postReports,
  releaseShare,
  type ShareOffer,
  type ShareStart,
  type ShareView,
  shareOfferFor,
  shareThinIce,
  shareViewOf,
  startShare,
  watchShare,
} from './lib/groupShares';
import { literals } from './lib/validators';

/** Schedule a started share's send at `sendAfter` and its watch after that. */
export async function scheduleShare(
  ctx: MutationCtx,
  shareId: Id<'groupShares'>,
  sendAfter: number,
): Promise<void> {
  await ctx.scheduler.runAt(sendAfter, internal.groupShareSend.send, { shareId });
  await ctx.scheduler.runAt(sendAfter + GROUP_SHARE_WATCH_MS, internal.groupShares.watch, {
    shareId,
    attempt: 1,
  });
}

/**
 * Start a share and schedule it, for a caller that already holds the post's author: `posts.create`
 * (the sheet's "Post and share") and {@link share}.
 */
export async function startAndSchedule(
  ctx: MutationCtx,
  profile: Parameters<typeof startShare>[1],
  post: Parameters<typeof startShare>[2],
  now: number,
): Promise<ShareStart> {
  const started = await startShare(ctx, profile, post, now);
  if (started.kind === 'started') await scheduleShare(ctx, started.shareId, started.sendAfter);
  return started;
}

/**
 * **Share a post** (the own-report view's "Share to …"): the author only. A refusal throws its
 * words, for the toast.
 */
export const share = mutation({
  args: { postId: v.id('posts') },
  handler: async (ctx, { postId }): Promise<{ shareId: Id<'groupShares'>; sendAfter: number }> => {
    const profile = await requireContributor(ctx);
    const post = await ctx.db.get(postId);
    if (!post) throw new ConvexError('Post not found');
    const started = await startAndSchedule(ctx, profile, post, Date.now());
    if (started.kind === 'refused') throw new ConvexError(started.message);
    return { shareId: started.shareId, sendAfter: started.sendAfter };
  },
});

/** **Cancel a post's share** while it waits. Refused, with words for the toast, once it is going. */
export const cancel = mutation({
  args: { postId: v.id('posts') },
  handler: async (ctx, { postId }) => {
    const profile = await requireContributor(ctx);
    const post = await ctx.db.get(postId);
    if (!post || post.authorId !== profile._id) throw new ConvexError('Post not found');
    const latest = await latestShareOf(ctx, postId);
    if (latest?.status !== 'waiting') {
      throw new ConvexError('There’s no share waiting to cancel.');
    }
    if (!(await cancelShare(ctx, latest, Date.now()))) {
      throw new ConvexError('It’s already on its way, so it can’t be canceled now.');
    }
    return null;
  },
});

/**
 * `day`, on both share reads, is the page's US Eastern day (`useShareDay`): never read, it only makes
 * a new day a new read, so the day's three are counted again at midnight. Convex re-runs a read on a
 * change to what it read or to its arguments, never on the clock; the count itself is the server's.
 */
const pageDay = v.optional(v.number());

/**
 * **The post's share, for its author** (9.1–9.4): the newest share, and the offer for another.
 * `null` for anyone else, and when there is nothing to show (sharing off, no group, never shared).
 */
export const forPost = query({
  args: { postId: v.id('posts'), day: pageDay },
  handler: async (
    ctx,
    { postId },
  ): Promise<{
    share: ShareView | null;
    offer: ShareOffer | null;
    lakes: number;
    /** The email carries the thin-ice warning for one of its reports (D502, D718), so the author is told it does. */
    thinIce: boolean;
  } | null> => {
    const profile = await getCurrentProfile(ctx);
    if (!profile) return null;
    const post = await ctx.db.get(postId);
    if (!post || post.authorId !== profile._id) return null;
    const latest = await latestShareOf(ctx, postId);
    const share = latest ? await shareViewOf(ctx, latest) : null;
    const reports = await postReports(ctx, post);
    const offer = await shareOfferFor(
      ctx,
      profile,
      reports.map((r) => r.waterBodyId),
      Date.now(),
    );
    if (!share && !offer) return null;
    return {
      share,
      offer,
      lakes: new Set(reports.map((r) => r.waterBodyId)).size,
      thinIce: await anyThinIce(ctx, reports, profile),
    };
  },
});

/** Would the email warn of thin ice for any of these, as its claim would tell it now? */
async function anyThinIce(
  ctx: QueryCtx,
  reports: readonly Doc<'reports'>[],
  author: Doc<'profiles'>,
): Promise<boolean> {
  const marks = postMarks();
  for (const report of reports)
    if ((await shareThinIce(ctx, report, author, marks)).warning !== null) return true;
  return false;
}

/** **The sheet's offer** (the New Report sheet's checkbox): the groups the lakes chosen go to. */
export const sheetOffer = query({
  args: { waterBodyIds: v.array(v.id('waterBodies')), day: pageDay },
  handler: async (ctx, { waterBodyIds }): Promise<ShareOffer | null> => {
    const profile = await getCurrentProfile(ctx);
    if (!profile || waterBodyIds.length === 0) return null;
    // More lakes than a post holds reports are no sheet's.
    return await shareOfferFor(ctx, profile, waterBodyIds.slice(0, POST_MAX_REPORTS), Date.now());
  },
});

// ── The send's steps ─────────────────────────────────────────────────────────────────────────────

/** The send's claim: see `lib/groupShares.claimShare`. */
export const claim = internalMutation({
  args: { shareId: v.id('groupShares') },
  handler: (ctx, { shareId }) => claimShare(ctx, shareId, Date.now()),
});

/** The send's stored maps, kept while its claim stands. */
export const attachMaps = internalMutation({
  args: {
    shareId: v.id('groupShares'),
    claimedAt: v.number(),
    maps: v.array(v.object({ reportId: v.id('reports'), storageId: v.id('_storage') })),
  },
  handler: (ctx, { shareId, claimedAt, maps }) => attachShareMaps(ctx, shareId, claimedAt, maps),
});

/** The send's answer. */
export const finish = internalMutation({
  args: {
    shareId: v.id('groupShares'),
    claimedAt: v.number(),
    finish: v.union(
      v.object({
        kind: v.literal('sent'),
        groupIds: v.array(v.id('skatingGroups')),
        replyTo: v.string(),
      }),
      v.object({ kind: v.literal('failed'), why: literals(GROUP_SHARE_FAILED_WHYS) }),
    ),
  },
  handler: (ctx, { shareId, claimedAt, finish: outcome }) =>
    finishShare(ctx, shareId, claimedAt, outcome, Date.now()),
});

/** Let a claim go when the send learned nothing; the watch sends again. */
export const release = internalMutation({
  args: { shareId: v.id('groupShares'), claimedAt: v.number() },
  handler: (ctx, { shareId, claimedAt }) => releaseShare(ctx, shareId, claimedAt),
});

/** A lake's outline, for the send's map (read apart from the claim, so one lake per read). */
export const outline = internalQuery({
  args: { waterBodyId: v.id('waterBodies') },
  handler: (ctx, { waterBodyId }) => outlineOf(ctx, waterBodyId),
});

/**
 * An erased report's maps, off every share of its post (`erasure.eraseReport` schedules it): a page
 * of shares a run, going on until the last; then, if storage refused any file, the whole pass again
 * later (`cursor` back to the start, `stayed` the refusals counted so far in this pass).
 */
export const dropReportMaps = internalMutation({
  args: {
    postId: v.id('posts'),
    reportId: v.id('reports'),
    attempt: v.optional(v.number()),
    cursor: v.optional(v.union(v.string(), v.null())),
    stayed: v.optional(v.number()),
  },
  handler: async (ctx, { postId, reportId, attempt = 0, cursor = null, stayed = 0 }) => {
    const page = await dropReportMapsPage(ctx, postId, reportId, cursor);
    const refused = stayed + page.stayed;
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.groupShares.dropReportMaps, {
        postId,
        reportId,
        attempt,
        cursor: page.continueCursor,
        stayed: refused,
      });
      return;
    }
    if (refused === 0) return;
    // Storage refused a file: its share still lists it, and the pass runs again.
    // Never given up (a map whose report is gone must not stay served); loud once it's been days.
    if (attempt + 1 >= MAP_DELETE_LOUD_AFTER)
      console.error(
        `group share: ${refused} erased report map file(s) still not deleted; trying again`,
      );
    await ctx.scheduler.runAfter(mapDeleteDelayMs(attempt), internal.groupShares.dropReportMaps, {
      postId,
      reportId,
      attempt: attempt + 1,
    });
  },
});

/** Map files no share lists, deleted with retries (see `lib/groupShares.deleteOrphanMapFiles`). */
export const deleteMapFiles = internalMutation({
  args: { storageIds: v.array(v.id('_storage')), attempt: v.number() },
  handler: async (ctx, { storageIds, attempt }) => {
    const stayed = await deleteOrphanMapFiles(ctx, storageIds);
    if (stayed.length === 0) return;
    if (attempt + 1 >= MAP_DELETE_LOUD_AFTER)
      console.error(
        `group share: ${stayed.length} unlisted map file(s) still not deleted; trying again`,
      );
    await ctx.scheduler.runAfter(mapDeleteDelayMs(attempt), internal.groupShares.deleteMapFiles, {
      storageIds: stayed,
      attempt: attempt + 1,
    });
  },
});

/** A share's watch: see `lib/groupShares.watchShare`. */
export const watch = internalMutation({
  args: { shareId: v.id('groupShares'), attempt: v.number() },
  handler: async (ctx, { shareId, attempt }) => {
    const next = await watchShare(ctx, shareId, attempt, Date.now());
    if (next.kind === 'resend') {
      await ctx.scheduler.runAfter(0, internal.groupShareSend.send, { shareId });
      await ctx.scheduler.runAfter(GROUP_SHARE_WATCH_MS, internal.groupShares.watch, {
        shareId,
        attempt: next.attempt,
      });
    } else if (next.kind === 'later') {
      await ctx.scheduler.runAt(next.at, internal.groupShares.watch, { shareId, attempt });
    }
  },
});
