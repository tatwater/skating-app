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
 * This module imports `lib/corpusTasks.ts` (the writer's counts and inserts), so that module can't
 * import it back (`importCycles.test.ts`): `reopenTask`'s pass branch is written there.
 *
 * PLACEHOLDER (S8, B01-7d): `fileOpening` is §4.13's counting stub; `syncPassTask` throws,
 * `passTaskOfRef` finds nothing and `passOfLanes` answers `null` until S8 writes them (§4.14). No pass
 * task is filed before then, so nothing reaches the writer.
 */

import type { PassTaskKind, PassVisibility, Season } from '@skating/core';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import type { SyncOutcome, WriterOpts } from './corpusTasks';

/** One subject the opening may file: a pattern (Recurrence) or a last-winter pin (Promotion). */
export type OpeningSubject =
  | { kind: 'pattern'; row: Doc<'hazardRecurrence'> }
  | { kind: 'candidate'; hazard: Doc<'hazards'> };

/**
 * **PLACEHOLDER** (B01-7d; S8's, until Z's seams land the `pattern` and `candidate` kinds): files no
 * task and answers `'filed'`, so the opening counts the subject into the pass's `total` — the opening
 * runs end to end, paged and resumable, before the kinds exist (`corpusPasses.test.ts` says so).
 *
 * The real one (S8's B01-7d §4.14) files the subject's task by its key (`by_key`), so a resumed or
 * doubled page files nothing twice, and answers `'exists'` for a task already there or `'skipped'`
 * for a subject it won't file. It **does not move the pass row's counts**: the opening tallies what
 * it answers and writes the row once per page, in the page's own transaction.
 */
export async function fileOpening(
  _ctx: MutationCtx,
  _pass: Doc<'corpusPasses'>,
  _subject: OpeningSubject,
): Promise<'filed' | 'exists' | 'skipped'> {
  return 'filed';
}

/**
 * **The only writer of a pass task after the opening** (GR35): re-derive the task of `kind` on
 * `subjectId` from its subject (core's `passTaskState`) — open, decided as the subject says (with
 * `actionId` and `actorId` when a person's decision moved it), or left `gone` — and move the pass
 * row's `total`, `decided` and state in the same transaction (`done` when `decided` reaches `total`;
 * `open` again on any reopening, fork 13). It syncs **only the current season's pass**: an older pass
 * is frozen as it ended. A subject that moved lakes re-homes its task (`waterBodyId`).
 *
 * PLACEHOLDER (S8, B01-7d): throws until S8 writes it; no pass task exists before then.
 */
export async function syncPassTask(
  _ctx: MutationCtx,
  _kind: PassTaskKind,
  _subjectId: string,
  _opts?: WriterOpts & { actionId?: Id<'moderationActions'>; actorId?: Id<'profiles'> },
): Promise<SyncOutcome> {
  throw new Error('PLACEHOLDER (S8, B01-7d): syncPassTask is not written yet');
}

/**
 * **A pass task by its subject's ref** — `pattern:<recurrenceId>` (kind `pattern`) or
 * `hazard:<hazardId>` (kind `candidate`): the current season's open task, else its latest decision,
 * never one that left; `null` when the subject is in no pass (a pattern on Recurrence's read-only
 * tabs has none: `corpusTasks.item` then serves the pattern itself). `lane`, when given, must be the
 * kind's.
 *
 * PLACEHOLDER (S8, B01-7d): finds nothing until S8 writes it (no pass task exists before then), so a
 * link reads *No such task*, never an error.
 */
export async function passTaskOfRef(
  _ctx: QueryCtx,
  _kind: PassTaskKind,
  _subjectId: string,
): Promise<Doc<'corpusTasks'> | null> {
  return null;
}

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
 * The season's pass for `lanes`, at `now`. PLACEHOLDER (S8, B01-7d): answers `null` (the sidebar and
 * the Overview draw no pass, as before 7d) until S8 writes it; never throws, since every lane's
 * counts ride on the same read.
 */
export async function passOfLanes(_ctx: QueryCtx, _now: number): Promise<CorpusPassView | null> {
  return null;
}
