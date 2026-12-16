/**
 * **Clerk's ban lock, checked against Convex once a day** (B01-4k, D277).
 *
 * Convex is the authority on a person's status, and every Convex function refuses a banned person
 * whatever Clerk says; Clerk's lock (`clerkAdmin.setBanned`) only stops new sign-ins. Every sync reads
 * Convex before each request and after each answer, so overlapping syncs converge — except in two
 * cases nothing notices until that person's status next changes: a run that dies between Clerk's
 * answer and its re-read (Convex runs an action at most once), and a request whose answer is lost but
 * which Clerk applies after the retry that followed it. Either leaves Clerk on a stale value; the
 * harmful direction is a person whose ban was lifted still locked out of sign-in, with no alert.
 *
 * **What it checks, with no mirror state stored** (no schema change), the harmful direction first:
 *
 * 1. Every Clerk user Clerk says is banned (Clerk's own list, filtered, newest first, paged by
 *    creation time) must be banned in Convex: one whose profile says active or suspended is unlocked;
 *    one being deleted, or deleted, is left alone (account deletion deletes their Clerk user); a Clerk
 *    user with no profile is left alone. Each is counted.
 * 2. Every profile Convex says is banned (`profiles.by_status`, paged with a cursor, by weight) must
 *    be locked in Clerk: each page's Clerk users are read in one request by id.
 *
 * **A repair is never a second way to call Clerk.** It asks for a run of `setBanned` (`repair: true`),
 * the one sender with the one retry path, and that run reads what Convex wants before it sends and
 * after every answer. So a reconcile that read a stale value — Convex's page before a lift, or Clerk's
 * lock before a sync in flight landed — can only ask for a run, and the run sends what Convex says
 * then: it cannot undo a newer change. `setBanned` is just another overlapping run, and its argument
 * (`clerkAdmin.ts`, *Why this ends where Convex is*) holds for any number of them. A repair with no
 * profile stops rather than sending, so the reconcile never locks or unlocks a Clerk user Convex has
 * no word on.
 *
 * **Not an audit event** (D270): a repair changes no one's terms — their status did not change, only
 * the mirror caught up — so it writes no audit row and offers no undo.
 *
 * **What it reports — counts only, never a name, email or id.** Each run ends with one log line of its
 * counts; each lock it repaired is a `jobFailures` row (`clerkMirror`, `LockRepaired` /
 * `UnlockRepaired`, keyed by the run and a sequence number), which the Machinery health read counts,
 * for a week; a run that repaired anything mails the operator one summary (a repair means one of the
 * two gaps happened — or a sync was still in its retry ladder when the run read). A run that could not finish is a row keyed {@link RUN_KEY} until one
 * does.
 *
 * **Bounded and polite.** Clerk's Backend API allows 1,000 requests per 10 s on a production instance
 * and 100 on a development one, `GET`s included, per secret key, and answers past it with a 429
 * (https://clerk.com/docs/guides/how-clerk-works/system-limits). A step makes at most
 * {@link READS_PER_STEP} sequential reads, each held to the shared 20 s timeout, and continues itself
 * {@link STEP_GAP_MS} later; repairs are spaced {@link REPAIR_SPACING_MS} apart across the whole run,
 * each batch from the slot after the last one's (never a slot in the past, so a batch found late — after
 * a retry's back-off — is spaced too, not sent at once); a run reads at most {@link MAX_READS_PER_RUN}
 * pages and repairs at most {@link MAX_REPAIRS_PER_RUN}. A failed read (a 429 included) takes
 * `setBanned`'s own path — the 30 s, 5 min, 30 min schedule, each retry resuming from the same cursor,
 * then the operator. Idempotent: a second pass over the same state repairs nothing.
 *
 * **Dry run** (`dryRun: true`): every read, no repair asked for and no row or summary written — its
 * counts say what it would repair. A read that fails past its retries still pages the operator.
 */

import {
  type CronReport,
  type CronTickContext,
  cronReportOf,
  PEOPLE_COUNTS,
  type PeopleClerkCause,
  withCronReport,
} from '@skating/core';
import { type ObjectType, v } from 'convex/values';
import { internal } from './_generated/api';
import {
  type ActionCtx,
  internalAction,
  internalMutation,
  internalQuery,
  type MutationCtx,
} from './_generated/server';
import { type ClerkAnswer, clerkRequest, type LockWish, lockWish, retryOrPage } from './clerkAdmin';
import { runChanged } from './lib/cronDayCounts';
import { CLERK_UNFINISHED_KEY } from './lib/cronJobState';
import { DOC_MAX, ReadBudget } from './lib/readBudget';
import { clearFailure, failureOf, forgetFailuresBefore, recordFailure } from './lib/recurringWork';
import { isSeedProfile } from './lib/seedPeople';
import { clerkLocksAlert } from './lib/staffAlerts';
import { literals } from './lib/validators';

const DAY = 24 * 60 * 60_000;

/**
 * Clerk users one read asks for — by id on the Convex side (`user_id` accepts up to 100), and one page
 * of the banned list (`limit` is 1–500, default 10: always sent).
 */
export const CLERK_PAGE = 100;
/** Banned profiles one Convex page holds, at most — and at most {@link CONVEX_PAGE_BYTES} of them. */
export const CONVEX_PAGE = CLERK_PAGE;
/** A profile can weigh up to the document limit (its cached drive-time polygons). */
const CONVEX_PAGE_BYTES = 8 * DOC_MAX;
/** Clerk reads one step makes, one after another, before it continues itself. */
export const READS_PER_STEP = 5;
/** Convex pages one step reads, at most (a page with no one on it costs no Clerk read). */
const CONVEX_PAGES_PER_STEP = 20;
/** The pause between steps. */
export const STEP_GAP_MS = 2_000;
/** Clerk reads one run makes, at most — 20,000 accounts a side; past it the run stops, counted. */
export const MAX_READS_PER_RUN = 400;
/** Repairs one run asks for, at most; past it the rest are counted and left for the next run. */
export const MAX_REPAIRS_PER_RUN = 200;
/** The gap between one repair and the next, across the run: at most two `setBanned` runs a second. */
export const REPAIR_SPACING_MS = 500;
/** How long a repair stays counted on the Machinery read. */
export const REPAIR_RETENTION_MS = 7 * DAY;
/**
 * The `jobFailures` key of a run that could not finish (never a person). It sorts before every
 * repair's key (`<runId>.<seq>`, digits): the Machinery read counts a job's first `HEALTH_CAP` rows by
 * key, and an over-cap run alone writes that many repairs — a key after them would never be counted.
 */
export const RUN_KEY = CLERK_UNFINISHED_KEY;
/** Rows of a week ago one run forgets, at most (a backlog clears over the next runs). */
const FORGET_CAP = 500;

const SIDES = ['convex', 'clerk'] as const;
type Side = (typeof SIDES)[number];

/** What a run found, counted — never a name, email or id. */
const tallyValidator = v.object({
  /** Profiles Convex says are banned, checked against Clerk. */
  convexChecked: v.number(),
  /** Clerk users Clerk says are banned, checked against Convex. */
  clerkChecked: v.number(),
  /** Banned in Convex, not locked in Clerk: a lock asked for (or, dry, that would be). */
  lockRepairs: v.number(),
  /** Locked in Clerk, active or suspended in Convex: an unlock asked for (or would be). */
  unlockRepairs: v.number(),
  /** Banned in Convex, no such Clerk user: left alone. */
  notInClerk: v.number(),
  /** Locked in Clerk, no profile: left alone. */
  noProfile: v.number(),
  /** Locked in Clerk, being deleted or deleted in Convex: left alone. */
  beingDeleted: v.number(),
  /** Out of step past {@link MAX_REPAIRS_PER_RUN}: left for the next run. */
  overCap: v.number(),
  /** Requests sent to Clerk (every read, a retried one included). */
  clerkReads: v.number(),
  /**
   * Banned in Convex, a fake person from the dev seed (D287): no Clerk account, so never sent to
   * Clerk and never repaired — counted and skipped. Present only once one is met, and optional so a
   * run in flight across the deploy that added it still validates.
   */
  seedSkipped: v.optional(v.number()),
});
export type Tally = typeof tallyValidator.type;

export const EMPTY_TALLY: Tally = {
  convexChecked: 0,
  clerkChecked: 0,
  lockRepairs: 0,
  unlockRepairs: 0,
  notInClerk: 0,
  noProfile: 0,
  beingDeleted: 0,
  overCap: 0,
  clerkReads: 0,
};

/** How a step ended: the run finished (or stopped at its cap), continued, retried or gave up. */
export type RunState = 'skipped' | 'done' | 'capped' | 'continued' | 'retrying' | 'stopped';
export interface RunOutcome {
  dryRun: boolean;
  state: RunState;
  tally: Tally;
}

/**
 * The Clerk users one read answered with: their id, whether Clerk locks them and when they were created
 * (`null` when the entry doesn't say) — and how many entries the page held, read or not (what says
 * whether it was the last).
 */
type UsersAnswer =
  | {
      ok: true;
      users: { id: string; banned: boolean; createdAt: number | null }[];
      listed: number;
    }
  | Exclude<ClerkAnswer, { ok: true }>;

/**
 * One read of Clerk's users (`GET /v1/users`, operationId `GetUserList` in Clerk's Backend API spec,
 * https://github.com/clerk/openapi-specs `bapi/2026-08-20.yml`, the same in every published version
 * back to 2021-02-05): `user_id` (repeated, up to 100) or `banned=true`; `limit` (1–500, default 10);
 * `created_at_before` (users created strictly before it, in Unix ms), under the default order, newest
 * first (`-created_at`). The answer is an array of User objects; only `id`, `banned` and `created_at`
 * (Unix ms) are read.
 *
 * **Why not Clerk's `starting_after` cursor.** It names the last user of the previous page, and the
 * spec doesn't say what it answers when that user no longer matches `banned=true` — which this run
 * makes likely: the page's last user may be the very one it just unlocked, and a user may be deleted
 * during a retry's back-off. Paging by creation time is defined whatever happened to any one user:
 * each page asks for what was created at or before the last one's millisecond, and skips the ids
 * already read at that millisecond (`seen`), so ties across a page boundary are read once each.
 */
async function readUsers(key: string, query: string): Promise<UsersAnswer> {
  const answer = await clerkRequest(key, `/users?${query}`, 'GET');
  if (!answer.ok) return answer;
  if (!Array.isArray(answer.body)) {
    return { ok: false, failure: 'an answer that was not a list of users', retryable: false };
  }
  const users = answer.body.flatMap((u: unknown) => {
    if (typeof u !== 'object' || u === null) return [];
    const { id, banned, created_at } = u as {
      id?: unknown;
      banned?: unknown;
      created_at?: unknown;
    };
    if (typeof id !== 'string') return [];
    const createdAt =
      typeof created_at === 'number' && Number.isFinite(created_at) ? created_at : null;
    return [{ id, banned: banned === true, createdAt }];
  });
  return { ok: true, users, listed: answer.body.length };
}

/** A run's counts (`cronRuns`' own shape for them). */
export const countsArg = v.record(v.string(), v.number());

const runArgs = {
  dryRun: v.optional(v.boolean()),
  /** The run's start — set by its first step, carried by the rest. */
  runId: v.optional(v.number()),
  side: v.optional(literals(SIDES)),
  /** The Convex side's page cursor. */
  cursor: v.optional(v.union(v.string(), v.null())),
  /**
   * The Clerk side's place: the `created_at_before` of its next page (absent: the newest), and the
   * ids already read at the millisecond just under it.
   */
  before: v.optional(v.number()),
  seen: v.optional(v.array(v.string())),
  /** Retry counter of the read that failed — 0 (absent) otherwise. */
  attempt: v.optional(v.number()),
  tally: v.optional(tallyValidator),
  /** The earliest the run's next repair may run — its start at first, carried by the rest. */
  repairAt: v.optional(v.number()),
  /**
   * The cron tick's start (B01-8i), carried by every later step of a run the cron started: each step
   * adds what it found to that tick's run (`clerkReconcileSteps.endStep`). Absent on the tick itself (it reports
   * through the dispatcher) and on a run started any other way (it has no run to add to).
   */
  tickAt: v.optional(v.number()),
  /** The counts of a quiet tick and the quiet steps since, while the tick's run is unwritten. */
  carried: v.optional(countsArg),
};

export const JOB = 'reconcile clerk ban locks';

/**
 * **A tally as the run counts it** (pure; core's `PEOPLE_COUNTS`): `repaired` the locks and unlocks
 * asked for, and each of the tally's counts under the run's names. Counts only.
 */
export function tallyCounts(tally: Tally): Record<string, number> {
  return {
    repaired: tally.lockRepairs + tally.unlockRepairs,
    convexChecked: tally.convexChecked,
    lockAsked: tally.lockRepairs,
    notInClerk: tally.notInClerk,
    seedSkipped: tally.seedSkipped ?? 0,
    clerkChecked: tally.clerkChecked,
    unlockAsked: tally.unlockRepairs,
    noProfile: tally.noProfile,
    beingDeleted: tally.beingDeleted,
    overCap: tally.overCap,
    clerkReads: tally.clerkReads,
  };
}

/**
 * **What one step adds to its run** (pure): one step, and each count the tally gained since the step
 * began (a tally only grows within a run, so each is at or above zero).
 */
export function stepCounts(from: Tally, to: Tally): Record<string, number> {
  const before = tallyCounts(from);
  const after = tallyCounts(to);
  const out: Record<string, number> = { steps: 1 };
  for (const [key, n] of Object.entries(after)) out[key] = Math.max(0, n - (before[key] ?? 0));
  return out;
}

/** Why a Clerk read failed, as the unfinished row keeps it (never Clerk's own words). */
export function causeOf(answer: { failure: string; retryable: boolean }): PeopleClerkCause {
  const status = /^(\d{3})\b/.exec(answer.failure)?.[1];
  if (status === '429') return 'TooManyRequests';
  if (status?.startsWith('5')) return 'ClerkDown';
  if (status !== undefined) return 'Refused';
  return answer.retryable ? 'NoAnswer' : 'BadAnswer';
}

/** How a step ended, for its run and the unfinished row. */
export type StepEnd =
  | { kind: 'continued' | 'done' | 'capped' | 'skipped' }
  | { kind: 'retrying'; cause: PeopleClerkCause; tries: number; failure: string }
  | { kind: 'stopped'; cause: PeopleClerkCause | 'Unfinished'; tries: number; failure: string };

/** A run's headline for how a step ended (`null`: the run's own words stand). Plain words. */
export function stepDetail(end: StepEnd): string | null {
  switch (end.kind) {
    case 'retrying':
      return `Clerk turned a read down (${end.failure}); it tries again from the same place`;
    case 'stopped':
      return end.cause === 'Unfinished'
        ? 'Stopped by a Convex error; tomorrow’s run starts over'
        : `Clerk kept turning it down (${end.failure}); you were emailed`;
    case 'capped':
      return `Stopped at its limit of ${MAX_READS_PER_RUN} Clerk reads; tomorrow’s run starts over`;
    default:
      return null;
  }
}

/**
 * A step whose retried read went through: its run's headline, in place of the retry's (*it tries
 * again from the same place*), which `addToTickRun` would otherwise keep once the check had moved on.
 */
export const RETRY_WENT_THROUGH = 'Clerk turned a read down, then answered on its retry';

/** A step's outcome, with the tick's report when the step was the cron's own. */
export type StepOutcome = RunOutcome & { cronReport?: CronReport };

/**
 * **One step of the daily reconcile** — the cron's tick starts a run (`{}`); each step continues it.
 * Never throws on a Clerk failure (the retry schedule, then the operator); a Convex failure stops the
 * chain with its side and counts in the log and the run counted under {@link RUN_KEY}, and the next
 * day's tick starts afresh.
 *
 * **Every step reports** (B01-8i; the README's question 2, its (b) for this job): the tick's step
 * through the dispatcher (`cronReport`; `tick` is the dispatcher's third argument), each later step by
 * adding what it found to the tick's run (`clerkReconcileSteps.endStep`: `cronRuns.addToTickRun`, which keeps the
 * day counter with it) — or carrying it while that run is unwritten. Every step that read Clerk is a
 * change by the job's spec (the founder, 2026-12-12: a finished check is a run, repairs or none), so
 * the tick's own step opens the run and carrying is left for a step that read nothing. So a run's counts, and its day's, are the whole run's. While
 * a read waits on its retry, and after a run stops, the unfinished row ({@link RUN_KEY}) says why,
 * which try, and when.
 *
 * (Its body is exported as `runHandler`, so the cron dispatcher runs it in-process:
 * `cronRuns.tickAction`, D347.)
 */
export async function runHandler(
  ctx: ActionCtx,
  args: ObjectType<typeof runArgs>,
  tick?: CronTickContext,
): Promise<StepOutcome> {
  const dryRun = args.dryRun === true;
  const started: Tally = { ...EMPTY_TALLY, ...args.tally };
  const tally: Tally = { ...started };
  // The cron's own tick reports through the dispatcher; a later step of its run, to its run.
  const isTick = tick !== undefined && args.tickAt === undefined && !dryRun;
  const tickAt = dryRun ? undefined : (args.tickAt ?? tick?.startedAt);
  let carried = args.carried;
  let cronReport: CronReport | undefined;
  /** A read that had failed went through on its retry: the unfinished row's retry is over. */
  let recovered = false;
  let reported = false;

  /**
   * The step's end, reported once: the tick's as its `cronReport` (and what the next step carries);
   * a later step's added to the tick's run. The unfinished row written or cleared with it.
   */
  const report = async (end: StepEnd) => {
    if (reported) return;
    reported = true;
    const counts = stepCounts(started, tally);
    // A read that had failed went through: the retry's headline is replaced, never left standing.
    const detail = stepDetail(end) ?? (recovered ? RETRY_WENT_THROUGH : null);
    const failure = end.kind === 'stopped' ? end.failure : undefined;
    const unfinished =
      end.kind === 'retrying' || end.kind === 'stopped'
        ? { cause: end.cause, scope: end.kind, tries: end.tries }
        : undefined;
    if (isTick) {
      cronReport = cronReportOf(PEOPLE_COUNTS[JOB], counts, {
        ...(detail !== null && { detail }),
        ...(failure !== undefined && { outcome: 'failed' as const }),
      });
      carried = runChanged(JOB, counts) ? undefined : counts;
    }
    if (dryRun) return;
    const adds = !isTick && tickAt !== undefined;
    if (!adds && unfinished === undefined && !recovered) return;
    const next = await ctx.runMutation(internal.clerkReconcileSteps.endStep, {
      ...(adds && { tickAt, counts }),
      ...(adds && carried !== undefined && { carried }),
      ...(adds && detail !== null && { detail }),
      ...(adds && failure !== undefined && { failure }),
      ...(unfinished !== undefined && { unfinished }),
      ...(recovered && { recovered: true }),
    });
    if (adds) carried = next ?? undefined;
  };
  const outcome = (state: RunState): StepOutcome => ({
    dryRun,
    state,
    tally,
    ...(cronReport !== undefined && { cronReport }),
  });

  const key = process.env.CLERK_SECRET_KEY;
  if (!key) {
    console.warn(
      'CLERK_SECRET_KEY not set — skipping the Clerk ban-lock reconcile (the Convex status gate still applies)',
    );
    if (isTick) await report({ kind: 'skipped' });
    return outcome('skipped');
  }
  const runId = args.runId ?? Date.now();
  let side: Side = args.side ?? 'clerk';
  let cursor = args.cursor ?? null;
  let before = args.before;
  let seen = args.seen ?? [];
  /** Where the run is, for a retry or the next step. */
  const place = () => ({
    side,
    cursor,
    ...(before !== undefined ? { before } : {}),
    ...(seen.length > 0 ? { seen } : {}),
  });
  /** What every later step carries besides its place: the run's clock and its quiet counts. */
  const chain = () => ({
    ...(tickAt !== undefined ? { tickAt } : {}),
    ...(carried !== undefined ? { carried } : {}),
  });
  let attempt = args.attempt ?? 0;
  /** A read went through: a retry that was waiting is over. */
  const answered = () => {
    if (attempt > 0) recovered = true;
    attempt = 0;
  };
  let repairAt = args.repairAt ?? runId;

  /** Out-of-step locks, asked of `setBanned` (spaced one after another) or, dry, only counted. */
  const nominate = async (clerkUserIds: string[], banned: boolean) => {
    if (clerkUserIds.length === 0) return;
    const asked = tally.lockRepairs + tally.unlockRepairs;
    const take = clerkUserIds.slice(0, Math.max(0, MAX_REPAIRS_PER_RUN - asked));
    tally.overCap += clerkUserIds.length - take.length;
    if (take.length === 0) return;
    if (!dryRun) {
      repairAt = await ctx.runMutation(internal.clerkReconcile.repair, {
        runId,
        seq: asked,
        from: repairAt,
        items: take.map((clerkUserId) => ({ clerkUserId, banned })),
      });
    }
    if (banned) tally.lockRepairs += take.length;
    else tally.unlockRepairs += take.length;
  };

  /** A read that failed: `setBanned`'s path — retried from this same position, then the operator. */
  const fail = async (answer: Exclude<ClerkAnswer, { ok: true }>): Promise<RunOutcome> => {
    const asked = dryRun ? 0 : tally.lockRepairs + tally.unlockRepairs;
    const cause = causeOf(answer);
    const next = await retryOrPage(ctx, {
      what: 'reconcile',
      subject: 'the daily ban-lock check',
      attempt,
      failure: answer.failure,
      retryable: answer.retryable,
      retry: async (delayMs, nextAttempt) => {
        // Reported before the next step is scheduled, so it carries what this one counted.
        await report({ kind: 'retrying', cause, tries: nextAttempt, failure: answer.failure });
        return ctx.scheduler.runAfter(delayMs, internal.clerkReconcile.run, {
          dryRun,
          runId,
          ...place(),
          attempt: nextAttempt,
          tally,
          repairAt,
          ...chain(),
        });
      },
      fix: `The daily check of Clerk sign-in locks against Convex stopped before it finished. ${
        asked > 0
          ? `The ${asked} repair(s) it had already asked for still run through the usual sync, and it runs again tomorrow.`
          : 'Its failure changed nothing, and it runs again tomorrow.'
      } If it keeps failing, check that CLERK_SECRET_KEY is valid and that Clerk is up.`,
    });
    if (next === 'paged') {
      await report({ kind: 'stopped', cause, tries: attempt + 1, failure: answer.failure });
    }
    return outcome(next === 'retried' ? 'retrying' : 'stopped');
  };

  const finish = async (state: 'done' | 'capped'): Promise<RunOutcome> => {
    // Counts only: the tally holds no name, email or id.
    console.log(
      `Clerk ban-lock reconcile${dryRun ? ' (dry run)' : ''} ${state}: ${JSON.stringify(tally)}`,
    );
    await report({ kind: state });
    if (!dryRun) await ctx.runMutation(internal.clerkReconcile.finishRun, { state, tally });
    return outcome(state);
  };

  const step = async (): Promise<RunOutcome> => {
    let reads = 0;
    let convexPages = 0;
    while (reads < READS_PER_STEP && convexPages < CONVEX_PAGES_PER_STEP) {
      if (tally.clerkReads >= MAX_READS_PER_RUN) return await finish('capped');
      if (side === 'convex') {
        convexPages++;
        const page = await ctx.runQuery(internal.clerkReconcile.bannedPage, { cursor });
        // A fake person from the dev seed has no Clerk account (D287): counted, never asked
        // about and never repaired.
        const clerkUserIds = page.clerkUserIds.filter((id) => !isSeedProfile(id));
        const skipped = page.clerkUserIds.length - clerkUserIds.length;
        if (skipped > 0) tally.seedSkipped = (tally.seedSkipped ?? 0) + skipped;
        if (clerkUserIds.length > 0) {
          reads++;
          tally.clerkReads++;
          const query = [
            ...clerkUserIds.map((id) => `user_id=${encodeURIComponent(id)}`),
            `limit=${CLERK_PAGE}`,
          ].join('&');
          const answer = await readUsers(key, query);
          if (!answer.ok) return await fail(answer);
          answered();
          const locked = new Map(answer.users.map((u) => [u.id, u.banned]));
          const toLock: string[] = [];
          for (const id of clerkUserIds) {
            tally.convexChecked++;
            const isLocked = locked.get(id);
            if (isLocked === undefined) tally.notInClerk++;
            else if (!isLocked) toLock.push(id);
          }
          await nominate(toLock, true);
        }
        if (page.isDone) return await finish('done');
        cursor = page.continueCursor;
      } else {
        reads++;
        tally.clerkReads++;
        const upTo = before === undefined ? '' : `&created_at_before=${before}`;
        const answer = await readUsers(key, `banned=true&limit=${CLERK_PAGE}${upTo}`);
        if (!answer.ok) return await fail(answer);
        answered();
        // What this page adds: not read already at the boundary, and — Clerk's filter, read again
        // from each user — still locked (one Clerk no longer locks needs nothing).
        const already = new Set(seen);
        const ids = answer.users.filter((u) => u.banned && !already.has(u.id)).map((u) => u.id);
        const wishes = await wishesFor(ids, (remaining) =>
          ctx.runQuery(internal.clerkReconcile.lockWishes, { clerkUserIds: remaining }),
        );
        const toUnlock: string[] = [];
        ids.forEach((id, i) => {
          tally.clerkChecked++;
          const wish = wishes[i];
          if (wish === null) tally.noProfile++;
          else if (wish === 'gone') tally.beingDeleted++;
          else if (wish === false) toUnlock.push(id);
        });
        await nominate(toUnlock, false);
        // The last page is the one Clerk answered short — counted by what it listed, read or not;
        // then the Convex side.
        if (answer.listed < CLERK_PAGE) {
          side = 'convex';
          cursor = null;
          before = undefined;
          seen = [];
          continue;
        }
        const edge = answer.users.at(-1)?.createdAt ?? null;
        if (edge === null) {
          return await fail({
            ok: false,
            failure: 'a full page whose last user has no creation time',
            retryable: false,
          });
        }
        // The next page: created at or before this page's last millisecond, skipping who was read
        // there. A full page that adds no one is more than a page of users created in one
        // millisecond — the list can't be walked past it.
        if (answer.users.every((u) => already.has(u.id))) {
          return await fail({
            ok: false,
            failure: `more than ${CLERK_PAGE} locked users share one creation time`,
            retryable: false,
          });
        }
        const atEdge = answer.users.filter((u) => u.createdAt === edge).map((u) => u.id);
        seen = before === edge + 1 ? [...new Set([...seen, ...atEdge])] : atEdge;
        before = edge + 1;
      }
    }
    // Reported before the next step is scheduled, so it carries what this one counted.
    await report({ kind: 'continued' });
    await ctx.scheduler.runAfter(STEP_GAP_MS, internal.clerkReconcile.run, {
      dryRun,
      runId,
      ...place(),
      tally,
      repairAt,
      ...chain(),
    });
    return outcome('continued');
  };

  try {
    return await step();
  } catch (err) {
    // A Convex failure (a Clerk one never throws): the chain stops here and tomorrow's tick starts
    // afresh — never silently: its side and counts in the log (no id), the run counted unfinished.
    console.error(
      `Clerk ban-lock reconcile${dryRun ? ' (dry run)' : ''} stopped on the ${side} side by a Convex failure: ${JSON.stringify(tally)}`,
    );
    // What the step counted goes to its run, failed — unless it had already reported (its own
    // report's write was what threw), so a step is never counted twice.
    // Plain words here; the run's own write trims them (`cronRuns.addToTickRun`'s `failure`).
    const failure = err instanceof Error && err.message.length > 0 ? err.message : String(err);
    if (!dryRun && !reported) {
      await report({ kind: 'stopped', cause: 'Unfinished', tries: 1, failure }).catch(
        () => undefined,
      );
    } else if (!dryRun) {
      await ctx.runMutation(internal.clerkReconcile.recordUnfinished, {}).catch(() => undefined);
    }
    // The tick's own throw carries its counts to the dispatcher, which records the tick failed.
    throw cronReport !== undefined ? withCronReport(err, cronReport) : err;
  }
}

export const run = internalAction({ args: runArgs, handler: runHandler });

/**
 * Every id's lock wish, asked a query at a time until all are answered (each answers what its read
 * budget affords).
 */
async function wishesFor(
  ids: string[],
  ask: (remaining: string[]) => Promise<LockWish[]>,
): Promise<LockWish[]> {
  const out: LockWish[] = [];
  while (out.length < ids.length) {
    const got = await ask(ids.slice(out.length));
    if (got.length === 0) throw new Error('clerkReconcile: a lock-wish read answered nothing');
    out.push(...got);
  }
  return out;
}

/**
 * A page of the profiles Convex says are banned: their Clerk user ids, at most {@link CONVEX_PAGE} and
 * at most {@link CONVEX_PAGE_BYTES} of them as they really weigh.
 */
export const bannedPage = internalQuery({
  args: { cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, { cursor }) => {
    const budget = new ReadBudget();
    const page = await budget.capped(CONVEX_PAGE_BYTES, CONVEX_PAGE, () =>
      ctx.db
        .query('profiles')
        .withIndex('by_status', (q) => q.eq('status', 'banned'))
        .paginate({ cursor, numItems: CONVEX_PAGE, maximumBytesRead: CONVEX_PAGE_BYTES }),
    );
    return {
      clerkUserIds: page.page.map((p) => p.clerkUserId),
      isDone: page.isDone,
      continueCursor: page.continueCursor,
    };
  },
});

/**
 * What Clerk's lock should be for each Clerk user, by `lockWanted`'s rule — answered in order, as many
 * as one transaction's read budget affords (each profile read as it really weighs); the caller asks
 * again for the rest.
 */
export const lockWishes = internalQuery({
  args: { clerkUserIds: v.array(v.string()) },
  handler: async (ctx, { clerkUserIds }): Promise<LockWish[]> => {
    const budget = new ReadBudget();
    const out: LockWish[] = [];
    for (const clerkUserId of clerkUserIds.slice(0, CLERK_PAGE)) {
      const read = await budget.measured('profile', () =>
        ctx.db
          .query('profiles')
          .withIndex('by_clerk_user_id', (q) => q.eq('clerkUserId', clerkUserId))
          .first(),
      );
      if (read === undefined) break; // out of budget: the caller asks again from here
      out.push(lockWish(read));
    }
    return out;
  },
});

/**
 * Repairs, asked of the one sender: a `setBanned` run each (`repair: true`), spaced
 * {@link REPAIR_SPACING_MS} apart from `from` (the slot after the run's last repair) or now, whichever
 * is later — never a slot in the past, so a batch found late in a run is not sent at once — and a
 * `jobFailures` row each, keyed by the run and its sequence number, never the person, in the same
 * transaction, so a row is counted exactly when a repair was asked for. Returns the next free slot.
 */
export const repair = internalMutation({
  args: {
    runId: v.number(),
    seq: v.number(),
    from: v.number(),
    items: v.array(v.object({ clerkUserId: v.string(), banned: v.boolean() })),
  },
  handler: async (ctx, { runId, seq, from, items }): Promise<number> => {
    const now = Date.now();
    const start = Math.max(now, from);
    for (const [i, { clerkUserId, banned }] of items.entries()) {
      // At its slot, not after a delay: the slots stay exact whatever the clock reads at each call.
      await ctx.scheduler.runAt(start + i * REPAIR_SPACING_MS, internal.clerkAdmin.setBanned, {
        clerkUserId,
        banned,
        repair: true,
      });
      await recordFailure(
        ctx,
        'clerkMirror',
        `${runId}.${seq + i}`,
        banned ? 'LockRepaired' : 'UnlockRepaired',
        now,
        { park: false },
      );
    }
    return start + items.length * REPAIR_SPACING_MS;
  },
});

/**
 * A run that gave up — on Clerk, or on a Convex failure: counted under {@link RUN_KEY} until a run
 * finishes.
 */
export const recordUnfinished = internalMutation({
  args: {},
  handler: async (ctx) => {
    await noteUnfinished(ctx, { cause: 'Unfinished', scope: 'stopped', tries: 1 }, Date.now());
  },
});

/** Where a run that hasn't finished is: waiting on a retry, stopped, or stopped at its limit. */
export const UNFINISHED_SCOPES = ['retrying', 'stopped', 'limit'] as const;
export type UnfinishedScope = (typeof UNFINISHED_SCOPES)[number];

/**
 * **The unfinished row** ({@link RUN_KEY}), written whole (B01-8i): why (`errorClass` — a
 * `PeopleClerkCause`, `Unfinished` for a Convex error, `Capped` or `OverRepairCap` at a limit), where
 * (`scope`: {@link UnfinishedScope}), which try (`attempts`: the retry it waits on, 1–3, or the tries
 * it made before it stopped) and when (`lastFailedAt`; `firstFailedAt` kept from the row's first
 * write, so Health's *since* is the trouble's start). Never parked. One point read and one write.
 */
export async function noteUnfinished(
  ctx: MutationCtx,
  { cause, scope, tries }: { cause: string; scope: UnfinishedScope; tries: number },
  now: number,
): Promise<void> {
  const row = await failureOf(ctx, 'clerkMirror', RUN_KEY);
  const fields = {
    attempts: Math.max(1, Math.trunc(tries)),
    errorClass: cause,
    scope,
    lastFailedAt: now,
    parkedAt: undefined,
    retriedAt: undefined,
  };
  if (row) await ctx.db.patch(row._id, fields);
  else {
    await ctx.db.insert('jobFailures', {
      job: 'clerkMirror',
      key: RUN_KEY,
      firstFailedAt: now,
      ...fields,
    });
  }
}

/**
 * A run's end: the run row cleared when it finished whole (or kept, naming why not), repairs older than
 * a week forgotten, and — when it repaired anything or could not reach everyone — one summary mail to
 * the operator, counts only.
 */
export const finishRun = internalMutation({
  args: { state: literals(['done', 'capped'] as const), tally: tallyValidator },
  handler: async (ctx, { state, tally }) => {
    const now = Date.now();
    if (state === 'capped') {
      await noteUnfinished(ctx, { cause: 'Capped', scope: 'limit', tries: 1 }, now);
    } else if (tally.overCap > 0) {
      await noteUnfinished(ctx, { cause: 'OverRepairCap', scope: 'limit', tries: 1 }, now);
    } else {
      await clearFailure(ctx, 'clerkMirror', RUN_KEY);
    }
    await forgetFailuresBefore(ctx, 'clerkMirror', now - REPAIR_RETENTION_MS, FORGET_CAP);

    const repaired = tally.lockRepairs + tally.unlockRepairs;
    const outOfStep = repaired > 0 || tally.overCap > 0;
    if (!outOfStep && state === 'done') return;
    await ctx.scheduler.runAfter(0, internal.operatorAlerts.send, {
      hud: clerkLocksAlert({
        unlocked: tally.unlockRepairs,
        locked: tally.lockRepairs,
        bannedChecked: tally.convexChecked,
        lockedChecked: tally.clerkChecked,
        overCap: tally.overCap,
        maxRepairs: MAX_REPAIRS_PER_RUN,
        capped: state === 'capped',
        maxReads: MAX_READS_PER_RUN,
      }),
      kind: 'clerkLocks',
    });
  },
});
