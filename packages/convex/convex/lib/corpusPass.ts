/**
 * **The Pre-Season Pass's tasks** (B01-7d): the opening's filing of one subject, `syncPassTask` — the
 * only writer of a pass task after the opening (GR35) — and what the reads ask of the pass: a pass
 * task by its subject's ref (`pattern:<id>`, `hazard:<id>`), and the season's pass as `lanes` serves
 * it to the sidebar and the Overview (GR38).
 *
 * **Body syncs never touch a pass task** (GR35, GR18's rule): `lib/corpusTasks.ts`' `BODY_TASK_KINDS`
 * leaves `pattern` and `candidate` out, so a body's sync never reads, files, refreshes or leaves one,
 * and `leaveBodyTasks` (a merge, a removal) leaves them for this module's sync to re-home or leave.
 *
 * **Eager where a person decides, the repair where moderation moves a pin** (GR36): every writer of a
 * pattern's `suppressedAt` / `promotedToFeatureId`, of a pin's `promotedToFeatureId`, the recompute's
 * delete of a row, and a body merge's and unmerge's moves call the sync here (`corpusTaskWriters`
 * holds them); a pin hidden, withdrawn, erased or auto-merged mid-pass is caught by the drift repair's
 * pass lap, and the lane's `can` refuses its decisions at once (the rung reads the subject).
 *
 * The rule and the write are `lib/corpusTaskKinds/pass.ts`' (the writer's reopen shares them); this
 * module imports `lib/corpusTasks.ts` (the count move and the insert), so that module can't import it
 * back (`importCycles.test.ts`). Nothing here says or implies anything about the ice (D3).
 */

import {
  type ChainLiveness,
  chainLiveness,
  isPassTaskKind,
  type PassTaskKind,
  type PassVisibility,
  passTaskKey,
  passVisibility,
  promotionPriority,
  rolloverWindow,
  SCOPE_ALL,
  type Season,
  seasonStartMs,
} from '@skating/core';
import { internal } from '../_generated/api';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import {
  applyPassTasks,
  BodyStandings,
  currentPassOf,
  type PassApplyOpts,
  passOfSeason,
  passSubjectOf,
  passTaskPatch,
  wantedState,
} from './corpusTaskKinds/pass';
import {
  BODY_OPEN_SCAN,
  corpusTaskBatch,
  insertTask,
  moveCounts,
  type SyncOutcome,
  type WriterOpts,
} from './corpusTasks';

export { currentPassOf, passOfSeason } from './corpusTaskKinds/pass';

/** One subject the opening may file: a pattern (Recurrence) or a last-winter pin (Promotion). */
export type OpeningSubject =
  | { kind: 'pattern'; row: Doc<'hazardRecurrence'> }
  | { kind: 'candidate'; hazard: Doc<'hazards'> };

/**
 * A pattern's last-winter pins the opening looks up as candidates (GR37), at most: the board's *Also a
 * candidate* needs one, and each costs an index range — fifty patterns a page, each holding up to a
 * lake's 2,000 pins, would pass a transaction's 4,096 ranges. A pattern holding more last-winter pins
 * than this links the first ones its members list (named in the phase doc).
 */
export const LINK_SCAN = 25;

/** The lake's library row (one small row; never the lake, which weighs up to a mebibyte). */
async function libraryRowOf(
  ctx: QueryCtx,
  waterBodyId: Id<'waterBodies'>,
): Promise<Doc<'bodyLibraryRows'> | null> {
  return ctx.db
    .query('bodyLibraryRows')
    .withIndex('by_body', (q) => q.eq('waterBodyId', waterBodyId).eq('scope', SCOPE_ALL))
    .first();
}

/** A pass task's search text: its lake's (the library's: names, aliases, ids) and its sub-area. */
function passSearchText(lib: Doc<'bodyLibraryRows'> | null, subAreaName: string | undefined) {
  return [lib?.searchText ?? '', subAreaName ?? ''].join(' ').trim();
}

/** Whether a pin was first reported in the winter before `season` (the pass's candidates' winter). */
export function inLastWinter(at: number, season: Season): boolean {
  return at >= seasonStartMs(season - 1) && at < seasonStartMs(season);
}

/** A pass task of `kind` on `subjectId` in `season`, any status (the key holds one row per season). */
async function passTasksByKey(
  ctx: QueryCtx,
  kind: PassTaskKind,
  season: Season,
  subjectId: string,
): Promise<Doc<'corpusTasks'>[]> {
  return ctx.db
    .query('corpusTasks')
    .withIndex('by_key', (q) => q.eq('key', passTaskKey(kind, season, subjectId)))
    .take(BODY_OPEN_SCAN);
}

/**
 * **The opening's filing of one subject** (GR34, GR37): its task by its key (`by_key`, any status),
 * so a resumed or doubled page files nothing twice — `'exists'` for a task already there, `'skipped'`
 * for a subject on a lake the library has removed or rejected (the lake is never read: a page spans
 * many lakes, each up to a mebibyte). It **does not move the pass row's counts**: the opening tallies
 * what it answers and writes the row once per page, in the page's own transaction.
 *
 * The opening files last winter's pins **before** the patterns (B01-7d), so a pattern filed here finds
 * its candidates by key: each such task records the pattern holding its pin (`linkedSubjectId`, *Also
 * a pattern*), and the pattern's task its first candidate (*Also a candidate*) — a snapshot, as every
 * pass task's membership is.
 */
export async function fileOpening(
  ctx: MutationCtx,
  pass: Doc<'corpusPasses'>,
  subject: OpeningSubject,
): Promise<'filed' | 'exists' | 'skipped'> {
  const now = Date.now();
  const id = subject.kind === 'pattern' ? subject.row._id : subject.hazard._id;
  if ((await passTasksByKey(ctx, subject.kind, pass.season, id)).length > 0) return 'exists';
  const waterBodyId =
    subject.kind === 'pattern' ? subject.row.waterBodyId : subject.hazard.waterBodyId;
  const lib = await libraryRowOf(ctx, waterBodyId);
  if (lib !== null && (lib.standing === 'removed' || lib.standing === 'rejected')) return 'skipped';
  const common = {
    key: passTaskKey(subject.kind, pass.season, id),
    kind: subject.kind,
    status: 'open' as const,
    filedAt: now,
    refreshedAt: now,
    waterBodyId,
    subjectId: id as string,
    season: pass.season,
  };
  if (subject.kind === 'candidate') {
    await insertTask(ctx, {
      ...common,
      lane: 'promotion',
      facet: '',
      // The pass's own ranking (`rankPromotionCandidates`' rule): higher first, so smaller keys first.
      rankKey: -promotionPriority(subject.hazard),
      searchText: passSearchText(lib, subject.hazard.subAreaName),
    });
    return 'filed';
  }
  const row = subject.row;
  const linked = await linkCandidates(ctx, pass.season, row);
  await insertTask(ctx, {
    ...common,
    lane: 'recurrence',
    facet: 'twoOrMore',
    rankKey: row.priority ? -row.priority : 0,
    searchText: passSearchText(lib, row.subAreaName),
    ...(linked !== null ? { linkedSubjectId: linked } : {}),
  });
  return 'filed';
}

/**
 * The pattern's last-winter pins that are this pass's candidates (at most {@link LINK_SCAN} looked
 * up), each candidate task marked with the pattern; the first one's id, or `null` with none. A pin's
 * winter is read from `memberReportedAt` (GR41) where the row has it, so no pin is read.
 */
async function linkCandidates(
  ctx: MutationCtx,
  season: Season,
  row: Doc<'hazardRecurrence'>,
): Promise<string | null> {
  const dates = row.memberReportedAt;
  const lastWinter = row.memberHazardIds.filter((_, i) => {
    const at = dates?.[i];
    return at === undefined || inLastWinter(at, season);
  });
  let first: string | null = null;
  for (const hazardId of lastWinter.slice(0, LINK_SCAN)) {
    const [task] = await passTasksByKey(ctx, 'candidate', season, hazardId);
    if (task === undefined) continue;
    first ??= hazardId;
    if (task.linkedSubjectId !== row._id) {
      await ctx.db.patch(task._id, { linkedSubjectId: row._id as string });
    }
  }
  return first;
}

/** The writer's count move, handed to the engine (it can't import the writer back). */
const WRITER = { moveCounts };

/** Options a sync takes: the clock, and the person and row when a person's decision moved the subject. */
export type PassSyncOpts = WriterOpts & {
  actionId?: Id<'moderationActions'>;
  actorId?: Id<'profiles'>;
};

/**
 * **The only writer of a pass task after the opening** (GR35): re-derive the task of `kind` on
 * `subjectId` from its subject (core's `passTaskState`) — open, decided as the subject says (with
 * `actionId` and `actorId` when a person's decision moved it), or left `gone` — and move the pass
 * row's `total`, `decided` and state in the same transaction (`done` when `decided` reaches `total`;
 * `open` again on any reopening, fork 13). It syncs **only the current pass**: an older pass is
 * frozen as it ended. A subject that moved lakes re-homes its task (`waterBodyId`). A subject the
 * opening filed no task for (a pattern seen later, a pin of another winter) has none, and gets none.
 */
export async function syncPassTask(
  ctx: MutationCtx,
  kind: PassTaskKind,
  subjectId: string,
  opts: PassSyncOpts = {},
): Promise<SyncOutcome> {
  return syncPassTasks(ctx, kind, [subjectId], opts);
}

/**
 * {@link syncPassTask} over many subjects of one kind, as one batch: each count row and the pass row
 * written once, each lake's standing read once — a pattern's promotion deciding its pins (GR37), a
 * merge re-homing a lake's tasks.
 */
export async function syncPassTasks(
  ctx: MutationCtx,
  kind: PassTaskKind,
  subjectIds: readonly string[],
  opts: PassSyncOpts = {},
): Promise<SyncOutcome> {
  const pass = await currentPassOf(ctx);
  if (pass === null || subjectIds.length === 0) return { filed: 0, refreshed: 0, left: 0 };
  const tasks: Doc<'corpusTasks'>[] = [];
  for (const id of new Set(subjectIds)) {
    tasks.push(...(await passTasksByKey(ctx, kind, pass.season, id)));
  }
  return syncPassTaskRows(ctx, pass, tasks, opts);
}

/** The engine over task rows already read (each the current pass's), as one batch. */
async function syncPassTaskRows(
  ctx: MutationCtx,
  pass: Doc<'corpusPasses'>,
  tasks: readonly Doc<'corpusTasks'>[],
  opts: PassSyncOpts & Pick<PassApplyOpts, 'dropOwn' | 'leaveHidden'>,
): Promise<SyncOutcome> {
  if (tasks.length === 0) return { filed: 0, refreshed: 0, left: 0 };
  const outcome = await corpusTaskBatch(ctx, () =>
    applyPassTasks(ctx, pass, tasks, WRITER, {
      now: opts.now ?? Date.now(),
      ...(opts.actionId !== undefined ? { actionId: opts.actionId } : {}),
      ...(opts.actorId !== undefined ? { actorId: opts.actorId } : {}),
      ...(opts.dropOwn !== undefined ? { dropOwn: opts.dropOwn } : {}),
      ...(opts.leaveHidden !== undefined ? { leaveHidden: opts.leaveHidden } : {}),
    }),
  );
  return { filed: 0, refreshed: outcome.refreshed, left: outcome.left };
}

/**
 * **One pass task re-synced from its row** — the decisions' (`convex/corpusPass.ts`: *Leave hidden*
 * made with `leaveHidden`, taken back with `dropOwn`) and the drift repair's. Nothing for a task of
 * another season than the current pass's: an older pass is frozen.
 */
export async function syncPassTaskRow(
  ctx: MutationCtx,
  task: Doc<'corpusTasks'>,
  opts: PassSyncOpts & Pick<PassApplyOpts, 'dropOwn' | 'leaveHidden'> = {},
): Promise<SyncOutcome> {
  const pass = await currentPassOf(ctx);
  if (pass === null || task.season !== pass.season) return { filed: 0, refreshed: 0, left: 0 };
  return syncPassTaskRows(ctx, pass, [task], opts);
}

/**
 * **Whether a pass task stands as its subject says** (the drift repair's dry run, GR36): `true` when
 * its sync would write — a pin hidden, withdrawn, erased or auto-merged, a lake removed, unhooked
 * since — or when it is still open on a pass that ended (its leaving job, D328, died before it). A
 * task of another season than the current pass's otherwise never drifts: it is frozen.
 */
export async function passTaskDrifts(ctx: QueryCtx, task: Doc<'corpusTasks'>): Promise<boolean> {
  if (!isPassTaskKind(task.kind) || task.season === undefined) return false;
  // An ended pass's task still open: its leaving job died before it (D328) — the repair leaves it.
  if (task.status === 'open' && (await passOfSeason(ctx, task.season))?.state === 'ended')
    return true;
  const pass = await currentPassOf(ctx);
  if (pass === null || task.season !== pass.season) return false;
  const subject = await passSubjectOf(ctx, task.kind, task.subjectId, new BodyStandings(ctx));
  const opts = { now: Date.now() };
  return passTaskPatch(task, wantedState(task, subject, opts), subject.waterBodyId, opts) !== null;
}

/**
 * **A pattern and the pins it holds, re-synced** (GR37): its own task, and every current-pass
 * candidate task on its lake whose pin is one of its members — after a promotion (each decided
 * `promoted` with the same row, so its undo reopens them all) or a demote (S9's, each reopened). One
 * range for the lake's candidate tasks (open, and decided), never one per member: a pattern can hold
 * a lake's 2,000 pins.
 */
export async function syncPassTasksOfPattern(
  ctx: MutationCtx,
  row: Pick<Doc<'hazardRecurrence'>, '_id' | 'waterBodyId' | 'memberHazardIds'>,
  opts: PassSyncOpts = {},
): Promise<SyncOutcome> {
  const pass = await currentPassOf(ctx);
  if (pass === null) return { filed: 0, refreshed: 0, left: 0 };
  const members = new Set<string>(row.memberHazardIds);
  const own = await passTasksByKey(ctx, 'pattern', pass.season, row._id);
  const pins: Doc<'corpusTasks'>[] = [];
  for (const status of ['open', 'decided'] as const) {
    const onLake = await ctx.db
      .query('corpusTasks')
      .withIndex('by_body_kind_status', (q) =>
        q.eq('waterBodyId', row.waterBodyId).eq('kind', 'candidate').eq('status', status),
      )
      .order('desc')
      .take(PATTERN_PINS_SCAN);
    pins.push(...onLake.filter((t) => t.season === pass.season && members.has(t.subjectId)));
  }
  return syncPassTaskRows(ctx, pass, [...own, ...pins], opts);
}

/**
 * A lake's candidate tasks a pattern's sync reads in each status, newest first: a lake holds at most
 * `MAX_BODY_HAZARDS` (2,000) pins in a recompute's window, so a winter's candidates on it are fewer.
 */
export const PATTERN_PINS_SCAN = 2_000;

/**
 * **A body merge's and an unmerge's one call** (GR35, GR36): the lakes' current-pass tasks re-synced
 * in jobs of their own (`corpusPass.resyncLakes`, scheduled here, a page a run) — a pin that moved
 * lakes takes its task with it, a pattern on a lake merged away leaves `gone`, and one whose lake came
 * back (an unmerge) is asked again. Never inside the merge's own transaction: a lake can hold a
 * thousand pass tasks, and the merge is already a fan-out over every row its lakes hold. Until the job
 * runs (moments), the lane's `can` refuses a decision on a task whose lake is gone, at once.
 */
export async function schedulePassResync(
  ctx: MutationCtx,
  lakes: readonly Id<'waterBodies'>[],
): Promise<void> {
  if (lakes.length === 0) return;
  await ctx.scheduler.runAfter(0, internal.corpusPass.resyncLakes, {
    lakes: [...new Set(lakes)],
    phase: 0,
    cursor: null,
  });
}

/** Each lake's ranges a re-sync walks, in order: every kind, every status (a left task may return). */
export const RESYNC_RANGES = (['pattern', 'candidate'] as const).flatMap((kind) =>
  (['open', 'decided', 'left'] as const).map((status) => ({ kind, status })),
);

/** Tasks one re-sync page reads. */
export const RESYNC_PAGE = 200;

/**
 * One page of a lakes' re-sync (`corpusPass.resyncLakes`): the range `phase` names (a lake × kind ×
 * status), one `.paginate()`, each current-pass task on it re-derived. Answers where the walk goes
 * next, or `null` when every lake's every range is done.
 */
export async function resyncLakePage(
  ctx: MutationCtx,
  args: { lakes: readonly Id<'waterBodies'>[]; phase: number; cursor: string | null },
): Promise<{ phase: number; cursor: string | null } | null> {
  const lake = args.lakes[Math.floor(args.phase / RESYNC_RANGES.length)];
  const range = RESYNC_RANGES[args.phase % RESYNC_RANGES.length];
  if (lake === undefined || range === undefined) return null;
  const page = await ctx.db
    .query('corpusTasks')
    .withIndex('by_body_kind_status', (q) =>
      q.eq('waterBodyId', lake).eq('kind', range.kind).eq('status', range.status),
    )
    .paginate({ cursor: args.cursor, numItems: RESYNC_PAGE });
  const pass = await currentPassOf(ctx);
  if (pass !== null) {
    await syncPassTaskRows(
      ctx,
      pass,
      page.page.filter((t) => t.season === pass.season),
      {},
    );
  }
  if (!page.isDone) return { phase: args.phase, cursor: page.continueCursor };
  const next = args.phase + 1;
  return next < args.lakes.length * RESYNC_RANGES.length ? { phase: next, cursor: null } : null;
}

/**
 * **A pass task by its subject's ref** — `pattern:<recurrenceId>` (kind `pattern`) or
 * `hazard:<hazardId>` (kind `candidate`): the current pass's open task, else its decision; else the
 * newest decision of the last few passes (an audit row's link to last season's); never one that left.
 * `null` when the subject is in no pass (a pattern on Recurrence's read-only tabs has none:
 * `corpusTasks.item` then serves the pattern itself).
 */
export async function passTaskOfRef(
  ctx: QueryCtx,
  kind: PassTaskKind,
  subjectId: string,
): Promise<Doc<'corpusTasks'> | null> {
  const passes = await ctx.db
    .query('corpusPasses')
    .withIndex('by_season')
    .order('desc')
    .take(PASSES_A_REF_READS);
  for (const pass of passes) {
    const tasks = await passTasksByKey(ctx, kind, pass.season, subjectId);
    const found =
      tasks.find((t) => t.status === 'open') ?? tasks.find((t) => t.status === 'decided');
    if (found !== undefined) return found;
  }
  return null;
}

/** Passes a ref's lookup reads, newest first: this season's and the three before it. */
export const PASSES_A_REF_READS = 4;

/**
 * **The season's pass as `corpusTasks.lanes` serves it** (GR38): core's `passVisibility` over this
 * season's `corpusPasses` row, its run's liveness (`chainLiveness` over the `cronRuns` row its `runId`
 * names) and whether any pass exists — with the season, when its run finished computing, and how many
 * bodies the run stepped over (GR39). The web draws its words from the states (FQ5 (c): the collapsed
 * line's short forms, the long ones on the Overview and the line's accessible name).
 */
export type CorpusPassView = PassVisibility & {
  season: Season;
  /** When the run finished computing (`corpusPasses.computedAt`); `null` before, or with no row. */
  computedAt: number | null;
  /** Bodies the run stepped over (GR39): on Machinery and in the run's report. */
  skippedBodies: number;
};

/**
 * The season's pass for `lanes`, at `now`: three point reads (this season's row, any row, its run).
 * Never throws — every lane's counts ride on the same read.
 */
export async function passOfLanes(ctx: QueryCtx, now: number): Promise<CorpusPassView | null> {
  const { season } = rolloverWindow(now);
  const pass = await passOfSeason(ctx, season);
  const firstPassEver = pass === null && (await ctx.db.query('corpusPasses').first()) === null;
  const chain = pass === null ? null : await runLiveness(ctx, pass, now);
  return {
    ...passVisibility(pass, now, chain, firstPassEver),
    season,
    computedAt: pass?.computedAt ?? null,
    skippedBodies: pass?.skippedBodies ?? 0,
  };
}

/** The pass's run's liveness (core's `chainLiveness`), or `null` with none on record. */
async function runLiveness(
  ctx: QueryCtx,
  pass: Doc<'corpusPasses'>,
  now: number,
): Promise<ChainLiveness | null> {
  if (pass.runId === undefined) return null;
  const run = await ctx.db.get(pass.runId);
  return run?.chain === undefined ? null : chainLiveness(run.chain, now);
}
