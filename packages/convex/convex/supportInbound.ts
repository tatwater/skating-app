/**
 * **Email in** (B06-2, plan §3; D428, D430–D433, D437): the functions the webhook, the fetch, its
 * watch and the ledger's purge run. The rules are `lib/supportInbound.ts`; the route is
 * `POST /resend-inbound` (`http.ts`, `lib/supportInboundRoute.ts`); the provider calls are
 * `lib/resendWebhook.ts` (the signature) and `lib/resendInbound.ts` (the body, the one reader of the
 * inbound key).
 *
 * Every name here is a scheduled reference (the ingest, its watch, the purge's continuation): keep
 * them, or work in flight at a deploy never runs.
 */

import { cronReportOf, INBOUND_LEDGER_KEEP_MS, RETENTION_COUNTS } from '@skating/core';
import { v } from 'convex/values';
import { internal } from './_generated/api';
import { internalAction, internalMutation } from './_generated/server';
import { addToTickRun } from './cronRuns';
import { fetchReceivedEmail } from './lib/resendInbound';
import {
  type AcceptOutcome,
  acceptArgs,
  acceptInbound,
  claimFetch as claimFetchImpl,
  deferFetch,
  dropFetchFailed,
  type FileOutcome,
  fetchedArg,
  fetchedFrom,
  fileInbound,
  watchInbound,
} from './lib/supportInbound';
import { inboundReceivedBefore } from './lib/supportLookups';

/** **Accept one email, once** — the webhook's one call, with metadata only (`acceptInbound`). */
export const accept = internalMutation({
  args: acceptArgs,
  handler: (ctx, args): Promise<AcceptOutcome> => acceptInbound(ctx, args),
});

/**
 * A fetch about to run: its try counted, or `null` when the row is no longer pending or has been put
 * off since (`gen`, absent on a chain that never was), or `held` behind its sender's older mail
 * (`round`, the round it is put off in; absent: the first).
 */
export const claimFetch = internalMutation({
  args: {
    inboundId: v.id('supportInbound'),
    gen: v.optional(v.number()),
    round: v.optional(v.number()),
  },
  handler: (ctx, { inboundId, gen, round }) => claimFetchImpl(ctx, inboundId, gen ?? 0, round ?? 1),
});

/** **File one fetched email** (`fileInbound`): its token's ticket, its chain's, or a new one. */
export const file = internalMutation({
  args: { inboundId: v.id('supportInbound'), fetched: fetchedArg, round: v.optional(v.number()) },
  handler: (ctx, { inboundId, fetched, round }): Promise<FileOutcome> =>
    fileInbound(ctx, inboundId, fetched, round ?? 1),
});

/** **The fetch's watch**: tried again about five minutes on, three times in all, then dropped. */
export const watch = internalMutation({
  args: { inboundId: v.id('supportInbound'), round: v.number(), gen: v.optional(v.number()) },
  handler: (ctx, { inboundId, round, gen }) => watchInbound(ctx, inboundId, round, gen ?? 0),
});

/** A fetch the provider rate-limited: put off without spending a try (`deferFetch`). */
export const defer = internalMutation({
  args: {
    inboundId: v.id('supportInbound'),
    round: v.number(),
    gen: v.number(),
    retryAfterMs: v.union(v.number(), v.null()),
  },
  handler: (ctx, args) => deferFetch(ctx, args),
});

/**
 * An email no later try can bring in (an id that isn't one, or no inbound key on the deployment):
 * dropped now rather than at its watch.
 */
export const giveUp = internalMutation({
  args: { inboundId: v.id('supportInbound') },
  handler: async (ctx, { inboundId }): Promise<null> => {
    const row = await ctx.db.get(inboundId);
    if (row !== null) await dropFetchFailed(ctx, row);
    return null;
  },
});

/**
 * **Bring one email in**: claim it, fetch its body with the inbound key, reduce it to text and file
 * it. An answer too large to read is filed from the ledger's metadata. A fetch that fails is left
 * `pending` for its watch to try again (a 404 too: the email may not be readable yet) — except an id
 * that can never be fetched (`badId`) or a deployment with no inbound key (`unconfigured`), given up
 * at once — and a rate-limited one, put off without spending a try. A tokenless email whose sender
 * has older mail still pending is put off the same way, before its fetch (`held`). `round` is the
 * watch's round this fetch belongs to (absent: the first); `gen` its generation (absent: never put
 * off). Logs carry outcomes and error classes only.
 */
export const ingest = internalAction({
  args: {
    inboundId: v.id('supportInbound'),
    round: v.optional(v.number()),
    gen: v.optional(v.number()),
  },
  handler: async (ctx, { inboundId, round = 1, gen = 0 }): Promise<null> => {
    const claim = await ctx.runMutation(internal.supportInbound.claimFetch, {
      inboundId,
      ...(gen !== 0 ? { gen } : {}),
      ...(round !== 1 ? { round } : {}),
    });
    if (claim === null) return null;
    if (claim === 'held') {
      console.log('support inbound: held (older mail from its sender is still coming in)');
      return null;
    }
    const got = await fetchReceivedEmail(claim.emailId);
    if (got.ok || got.error === 'tooLarge') {
      const fetched = got.ok
        ? fetchedFrom(got.email, claim.fromEmail)
        : ({ kind: 'tooLarge' } as const);
      const out = await ctx.runMutation(internal.supportInbound.file, {
        inboundId,
        fetched,
        ...(round !== 1 ? { round } : {}),
      });
      console.log(
        `support inbound: ${out.outcome}${out.outcome === 'dropped' ? ` (${out.dropWhy})` : ''}${got.ok ? '' : ' (too large)'}`,
      );
      return null;
    }
    console.warn(
      `support inbound: fetch failed (${got.error}${got.error === 'http' ? ` ${got.status}` : ''})`,
    );
    if (got.error === 'rateLimited') {
      const out = await ctx.runMutation(internal.supportInbound.defer, {
        inboundId,
        round,
        gen,
        retryAfterMs: got.retryAfterMs,
      });
      console.log(`support inbound: rate limited (${out})`);
      return null;
    }
    // Given up at once only when no later try could differ. `badId`: an id that can't be put in a
    // URL never will be. `unconfigured`: with no inbound key on the deployment nothing can be fetched
    // until someone sets one, so waiting fifteen minutes only delays the news; the row is dropped
    // (`fetchFailed`) and staff are told the email isn't in the Inbox and that the mail provider still
    // has it. A redelivery of the same email is then a duplicate, so it is read at the provider, not
    // brought in later. Everything else — a 404 included, since a just-received email may not be
    // readable yet when the webhook fires — is left `pending` for the watch's next try.
    if (got.error === 'badId' || got.error === 'unconfigured') {
      await ctx.runMutation(internal.supportInbound.giveUp, { inboundId });
    }
    return null;
  },
});

/** Rows one purge pass deletes: each about a kilobyte, so a pass reads well under a megabyte. */
export const PURGE_PAGE = 500;
/** The purge's cron name (core's `RETENTION_JOBS`). */
export const PURGE_JOB = 'purge support email ledger';

/**
 * **The ledger's purge** (plan §2.3; Retention, daily at 06:45 UTC): rows received more than
 * `INBOUND_LEDGER_KEEP_MS` (30 days, the provider's own keep) ago, oldest first, {@link PURGE_PAGE}
 * at a time through `by_received` with both bounds; while a pass comes back full, the next is
 * scheduled. A continuation's counts go to its tick's run (D376); only the tick itself reports. A
 * row's ticket is untouched: the ledger is metadata about an email, the ticket is the conversation.
 */
export const purgeLedger = internalMutation({
  args: {
    now: v.optional(v.number()),
    /** A continuation's tick clock (D376): its counts go to that tick's run. Absent on the tick. */
    tickAt: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const now = args.now ?? Date.now();
    const tickAt = args.tickAt ?? Date.now();
    const due = await inboundReceivedBefore(ctx, now - INBOUND_LEDGER_KEEP_MS, PURGE_PAGE);
    for (const row of due) await ctx.db.delete(row._id);
    const truncated = due.length >= PURGE_PAGE;
    if (truncated) {
      await ctx.scheduler.runAfter(0, internal.supportInbound.purgeLedger, {
        ...(args.now !== undefined ? { now: args.now } : {}),
        tickAt,
      });
    }
    const counts = { deleted: due.length };
    const result = { deleted: due.length, truncated };
    if (args.tickAt !== undefined) {
      await addToTickRun(ctx, PURGE_JOB, tickAt, { ...counts, passes: 1 });
      return result;
    }
    return { ...result, cronReport: cronReportOf(RETENTION_COUNTS[PURGE_JOB], counts) };
  },
});
