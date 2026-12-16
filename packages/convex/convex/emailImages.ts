/**
 * **Emailed images, for every inbox that keeps them** (B06-6, plan §3.5; D450): the keep run's
 * steps (claim, release, attach), its watch, the daily sweep over every lane, and the staff route's
 * read. The run itself is `emailImagesKeep.ts`, an action in Convex's Node.js runtime (so it is its
 * own file: a `"use node"` file holds actions only, and none of these may import it). The rules are
 * `lib/emailImages.ts`, each lane's binding in `lib/emailImageLanes.ts`; the route is
 * `GET /email-image` (`http.ts`, `lib/emailImageRoute.ts`). A call names its lane (one of
 * `lib/enums`' literals), read back through the registry (`emailImageLanes.of`, which refuses a name
 * with no binding); a message's id is a typed id of some lane's message table (`lib/enums`'
 * `EMAIL_IMAGE_LANE_TABLES`), which each binding tells from another lane's by `normalizeId`.
 *
 * **Never an image through a function's arguments.** No mutation, query or scheduled job here is
 * handed an image's bytes: the run fetches, cleans and stores them, and hands these steps only ids,
 * a type and sizes.
 *
 * Every name here is a scheduled reference (the run, its watch, the sweep's continuation): keep
 * them, or work in flight at a deploy never runs.
 */

import { cronReportOf, IMAGE_NOT_KEPT_REASONS, RETENTION_COUNTS } from '@skating/core';
import { v } from 'convex/values';
import { internal } from './_generated/api';
import { internalMutation, internalQuery } from './_generated/server';
import { addOrCarry, carriedAfterTick, carriedArg } from './cronRuns';
import { requireCapability } from './lib/auth';
import { emailImageLanes } from './lib/emailImageLanes';
import {
  attachImage,
  claimImage,
  imageToServe,
  releaseImage,
  SWEEP_JOB,
  sweepImages,
  watchImages,
} from './lib/emailImages';
import {
  emailImageLane,
  emailImageMessageId,
  keptImage,
  literals,
  storedTakenAt,
} from './lib/validators';

/** The next image of a message, claimed for this run (`claimImage`); `null` when none is left. */
export const claim = internalMutation({
  args: { lane: emailImageLane, messageId: emailImageMessageId, after: v.number() },
  handler: (ctx, { lane, messageId, after }) =>
    claimImage(ctx, emailImageLanes.of(lane), messageId, after, Date.now()),
});

/** A claim given back before anything was stored (`releaseImage`). */
export const release = internalMutation({
  args: {
    imageId: v.id('emailImages'),
    claimedAt: v.number(),
    why: v.union(literals(IMAGE_NOT_KEPT_REASONS), v.null()),
    // A cleaning's refusal's rule (core's `ImageCleanDetail`), kept on the row when core lists it.
    detail: v.optional(v.string()),
  },
  handler: (ctx, { imageId, claimedAt, why, detail }) =>
    releaseImage(ctx, emailImageLanes, imageId, claimedAt, why, detail),
});

/** A stored image attached to its message, or its file let go (`attachImage`). */
export const attach = internalMutation({
  args: {
    lane: emailImageLane,
    imageId: v.id('emailImages'),
    claimedAt: v.number(),
    storageId: v.id('_storage'),
    type: keptImage.fields.type,
    bytes: v.number(),
    width: v.number(),
    height: v.number(),
    // Optional for one deploy: a run that started before it was stored attaches without it.
    orientation: v.optional(v.number()),
    // The facts the run kept for its lane (`factsToStore`), checked again by the attach. A capture
    // time only: no lane keeps a position, so one handed here is refused at the boundary.
    facts: v.optional(v.object({ takenAt: v.optional(storedTakenAt) })),
  },
  handler: (ctx, { lane, ...args }) =>
    attachImage(ctx, emailImageLanes, { ...args, lane: emailImageLanes.of(lane).lane }, Date.now()),
});

/** **A message's watch**: a dead run reconciled, then the one later run, then not kept. */
export const watch = internalMutation({
  args: { lane: emailImageLane, messageId: emailImageMessageId, round: v.number() },
  handler: (ctx, { lane, messageId, round }) =>
    watchImages(ctx, emailImageLanes.of(lane), messageId, round, Date.now()),
});

/**
 * **The daily sweep** (Retention), over every lane: what no watch finished — dead runs' windows searched and their
 * rows settled, images still pending a day on listed not kept, doomed files deleted when due, and
 * rows whose message is gone let go, a kept one's file with it (`sweepImages`). While a pass made progress and has more,
 * the next pass is scheduled, carrying the drift check's place (`drift`, or `driftDone` once it is
 * through); a continuation's counts go to its tick's run (D376), or ride the chain (`carried`) while
 * that run is unwritten, so a quiet tick's passes reach the record once a pass changes something.
 * A failed delete is counted but is no change (core's `RETENTION_COUNTS`), so a night of only
 * those records no run, as in the photo sweeps.
 */
export const sweep = internalMutation({
  args: {
    now: v.optional(v.number()),
    tickAt: v.optional(v.number()),
    drift: v.optional(v.string()),
    driftDone: v.optional(v.literal(true)),
    /** The counts of a quiet tick and the quiet passes since, while its run is unwritten. */
    carried: carriedArg,
  },
  handler: async (ctx, args) => {
    const now = args.now ?? Date.now();
    const tickAt = args.tickAt ?? Date.now();
    const { more, drift, ...counts } = await sweepImages(
      ctx,
      emailImageLanes,
      now,
      args.driftDone === true ? false : (args.drift ?? null),
    );
    // A continuation adds to its tick's run, or carries its counts while that run is unwritten.
    const carried =
      args.tickAt === undefined
        ? carriedAfterTick(SWEEP_JOB, counts)
        : await addOrCarry(ctx, SWEEP_JOB, args.tickAt, counts, args.carried);
    if (more) {
      await ctx.scheduler.runAfter(0, internal.emailImages.sweep, {
        ...(args.now !== undefined ? { now: args.now } : {}),
        tickAt,
        ...(drift === false ? { driftDone: true as const } : drift === null ? {} : { drift }),
        ...(carried !== undefined ? { carried } : {}),
      });
    }
    if (args.tickAt !== undefined) return { ...counts, more };
    return { ...counts, more, cronReport: cronReportOf(RETENTION_COUNTS[SWEEP_JOB], counts) };
  },
});

/**
 * **A kept image's file, for the staff route** — only to a caller holding its lane's read capability
 * (support's: `inbox.support.read`, the Support lane's read), and only while its message under its
 * parent still names it. The caller's identity is the route's own (the token it was sent). `null`
 * for anything else, which the route answers as the same 404 whatever the reason.
 */
export const forRoute = internalQuery({
  args: { imageId: v.string() },
  handler: async (ctx, { imageId }) => {
    // Who is asking, before any read: no sign-in costs nothing, whatever the id. The lane's own
    // capability is asked once the row says which lane it is.
    if ((await ctx.auth.getUserIdentity()) === null) return null;
    const id = ctx.db.normalizeId('emailImages', imageId);
    const image = id === null ? null : await imageToServe(ctx, emailImageLanes, id);
    if (image === null) return null;
    try {
      await requireCapability(ctx, image.readCapability);
    } catch {
      return null;
    }
    return { storageId: image.storageId, type: image.type, name: image.name };
  },
});
