/**
 * **The Cost Ledger's meters' registered functions** (B01-8f, D219, ruling 7): the backing mutations
 * the action-side meters call, the R2 storage read, and the one-time Fly backfill. `lib/apiMeter.ts`
 * holds the helpers (`recordUsage`, `meterFly`, `meterResend`); `lib/r2Meter.ts` the R2 config, query
 * and parse. Nothing here stores or computes a dollar.
 *
 * **What each costs** (D358's rule; *B01-8f — The design*, *The cost, counted*):
 *
 * | Function | Per call | A month |
 * |---|---|---|
 * | `recordResendSend` | one `by_provider_day` read, one write (~0.3 KB); a second read and write when Resend's answer carries its count | one per accepted email: ~1,000 calls, < 1 MB |
 * | `readR2Storage` + `recordR2Storage` | one Cloudflare request (≤ 1 MB answer, ~150 KB at 1,000 groups); one read, one write | four a day while the token is set: ~120 + ~120 calls, < 1 MB of Convex I/O; nothing without it |
 * | `backfillFly` | one `.paginate()` of `imageryAttempts` (≤ {@link FLY_BACKFILL_PAGE}) + one read and write per day touched | once, by hand: a few passes, a few MB |
 *
 * (Fly's live meter is inside the pump's flush, `meterFly`: +1 read +1 write a flush that settled
 * time, no new call.)
 */

import { v } from 'convex/values';
import { internal } from './_generated/api';
import {
  type ActionCtx,
  internalAction,
  internalMutation,
  type MutationCtx,
} from './_generated/server';
import {
  apiCallDayMs,
  FLY_PROVIDER,
  R2_PROVIDER,
  RESEND_PROVIDER,
  recordApiCall,
  recordUsage,
} from './lib/apiMeter';
import {
  R2_GRAPHQL_URL,
  R2_STORAGE_QUERY,
  type R2MeterConfig,
  r2MeterConfig,
  r2StoredBytesOf,
} from './lib/r2Meter';
import { EMPTY_TALLY, recordLinkFromAction } from './lib/rollupLinks';

const DAY_MS = 86_400_000;

/**
 * One email Resend accepted, on today's `resend` row (`calls` +1; `weightedCalls` +1, unused), and
 * Resend's own count for its billing period when its answer carried one — the newest reading wins,
 * so a period that restarted today reads its new count, not the day's highest.
 */
export const recordResendSend = internalMutation({
  args: { nowMs: v.number(), providerCount: v.optional(v.number()) },
  handler: async (ctx, { nowMs, providerCount }): Promise<null> => {
    await recordApiCall(ctx, RESEND_PROVIDER, 1, nowMs);
    if (providerCount === undefined || !Number.isSafeInteger(providerCount) || providerCount < 0) {
      return null;
    }
    const row = await ctx.db
      .query('externalApiCalls')
      .withIndex('by_provider_day', (q) =>
        q.eq('provider', RESEND_PROVIDER).eq('dayMs', apiCallDayMs(nowMs)),
      )
      .first();
    if (row !== null && (row.providerCountAt === undefined || row.providerCountAt <= nowMs)) {
      await ctx.db.patch(row._id, { providerCount, providerCountAt: nowMs });
    }
    return null;
  },
});

/**
 * The day's R2 reading (bytes, a level): sets the `r2` row's `quantity` (the day's newest reading
 * wins; `calls` counts readings). A value that isn't a whole, non-negative byte count records nothing.
 */
export const recordR2Storage = internalMutation({
  args: { bytes: v.number(), nowMs: v.number() },
  handler: async (ctx, { bytes, nowMs }): Promise<null> => {
    if (!Number.isSafeInteger(bytes) || bytes < 0) {
      console.warn('R2 storage reading not recorded: not a whole byte count');
      return null;
    }
    await recordUsage(ctx, R2_PROVIDER, { quantity: bytes, mode: 'set', nowMs });
    return null;
  },
});

/** How long the Cloudflare request may take before the reading is given up (no retry). */
export const R2_READ_TIMEOUT_MS = 15_000;
/** The most of an answer read: ~6× the query's 1,000-group limit at its documented size. */
export const R2_READ_MAX_BYTES = 1_000_000;

/**
 * What became of one reading. `cause` is a fixed plain phrase — never the token, the account id, the
 * answer's body or an error's message (any of which could echo a secret) — so it is safe in a log line.
 */
export type R2Reading = { kind: 'ok'; bytes: number } | { kind: 'failed'; cause: string };

/** The body as text, reading no more than {@link R2_READ_MAX_BYTES}; `null` past the cap. */
async function boundedText(res: Response, abort: AbortController): Promise<string | null> {
  const declared = Number(res.headers?.get?.('content-length') ?? '');
  if (Number.isFinite(declared) && declared > R2_READ_MAX_BYTES) {
    abort.abort();
    return null;
  }
  const body = res.body;
  if (!body) {
    const text = await res.text();
    return text.length > R2_READ_MAX_BYTES ? null : text;
  }
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > R2_READ_MAX_BYTES) {
      abort.abort();
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.byteLength;
  }
  return new TextDecoder().decode(all);
}

/**
 * **One reading of R2's stored bytes**: one POST of {@link R2_STORAGE_QUERY} over the last day, with a
 * timeout and a size cap, no retry (the next tick is the retry: four a day at most). Every failure is a
 * `failed` reading with a plain cause; nothing here throws.
 */
export async function readR2StoredBytes(
  config: R2MeterConfig,
  nowMs: number,
  fetchImpl: typeof fetch = fetch,
): Promise<R2Reading> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), R2_READ_TIMEOUT_MS);
  try {
    let res: Response;
    try {
      res = await fetchImpl(R2_GRAPHQL_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: R2_STORAGE_QUERY,
          variables: {
            accountTag: config.accountId,
            startDate: new Date(nowMs - DAY_MS).toISOString(),
            endDate: new Date(nowMs).toISOString(),
          },
        }),
        signal: abort.signal,
      });
    } catch (err) {
      const name = (err as { name?: unknown } | null)?.name;
      const timedOut = name === 'AbortError' || name === 'TimeoutError' || abort.signal.aborted;
      return { kind: 'failed', cause: timedOut ? 'timed out' : 'the request failed' };
    }
    if (!res.ok) return { kind: 'failed', cause: `refused (HTTP ${res.status})` };
    let text: string | null;
    try {
      text = await boundedText(res, abort);
    } catch {
      return {
        kind: 'failed',
        cause: abort.signal.aborted ? 'timed out' : 'the answer could not be read',
      };
    }
    if (text === null) return { kind: 'failed', cause: 'the answer was too large' };
    let answer: unknown;
    try {
      answer = JSON.parse(text);
    } catch {
      return { kind: 'failed', cause: 'the answer was not JSON' };
    }
    const errors = (answer as { errors?: unknown } | null)?.errors;
    if (Array.isArray(errors) && errors.length > 0) {
      return { kind: 'failed', cause: 'Cloudflare answered with errors' };
    }
    const bytes = r2StoredBytesOf(answer);
    if (bytes === null) return { kind: 'failed', cause: 'the answer was malformed or partial' };
    return { kind: 'ok', bytes };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Read R2's stored bytes from Cloudflare and record them. **Inert without its token**: with either
 * env var unset or blank (`r2MeterConfig`) it returns at once — no request, no row, no log line (the
 * fan-out doesn't schedule it then either). With them set, a failed reading records nothing and logs
 * one plain line (never the token or the account id); it never throws, so a missed reading is a gap,
 * never a failed job. Scheduled by *roll up operator metrics*' fan-out only.
 */
export const readR2Storage = internalAction({
  args: {
    /**
     * The metrics rollup's tick (B01-8h-1, D399): the read is that rollup's `r2Storage`
     * link and records it as it ends — the reading recorded, or the plain cause it failed (never the
     * token, the account id or a URL). Absent, nothing is recorded.
     */
    tickAt: v.optional(v.number()),
  },
  handler: async (ctx, { tickAt }): Promise<{ recorded: boolean; cause?: string }> => {
    const startedAt = Date.now();
    const result = await readAndRecordR2(ctx);
    if (tickAt !== undefined) {
      await recordLinkFromAction(ctx, {
        tickAt,
        link: 'r2Storage',
        startedAt,
        outcome: result.recorded
          ? { ok: true, tally: EMPTY_TALLY }
          : { ok: false, errorClass: result.cause ?? R2_NOT_CONFIGURED },
      });
    }
    return result;
  },
});

/** The R2 link's failure when the token went missing between the tick and the read. */
const R2_NOT_CONFIGURED = 'not configured';

async function readAndRecordR2(ctx: ActionCtx): Promise<{ recorded: boolean; cause?: string }> {
  const config = r2MeterConfig();
  if (config === null) return { recorded: false };
  const nowMs = Date.now();
  const reading = await readR2StoredBytes(config, nowMs);
  if (reading.kind === 'failed') {
    console.warn(`R2 storage read: ${reading.cause}; nothing recorded`);
    return { recorded: false, cause: reading.cause };
  }
  try {
    await ctx.runMutation(internal.ledgerMeters.recordR2Storage, { bytes: reading.bytes, nowMs });
  } catch {
    console.warn('R2 storage read: the reading could not be recorded');
    return { recorded: false, cause: 'the reading could not be recorded' };
  }
  return { recorded: true };
}

/**
 * Attempts read per backfill pass. The binding limit is the transaction's 4,096 index ranges: a pass
 * charges ~96 to start, one for the page, two for a fresh run's guards and at most one per distinct day in
 * the page (its `fly` row's read; the write reuses it), so even a page of {@link FLY_BACKFILL_PAGE}
 * attempts each settled on its own day stays under it with ~900 to spare; its reads (3,000 attempts at
 * ~1 KB, ≤ 3,000 day rows) and writes (≤ 3,000 rows) are far inside theirs (`ledgerMeters.test.ts`
 * proves that worst page under the harness's limits).
 */
export const FLY_BACKFILL_PAGE = 3_000;

/** The re-run guard's refusal: the backfill has already written. */
export const FLY_BACKFILL_DONE =
  'The Fly backfill has already run: a fly day row carries its share. Nothing was changed.';
/** A `beforeMs` past now would count time the live meter counts too. */
export const FLY_BACKFILL_FUTURE =
  'The Fly backfill counts only time settled before it runs: beforeMs is in the future. Nothing was changed.';
/**
 * A `beforeMs` on a later UTC day than the live meter's first flush: every attempt settled between
 * the deploy and `beforeMs` would be counted by both.
 */
export const FLY_BACKFILL_AFTER_LIVE =
  'The Fly backfill would count time the live meter already counted: beforeMs is after the day it started. Use the deploy’s time. Nothing was changed.';

/** What one pass of the Fly backfill did. */
export interface FlyBackfillPass {
  /** Attempts read this pass, and of them those settled before `beforeMs` with machine time. */
  read: number;
  counted: number;
  /** Machine ms added this pass (or, dry, that would be). */
  ms: number;
  /** UTC days touched this pass. */
  days: number;
  /** `true` once the walk is done; otherwise the next pass is scheduled (unless dry). */
  done: boolean;
  /** Why the run was refused before it read anything (the re-run guard), or `null`. */
  refused: string | null;
  /** Where the next pass starts (`null` when done or refused): a dry walk resumes by hand from it. */
  cursor: string | null;
}

const refusedPass = (refused: string): FlyBackfillPass => ({
  read: 0,
  counted: 0,
  ms: 0,
  days: 0,
  done: true,
  refused,
  cursor: null,
});

/** Has any `fly` day row a backfilled share? (≤ one row a day of Fly's life: a few hundred at most.) */
async function flyBackfillRan(ctx: MutationCtx): Promise<boolean> {
  const marked = await ctx.db
    .query('externalApiCalls')
    .withIndex('by_provider_day', (q) => q.eq('provider', FLY_PROVIDER))
    .filter((q) => q.neq(q.field('backfilled'), undefined))
    .first();
  return marked !== null;
}

/**
 * Did the live meter flush on a UTC day before `beforeMs`'s? Only it raises a `fly` row's `calls`
 * (the backfill writes `calls: 0` and never touches them), so such a row means the deploy came before
 * `beforeMs`'s day — and every attempt settled from the deploy to `beforeMs` is already on the meter.
 * `beforeMs`'s own day is allowed: the deploy's time falls on it, and its row's `calls` can't say
 * whether they came before or after `beforeMs`. One range over the days before it (≤ Fly's life).
 */
async function liveMeterBefore(ctx: MutationCtx, beforeMs: number): Promise<boolean> {
  const live = await ctx.db
    .query('externalApiCalls')
    .withIndex('by_provider_day', (q) =>
      q.eq('provider', FLY_PROVIDER).lt('dayMs', apiCallDayMs(beforeMs)),
    )
    .filter((q) => q.gt(q.field('calls'), 0))
    .first();
  return live !== null;
}

/**
 * **The one-time Fly backfill**: adds each attempt's `machineMs` (rounded to a whole ms, > 0) settled
 * before `beforeMs` to the `fly` row of the UTC day it settled — the day the live meter would have
 * written it, since a flush stamps `settledAt` with its own `now` — adding the same to the row's
 * `backfilled` share (its `calls`, the live meter's flush count, untouched).
 *
 * **The boundary.** The live meter counts every flush from the deploy on; a flush settles its attempts
 * at its own `now`. So with `beforeMs` the deploy's time, an attempt is counted by exactly one of them:
 * `settledAt < beforeMs` here, `≥` there. A `beforeMs` past now is refused ({@link FLY_BACKFILL_FUTURE})
 * — it would reach into what the live meter has counted — and so is one on a later UTC day than the
 * live meter's first flush ({@link FLY_BACKFILL_AFTER_LIVE}): the time between them would be counted
 * twice. (A `beforeMs` later on the deploy's own day can't be told apart from the deploy's time, so it
 * is the caller's to get right.) An attempt settled between `beforeMs` and the deploy's first flush is
 * counted by neither (Ma126).
 *
 * **Idempotent.** A run started without a cursor is refused once any `fly` row carries `backfilled`
 * ({@link FLY_BACKFILL_DONE}) — the first real pass always leaves one, a share of 0 on `beforeMs`'s day
 * when its page counted nothing — so a re-run, even one started while the chain runs, changes nothing; each pass writes its days and schedules the
 * next in one transaction, so a pass is never half applied or run twice. One `.paginate()` per
 * execution, self-continuing. `dryRun` reads one page, writes and schedules nothing, and returns its
 * cursor so a dry walk can be resumed by hand. Called with a cursor, the guard is skipped (it is the
 * chain): never pass one by hand except to resume a dry walk with `dryRun`.
 *
 * `pnpm --filter @skating/convex exec convex run ledgerMeters:backfillFly '{"beforeMs":…,"dryRun":true}'`
 */
export const backfillFly = internalMutation({
  args: {
    beforeMs: v.number(),
    dryRun: v.optional(v.boolean()),
    cursor: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, { beforeMs, dryRun, cursor }): Promise<FlyBackfillPass> => {
    const now = Date.now();
    if (!Number.isFinite(beforeMs) || beforeMs > now) return refusedPass(FLY_BACKFILL_FUTURE);
    const fresh = cursor === undefined || cursor === null;
    if (fresh && (await flyBackfillRan(ctx))) return refusedPass(FLY_BACKFILL_DONE);
    if (fresh && (await liveMeterBefore(ctx, beforeMs))) {
      return refusedPass(FLY_BACKFILL_AFTER_LIVE);
    }

    const page = await ctx.db
      .query('imageryAttempts')
      .paginate({ cursor: cursor ?? null, numItems: FLY_BACKFILL_PAGE });
    const byDay = new Map<number, number>();
    let counted = 0;
    let ms = 0;
    for (const a of page.page) {
      if (a.settledAt === undefined || !(a.settledAt < beforeMs)) continue;
      const add = Math.round(a.machineMs ?? 0);
      if (!(add > 0)) continue;
      const day = apiCallDayMs(a.settledAt);
      byDay.set(day, (byDay.get(day) ?? 0) + add);
      counted += 1;
      ms += add;
    }
    const pass: FlyBackfillPass = {
      read: page.page.length,
      counted,
      ms,
      days: byDay.size,
      done: page.isDone,
      refused: null,
      cursor: page.isDone ? null : page.continueCursor,
    };
    if (dryRun) return pass;

    // The re-run guard's marker, written by the first real pass whatever it counted: a first page
    // that counted nothing would otherwise leave no `backfilled` share, and a second fresh run
    // started while this chain runs would pass the guard and count every attempt twice. Its day is
    // `beforeMs`'s (a share of 0 there, the row created at 0 if the live meter hasn't written it).
    if (fresh && byDay.size === 0) byDay.set(apiCallDayMs(beforeMs), 0);
    for (const [dayMs, add] of byDay) {
      const row = await ctx.db
        .query('externalApiCalls')
        .withIndex('by_provider_day', (q) => q.eq('provider', FLY_PROVIDER).eq('dayMs', dayMs))
        .first();
      if (row) {
        await ctx.db.patch(row._id, {
          quantity: (row.quantity ?? 0) + add,
          backfilled: (row.backfilled ?? 0) + add,
        });
      } else {
        await ctx.db.insert('externalApiCalls', {
          provider: FLY_PROVIDER,
          dayMs,
          calls: 0,
          weightedCalls: 0,
          quantity: add,
          backfilled: add,
          updatedAt: now,
        });
      }
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.ledgerMeters.backfillFly, {
        beforeMs,
        cursor: page.continueCursor,
      });
    }
    return pass;
  },
});
