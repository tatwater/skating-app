import { useNavigate } from '@tanstack/react-router';
import type { ReactNode } from 'react';

import { useRole } from '@/lib/useRole';

import { laneStart, searchFor } from '../bodies/bodiesSearch';
import { BODY_LANES, laneById } from '../bodies/bodyLanes';
import { CAMERA_PLACES_LANE, placingSearchFor } from '../cams/placing/placingSearch';
import type { Count } from '../overview/overviewModel';
import type { Loadable } from '../reads/consoleReads';
import { ReadNote } from '../reads/ReadNote';
import { CorpusLanes, type SidebarGroupShape, type SidebarLane } from './CorpusLanes';
import type { CorpusLanesView } from './corpusTypes';
import { type CorpusLanesState, useCorpusLanes } from './list/taskReads';
import { HAZARD_MERGES_LANE, mergesSearchFor } from './merges/mergesSearch';
import { MERGES_WORDS } from './merges/mergesWords';
import { usePassGroup } from './pass/passGroup';
import { PASS_DECIDED_TAB, type PassGroupView, passGroupView } from './pass/passModel';
import { TASK_LANE_LIST, type TaskLaneEntry, taskLaneById } from './taskLanes';
import { taskSearchFor } from './taskSearch';
import { COUNTS_FAILED, TASKS_GROUP } from './words/corpusWords';

/**
 * **The one Corpus sidebar, wired** — mounted by both views: the library's (`BodiesView`, through
 * `BodiesRoute`) and a task lane's (`CorpusTaskView`, through `CorpusTaskRoute`). The task lanes
 * count from `corpusTasks.lanes` (read here, behind `corpus.read`); the library's lanes from the
 * counts its caller already reads. One failure note at the lanes' foot speaks for both reads.
 *
 * Opening a lane resets the place: a task lane opens on *All*, nothing open, no search; a library
 * lane as the library opens it (`laneStart`). The lane on screen again keeps its place.
 *
 * **The Pre-Season Pass's group** (B01-7d): its lanes come with the task lanes (`IN_SIDEBAR`), under
 * its kicker (`PASS_GROUP`), shaped here by the season's pass — the `pass` the lanes read answers
 * (`tasks.shown?.pass`, core's `passVisibility`, `pass/passModel`): dressed and first while it waits
 * on a person, collapsed at the foot once done or ended (D302, amended), and **left out** while
 * hidden or not read (the lanes still open by URL, GR48). From the collapsed group a lane opens on its
 * decisions (fork 11). A caller's own `groupShapes` shape the other groups; every other group stays
 * plain.
 */
export function useCorpusSidebar({
  selected,
  now,
  library,
  libraryReads,
  groupShapes,
}: {
  /** The lane on screen (its URL id). */
  selected: string;
  /** The clock the lanes' read is asked on (the list's). */
  now: number;
  /** The library lanes' counts, by id, as the caller reads them. */
  library: Readonly<Partial<Record<string, Count | null>>>;
  /** The reads behind `library`, for the failure note. */
  libraryReads: readonly Loadable<unknown>[];
  /** Each group's shape by its kicker (B01-7d: the pass group's, by the season's pass). */
  groupShapes?: Readonly<Partial<Record<string, SidebarGroupShape>>>;
}): { sidebar: ReactNode; tasks: CorpusLanesState } {
  const navigate = useNavigate();
  const { can } = useRole();
  const tasks = useCorpusLanes(now, can('corpus.read'));
  const pass = usePassGroup(tasks.shown?.pass);
  const openLane = (id: string) => {
    const task = taskLaneById(id);
    void navigate({
      to: '/admin/corpus',
      search: (id === HAZARD_MERGES_LANE
        ? mergesSearchFor({ season: null, tab: null, item: null })
        : id === CAMERA_PLACES_LANE
          ? placingSearchFor({ item: null, from: null })
          : task !== null
            ? taskSearchFor({
                lane: task,
                tab: laneTab(task, pass.view),
                item: null,
                q: '',
                order: 'desc',
              })
            : searchFor(laneStart(laneById(id)))) as never,
    });
  };
  return {
    tasks,
    sidebar: (
      <CorpusLanes
        lanes={sidebarLanes(tasks.shown, library, can('corpus.read'), can('body.read'))}
        groupShapes={{ ...groupShapes, ...pass.shapes }}
        selected={selected}
        onSelect={openLane}
        countsNote={
          <ReadNote
            data-slot="counts-error"
            className="shrink-0 border-0 border-t border-solid border-line px-(--space-4_5) py-(--space-3) empty:border-0 empty:p-0"
            reads={[tasks.state, ...libraryReads]}
          >
            {COUNTS_FAILED}
          </ReadNote>
        }
      />
    ),
  };
}

/**
 * The tab a lane opens on from the sidebar: its first, but a pass lane's decisions while the pass is
 * collapsed (fork 11, D302 amended: *expanded, its lanes open their decided tabs*).
 */
export function laneTab(
  lane: TaskLaneEntry,
  view: PassGroupView,
): TaskLaneEntry['tabs'][number]['id'] | null {
  if (!lane.pass || view.kind !== 'collapsed') return null;
  return PASS_DECIDED_TAB[lane.task as keyof typeof PASS_DECIDED_TAB] ?? null;
}

/**
 * The sidebar's lanes, in its order — the task lanes (*Tasks*, and the pass's while its group shows),
 * then the library's (*Views*, *Standing*) — each with its count: a task lane's from the lanes read
 * (none while the server is still filing, never a partial figure; Known features' a floor past its
 * cap), a library lane's from `library`. The pass's lanes are left out while the season's pass is
 * hidden or unread, and its two queues count nothing until it opens (*Being computed*: no counts yet).
 */
export function sidebarLanes(
  tasks: CorpusLanesView | undefined,
  library: Readonly<Partial<Record<string, Count | null>>>,
  /** The season's hazard merges (*All season*), for a viewer who reads the corpus: uncounted. */
  merges = false,
  /** Lake cams' places to check (*Tasks*), for a viewer who reads bodies: uncounted. */
  cameras = false,
): SidebarLane[] {
  const view = passGroupView(tasks?.pass);
  const taskCount = (figures: { open: number; capped?: boolean } | undefined): Count | null =>
    figures === undefined || tasks?.pending === true
      ? null
      : { count: figures.open, capped: figures.capped === true };
  const uncounted = (l: TaskLaneEntry) =>
    l.pass && l.queue && view.kind === 'dressed' && !view.counted;
  const visible = TASK_LANE_LIST.filter((l) => !l.pass || view.kind !== 'hidden');
  const taskLanes: SidebarLane[] = visible.map((l) => ({
    id: l.id,
    group: l.group,
    label: l.label,
    count: uncounted(l) ? null : taskCount(tasks?.lanes[l.task]),
  }));
  // *All season* sits after the task lanes and before the pass's (its group takes its first lane's
  // place); a lane with no count of its own, as the board draws it.
  const passAt = visible.findIndex((l) => l.pass);
  const at = passAt < 0 ? taskLanes.length : passAt;
  const mergesLane: SidebarLane[] = merges
    ? [{ id: HAZARD_MERGES_LANE, group: MERGES_WORDS.group, label: MERGES_WORDS.lane, count: null }]
    : [];
  const camerasLane: SidebarLane[] = cameras
    ? [{ id: CAMERA_PLACES_LANE, group: TASKS_GROUP, label: 'Camera places', count: null }]
    : [];
  return [
    ...taskLanes.slice(0, at),
    ...camerasLane,
    ...mergesLane,
    ...taskLanes.slice(at),
    ...BODY_LANES.map((l) => ({
      id: l.id,
      group: l.group,
      label: l.label,
      count: library[l.id] ?? null,
    })),
  ];
}
