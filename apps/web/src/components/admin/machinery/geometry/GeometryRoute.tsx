import { api } from '@skating/convex/api';
import { type GeometryJob, MACHINERY_READ_CLOCK_MS } from '@skating/core';
import { useLocation, useNavigate, useSearch } from '@tanstack/react-router';
import { useCallback, useMemo, useState } from 'react';

import { useRole } from '@/lib/useRole';
import { isFailed, type Loadable, loaded, read, useConsoleReadSet } from '../../reads/consoleReads';
import { useFailureToast } from '../crons/CronRunsDrawer';
import { FamilyPage } from '../family/FamilyPage';
import type { FamilySearch } from '../family/familySearch';
import { useHealthSummary } from '../healthSummary';
import { useMachineryReadClock, usePacedRead } from '../readClock';
import {
  type GeometryOverviewRead,
  type GeometryParkedBodyRead,
  type GeometryParkedRead,
  retryRunningOf,
} from './geometryModel';
import { geometrySpecOf } from './geometrySpec';
import * as G from './geometryWords';

/**
 * **Machinery › Geometry, wired** (B01-8i, board 6.14) — the page `/admin/machinery/geometry`
 * mounts: the family scaffold (`../family/FamilyPage`, its reads its own: the console's one Health
 * summary and the two day reads) with Geometry's spec, built from the page's own two reads:
 *
 * - **`machineryGeometry.overview`** — the head's counts (*Due*, *Parked*, *Not computed yet*, the
 *   drift check's pace and lap, the last weekly walk) and the retry's and drift check's newest runs;
 * - **`machineryGeometry.parked`** — the parked bodies by name, asked only while the overview says
 *   any are parked (the *Parked* section's read).
 *
 * Both take Machinery's ten-minute read clock and are **paced at ten minutes** (`usePacedRead`). A
 * failed read is a toast with *Try again* (D268); the parked section draws *Try again* in its place,
 * and nothing it held is drawn as current. Every read waits on `machinery.read`. The retry's press is
 * off while the summary says the retry is running. *Open in Body →* opens the body's console (its
 * Shape tab), with the way back here. The selected cron and an open run live in the URL.
 */

/** How long a Geometry read rests after an answer that moved. */
export const GEOMETRY_PACE_MS = MACHINERY_READ_CLOCK_MS;

const same = <T,>(a: T, b: T) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** One of the page's reads, paced, its failure said; `undefined` while not in, or failed. */
function usePacedGeometryRead<T>(asked: Loadable<T>, ask: boolean, setAsk: (on: boolean) => void) {
  const paced = usePacedRead(loaded(asked), GEOMETRY_PACE_MS, same);
  if (paced.ask !== ask) setAsk(paced.ask);
  return isFailed(asked) ? undefined : paced.value;
}

export function GeometryRoute() {
  const navigate = useNavigate();
  const here = useLocation({ select: (l) => l.href });
  const { can } = useRole();
  const canRead = can('machinery.read');
  const now = useMachineryReadClock();
  const search = useSearch({ strict: false }) as FamilySearch<GeometryJob>;
  const { summary } = useHealthSummary();

  const [askOverview, setAskOverview] = useState(true);
  const [askParked, setAskParked] = useState(true);
  const { reads: first } = useConsoleReadSet({
    overview: canRead && askOverview ? read(api.machineryGeometry.overview, { now }) : null,
  });
  const overviewAsked = first.overview as Loadable<GeometryOverviewRead>;
  useFailureToast(
    isFailed(overviewAsked) ? overviewAsked : null,
    G.OVERVIEW_FAILED,
    'geometry-overview',
  );
  const overview = usePacedGeometryRead(overviewAsked, askOverview, setAskOverview);

  // The parked list only while the overview says something is parked.
  const anyParked = (overview?.parked.n ?? 0) > 0;
  const { reads: second } = useConsoleReadSet({
    parked: canRead && anyParked && askParked ? read(api.machineryGeometry.parked, { now }) : null,
  });
  const parkedAsked = second.parked as Loadable<GeometryParkedRead>;
  const parkedFailed = isFailed(parkedAsked);
  useFailureToast(parkedFailed ? parkedAsked : null, G.PARKED_FAILED, 'geometry-parked');
  const parked = usePacedGeometryRead(parkedAsked, askParked, setAskParked);
  const retryParked = useCallback(() => {
    if (isFailed(parkedAsked)) parkedAsked.retry();
  }, [parkedAsked]);

  // The retry's press is off while the retry runs (at the read clock).
  const retryRunning = retryRunningOf(summary?.crons, now);

  const openBody = useCallback(
    (b: GeometryParkedBodyRead) =>
      void navigate({
        to: '/admin/body/$id',
        params: { id: b.waterBodyId },
        search: { from: here } as never,
      }),
    [navigate, here],
  );

  const spec = useMemo(
    () =>
      geometrySpecOf({
        overview,
        parked: anyParked ? parked : undefined,
        parkedFailed: anyParked && parkedFailed,
        onRetryParked: retryParked,
        openBody,
        retryRunning,
      }),
    [overview, parked, anyParked, parkedFailed, retryParked, openBody, retryRunning],
  );

  const go = useCallback(
    (next: FamilySearch<GeometryJob>, replace: boolean) =>
      void navigate({
        to: '/admin/machinery/geometry',
        search: next as never,
        ...(replace && { replace: true }),
      }),
    [navigate],
  );

  return (
    <FamilyPage
      spec={spec}
      selected={search.job ?? null}
      onSelect={(job) => go({ job }, search.job !== undefined)}
      onBack={() => go({}, true)}
      {...(search.run !== undefined && { openRun: search.run })}
    />
  );
}
