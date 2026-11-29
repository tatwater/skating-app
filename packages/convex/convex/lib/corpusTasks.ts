/**
 * **The Corpus tasks' one writer** (B01-7a): every task row and every count row is written here, and
 * every writer of a task's source — a body's `reviewReasons`, `reviewReason`, `reviewSettled`, or
 * the body itself going away — calls in, so a task can't disagree with the fact it asks about.
 * `corpusTaskWriters.test.ts` (in `packages/guards`) holds every such writer to it.
 *
 * **One task per question.** A *reason* task is one intake reason a campaign raised on one body —
 * `name-conflict`, `class-conflict` (B01-7a), `duplicate-candidate` or `same-source-duplicate` (the
 * Duplicates lane, B01-7b; `CORPUS_REASON_LANE`); a `class-dissent` stays on the body with no task
 * until the Contested lane (D307). A question is *live* while the body is neither merged away nor
 * removed (nor deleted) and its `reviewReasons` carries the reason; each live question has exactly one
 * open task, keyed `reason:<reason>:<bodyId>`.
 *
 * **A pair task is two bodies that may be one** (B01-7b, D320, GR1): keyed `dup:<lesser>:<greater>`,
 * filed under the lesser with the greater as `pairedWaterBodyId`, live while both bodies are live,
 * either lists the other, and neither is a drawing in review (`lib/corpusTaskKinds/pairs.ts`). A
 * body's open tasks are read through **both** indexes, so either body's removal or merge leaves the
 * pair. A body's `duplicate-candidate` reason is held by its pair tasks while it has a live partner,
 * and by a solo reason task (*Looks right* only) while it has none.
 *
 * **Three ways a task ends, and only one is a person's.** `decided` (with `decidedByUserId`, the
 * decision and its audit row): a moderator settled it, through {@link settleReason}. `left` (with
 * `leftBecause`): the question went away with no decision — a campaign stopped asserting the reason,
 * or the body was merged away, removed or deleted. A left task is in no tab and no count, so nothing
 * reads a machine's doing as a person's decision (Review 11 rule 7). A question asked again after a
 * decision (D306: its evidence changed) files a **new** open task; the decided one is kept.
 *
 * **The counts move in the same transaction as the task** (the `inboxCounts` pattern): `open:<lane>`
 * and `open:<lane>:<facet>` (the `notRecorded` facet counted too; the read draws it under *All*
 * only). Inside {@link corpusTaskBatch} each count row is written once, at the batch's end.
 *
 * It imports no function module (`waterBodies.ts`, `moderation.ts`, …): `importCycles.test.ts`
 * holds that line. Nothing here says or implies anything about the ice (D3): a task is a question
 * about what the catalogs published.
 */

import {
  CORPUS_NOT_RECORDED,
  CORPUS_REASON_LANE,
  type CorpusTaskDecision,
  type CorpusTaskLane,
  type CorpusTaskLeftReason,
  facetOf,
  primaryReviewReason,
  REVIEW_REASONS,
  type ReviewReason,
  reviewEvidence,
  UNRECORDED_EVIDENCE,
} from '@skating/core';
import { ConvexError } from 'convex/values';
import { internal } from '../_generated/api';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { bodyLibrarySearchText, queueLibraryRefresh } from './bodyLibrary';
import {
  goneBecause,
  leftPairTasksOf,
  livePairPlan,
  openPairTasksOf,
  type PairPlan,
  pairFieldsOf,
  pairStateOf,
} from './corpusTaskKinds/pairs';

export { goneBecause } from './corpusTaskKinds/pairs';

// ── The vocabulary ────────────────────────────────────────────────────────────────────────────────────────

/**
 * The intake reasons the writer files a reason task for: 7a's two, and the Duplicates lane's
 * (B01-7b) — a `duplicate-candidate` as a solo task while the body has no live partner (its pairs
 * hold it otherwise), a `same-source-duplicate` in *Catalog twice* — and the Orphan bays lane's
 * `bay-without-parent`, in *not recorded* until its holders are measured (D322).
 */
const FILED_REASONS = [
  'name-conflict',
  'class-conflict',
  'duplicate-candidate',
  'same-source-duplicate',
  'bay-without-parent',
] as const satisfies readonly (keyof typeof CORPUS_REASON_LANE)[];

/** An intake reason the writer files a task for. */
export type CorpusTaskReason = (typeof FILED_REASONS)[number];

/** The reasons the writer files, in `REVIEW_REASONS` order. */
export const CORPUS_TASK_REASONS: readonly CorpusTaskReason[] = REVIEW_REASONS.filter(
  (r): r is CorpusTaskReason => (FILED_REASONS as readonly ReviewReason[]).includes(r),
);

/** The lanes whose tasks ask one reason only: Duplicates holds two, so it is never here. */
const REASON_OF_LANE: Partial<Record<CorpusTaskLane, CorpusTaskReason>> = Object.fromEntries(
  CORPUS_TASK_REASONS.filter(
    (reason) =>
      CORPUS_TASK_REASONS.filter((r) => CORPUS_REASON_LANE[r] === CORPUS_REASON_LANE[reason])
        .length === 1,
  ).map((reason) => [CORPUS_REASON_LANE[reason], reason]),
);

/** Whether the writer files a task for `reason` (`class-dissent`: not yet, D307). */
export function isTaskReason(reason: ReviewReason): reason is CorpusTaskReason {
  return (CORPUS_TASK_REASONS as readonly ReviewReason[]).includes(reason);
}

/**
 * The intake reason a lane's task asks about, for a lane holding one reason. Throws for Duplicates,
 * which holds two: a task's own reason is {@link reasonOfTask}'s.
 */
export function reasonOfLane(lane: CorpusTaskLane): CorpusTaskReason {
  const reason = REASON_OF_LANE[lane];
  if (reason === undefined) {
    throw new Error(`corpusTasks: ${lane} has no one reason; ask the task (reasonOfTask)`);
  }
  return reason;
}

/**
 * **The intake reason a task asks about**: a reason task's, read from its key; a pair's is
 * `duplicate-candidate` (the reason its bodies' settles carry). Throws for a key the writer never
 * writes — a stored task always has one.
 */
export function reasonOfTask(task: Pick<Doc<'corpusTasks'>, 'key' | 'kind'>): CorpusTaskReason {
  if (task.kind === 'pair') return 'duplicate-candidate';
  const reason = task.key.split(':')[1] ?? '';
  if (!isTaskReason(reason as ReviewReason)) {
    throw new Error(`corpusTasks: ${task.key} names no reason the writer files`);
  }
  return reason as CorpusTaskReason;
}

/** A question's key: one open task per key. */
export function taskKeyOf(reason: CorpusTaskReason, waterBodyId: Id<'waterBodies'>): string {
  return `reason:${reason}:${waterBodyId}`;
}

/**
 * The fields of a body its tasks are read from — all a sync needs, so a writer can hand over what it
 * just wrote without the outline (a body is up to 1 MiB). A writer that hands one over hands **every**
 * field it has, its ids and aliases included: a task's search text is built from them, and one
 * missing here would be written missing, then put back by the drift repair.
 */
export type TaskBody = Pick<Doc<'waterBodies'>, 'name' | 'type'> &
  Partial<
    Pick<
      Doc<'waterBodies'>,
      | 'nameClaims'
      | 'classClaims'
      | 'displayScore'
      | 'reviewReasons'
      | 'mergedIntoId'
      | 'dedupStatus'
      | 'removedAt'
      | 'moderatorAliases'
      | 'waterBodyKey'
      | 'externalId'
      | 'osmId'
      | 'nhdId'
      | 'threeDhpId'
      | 'gnisId'
      // The pair kind's (B01-7b): its partners, their flags' evidence, whether it is a drawing in
      // review, and the duplicate reasons' evidence.
      | 'duplicateCandidateIds'
      | 'dedupEvidence'
      | 'source'
      | 'reviewStatus'
      | 'duplicateOf'
      | 'absorbedFeatures'
      // The orphan bay's (B01-7b): its outline's box and area, and the holders measured against it.
      | 'bbox'
      | 'surfaceAreaSqM'
      | 'bayHolders'
      | 'bayHoldersFor'
    >
  >;

/**
 * The reason questions live on `body`: its task reasons, unless the body is gone. A
 * `duplicate-candidate` here is asked of the body; the sync files it as a solo task only while no
 * live pair holds it.
 */
export function liveReasons(body: TaskBody | null): Set<CorpusTaskReason> {
  if (body === null || goneBecause(body) !== null) return new Set();
  return new Set((body.reviewReasons ?? []).filter(isTaskReason));
}

/** What a task takes from its body, and a sync keeps fresh. */
export type TaskFields = { facet: string; rankKey: number; searchText: string };

/**
 * The fields a reason task takes from its body: its tab (core's `facetOf`, told the reason for a lane
 * holding two), its rank (prominence first), and its search text — what the library finds the body
 * by (`bodyLibrarySearchText`: both names, every other, its ids), so a lane's search reads the lane's
 * own tasks.
 */
export function taskFieldsOf(
  reason: CorpusTaskReason,
  waterBodyId: Id<'waterBodies'>,
  body: TaskBody,
): TaskFields {
  return {
    searchText: bodyLibrarySearchText({ ...body, _id: waterBodyId }),
    facet: facetOf(CORPUS_REASON_LANE[reason], {
      name: body.name,
      type: body.type,
      reason,
      ...(body.nameClaims !== undefined ? { nameClaims: body.nameClaims } : {}),
      ...(body.classClaims !== undefined ? { classClaims: body.classClaims } : {}),
      // An orphan bay's tab reads its holders against its outline (B01-7b).
      ...(body.bbox !== undefined ? { bbox: body.bbox } : {}),
      ...(body.surfaceAreaSqM !== undefined ? { surfaceAreaSqM: body.surfaceAreaSqM } : {}),
      ...(body.bayHolders !== undefined ? { bayHolders: body.bayHolders } : {}),
      ...(body.bayHoldersFor !== undefined ? { bayHoldersFor: body.bayHoldersFor } : {}),
    }),
    rankKey: reasonRankKey(body.displayScore),
  };
}

/**
 * A reason task's rank from its body's score: smaller first, so the most prominent lake opens the
 * lane. `-0` would be a second spelling of 0.
 */
export function reasonRankKey(displayScore: number | undefined): number {
  return displayScore ? -displayScore : 0;
}

/** The evidence a reason is settled on today (core's `reviewEvidence`; the import compares with it). */
export function evidenceOf(
  reason: CorpusTaskReason,
  body: Partial<
    Pick<
      Doc<'waterBodies'>,
      'nameClaims' | 'classClaims' | 'duplicateOf' | 'absorbedFeatures' | 'bbox' | 'surfaceAreaSqM'
    >
  >,
): string {
  return reviewEvidence(reason, body) ?? UNRECORDED_EVIDENCE;
}

// ── The counts ────────────────────────────────────────────────────────────────────────────────────────────

type Counted = Pick<Doc<'corpusTasks'>, 'status' | 'lane' | 'facet'>;

/** The count rows a task stands in: its lane and its tab while open; none once decided or left. */
export function countKeysOf(task: Counted | null): string[] {
  if (task === null || task.status !== 'open') return [];
  return [`open:${task.lane}`, `open:${task.lane}:${task.facet}`];
}

/** The open batch of each transaction: count deltas owed until its end. */
const BATCHES = new WeakMap<object, { owed: Map<string, number> }>();

async function writeCount(ctx: MutationCtx, key: string, by: number): Promise<void> {
  if (by === 0) return;
  const row = await ctx.db
    .query('corpusTaskCounts')
    .withIndex('by_key', (q) => q.eq('key', key))
    .first();
  if (row) await ctx.db.patch(row._id, { count: row.count + by });
  else await ctx.db.insert('corpusTaskCounts', { key, count: by });
}

/** Move the counts from what `before` stood in to what `after` does: now, or at the batch's end. */
async function moveCounts(
  ctx: MutationCtx,
  before: Counted | null,
  after: Counted | null,
): Promise<void> {
  const delta = new Map<string, number>();
  for (const k of countKeysOf(before)) delta.set(k, (delta.get(k) ?? 0) - 1);
  for (const k of countKeysOf(after)) delta.set(k, (delta.get(k) ?? 0) + 1);
  const batch = BATCHES.get(ctx);
  for (const [key, by] of delta) {
    if (batch) batch.owed.set(key, (batch.owed.get(key) ?? 0) + by);
    else await writeCount(ctx, key, by);
  }
}

/**
 * **Run `work` as one Corpus task batch** (the import's; `inboxBatch`'s shape): every task inside it
 * is written at once, and each count row it moves is written **once**, at the batch's end, by the
 * sum of its moves — so a 150-body import batch writes a handful of count rows, not one per task.
 * Nested batches join the outer one. Within a batch the stored counts lag the tasks until the end;
 * nothing in the writer reads a count.
 */
export async function corpusTaskBatch<T>(ctx: MutationCtx, work: () => Promise<T>): Promise<T> {
  const batch = openTaskBatch(ctx);
  let value: T;
  try {
    value = await work();
  } catch (e) {
    batch.abandon();
    throw e;
  }
  await batch.close();
  return value;
}

/**
 * {@link corpusTaskBatch} as two calls, for a caller whose work is a long handler body (the import's):
 * `close()` writes the owed counts — once, by the outermost — and `abandon()` drops them (the caller
 * is throwing, so its transaction writes nothing anyway). A nested open joins the outer batch.
 */
export function openTaskBatch(ctx: MutationCtx): {
  close: () => Promise<void>;
  abandon: () => void;
} {
  // A nested batch joins the outer one: the outermost writes the counts.
  if (BATCHES.has(ctx)) return { close: async () => {}, abandon: () => {} };
  const batch = { owed: new Map<string, number>() };
  BATCHES.set(ctx, batch);
  return {
    close: async () => {
      BATCHES.delete(ctx);
      for (const [key, by] of batch.owed) await writeCount(ctx, key, by);
    },
    abandon: () => {
      BATCHES.delete(ctx);
    },
  };
}

/** A count row's value (zero when absent). */
export async function readTaskCount(ctx: QueryCtx, key: string): Promise<number> {
  const row = await ctx.db
    .query('corpusTaskCounts')
    .withIndex('by_key', (q) => q.eq('key', key))
    .first();
  return row?.count ?? 0;
}

/**
 * Whether the stored tasks can't yet be taken as the corpus's: until the backfill's run row says
 * done, and while any body it couldn't file is still owed (`jobFailures`, parked or not), every
 * read answers `pending` (the counts would be short, not exact).
 */
export async function corpusTasksPending(ctx: QueryCtx): Promise<boolean> {
  const run = await ctx.db
    .query('corpusTaskJobRuns')
    .withIndex('by_job', (q) => q.eq('job', 'backfill'))
    .first();
  if (run?.done !== true) return true;
  const owed = await ctx.db
    .query('jobFailures')
    .withIndex('by_job_parked', (q) => q.eq('job', 'corpusTaskBackfill'))
    .first();
  return owed !== null;
}

/**
 * **A body's score moved: its open tasks' rank follows, in the same transaction** (B01-7b). A task's
 * `rankKey` is its body's prominence (`taskFieldsOf`, `pairFieldsOf`), so every writer of a body's
 * `displayScore` calls this for a body whose score actually changed — the backfill that restores the
 * richness term, the standing transitions that re-score — or the lanes sort by the old score until
 * the drift repair reaches them (n7-4: 499 tasks, ~3 hours). Two index heads when the body has no
 * open task (the common case: ~5% of bodies carry a question), a full sync of its tasks when it has
 * one. `body` is the body as just written. Returns whether it synced.
 */
export async function rankFollowsScore(
  ctx: MutationCtx,
  waterBodyId: Id<'waterBodies'>,
  body: TaskBody,
): Promise<boolean> {
  const own = await ctx.db
    .query('corpusTasks')
    .withIndex('by_body_status', (q) => q.eq('waterBodyId', waterBodyId).eq('status', 'open'))
    .first();
  const paired =
    own === null
      ? await ctx.db
          .query('corpusTasks')
          .withIndex('by_paired_body_status', (q) =>
            q.eq('pairedWaterBodyId', waterBodyId).eq('status', 'open'),
          )
          .first()
      : null;
  if (own === null && paired === null) return false;
  await syncBodyTasks(ctx, waterBodyId, { body });
  return true;
}

// ── Filing, refreshing, leaving ──────────────────────────────────────────────────────────────────────────

/**
 * The most open tasks a body's sync reads through each index. A body has at most one per reason
 * (four) and one per live pair (a group is at most six bodies); the rest is room for drift, which the
 * sync then leaves, and the repair finds past it.
 */
export const BODY_OPEN_SCAN = 16;

/** What one sync did to the body's tasks. */
export type SyncOutcome = { filed: number; refreshed: number; left: number };

/** Options every writer takes: the instant to stamp (tests and a batch's one clock). */
export type WriterOpts = { now?: number };

/**
 * A body's open tasks through **both** indexes (B01-7b, GR1): its own (`by_body_status`, every reason
 * task and the pairs it is the lesser of) and the pairs it is the greater of (`by_paired_body_status`).
 */
async function openTasksOf(
  ctx: QueryCtx,
  waterBodyId: Id<'waterBodies'>,
): Promise<Doc<'corpusTasks'>[]> {
  const own = await ctx.db
    .query('corpusTasks')
    .withIndex('by_body_status', (q) => q.eq('waterBodyId', waterBodyId).eq('status', 'open'))
    .take(BODY_OPEN_SCAN);
  const paired = await ctx.db
    .query('corpusTasks')
    .withIndex('by_paired_body_status', (q) =>
      q.eq('pairedWaterBodyId', waterBodyId).eq('status', 'open'),
    )
    .take(BODY_OPEN_SCAN);
  return [...own, ...paired];
}

/**
 * The tasks each transaction has left, by id: a merge that decides a task reads it before its syncs
 * leave it `merged`, and `decideTask` turns a task left here into the decided one (GR6).
 */
const LEFT_HERE = new WeakMap<object, Set<string>>();

/** One open task leaves with no decision: its counts fall, and nothing says a person decided it. */
export async function leaveTask(
  ctx: MutationCtx,
  task: Doc<'corpusTasks'>,
  because: CorpusTaskLeftReason,
  opts: WriterOpts = {},
): Promise<void> {
  if (task.status !== 'open') return;
  const now = opts.now ?? Date.now();
  await ctx.db.patch(task._id, {
    status: 'left',
    leftAt: now,
    leftBecause: because,
    refreshedAt: now,
  });
  await moveCounts(ctx, task, null);
  const left = LEFT_HERE.get(ctx) ?? new Set<string>();
  left.add(task._id);
  LEFT_HERE.set(ctx, left);
}

/**
 * **Files, refreshes or leaves the body's tasks from its stored facts** — its `reviewReasons` for the
 * reason tasks, its partners for the pairs. Idempotent: a second call with nothing changed writes
 * nothing. Each live question gets its one open task (filed when missing; its facet, rank and search
 * text refreshed when the facts moved them); each open task whose question is gone leaves —
 * `deleted`, `merged` or `removed` when the body (or, for a pair, either body) went, else
 * `notAsserted` (the campaign stopped raising it, or the flag was cleared). A second open task on one
 * key (drift) leaves too. Inside {@link withReopening}, a task this undo's row decided is reopened
 * rather than filed again (GR7).
 *
 * Call it after the write that changed the body. `opts.body` is the body as the caller just wrote
 * it — at least its {@link TaskBody} fields — or `null` (deleted), so the sync doesn't read it again.
 */
export async function syncBodyTasks(
  ctx: MutationCtx,
  waterBodyId: Id<'waterBodies'>,
  opts: WriterOpts & {
    body?: TaskBody | null;
    /** Internal: a partner's sync, run by the body's own, re-syncs no partners of its own. */
    cascade?: false;
    /** The body may have come back (restored, unmerged): its left pairs are asked too. */
    revived?: true;
  } = {},
): Promise<SyncOutcome> {
  const now = opts.now ?? Date.now();
  const plan = await planBodyTasks(ctx, waterBodyId, opts);
  // A pair filed or left here moves the partner's solo question too (it is held by a live pair, and
  // asked alone without one): each such partner is synced after this body, once (B01-7b).
  const partners = new Set<Id<'waterBodies'>>();
  const noteMoved = (task: Pick<Doc<'corpusTasks'>, 'waterBodyId' | 'pairedWaterBodyId'>) => {
    for (const id of [task.waterBodyId, task.pairedWaterBodyId]) {
      if (id !== undefined && id !== waterBodyId) partners.add(id);
    }
  };
  for (const { task } of plan.leave) if (task.kind === 'pair') noteMoved(task);
  for (const pair of plan.filePairs)
    noteMoved({ waterBodyId: pair.lo, pairedWaterBodyId: pair.hi });
  for (const { task, because } of plan.leave) await leaveTask(ctx, task, because, { now });
  for (const { task, fields } of plan.refresh) {
    await ctx.db.patch(task._id, { ...fields, refreshedAt: now });
    await moveCounts(ctx, task, { ...task, ...fields });
    // An orphan bay whose outline moved reads *not recorded* again: its holders are owed a measure.
    if (owesBayMeasure(task.lane, fields) && task.facet !== CORPUS_NOT_RECORDED) {
      await scheduleBayMeasure(ctx, waterBodyId);
    }
  }
  for (const { reason, fields } of plan.file) {
    const key = taskKeyOf(reason, waterBodyId);
    // An orphan bay filed (or reopened) before its holders are measured: the job measures them.
    if (owesBayMeasure(CORPUS_REASON_LANE[reason], fields)) {
      await scheduleBayMeasure(ctx, waterBodyId);
    }
    if (await adoptDecided(ctx, key, fields, now)) continue;
    const filed = {
      key,
      kind: 'reason' as const,
      lane: CORPUS_REASON_LANE[reason],
      ...fields,
      status: 'open' as const,
      filedAt: now,
      waterBodyId,
      subjectId: waterBodyId as string,
      refreshedAt: now,
    };
    await ctx.db.insert('corpusTasks', filed);
    await moveCounts(ctx, null, filed);
  }
  for (const pair of plan.filePairs) {
    const fields = { facet: pair.facet, rankKey: pair.rankKey, searchText: pair.searchText };
    if (await adoptDecided(ctx, pair.key, fields, now)) continue;
    const filed = {
      key: pair.key,
      kind: 'pair' as const,
      lane: 'duplicates' as const,
      ...fields,
      status: 'open' as const,
      filedAt: now,
      waterBodyId: pair.lo,
      pairedWaterBodyId: pair.hi,
      subjectId: pair.key,
      refreshedAt: now,
    };
    await ctx.db.insert('corpusTasks', filed);
    await moveCounts(ctx, null, filed);
  }
  if (opts.cascade !== false) {
    for (const id of partners) await syncBodyTasks(ctx, id, { now, cascade: false });
  }
  return {
    filed: plan.file.length + plan.filePairs.length,
    refreshed: plan.refresh.length,
    left: plan.leave.length,
  };
}

/** Whether a task in `lane` with `fields` waits on its bay's measure (B01-7b, GR9). */
function owesBayMeasure(lane: CorpusTaskLane, fields: TaskFields): boolean {
  return lane === 'orphanBays' && fields.facet === CORPUS_NOT_RECORDED;
}

/**
 * How far apart one transaction's bay measures start (B01-7b). An import batch, or a backfill page,
 * can file dozens of orphan bays at once; started together they ran at once and retried on each
 * other's count rows. Staggered, a batch's measures run one after another (each is ~0.2 s), and the
 * next batch's own start later still. `measureBays`, the campaign's restart pass, spaces its own.
 */
export const BAY_MEASURE_STAGGER_MS = 2_000;

/** The bays each transaction has scheduled a measure for, by its scheduler (one per transaction). */
const bayMeasuresScheduled = new WeakMap<object, Set<Id<'waterBodies'>>>();

/**
 * The bay's holders measured in a transaction of their own (`corpusTaskJobs:measureBay`), never in the
 * writer's: the measure reads the lakes around the bay, which an import batch can't afford (D322).
 * The job skips a bay already measured against its outline, so a second schedule costs a read; a bay
 * this transaction already scheduled isn't scheduled again, and each next one starts
 * {@link BAY_MEASURE_STAGGER_MS} after the last.
 */
async function scheduleBayMeasure(ctx: MutationCtx, waterBodyId: Id<'waterBodies'>): Promise<void> {
  let scheduled = bayMeasuresScheduled.get(ctx.scheduler);
  if (scheduled === undefined) {
    scheduled = new Set();
    bayMeasuresScheduled.set(ctx.scheduler, scheduled);
  }
  if (scheduled.has(waterBodyId)) return;
  await ctx.scheduler.runAfter(
    scheduled.size * BAY_MEASURE_STAGGER_MS,
    internal.corpusTaskJobs.measureBay,
    { waterBodyId },
  );
  scheduled.add(waterBodyId);
}

/** What a sync would write: the tasks to leave, to refresh, and the questions and pairs to file. */
export type BodyTaskPlan = {
  leave: { task: Doc<'corpusTasks'>; because: CorpusTaskLeftReason }[];
  refresh: { task: Doc<'corpusTasks'>; fields: TaskFields }[];
  file: { reason: CorpusTaskReason; fields: TaskFields }[];
  filePairs: PairPlan[];
};

/**
 * **What {@link syncBodyTasks} would write, read only** — the one rule, so the drift repair's dry run
 * reports exactly what its sync would fix. Empty when the body's tasks are what its facts say.
 */
export async function planBodyTasks(
  ctx: QueryCtx,
  waterBodyId: Id<'waterBodies'>,
  opts: { body?: TaskBody | null; revived?: true } = {},
): Promise<BodyTaskPlan> {
  const body = opts.body !== undefined ? opts.body : await ctx.db.get(waterBodyId);
  const gone = goneBecause(body);
  const live = liveReasons(body);
  const open = await openTasksOf(ctx, waterBodyId);
  // A body that may have come back (a caller handing no body, or saying so) also asks the pairs it
  // left: a one-sided lister is found only there. The hot paths (the import, every flag write) hand
  // the body as they wrote it, and never revive one, so they pay nothing for it.
  const revived = opts.revived === true || opts.body === undefined;
  const past =
    revived && body !== null && gone === null ? await leftPairTasksOf(ctx, waterBodyId) : [];
  const pairs = await pairStateOf(
    ctx,
    waterBodyId,
    body,
    open.filter((t) => t.kind === 'pair'),
    past,
  );
  const livePairs = new Map(pairs.live.map((p) => [p.key, p]));
  // A body's `duplicate-candidate` is held by its pairs while it has a live one, else asked alone.
  const asked = (reason: CorpusTaskReason) =>
    live.has(reason) && (reason !== 'duplicate-candidate' || livePairs.size === 0);
  const plan: BodyTaskPlan = { leave: [], refresh: [], file: [], filePairs: [] };
  const held = new Set<string>();
  const seen = new Set<string>();
  for (const task of open) {
    // A pair the body is both sides of can't be, but a task read through both indexes is read once.
    if (seen.has(task._id)) continue;
    seen.add(task._id);
    if (task.kind === 'pair') {
      const want = livePairs.get(task.key);
      const ours =
        want !== undefined && task.waterBodyId === want.lo && task.pairedWaterBodyId === want.hi;
      if (body === null || !ours || held.has(task.key)) {
        const other = task.waterBodyId === waterBodyId ? task.pairedWaterBodyId : task.waterBodyId;
        const partner = other !== undefined ? (pairs.partners.get(other) ?? null) : null;
        // A pair asks both bodies (GR1): either gone ends it, the body's own reason first.
        plan.leave.push({ task, because: gone ?? goneBecause(partner) ?? 'notAsserted' });
        continue;
      }
      held.add(task.key);
      const fields = { facet: want.facet, rankKey: want.rankKey, searchText: want.searchText };
      if (sameFields(task, fields)) continue;
      plan.refresh.push({ task, fields });
      continue;
    }
    const reason = reasonOrNull(task);
    const ours =
      reason !== null &&
      task.waterBodyId === waterBodyId &&
      task.key === taskKeyOf(reason, waterBodyId);
    if (body === null || reason === null || !ours || !asked(reason) || held.has(task.key)) {
      plan.leave.push({ task, because: gone ?? 'notAsserted' });
      continue;
    }
    held.add(task.key);
    const fields = taskFieldsOf(reason, waterBodyId, body);
    // A task filed before it carried a search text has none: refreshed, so the search finds it.
    if (sameFields(task, fields)) continue;
    plan.refresh.push({ task, fields });
  }
  if (body === null) return plan;
  const settling = PAIR_SETTLING.get(ctx)?.has(waterBodyId) ?? false;
  for (const reason of CORPUS_TASK_REASONS) {
    if (!asked(reason) || held.has(taskKeyOf(reason, waterBodyId))) continue;
    // A pair being decided files no solo for its own bodies: the settle takes the reason off next.
    if (settling && reason === PAIR_REASON) continue;
    plan.file.push({ reason, fields: taskFieldsOf(reason, waterBodyId, body) });
  }
  for (const pair of pairs.live) {
    if (!held.has(pair.key)) plan.filePairs.push(pair);
  }
  return plan;
}

function sameFields(task: Doc<'corpusTasks'>, fields: TaskFields): boolean {
  return (
    fields.facet === task.facet &&
    fields.rankKey === task.rankKey &&
    fields.searchText === task.searchText
  );
}

/** A reason task's reason, or `null` for a key the writer doesn't file (drift: the sync leaves it). */
function reasonOrNull(task: Doc<'corpusTasks'>): CorpusTaskReason | null {
  try {
    return reasonOfTask(task);
  } catch {
    return null;
  }
}

/**
 * Every open task on the body leaves, `because` — for a path that ends every question at once (the
 * body merged away, removed, deleted), before or after its own write. A pair the body is either side
 * of leaves with it, and the partner's tasks are synced (its solo question is asked again). Called
 * before the body's own write, the partner's sync still reads the body as live and keeps the pair:
 * the caller's sync after its write (or the drift repair) settles it.
 */
export async function leaveBodyTasks(
  ctx: MutationCtx,
  waterBodyId: Id<'waterBodies'>,
  because: CorpusTaskLeftReason,
  opts: WriterOpts = {},
): Promise<void> {
  const partners = new Set<Id<'waterBodies'>>();
  for (const task of await openTasksOf(ctx, waterBodyId)) {
    await leaveTask(ctx, task, because, opts);
    for (const id of [task.waterBodyId, task.pairedWaterBodyId]) {
      if (task.kind === 'pair' && id !== undefined && id !== waterBodyId) partners.add(id);
    }
  }
  // Each partner's solo question comes back without the pair (B01-7b).
  for (const id of partners) await syncBodyTasks(ctx, id, { ...opts, cascade: false });
}

/**
 * **Every task row naming the body dropped outright** — for a dev seed's clear only, which takes away
 * everything it made (`inboxSeed.clear`), never for a body a campaign or a person removes (those
 * *leave*, and stay on record). Open tasks' counts move down first; a count row it brings to zero is
 * deleted with them, so the clear leaves the counts as it found them. A pair's partner is synced
 * after (its solo question is asked again), unless it is being cleared too.
 */
export async function dropBodyTasks(
  ctx: MutationCtx,
  waterBodyId: Id<'waterBodies'>,
): Promise<number> {
  const rows = [
    ...(await ctx.db
      .query('corpusTasks')
      .withIndex('by_body_status', (q) => q.eq('waterBodyId', waterBodyId))
      .collect()),
    ...(await ctx.db
      .query('corpusTasks')
      .withIndex('by_paired_body_status', (q) => q.eq('pairedWaterBodyId', waterBodyId))
      .collect()),
  ];
  const partners = new Set<Id<'waterBodies'>>();
  for (const task of rows) {
    for (const key of countKeysOf(task)) {
      const row = await ctx.db
        .query('corpusTaskCounts')
        .withIndex('by_key', (q) => q.eq('key', key))
        .first();
      if (row === null) continue;
      if (row.count <= 1) await ctx.db.delete(row._id);
      else await ctx.db.patch(row._id, { count: row.count - 1 });
    }
    await ctx.db.delete(task._id);
    for (const id of [task.waterBodyId, task.pairedWaterBodyId]) {
      if (task.kind === 'pair' && id !== undefined && id !== waterBodyId) partners.add(id);
    }
  }
  for (const id of partners) await syncBodyTasks(ctx, id, { cascade: false });
  return rows.length;
}

// ── Deciding ─────────────────────────────────────────────────────────────────────────────────────────────

/** A task id that names no row. */
export const NO_SUCH_TASK = 'This task no longer exists.';
/** A decided task whose decider isn't on record (D283: decided takes no further decision). */
export const TASK_DECIDED = 'This has already been decided.';
/** A left task's sentence, by why it left: the question went away, so there is nothing to decide. */
export const TASK_LEFT: Readonly<Record<CorpusTaskLeftReason, string>> = {
  notAsserted: 'The latest campaign no longer raises this question.',
  merged: 'This body was merged into another, so its questions went with it.',
  removed: 'This body was removed, so its questions went with it.',
  deleted: 'This body no longer exists.',
};

/**
 * **The lock's sentence** for a task that takes no decision, or `null` for an open one: *Decided by
 * Sarah · renamed* (who and what, as the inspector's lock draws them — the time is the reader's to
 * draw in their own zone), or why the question went away. One function, so the read's `can` and every
 * write say the same words (D283; `lib/corpusRules`' decided rung asks it).
 */
export async function taskLockRefusal(
  ctx: QueryCtx,
  task: Doc<'corpusTasks'>,
): Promise<string | null> {
  if (task.status === 'open') return null;
  if (task.status === 'left') return TASK_LEFT[task.leftBecause ?? 'notAsserted'];
  const by = task.decidedByUserId ? await ctx.db.get(task.decidedByUserId) : null;
  if (!by || task.decision === undefined) return TASK_DECIDED;
  return `Decided by ${by.displayName} · ${task.decision}`;
}

/** The open task, or the lock's sentence thrown ({@link taskLockRefusal}; {@link NO_SUCH_TASK}). */
export async function taskToDecide(
  ctx: MutationCtx,
  taskId: Id<'corpusTasks'>,
): Promise<Doc<'corpusTasks'>> {
  const task = await ctx.db.get(taskId);
  if (task === null) throw new ConvexError(NO_SUCH_TASK);
  const refused = await taskLockRefusal(ctx, task);
  if (refused !== null) throw new ConvexError(refused);
  return task;
}

/** `reviewReasons` with `reason` in or out, in `REVIEW_REASONS` order; absent when empty. */
function withReason(
  reasons: Doc<'waterBodies'>['reviewReasons'],
  reason: ReviewReason,
  present: boolean,
): { reviewReasons: Doc<'waterBodies'>['reviewReasons']; reviewReason: ReviewReason | undefined } {
  const set = new Set(reasons ?? []);
  if (present) set.add(reason);
  else set.delete(reason);
  const next = REVIEW_REASONS.filter((r) => set.has(r));
  return {
    reviewReasons: next.length > 0 ? next : undefined,
    reviewReason: primaryReviewReason(next),
  };
}

/**
 * **The settle** (one path for every intake decision): the reason off `reviewReasons`,
 * `reviewReason` recomputed by `primaryReviewReason` (so the old readers surface the body's next
 * reason, whose own task already stands in its own lane), an entry on `reviewSettled` with today's
 * evidence (D306: the import holds the settle while the evidence stands) and, for a name *Keep*, the
 * spelling kept (`keptName`: the import leaves it shown while the settle holds), the task decided with
 * `actionId`, the counts moved. In the caller's transaction, after its domain write — so a decision
 * can't half-land. The caller has already asked the rule; a task no longer open or a body gone is a
 * bug in the caller, and throws.
 */
export async function settleReason(
  ctx: MutationCtx,
  args: {
    task: Doc<'corpusTasks'>;
    decision: CorpusTaskDecision;
    actionId: Id<'moderationActions'>;
    actorId: Id<'profiles'>;
  },
  opts: WriterOpts = {},
): Promise<void> {
  const now = opts.now ?? Date.now();
  const task = await taskToDecide(ctx, args.task._id);
  const body = await ctx.db.get(task.waterBodyId);
  if (body === null) throw new ConvexError(TASK_LEFT.deleted);
  const reason = reasonOfTask(task);
  const entry = {
    reason,
    evidence: evidenceOf(reason, body),
    at: now,
    actionId: args.actionId,
    // A Keep writes no `user` claim, so the import needs the spelling it kept (see `nameFields`).
    ...(args.decision === 'kept' && reason === 'name-conflict' ? { keptName: body.name } : {}),
  };
  await ctx.db.patch(body._id, {
    ...withReason(body.reviewReasons, reason, false),
    reviewSettled: [...(body.reviewSettled ?? []).filter((s) => s.reason !== reason), entry],
  });
  // The library's row reads `reviewReason` (its *intake* facet), and the decision's audit row
  // refreshed it before this patch: queued, so the row follows the reason off the body.
  await queueLibraryRefresh(ctx, [body._id], now);
  const decided = {
    status: 'decided' as const,
    decidedAt: now,
    decidedByUserId: args.actorId,
    decision: args.decision,
    decisionActionId: args.actionId,
    refreshedAt: now,
  };
  await ctx.db.patch(task._id, decided);
  await moveCounts(ctx, task, { ...task, ...decided });
}

/**
 * **The undo's**: the task `actionId` decided reopens — its `reviewSettled` entry goes, its reason
 * comes back onto `reviewReasons` (and `reviewReason` with it), and the task is open again with its
 * facet and rank re-derived and its counts moved back. `'none'` when `actionId` decided no task.
 * `'overtaken'`, with nothing written, when something has moved it since: the task isn't decided
 * any more, the body is gone, the settle's entry isn't this decision's (a campaign asked it again, or
 * a later decision settled it), or another task on its key is already open.
 *
 * **A pair** (B01-7b, GR7) reopens when both bodies are live and still a live pair (the undo's inverse
 * put their flags back), every settle carrying `actionId` on either body dropped and its reason put
 * back. A task the inverse already reopened by adoption (inside {@link withReopening}) answers
 * `'reopened'`.
 */
export async function reopenTask(
  ctx: MutationCtx,
  actionId: Id<'moderationActions'>,
  opts: WriterOpts = {},
): Promise<'reopened' | 'overtaken' | 'none'> {
  const now = opts.now ?? Date.now();
  if (REOPENED.get(ctx)?.has(actionId)) return 'reopened';
  const task = await ctx.db
    .query('corpusTasks')
    .withIndex('by_decision_action', (q) => q.eq('decisionActionId', actionId))
    .first();
  if (task === null) return 'none';
  if (task.status !== 'decided') return 'overtaken';
  const twin = await ctx.db
    .query('corpusTasks')
    .withIndex('by_key', (q) => q.eq('key', task.key).eq('status', 'open'))
    .first();
  if (twin !== null) return 'overtaken';
  if (task.kind === 'pair') {
    const lo = await ctx.db.get(task.waterBodyId);
    const hi = task.pairedWaterBodyId ? await ctx.db.get(task.pairedWaterBodyId) : null;
    const pair = lo === null ? null : livePairPlan(lo, hi);
    if (pair === null || pair.key !== task.key) return 'overtaken';
    const { facet, rankKey, searchText } = pair;
    await reopenDecided(ctx, task, actionId, { facet, rankKey, searchText }, now);
    return 'reopened';
  }
  const body = await ctx.db.get(task.waterBodyId);
  if (body === null || goneBecause(body) !== null) return 'overtaken';
  const reason = reasonOfTask(task);
  const entry = (body.reviewSettled ?? []).find((s) => s.reason === reason);
  if (entry?.actionId !== actionId) return 'overtaken';
  // A solo duplicate question whose body has a live pair since is held by the pair now.
  if (reason === 'duplicate-candidate') {
    const pairs = await pairStateOf(
      ctx,
      body._id,
      body,
      await openPairTasksOf(ctx, body._id),
      await leftPairTasksOf(ctx, body._id),
    );
    if (pairs.live.length > 0) return 'overtaken';
  }
  await reopenDecided(ctx, task, actionId, null, now);
  return 'reopened';
}

// ── B01-7b's writer: a decision with no settle, a pair's settle, and the undo's adoption ──────────────────

/**
 * **A task decided with no settle** (B01-7b, GR6, GR8): the pair merge's and the fold's, where the
 * body the question was asked of goes away (merged into the other, or into its parent) and so no
 * `reviewSettled` entry is written here. Called by `mergeBodyInto({ decides })` with the merge's own
 * row — after the merge's syncs have left the loser's tasks `merged`, so **a task this transaction
 * left is decided as well as an open one** (`leftAt` and `leftBecause` cleared; it was in no count,
 * and now stands in none). Any other state is the lock's sentence, thrown: the caller asked the rule
 * first, so that is a bug in the caller.
 */
export async function decideTask(
  ctx: MutationCtx,
  args: {
    task: Doc<'corpusTasks'>;
    decision: CorpusTaskDecision;
    actionId: Id<'moderationActions'>;
    actorId: Id<'profiles'>;
  },
  opts: WriterOpts = {},
): Promise<void> {
  const now = opts.now ?? Date.now();
  const task = await ctx.db.get(args.task._id);
  if (task === null) throw new ConvexError(NO_SUCH_TASK);
  const leftHere = task.status === 'left' && (LEFT_HERE.get(ctx)?.has(task._id) ?? false);
  if (task.status !== 'open' && !leftHere) {
    throw new ConvexError((await taskLockRefusal(ctx, task)) ?? TASK_DECIDED);
  }
  const decided = {
    status: 'decided' as const,
    decidedAt: now,
    decidedByUserId: args.actorId,
    decision: args.decision,
    decisionActionId: args.actionId,
    leftAt: undefined,
    leftBecause: undefined,
    refreshedAt: now,
  };
  await ctx.db.patch(task._id, decided);
  await moveCounts(ctx, task, { ...task, ...decided });
  LEFT_HERE.get(ctx)?.delete(task._id);
}

/** The duplicate reason a pair's settle writes on each body. */
const PAIR_REASON: CorpusTaskReason = 'duplicate-candidate';

/**
 * **Both bodies' duplicate reasons settled on their evidence, and the pair task decided** (B01-7b,
 * GR1): *Keep A* / *Keep B* (`merged`) and *Not duplicates* (`dismissed`), after the decision's own
 * write. Each body (the merged-away one included) gets a `duplicate-candidate` entry on
 * `reviewSettled` with today's evidence and `actionId` — so the next campaign's partner stamping and
 * its reasons are held to it (D306, GR3), and an undo's reopen finds what to drop — and the reason
 * leaves `reviewReasons` if it was there. The task is decided with `actionId` unless the merge already
 * decided it with the same row (`mergeBodyInto({ decides })`). Both bodies' tasks re-synced after.
 */
export async function settlePair(
  ctx: MutationCtx,
  args: {
    task: Doc<'corpusTasks'>;
    decision: 'merged' | 'dismissed';
    actionId: Id<'moderationActions'>;
    actorId: Id<'profiles'>;
  },
  opts: WriterOpts = {},
): Promise<void> {
  const now = opts.now ?? Date.now();
  const task = await ctx.db.get(args.task._id);
  if (task === null) throw new ConvexError(NO_SUCH_TASK);
  if (task.kind !== 'pair' || task.pairedWaterBodyId === undefined) {
    throw new Error('corpusTasks: settlePair takes a pair task');
  }
  const decidedByThis = task.status === 'decided' && task.decisionActionId === args.actionId;
  if (!decidedByThis) await decideTask(ctx, { ...args, task }, { now });
  const ids = [task.waterBodyId, task.pairedWaterBodyId];
  for (const id of ids) {
    const body = await ctx.db.get(id);
    if (body === null) continue;
    const entry = {
      reason: PAIR_REASON,
      evidence: evidenceOf(PAIR_REASON, body),
      at: now,
      actionId: args.actionId,
    };
    await ctx.db.patch(id, {
      ...withReason(body.reviewReasons, PAIR_REASON, false),
      reviewSettled: [...(body.reviewSettled ?? []).filter((s) => s.reason !== PAIR_REASON), entry],
    });
  }
  await queueLibraryRefresh(ctx, ids, now);
  for (const id of ids) await syncBodyTasks(ctx, id, { now });
}

/** The bodies of a pair being decided in each transaction ({@link withPairSettling}). */
const PAIR_SETTLING = new WeakMap<object, Set<string>>();

/**
 * **Run a pair decision's domain write — the merge, or the two flags cleared — filing no solo
 * `duplicate-candidate` for either body** (B01-7b review). Between that write and {@link settlePair},
 * the pair has left while each body still carries the reason, so the syncs inside would file a solo
 * question for each, and `settlePair` would leave it at once: a task born and left in one
 * transaction, on every *Keep A*, *Keep B* and *Not duplicates*. Only filing is held off, and only
 * the reason's solo on these two bodies: every other body, task and leave is the writer's as ever,
 * and the settle's own sync after this runs outside it.
 */
export async function withPairSettling<T>(
  ctx: MutationCtx,
  ids: readonly Id<'waterBodies'>[],
  work: () => Promise<T>,
): Promise<T> {
  const outer = PAIR_SETTLING.get(ctx);
  PAIR_SETTLING.set(ctx, new Set([...(outer ?? []), ...ids]));
  try {
    return await work();
  } finally {
    if (outer !== undefined) PAIR_SETTLING.set(ctx, outer);
    else PAIR_SETTLING.delete(ctx);
  }
}

/** The undo running in each transaction (its row), while its inverse runs. */
const REOPENING = new WeakMap<object, Id<'moderationActions'>>();
/** The rows whose tasks an undo in this transaction reopened. */
const REOPENED = new WeakMap<object, Set<string>>();

/**
 * **Run an undo's inverse so that a sync re-filing a task `actionId` decided reopens that task
 * instead of filing a twin** (B01-7b, GR7) — the undo engine wraps every handler in it, so an
 * unmerge's or a re-flag's sync adopts the decided task, and the reopen after it answers
 * `'reopened'`. Adopting drops every settle carrying `actionId` on the task's body and its paired
 * body and puts their reasons back. A nested call joins the outer one for its duration.
 */
export async function withReopening<T>(
  ctx: MutationCtx,
  actionId: Id<'moderationActions'>,
  work: () => Promise<T>,
): Promise<T> {
  const outer = REOPENING.get(ctx);
  REOPENING.set(ctx, actionId);
  try {
    return await work();
  } finally {
    if (outer !== undefined) REOPENING.set(ctx, outer);
    else REOPENING.delete(ctx);
  }
}

/**
 * Inside {@link withReopening}: the task on `key` that the undo's row decided, reopened with `fields`
 * in place of a new one. `false` (nothing written) outside an undo, or when that row decided none.
 */
async function adoptDecided(
  ctx: MutationCtx,
  key: string,
  fields: TaskFields,
  now: number,
): Promise<boolean> {
  const actionId = REOPENING.get(ctx);
  if (actionId === undefined) return false;
  const decided = await ctx.db
    .query('corpusTasks')
    .withIndex('by_decision_action', (q) => q.eq('decisionActionId', actionId))
    .take(BODY_OPEN_SCAN);
  const task = decided.find((t) => t.key === key && t.status === 'decided');
  if (task === undefined) return false;
  await reopenDecided(ctx, task, actionId, fields, now);
  return true;
}

/**
 * The one reopen: every `reviewSettled` entry carrying `actionId` on the task's body and its paired
 * body dropped, each reason back on `reviewReasons`, and the task open again with `fields` (or its
 * fields re-derived) and its counts moved back. Recorded, so the engine's `reopenTask` answers
 * `'reopened'`.
 */
async function reopenDecided(
  ctx: MutationCtx,
  task: Doc<'corpusTasks'>,
  actionId: Id<'moderationActions'>,
  fields: TaskFields | null,
  now: number,
): Promise<void> {
  const ids = [task.waterBodyId, ...(task.pairedWaterBodyId ? [task.pairedWaterBodyId] : [])];
  const bodies: Doc<'waterBodies'>[] = [];
  for (const id of ids) {
    const body = await ctx.db.get(id);
    if (body === null) continue;
    const carrying = (body.reviewSettled ?? []).filter((s) => s.actionId === actionId);
    if (carrying.length === 0) {
      bodies.push(body);
      continue;
    }
    const settled = (body.reviewSettled ?? []).filter((s) => s.actionId !== actionId);
    let reasons = body.reviewReasons;
    for (const entry of carrying) reasons = withReason(reasons, entry.reason, true).reviewReasons;
    const patch = {
      reviewReasons: reasons,
      reviewReason: primaryReviewReason(reasons ?? []),
      reviewSettled: settled.length > 0 ? settled : undefined,
    };
    await ctx.db.patch(id, patch);
    bodies.push({ ...body, ...patch });
  }
  // The library's row reads `reviewReason` (its *intake* facet), and the undo's own audit row may
  // have refreshed it before this patch: queued, so the row follows the reason back onto the body.
  await queueLibraryRefresh(ctx, ids, now);
  const derived =
    fields ??
    (task.kind === 'pair'
      ? pairFields(bodies)
      : taskFieldsOf(reasonOfTask(task), task.waterBodyId, bodies[0] as Doc<'waterBodies'>));
  const reopened = {
    status: 'open' as const,
    ...derived,
    decidedAt: undefined,
    decidedByUserId: undefined,
    decision: undefined,
    decisionActionId: undefined,
    refreshedAt: now,
  };
  await ctx.db.patch(task._id, reopened);
  await moveCounts(ctx, task, { ...task, ...reopened });
  const rows = REOPENED.get(ctx) ?? new Set<string>();
  rows.add(actionId);
  REOPENED.set(ctx, rows);
}

function pairFields(bodies: Doc<'waterBodies'>[]): TaskFields {
  const [a, b] = bodies;
  if (a === undefined || b === undefined)
    throw new Error('corpusTasks: a pair reopens on two bodies');
  const { facet, rankKey, searchText } = pairFieldsOf(a, b);
  return { facet, rankKey, searchText };
}
