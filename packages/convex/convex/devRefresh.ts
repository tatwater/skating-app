/**
 * **Dev's refresh from production** (B07 §5): the console's Refresh page on dev, and the steps the
 * GitHub workflow (`.github/workflows/refresh-dev.yml`) records as it goes.
 *
 * - **The press** (`start`, any staff member): refused anywhere but dev, while a run still holds
 *   the button, and while the dispatch token isn't set. It writes a `requested` row, then asks
 *   GitHub to start the workflow with that row's id, through a fine-grained token (this repository
 *   only, Actions: write) held in `REFRESH_DISPATCH_TOKEN` and read here alone, never sent to
 *   a browser. GitHub refusing closes the row at `starting` and says so in a toast; when it turned
 *   the token down (HTTP 401, or a 403 that isn't a rate limit: lapsed, revoked, or without its
 *   permission) the row keeps `refusal: 'token'`, so the page shows the renewal steps until the
 *   next press, for anyone who opens it.
 * - **The workflow** writes with dev's deploy key, through the internal functions below: `begin`
 *   (only the newest `requested` row, younger than the start wait, so a stale or superseded start
 *   does nothing), `step`, `counts` (each refreshed table's count before, what production's copy
 *   wrote, and dev's count after; names and numbers only), and `finish`. Each refuses off dev, so
 *   production can never hold a row; the steps refuse a row that isn't running, so a run that was
 *   given up on can't write over the next, and `finish` leaves such a row as it is.
 * - **The page** reads `status`: the newest run with its counts, whether the viewer's press would
 *   file the Inbox's sample work again (only an admin's does: the seed approves a takedown), and
 *   whether the token is set.
 * - **The banner** reads `lastRefreshedAt` through `deployment.current`: when the newest succeeded
 *   run finished, and nothing else.
 */

import {
  DEV_REFRESH_SEED,
  DEV_REFRESH_STATES,
  DEV_REFRESH_STEPS,
  holdsTheButton,
  isRefreshRunUrl,
  REFRESH_REF,
  REFRESH_REPOSITORY,
  REFRESH_WORKFLOW,
  reviewRefreshCounts,
  START_WAIT_MS,
} from '@skating/core';
import { ConvexError, v } from 'convex/values';
import { REFRESH_TABLES } from '../rulings/tableRulings';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import {
  action,
  internalMutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
  query,
} from './_generated/server';
import { requireCapability } from './lib/auth';
import { isDev } from './lib/deployment';
import { devJobsWrite } from './lib/devJobTables';
import { literals } from './lib/validators';

/** What a refused press is told, in a toast. */
export const REFRESH_REFUSALS = {
  notDev: 'Refreshing from production only happens on dev.',
  noToken:
    'Refreshing isn’t set up on this deployment yet: it needs its GitHub token. The steps are on this page.',
  token:
    'GitHub turned down the refresh’s token, so nothing changed on dev. It has most likely expired: the steps for a new one are on this page.',
  busy: 'A refresh is already going. This page follows it.',
  github: 'GitHub didn’t take the start, so nothing changed on dev. Try again in a minute.',
} as const;

/** The refresh set, sorted: every run row lists these, and only these. */
const TABLES = [...REFRESH_TABLES].sort();

/**
 * The host of the deployment answering (its own `CONVEX_CLOUD_URL`), or `''`: the workflow holds it
 * to dev's before it writes, whatever its key or its folder would have chosen.
 */
function answeringHost(): string {
  try {
    return new URL(process.env.CONVEX_CLOUD_URL ?? '').host;
  } catch {
    return '';
  }
}

/** The dispatch token, read here alone: named in full so the variable guards see the read. */
function dispatchToken(): string {
  return process.env.REFRESH_DISPATCH_TOKEN ?? '';
}

async function newestRun(ctx: QueryCtx): Promise<Doc<'devRefreshRuns'> | null> {
  return ctx.db.query('devRefreshRuns').withIndex('by_requested').order('desc').first();
}

/** The run a workflow names, if it is a row of this table. */
async function runNamed(ctx: QueryCtx, run: string): Promise<Doc<'devRefreshRuns'> | null> {
  const id = ctx.db.normalizeId('devRefreshRuns', run);
  return id === null ? null : ctx.db.get(id);
}

/** The run a workflow step writes to: refused off dev, and unless it is running. */
async function runningRun(ctx: MutationCtx, run: string): Promise<Doc<'devRefreshRuns'>> {
  if (!isDev()) throw new ConvexError(REFRESH_REFUSALS.notDev);
  const row = await runNamed(ctx, run);
  if (row === null || row.state !== 'running') {
    throw new ConvexError('That refresh isn’t running, so this step doesn’t write.');
  }
  return row;
}

// ── The press ─────────────────────────────────────────────────────────────────────────────────

/**
 * The press's row: checked and written in one transaction, so two presses can't both start one.
 * A run past its clock (never picked up, or silent) is closed `failed` here, on the step it reached.
 */
export const request = internalMutation({
  args: {},
  returns: v.id('devRefreshRuns'),
  handler: async (ctx): Promise<Id<'devRefreshRuns'>> => {
    const profile = await requireCapability(ctx, 'refresh.start');
    if (!isDev()) throw new ConvexError(REFRESH_REFUSALS.notDev);
    if (dispatchToken() === '') throw new ConvexError(REFRESH_REFUSALS.noToken);
    const now = Date.now();
    const last = await newestRun(ctx);
    if (last !== null && holdsTheButton(last, now)) throw new ConvexError(REFRESH_REFUSALS.busy);
    if (last !== null && (last.state === 'requested' || last.state === 'running')) {
      await ctx.db.patch(last._id, {
        state: 'failed',
        step: last.step ?? 'starting',
        updatedAt: now,
        finishedAt: now,
      });
    }
    return ctx.db.insert('devRefreshRuns', {
      requestedBy: profile._id,
      requestedAt: now,
      state: 'requested',
      updatedAt: now,
      tables: TABLES.map((table) => ({ table })),
    });
  },
});

/** GitHub didn't take the start: the row is closed where it stood, with why when GitHub said. */
export const dispatchRefused = internalMutation({
  args: { run: v.id('devRefreshRuns'), refusal: v.optional(v.literal('token')) },
  returns: v.null(),
  handler: async (ctx, { run, refusal }) => {
    const row = await ctx.db.get(run);
    if (row === null || row.state !== 'requested') return null;
    const now = Date.now();
    await ctx.db.patch(run, {
      state: 'failed',
      step: 'starting',
      updatedAt: now,
      finishedAt: now,
      ...(refusal !== undefined && { refusal }),
    });
    return null;
  },
});

/** How a dispatch went: started, the token turned down, or anything else that kept it from starting. */
export type DispatchOutcome = 'started' | 'tokenRefused' | 'failed';

/**
 * Whether GitHub's answer turns the token itself down: 401 (it doesn't know the token: lapsed,
 * revoked, mistyped), or 403 (it knows it, and it may not do this: made without Actions write or
 * this repository), unless the 403 is a rate limit, which a new token wouldn't fix: the primary
 * limit's `x-ratelimit-remaining: 0`, a `retry-after`, or a secondary limit, which GitHub can send
 * with neither header and names only in its message. So a 403's message is read for the words
 * "rate limit", and nothing else of it is kept or repeated.
 */
async function refusesTheToken(response: Response): Promise<boolean> {
  if (response.status === 401) return true;
  if (response.status !== 403) return false;
  const limited =
    response.headers.get('x-ratelimit-remaining') === '0' ||
    response.headers.get('retry-after') !== null ||
    /rate limit/i.test(await response.text().catch(() => ''));
  return !limited;
}

/**
 * **Asks GitHub to start the workflow** for `run`: the repository's `workflow_dispatch`, on `main`,
 * with the run's id as its one input. The token goes only into the request's header; no answer's
 * body is repeated (a 403's is read only for a rate limit).
 */
export async function dispatchWorkflow(
  token: string,
  run: string,
  fetchImpl: typeof fetch = fetch,
): Promise<DispatchOutcome> {
  try {
    const response = await fetchImpl(
      `https://api.github.com/repos/${REFRESH_REPOSITORY}/actions/workflows/${REFRESH_WORKFLOW}/dispatches`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'gli-dev-refresh',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ ref: REFRESH_REF, inputs: { run } }),
      },
    );
    if (response.ok) return 'started';
    return (await refusesTheToken(response)) ? 'tokenRefused' : 'failed';
  } catch {
    return 'failed';
  }
}

/**
 * **Start a refresh** (any staff member, dev only). Every refusal is a sentence for the toast:
 * not dev, no token, a run already going, GitHub turning the token down, or GitHub not taking it.
 */
export const start = action({
  args: {},
  returns: v.object({ run: v.id('devRefreshRuns') }),
  handler: async (ctx): Promise<{ run: Id<'devRefreshRuns'> }> => {
    // The checks and the row, with the caller's own identity (an action's calls carry it).
    const run: Id<'devRefreshRuns'> = await ctx.runMutation(internal.devRefresh.request, {});
    const outcome = await dispatchWorkflow(dispatchToken(), run);
    if (outcome === 'tokenRefused') {
      await ctx.runMutation(internal.devRefresh.dispatchRefused, { run, refusal: 'token' });
      throw new ConvexError(REFRESH_REFUSALS.token);
    }
    if (outcome === 'failed') {
      await ctx.runMutation(internal.devRefresh.dispatchRefused, { run });
      throw new ConvexError(REFRESH_REFUSALS.github);
    }
    return { run };
  },
});

// ── What the page and the banner read ─────────────────────────────────────────────────────────

const tableCount = v.object({
  table: v.string(),
  before: v.optional(v.number()),
  imported: v.optional(v.number()),
  after: v.optional(v.number()),
});

const runView = v.object({
  id: v.id('devRefreshRuns'),
  state: literals(DEV_REFRESH_STATES),
  step: v.optional(literals(DEV_REFRESH_STEPS)),
  requestedAt: v.number(),
  updatedAt: v.number(),
  finishedAt: v.optional(v.number()),
  /** The starter's name, or `null` when dev holds no profile for them. */
  requestedBy: v.union(v.string(), v.null()),
  githubRunUrl: v.optional(v.string()),
  tables: v.array(tableCount),
  /** Tables that moved after the import, each one dev's own jobs write. */
  devJobs: v.optional(v.array(v.string())),
  /** Differences dev's jobs don't explain: the run needs a look at these. */
  unexplained: v.optional(v.array(v.string())),
  seed: v.optional(literals(DEV_REFRESH_SEED)),
  /** GitHub turned the dispatch token down on this press: the page shows the renewal steps. */
  refusal: v.optional(v.literal('token')),
});

/**
 * **The page's read** (any staff member). Off dev it answers `available: false` and nothing else,
 * so a page drawn there says only that. On dev: the newest run, whether the viewer's own press
 * would file the Inbox's sample work again (an active admin's does), and whether the token is set
 * (by name; never its value).
 */
export const status = query({
  args: {},
  returns: v.union(
    v.object({ available: v.literal(false) }),
    v.object({
      available: v.literal(true),
      configured: v.boolean(),
      refilesSeed: v.boolean(),
      run: v.union(runView, v.null()),
    }),
  ),
  handler: async (ctx) => {
    const viewer = await requireCapability(ctx, 'refresh.read');
    if (!isDev()) return { available: false as const };
    const row = await newestRun(ctx);
    let run = null;
    if (row !== null) {
      const by = await ctx.db.get(row.requestedBy);
      run = {
        id: row._id,
        state: row.state,
        ...(row.step !== undefined && { step: row.step }),
        requestedAt: row.requestedAt,
        updatedAt: row.updatedAt,
        ...(row.finishedAt !== undefined && { finishedAt: row.finishedAt }),
        requestedBy: by?.displayName ?? null,
        ...(row.githubRunUrl !== undefined && { githubRunUrl: row.githubRunUrl }),
        tables: row.tables,
        ...(row.devJobs !== undefined && { devJobs: row.devJobs }),
        ...(row.unexplained !== undefined && { unexplained: row.unexplained }),
        ...(row.seed !== undefined && { seed: row.seed }),
        ...(row.refusal !== undefined && { refusal: row.refusal }),
      };
    }
    return {
      available: true as const,
      configured: dispatchToken() !== '',
      refilesSeed: seedsAs(viewer),
      run,
    };
  },
});

/** Whether the seed can be filed as this person: an active admin (it approves a takedown). */
function seedsAs(profile: Doc<'profiles'>): boolean {
  return profile.status === 'active' && profile.role === 'admin';
}

/**
 * **When dev last took production's copy**: the newest succeeded run's finish, or `null` (never, or
 * not dev). The one value the dev banner needs, read by `deployment.current`.
 */
export async function lastRefreshedAt(ctx: QueryCtx): Promise<number | null> {
  if (!isDev()) return null;
  const row = await ctx.db
    .query('devRefreshRuns')
    .withIndex('by_state_finished', (q) => q.eq('state', 'succeeded').gt('finishedAt', 0))
    .order('desc')
    .first();
  return row?.finishedAt ?? null;
}

// ── The workflow's steps (dev's deploy key) ───────────────────────────────────────────────────

/**
 * **Who answered**: the host of the deployment that took the call. Every step of the workflow reads
 * it first and stops unless it is dev's, before it writes anything; a key, a token or a stray `.env`
 * that chose another deployment ends the step here.
 */
export const answering = internalQuery({
  args: {},
  returns: v.object({ host: v.string() }),
  handler: async () => ({ host: answeringHost() }),
});

/**
 * **The workflow picks up its run**: only the newest row, only while it is `requested`, and only
 * within the start wait (`START_WAIT_MS`): past it the page already says GitHub didn't start it and
 * nothing on dev changed, which stays true. Any other answer is `go: false`, and the workflow stops
 * without touching dev: a start superseded by a later press, one already closed, one too old, or a
 * deployment that isn't dev.
 */
export const begin = internalMutation({
  args: { run: v.string(), githubRunUrl: v.string() },
  returns: v.object({ go: v.boolean(), host: v.string() }),
  handler: async (ctx, { run, githubRunUrl }) => {
    const host = answeringHost();
    if (!isDev()) return { go: false, host };
    const row = await runNamed(ctx, run);
    const newest = await newestRun(ctx);
    const now = Date.now();
    if (
      row === null ||
      newest?._id !== row._id ||
      row.state !== 'requested' ||
      now - row.requestedAt >= START_WAIT_MS
    ) {
      return { go: false, host };
    }
    await ctx.db.patch(row._id, {
      state: 'running',
      step: 'counting',
      updatedAt: now,
      ...(isRefreshRunUrl(githubRunUrl) && { githubRunUrl }),
    });
    return { go: true, host };
  },
});

/**
 * The step the run is on now. It answers the host of the deployment that took it, so the workflow
 * confirms it is talking to dev before the step writes anything else.
 */
export const step = internalMutation({
  args: { run: v.string(), step: literals(DEV_REFRESH_STEPS) },
  returns: v.object({ host: v.string() }),
  handler: async (ctx, args) => {
    const row = await runningRun(ctx, args.run);
    await ctx.db.patch(row._id, { step: args.step, updatedAt: Date.now() });
    return { host: answeringHost() };
  },
});

/**
 * Each refreshed table's count: dev's before the refresh, the rows production's copy wrote
 * (`imported`), or dev's after the import. Only refresh-set tables are kept; a name outside it is
 * refused.
 *
 * With the count after, the run's counts are read (`reviewRefreshCounts`) and the reading kept on
 * the row and answered: the tables dev's own jobs moved (`lib/devJobTables`, by the cron marks of
 * this deployment as it is now), the differences they don't explain, and a filled table left
 * empty, at which the workflow stops.
 */
export const counts = internalMutation({
  args: {
    run: v.string(),
    phase: v.union(v.literal('before'), v.literal('imported'), v.literal('after')),
    counts: v.record(v.string(), v.number()),
  },
  returns: v.union(
    v.null(),
    v.object({
      devJobs: v.array(v.string()),
      unexplained: v.array(v.string()),
      emptied: v.array(v.string()),
    }),
  ),
  handler: async (ctx, args) => {
    const row = await runningRun(ctx, args.run);
    for (const table of Object.keys(args.counts)) {
      if (!REFRESH_TABLES.has(table)) {
        throw new ConvexError(`${table} isn’t in the refresh set, so its count isn’t kept.`);
      }
    }
    const tables = row.tables.map((t) => {
      const n = args.counts[t.table];
      return n === undefined ? t : { ...t, [args.phase]: n };
    });
    if (args.phase !== 'after') {
      await ctx.db.patch(row._id, { tables, updatedAt: Date.now() });
      return null;
    }
    const review = reviewRefreshCounts(tables, (table) => devJobsWrite(table));
    await ctx.db.patch(row._id, {
      tables,
      devJobs: review.devJobs,
      unexplained: review.unexplained,
      updatedAt: Date.now(),
    });
    return review;
  },
});

/**
 * **The workflow closes its run**: `succeeded`, `failed` on the step it stopped at, or `canceled`;
 * and whether the Inbox's sample work was filed again. It runs on every ending, even one where the
 * run's start went wrong after `begin` wrote, so a row that isn't running (never picked up, or
 * already closed) is left as it is: `closed: false`. It answers the differences the counts left
 * unexplained (`counts`), so a run that went through but needs a look says so: it is still
 * `succeeded` (dev holds production's copy), and the page names the tables.
 */
export const finish = internalMutation({
  args: {
    run: v.string(),
    outcome: v.union(v.literal('succeeded'), v.literal('failed'), v.literal('canceled')),
    seed: v.optional(literals(DEV_REFRESH_SEED)),
  },
  returns: v.object({
    closed: v.boolean(),
    host: v.string(),
    unexplained: v.array(v.string()),
  }),
  handler: async (ctx, args) => {
    if (!isDev()) throw new ConvexError(REFRESH_REFUSALS.notDev);
    const row = await runNamed(ctx, args.run);
    if (row === null || row.state !== 'running') {
      return { closed: false, host: answeringHost(), unexplained: [] };
    }
    const now = Date.now();
    await ctx.db.patch(row._id, {
      state: args.outcome,
      updatedAt: now,
      finishedAt: now,
      ...(args.seed !== undefined && { seed: args.seed }),
    });
    return { closed: true, host: answeringHost(), unexplained: row.unexplained ?? [] };
  },
});

/**
 * **Who the Inbox's sample work is filed as**: the person who pressed, if they are an active admin,
 * else `null` (the seed's moderator acts need one; a moderator's refresh leaves it cleared). Their
 * Clerk subject goes to the seed's `CONVEX_RUN_AS`, so its audit rows name them, as D256 has it.
 */
export const seedOperator = internalQuery({
  args: { run: v.string() },
  returns: v.union(v.object({ clerkUserId: v.string() }), v.null()),
  handler: async (ctx, { run }) => {
    if (!isDev()) return null;
    const row = await runNamed(ctx, run);
    if (row === null || row.state !== 'running') return null;
    const by = await ctx.db.get(row.requestedBy);
    return by !== null && seedsAs(by) ? { clerkUserId: by.clerkUserId } : null;
  },
});
