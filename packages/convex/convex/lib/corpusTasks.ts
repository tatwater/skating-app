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
 * **A re-fit task is one chord bay under re-fit review** (B01-7c, D324, GR17): keyed
 * `refit:<subAreaId>`, filed under the bay's lake with the bay as `subjectId`, and **filed, refreshed,
 * re-homed and left by the bay's own sync alone** ({@link syncSubAreaTask}, GR18). A body's sync reads
 * only its own kinds (`by_body_kind_status`, GR19), so it never sees a re-fit: a lake's rename, settle
 * or campaign leaves its bays' questions where they stand, and its merge leaves them for the bay's sync
 * to re-home onto the survivor. **No task row is ever in the Place names lane** (GR23): the schema's
 * `CORPUS_TASK_ROW_LANES` refuses one, and {@link FILED_TASK_LANES} pins the lanes this writer files.
 *
 * **A pass task is a season's Pre-Season Pass's** (B01-7d, GR35): a `pattern` (Recurrence) or a
 * `candidate` (Promotion candidates), keyed `pattern:<season>:<id>` / `candidate:<season>:<id>`,
 * filed by the pass's opening and moved after it only by the pass's own sync (`lib/corpusPass.ts`'
 * `syncPassTask`). A body's sync owns neither kind ({@link BODY_TASK_KINDS}): it never reads, files,
 * refreshes or leaves one, and a merge's or removal's {@link leaveBodyTasks} leaves them for the
 * pass's sync to re-home or leave. **No task row is ever in Known features** (GR44): a known feature
 * is its own row in `bodyFeatures`, and the schema refuses a task in its lane.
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
  answersOrphanBay,
  CORPUS_NOT_RECORDED,
  CORPUS_REASON_LANE,
  CORPUS_TASK_FACETS,
  CORPUS_TASK_KINDS,
  type CorpusTaskDecision,
  type CorpusTaskKind,
  type CorpusTaskLane,
  type CorpusTaskLeftReason,
  type CorpusTaskRowLane,
  decidedBySentence,
  facetOf,
  isPassTaskKind,
  primaryReviewReason,
  REVIEW_REASONS,
  type RefitOutcome,
  type ReviewReason,
  refitFacetOf,
  refitOutcomeOf,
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
  PAIR_PARTNER_SCAN,
  type PairPlan,
  pairFieldsOf,
  pairKeyOf,
  pairStateOf,
  standsInPairs,
} from './corpusTaskKinds/pairs';
import { applyPassTasks, currentPassOf } from './corpusTaskKinds/pass';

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

/**
 * **The lanes this writer files tasks in**: its reasons' lanes, Duplicates' pairs, and Chord re-fits'
 * bays ({@link syncSubAreaTask}, B01-7c). Place names and Known features never — no task row carries
 * either (GR23, GR44), and the schema refuses one. Every insert asks {@link insertTask}.
 *
 * **Recurrence and Promotion candidates** (B01-7d): the pass's tasks, filed by its opening alone
 * (`lib/corpusPass.ts`' `fileOpening`) through {@link insertTask}, and moved after it by the pass's
 * own sync.
 */
export const FILED_TASK_LANES: readonly CorpusTaskRowLane[] = [
  ...new Set<CorpusTaskRowLane>([
    ...FILED_REASONS.map((r) => CORPUS_REASON_LANE[r]),
    'duplicates',
    'chordRefits',
    'recurrence',
    'promotion',
  ]),
];

/** A task filed in a lane this writer doesn't file in (a bug in the caller, never a person's doing). */
export function notFiledInLane(lane: CorpusTaskLane): string {
  if (lane === 'placeNames') return 'corpusTasks: a place name is its own row, never a task (GR23)';
  if (lane === 'knownFeatures') {
    return 'corpusTasks: a known feature is its own row, never a task (GR44)';
  }
  return `corpusTasks: the writer files no task in ${lane} yet`;
}

/**
 * **The one insert of a task row**: refused for a lane outside {@link FILED_TASK_LANES}. Exported for
 * the pass's opening (`lib/corpusPass.ts`' `fileOpening`, B01-7d), which files its tasks through it
 * once their lanes are filed here; every other insert is this module's.
 */
export async function insertTask(
  ctx: MutationCtx,
  filed: Omit<Doc<'corpusTasks'>, '_id' | '_creationTime'>,
): Promise<void> {
  if (!(FILED_TASK_LANES as readonly CorpusTaskLane[]).includes(filed.lane)) {
    throw new Error(notFiledInLane(filed.lane));
  }
  await ctx.db.insert('corpusTasks', filed);
  await moveCounts(ctx, null, filed);
}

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

/**
 * What a count row is moved by: a task, or — for Place names, which has no task rows (GR23) — a
 * place name standing in as one (`{ status: 'open', lane: 'placeNames', facet: '' }` while it is open).
 */
export type Counted = Pick<Doc<'corpusTasks'>, 'status' | 'facet'> & { lane: CorpusTaskLane };

/**
 * The count rows a task stands in: its lane and its tab while open; none once decided or left. A lane
 * with no tabs (Place names) has its lane's row alone.
 */
export function countKeysOf(task: Counted | null): string[] {
  if (task === null || task.status !== 'open') return [];
  if (CORPUS_TASK_FACETS[task.lane].length === 0) return [`open:${task.lane}`];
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

/**
 * Move the counts from what `before` stood in to what `after` does: now, or at the batch's end.
 * Exported for the one place-name writer (`lib/placeNameRows.ts`, B01-7c, GR26), which moves
 * `open:placeNames` with each status it writes; every task's counts move here, by this writer.
 */
export async function moveCounts(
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
 * The most open tasks a body's sync reads through each range. A body has at most one per reason
 * (five) and one per live pair (a group is at most six bodies); the rest is room for drift, which the
 * sync then leaves, and the repair finds past it. A lake's re-fits are never in these ranges (GR19).
 */
export const BODY_OPEN_SCAN = 16;

/**
 * **The kinds a body's sync owns** (B01-7c, GR18): it files, refreshes and leaves these, and reads
 * only these (GR19). A `refit` task is its bay's ({@link syncSubAreaTask}); a `pattern` or
 * `candidate` task is its pass's (B01-7d, GR35: `lib/corpusPass.ts`' `syncPassTask`) — a lake may
 * hold up to 1,000 patterns (`MAX_BODY_CLUSTERS`), and none of them is ever in the sync's ranges.
 */
export const BODY_TASK_KINDS = ['reason', 'pair'] as const satisfies readonly CorpusTaskKind[];

/** What one sync did to the body's tasks. */
export type SyncOutcome = { filed: number; refreshed: number; left: number };

/** Options every writer takes: the instant to stamp (tests and a batch's one clock). */
export type WriterOpts = { now?: number };

/**
 * **A body's open tasks of the kinds its sync owns** (B01-7c, GR19), through **both** indexes (B01-7b,
 * GR1): its own, one `eq` range per kind on `by_body_kind_status` (its reason tasks; the pairs it is
 * the lesser of), and the pairs it is the greater of (`by_paired_body_status`, which only a pair task
 * carries). A lake's re-fits are in none of these ranges, so however many of its bays are under
 * review, its intake tasks are read in full and never filed again as twins.
 */
async function openTasksOf(
  ctx: QueryCtx,
  waterBodyId: Id<'waterBodies'>,
): Promise<Doc<'corpusTasks'>[]> {
  const own: Doc<'corpusTasks'>[] = [];
  for (const kind of BODY_TASK_KINDS) {
    own.push(
      ...(await ctx.db
        .query('corpusTasks')
        .withIndex('by_body_kind_status', (q) =>
          q.eq('waterBodyId', waterBodyId).eq('kind', kind).eq('status', 'open'),
        )
        .take(BODY_OPEN_SCAN)),
    );
  }
  const paired = await ctx.db
    .query('corpusTasks')
    .withIndex('by_paired_body_status', (q) =>
      q.eq('pairedWaterBodyId', waterBodyId).eq('status', 'open'),
    )
    .take(BODY_OPEN_SCAN);
  return [...own, ...paired];
}

/**
 * **A body's tasks in `status`, every kind, each kind read apart** (B01-7c, GR19): one `eq` range per
 * kind on `by_body_kind_status`, and — unless `paired: false` — the pairs it is the greater of
 * (`by_paired_body_status`), at most `take` each — so a lake's many re-fits can't crowd its other
 * tasks out of a read by its id (the `body:` ref, a search by id). `order` is each range's, by filing.
 */
export async function bodyTasksOf(
  ctx: QueryCtx,
  waterBodyId: Id<'waterBodies'>,
  status: Doc<'corpusTasks'>['status'],
  opts: { order: 'asc' | 'desc'; take: number; paired?: false },
): Promise<Doc<'corpusTasks'>[]> {
  const out: Doc<'corpusTasks'>[] = [];
  for (const kind of CORPUS_TASK_KINDS) {
    out.push(
      ...(await ctx.db
        .query('corpusTasks')
        .withIndex('by_body_kind_status', (q) =>
          q.eq('waterBodyId', waterBodyId).eq('kind', kind).eq('status', status),
        )
        .order(opts.order)
        .take(opts.take)),
    );
  }
  if (opts.paired === false) return out;
  out.push(
    ...(await ctx.db
      .query('corpusTasks')
      .withIndex('by_paired_body_status', (q) =>
        q.eq('pairedWaterBodyId', waterBodyId).eq('status', status),
      )
      .order(opts.order)
      .take(opts.take)),
  );
  return out;
}

/** Whether a body's sync owns a task (GR18): a re-fit is its bay's, a pass task its pass's. */
function bodyOwns(task: Pick<Doc<'corpusTasks'>, 'kind'>): boolean {
  return (BODY_TASK_KINDS as readonly CorpusTaskKind[]).includes(task.kind);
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
    await insertTask(ctx, {
      key,
      kind: 'reason',
      lane: CORPUS_REASON_LANE[reason],
      ...fields,
      status: 'open',
      filedAt: now,
      waterBodyId,
      subjectId: waterBodyId as string,
      refreshedAt: now,
    });
  }
  for (const pair of plan.filePairs) {
    const fields = { facet: pair.facet, rankKey: pair.rankKey, searchText: pair.searchText };
    if (await adoptDecided(ctx, pair.key, fields, now)) continue;
    await insertTask(ctx, {
      key: pair.key,
      kind: 'pair',
      lane: 'duplicates',
      ...fields,
      status: 'open',
      filedAt: now,
      waterBodyId: pair.lo,
      pairedWaterBodyId: pair.hi,
      subjectId: pair.key,
      refreshedAt: now,
    });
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

/**
 * **A body keeps the pairs no task that left names.** A body coming back (restored, unmerged, its
 * review approved) finds a partner that lists it one-sidedly only through the pairs it left
 * (`leftPairTasksOf`): no index finds every body that lists another. A flag can stand with no such
 * task, and then the lister's own sync files nothing while its partner is away, and the partner's
 * return finds nothing:
 *
 * - a drawing matched a lake that went, or another drawing still in review, before its approval (a
 *   drawing in review files no pair, GR2);
 * - a merge was undone while the other body was removed: the flag came back, but the pair's task was
 *   decided, and can't reopen on a body that is gone;
 * - a campaign flagged a removed body, and the body it names went before it was restored.
 *
 * So each body `waterBodyId` lists that can't stand in a pair now ({@link standsInPairs}) and doesn't
 * list it back is written here as a task that already left: in no count, once per pair, and filed as
 * any other when that body is back. One that lists it back finds the pair by its own list. A pair whose decision stands has no flag, so it is never kept. **Call it
 * after the sync wherever a body comes to stand, or an undo puts its flags back.** No other moment
 * needs it: a pair live once leaves a task of its own when either body goes.
 */
export async function keepMissedPairs(
  ctx: MutationCtx,
  waterBodyId: Id<'waterBodies'>,
  opts: WriterOpts = {},
): Promise<void> {
  const now = opts.now ?? Date.now();
  const body = await ctx.db.get(waterBodyId);
  // A body away itself keeps them when it comes back.
  if (body === null || !standsInPairs(body)) return;
  for (const id of (body.duplicateCandidateIds ?? []).slice(0, PAIR_PARTNER_SCAN)) {
    if (id === waterBodyId) continue;
    const other = await ctx.db.get(id);
    // One standing is the sync's; one deleted never comes back.
    if (other === null || standsInPairs(other)) continue;
    if ((other.duplicateCandidateIds ?? []).includes(waterBodyId)) continue;
    const key = pairKeyOf(waterBodyId, id);
    const kept = await ctx.db
      .query('corpusTasks')
      .withIndex('by_key', (q) => q.eq('key', key).eq('status', 'left'))
      .first();
    if (kept !== null) continue;
    const [lo, hi] = waterBodyId < id ? [waterBodyId, id] : [id, waterBodyId];
    await insertTask(ctx, {
      key,
      kind: 'pair',
      lane: 'duplicates',
      ...pairFieldsOf(body, other),
      status: 'left',
      filedAt: now,
      leftAt: now,
      // As the sync leaves a pair: a drawing in review or rejected is here, so nothing took it away.
      leftBecause: goneBecause(other) ?? 'notAsserted',
      waterBodyId: lo,
      pairedWaterBodyId: hi,
      subjectId: key,
      refreshedAt: now,
    });
  }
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
 * reports exactly what its sync would fix. Empty when the body's tasks are what its facts say. It
 * plans `reason` and `pair` tasks only: a `refit` task is never its to file, refresh or leave (GR18).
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
    // A re-fit is its bay's (GR18). The reads above never return one; this says so where it matters.
    if (!bodyOwns(task)) continue;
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
 * Every open task the body's sync owns leaves, `because` — for a path that ends every question at
 * once (the body merged away, removed, deleted), before or after its own write. A pair the body is
 * either side of leaves with it, and the partner's tasks are synced (its solo question is asked
 * again). Called before the body's own write, the partner's sync still reads the body as live and
 * keeps the pair: the caller's sync after its write (or the drift repair) settles it.
 *
 * **Its bays' re-fits stay** (B01-7c, GR18): a merge moves each bay to the survivor and the bay's sync
 * re-homes its task there; a removal or deletion leaves it through the bay's sync too. **So do its pass
 * tasks** (B01-7d, GR35): a merge moves the patterns and pins (or recomputes them) and the pass's sync
 * re-homes or leaves each task.
 */
export async function leaveBodyTasks(
  ctx: MutationCtx,
  waterBodyId: Id<'waterBodies'>,
  because: CorpusTaskLeftReason,
  opts: WriterOpts = {},
): Promise<void> {
  const partners = new Set<Id<'waterBodies'>>();
  for (const task of await openTasksOf(ctx, waterBodyId)) {
    if (!bodyOwns(task)) continue;
    await leaveTask(ctx, task, because, opts);
    for (const id of [task.waterBodyId, task.pairedWaterBodyId]) {
      if (task.kind === 'pair' && id !== undefined && id !== waterBodyId) partners.add(id);
    }
  }
  // Each partner's solo question comes back without the pair (B01-7b).
  for (const id of partners) await syncBodyTasks(ctx, id, { ...opts, cascade: false });
}

// ── A bay's re-fit (B01-7c, D324) ────────────────────────────────────────────────────────────────────────

/** A bay's re-fit task's key: one open task per bay under review (GR17). */
export function refitTaskKeyOf(subAreaId: Id<'waterBodySubAreas'>): string {
  return `refit:${subAreaId}`;
}

/** The fields of a bay its re-fit task is read from — a caller hands the bay as it just wrote it. */
export type TaskSubArea = Pick<
  Doc<'waterBodySubAreas'>,
  '_id' | 'waterBodyId' | 'searchText' | 'removedAt' | 'mouthReview' | 'mouthStale'
>;

/** The fields of a bay's lake its re-fit task's liveness is read from (never its outline). */
export type TaskLake = Partial<
  Pick<Doc<'waterBodies'>, 'mergedIntoId' | 'dedupStatus' | 'removedAt'>
>;

/**
 * **The bay's side row while it stands for the bay's review** (GR20): the newest row of the bay, read
 * only while it is unanswered (`settledAt` absent), of the review the bay carries now, and derived
 * against the lake the bay is on — a row from an earlier review, one a settle or redraw answered, or
 * one a merge wrote against the survivor's shore before its unmerge put the bay back (whose re-fit
 * would lie outside this lake, D10) is not this review's.
 */
export async function currentRefitRow(
  ctx: QueryCtx,
  subArea: Pick<Doc<'waterBodySubAreas'>, '_id' | 'waterBodyId' | 'mouthReview' | 'mouthStale'>,
): Promise<Doc<'subAreaRefits'> | null> {
  const outcome = refitOutcomeOf(subArea);
  if (outcome === null) return null;
  const row = await ctx.db
    .query('subAreaRefits')
    .withIndex('by_sub_area', (q) => q.eq('subAreaId', subArea._id))
    .first();
  return row !== null && refitRowStands(row, subArea, outcome) ? row : null;
}

/** Whether an open review's side row is this review's: unanswered, of its outcome, on its lake. */
export function refitRowStands(
  row: Pick<Doc<'subAreaRefits'>, 'settledAt' | 'outcome' | 'waterBodyId'>,
  subArea: Pick<Doc<'waterBodySubAreas'>, 'waterBodyId'>,
  outcome: RefitOutcome,
): boolean {
  return (
    row.settledAt === undefined &&
    row.outcome === outcome &&
    row.waterBodyId === subArea.waterBodyId
  );
}

/**
 * The fields a re-fit task takes from its bay: its tab (`refitFacetOf` the review), its rank (the
 * review's age, oldest first: when its side row says it was raised, else `fallbackRank`), and its
 * search text — the bay's own names, so a lake's rename never touches its bays' tasks (GR18).
 */
export function refitFieldsOf(
  subArea: TaskSubArea,
  outcome: RefitOutcome,
  row: Pick<Doc<'subAreaRefits'>, 'at'> | null,
  fallbackRank: number,
): TaskFields {
  return {
    facet: refitFacetOf(outcome),
    rankKey: row?.at ?? fallbackRank,
    // The bay's own (`subAreaSearchText`: its name and spellings), kept by its rename.
    searchText: subArea.searchText,
  };
}

/** What a bay's sync would write: the tasks to leave, the one to refresh or re-home, the one to file. */
export type SubAreaTaskPlan = {
  leave: { task: Doc<'corpusTasks'>; because: CorpusTaskLeftReason }[];
  refresh: { task: Doc<'corpusTasks'>; fields: TaskFields; waterBodyId: Id<'waterBodies'> } | null;
  file: {
    fields: Omit<TaskFields, 'rankKey'> & { rankKey: number | null };
    waterBodyId: Id<'waterBodies'>;
  } | null;
};

/** Why a bay asks nothing because it, or its lake, went: `null` while both stand. */
function subAreaGoneBecause(
  subArea: Pick<TaskSubArea, 'removedAt'> | null,
  lake: TaskLake | null,
): Exclude<CorpusTaskLeftReason, 'notAsserted'> | null {
  if (subArea === null) return 'deleted';
  if (subArea.removedAt !== undefined) return 'removed';
  return goneBecause(lake);
}

/**
 * **What {@link syncSubAreaTask} would write, read only** — the one rule, so the repair's dry run
 * reports what the sync would fix. A bay asks while it and its lake are live and it carries a review
 * or a stale mouth; its one open task is filed under its lake, refreshed when its tab, rank or search
 * text moved, and re-homed (`waterBodyId`) when a merge moved the bay. Every other open task on its key
 * leaves — `deleted` / `removed` / `merged` with the bay or its lake, else `notAsserted`.
 */
export async function planSubAreaTask(
  ctx: QueryCtx,
  subAreaId: Id<'waterBodySubAreas'>,
  opts: { subArea?: TaskSubArea | null; lake?: TaskLake | null } = {},
): Promise<SubAreaTaskPlan> {
  const subArea = opts.subArea !== undefined ? opts.subArea : await ctx.db.get(subAreaId);
  const outcome = subArea === null ? null : refitOutcomeOf(subArea);
  // The lake is read only when it decides anything — a live bay under review — and never when the
  // caller handed its standing: a lake's document carries its outline, up to a mebibyte.
  const lake =
    subArea === null || subArea.removedAt !== undefined || outcome === null
      ? {}
      : opts.lake !== undefined
        ? opts.lake
        : await ctx.db.get(subArea.waterBodyId);
  const gone = subAreaGoneBecause(subArea, lake);
  const asks = gone === null && outcome !== null && subArea !== null;
  const open = await ctx.db
    .query('corpusTasks')
    .withIndex('by_key', (q) => q.eq('key', refitTaskKeyOf(subAreaId)).eq('status', 'open'))
    .take(BODY_OPEN_SCAN);
  const plan: SubAreaTaskPlan = { leave: [], refresh: null, file: null };
  if (!asks) {
    for (const task of open) plan.leave.push({ task, because: gone ?? 'notAsserted' });
    return plan;
  }
  const row = await currentRefitRow(ctx, subArea);
  const [held, ...twins] = open;
  for (const task of twins) plan.leave.push({ task, because: 'notAsserted' });
  if (held === undefined) {
    const fields = refitFieldsOf(subArea, outcome, row, 0);
    plan.file = {
      fields: { ...fields, rankKey: row === null ? null : fields.rankKey },
      waterBodyId: subArea.waterBodyId,
    };
    return plan;
  }
  const fields = refitFieldsOf(subArea, outcome, row, held.rankKey);
  if (!sameFields(held, fields) || held.waterBodyId !== subArea.waterBodyId) {
    plan.refresh = { task: held, fields, waterBodyId: subArea.waterBodyId };
  }
  return plan;
}

/**
 * **File, refresh, re-home or leave the bay's re-fit task from its stored review** (B01-7c, GR17,
 * GR18) — the only writer of a `refit` task ({@link planSubAreaTask}'s rule). Idempotent: a second
 * call with nothing changed writes nothing. Inside {@link withReopening}, the task this undo's row
 * decided is reopened rather than filed again (GR7). `opts.subArea` is the bay as the caller just
 * wrote it (`null`: deleted) and `opts.lake` its lake's standing, so the sync reads neither again —
 * never the lake's outline, which can weigh a mebibyte.
 */
export async function syncSubAreaTask(
  ctx: MutationCtx,
  subAreaId: Id<'waterBodySubAreas'>,
  opts: WriterOpts & {
    subArea?: TaskSubArea | null;
    lake?: TaskLake | null;
  } = {},
): Promise<SyncOutcome> {
  const now = opts.now ?? Date.now();
  const plan = await planSubAreaTask(ctx, subAreaId, opts);
  for (const { task, because } of plan.leave) await leaveTask(ctx, task, because, { now });
  if (plan.refresh !== null) {
    const { task, fields, waterBodyId } = plan.refresh;
    await ctx.db.patch(task._id, { ...fields, waterBodyId, refreshedAt: now });
    await moveCounts(ctx, task, { ...task, ...fields });
  }
  if (plan.file !== null) {
    const key = refitTaskKeyOf(subAreaId);
    const fields = { ...plan.file.fields, rankKey: plan.file.fields.rankKey ?? now };
    const { waterBodyId } = plan.file;
    // A review with no side row has no age of its own: a new task ranks from now, but a decided one
    // the undo reopens keeps the rank it had — as the engine's own reopen does (`reopenTask`).
    if (!(await adoptDecided(ctx, key, plan.file.fields, now, { waterBodyId }))) {
      await insertTask(ctx, {
        key,
        kind: 'refit',
        lane: 'chordRefits',
        ...fields,
        status: 'open',
        filedAt: now,
        waterBodyId,
        subjectId: subAreaId as string,
        refreshedAt: now,
      });
    }
  }
  return {
    filed: plan.file === null ? 0 : 1,
    refreshed: plan.refresh === null ? 0 : 1,
    left: plan.leave.length,
  };
}

/**
 * **The bay's re-fit task an answer decides** (GR22, GR24): its open task, else the one this very
 * transaction left — a mouth save's own sync (`rederiveSubArea`) leaves the question it answers
 * before the save's audit row exists, and {@link decideTask} turns a task left here into the decided
 * one. `null` when the bay had none.
 */
export async function refitTaskToDecide(
  ctx: QueryCtx,
  subAreaId: Id<'waterBodySubAreas'>,
): Promise<Doc<'corpusTasks'> | null> {
  const open = await openRefitTaskOf(ctx, subAreaId);
  if (open !== null) return open;
  const leftHere = LEFT_HERE.get(ctx);
  if (leftHere === undefined) return null;
  const left = await ctx.db
    .query('corpusTasks')
    .withIndex('by_key', (q) => q.eq('key', refitTaskKeyOf(subAreaId)).eq('status', 'left'))
    .order('desc')
    .take(BODY_OPEN_SCAN);
  return left.find((t) => leftHere.has(t._id)) ?? null;
}

/** The bay's open re-fit task, if it has one (GR24: a redraw decides it). */
export async function openRefitTaskOf(
  ctx: QueryCtx,
  subAreaId: Id<'waterBodySubAreas'>,
): Promise<Doc<'corpusTasks'> | null> {
  return ctx.db
    .query('corpusTasks')
    .withIndex('by_key', (q) => q.eq('key', refitTaskKeyOf(subAreaId)).eq('status', 'open'))
    .first();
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
  // B01-7d's (GR35, D328; words invented, for the copy pass).
  gone: 'What this asked about has changed or left the record, so there is nothing to decide.',
  ended: 'This pass ended when the next season’s pass opened.',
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
  return decidedBySentence(by.displayName, task.lane, task.decision);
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
 * evidence (D306: the import holds the settle while the evidence stands) and, for a *Keep*, the
 * spelling or class kept (`keptName`, `keptClass`: the import leaves it while the settle holds), the task decided with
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
    // Its twin for a class Keep, which writes no moderator's class (`honorSettled`'s `keptClass`).
    ...(args.decision === 'kept' && reason === 'class-conflict' ? { keptClass: body.type } : {}),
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
 * `'reopened'`. **A re-fit** (B01-7c) reopens while its bay asks again (the inverse put its review
 * back), on the bay's lake as it stands, with nothing written on the lake. **A pass task** (B01-7d,
 * GR37) re-syncs every task carrying `actionId` — a pattern's promotion decided its member candidates
 * with the same row — through {@link reopenPassTasks}.
 */
export async function reopenTask(
  ctx: MutationCtx,
  actionId: Id<'moderationActions'>,
  opts: WriterOpts = {},
): Promise<'reopened' | 'overtaken' | 'none'> {
  const now = opts.now ?? Date.now();
  if (REOPENED.get(ctx)?.has(actionId)) return 'reopened';
  const carrying = await ctx.db
    .query('corpusTasks')
    .withIndex('by_decision_action', (q) => q.eq('decisionActionId', actionId))
    .take(REASON_REOPEN_SCAN);
  const task = carrying[0];
  if (task === undefined) return 'none';
  if (isPassTaskKind(task.kind)) {
    return task.status === 'decided' ? reopenPassTasks(ctx, actionId, { now }) : 'overtaken';
  }
  // One reclass can decide two of a body's questions (Co39): its class conflict, and the orphan
  // bay it answered by moving the class off bay. Each reopens by its own rule.
  // Each is asked before any reopens: the first reopen drops every settle the row wrote on the body.
  if (task.kind === 'reason') {
    const ready: Doc<'corpusTasks'>[] = [];
    for (const t of carrying) {
      if (t.kind === 'reason' && (await reasonReopenable(ctx, t, actionId))) ready.push(t);
    }
    for (const t of ready) await reopenDecided(ctx, t, actionId, null, now);
    return ready.length > 0 ? 'reopened' : 'overtaken';
  }
  if (task.status !== 'decided') return 'overtaken';
  const twin = await ctx.db
    .query('corpusTasks')
    .withIndex('by_key', (q) => q.eq('key', task.key).eq('status', 'open'))
    .first();
  if (twin !== null) return 'overtaken';
  if (task.kind === 'refit') {
    // A re-fit reopens while its bay asks again — the undo's inverse put its review back — on the
    // bay's lake as it stands (B01-7c). Its sync inside the inverse usually adopted it already.
    const subAreaId = ctx.db.normalizeId('waterBodySubAreas', task.subjectId);
    const plan = subAreaId === null ? null : await planSubAreaTask(ctx, subAreaId);
    if (plan === null || plan.file === null) return 'overtaken';
    const { fields, waterBodyId } = plan.file;
    await reopenDecided(
      ctx,
      task,
      actionId,
      { ...fields, rankKey: fields.rankKey ?? task.rankKey },
      now,
      {
        waterBodyId,
      },
    );
    return 'reopened';
  }
  if (task.kind === 'pair') {
    const lo = await ctx.db.get(task.waterBodyId);
    const hi = task.pairedWaterBodyId ? await ctx.db.get(task.pairedWaterBodyId) : null;
    const pair = lo === null ? null : livePairPlan(lo, hi);
    if (pair === null || pair.key !== task.key) return 'overtaken';
    const { facet, rankKey, searchText } = pair;
    await reopenDecided(ctx, task, actionId, { facet, rankKey, searchText }, now);
    return 'reopened';
  }
  return 'overtaken';
}

/**
 * The most tasks one audit row decided that its undo reopens by the reason rule: a reclass decides
 * at most its body's class conflict and its orphan bay (Co39); the rest of the scan is slack.
 */
export const REASON_REOPEN_SCAN = 8;

/**
 * **Whether a reason task `actionId` decided can reopen** ({@link reopenTask}'s reason branch, read
 * only): `false` when something moved it since — the task isn't decided any more, another task on
 * its key is open, the body is gone, or its settle entry isn't this decision's.
 */
async function reasonReopenable(
  ctx: QueryCtx,
  task: Doc<'corpusTasks'>,
  actionId: Id<'moderationActions'>,
): Promise<boolean> {
  if (task.status !== 'decided') return false;
  const twin = await ctx.db
    .query('corpusTasks')
    .withIndex('by_key', (q) => q.eq('key', task.key).eq('status', 'open'))
    .first();
  if (twin !== null) return false;
  const body = await ctx.db.get(task.waterBodyId);
  if (body === null || goneBecause(body) !== null) return false;
  const reason = reasonOfTask(task);
  const entry = (body.reviewSettled ?? []).find((s) => s.reason === reason);
  if (entry?.actionId !== actionId) return false;
  // A solo duplicate question whose body has a live pair since is held by the pair now.
  if (reason === 'duplicate-candidate') {
    const pairs = await pairStateOf(
      ctx,
      body._id,
      body,
      await openPairTasksOf(ctx, body._id),
      await leftPairTasksOf(ctx, body._id),
    );
    if (pairs.live.length > 0) return false;
  }
  return true;
}

/**
 * **A reclass off bay answers the body's orphan-bay question** (Co39): a class set to one that answers
 * it (core's `ORPHAN_BAY_ANSWERS`, what *Not a bay* offers — never bay, never unclassified) (by the
 * Body console, a Class conflicts decision, *Not a bay*, or an undo — every path is
 * `setClassImpl`) settles the body's open `bay-without-parent` task with the reclass's own audit row,
 * decided by whoever made it — `reclassed` from the lane's own *Not a bay*, `reclassed_elsewhere`
 * from anywhere else, as a Body console redraw decides a re-fit `redrawn` (GR24). The reason comes
 * off the body and is settled on its outline (D306), so the next campaign holds it while the outline
 * stands; the reclass's undo reopens the task ({@link reopenTask}). The import never calls it: a
 * campaign's class comes with its own reasons, so a body it reclasses off bay is asked or left by
 * that campaign, never decided in a person's name (Review 11 rule 7). One indexed read; a class set
 * that doesn't answer it asks it again if a reclass had settled it ({@link reaskOrphanOnReclass}).
 */
export async function settleOrphanOnReclass(
  ctx: MutationCtx,
  args: {
    waterBodyId: Id<'waterBodies'>;
    /** The class the reclass set. */
    to: Doc<'waterBodies'>['type'];
    actionId: Id<'moderationActions'>;
    actorId: Id<'profiles'>;
    decision: 'reclassed' | 'reclassed_elsewhere';
  },
): Promise<boolean> {
  const key = taskKeyOf('bay-without-parent', args.waterBodyId);
  if (!answersOrphanBay(args.to)) return reaskOrphanOnReclass(ctx, args.waterBodyId, key);
  const task = await ctx.db
    .query('corpusTasks')
    .withIndex('by_key', (q) => q.eq('key', key).eq('status', 'open'))
    .first();
  if (task === null) return false;
  const { actionId, actorId, decision } = args;
  await settleReason(ctx, { task, decision, actionId, actorId });
  return true;
}

/**
 * **A reclass back to bay (or to unclassified) asks the orphan question again** (Co39): the settle a
 * reclass wrote — its entry still on the body, its task decided `reclassed` or `reclassed_elsewhere`
 * by that entry's row — is taken back: the entry off, the reason on, the task open. Without it a
 * fresh reclass back (not an undo) would leave a parentless bay the outline's settle holds through
 * every campaign (D306). Only that reason's entry moves: a row that also settled the body's class
 * conflict leaves it settled. A fold's or any other decision is never taken back here.
 */
async function reaskOrphanOnReclass(
  ctx: MutationCtx,
  waterBodyId: Id<'waterBodies'>,
  key: string,
): Promise<boolean> {
  const body = await ctx.db.get(waterBodyId);
  const entry = body?.reviewSettled?.find((s) => s.reason === 'bay-without-parent');
  if (body === null || entry === undefined) return false;
  const task = (
    await ctx.db
      .query('corpusTasks')
      .withIndex('by_decision_action', (q) => q.eq('decisionActionId', entry.actionId))
      .take(REASON_REOPEN_SCAN)
  ).find(
    (t) =>
      t.key === key &&
      t.status === 'decided' &&
      (t.decision === 'reclassed' || t.decision === 'reclassed_elsewhere'),
  );
  if (task === undefined) return false;
  const twin = await ctx.db
    .query('corpusTasks')
    .withIndex('by_key', (q) => q.eq('key', key).eq('status', 'open'))
    .first();
  if (twin !== null) return false;
  const settled = (body.reviewSettled ?? []).filter((s) => s !== entry);
  const patch = {
    ...withReason(body.reviewReasons, 'bay-without-parent', true),
    reviewSettled: settled.length > 0 ? settled : undefined,
  };
  await ctx.db.patch(waterBodyId, patch);
  const now = Date.now();
  await queueLibraryRefresh(ctx, [waterBodyId], now);
  await openRow(
    ctx,
    task,
    taskFieldsOf('bay-without-parent', waterBodyId, { ...body, ...patch }),
    now,
  );
  return true;
}

/**
 * **The pass branch of {@link reopenTask}** (B01-7d, GR37, GR7's one engine): every task carrying
 * `actionId` re-derived from its subject (`lib/corpusTaskKinds/pass.ts`, the rule `syncPassTask`
 * asks) — the undo's inverse has put the subject back (unsuppressed, the feature demoted), and a task
 * the row left hidden has that decision taken back — so each reopens by the same rule that decided it,
 * and the pass reopens with it (fork 13). A pattern's promotion decided its pins' tasks with the same
 * row, so one undo reopens them all (a feature's pins with their backlinks, B01-7d). Only the current pass's tasks move: an older pass is frozen as it
 * ended. `'reopened'` when any task is open again; `'overtaken'` when none could be (the subject still
 * decided, or gone; the pass ended). Written here, not in `lib/corpusPass.ts`, which imports this
 * module (`importCycles.test.ts`).
 */
async function reopenPassTasks(
  ctx: MutationCtx,
  actionId: Id<'moderationActions'>,
  opts: WriterOpts,
): Promise<'reopened' | 'overtaken' | 'none'> {
  const carrying = await ctx.db
    .query('corpusTasks')
    .withIndex('by_decision_action', (q) => q.eq('decisionActionId', actionId))
    .take(PASS_REOPEN_SCAN);
  if (carrying.length === 0) return 'none';
  const pass = await currentPassOf(ctx);
  // A known feature's decision (B01-7d): its pins' tasks reopen with their backlinks — the inverse's
  // own sync for the pin it came from, its members' job (`featureMembers.ts`) for the rest — so only
  // its pattern's task is re-derived here, never a pattern's 2,000 pins in the undo's transaction.
  const pinsFollow = (await ctx.db.get(actionId))?.targetType === 'bodyFeature';
  const mine = carrying.filter(
    (t) =>
      isPassTaskKind(t.kind) &&
      pass !== null &&
      t.season === pass.season &&
      !(pinsFollow && t.kind === 'candidate'),
  );
  if (pass === null || mine.length === 0) return 'overtaken';
  const batch = openTaskBatch(ctx);
  const outcome = await applyPassTasks(
    ctx,
    pass,
    mine,
    { moveCounts },
    { now: opts.now ?? Date.now(), dropOwn: actionId },
  );
  await batch.close();
  if (outcome.reopened === 0) return 'overtaken';
  const rows = REOPENED.get(ctx) ?? new Set<string>();
  rows.add(actionId);
  REOPENED.set(ctx, rows);
  return 'reopened';
}

/**
 * The tasks one row's undo re-syncs at most: a pattern's promotion decides its own task and each of
 * its last-winter pins' — at most `MAX_BODY_HAZARDS` (2,000) pins a pattern holds.
 */
export const PASS_REOPEN_SCAN = 2_048;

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
  /** `rankKey: null` keeps the decided task's own rank. */
  fields: Omit<TaskFields, 'rankKey'> & { rankKey: number | null },
  now: number,
  /** A re-fit's lake, as the bay stands now (a merge may have moved it since the decision). */
  home?: { waterBodyId: Id<'waterBodies'> },
): Promise<boolean> {
  const actionId = REOPENING.get(ctx);
  if (actionId === undefined) return false;
  const decided = await ctx.db
    .query('corpusTasks')
    .withIndex('by_decision_action', (q) => q.eq('decisionActionId', actionId))
    .take(BODY_OPEN_SCAN);
  const task = decided.find((t) => t.key === key && t.status === 'decided');
  if (task === undefined) return false;
  await reopenDecided(
    ctx,
    task,
    actionId,
    { ...fields, rankKey: fields.rankKey ?? task.rankKey },
    now,
    home,
  );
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
  home?: { waterBodyId: Id<'waterBodies'> },
): Promise<void> {
  if (task.kind === 'refit') {
    // A re-fit's settle writes nothing on its lake (B01-7c): the task alone reopens, on the bay's lake.
    if (fields === null) throw new Error('corpusTasks: a re-fit reopens with its bay’s fields');
    await reopenRow(ctx, task, actionId, fields, now, home);
    return;
  }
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
  await reopenRow(ctx, task, actionId, derived, now);
}

/** The task row open again with `fields` (on `home`'s lake, for a re-fit), its counts moved back. */
async function reopenRow(
  ctx: MutationCtx,
  task: Doc<'corpusTasks'>,
  actionId: Id<'moderationActions'>,
  fields: TaskFields,
  now: number,
  home?: { waterBodyId: Id<'waterBodies'> },
): Promise<void> {
  await openRow(ctx, task, fields, now, home);
  const rows = REOPENED.get(ctx) ?? new Set<string>();
  rows.add(actionId);
  REOPENED.set(ctx, rows);
}

/** The task row open again with `fields`, its counts moved back — no undo's bookkeeping. */
async function openRow(
  ctx: MutationCtx,
  task: Doc<'corpusTasks'>,
  fields: TaskFields,
  now: number,
  home?: { waterBodyId: Id<'waterBodies'> },
): Promise<void> {
  const reopened = {
    status: 'open' as const,
    ...fields,
    ...(home !== undefined ? { waterBodyId: home.waterBodyId } : {}),
    decidedAt: undefined,
    decidedByUserId: undefined,
    decision: undefined,
    decisionActionId: undefined,
    refreshedAt: now,
  };
  await ctx.db.patch(task._id, reopened);
  await moveCounts(ctx, task, { ...task, ...reopened });
}

function pairFields(bodies: Doc<'waterBodies'>[]): TaskFields {
  const [a, b] = bodies;
  if (a === undefined || b === undefined)
    throw new Error('corpusTasks: a pair reopens on two bodies');
  const { facet, rankKey, searchText } = pairFieldsOf(a, b);
  return { facet, rankKey, searchText };
}
