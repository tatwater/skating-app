/**
 * **The Cost Ledger's meters' registered functions** (B01-8f, D219, ruling 7): the backing mutations
 * the action-side meters call, the R2 storage read, and the one-time Fly backfill. `lib/apiMeter.ts`
 * holds the helpers (`recordUsage`, `meterFly`, `meterResend`); `lib/r2Meter.ts` the R2 config and
 * query.
 *
 * **Seams (B01-8f-1, X9).** Every signature is final; every body is a PLACEHOLDER that records
 * nothing, so nothing is counted until the meters builder lands them.
 *
 * **What each costs** (D358's rule; *B01-8f — The design*, *The cost, counted*): `recordResendSend`
 * — one `by_provider_day` read and one write per accepted email (tens a day); `readR2Storage` — one
 * GraphQL request and one `recordR2Storage` mutation (one read, one write) per rollup tick while the
 * token is set (four a day); `backfillFly` — once, by hand, one `.paginate()` of `imageryAttempts`
 * per execution, self-continuing.
 */

import { v } from 'convex/values';
import { internalAction, internalMutation } from './_generated/server';

/** One email Resend accepted, on today's `resend` row. PLACEHOLDER: records nothing yet. */
export const recordResendSend = internalMutation({
  args: { nowMs: v.number() },
  handler: async (): Promise<null> => null,
});

/** The day's R2 reading (bytes, a level): sets the `r2` row's `quantity`. PLACEHOLDER. */
export const recordR2Storage = internalMutation({
  args: { bytes: v.number(), nowMs: v.number() },
  handler: async (): Promise<null> => null,
});

/**
 * Read R2's stored bytes from Cloudflare and record them; does nothing when the token isn't set
 * (`r2MeterConfig`), and swallows its own failure (a missed reading is a gap, never a failed tick).
 * Scheduled by *roll up operator metrics*' fan-out only. PLACEHOLDER: reads nothing yet.
 */
export const readR2Storage = internalAction({
  args: {},
  handler: async (): Promise<{ recorded: boolean }> => ({ recorded: false }),
});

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
}

/**
 * **The one-time Fly backfill**: adds each attempt's `machineMs` settled before `beforeMs` (the
 * deploy's time, which the executor passes) to its settle day's `fly` row, marking what it added
 * (`backfilled`) so a second run is refused. One `.paginate()` per execution, self-continuing;
 * `dryRun` reads one page and writes nothing. PLACEHOLDER: does nothing yet.
 *
 * `pnpm --filter @skating/convex exec convex run ledgerMeters:backfillFly '{"beforeMs":…,"dryRun":true}'`
 */
export const backfillFly = internalMutation({
  args: {
    beforeMs: v.number(),
    dryRun: v.optional(v.boolean()),
    cursor: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (): Promise<FlyBackfillPass> => ({
    read: 0,
    counted: 0,
    ms: 0,
    days: 0,
    done: true,
    refused: null,
  }),
});
