import {
  CORPUS_NOT_RECORDED,
  CORPUS_TASK_FACETS,
  CORPUS_TASK_LANES,
  type CorpusPlaceNameTab,
  type CorpusTaskFacet,
  type CorpusTaskLane,
} from '@skating/core';

import {
  LANE_LABELS,
  PLACE_NAME_TAB_LABELS,
  TAB_ALL,
  TAB_LABELS,
  TASKS_GROUP,
} from './words/corpusWords';

/**
 * **The Corpus task lanes, as data** — the sidebar entry, the page word, the kicker's word and the
 * facet tabs of each lane core builds (`CORPUS_TASK_LANES`), so a lane 7b–7d adds is an entry here
 * (the type checker names it: the table is exhaustive over core's union) and the frame draws it.
 *
 * The URL names a lane by its `id` (`?lane=name-conflicts`), the server by its `task`
 * (`nameConflicts`). A lane joins the sidebar in the PR that builds it (D300, {@link IN_SIDEBAR}):
 * until then its id still resolves in the search (`anyTaskLaneById`), drawing the placeholder handler
 * for whatever it holds, but nothing links to it — not the sidebar, not the Overview, not Inbox
 * Zero — and its counts aren't added in. An id core doesn't know is dropped by the search.
 */

/** A facet a tab can show: every facet of the lane but `notRecorded`, which reads under *All*. */
export type TaskFacetTab<L extends CorpusTaskLane = CorpusTaskLane> = Exclude<
  CorpusTaskFacet<L>,
  typeof CORPUS_NOT_RECORDED
>;

/**
 * A tab after the first: a facet of the lane — or, for Place names (B01-7c, GR23), one of its rows'
 * decided statuses (*Placed*, *Dismissed*), its first tab being *Open*.
 */
export type TaskLaneTab<L extends CorpusTaskLane = CorpusTaskLane> = L extends 'placeNames'
  ? Exclude<CorpusPlaceNameTab, 'open'>
  : TaskFacetTab<L>;

export type TaskLaneEntry<L extends CorpusTaskLane = CorpusTaskLane> = {
  /** The lane in the URL (`?lane=`) and in the sidebar. */
  id: string;
  /** The lane as the server knows it. */
  task: L;
  /** The sidebar group's kicker. */
  group: string;
  /** The sidebar's words, and the page word. */
  label: string;
  /** The first tab's words: *All* (every open task), or Place names' *Open*. */
  allLabel: string;
  /** The tabs after the first, in the board's order, each with its words. */
  tabs: readonly { id: TaskLaneTab<L>; label: string }[];
  /**
   * Whether the lane's decided tasks are drawn under its open list (and its `decided` tab exists).
   * Place names draws its decisions as tabs instead (board 4.7), so it has no tail.
   */
  decidedTail: boolean;
  /**
   * Whether the server sorts the lane's list both ways (`corpusTasks.listPage`'s `order`): only Place
   * names', by mentions (board 4.7's *click again for fewest*). Every other lane's order is fixed.
   */
  sortsBothWays: boolean;
  /** The list pane's width (`--size-list`), rem: the boards' 420 unless the lane needs more. */
  listWidth: string;
};

/** The URL id of each lane: the boards' names, kebab-cased. */
const IDS: Record<CorpusTaskLane, string> = {
  duplicates: 'duplicates',
  nameConflicts: 'name-conflicts',
  classConflicts: 'class-conflicts',
  orphanBays: 'orphan-bays',
  chordRefits: 'chord-refits',
  placeNames: 'place-names',
};

/**
 * Whether each lane is in the sidebar yet (D300: a lane joins it in the PR that builds its handler).
 * B01-7b's two joined with their handlers (`handlers/Duplicates`, `handlers/Bays`); B01-7c's two
 * join with theirs (`handlers/Refits`, `handlers/PlaceNames`).
 */
const IN_SIDEBAR: Record<CorpusTaskLane, boolean> = {
  duplicates: true,
  nameConflicts: true,
  classConflicts: true,
  orphanBays: true,
  chordRefits: true,
  placeNames: true,
};

/**
 * Each lane's list pane, rem — the boards' 420 (26.25 rem, the founder's 7a ruling), wider only where
 * a lane's own tabs need it; the lanes stay 236 and the inspector takes what is left.
 *
 * Duplicates' four tabs (*All · Near certain · Suspected · Catalog twice*) run 388 px wide on one
 * row (measured on macOS Chromium, the 1440 × 900 board story); the tools row's gutters take 40
 * and the pane's rule 1, so 429 would just hold them. With 16 px of slack for Linux Chromium's
 * wider glyph rounding that is 445, rounded up to the half-rem step: 448 (28 rem), 19 px to spare
 * (the founder's (c), 2026-11-28; `DuplicatesBoard.stories.tsx`' *ListWidth* holds it).
 *
 * Chord re-fits' three tabs (*All · Re-fit held back · Re-fit applied unseen*) left 7 px spare at
 * 420, under the 16 px of slack Linux Chromium's glyphs want: 432 (27 rem), the founder's (b),
 * 2026-11-28 (`RefitsBoard.stories.tsx`' *ListWidth* holds it). Place names stays 420.
 */
const LIST_WIDTH: Record<CorpusTaskLane, string> = {
  duplicates: '28rem',
  nameConflicts: '26.25rem',
  classConflicts: '26.25rem',
  orphanBays: '26.25rem',
  chordRefits: '27rem',
  placeNames: '26.25rem',
};

function entry<L extends Exclude<CorpusTaskLane, 'placeNames'>>(task: L): TaskLaneEntry<L> {
  const labels = TAB_LABELS[task] as Record<TaskFacetTab<L>, string>;
  const facets = CORPUS_TASK_FACETS[task] as readonly CorpusTaskFacet<L>[];
  return {
    id: IDS[task],
    task,
    group: TASKS_GROUP,
    label: LANE_LABELS[task],
    allLabel: TAB_ALL,
    tabs: facets
      .filter((f): f is TaskFacetTab<L> => f !== CORPUS_NOT_RECORDED)
      .map((id) => ({ id, label: labels[id] }) as { id: TaskLaneTab<L>; label: string }),
    decidedTail: true,
    sortsBothWays: false,
    listWidth: LIST_WIDTH[task],
  };
}

/** Place names' entry (B01-7c, GR23): its tabs are its rows' statuses, with no decided tail. */
const PLACE_NAMES: TaskLaneEntry<'placeNames'> = {
  id: IDS.placeNames,
  task: 'placeNames',
  group: TASKS_GROUP,
  label: LANE_LABELS.placeNames,
  allLabel: PLACE_NAME_TAB_LABELS.open,
  tabs: [
    { id: 'placed', label: PLACE_NAME_TAB_LABELS.placed },
    { id: 'dismissed', label: PLACE_NAME_TAB_LABELS.dismissed },
  ],
  decidedTail: false,
  sortsBothWays: true,
  listWidth: LIST_WIDTH.placeNames,
};

/** Every task lane, by its server name. */
export const TASK_LANES: { [L in CorpusTaskLane]: TaskLaneEntry<L> } = {
  duplicates: entry('duplicates'),
  nameConflicts: entry('nameConflicts'),
  classConflicts: entry('classConflicts'),
  orphanBays: entry('orphanBays'),
  chordRefits: entry('chordRefits'),
  placeNames: PLACE_NAMES,
};

/** Every task lane core builds, in its order: what the search resolves. */
const ALL_TASK_LANES: readonly TaskLaneEntry[] = CORPUS_TASK_LANES.map(
  (task) => TASK_LANES[task] as TaskLaneEntry,
);

/** The task lanes in the sidebar, in its order (core's): the built ones ({@link IN_SIDEBAR}). */
export const TASK_LANE_LIST: readonly TaskLaneEntry[] = ALL_TASK_LANES.filter(
  (l) => IN_SIDEBAR[l.task],
);

/**
 * Where the Corpus's tasks start from elsewhere (Inbox Zero's *Corpus →*): the first lane, in the
 * sidebar's order, with an open task — or the first lane when none has one, or no count is read.
 */
export function firstOpenLane(
  lanes: { lanes: Record<CorpusTaskLane, { open: number }> } | undefined,
): TaskLaneEntry {
  return (
    TASK_LANE_LIST.find((l) => (lanes?.lanes[l.task].open ?? 0) > 0) ??
    (TASK_LANE_LIST[0] as TaskLaneEntry)
  );
}

/** Every task lane's open tasks, added up. */
export function openTotal(lanes: { lanes: Record<CorpusTaskLane, { open: number }> }): number {
  return TASK_LANE_LIST.reduce((sum, l) => sum + lanes.lanes[l.task].open, 0);
}

/**
 * The sidebar's task lane a URL id names, or `null` (a library lane's id, a lane not in the sidebar
 * yet, junk) — what links ask (the sidebar, the Overview), so nothing links to a lane not built.
 */
export function taskLaneById(id: string | undefined): TaskLaneEntry | null {
  return TASK_LANE_LIST.find((l) => l.id === id) ?? null;
}

/**
 * Any task lane core builds that a URL id names, in the sidebar or not yet, or `null` — what the
 * route's search resolves, so a lane whose handler hasn't landed opens on the placeholder.
 */
export function anyTaskLaneById(id: string | undefined): TaskLaneEntry | null {
  return ALL_TASK_LANES.find((l) => l.id === id) ?? null;
}
