import { useNavigate } from '@tanstack/react-router';
import type { ReactNode } from 'react';

import { useRole } from '@/lib/useRole';

import { laneStart, searchFor } from '../bodies/bodiesSearch';
import { BODY_LANES, laneById } from '../bodies/bodyLanes';
import type { Count } from '../overview/overviewModel';
import type { Loadable } from '../reads/consoleReads';
import { ReadNote } from '../reads/ReadNote';
import { CorpusLanes, type SidebarGroupShape, type SidebarLane } from './CorpusLanes';
import type { CorpusLanesView } from './corpusTypes';
import { type CorpusLanesState, useCorpusLanes } from './list/taskReads';
import { TASK_LANE_LIST, taskLaneById } from './taskLanes';
import { taskSearchFor } from './taskSearch';
import { COUNTS_FAILED } from './words/corpusWords';

/**
 * **The one Corpus sidebar, wired** — mounted by both views: the library's (`BodiesView`, through
 * `BodiesRoute`) and a task lane's (`CorpusTaskView`, through `CorpusTaskRoute`). The task lanes
 * count from `corpusTasks.lanes` (read here, behind `corpus.read`); the library's lanes from the
 * counts its caller already reads. One failure note at the lanes' foot speaks for both reads.
 *
 * Opening a lane resets the place: a task lane opens on *All*, nothing open, no search; a library
 * lane as the library opens it (`laneStart`). The lane on screen again keeps its place.
 *
 * **The Pre-Season Pass's group** (B01-7d): its lanes come with the task lanes once in the sidebar
 * (`IN_SIDEBAR`), under its kicker (`PASS_GROUP`); `groupShapes` shapes it by the season's pass — the
 * `pass` the lanes read answers (`tasks.shown?.pass`, core's `passVisibility`): dressed and first, or
 * collapsed at the foot (`CorpusLanes`' `SidebarGroupShape`). Every other group stays plain.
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
  const openLane = (id: string) => {
    const task = taskLaneById(id);
    void navigate({
      to: '/admin/corpus',
      search: (task !== null
        ? taskSearchFor({ lane: task, tab: null, item: null, q: '', order: 'desc' })
        : searchFor(laneStart(laneById(id)))) as never,
    });
  };
  return {
    tasks,
    sidebar: (
      <CorpusLanes
        lanes={sidebarLanes(tasks.shown, library)}
        {...(groupShapes !== undefined && { groupShapes })}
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
 * The sidebar's lanes, in its order — the task lanes (*Tasks*, and the pass's once in the sidebar),
 * then the library's (*Views*, *Standing*) — each with its count: a task lane's from the lanes read
 * (none while the server is still filing, never a partial figure; Known features' a floor past its
 * cap), a library lane's from `library`.
 */
export function sidebarLanes(
  tasks: CorpusLanesView | undefined,
  library: Readonly<Partial<Record<string, Count | null>>>,
): SidebarLane[] {
  const taskCount = (figures: { open: number; capped?: boolean } | undefined): Count | null =>
    figures === undefined || tasks?.pending === true
      ? null
      : { count: figures.open, capped: figures.capped === true };
  return [
    ...TASK_LANE_LIST.map((l) => ({
      id: l.id,
      group: l.group,
      label: l.label,
      count: taskCount(tasks?.lanes[l.task]),
    })),
    ...BODY_LANES.map((l) => ({
      id: l.id,
      group: l.group,
      label: l.label,
      count: library[l.id] ?? null,
    })),
  ];
}
