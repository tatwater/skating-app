import {
  CORPUS_NOT_RECORDED,
  CORPUS_PASS_LANE_TABS,
  CORPUS_TASK_FACETS,
  CORPUS_TASK_LANES,
  type CorpusPassLaneTab,
  type CorpusPlaceNameTab,
  type CorpusTaskFacet,
  type CorpusTaskLane,
  type PassLane,
} from '@skating/core';

import {
  LANE_LABELS,
  PASS_FIRST_TAB,
  PASS_GROUP,
  PASS_TAB_LABELS,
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
 *
 * **The Pre-Season Pass's three** (B01-7d) sit in their own group (`pass`): Recurrence and Promotion
 * candidates, whose counts are queues, and Known features, a record (`queue: false`) — its count is
 * the features on the map, added to no open total. Each resolves by URL whatever the season's pass
 * shows (GR48); W5 and S9 put them in the sidebar with their handlers.
 */

/** A facet a tab can show: every facet of the lane but `notRecorded`, which reads under *All*. */
export type TaskFacetTab<L extends CorpusTaskLane = CorpusTaskLane> = Exclude<
  CorpusTaskFacet<L>,
  typeof CORPUS_NOT_RECORDED
>;

/**
 * A tab after the first: a facet of the lane — or, for Place names (B01-7c, GR23), one of its rows'
 * decided statuses (*Placed*, *Dismissed*), its first tab being *Open*; for a pass lane (B01-7d), one
 * of its tabs that is no facet (`CORPUS_PASS_LANE_TABS`: Recurrence's read-only tabs, Promotion
 * candidates' decided tabs, Known features' *Demoted*).
 */
export type TaskLaneTab<L extends CorpusTaskLane = CorpusTaskLane> = L extends 'placeNames'
  ? Exclude<CorpusPlaceNameTab, 'open'>
  : L extends PassLane
    ? CorpusPassLaneTab<L>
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
  /**
   * The list pane's width (`--size-list`), rem: the boards' 420 unless the lane needs more. In the
   * library's layout ({@link TaskLaneLayout}) it is the list's least width — what the narrow rule
   * adds up — and the list takes whatever the lanes and the inspector leave.
   */
  listWidth: string;
  /** How the lane's page shares its width between the list and the inspector ({@link LAYOUT}). */
  layout: TaskLaneLayout;
  /**
   * Whether the lane is one of the Pre-Season Pass's (B01-7d): its group is the pass's, which the
   * sidebar dresses, collapses and places by the season's pass (D302, amended).
   */
  pass: boolean;
  /**
   * Whether the lane's count is a queue's — open tasks, added into the open totals (Inbox Zero's
   * *Corpus →*). Known features' is a record's (its features on the map), added into none.
   */
  queue: boolean;
};

/**
 * **How a lane's page shares its width** — `task`: the list at its own width (`listWidth`) and the
 * inspector taking the rest (boards 4.1–4.7, 4.10); `library`: the list taking the rest and
 * the inspector the library's (`--size-inspector`), as the Bodies library lays out its list and
 * preview (boards 5.1–5.3). Either way the narrow rule adds up the same three tokens.
 */
export type TaskLaneLayout = 'task' | 'library';

/** The URL id of each lane: the boards' names, kebab-cased. */
const IDS: Record<CorpusTaskLane, string> = {
  duplicates: 'duplicates',
  nameConflicts: 'name-conflicts',
  classConflicts: 'class-conflicts',
  orphanBays: 'orphan-bays',
  chordRefits: 'chord-refits',
  placeNames: 'place-names',
  recurrence: 'recurrence',
  promotion: 'promotion',
  knownFeatures: 'known-features',
};

/**
 * Whether each lane is in the sidebar yet (D300: a lane joins it in the PR that builds its handler).
 * B01-7b's two joined with their handlers (`handlers/Duplicates`, `handlers/Bays`); B01-7c's two
 * join with theirs (`handlers/Refits`, `handlers/PlaceNames`). B01-7d's three are in, in the pass's
 * group: Recurrence and Promotion candidates with their handlers (`handlers/Recurrence`,
 * `handlers/Promotion`), Known features with S9's (`handlers/Features`). The pass's group itself
 * shows only while the season's pass does (`useCorpusSidebar`, `passVisibility`).
 */
const IN_SIDEBAR: Record<CorpusTaskLane, boolean> = {
  duplicates: true,
  nameConflicts: true,
  classConflicts: true,
  orphanBays: true,
  chordRefits: true,
  placeNames: true,
  recurrence: true,
  promotion: true,
  knownFeatures: true,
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
 *
 * The pass's three start at 420 (B01-7d). Recurrence's five tabs wrap to two rows at 420; in the
 * library's layout ({@link LAYOUT}) its list is that wide only on the narrowest three-column page,
 * and at the boards' 1440 they hold one row (`RecurrenceBoard.stories.tsx`' *Recurrence* holds it).
 * Promotion candidates' three tabs hold one row at 420 too (`PromotionBoard.stories.tsx`).
 */
const LIST_WIDTH: Record<CorpusTaskLane, string> = {
  duplicates: '28rem',
  nameConflicts: '26.25rem',
  classConflicts: '26.25rem',
  orphanBays: '26.25rem',
  chordRefits: '27rem',
  placeNames: '26.25rem',
  recurrence: '26.25rem',
  promotion: '26.25rem',
  knownFeatures: '26.25rem',
};

/**
 * Each lane's layout. Recurrence takes the library's (board 4.8 draws its list as the wide column,
 * each winter a column across the row, and a narrow inspector — the founder's (b), 2026-11-29), and
 * so do Promotion candidates (board 4.9: each card, its season line with it, across the wide column;
 * the founder's "Yes", 2026-11-29). Their `listWidth` stays the boards' 420, the least the list (a
 * row's own strip, a card) needs. Known features stays the task frame's (board 4.10's two-up card
 * grid needs a frame change), as does every other lane; a later lane opts in here.
 */
const LAYOUT: Record<CorpusTaskLane, TaskLaneLayout> = {
  duplicates: 'task',
  nameConflicts: 'task',
  classConflicts: 'task',
  orphanBays: 'task',
  chordRefits: 'task',
  placeNames: 'task',
  recurrence: 'library',
  promotion: 'library',
  knownFeatures: 'task',
};

function entry<L extends Exclude<CorpusTaskLane, 'placeNames' | PassLane>>(
  task: L,
): TaskLaneEntry<L> {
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
    layout: LAYOUT[task],
    pass: false,
    queue: true,
  };
}

/**
 * A pass lane's entry (B01-7d): its first tab its open tasks (*2 or more winters*, *To decide*) or
 * Known features' *On the map*, then its tabs that are no facet; no decided tail (each draws its
 * decisions as tabs).
 */
function passEntry<L extends PassLane>(task: L): TaskLaneEntry<L> {
  const labels = PASS_TAB_LABELS[task] as Record<CorpusPassLaneTab<L>, string>;
  return {
    id: IDS[task],
    task,
    group: PASS_GROUP,
    label: LANE_LABELS[task],
    allLabel: PASS_FIRST_TAB[task],
    tabs: (CORPUS_PASS_LANE_TABS[task] as readonly CorpusPassLaneTab<L>[]).map(
      (id) => ({ id, label: labels[id] }) as { id: TaskLaneTab<L>; label: string },
    ),
    decidedTail: false,
    sortsBothWays: false,
    listWidth: LIST_WIDTH[task],
    layout: LAYOUT[task],
    pass: true,
    queue: task !== 'knownFeatures',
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
  layout: LAYOUT.placeNames,
  pass: false,
  queue: true,
};

/** Every task lane, by its server name. */
export const TASK_LANES: { [L in CorpusTaskLane]: TaskLaneEntry<L> } = {
  duplicates: entry('duplicates'),
  nameConflicts: entry('nameConflicts'),
  classConflicts: entry('classConflicts'),
  orphanBays: entry('orphanBays'),
  chordRefits: entry('chordRefits'),
  placeNames: PLACE_NAMES,
  recurrence: passEntry('recurrence'),
  promotion: passEntry('promotion'),
  knownFeatures: passEntry('knownFeatures'),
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
 * sidebar's order, with an open task — or the first lane when none has one, or no count is read. A
 * record's count (Known features') is no open task.
 */
export function firstOpenLane(
  lanes: { lanes: Record<CorpusTaskLane, { open: number }> } | undefined,
): TaskLaneEntry {
  return (
    TASK_LANE_LIST.find((l) => l.queue && (lanes?.lanes[l.task].open ?? 0) > 0) ??
    (TASK_LANE_LIST[0] as TaskLaneEntry)
  );
}

/** Every task lane's open tasks, added up (a record's count, Known features', is none). */
export function openTotal(lanes: { lanes: Record<CorpusTaskLane, { open: number }> }): number {
  return TASK_LANE_LIST.reduce((sum, l) => sum + (l.queue ? lanes.lanes[l.task].open : 0), 0);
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

/**
 * **Where the pass's two retired pages go** (B01-7d, GR48): `/admin/features` to Known features and
 * `/admin/recurrence` to Recurrence, each a redirect as 7b's and 7c's retirements are. S9's and W5's
 * route files point here, so the target is the lane table's own id.
 */
export const RETIRED_PASS_PAGES = {
  '/admin/features': { lane: TASK_LANES.knownFeatures.id },
  '/admin/recurrence': { lane: TASK_LANES.recurrence.id },
} as const satisfies Record<string, { lane: string }>;
