/**
 * **The group archive's pipeline** (B08 §9; D447, D452): the functions the webhook, the fetch, its
 * watch and the July clear run. The rules are `lib/groupMail.ts`; the route is `POST /resend-inbound`
 * (`lib/supportInboundRoute.ts`), which hands mail addressed to this deployment's
 * `GROUP_MEMBER_EMAIL` to {@link accept}; the body is read with `lib/resendInbound.fetchReceivedEmail`,
 * the one reader of the inbound key. The console's reads and writes are `machineryGroups.ts`.
 *
 * Every name above is a scheduled reference (the fetch, its watch, the clear's continuation): keep
 * them, or work in flight at a deploy never runs. {@link headerShapes} and {@link refile} are run by
 * hand (`docs/deployment-and-release.md`, *Reading the group emails*) and nothing schedules them.
 */

import {
  archivedEmail,
  cronReportOf,
  RETENTION_COUNTS,
  seasonOf,
  seasonStartMs,
} from '@skating/core';
import { v } from 'convex/values';
import { internal } from './_generated/api';
import { internalAction, internalMutation, internalQuery } from './_generated/server';
import { addToTickRun } from './cronRuns';
import {
  type AcceptGroupMailOutcome,
  acceptGroupMail,
  acceptGroupMailArgs,
  archivedArg,
  archivedArgOf,
  claimGroupMailFetch,
  clearArchivePass,
  deferGroupMailFetch,
  failGroupMail,
  type RefilePass,
  refilePass,
  storeGroupMail,
  watchGroupMail,
} from './lib/groupMail';
import { fetchHeaderShapes, fetchReceivedEmail, type HeaderShapesFetch } from './lib/resendInbound';

/** **Accept one message, once** — the webhook's one call, with metadata only (`acceptGroupMail`). */
export const accept = internalMutation({
  args: acceptGroupMailArgs,
  handler: (ctx, args): Promise<AcceptGroupMailOutcome> => acceptGroupMail(ctx, args),
});

/** A fetch about to run: its try counted, or `null` when the row is no longer pending (or put off). */
export const claimFetch = internalMutation({
  args: { mailId: v.id('groupMail'), gen: v.optional(v.number()) },
  handler: (ctx, { mailId, gen }) => claimGroupMailFetch(ctx, mailId, gen ?? 0),
});

/** A fetch the provider rate-limited: put off without spending a try (`deferGroupMailFetch`). */
export const defer = internalMutation({
  args: {
    mailId: v.id('groupMail'),
    round: v.number(),
    gen: v.number(),
    retryAfterMs: v.union(v.number(), v.null()),
  },
  handler: (ctx, args) => deferGroupMailFetch(ctx, args),
});

/** **Store one fetched message** (`storeGroupMail`). */
export const store = internalMutation({
  args: { mailId: v.id('groupMail'), archived: archivedArg },
  handler: (ctx, { mailId, archived }) => storeGroupMail(ctx, mailId, archived),
});

/** **The fetch's watch**: tried again about five minutes on, three tries in all, then `failed`. */
export const watch = internalMutation({
  args: { mailId: v.id('groupMail'), round: v.number(), gen: v.optional(v.number()) },
  handler: (ctx, { mailId, round, gen }) => watchGroupMail(ctx, mailId, round, gen ?? 0),
});

/** A message no later try can bring in (no inbound key on the deployment, or an id that isn't one). */
export const giveUp = internalMutation({
  args: {
    mailId: v.id('groupMail'),
    why: v.union(v.literal('unconfigured'), v.literal('badId')),
  },
  handler: (ctx, { mailId, why }) => failGroupMail(ctx, mailId, why),
});

/**
 * **Bring one message in**: claim it, fetch its body with the inbound key, reduce it to what the
 * archive keeps (core's `archivedEmail`: text, never HTML or attachments, every field capped) and
 * store it. An answer too large to read keeps the metadata, marked so. A rate-limited fetch is put
 * off without spending a try (`defer`). Any other failure is left `pending` for its watch to try
 * again — a 404 included — except an id that can never be fetched (`badId`) or a deployment with no
 * inbound key (`unconfigured`), given up at once. `round` is the watch's round this fetch belongs to,
 * `gen` its generation. Logs carry outcomes and error classes only.
 */
export const ingest = internalAction({
  args: {
    mailId: v.id('groupMail'),
    round: v.optional(v.number()),
    gen: v.optional(v.number()),
  },
  handler: async (ctx, { mailId, round = 1, gen = 0 }): Promise<null> => {
    const claim = await ctx.runMutation(internal.groupMail.claimFetch, {
      mailId,
      ...(gen !== 0 ? { gen } : {}),
    });
    if (claim === null) return null;
    const got = await fetchReceivedEmail(claim.emailId);
    if (got.ok || got.error === 'tooLarge') {
      const archived = got.ok
        ? archivedArgOf(archivedEmail(got.email))
        : { kind: 'tooLarge' as const };
      const out = await ctx.runMutation(internal.groupMail.store, { mailId, archived });
      console.log(`group archive: ${out}${got.ok ? '' : ' (too large)'}`);
      return null;
    }
    console.warn(
      `group archive: fetch failed (${got.error}${got.error === 'http' ? ` ${got.status}` : ''})`,
    );
    if (got.error === 'rateLimited') {
      const out = await ctx.runMutation(internal.groupMail.defer, {
        mailId,
        round,
        gen,
        retryAfterMs: got.retryAfterMs,
      });
      console.log(`group archive: rate limited (${out})`);
      return null;
    }
    if (got.error === 'badId' || got.error === 'unconfigured') {
      await ctx.runMutation(internal.groupMail.giveUp, { mailId, why: got.error });
    }
    return null;
  },
});

// ── By hand ──────────────────────────────────────────────────────────────────────────────────────

/**
 * The provider's id of a stored message: the one given, when the archive holds it as `stored`, else
 * with none given the newest. `null` otherwise, so {@link headerShapes} can only look at group mail,
 * never at a support email on the same account.
 */
export const storedEmailId = internalQuery({
  args: { emailId: v.optional(v.string()) },
  handler: async (ctx, { emailId }): Promise<string | null> => {
    const row =
      emailId === undefined
        ? await ctx.db
            .query('groupMail')
            .withIndex('by_status_received', (q) => q.eq('status', 'stored'))
            .order('desc')
            .first()
        : await ctx.db
            .query('groupMail')
            .withIndex('by_email_id', (q) => q.eq('emailId', emailId))
            .first();
    return row?.status === 'stored' ? row.emailId : null;
  },
});

/**
 * **How the mail provider shapes a group message's headers**: each header's name and the type of its
 * value, never a value (`lib/resendInbound.fetchHeaderShapes`). For the newest stored message, or the
 * one named. `readsListId` says whether our reader finds a `List-Id` in it.
 */
export const headerShapes = internalAction({
  args: { emailId: v.optional(v.string()) },
  handler: async (ctx, args): Promise<HeaderShapesFetch | { ok: false; error: 'notStored' }> => {
    const emailId = await ctx.runQuery(internal.groupMail.storedEmailId, args);
    if (emailId === null) return { ok: false, error: 'notStored' };
    return fetchHeaderShapes(emailId);
  },
});

/** One page of {@link refile} (`lib/groupMail.refilePass`). A dry run unless told otherwise. */
export const refilePage = internalMutation({
  args: {
    cursor: v.optional(v.union(v.string(), v.null())),
    dryRun: v.optional(v.boolean()),
    /** A test seam. */
    pageSize: v.optional(v.number()),
  },
  handler: (ctx, { cursor, dryRun, pageSize }): Promise<RefilePass> =>
    refilePass(ctx, {
      cursor: cursor ?? null,
      dryRun: dryRun !== false,
      ...(pageSize !== undefined ? { pageSize } : {}),
    }),
});

/**
 * **File the stored messages again**, by the headers they came with (`lib/groupMail.refilePass`), a
 * page a transaction, and answer the whole run's counts: `matched` from no group, `moved` from one
 * group to another. **A dry run unless `dryRun` is `false`**: it counts and writes nothing. Safe to
 * run again: a second run finds nothing, and one cut short is finished by the next.
 */
export const refile = internalAction({
  args: { dryRun: v.optional(v.boolean()), pageSize: v.optional(v.number()) },
  handler: async (
    ctx,
    { dryRun = true, pageSize },
  ): Promise<{ dryRun: boolean; scanned: number; matched: number; moved: number }> => {
    const run = { dryRun, scanned: 0, matched: 0, moved: 0 };
    for (let cursor: string | null = null; ; ) {
      const pass: RefilePass = await ctx.runMutation(internal.groupMail.refilePage, {
        cursor,
        dryRun,
        ...(pageSize !== undefined ? { pageSize } : {}),
      });
      run.scanned += pass.scanned;
      run.matched += pass.matched;
      run.moved += pass.moved;
      if (pass.isDone) return run;
      cursor = pass.cursor;
    }
  },
});

// ── The July clear ───────────────────────────────────────────────────────────────────────────────

/** The July clear's cron name (core's `RETENTION_JOBS`). */
export const CLEAR_JOB = 'clear group archive';

/**
 * **The July clear** (D447; Retention, daily at 06:05 UTC, beside the season's notification purge):
 * every archived message received before this season's July 1 (D63's boundary, `seasonOf`), then the
 * day counter's rows and the deletion records from before it, a page at a time
 * (`lib/groupMail.clearArchivePass`); while a pass comes back full, the next is scheduled. A no-op
 * for eleven months: the day after July 1 is the one that matters. A continuation's counts go to its
 * tick's run (D376); only the tick itself reports. A pinned `now` is carried along, so a
 * continuation clears against the same boundary.
 */
export const clearArchive = internalMutation({
  args: {
    now: v.optional(v.number()),
    /** A continuation's tick clock (D376): its counts go to that tick's run. Absent on the tick. */
    tickAt: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const now = args.now ?? Date.now();
    const tickAt = args.tickAt ?? Date.now();
    const seasonStart = seasonStartMs(seasonOf(now));
    const pass = await clearArchivePass(ctx, seasonStart);
    if (pass.more) {
      await ctx.scheduler.runAfter(0, internal.groupMail.clearArchive, {
        ...(args.now !== undefined ? { now: args.now } : {}),
        tickAt,
      });
    }
    const counts = { deleted: pass.deleted, counters: pass.counters };
    const result = { ...counts, truncated: pass.more, seasonStart };
    if (args.tickAt !== undefined) {
      await addToTickRun(ctx, CLEAR_JOB, tickAt, { ...counts, passes: 1 });
      return result;
    }
    return { ...result, cronReport: cronReportOf(RETENTION_COUNTS[CLEAR_JOB], counts) };
  },
});
