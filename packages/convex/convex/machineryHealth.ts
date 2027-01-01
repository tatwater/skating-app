/**
 * **Machinery › Health's reads and its one write** (B01-8e, D356–D358): every cron's reading by core's
 * one state rule (`healthState`), seven days of trouble from the day rollup (`cronDays`), the quotas
 * still metered without dollars, and *Run now* for the six crons with no page of their own.
 *
 * Reads are gated `machinery.read`; a clock-taking read takes the caller's `now` on Machinery's
 * ten-minute read clock (core's `machineryReadClock`), and the web paces every read whose rows churn
 * (`usePacedRead`, ten minutes). **Heartbeats only** (D358): `summary` reads one heartbeat per cron,
 * its last run unless the last tick failed (as the cron cards read it, so they agree), and its work
 * counts capped at {@link HEALTH_WORK_CAP}; the laptop's reads are the newest listed corpus run,
 * the newest listed enrichment run and the newest summer aerial build's lead row (B05-3, `aerialTail`), and only when asked (`corpus: true`, the console's one read).
 *
 * Open-Meteo's meter stays `machineryWeather.meterToday` and `meterHistory`, which Health reuses as
 * the Weather page does; `meters` adds ORS and Fly.
 *
 * **What each read costs** (the founder's cost rule, D358; measured on a throwaway backend, see the
 * phase doc): `summary` — 53 heartbeat point reads, a last run unless the last tick failed, the four
 * weather chains' newest runs (≤ 24 each, as `cronRuns.openRun` scans), and the work counts
 * (`lib/cronJobState`'s `cronWorkOf`: ≤ 66 small ranges, each ≤ 21 rows), and with `corpus: true` three
 * `importRuns` rows (the newest corpus, enrichment and summer aerial runs), a campaign's passes (≤ 20
 * each), the newest summer aerial build's rows (one `by_campaign` range, ≤ 50: `aerialTail`), and the
 * newest campaign row with its passes as its page reads them (`owedViewOf`: ≤ 1 + 20 + 50 rows, three
 * ranges; about 22 KB for a campaign of eight passes and three by-hand runs); `week` — one `cronDays`
 * range (7 rows), two `by_job_outcome_started` ranges a cron from the day's start (≤ 20 each) and
 * today's `importRuns` (`by_started`, ≤ 200, the rollup's bound; the web paces `week`, since a
 * running campaign patches its row on every flush); `meters` — one `externalApiCalls` range (≤ 15 rows) and one `imageryCounts` row. `runNow` — the
 * press's heartbeat, its parked reads (`.first()` each), one audit row and one scheduled tick.
 */

import {
  archiveSeasonAt,
  type CronLastRun,
  type CronLivenessInput,
  type CronSchedule,
  callerNow,
  chainFailStreakOf,
  chainLiveness,
  corpusCampaignTier,
  corpusPassesOwed,
  corpusResumeCommands,
  corpusTierFlags,
  cronLiveness,
  cronOpenRunAt,
  type HealthFacts,
  type HealthFamily,
  type HealthVerdict,
  healthCounts,
  healthFamilyOf,
  healthTitleOf,
  healthVerdict,
  MACHINERY_READ_AHEAD_MS,
  MACHINERY_READ_SLACK_MS,
  ROLLOVER_STANDING_JOB,
  type RunListing,
  runHealth,
  runNowDueSoonRefusal,
} from '@skating/core';
import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { type MutationCtx, mutation, type QueryCtx, query } from './_generated/server';
import {
  CRON_JOBS,
  type CronJobEntry,
  type CronPipeline,
  type CronRecordMode,
  cronJob,
  cronJobRunsHere,
  cronRunsHere,
  cronScheduleOf,
  HEALTH_RUNNABLE,
  type HealthRunnableJob,
} from './cronJobs';
import { isLocalFailure, ROLLUP_LOCAL_RUNS } from './cronRunJobs';
import { OPEN_RUN_LOOKBACK, OPEN_RUN_SCAN } from './cronRuns';
import { dueForDailyRetry } from './isochrones';
import { ORS_PROVIDER } from './lib/apiMeter';
import { composed, writeAudit } from './lib/audit';
import { requireCapability } from './lib/auth';
import {
  type CronWork,
  cronHealth,
  cronWorkOf,
  ERASURE_CONTENT_CRON,
  ERASURE_SETTLE_CRON,
  erasureParkedOf,
  failingWorkOf,
  queueParkedOf,
  HEALTH_WORK_CAP as WORK_CAP,
  workOf,
} from './lib/cronJobState';
import { deploymentTier, type SharedDataWriter, sharedDataWriter } from './lib/deployment';
import type { FailingJob } from './lib/enums';
import { NOT_RUN_HERE, refuseUnlessHere } from './lib/sharedJobs';
import { literals } from './lib/validators';
import {
  chainViewOf,
  cronHeartbeatFactsOf,
  cronLivenessInput,
  cronLivenessInputOf,
  heartbeatOf,
  type RunChainView,
} from './machineryCrons';
import {
  aerialTail,
  aerialTitleOf,
  campaignPassesOf,
  listedTail,
  recordedFlagsOf,
} from './machineryRuns';
import { RUN_NOW_BUSY } from './machineryWeather';

/**
 * The most of one cron's failing or parked work `summary` counts (it reads one more to tell): Health
 * says *20+*; the full count, to 200, stays on `recurringJobs.health`.
 */
export const HEALTH_WORK_CAP = WORK_CAP;

/** Days of rollup `week` reads, before the day it is asked for. */
export const HEALTH_WEEK_DAYS = 7;

/** Days of the ORS meter's history `meters` reads, before today. */
export const HEALTH_METER_DAYS = 14;

// ── The views ──────────────────────────────────────────────────────────────────────────────────

/** One cron as Health, the lanes and the Overview read it. */
export type HealthCronView = {
  /** The registry name (`cronJobs.ts`). */
  job: string;
  /** Core's `healthTitleOf`. */
  title: string;
  /** Core's `HEALTH_FAMILY_OF`: the Machinery page it belongs to. */
  family: HealthFamily;
  /** The registry's finer label. */
  pipeline: CronPipeline;
  schedule: CronSchedule;
  record: CronRecordMode;
  /** Core's `cronLiveness` inputs, so the web re-reads the verdict on its own clock. */
  inputs: CronLivenessInput;
  /** The rule's other inputs: the heartbeat's streak and last failure, the job's work counted. */
  facts: HealthFacts;
  /** A work count reached {@link HEALTH_WORK_CAP}: `parked` and `failing` are floors (*20+*). */
  capped: boolean;
  /**
   * When the oldest piece counted in `facts.failing` first failed — a piece still in its walk, or a
   * parked one its own walk retries (B01-8g-1a; `jobFailures.firstFailedAt` over the rows the work
   * count already reads, so the oldest of those once `capped`); `null` with none. A family page's
   * *Since …* under a cron that is retrying on its own.
   */
  failingSince: number | null;
  /** The last run, read unless the heartbeat's last tick failed; else `null`. */
  lastRun: CronLastRun;
  lastOkAt: number | null;
  /** The heartbeat's last error (trimmed to 500 characters by the recorder), or `null`. */
  lastError: string | null;
  /** A chained job's open run (the weather chains), for core's `cronOpenRunAt`; else `null`. */
  openRun: { startedAt: number; chain: RunChainView } | null;
  /** Core's `healthState` at {@link HealthSummaryView.answeredAt}. */
  verdict: HealthVerdict;
};

/**
 * **Every cron, read once** — what the Machinery frame (the lamp, the lane's tail, the rail badge) and
 * the Overview's card both mount.
 */
export type HealthSummaryView = {
  /** The `now` the verdicts were read at (the read clock's): the lamp's *As of*. */
  answeredAt: number;
  /** All 53, in the registry's order. */
  crons: HealthCronView[];
  /** Crons running at `answeredAt` (an announcing action inside the action limit, an open chain). */
  running: { job: string; since: number }[];
  /**
   * Core's `healthCounts` over the crons' verdicts: *Needs a hand* (red), *Retrying on its own*
   * (amber) — and a `noTier` deployment as one more needing a hand (B07 §2.3).
   */
  counts: { needsHand: number; retrying: number };
  /**
   * Which deployment writes the shared data (B07 §2.3, `lib/deployment`'s `sharedDataWriter`):
   * `production`, `elsewhere` (not this one: its production-only crons read *not run here*), or
   * `noTier` (no tier stated, so not this one either: the web counts it as needing a hand).
   * Optional so an older answer still draws.
   */
  sharedData?: SharedDataWriter;
  /**
   * The newest corpus run Machinery lists (a laptop campaign or a by-hand pass), asked for with
   * `corpus: true` — the Overview's card, which reads no lanes; `null` when not asked or nothing is
   * listed. Not in `counts`: the caller adds its tone (the web's `machineryCounts`).
   */
  corpus: HealthCorpusView | null;
  /**
   * The newest enrichment run Machinery lists, asked with the same `corpus: true` (B01-8e-2): a
   * failed or stalled enrichment run waits on a person as much as a corpus run does, and the rail
   * badge, the Health lane, the page's callouts and the Overview card count it from this one read on
   * every console page (the frame's `lanes` exist only under Machinery). `null` when not asked or
   * nothing is listed. Not in `counts`, as `corpus`.
   */
  enrichment: HealthCorpusView | null;
  /**
   * The newest summer aerial build's lead row, judged whole as its page judges it (B05-3, D366;
   * `machineryRuns.aerialTail`: its open row, the worst by the stall rule and never one abandoned,
   * else the row its phase is about; *refused* where the build refused and *checks failed* where its
   * verify's checks did, D370), asked with the same
   * `corpus: true`: a stalled or failed build stage waits on a person as a corpus run does, so the
   * rail badge, the Health lane and the callouts count it from this read, by the same stall rule.
   * `null` when not asked or nothing is listed. Not in `counts`, as `corpus`. Optional so an older
   * fixture still reads.
   */
  aerial?: HealthCorpusView | null;
  /**
   * The by-hand passes the newest corpus campaign still owes (*Prune floor*, *Seed standing*,
   * *Retire absorbed*), asked with the same `corpus: true` (register Ma103, fork 11 ruled (c)): core's
   * `corpusPassesOwed`, the rule the campaign page's *Your machine* prints them by, so Health names
   * what that page offers. `null` when not asked, no campaign is recorded, or it owes none (still
   * running, or every by-hand pass done). Not in `counts`: owed by hand is *waiting on you*, quiet.
   * Optional so an older fixture still reads.
   */
  owed?: HealthOwedView | null;
};

/** The newest campaign's by-hand passes still owed, as Health's *On your machine* names them. */
export type HealthOwedView = {
  /** The campaign's row: the page that says how to run them. */
  runId: Id<'importRuns'>;
  /** In the order to run them (core's): *retire-absorbed* first while required, else the plan's. */
  passes: {
    /** `corpusRunPlan`'s name (`prune-floor`, `seed-standing`, `retire-absorbed`). */
    pass: string;
    /** The merge absorbed pairs nobody has folded yet (the page's *required*). */
    required: boolean;
    /** When this campaign's own run of it last finished or reported (a failed or dry run), or `null`. */
    at: number | null;
  }[];
};

/** The newest listed laptop run (corpus or enrichment), as the console draws it beside the crons. */
export type HealthCorpusView = {
  runId: Id<'importRuns'>;
  /** The run's own label (a campaign id, or a pass's name). */
  label: string;
  /** Core's `runHealth` over its verdict (`machineryRuns.listedTail`, the sidebar's) at `answeredAt`. */
  verdict: HealthVerdict;
  /** When it finished, or — still going — when it last reported. */
  at: number;
};

/** One cron's trouble on one day of the bars. */
export type HealthDayJobView = {
  job: string;
  /** Red when it failed and stayed failed, was killed, or stalled that day; amber otherwise. */
  tone: 'red' | 'amber';
  failed: number;
  killed: number;
  /** Failures a good tick followed the same day. */
  recovered: number;
  lateSpells: number;
  stalledSpells: number;
};

/**
 * One bar: `red` counts the crons drawn red that day and the laptop's failed or stalled runs;
 * `amber` the crons drawn amber (late spells, failures that recovered on their own). The tooltip
 * names `jobs`.
 */
export type HealthDayView = {
  /** The UTC midnight. */
  day: number;
  red: number;
  amber: number;
  jobs: HealthDayJobView[];
  local: { failed: number; stalled: number };
};

export type HealthWeekView = {
  /** The rolled-up days before the asked day, oldest first; a day the rollup hasn't reached is absent. */
  days: HealthDayView[];
  /** The asked day, live: its failed and killed runs so far (late and stalled come from `summary`). */
  today: HealthDayView;
  /** The newest day rolled up, or `null` before the first rollup. */
  rolledUpThrough: number | null;
};

export type HealthMetersView = {
  /** In-app drive-time requests to OpenRouteService (`externalApiCalls`, provider `ors`), per UTC day. */
  ors: { today: number; history: { day: number; calls: number }[] };
  /** The season's cut machine-minutes (`imageryCounts.machineMs`); `null` with no season counted. */
  fly: { season: string | null; machineMinutes: number | null };
};

/** A *Run now* press, recorded: its audit row. */
export type HealthReceipt = { actionId: Id<'moderationActions'> };

// ── Bounds ─────────────────────────────────────────────────────────────────────────────────────

const MINUTE = 60_000;
const DAY = 86_400_000;
/** Today's failed or killed runs `week` reads per cron and outcome (`by_job_outcome_started`). */
export const HEALTH_TODAY_RUNS = 20;

const dayOf = (at: number) => Math.floor(at / DAY) * DAY;

// ── summary ────────────────────────────────────────────────────────────────────────────────────

/**
 * A chained cron's newest runs as `cronRuns.openRun` scans them (`by_job_started`, desc,
 * {@link OPEN_RUN_SCAN}): its open chain (the newest of its newest {@link OPEN_RUN_LOOKBACK} chains
 * still open) and its newest chain, open or closed — a walk a corpus load scheduled moves no
 * heartbeat, so its run may be newer than the heartbeat's.
 */
async function chainsOf(
  ctx: QueryCtx,
  job: string,
): Promise<{
  open: Doc<'cronRuns'> | null;
  newest: Doc<'cronRuns'> | null;
  chainFailStreak: number;
}> {
  const runs = await ctx.db
    .query('cronRuns')
    .withIndex('by_job_started', (q) => q.eq('job', job))
    .order('desc')
    .take(OPEN_RUN_SCAN);
  let open: Doc<'cronRuns'> | null = null;
  let newest: Doc<'cronRuns'> | null = null;
  let chains = 0;
  const seen: Doc<'cronRuns'>[] = [];
  for (const run of runs) {
    if (run.chain === undefined) continue;
    newest ??= run;
    if (++chains > OPEN_RUN_LOOKBACK) break;
    seen.push(run);
    if (run.chain.open > 0) open ??= run;
  }
  return { open, newest, chainFailStreak: chainFailStreakOf(seen) };
}

/**
 * One cron as Health reads it at `now`: its heartbeat (passed in), its last run unless the last tick
 * failed (or a chained run newer than the heartbeat's), its open chain, its work, and core's
 * verdict over them.
 */
async function cronViewOf(
  ctx: QueryCtx,
  entry: CronJobEntry,
  hb: Doc<'cronHeartbeats'> | null,
  work: CronWork,
  now: number,
): Promise<HealthCronView> {
  const schedule = cronScheduleOf(entry.schedule);
  const inputs = await cronLivenessInput(ctx, entry, hb);
  const liveness = cronLiveness(inputs, schedule, now);
  let facts = cronHeartbeatFactsOf(hb);
  // The last run, as the cron cards read it (`machineryCrons.cronJobViews`), so Health, the Overview,
  // the cards and the lanes give one word: a refused run the quiet ticks since haven't superseded is
  // *retried*, a red streak a kill ended is *cut off*, a chain that closed failed after its tick worked
  // is *retrying*. Skipped only when the last tick failed: its run is that failure, already the streak.
  let last =
    hb?.lastRunId !== undefined && hb.lastOutcome !== 'failed'
      ? await ctx.db.get(hb.lastRunId)
      : null;
  let openRun: HealthCronView['openRun'] = null;
  if (entry.chained === true) {
    const chains = await chainsOf(ctx, entry.name);
    facts = {
      ...facts,
      chainFailStreak: chains.chainFailStreak,
      chainNewestAt: chains.newest?.startedAt ?? null,
    };
    const chain = chains.open === null ? null : chainViewOf(chains.open.chain);
    if (chains.open !== null && chain !== null) {
      openRun = { startedAt: chains.open.startedAt, chain };
    }
    // A closed chain no tick started is the cron's last run when it is the newer (Ma53).
    const newest = chains.newest;
    if (
      newest !== null &&
      newest.chain !== undefined &&
      !(newest.chain.open > 0) &&
      newest.startedAt > (hb?.lastTickAt ?? Number.NEGATIVE_INFINITY)
    ) {
      last = newest;
    }
  }
  const lastRun: CronLastRun =
    last === null ? null : { startedAt: last.startedAt, outcome: last.outcome };
  const verdict = cronHealth(now, liveness, lastRun, cronOpenRunAt(openRun, now), facts, work);
  const family = healthFamilyOf(entry.name);
  if (family === null) {
    // Pinned by `healthFamilies.test.ts`: every registry cron has a family.
    throw new Error(`machineryHealth: "${entry.name}" has no family`);
  }
  return {
    job: entry.name,
    title: healthTitleOf(entry.name),
    family,
    pipeline: entry.pipeline,
    schedule,
    record: entry.record,
    inputs,
    facts: { ...facts, parked: work.parked, failing: work.failing },
    capped: work.capped,
    failingSince: work.failingSince,
    lastRun,
    lastOkAt: hb?.lastOkAt ?? null,
    lastError: hb?.lastError ?? null,
    openRun,
    verdict,
  };
}

/**
 * **Every cron, read once** (`machinery.read`, on the read clock): per registry entry one heartbeat
 * point read (`by_job`), its last run unless the last tick failed, the four weather chains'
 * newest runs, and the work every cron owns (`cronWorkOf`, capped at {@link HEALTH_WORK_CAP}); core's
 * `healthState` per cron, the running list, and core's `healthCounts`.
 */
export const summary = query({
  args: { now: v.optional(v.number()), corpus: v.optional(v.boolean()) },
  handler: async (ctx, args): Promise<HealthSummaryView> => {
    await requireCapability(ctx, 'machinery.read');
    const now = callerNow(args.now, Date.now(), MACHINERY_READ_SLACK_MS, MACHINERY_READ_AHEAD_MS);
    const work = await cronWorkOf(
      ctx,
      CRON_JOBS.map((e) => e.name),
    );
    const crons: HealthCronView[] = [];
    const running: { job: string; since: number }[] = [];
    for (const entry of CRON_JOBS) {
      const hb = await heartbeatOf(ctx, entry.name);
      const view = await cronViewOf(ctx, entry, hb, workOf(work, entry.name), now);
      crons.push(view);
      const liveness = cronLiveness(view.inputs, view.schedule, now);
      if (liveness.state === 'running') running.push({ job: entry.name, since: liveness.since });
      else if (view.openRun !== null && chainLiveness(view.openRun.chain, now) === 'running') {
        running.push({ job: entry.name, since: view.openRun.startedAt });
      }
    }
    const sharedData = sharedDataWriter();
    return {
      answeredAt: now,
      crons,
      running,
      sharedData,
      // A deployment with no tier is one item needing a hand (B07 §2.3): nothing that writes shared
      // data runs, and every surface that counts from here (the rail, the Overview) shows it.
      counts: healthCounts([
        ...crons.map((c) => c.verdict),
        ...(sharedData === 'noTier' ? [healthVerdict('noTier')] : []),
      ]),
      corpus: args.corpus === true ? await listedViewOf(ctx, 'corpus', now) : null,
      enrichment: args.corpus === true ? await listedViewOf(ctx, 'enrichment', now) : null,
      aerial: args.corpus === true ? await listedViewOf(ctx, 'aerial', now) : null,
      owed: args.corpus === true ? await owedViewOf(ctx, now) : null,
    };
  },
});

/**
 * The newest run listed on `listing`'s page and core's `runHealth` over the sidebar's verdict for it
 * (`machineryRuns.listedTail`: one `by_listed_started` row and, for a campaign, its passes, at most
 * `machineryRuns.CAMPAIGN_PASS_LIMIT`, 20); `null` when nothing is listed.
 */
async function listedViewOf(
  ctx: QueryCtx,
  listing: RunListing,
  now: number,
): Promise<HealthCorpusView | null> {
  // The summer aerial's entry judges its newest build whole (`aerialTail`), as its page does; a
  // refused build says *refused*, and one whose checks failed *checks failed*, as its page and lane
  // do (D370): its phase, by core's rule (`aerialFailedAs`).
  const tail =
    listing === 'aerial'
      ? await aerialTail(ctx, now)
      : await listedTail(ctx, listing, now).then((t) =>
          t === null ? null : { ...t, failedAs: null },
        );
  if (tail === null) return null;
  const { run, liveness, failedAs } = tail;
  const failed = run.status === 'failed' || run.markedFailed !== undefined;
  return {
    runId: run._id,
    // A summer aerial stage by its stage and build: select's own label names neither.
    label: listing === 'aerial' ? aerialTitleOf(run) : run.label,
    verdict: runHealth({ failed, failedAs }, liveness),
    at:
      liveness.state === 'finished'
        ? (run.finishedAt ?? run.startedAt)
        : (run.progressAt ?? run.startedAt),
  };
}

/**
 * The by-hand passes the newest campaign row (`by_kind_started`, one row) still owes, by core's
 * `corpusPassesOwed` over its passes as its page reads them (`machineryRuns.campaignPassesOf`: one
 * `by_parent` range of at most 20 and one `by_campaign` range of at most 50); `null` with no campaign
 * row or nothing owed.
 */
export async function owedViewOf(ctx: QueryCtx, now: number): Promise<HealthOwedView | null> {
  const row = await ctx.db
    .query('importRuns')
    .withIndex('by_kind_started', (q) => q.eq('kind', 'corpus_campaign'))
    .order('desc')
    .first();
  // A campaign with no id (rebuilt from runs that kept none) has nothing its page can print, and so
  // owes nothing Health could send a person to: no passes are read for it.
  if (row === null || row.campaignId === undefined) return null;
  const { liveness, passes } = await campaignPassesOf(ctx, row, now);
  const owed = corpusPassesOwed(
    { status: row.status, marked: row.markedFailed !== undefined, liveness: liveness.state },
    passes,
  );
  if (owed.length === 0) return null;
  // Only what the campaign page can print a command for (core's own refusals: an id unsafe to paste,
  // a command that isn't paste-safe, a campaign that ran on another deployment than this one, as a
  // refresh from production leaves on dev, D474): Health never names a pass its link can't help with.
  const printable = corpusResumeCommands(
    // The by-hand lines name the campaign alone (no run id), and read no flag but `--prod`.
    {
      campaignId: row.campaignId,
      flags: corpusTierFlags(corpusCampaignTier(recordedFlagsOf(row))),
    },
    passes,
    deploymentTier() ?? 'unknown',
  );
  if (printable.commands.length === 0) return null;
  return {
    runId: row._id,
    passes: owed.map((pass) => {
      const p = passes.find((x) => x.pass === pass);
      const run = p?.run ?? null;
      return {
        pass,
        required: p?.state === 'required',
        at: run === null ? null : (run.finishedAt ?? run.startedAt),
      };
    }),
  };
}

// ── week ───────────────────────────────────────────────────────────────────────────────────────

/** A rolled-up cron's tone: red when a failure stayed, a tick was killed, or it stalled. */
export function dayJobTone(j: Doc<'cronDays'>['jobs'][number]): 'red' | 'amber' {
  return j.killed > 0 || j.stalledSpells > 0 || j.failed > j.recovered ? 'red' : 'amber';
}

/** A `cronDays` row as a bar. */
export function dayViewOf(row: Pick<Doc<'cronDays'>, 'day' | 'jobs' | 'local'>): HealthDayView {
  const jobs: HealthDayJobView[] = row.jobs.map((j) => ({
    job: j.job,
    tone: dayJobTone(j),
    failed: j.failed,
    killed: j.killed,
    recovered: j.recovered,
    lateSpells: j.lateSpells,
    stalledSpells: j.stalledSpells,
  }));
  const red = jobs.filter((j) => j.tone === 'red').length + row.local.failed + row.local.stalled;
  return {
    day: row.day,
    red,
    amber: jobs.length - jobs.filter((j) => j.tone === 'red').length,
    jobs,
    local: row.local,
  };
}

/**
 * **Seven days of trouble** (`machinery.read`; day-keyed, no clock): the {@link HEALTH_WEEK_DAYS}
 * `cronDays` rows before `day` (its UTC midnight; one `by_day` range) and the day itself live — each
 * cron's failed and killed runs since its start (`by_job_outcome_started`, one range per outcome,
 * ≤ {@link HEALTH_TODAY_RUNS}), drawn red (whether one recovers is the summary's to say).
 */
export const week = query({
  args: { day: v.number() },
  handler: async (ctx, args): Promise<HealthWeekView> => {
    await requireCapability(ctx, 'machinery.read');
    const day = dayOf(args.day);
    const rows = await ctx.db
      .query('cronDays')
      .withIndex('by_day', (q) => q.gte('day', day - HEALTH_WEEK_DAYS * DAY).lt('day', day))
      .take(HEALTH_WEEK_DAYS);
    const newest = await ctx.db.query('cronDays').withIndex('by_day').order('desc').first();
    const jobs: HealthDayJobView[] = [];
    for (const entry of CRON_JOBS) {
      const of = async (outcome: 'failed' | 'killed') =>
        (
          await ctx.db
            .query('cronRuns')
            .withIndex('by_job_outcome_started', (q) =>
              q
                .eq('job', entry.name)
                .eq('outcome', outcome)
                .gte('startedAt', day)
                .lt('startedAt', day + DAY),
            )
            .take(HEALTH_TODAY_RUNS)
        ).length;
      const failed = await of('failed');
      const killed = await of('killed');
      if (failed + killed > 0) {
        jobs.push({
          job: entry.name,
          tone: 'red',
          failed,
          killed,
          recovered: 0,
          lateSpells: 0,
          stalledSpells: 0,
        });
      }
    }
    // Today's laptop failures by the rollup's own rule (every run started today that failed or was
    // marked failed, not only the newest), so today reads the same before and after its rollup. A
    // stall needs a clock, which this day-keyed read doesn't take: the page adds the newest runs'.
    const runs = await ctx.db
      .query('importRuns')
      .withIndex('by_started', (q) => q.gte('startedAt', day).lt('startedAt', day + DAY))
      .order('desc')
      .take(ROLLUP_LOCAL_RUNS);
    const localFailed = runs.filter(isLocalFailure).length;
    return {
      days: rows.map(dayViewOf),
      today: {
        day,
        red: jobs.length + localFailed,
        amber: 0,
        jobs,
        local: { failed: localFailed, stalled: 0 },
      },
      rolledUpThrough: newest?.day ?? null,
    };
  },
});

// ── meters ─────────────────────────────────────────────────────────────────────────────────────

/**
 * **The quotas Health meters without dollars** (`machinery.read`; day-keyed): ORS's
 * `externalApiCalls` rows for `day` and the {@link HEALTH_METER_DAYS} before it (`by_provider_day`,
 * one range), and the season's cut machine-minutes (`imageryCounts.machineMs`, one row). Open-Meteo
 * is `machineryWeather.meterToday`/`meterHistory`, never re-read here.
 */
export const meters = query({
  args: { day: v.number() },
  handler: async (ctx, args): Promise<HealthMetersView> => {
    await requireCapability(ctx, 'machinery.read');
    const day = dayOf(args.day);
    const rows = await ctx.db
      .query('externalApiCalls')
      .withIndex('by_provider_day', (q) =>
        q
          .eq('provider', ORS_PROVIDER)
          .gte('dayMs', day - HEALTH_METER_DAYS * DAY)
          .lte('dayMs', day),
      )
      .take(HEALTH_METER_DAYS + 1);
    const season = archiveSeasonAt(day);
    const counts = await ctx.db
      .query('imageryCounts')
      .withIndex('by_season', (q) => q.eq('season', season))
      .first();
    return {
      ors: {
        today: rows.find((r) => r.dayMs === day)?.calls ?? 0,
        history: rows.filter((r) => r.dayMs < day).map((r) => ({ day: r.dayMs, calls: r.calls })),
      },
      fly: {
        season: counts === null ? null : season,
        machineMinutes:
          counts?.machineMs === undefined ? null : Math.round(counts.machineMs / MINUTE),
      },
    };
  },
});

// ── Run now ────────────────────────────────────────────────────────────────────────────────────

/** Nothing parked for the press to retry. */
export const NOTHING_PARKED = 'Nothing is parked right now, so there’s nothing for it to retry.';
/** The metrics rollup ran a moment ago. */
export const RAN_RECENTLY = (minutes: number) =>
  minutes < 1
    ? 'It ran less than a minute ago. Give it a few minutes.'
    : `It ran ${minutes} minute${minutes === 1 ? '' : 's'} ago. Give it a few minutes.`;
export { RUN_NOW_DUE_SOON } from '@skating/core';
export { RUN_NOW_BUSY };

/** A press already accepted whose tick hasn't recorded yet. */
export const RUN_NOW_PENDING = 'It’s already been started and hasn’t run yet. Give it a minute.';

/**
 * How long an accepted press holds the job before its tick records: far past the scheduler's
 * start-up, so a tick that never ran doesn't hold the button for good.
 */
export const RUN_NOW_PENDING_MS = 10 * MINUTE;

/** How recent a rollup refuses a press. */
export const RAN_RECENTLY_MS = 10 * MINUTE;

/** Where one press's parked work lives: a `jobFailures` job (parked, or any failing), or a queue. */
export type ParkedSource =
  | { failing: FailingJob; any?: true }
  | { erasure: 'content' | 'settlements' }
  | { queue: 'bodyLibraryQueue' };

/**
 * **The work each of Health's six relieves** — what *nothing parked* reads at press time, `null` for
 * the rollup (it relieves none). From the retries' own walks: the daily recurring retry walks the
 * prompts, the cards, the Inbox's backfill, the Corpus tasks' backfill, the Bodies library's queue, the
 * known features' member jobs when parked, people's drive-time zones when parked or past their quick
 * retry (`isochrones.dueForDailyRetry`), and the rollover's bodies and
 * the Corpus tasks' repair whether parked or failing (`recurringJobs`' `retryOne`); the erasure retry its parked content and photo settlements; the
 * geometry retry its parked bodies and its parked mark walks; the others their `jobFailures` mirror.
 */
export const HEALTH_RUN_PARKED: Readonly<
  Record<HealthRunnableJob, readonly ParkedSource[] | null>
> = {
  'retry parked recurring work': [
    { failing: 'prompts' },
    { failing: 'cards' },
    { failing: 'standingRollover', any: true },
    { failing: 'inboxBackfill' },
    { failing: 'corpusTaskBackfill' },
    { failing: 'corpusTaskRepair', any: true },
    { queue: 'bodyLibraryQueue' },
    // The two counted on the retry's own row, which it walks as well.
    { failing: 'featureMembers' },
    { failing: 'driveTimeZones' },
  ],
  'retry parked erasure work': [{ erasure: 'content' }, { erasure: 'settlements' }],
  'retry parked notifications': [{ failing: 'notifications' }],
  'retry parked suspension resets': [{ failing: 'lapses' }],
  // Its parked bodies, and its parked mark walks (`geoWalk.retryParkedWalks`, the same run).
  'retry parked body geometry': [{ failing: 'bodyGeo' }, { failing: 'geoMarks' }],
  'roll up operator metrics': null,
};

/** The pieces a press would retry, counted to the cap across its sources (`0`: nothing parked). */
async function parkedFor(
  ctx: QueryCtx,
  sources: readonly ParkedSource[],
  now: number,
): Promise<number> {
  let n = 0;
  for (const source of sources) {
    if (n > WORK_CAP) break;
    // The rollover's bodies are retried only where the rollover runs (B07 §2.3): elsewhere they're
    // nothing a press would retry, so they never make a press look worth it.
    if (
      'failing' in source &&
      source.failing === 'standingRollover' &&
      !cronJobRunsHere(ROLLOVER_STANDING_JOB)
    ) {
      continue;
    }
    // Not only the parked ones: the run takes those whose quick retry never came as well.
    if ('failing' in source && source.failing === 'driveTimeZones') {
      n += (await dueForDailyRetry(ctx, now).take(WORK_CAP + 1)).length;
      continue;
    }
    const w =
      'failing' in source
        ? await failingWorkOf(ctx, source.failing)
        : 'queue' in source
          ? await queueParkedOf(ctx, source.queue)
          : source.erasure === 'content'
            ? await erasureParkedOf(ctx)
            : await queueParkedOf(ctx, 'photoSettlementQueue');
    n += w.parked + ('failing' in source && source.any === true ? w.failing : 0);
  }
  return Math.min(n, WORK_CAP + 1);
}

/**
 * Why a press of `job` is refused now, or `null`: a run under way (an announcing action inside the
 * action limit); a press already accepted whose tick hasn't recorded yet ({@link RUN_NOW_PENDING});
 * a fixed-time job within half an hour of its own run (core's `runNowDueSoonRefusal`,
 * Ma51); the rollup run in the last ten minutes; nothing parked for it to retry. One sentence each,
 * for a toast.
 */
export async function runNowRefusal(
  ctx: QueryCtx,
  job: HealthRunnableJob,
  now: number,
): Promise<{ refusal: string } | { parked: number | null }> {
  const entry = cronJob(job);
  if (entry === null) throw new Error(`machineryHealth: "${job}" is not in the registry`);
  // Not run on this deployment (B07 §2.3): before anything is read.
  if (!cronRunsHere(entry)) return { refusal: NOT_RUN_HERE };
  const hb = await heartbeatOf(ctx, job);
  const schedule = cronScheduleOf(entry.schedule);
  // Only `running` is read here, which a moved schedule never changes: no records read (Ma250).
  const liveness = cronLiveness(cronLivenessInputOf(entry, hb), schedule, now);
  if (liveness.state === 'running') return { refusal: RUN_NOW_BUSY };
  // The press is the claim: an accepted press is its audit row, written in the mutation that
  // schedules the tick. A second press before that tick records reads it (and, if the two race,
  // conflicts with its insert and retries into it), so two presses never schedule two ticks.
  const pressed = await ctx.db
    .query('moderationActions')
    .withIndex('by_target_action', (q) =>
      q.eq('targetType', 'cronJob').eq('targetId', job).eq('action', 'run_cron'),
    )
    .order('desc')
    .first();
  if (
    pressed !== null &&
    pressed.createdAt > (hb?.lastTickAt ?? Number.NEGATIVE_INFINITY) &&
    now - pressed.createdAt < RUN_NOW_PENDING_MS
  ) {
    return { refusal: RUN_NOW_PENDING };
  }
  const dueSoon = runNowDueSoonRefusal(schedule, now);
  if (dueSoon !== null) return { refusal: dueSoon };
  const sources = HEALTH_RUN_PARKED[job];
  if (sources === null) {
    const last = hb?.lastTickAt;
    if (last !== undefined && now - last < RAN_RECENTLY_MS) {
      return { refusal: RAN_RECENTLY(Math.floor(Math.max(0, now - last) / MINUTE)) };
    }
    return { parked: null };
  }
  const parked = await parkedFor(ctx, sources, now);
  if (parked === 0) return { refusal: NOTHING_PARKED };
  return { parked };
}

/** The press's one path: the refusals, then one audit row and the dispatcher, manual, by the presser. */
export async function runNowImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  job: HealthRunnableJob,
): Promise<HealthReceipt> {
  // A production-only job where this deployment doesn't write shared data (B07 §2.3): refused first.
  refuseUnlessHere(job);
  const now = Date.now();
  const judged = await runNowRefusal(ctx, job, now);
  if ('refusal' in judged) throw new ConvexError(judged.refusal);
  const actionId = await writeAudit(ctx, {
    actorId: actor._id,
    action: 'run_cron',
    targetType: 'cronJob',
    targetId: job,
    reason: composed`Ran ${healthTitleOf(job)} now`,
    metadata: {
      job,
      trigger: 'manual',
      ...(judged.parked !== null ? { parked: judged.parked } : {}),
    },
    createdAt: now,
  });
  // Through the cron dispatcher (D347): the press is a recorded run of the cron, with who pressed it.
  const entry = cronJob(job);
  await ctx.scheduler.runAfter(
    0,
    entry?.kind === 'action' ? internal.cronRuns.tickAction : internal.cronRuns.tickMutation,
    { job, trigger: 'manual', byUserId: actor._id },
  );
  return { actionId };
}

/**
 * *Run now* for one of `HEALTH_RUNNABLE` (the validator takes no other name), `machinery.crons`
 * (admin-only). Refused, thrown, one sentence each (a toast): a run under way ({@link RUN_NOW_BUSY});
 * a press already accepted and not yet run ({@link RUN_NOW_PENDING});
 * a fixed-time job within half an hour of its next run (`RUN_NOW_DUE_SOON`, Ma51); the metrics rollup
 * run in the last ten minutes ({@link RAN_RECENTLY}); nothing parked for it ({@link NOTHING_PARKED}).
 * Otherwise one audit row (`run_cron` on `cronJob`, metadata `{ job, trigger, parked }`) and the
 * dispatcher with `trigger: 'manual'` and the presser. No inverse.
 */
export const runNow = mutation({
  args: { job: literals(HEALTH_RUNNABLE) },
  handler: async (ctx, args): Promise<HealthReceipt> => {
    const actor = await requireCapability(ctx, 'machinery.crons');
    return await runNowImpl(ctx, actor, args.job);
  },
});

/** Re-exported for the tests and the web: the parked map's owners. */
export { ERASURE_CONTENT_CRON, ERASURE_SETTLE_CRON };
