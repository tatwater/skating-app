/**
 * **Every account's ways to sign in, read from Clerk once a day** (D648), for the console: each
 * person's on their page, and how many people have each on the Overview's Metrics.
 *
 * The webhook keeps a profile current as its account changes, but it can't be all of it: accounts from
 * before this was kept have no event to come; a new account's first event arrives before its profile
 * exists; Clerk's type for the webhook's user names no passkeys; and a delivery can be lost. So once a
 * day this walks Clerk's whole list, newest first, and writes what moved.
 *
 * - **One action.** A page of {@link CLERK_LIST_PAGE} is one request and a short write, so
 *   {@link MAX_PAGES} of them fit under Convex's ten-minute action limit while Clerk answers quickly. On a
 *   slow day the run stops itself at {@link RUN_DEADLINE_MS}, failed and with its counts, before Convex
 *   kills it with none. Nothing to resume: a run that fails is a failed run on Health, what it had
 *   written stands, and the next day's starts over.
 * - **The totals come from the walk**, of the people it found a living profile for, and are written only
 *   when it reached the end: a part is never saved as the whole. They are a UTC day's row of the
 *   `sign_in_methods` metric.
 * - **Counts only** in its log and its report: never a name, an address or an id.
 * - It writes nothing to Clerk, and a dry run is no use: reading twice changes nothing.
 */

import {
  type CronReport,
  countSignIn,
  cronReportOf,
  isLeaving,
  mergeSignInMethods,
  metricDay,
  NO_SIGN_IN_COUNTS,
  PEOPLE_COUNTS,
  type SignInMethods,
  type SignInMethodsRead,
  signInMethodsOf,
  withCronReport,
} from '@skating/core';
import { v } from 'convex/values';
import { internal } from './_generated/api';
import { type ActionCtx, internalAction, internalMutation } from './_generated/server';
import { clerkRequest } from './clerkAdmin';
import { CLERK_START, nextClerkPage } from './lib/clerkUserPages';
import { writeMetricSnapshot } from './lib/metrics';
import { ReadBudget, TX_BUDGET } from './lib/readBudget';
import {
  signInMethodsReadValidator,
  signInMethodsValidator,
  writeSignInMethods,
} from './lib/signInMethods';

export const JOB = 'refresh sign-in methods';
/** Users one request asks for (`limit` is 1–500). */
export const CLERK_LIST_PAGE = 200;
/**
 * Requests one run makes at most: just under 40,000 accounts, since each page reads the last one's edge
 * again. Past it the run fails and saves no totals.
 */
export const MAX_PAGES = 200;
/** No page is asked for past this: one request's timeout and its writes still fit under the limit. */
export const RUN_DEADLINE_MS = 8 * 60_000;

type ListedUser = {
  id: string;
  createdAt: number | null;
  updatedAt: number | null;
  read: SignInMethodsRead;
};

const ms = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : null);

/** One listed user, reduced to what is kept; `null` for an entry with no id. */
function listedUser(u: unknown): ListedUser | null {
  if (typeof u !== 'object' || u === null) return null;
  const { id, created_at, updated_at } = u as Record<string, unknown>;
  if (typeof id !== 'string') return null;
  return {
    id,
    createdAt: ms(created_at),
    updatedAt: ms(updated_at),
    read: signInMethodsOf(u),
  };
}

export async function runHandler(ctx: ActionCtx): Promise<{ cronReport: CronReport }> {
  const tally = { checked: 0, updated: 0, noProfile: 0, beingDeleted: 0, clerkReads: 0 };
  let counts = NO_SIGN_IN_COUNTS;
  const reportOf = () => cronReportOf(PEOPLE_COUNTS[JOB], tally);

  const key = process.env.CLERK_SECRET_KEY;
  if (!key) {
    console.warn('CLERK_SECRET_KEY not set — skipping the refresh of sign-in methods');
    return { cronReport: reportOf() };
  }

  const startedAt = Date.now();
  const stop = (failure: string) => new Error(`Clerk’s list of accounts stopped short: ${failure}`);

  try {
    let place = CLERK_START;
    for (;;) {
      if (tally.clerkReads === MAX_PAGES) {
        throw stop(`more accounts than ${MAX_PAGES} requests read`);
      }
      if (Date.now() - startedAt >= RUN_DEADLINE_MS) {
        throw stop(`not read whole in ${RUN_DEADLINE_MS / 60_000} minutes`);
      }
      tally.clerkReads++;
      const upTo = place.before === undefined ? '' : `&created_at_before=${place.before}`;
      const answer = await clerkRequest(key, `/users?limit=${CLERK_LIST_PAGE}${upTo}`, 'GET');
      if (!answer.ok) throw stop(answer.failure);
      if (!Array.isArray(answer.body)) throw stop('an answer that was not a list of users');

      const users = answer.body.map(listedUser).filter((u) => u !== null);
      const already = new Set(place.seen);
      const fresh = users.filter((u) => !already.has(u.id));
      // Clerk sends every list, empty ones too. One missing means its answer changed shape: said out
      // loud, rather than totals that quietly leave people out.
      if (fresh.some((u) => mergeSignInMethods(undefined, u.read) === null)) {
        throw stop('an account with no word on some of its ways to sign in');
      }
      // A page at a time, or as much of one as a transaction's reads afford: it says how many it took.
      for (let at = 0; at < fresh.length; ) {
        const done = await ctx.runMutation(internal.clerkSignInMethods.applyPage, {
          users: fresh.slice(at).map((u) => ({
            clerkUserId: u.id,
            read: u.read,
            ...(u.updatedAt !== null && { updatedAt: u.updatedAt }),
          })),
        });
        if (done.taken === 0) throw stop('a write that took no one');
        at += done.taken;
        tally.checked += done.taken;
        tally.updated += done.updated;
        tally.noProfile += done.noProfile;
        tally.beingDeleted += done.beingDeleted;
        counts = done.methods.reduce(countSignIn, counts);
      }

      const next = nextClerkPage(place, { users, listed: answer.body.length }, CLERK_LIST_PAGE);
      if (next.kind === 'stuck') throw stop(next.failure);
      if (next.kind === 'last') break;
      place = next.place;
    }

    await ctx.runMutation(internal.clerkSignInMethods.saveCounts, { counts });
  } catch (err) {
    // Whatever stopped it, a Convex write's own failure included, the run's counts go to Health.
    throw withCronReport(err, reportOf());
  }
  return { cronReport: reportOf() };
}

export const run = internalAction({ args: {}, handler: runHandler });

/**
 * Write a page of what Clerk said, in order, as far as this transaction's reads afford (a profile can
 * weigh up to a document; each is charged what it really does). `methods` are what those people hold,
 * one each and no one named, for the totals; someone not read whole yet is in none.
 */
export const applyPage = internalMutation({
  args: {
    users: v.array(
      v.object({
        clerkUserId: v.string(),
        read: signInMethodsReadValidator,
        updatedAt: v.optional(v.number()),
      }),
    ),
  },
  returns: v.object({
    taken: v.number(),
    updated: v.number(),
    noProfile: v.number(),
    beingDeleted: v.number(),
    methods: v.array(signInMethodsValidator),
  }),
  handler: async (ctx, { users }) => {
    // Half for the reads: a patch reads its row again, so each profile written is weighed twice.
    const budget = new ReadBudget(TX_BUDGET / 2);
    const methods: SignInMethods[] = [];
    let taken = 0;
    let updated = 0;
    let noProfile = 0;
    let beingDeleted = 0;
    for (const { clerkUserId, read, updatedAt } of users) {
      const profile = await budget.measured('profile', () =>
        ctx.db
          .query('profiles')
          .withIndex('by_clerk_user_id', (q) => q.eq('clerkUserId', clerkUserId))
          .first(),
      );
      if (profile === undefined) break; // out of budget: the caller asks again from here
      taken++;
      if (profile === null) noProfile++;
      else if (profile.status === 'deleted' || isLeaving(profile)) beingDeleted++;
      else {
        const kept = await writeSignInMethods(ctx, profile, read, updatedAt);
        if (kept.changed) updated++;
        if (kept.methods !== null) methods.push(kept.methods);
      }
    }
    return { taken, updated, noProfile, beingDeleted, methods };
  },
});

/** The walk's totals, as today's row of the metric (a second run in a day replaces the first's). */
export const saveCounts = internalMutation({
  args: {
    counts: v.object({
      people: v.number(),
      emailOnly: v.number(),
      google: v.number(),
      apple: v.number(),
      passkey: v.number(),
      phone: v.number(),
    }),
  },
  handler: async (ctx, { counts }) => {
    await writeMetricSnapshot(ctx, 'sign_in_methods', metricDay(Date.now()), { meta: counts });
  },
});
