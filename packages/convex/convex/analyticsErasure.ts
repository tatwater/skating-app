/**
 * **Deleting an account reaches PostHog** (B07-4, D468): the person PostHog knew by the account's
 * Clerk user id is deleted there, with their events, as the last step of account deletion — beside
 * the Clerk delete and in the same posture: the Convex tombstone is the deletion, and an outside
 * service that blips is retried, then handed to a person, never a reason to undo or stall the erasure.
 *
 * **The request** is PostHog's bulk person delete, by distinct id, events included:
 * `POST https://us.posthog.com/api/projects/<project>/persons/bulk_delete/` with
 * `{ distinct_ids: [id], delete_events: true }`, answered `202` with a summary whose
 * `deletion_errors` lists any person it couldn't delete (an error is reported there, not as a
 * status). The person goes within minutes; their events go in PostHog's next batch of event deletions
 * (weekly, at a quiet hour), and only events captured before the request. Every event after it is
 * impossible from Gli: the account can't sign in, and the website sends nothing without a yes.
 *
 * **The key** is `POSTHOG_PERSONS_KEY`: a PostHog *project secret API key* (`phs_…`), scoped to the
 * deployment's own project (`POSTHOG_PROJECT_ID`) and to `person:write` alone — the narrowest
 * credential PostHog offers for this, and the only person action such a key may take is this bulk
 * delete. **Either one unset, the step is owed, not done and not failed**: the row stays `owed`, the
 * deletion finishes as before, and `sendOwed` sends every owed row once both are set. Both are
 * registered in `plans/05-accounts-and-credentials.md` § 2a.
 *
 * **The record** is `analyticsErasures`: a row is written by the tombstone (in its own transaction, so
 * a lost scheduler tick still leaves the work findable), and deleted the moment PostHog takes the
 * request. A transient refusal (5xx, 408, 429, a thrown fetch, a 202 with `deletion_errors`) is
 * retried on the Clerk delete's schedule; past it, or on a permanent refusal (another 4xx), the row
 * is `failed` and staff are emailed the id and the fix.
 */

import { v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import {
  internalAction,
  internalMutation,
  internalQuery,
  type MutationCtx,
} from './_generated/server';
import { analyticsEraseFailedAlert } from './lib/staffAlerts';

/** PostHog's US app host, where its private API lives (not the ingestion host). */
export const POSTHOG_APP_HOST = 'https://us.posthog.com';

/**
 * **Which PostHog project, per deployment**: `POSTHOG_PROJECT_ID`, beside the key, with no default.
 * Dev's website sends to one project and production's gets its own at the cutover, so a constant
 * here would, on production, ask dev's project to delete a person it never held, hear success, and
 * leave the real data where it is. A numeric id, as PostHog's URLs show it; anything else reads as
 * unset. Registered in `plans/05-accounts-and-credentials.md` § 2a.
 */
export function postHogProjectId(): string | null {
  const id = process.env.POSTHOG_PROJECT_ID?.trim() ?? '';
  return /^\d+$/.test(id) ? id : null;
}

/** Backoff between retries, the Clerk delete's (`clerkAdmin`); its length is the retry budget. */
export const RETRY_DELAYS_MS = [30_000, 5 * 60_000, 30 * 60_000];

/** How long one request may take: a hung request is a thrown fetch, so retried. */
export const POSTHOG_TIMEOUT_MS = 20_000;

/** Rows `sendOwed` requeues in one run; run it again for more. */
export const OWED_PER_RUN = 50;

/** The longest failure line a row keeps. */
const FAILURE_MAX = 200;

/**
 * **Queue one account's PostHog erasure** — called by the tombstone, in its transaction, with the
 * Clerk user id it is about to scrub. A second call for the same id (a re-driven chain) finds the
 * first row and leaves it be.
 */
export async function queueAnalyticsErasure(ctx: MutationCtx, distinctId: string): Promise<void> {
  const existing = await ctx.db
    .query('analyticsErasures')
    .withIndex('by_distinct_id', (q) => q.eq('distinctId', distinctId))
    .first();
  if (existing) return;
  const erasureId = await ctx.db.insert('analyticsErasures', {
    distinctId,
    requestedAt: Date.now(),
    state: 'pending',
    attempts: 0,
  });
  await ctx.scheduler.runAfter(0, internal.analyticsErasure.send, { erasureId });
}

/** What one request came to. */
export type PostHogAnswer = { ok: true } | { ok: false; failure: string; retryable: boolean };

/** Whether a refused status is worth another try: a 5xx, a timeout or a rate limit. */
function isRetryableStatus(status: number): boolean {
  return status >= 500 || status === 408 || status === 429;
}

/** **One request to PostHog**: the person and their events, by distinct id. Never throws. */
export async function requestPersonDelete(
  key: string,
  projectId: string,
  distinctId: string,
): Promise<PostHogAnswer> {
  try {
    const res = await fetch(`${POSTHOG_APP_HOST}/api/projects/${projectId}/persons/bulk_delete/`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ distinct_ids: [distinctId], delete_events: true }),
      signal: AbortSignal.timeout(POSTHOG_TIMEOUT_MS),
    });
    if (!res.ok) {
      return {
        ok: false,
        failure: `${res.status} ${res.statusText}`.trim(),
        retryable: isRetryableStatus(res.status),
      };
    }
    // A person PostHog matched but couldn't delete comes back here, under a 202 (its docs: retry).
    const body = (await res.json().catch(() => null)) as { deletion_errors?: unknown } | null;
    const errors = Array.isArray(body?.deletion_errors) ? body.deletion_errors : [];
    if (errors.length > 0) {
      return { ok: false, failure: `${res.status} with deletion_errors`, retryable: true };
    }
    return { ok: true };
  } catch (err) {
    // A network blip or the timeout: always worth another try.
    return {
      ok: false,
      failure: err instanceof Error ? err.message : String(err),
      retryable: true,
    };
  }
}

/** Send one queued erasure, and settle its row by what PostHog said. */
export const send = internalAction({
  args: { erasureId: v.id('analyticsErasures') },
  handler: async (ctx, { erasureId }) => {
    const row = (await ctx.runQuery(internal.analyticsErasure.read, {
      erasureId,
    })) as Doc<'analyticsErasures'> | null;
    // Gone (sent by another run) or no longer waiting on this run: nothing to do.
    if (row === null || row.state !== 'pending') return;

    const key = process.env.POSTHOG_PERSONS_KEY;
    const projectId = postHogProjectId();
    if (!key || projectId === null) {
      console.warn(
        `${!key ? 'POSTHOG_PERSONS_KEY' : 'POSTHOG_PROJECT_ID'} not set — a deleted account’s analytics are owed to PostHog (analyticsErasure:sendOwed sends them once both are set)`,
      );
      await ctx.runMutation(internal.analyticsErasure.settle, { erasureId, outcome: 'owed' });
      return;
    }

    const answer = await requestPersonDelete(key, projectId, row.distinctId);
    if (answer.ok) {
      await ctx.runMutation(internal.analyticsErasure.settle, { erasureId, outcome: 'done' });
      return;
    }
    const failure = answer.failure.slice(0, FAILURE_MAX);
    const delayMs = RETRY_DELAYS_MS[row.attempts];
    if (answer.retryable && delayMs !== undefined) {
      console.warn(
        `PostHog delete failed (${failure}); retry ${row.attempts + 1}/${RETRY_DELAYS_MS.length}`,
      );
      await ctx.runMutation(internal.analyticsErasure.settle, {
        erasureId,
        outcome: 'retry',
        failure,
      });
      await ctx.scheduler.runAfter(delayMs, internal.analyticsErasure.send, { erasureId });
      return;
    }
    console.error(`PostHog delete gave up after ${row.attempts + 1} attempt(s): ${failure}`);
    await ctx.runMutation(internal.analyticsErasure.settle, {
      erasureId,
      outcome: 'failed',
      failure,
    });
    await ctx.scheduler.runAfter(0, internal.operatorAlerts.send, {
      hud: analyticsEraseFailedAlert({
        distinctId: row.distinctId,
        failure,
        attempts: row.attempts + 1,
      }),
      kind: 'analyticsEraseFailed',
      ref: `analyticsErasures:${erasureId}`,
    });
  },
});

/** One row, for the action. */
export const read = internalQuery({
  args: { erasureId: v.id('analyticsErasures') },
  handler: (ctx, { erasureId }) => ctx.db.get(erasureId),
});

/**
 * Settle a row by a send's outcome: `done` deletes it (the work is over); `owed` and `failed` park it
 * for `sendOwed`; `retry` counts the attempt and keeps it `pending` for the scheduled retry.
 */
export const settle = internalMutation({
  args: {
    erasureId: v.id('analyticsErasures'),
    outcome: v.union(v.literal('done'), v.literal('owed'), v.literal('retry'), v.literal('failed')),
    failure: v.optional(v.string()),
  },
  handler: async (ctx, { erasureId, outcome, failure }) => {
    const row = await ctx.db.get(erasureId);
    if (row === null) return;
    if (outcome === 'done') {
      await ctx.db.delete(erasureId);
      return;
    }
    if (outcome === 'owed') {
      await ctx.db.patch(erasureId, { state: 'owed' });
      return;
    }
    const now = Date.now();
    await ctx.db.patch(erasureId, {
      state: outcome === 'retry' ? 'pending' : 'failed',
      attempts: row.attempts + 1,
      lastTriedAt: now,
      ...(failure !== undefined ? { failure } : {}),
    });
  },
});

/**
 * **Send what's owed, and try what failed again** — run from the Convex dashboard once
 * `POSTHOG_PERSONS_KEY` is set, or after a fix. Up to {@link OWED_PER_RUN} rows a run, oldest first,
 * each back to `pending` with a fresh retry budget and its send scheduled. Returns how many it
 * queued; run it again while that is the whole page.
 */
export const sendOwed = internalMutation({
  args: {},
  handler: async (ctx) => {
    let queued = 0;
    for (const state of ['owed', 'failed'] as const) {
      const rows = await ctx.db
        .query('analyticsErasures')
        .withIndex('by_state', (q) => q.eq('state', state))
        .take(OWED_PER_RUN - queued);
      for (const row of rows) {
        await requeue(ctx, row._id);
        queued++;
      }
      if (queued >= OWED_PER_RUN) break;
    }
    return { queued };
  },
});

async function requeue(ctx: MutationCtx, erasureId: Id<'analyticsErasures'>): Promise<void> {
  await ctx.db.patch(erasureId, { state: 'pending', attempts: 0 });
  await ctx.scheduler.runAfter(0, internal.analyticsErasure.send, { erasureId });
}
