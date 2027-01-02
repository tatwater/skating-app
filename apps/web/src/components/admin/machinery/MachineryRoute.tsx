import { api } from '@skating/convex/api';
import { HEALTH_FAMILY_PATH, MACHINERY_READ_CLOCK_MS } from '@skating/core';
import { Link, Outlet } from '@tanstack/react-router';
import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from 'react';

import { useRole } from '@/lib/useRole';

import { useTickingNow } from '../body/tabs/tabParts';
import { isFailed, type Loadable, loaded, read, useConsoleReadSet } from '../reads/consoleReads';
import { ReadNote } from '../reads/ReadNote';
import { useHeldRead } from '../shell/presence';
import { familyLaneTailOf } from './family/familyModel';
import { healthLaneTail } from './frame/healthFrame';
import { ledgerLaneTail } from './frame/ledgerFrame';
import { MachineryStatus } from './frame/MachineryStatus';
import { useHealthSummary } from './healthSummary';
import { type ImageryLaneTail, imageryLaneTailOf } from './imagery/imageryModel';
import { ledgerAccessOf, seesDollars } from './ledger/ledgerGates';
import { LedgerTotalsContext, useLedgerTotalsRead } from './ledgerTotals';
import { judgedAt, laneTailAt } from './liveness';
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
 * **The ledger's totals** (B01-8f-2): the tab's one `ledger.totals` read (`useLedgerTotalsRead`,
 * paced, no clock), handed down as `LedgerTotalsContext` — the *Cost ledger* lane's tail, Health's
 * dollars and every drawn limit (Weather, Health) read it, never a read of their own.
 *
 * Every read waits on `machinery.read`: the rail never draws the mode for anyone without it, and a
 * page reached by its URL reads nothing.
 */

/** A page's own word for its lane's tail, read fresher than the lanes' minute (its own read). */
export type LaneOverrides = { imagery?: ImageryLaneTail; weather?: WeatherLaneTail };

type SidebarFor = (selected: MachineryLaneId, overrides?: LaneOverrides) => ReactNode;

const SidebarContext = createContext<SidebarFor>(() => null);

/**
 * The lanes the frame holds (held through the clock's turn, never past a failure; `undefined` else),
 * and the instant their live tails are judged at while the read rests on its pace (`null`: live,
 * judge on the browser's clock).
 */
export type HeldLanes = { lanes: MachineryLanesView | undefined; judgeAt: number | null };

const LanesContext = createContext<HeldLanes>({ lanes: undefined, judgeAt: null });

/**
 * The frame's lanes as it holds them — the lamp reads the Corpus and Enrichment tails from here,
 * never a second `lanes` read — and when to judge them ({@link HeldLanes}).
 */
export function useMachineryLanes(): HeldLanes {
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
const laneLink = (id: MachineryLaneId) => (
  <Link to={id === 'lakeCams' ? HEALTH_FAMILY_PATH.lakeCams : `/admin/machinery/${id}`} />
);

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
  // When the answer drawn arrived. While the read rests its tails' ticks can't move, so a live tail
  // is judged as of then — never read late or stalled for want of an answer the pace held back.
  const [heldAt, setHeldAt] = useState<number | null>(null);
  useEffect(() => {
    if (paced.value !== undefined) setHeldAt(Date.now());
  }, [paced.value]);
  const judgeAt = paced.ask ? null : heldAt;
  // Health's lane counts from the console's one summary read (never a read of its own here).
  const summary = useHealthSummary().summary;
  const health = healthLaneTail(summary);
  // The ledger's small read, once for every page under this frame (the lane, Health, Weather).
  const ledgerTotals = useLedgerTotalsRead(seesDollars(ledgerAccessOf(can)));
  const ledger = ledgerLaneTail(ledgerTotals.totals);
  const shown = useHeldRead<MachineryLanesView>(paced.value, !canRead || isFailed(state));
  // The tail re-read on the list's clock, from the inputs a live tail carries (`laneTailAt`).
  const tick = useTickingNow(TAIL_TICK_MS);
  const held = judgedAt(judgeAt, tick);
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
    // A family's tail: its worst verdict from the summary, re-read on the list's clock.
    const notifications = familyLaneTailOf(summary?.crons, 'notifications', tick);
    const rollovers = familyLaneTailOf(summary?.crons, 'rollovers', tick);
    const analytics = familyLaneTailOf(summary?.crons, 'analytics', tick);
    const retention = familyLaneTailOf(summary?.crons, 'retention', tick);
    const privacy = familyLaneTailOf(summary?.crons, 'privacy', tick);
    const lists = familyLaneTailOf(summary?.crons, 'lists', tick);
    const people = familyLaneTailOf(summary?.crons, 'people', tick);
    const geometry = familyLaneTailOf(summary?.crons, 'geometry', tick);
    const lakeCams = familyLaneTailOf(summary?.crons, 'lakeCams', tick);
    return (
      <>
        <MachineryLanes
          tails={{
            ...(health !== undefined && { health }),
            ...(ledger !== undefined && { ledger }),
            ...(shown !== undefined && { corpus: laneTailAt(shown.corpus, held) }),
            // An older server's answer may not carry the lane yet: no tail, never a guess.
            ...(shown?.enrichment !== undefined && {
              enrichment: laneTailAt(shown.enrichment, held),
            }),
            // Summer aerial (B05-3): its newest build's lead row's tail, re-read as Enrichment's is.
            ...(shown?.aerial !== undefined && { aerial: laneTailAt(shown.aerial, held) }),
            ...(imagery !== undefined && { imagery }),
            ...(weather !== undefined && { weather }),
            ...(notifications !== undefined && { notifications }),
            ...(rollovers !== undefined && { rollovers }),
            ...(analytics !== undefined && { analytics }),
            ...(retention !== undefined && { retention }),
            ...(privacy !== undefined && { privacy }),
            ...(lists !== undefined && { lists }),
            ...(people !== undefined && { people }),
            ...(geometry !== undefined && { geometry }),
            ...(lakeCams !== undefined && { lakeCams }),
          }}
          selected={selected}
          now={tick}
          // A page's own tail is its read's, fresh: judged now. The frame's held one, as it arrived.
          judgeAt={{
            ...(overrides?.imagery === undefined && { imagery: held }),
            ...(overrides?.weather === undefined && { weather: held }),
          }}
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
  const heldLanes = useMemo(() => ({ lanes: shown, judgeAt }), [shown, judgeAt]);
  return (
    <LedgerTotalsContext.Provider value={ledgerTotals}>
      <LanesContext.Provider value={heldLanes}>
        <SidebarContext.Provider value={sidebar}>{children}</SidebarContext.Provider>
      </LanesContext.Provider>
    </LedgerTotalsContext.Provider>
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
