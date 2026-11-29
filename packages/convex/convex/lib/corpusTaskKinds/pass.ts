/**
 * **The pass kinds' rule and write** (B01-7d, GR35–GR37): what a `pattern` or `candidate` task should
 * stand as, read from its subject, and the one place a pass task's row and its pass's counts move after
 * the opening. Two callers, one engine: `lib/corpusPass.ts`' `syncPassTask` (every hook and the drift
 * repair) and `lib/corpusTasks.ts`' `reopenTask` pass branch (an undo's reopen, GR7's one engine).
 *
 * It imports nothing from `lib/corpusTasks.ts` at runtime — the writer imports this module (its
 * reopen's pass branch), so the writer's count move is handed in ({@link PassWriter}), as the pair
 * kind's module hands its rules back (`pairs.ts`).
 *
 * **What a pass task is.** Which tasks a pass holds is fixed at its opening (GR35): nothing here files
 * one. Each task's state is derived from its subject by core's `passTaskState` — open while the
 * pattern or pin waits, decided as the subject says (promoted, suppressed) or as the task itself says
 * (*left hidden*), left `gone` once the subject went — and its `waterBodyId` follows the subject's
 * lake (a body merge re-homes it). Only the **current** pass's tasks move: the newest pass row, never
 * an `ended` one. A task that left `ended` (D328) is frozen as its pass ended.
 *
 * **The pass row's counts move with its tasks** (GR32): `total` (tasks owed: open or decided) and
 * `decided`, by the sum of one call's moves, written once; an open pass whose decisions reach its
 * total is `done` (who decided last, `doneByUserId`), and any task reopening sets a done pass `open`
 * again (fork 13). A `computing` pass (mid-opening) moves its counts and never its state. Nothing here
 * says anything about the ice (D3): a state is a decision about the record.
 */

import {
  type PassSubjectFacts,
  type PassTaskKind,
  type PassTaskState,
  passTaskState,
  SCOPE_ALL,
} from '@skating/core';
import type { Doc, Id } from '../../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../../_generated/server';
import { goneBecause } from './pairs';

/** The writer's count move (`lib/corpusTasks.ts`' `moveCounts`), handed in: no import back. */
export type PassWriter = {
  moveCounts: (
    ctx: MutationCtx,
    before: Pick<Doc<'corpusTasks'>, 'status' | 'facet' | 'lane'> | null,
    after: Pick<Doc<'corpusTasks'>, 'status' | 'facet' | 'lane'> | null,
  ) => Promise<void>;
};

/** How a call to the engine was made: its clock, and the person and row when a decision moved it. */
export type PassApplyOpts = {
  now: number;
  actionId?: Id<'moderationActions'>;
  actorId?: Id<'profiles'>;
  /**
   * The task's own decision taken back (an undo of *Leave hidden*, a *Reopen*): a task left hidden by
   * this row — or by any row, with `'any'` — reads as not left hidden.
   */
  dropOwn?: Id<'moderationActions'> | 'any';
  /** The task's own decision made (*Leave hidden*): the pin, still waiting, is left hidden. */
  leaveHidden?: boolean;
};

/** What one call moved. */
export type PassApplyOutcome = { refreshed: number; left: number; reopened: number };

// ── The pass ─────────────────────────────────────────────────────────────────────────────────────────

/** The season's pass row, or `null`. */
export async function passOfSeason(
  ctx: QueryCtx,
  season: number,
): Promise<Doc<'corpusPasses'> | null> {
  return ctx.db
    .query('corpusPasses')
    .withIndex('by_season', (q) => q.eq('season', season))
    .first();
}

/**
 * **The current pass**: the newest pass row, unless it ended — the only pass whose tasks move (GR35).
 * A newer pass ends every unfinished one before it (D328), so the newest is never `ended` unless it
 * was itself ended by hand; then no pass is current.
 */
export async function currentPassOf(ctx: QueryCtx): Promise<Doc<'corpusPasses'> | null> {
  const newest = await ctx.db.query('corpusPasses').withIndex('by_season').order('desc').first();
  return newest === null || newest.state === 'ended' ? null : newest;
}

// ── The subject ──────────────────────────────────────────────────────────────────────────────────────

/** Whether each lake is live (neither merged away, removed nor deleted), read once a call. */
export class BodyStandings {
  private readonly live = new Map<string, Promise<boolean>>();
  constructor(private readonly ctx: QueryCtx) {}
  /** Whether the lake stands. A lake's document weighs up to a mebibyte: each is read once. */
  isLive(id: Id<'waterBodies'>): Promise<boolean> {
    let found = this.live.get(id);
    if (found === undefined) {
      found = this.ctx.db.get(id).then((body) => body !== null && goneBecause(body) === null);
      this.live.set(id, found);
    }
    return found;
  }
}

/**
 * A pass task's subject as stored: its facts for `passTaskState`, its lake (`null`: gone) and its
 * sub-area's name (the task's search words carry it).
 */
export type PassSubject = {
  facts: PassSubjectFacts | null;
  waterBodyId: Id<'waterBodies'> | null;
  subAreaName?: string;
};

/** The lake's library row (one small row; never the lake, which weighs up to a mebibyte). */
export async function libraryRowOf(
  ctx: QueryCtx,
  waterBodyId: Id<'waterBodies'>,
): Promise<Doc<'bodyLibraryRows'> | null> {
  return ctx.db
    .query('bodyLibraryRows')
    .withIndex('by_body', (q) => q.eq('waterBodyId', waterBodyId).eq('scope', SCOPE_ALL))
    .first();
}

/** A pass task's search text: its lake's (the library's: names, aliases, ids) and its sub-area. */
export function passSearchText(
  lib: Doc<'bodyLibraryRows'> | null,
  subAreaName: string | undefined,
): string {
  return [lib?.searchText ?? '', subAreaName ?? ''].join(' ').trim();
}

/** The pattern row a `pattern` task names, or `null`. */
export async function patternOf(
  ctx: QueryCtx,
  subjectId: string,
): Promise<Doc<'hazardRecurrence'> | null> {
  const id = ctx.db.normalizeId('hazardRecurrence', subjectId);
  return id === null ? null : ctx.db.get(id);
}

/** The pin a `candidate` task names, or `null`. */
export async function pinOf(ctx: QueryCtx, subjectId: string): Promise<Doc<'hazards'> | null> {
  const id = ctx.db.normalizeId('hazards', subjectId);
  return id === null ? null : ctx.db.get(id);
}

/** Each request's pattern and pin reads, once (a read path's rung and its row read the same row). */
const READS = new WeakMap<object, Map<string, Promise<unknown>>>();

function once<T>(ctx: QueryCtx, key: string, read: () => Promise<T>): Promise<T> {
  let reads = READS.get(ctx);
  if (reads === undefined) {
    reads = new Map();
    READS.set(ctx, reads);
  }
  let found = reads.get(key) as Promise<T> | undefined;
  if (found === undefined) {
    found = read();
    reads.set(key, found);
  }
  return found;
}

/**
 * **A pattern row, read once a request** — for the read path only (the lanes' rungs and rows): a
 * Recurrence page asks each pattern's rung and builds its row from the same row, and a pattern can
 * weigh a lake's 2,000 member ids. A write reads with {@link patternOf}, never this: a row it patched
 * would read stale here.
 */
export function patternOfOnce(ctx: QueryCtx, subjectId: string) {
  return once(ctx, `pattern:${subjectId}`, () => patternOf(ctx, subjectId));
}

/** A pin, read once a request — the read path's, as {@link patternOfOnce}. */
export function pinOfOnce(ctx: QueryCtx, subjectId: string) {
  return once(ctx, `pin:${subjectId}`, () => pinOf(ctx, subjectId));
}

/** The facts `passTaskState` reads of a pattern row. */
export function patternFacts(row: Doc<'hazardRecurrence'>, bodyLive: boolean): PassSubjectFacts {
  return {
    kind: 'pattern',
    suppressed: row.suppressedAt !== undefined,
    promoted: row.promotedToFeatureId !== undefined,
    stale: row.staleSince !== undefined,
    bodyLive,
  };
}

/** The facts `passTaskState` reads of a pin. */
export function pinFacts(hazard: Doc<'hazards'>, bodyLive: boolean): PassSubjectFacts {
  return {
    kind: 'candidate',
    visible: hazard.moderationStatus === 'visible',
    mergedAway: hazard.mergedIntoHazardId !== undefined,
    promoted: hazard.promotedToFeatureId !== undefined,
    bodyLive,
  };
}

/** A pass task's subject, read: the pattern or pin and its lake's standing. */
export async function passSubjectOf(
  ctx: QueryCtx,
  kind: PassTaskKind,
  subjectId: string,
  standings: BodyStandings,
): Promise<PassSubject> {
  if (kind === 'pattern') {
    const row = await patternOf(ctx, subjectId);
    if (row === null) return { facts: null, waterBodyId: null };
    return {
      facts: patternFacts(row, await standings.isLive(row.waterBodyId)),
      waterBodyId: row.waterBodyId,
      ...(row.subAreaName !== undefined ? { subAreaName: row.subAreaName } : {}),
    };
  }
  const hazard = await pinOf(ctx, subjectId);
  if (hazard === null) return { facts: null, waterBodyId: null };
  return {
    facts: pinFacts(hazard, await standings.isLive(hazard.waterBodyId)),
    waterBodyId: hazard.waterBodyId,
    ...(hazard.subAreaName !== undefined ? { subAreaName: hazard.subAreaName } : {}),
  };
}

/** Whether a task stands as left hidden, unless its own decision is being taken back. */
function leftHiddenOf(task: Doc<'corpusTasks'>, opts: PassApplyOpts): boolean {
  if (opts.leaveHidden === true) return true;
  if (task.status !== 'decided' || task.decision !== 'left_hidden') return false;
  return !(opts.dropOwn === 'any' || opts.dropOwn === task.decisionActionId);
}

/** The state a pass task should stand in, from its subject (core's rule). */
export function wantedState(
  task: Doc<'corpusTasks'>,
  subject: PassSubject,
  opts: PassApplyOpts,
): PassTaskState {
  return passTaskState(subject.facts, {
    kind: task.kind as PassTaskKind,
    leftHidden: leftHiddenOf(task, opts),
  });
}

/**
 * The task's own *Leave hidden* as its record says it stands: the newest of its own rows
 * (`leave_hidden`, `reopen_corpus_task` — the only verbs that target a task), when that is a
 * `leave_hidden`. A task's status can't carry it while something else decides the pin (its pattern's
 * promotion links it, GR37) or while the pin is away (hidden, merged), so the record does.
 */
async function ownLeftHiddenRow(
  ctx: QueryCtx,
  taskId: Id<'corpusTasks'>,
): Promise<Doc<'moderationActions'> | null> {
  const rows = await ctx.db
    .query('moderationActions')
    .withIndex('by_target', (q) => q.eq('targetType', 'corpusTask').eq('targetId', taskId))
    .order('desc')
    .take(OWN_ROWS_READ);
  const own = rows.find((r) => r.action === 'leave_hidden' || r.action === 'reopen_corpus_task');
  return own?.action === 'leave_hidden' ? own : null;
}

/** A task's newest rows read for its own decision: only *Leave hidden* and *Reopen* target a task. */
const OWN_ROWS_READ = 4;

/**
 * **The state a pass task should stand in, and who stands behind it** (B01-7d review: an undo
 * reverses only its own). As {@link wantedState}, except that a candidate coming back to `open` from
 * another state — its pin unlinked by an undone pattern promotion, shown again after a hide — asks its
 * record whether it was left hidden, and stands so with that row and person: a promotion and its undo
 * (or a hide and a show) leave a pin's earlier *Leave hidden* as they found it. Reads one range only on
 * that transition; a task already open, left hidden or ended reads nothing.
 */
export async function wantedDecision(
  ctx: QueryCtx,
  task: Doc<'corpusTasks'>,
  subject: PassSubject,
  opts: PassApplyOpts,
): Promise<{ state: PassTaskState; opts: PassApplyOpts }> {
  const state = wantedState(task, subject, opts);
  if (
    state.status !== 'open' ||
    task.kind !== 'candidate' ||
    task.status === 'open' ||
    (task.status === 'left' && task.leftBecause === 'ended') ||
    opts.dropOwn === 'any'
  ) {
    return { state, opts };
  }
  const own = await ownLeftHiddenRow(ctx, task._id);
  if (own === null || own._id === opts.dropOwn) return { state, opts };
  return {
    state: { status: 'decided', decision: 'left_hidden' },
    opts: {
      now: opts.now,
      actionId: own._id,
      ...(own.actorId !== undefined ? { actorId: own.actorId } : {}),
    },
  };
}

// ── The write ────────────────────────────────────────────────────────────────────────────────────────

/** Whether a task in `status` is owed (counted in `total`): open or decided, never one that left. */
const owed = (status: Doc<'corpusTasks'>['status']) => status !== 'left';

/**
 * The patch that brings `task` to `state` on `home` (its subject's lake), or `null` when it stands so
 * already. A decision keeps its row and decider while it holds (a sync after it changes nothing); a
 * transition stamps who and which row moved it, when given. A task that left `ended` is frozen.
 */
export function passTaskPatch(
  task: Doc<'corpusTasks'>,
  state: PassTaskState,
  home: Id<'waterBodies'> | null,
  opts: PassApplyOpts,
): Partial<Doc<'corpusTasks'>> | null {
  if (task.status === 'left' && task.leftBecause === 'ended') return null;
  const rehome = home !== null && home !== task.waterBodyId ? { waterBodyId: home } : {};
  const same =
    (state.status === 'open' && task.status === 'open') ||
    (state.status === 'decided' &&
      task.status === 'decided' &&
      task.decision === state.decision &&
      // A task left hidden again by a new row (an undo of a reopen) records that row.
      !(opts.leaveHidden === true && opts.actionId !== undefined)) ||
    (state.status === 'left' && task.status === 'left' && task.leftBecause === state.because);
  if (same) return 'waterBodyId' in rehome ? { ...rehome, refreshedAt: opts.now } : null;
  const cleared = {
    decidedAt: undefined,
    decidedByUserId: undefined,
    decision: undefined,
    decisionActionId: undefined,
    leftAt: undefined,
    leftBecause: undefined,
  };
  const base = { ...cleared, ...rehome, refreshedAt: opts.now };
  if (state.status === 'open') return { ...base, status: 'open' };
  if (state.status === 'left') {
    return { ...base, status: 'left', leftAt: opts.now, leftBecause: state.because };
  }
  return {
    ...base,
    status: 'decided',
    decision: state.decision,
    decidedAt: opts.now,
    decidedByUserId: opts.actorId,
    decisionActionId: opts.actionId,
  };
}

/**
 * **The whole write a task's sync would make, or `null`** — {@link passTaskPatch}, and the task's
 * search words when they no longer name its lake and sub-area as they stand (a pin moved to another
 * lake by a merge: a search by the survivor's name finds it). A task that left keeps its words (no
 * search reads it). `libs` caches the library rows a call reads.
 */
export async function passTaskWrite(
  ctx: QueryCtx,
  task: Doc<'corpusTasks'>,
  subject: PassSubject,
  wanted: { state: PassTaskState; opts: PassApplyOpts },
  libs: Map<string, Promise<Doc<'bodyLibraryRows'> | null>>,
): Promise<Partial<Doc<'corpusTasks'>> | null> {
  const patch = passTaskPatch(task, wanted.state, subject.waterBodyId, wanted.opts);
  const after = patch === null ? task : { ...task, ...patch };
  if (after.status === 'left' || subject.facts === null) return patch;
  let lib = libs.get(after.waterBodyId);
  if (lib === undefined) {
    lib = libraryRowOf(ctx, after.waterBodyId);
    libs.set(after.waterBodyId, lib);
  }
  const text = passSearchText(await lib, subject.subAreaName);
  if (text === (task.searchText ?? '')) return patch;
  return { ...(patch ?? { refreshedAt: wanted.opts.now }), searchText: text };
}

/**
 * **The engine** (GR35): each task re-derived from its subject and written, the pass row's counts
 * moved once by the sum. Twins on one key (drift) — every row but the first filed leaves `gone`.
 * Every task must be `pass`'s (the caller read them by its season's keys, or checked their season).
 */
export async function applyPassTasks(
  ctx: MutationCtx,
  pass: Doc<'corpusPasses'>,
  tasks: readonly Doc<'corpusTasks'>[],
  writer: PassWriter,
  opts: PassApplyOpts,
): Promise<PassApplyOutcome> {
  const standings = new BodyStandings(ctx);
  const libs = new Map<string, Promise<Doc<'bodyLibraryRows'> | null>>();
  const outcome: PassApplyOutcome = { refreshed: 0, left: 0, reopened: 0 };
  let total = 0;
  let decided = 0;
  let finished = false;
  const held = new Set<string>();
  const ordered = [...tasks].sort((a, b) => a._creationTime - b._creationTime);
  for (const task of ordered) {
    if (task.season !== pass.season) {
      throw new Error(`corpusPass: a ${task.season} task is not the ${pass.season} pass’s`);
    }
    const twin = held.has(task.key);
    held.add(task.key);
    const subject = twin
      ? { facts: null, waterBodyId: null }
      : await passSubjectOf(ctx, task.kind as PassTaskKind, task.subjectId, standings);
    const wanted = await wantedDecision(ctx, task, subject, opts);
    const patch = await passTaskWrite(ctx, task, subject, wanted, libs);
    if (patch === null) continue;
    const after = { ...task, ...patch } as Doc<'corpusTasks'>;
    await ctx.db.patch(task._id, patch);
    await writer.moveCounts(ctx, task, after);
    total += Number(owed(after.status)) - Number(owed(task.status));
    decided += Number(after.status === 'decided') - Number(task.status === 'decided');
    if (after.status === 'left' && task.status !== 'left') outcome.left++;
    else outcome.refreshed++;
    if (after.status === 'open' && task.status !== 'open') outcome.reopened++;
    if (after.status === 'decided' && task.status !== 'decided' && opts.actorId !== undefined) {
      finished = true;
    }
  }
  if (total !== 0 || decided !== 0) {
    await movePassCounts(ctx, pass._id, total, decided, {
      now: opts.now,
      ...(finished && opts.actorId !== undefined ? { finisher: opts.actorId } : {}),
    });
  }
  return outcome;
}

/**
 * **The pass row's counts moved** (GR32) — `total` and `decided` by the deltas, in the caller's
 * transaction — and its state with them: an `open` or `done` pass is `done` once `decided` reaches
 * `total` (`doneAt`, and `doneByUserId` when a person's decision did it) and `open` otherwise (fork
 * 13: any reopening). A `computing` pass moves its counts only; its opening's last page sets its state.
 */
export async function movePassCounts(
  ctx: MutationCtx,
  passId: Id<'corpusPasses'>,
  dTotal: number,
  dDecided: number,
  opts: { now: number; finisher?: Id<'profiles'> },
): Promise<void> {
  const pass = await ctx.db.get(passId);
  if (pass === null) return;
  const total = pass.total + dTotal;
  const decided = pass.decided + dDecided;
  if (pass.state !== 'open' && pass.state !== 'done') {
    await ctx.db.patch(passId, { total, decided });
    return;
  }
  if (decided >= total) {
    await ctx.db.patch(passId, {
      total,
      decided,
      state: 'done',
      ...(pass.state === 'done'
        ? {}
        : { doneAt: opts.now, doneByUserId: opts.finisher ?? undefined }),
    });
    return;
  }
  await ctx.db.patch(passId, {
    total,
    decided,
    state: 'open',
    doneAt: undefined,
    doneByUserId: undefined,
  });
}
