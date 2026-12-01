import type { api } from '@skating/convex/api';
import { type CorpusTaskLane, featureRef, patternRef, placeNameRef } from '@skating/core';
import type { FunctionArgs, FunctionReturnType } from 'convex/server';

/**
 * **The Corpus tasks' reads and writes, as the page holds them** — derived from the published
 * functions (`packages/convex/convex/corpusTasks.ts` and `corpusWrites.ts`, a contract), so the page
 * can't drift from what the server returns. Every Corpus task file (the frame's and each handler's)
 * reads its server shapes from here, never from the server's own modules.
 */

/** `corpusTasks.lanes`: each task lane's open count and its facets', `pending`. */
export type CorpusLanesView = FunctionReturnType<typeof api.corpusTasks.lanes>;
/** One lane's figures. */
export type CorpusLaneFigures = CorpusLanesView['lanes'][CorpusTaskLane];
/**
 * The season's Pre-Season Pass as `lanes` serves it (B01-7d, GR38): core's `PassVisibility` — `hidden`;
 * `dressed` with its state, counts and alarm; `collapsed` with its state, `at` and what it left open —
 * and the season, `computedAt`, `skippedBodies`. The web draws each state's words (FQ5 (c)).
 */
export type CorpusPassView = NonNullable<CorpusLanesView['pass']>;

/** `corpusTasks.listPage`: one page of the chain. */
export type CorpusListPage = FunctionReturnType<typeof api.corpusTasks.listPage>;
/** What one page of the chain is asked. */
export type CorpusListArgs = FunctionArgs<typeof api.corpusTasks.listPage>;
/** A list row, one variant per lane. */
export type CorpusRowView = CorpusListPage['rows'][number];
/**
 * A task lane's row: every row that carries a task (`taskId`). Place names' (B01-7c, GR23), Known
 * features' (B01-7d, GR44) and a pattern on Recurrence's read-only tabs (GR40) are their own rows and
 * carry no task or body.
 */
export type CorpusTaskRowView = Extract<CorpusRowView, { taskId: string }>;
/** A row with no task: a place name, a known feature, a pattern on a read-only tab. */
export type CorpusOwnRowView = Exclude<CorpusRowView, { taskId: string }>;

/** `corpusTasks.item`: the task behind `?item=`, or none (`item: null`, *No such task*). */
export type CorpusTaskItemRead = FunctionReturnType<typeof api.corpusTasks.item>;
/** One task as its handler draws it, one variant per lane. */
export type CorpusTaskItemView = NonNullable<CorpusTaskItemRead['item']>;
/** A task's item (every item that carries `taskId`; B01-7c, B01-7d). */
export type CorpusTaskLaneItemView = Extract<CorpusTaskItemView, { taskId: string }>;
/** An item with no task: a place name, a known feature, a pattern in no pass. */
export type CorpusOwnItemView = Exclude<CorpusTaskItemView, { taskId: string }>;

/** **Whether a row or item is a task's** (B01-7d): it carries `taskId` exactly then. */
export function isTaskView(view: CorpusRowView): view is CorpusTaskRowView;
export function isTaskView(view: CorpusTaskItemView): view is CorpusTaskLaneItemView;
export function isTaskView(view: CorpusRowView | CorpusTaskItemView): boolean {
  return 'taskId' in view;
}
/** One lane's item: `CorpusItemOf<'nameConflicts'>` is what the Names handler draws. */
export type CorpusItemOf<L extends CorpusTaskLane> = Extract<CorpusTaskItemView, { lane: L }>;
/** One lane's row. */
export type CorpusRowOf<L extends CorpusTaskLane> = Extract<CorpusRowView, { lane: L }>;

/** Who decided a task, when and what, as the server sends it. */
export type CorpusDecidedView = NonNullable<CorpusTaskLaneItemView['decided']>;
/**
 * Who placed or dismissed a place name, when and which (B01-7c): the task lock's shape, its audit row
 * `null` where none is on record.
 */
export type PlaceNameDecidedView = NonNullable<
  Extract<CorpusTaskItemView, { lane: 'placeNames' }>['decided']
>;
/** For each verb a handler draws: absent (not this lane's), `null` (allowed) or the refusal. */
export type CorpusCan = CorpusTaskItemView['can'];

/** What a decision answers: the task, its audit row (the toast's Undo) and the undo offer. */
export type CorpusDecisionResult = FunctionReturnType<typeof api.corpusWrites.decideName>;

// ── B01-7b's lanes (the seams: the server's stubs, typed to the contract) ───────────────────────────

/** `corpusBays.bayParents`: every body that could hold an orphan bay, each answered as the write would. */
export type BayParentsView = FunctionReturnType<typeof api.corpusBays.bayParents>;
/** One candidate holder of an orphan bay. */
export type BayParentView = BayParentsView['candidates'][number];
/** What `corpusDuplicates.decideDuplicate` is asked: the task, the verb and an optional reason. */
export type DecideDuplicateArgs = FunctionArgs<typeof api.corpusDuplicates.decideDuplicate>;
/** What `corpusBays.makeBay` and `bayToLandmark` are asked: the task and the parent. */
export type BayFoldArgs = FunctionArgs<typeof api.corpusBays.makeBay>;
/** What `corpusBays.notABay` is asked: the task, the class it is instead, and `shown` (the class its menu opened on). */
export type NotABayArgs = FunctionArgs<typeof api.corpusBays.notABay>;
/** What `corpusBays.foldIntoBay` is asked: the task and the bay its lake already holds (D323). */
export type FoldIntoBayArgs = FunctionArgs<typeof api.corpusBays.foldIntoBay>;

// ── B01-7c's lanes (the seams: the server's stubs, typed to the contract) ───────────────────────────

/** What `corpusRefits.settleRefit` is asked: the task and what to take (GR22). */
export type SettleRefitArgs = FunctionArgs<typeof api.corpusRefits.settleRefit>;
/** What `corpusPlaceNames.setLake` is asked: the place name and its lake. */
export type SetPlaceNameLakeArgs = FunctionArgs<typeof api.corpusPlaceNames.setLake>;
/** What `corpusPlaceNames.dismiss` is asked: the place name, the reason and a note. */
export type DismissPlaceNameArgs = FunctionArgs<typeof api.corpusPlaceNames.dismiss>;
/** What `corpusPlaceNames.reopen` is asked: the place name. */
export type ReopenPlaceNameArgs = FunctionArgs<typeof api.corpusPlaceNames.reopen>;
/** What `corpusPlaceNames.setSpellings` is asked: the place name, its name and its other spellings. */
export type SetSpellingsArgs = FunctionArgs<typeof api.corpusPlaceNames.setSpellings>;
/** What a place-name decision answers: the place name, its audit row (the toast's Undo), the offer. */
export type PlaceNameDecisionResult = FunctionReturnType<typeof api.corpusPlaceNames.setSpellings>;

// ── B01-7d's lanes (the seams: the server's stubs, typed to the contract) ───────────────────────────

/** What `corpusPass.decidePattern` is asked: the task, *Promote* or *Suppress*, the type, note, reason. */
export type DecidePatternArgs = FunctionArgs<typeof api.corpusPass.decidePattern>;
/** What `corpusPass.decideCandidate` is asked: the task, *Promote* or *Leave hidden*, and the rest. */
export type DecideCandidateArgs = FunctionArgs<typeof api.corpusPass.decideCandidate>;
/** What `corpusPass.reopenCorpusTask` is asked: the task left hidden, and an optional reason. */
export type ReopenCorpusTaskArgs = FunctionArgs<typeof api.corpusPass.reopenCorpusTask>;
/** What `bodyFeatures.reactivate` is asked: the demoted feature, and an optional reason (GR46). */
export type ReactivateFeatureArgs = FunctionArgs<typeof api.bodyFeatures.reactivate>;
/** `hazards.foldedInto`: the pins folded into a lit hazard, `capped` past twenty (GR47). */
export type FoldedPinsView = FunctionReturnType<typeof api.hazards.foldedInto>;

/**
 * **What `?item=` names for a row or an item**: a task's id, or — for a row with no task —
 * `placeName:<id>` (a place name, GR23), `feature:<id>` (a known feature, GR44) or `pattern:<id>` (a
 * pattern on a read-only tab, GR40). The list's selection, the inspector's and the URL all key by it.
 */
export function itemRefOf(view: CorpusRowView | CorpusTaskItemView): string {
  if ('taskId' in view) return view.taskId;
  switch (view.lane) {
    case 'placeNames':
      return placeNameRef(view.id);
    case 'knownFeatures':
      return featureRef(view.feature);
    case 'recurrence':
      return patternRef(view.pattern);
  }
}
