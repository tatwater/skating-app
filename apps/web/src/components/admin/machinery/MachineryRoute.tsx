import { api } from '@skating/convex/api';
import { MACHINERY_READ_CLOCK_MS } from '@skating/core';
import { Link, Outlet } from '@tanstack/react-router';
import { createContext, type ReactNode, useContext, useState } from 'react';

import { useRole } from '@/lib/useRole';

import { useTickingNow } from '../body/tabs/tabParts';
import { isFailed, type Loadable, loaded, read, useConsoleReadSet } from '../reads/consoleReads';
import { ReadNote } from '../reads/ReadNote';
import { useHeldRead } from '../shell/presence';
import { healthLaneTail } from './frame/healthFrame';
import { MachineryStatus } from './frame/MachineryStatus';
import { useHealthSummary } from './healthSummary';
import { type ImageryLaneTail, imageryLaneTailOf } from './imagery/imageryModel';
import { laneTailAt } from './liveness';
import { type MachineryLaneId, MachineryLanes } from './MachineryLanes';
import type { MachineryLanesView } from './machineryTypes';
import { useMachineryReadClock, usePacedRead } from './readClock';
import { type WeatherLaneTail, weatherLaneTailOf } from './weather/weatherModel';
import { LANES_FAILED } from './words/machineryWords';

/**
 * **Machinery's frame, wired** (the `/admin/machinery` layout): the sidebar's one read
 * (`machineryRuns.lanes`, on the ten-minute read clock **and paced to it** — `usePacedRead`, as the
 * console's summary is: it watches every heartbeat the imagery and weather crons patch, so unpaced it
 * re-ran on each, ≈1.5 GB a month for an open tab, Ma91 — held through the clock's turn and never past
 * a failure), kept here so every page under it shares it. A run already drawn keeps re-reading its
 * liveness each second from the inputs its tail carries; a Corpus or Enrichment run starting or
 * finishing can show up to ten minutes late (the lamp's tooltip says so); the Health lane's count and the status
 * bar's lamp (`frame/MachineryStatus`), both from the console's one summary read
 * (`useHealthSummary`, read in `ConsoleLayout`, never here); and the outlet. Each page lays out its own columns
 * on the console's one narrow rule (`useColumnsFit`), mounting the sidebar this layout hands it
 * (`useMachinerySidebar`) as its first column — Corpus's way, so the three columns are one grid
 * that the rule measures whole.
 *
 * Every read waits on `machinery.read`: the rail never draws the mode for anyone without it, and a
 * page reached by its URL reads nothing.
 */

/** A page's own word for its lane's tail, read fresher than the lanes' minute (its own read). */
export type LaneOverrides = { imagery?: ImageryLaneTail; weather?: WeatherLaneTail };

type SidebarFor = (selected: MachineryLaneId, overrides?: LaneOverrides) => ReactNode;

const SidebarContext = createContext<SidebarFor>(() => null);

/** The lanes the frame holds (held through the clock's turn, never past a failure); `undefined` else. */
const LanesContext = createContext<MachineryLanesView | undefined>(undefined);

/**
 * The frame's lanes as it holds them — Health's *On your machine* reads the Corpus and Enrichment
 * tails from here, never a second `lanes` read.
 */
export function useMachineryLanes(): MachineryLanesView | undefined {
  return useContext(LanesContext);
}

/**
 * The sidebar, as the page under this layout mounts it, with its lane on screen. A page whose own
 * read already holds its lane's facts passes them (`overrides`), so its tail never lags its page.
 */
export function useMachinerySidebar(
  selected: MachineryLaneId,
  overrides?: LaneOverrides,
): ReactNode {
  return useContext(SidebarContext)(selected, overrides);
}

/** The sidebar's lane links: each built page, opened fresh. */
const laneLink = (id: MachineryLaneId) => <Link to={`/admin/machinery/${id}`} />;

export function MachinerySidebarProvider({ children }: { children: ReactNode }) {
  const { can } = useRole();
  const canRead = can('machinery.read');
  // The lanes' read clock: ten minutes (the tails are re-read every second on `tick`).
  const now = useMachineryReadClock();
  const [ask, setAsk] = useState(true);
  const { reads } = useConsoleReadSet({
    lanes: canRead && ask ? read(api.machineryRuns.lanes, { now }) : null,
  });
  const state = reads.lanes;
  // Paced: an answer that moved lets the read go for ten minutes, so the heartbeats' churn runs no
  // execution for this tab meanwhile (at most seven an hour, against one per patch unpaced).
  const paced = usePacedRead(
    loaded(state as Loadable<MachineryLanesView>),
    LANES_PACE_MS,
    sameLanes,
  );
  if (paced.ask !== ask) setAsk(paced.ask);
  // Health's lane counts from the console's one summary read (never a read of its own here).
  const health = healthLaneTail(useHealthSummary().summary);
  const shown = useHeldRead<MachineryLanesView>(paced.value, !canRead || isFailed(state));
  // The tail re-read on the list's clock, from the inputs a live tail carries (`laneTailAt`).
  const tick = useTickingNow(TAIL_TICK_MS);
  const sidebar: SidebarFor = (selected, overrides) => {
    const imagery =
      overrides?.imagery ??
      (shown === undefined
        ? undefined
        : imageryLaneTailOf((shown as { imagery?: unknown }).imagery));
    const weather =
      overrides?.weather ??
      (shown === undefined
        ? undefined
        : weatherLaneTailOf((shown as { weather?: unknown }).weather));
    return (
      <>
        <MachineryLanes
          tails={{
            ...(health !== undefined && { health }),
            ...(shown !== undefined && { corpus: laneTailAt(shown.corpus, tick) }),
            // An older server's answer may not carry the lane yet: no tail, never a guess.
            ...(shown?.enrichment !== undefined && {
              enrichment: laneTailAt(shown.enrichment, tick),
            }),
            ...(imagery !== undefined && { imagery }),
            ...(weather !== undefined && { weather }),
          }}
          selected={selected}
          now={tick}
          link={laneLink}
        />
        <ReadNote
          data-slot="lanes-error"
          className="shrink-0 border-0 border-t border-solid border-line px-(--space-4_5) py-(--space-3) empty:border-0 empty:p-0"
          reads={[state]}
        >
          {LANES_FAILED}
        </ReadNote>
      </>
    );
  };
  return (
    <LanesContext.Provider value={shown}>
      <SidebarContext.Provider value={sidebar}>{children}</SidebarContext.Provider>
    </LanesContext.Provider>
  );
}

/** How long the sidebar's read rests after an answer that moved: Machinery's ten-minute read clock. */
export const LANES_PACE_MS = MACHINERY_READ_CLOCK_MS;

/** Two answers of the lanes that draw the same. */
const sameLanes = (a: MachineryLanesView, b: MachineryLanesView) =>
  a === b || JSON.stringify(a) === JSON.stringify(b);

/** How often a live tail is re-read: each second, as the list's rows are. */
const TAIL_TICK_MS = 1_000;

export function MachineryRoute() {
  return (
    <MachinerySidebarProvider>
      <MachineryStatus />
      <Outlet />
    </MachinerySidebarProvider>
  );
}
