/**
 * **The stall rule** (D341, B01-8a): whether a running import run is on time, late, stalled, or
 * held by *Wait 30 minutes* — one pure rule, read by the server (Machinery's sidebar tail, the
 * Overview's jobs card, Inbox Zero's line) and by the web (the ticking heartbeat), so the two can't
 * disagree.
 *
 * The rule: a row not `running`, or marked failed, is `finished`. A running row without
 * `progressAt` is `notRecorded`. With an expected gap *E* and quiet *q*: `running` while
 * *q* ≤ 2*E*, `late` while *q* ≤ 10*E*, else `stalled` — except that a stall inside a wait
 * (`now < stallWaitUntil`) reads `waiting`. A wait never changes `running` or `late`; it ends by
 * itself, and a beat clears the stall on its own. With no *E*, a running row is always `running`.
 */

const MINUTE = 60_000;

/** Late past 2× the expected gap (board `live-v5`, "late"). */
export const RUN_LATE_FACTOR = 2;
/** Stalled past 10× ("won't recover without a person"). */
export const RUN_STALLED_FACTOR = 10;
/** *Wait 30 minutes* (§5.5, 2026-10-17: a placeholder length, tuned with the gaps). */
export const RUN_WAIT_MS = 30 * MINUTE;

// ── The summer aerial's paces (B05-3, D366) ─────────────────────────────────────────────────
//
// One number, two users: each gap below is a constant the stage scripts' beats import from here
// (`scripts/aerial`), so the console's verdict and the cadence it rests on can't drift apart.
// `runLiveness.test.ts` pins each `RUN_QUIET_MS` entry to its constant, and `scripts/aerial`'s
// `beats.test.ts` and `selectBeats.test.ts` drive each stage at region scale through the real run
// logger and hold its longest quiet to its constant. The phases no beat bounds (the assembler's start
// before it decides, select's single long steps, verify's directory reads, dates check and report)
// are estimated well under late at 2× and are first-run watch items (B05 §7.6).

/**
 * The select stage's gap. It rests on a beat per catalog page walked and per thumbnail scored (the
 * logger reaches Convex at most once a minute), so the longest quiet is the longest step between two
 * of those: the rule over the catalog, its invariant check or the sheet, seconds to a minute or two
 * (unmeasured at region scale). A thumbnail fetch with no timeout that hangs reads late, then
 * stalled, which is the truth. Provisional (Ma1's mechanic): tuned from the first region run.
 */
export const AERIAL_SELECT_QUIET_MS = 5 * MINUTE;

/**
 * The tiles stage's gap, and the pace its beats keep (`tiles.ts`' `ROUND_BEAT_MS` is this number): a
 * beat lands within this of the last in every phase — while a round's Machines run, while a
 * reconcile waits for an earlier run's Machines, while it reads the done records. Each tick starts
 * its read (the done records and Fly's listing, about a minute) two minutes ahead of the beat
 * (`READ_LEAD_MS`), so the beat carries what it found; a read still out at the deadline beats anyway,
 * saying the bucket is still being read, and its answer is a beat of its own when it comes.
 */
export const AERIAL_TILES_BEAT_MS = 10 * MINUTE;

/**
 * The assembler Machine's longest quiet while it writes a zoom (`assemble.ts`' `HEARTBEAT_MS`), read
 * by the laptop every 30 s and relayed as the row's beat.
 */
export const AERIAL_ASSEMBLER_BEAT_MS = 5 * MINUTE;

/**
 * The gap of an `aerial_assemble` row, which is both the assemble stage and verify. Assemble: the
 * Machine's beat ({@link AERIAL_ASSEMBLER_BEAT_MS}) and its start (boot, the index reads, the
 * overviews, the layout; the pilot's whole assembly took 97 s, the region's start is estimated under
 * ten minutes). Late at 20 minutes is the Machine's own watchdog (`MACHINE_STALL_MS`), and the
 * laptop fails the row itself after 30 quiet minutes (`FOLLOW_QUIET_MS`), so *stalled* here means the
 * laptop has stopped relaying (asleep, closed) while the Machine may be fine. Verify: a beat per
 * check, and one per {@link AERIAL_VERIFY_BEAT_EVERY} work tiles of the copies and counts checks.
 */
export const AERIAL_ASSEMBLE_QUIET_MS = 10 * MINUTE;

/** Verify beats once per this many work tiles read in its copies and counts checks. */
export const AERIAL_VERIFY_BEAT_EVERY = 25;

/**
 * The longest quiet a healthy run of each kind is expected to keep between beats, keyed by
 * `importRuns.kind`. Provisional: set from the beat cadence (60 s) plus a margin for one long step,
 * and from the one measured load (about 95 s per 25 batches, 2026-08-09); tuned from the first
 * campaign's events. A kind with no entry gets no verdict: its heartbeat is shown, never called late.
 */
export const RUN_QUIET_MS: Readonly<Record<string, number>> = {
  corpus_campaign: 3 * MINUTE, // between passes: a pnpm start and a Convex call
  region_masks: 2 * MINUTE,
  corpus_merge: 3 * MINUTE,
  canonical_water: 3 * MINUTE,
  sub_area_seed: 2 * MINUTE,
  landmark_match: 3 * MINUTE,
  landmark_seed: 2 * MINUTE,
  floor_prune: 3 * MINUTE,
  standing_seed: 3 * MINUTE,
  absorbed_retire: 3 * MINUTE,
  // The standing rollover's walk (B01-8h-2, provisional D423): it beats once a minute and at each
  // continuation (core's `STANDING_BEAT_MS`), a page a mutation of seconds, so three minutes is one
  // slow page and a margin. Before B01-8h-2 it never beat, so it had no
  // verdict. Provisional (Ma1's mechanic): tuned from the first dry run's events.
  standing_rollover: 3 * MINUTE,
  // A page of 100 bodies (a richness read, up to four cell writes and a moved score's task re-rank
  // each), seconds a call; it beats every page, and every call of its closing rank check and repair.
  prominence_backfill: 2 * MINUTE,
  // `regionStats.recompute` (B01-8d-1): a Convex action that beats once per page of its walk over
  // `waterBodies` (one internal query of 1,000 rows, seconds), then writes one row per state.
  // Provisional, as the loads' gaps are (Ma1's mechanic): a page is its longest quiet, so two
  // minutes is one slow page and a margin. An action killed at Convex's limit stops beating, so it
  // reads late, then stalled, and can be marked failed.
  region_stats: 2 * MINUTE,
  // The enrichment loads that beat once per batch from B01-8d-2 (`etl load-depths`, `lake-depth
  // load`, `bathymetry coverage`, `etl load-access`): a batch is a Convex call of a few seconds, so
  // a few minutes is one slow batch and a margin. Provisional, tuned from the first runs (Ma1).
  // `lake_depth` also names the depth archives' snapshots and the two exports, which record no beat
  // between their open and close; each is a single download or a local pass, so a slow one can read
  // *late*, and only one quiet past half an hour reads *stalled*. The elevation and wind kinds get
  // none yet: their fetches pace themselves against a provider (USGS, NREL), so their quiet isn't
  // known — they read *running* while open, as before.
  osm_depths: 2 * MINUTE,
  lake_depth: 3 * MINUTE,
  bathymetry_coverage: 2 * MINUTE,
  access_parking: 2 * MINUTE,
  access_put_ins: 2 * MINUTE,
  // The summer aerial's stages (B05-3): each gap is a named constant above, with what it rests on.
  aerial_select: AERIAL_SELECT_QUIET_MS,
  aerial_tiles: AERIAL_TILES_BEAT_MS,
  aerial_assemble: AERIAL_ASSEMBLE_QUIET_MS,
};

export type RunLiveness =
  | { state: 'finished' }
  /** Running, but no `progressAt` (a row from before B01-7a). */
  | { state: 'notRecorded' }
  | {
      state: 'running' | 'late' | 'stalled' | 'waiting';
      /** now − progressAt, never negative (a clock ahead of the server reads 0). */
      quietMs: number;
      /** null: no verdict for this kind. */
      expectedMs: number | null;
      /** Set while `waiting`. */
      waitUntil: number | null;
    };

/** What the rule reads of a run: an `importRuns` row, with its wait flattened to `stallWaitUntil`. */
export interface RunLivenessInput {
  kind: string;
  status: 'running' | 'succeeded' | 'failed';
  progressAt?: number;
  markedFailed?: unknown;
  stallWaitUntil?: number;
}

/** The rung of a live verdict, best first: a campaign takes its worst running pass's. */
const RANK: Record<Exclude<RunLiveness['state'], 'finished'>, number> = {
  running: 0,
  notRecorded: 1,
  late: 2,
  waiting: 3,
  stalled: 4,
};

/** A kind's expected gap, or `null` for a kind with no verdict (own keys only: never `toString`). */
export function expectedQuietMs(kind: string): number | null {
  return Object.hasOwn(RUN_QUIET_MS, kind) ? (RUN_QUIET_MS[kind] as number) : null;
}

export function runLiveness(run: RunLivenessInput, now: number): RunLiveness {
  if (run.status !== 'running' || (run.markedFailed !== undefined && run.markedFailed !== null)) {
    return { state: 'finished' };
  }
  if (run.progressAt === undefined || !Number.isFinite(run.progressAt)) {
    return { state: 'notRecorded' };
  }
  const quietMs = Math.max(0, now - run.progressAt);
  const expectedMs = expectedQuietMs(run.kind);
  if (expectedMs === null) return { state: 'running', quietMs, expectedMs, waitUntil: null };
  if (quietMs <= RUN_LATE_FACTOR * expectedMs) {
    return { state: 'running', quietMs, expectedMs, waitUntil: null };
  }
  if (quietMs <= RUN_STALLED_FACTOR * expectedMs) {
    return { state: 'late', quietMs, expectedMs, waitUntil: null };
  }
  if (run.stallWaitUntil !== undefined && now < run.stallWaitUntil) {
    return { state: 'waiting', quietMs, expectedMs, waitUntil: run.stallWaitUntil };
  }
  return { state: 'stalled', quietMs, expectedMs, waitUntil: null };
}

/** Worse first: the higher rung, then the longer quiet. */
function worse(a: RunLiveness, b: RunLiveness): RunLiveness {
  if (a.state === 'finished') return b;
  if (b.state === 'finished') return a;
  const ra = RANK[a.state];
  const rb = RANK[b.state];
  if (ra !== rb) return ra > rb ? a : b;
  const qa = 'quietMs' in a ? a.quietMs : 0;
  const qb = 'quietMs' in b ? b.quietMs : 0;
  return qb > qa ? b : a;
}

/**
 * A campaign's: its running pass's liveness (the worst, if a killed pass was left running beside
 * the live one); between passes, the campaign row's own, quiet since whichever came last — the
 * campaign's own beat or a pass's last report (a pass's close stamps its `progressAt`), so a merge
 * that just finished after 45 minutes doesn't leave the campaign reading stalled. A finished or
 * marked campaign is finished, whatever its passes say.
 *
 * `rule` is the one-run rule it reads each row by: {@link runLiveness}, always, outside a story that
 * pins its own.
 */
export function campaignLiveness(
  campaign: RunLivenessInput,
  passes: readonly RunLivenessInput[],
  now: number,
  rule: (run: RunLivenessInput, now: number) => RunLiveness = runLiveness,
): RunLiveness {
  if (rule(campaign, now).state === 'finished') return { state: 'finished' };
  let live: RunLiveness = { state: 'finished' };
  for (const pass of passes) live = worse(live, rule(pass, now));
  if (live.state !== 'finished') return live;
  let progressAt = campaign.progressAt;
  for (const pass of passes) {
    if (pass.progressAt === undefined || !Number.isFinite(pass.progressAt)) continue;
    progressAt = progressAt === undefined ? pass.progressAt : Math.max(progressAt, pass.progressAt);
  }
  return rule(progressAt === undefined ? campaign : { ...campaign, progressAt }, now);
}

/** What {@link offersCampaignMark} reads of a campaign row. */
export interface CampaignMarkCampaign {
  status: 'running' | 'succeeded' | 'failed';
  markedFailed?: unknown;
  /** The script's own beat, stamped as each pass begins (`run-corpus.sh`'s `begin_pass`). */
  progressAt?: number;
}

/** What it reads of the campaign's newest pass (by start). */
export interface CampaignMarkPass {
  /** When the console marked it failed; `null` when it isn't marked. */
  markedAt: number | null;
  progressAt?: number;
  /** The loader's own close came after the mark (`importRuns.loaderFinish`). */
  loaderFinished: boolean;
}

/**
 * **Whether a campaign offers *Mark the campaign failed too*** — the founder's ruling on the
 * Machinery follow-up of 2026-11-27: after a campaign's pass is marked failed, the campaign itself
 * can be marked in the same breath, while nothing says the laptop is still at it. One rule, read by
 * the server for the pages and again inside the write, so the offer and the refusal can't disagree.
 *
 * True only while all hold: the campaign row is still open (running, not marked); its newest pass
 * is marked failed; and nothing moved after the mark — the pass hasn't beaten or closed itself, and
 * the script hasn't beaten the campaign (it does so as it begins the next pass, before that pass's
 * row opens). A later pass, a campaign that closed, or a mark undone all end it.
 */
export function offersCampaignMark(
  campaign: CampaignMarkCampaign,
  newestPass: CampaignMarkPass | null,
): boolean {
  if (campaign.status !== 'running') return false;
  if (campaign.markedFailed !== undefined && campaign.markedFailed !== null) return false;
  if (newestPass === null || newestPass.markedAt === null) return false;
  if (newestPass.loaderFinished) return false;
  const markedAt = newestPass.markedAt;
  const after = (at: number | undefined) => at !== undefined && at > markedAt;
  return !after(newestPass.progressAt) && !after(campaign.progressAt);
}
