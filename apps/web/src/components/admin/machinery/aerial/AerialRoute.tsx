import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { useLoaderData, useNavigate, useSearch } from '@tanstack/react-router';
import { useRef } from 'react';

import { useRole } from '@/lib/useRole';

import { useTickingNow } from '../../body/tabs/tabParts';
import { isFailed, type Loadable, read, useConsoleReadSet } from '../../reads/consoleReads';
import { useMinuteNow } from '../../shell/presence';
import { useLiveRunWrites } from '../actions/useRunWrites';
import type { AerialSearch } from '../aerialSearch';
import { useFailureToast } from '../crons/CronRunsDrawer';
import { useMachinerySidebar } from '../MachineryRoute';
import type { AerialBuildRead, AerialBuildsView } from '../machineryTypes';
import { useMachineryReadClock } from '../readClock';
import { LiveRunTail } from '../runs/RunTail';
import { AerialBuildView } from './AerialBuildView';
import { type AerialDetail, AerialPage } from './AerialPage';
import { buildRowModel } from './aerialModel';
import * as W from './aerialWords';

/**
 * **Machinery › Summer aerial, wired** — the page `/admin/machinery/aerial` mounts, beside the
 * sidebar the layout hands it. Its place comes from the URL (`validateAerialSearch`): `?build=` a
 * campaign id (`run-aerial.sh` prints it), `?run=` a stage row's id (the run log, the Overview's
 * feed, the old imports link, a run listed elsewhere moved here).
 *
 * - **The builds** (`machineryAerial.builds`) and **the open build** (`machineryAerial.build`, by
 *   `build` first, else by `run`) are read on Machinery's read clock (`readNow`, ten minutes); every
 *   state and age is re-read each second (`tick`) from the inputs the reads carry, by core's rule —
 *   the build page re-runs core's `aerialBuildState` on it — so the list and the page never disagree.
 * - **`?build=` with nothing under it** is the printed link opened before select's row: the page says
 *   nothing has reported yet and gives the command to carry on. **`?run=` that isn't a stage row**
 *   says so.
 * - **Every read waits on `machinery.read`**; **Mark failed** and **Wait** on `machinery.enrichment`
 *   (an aerial row's writes are gated as Enrichment's on the server): a viewer without it gets the page
 *   with no bar. A failed read is a toast with *Try again* (D268), never a note in the page.
 */
export function AerialRoute() {
  const navigate = useNavigate();
  const { can } = useRole();
  const canRead = can('machinery.read');
  const now = useMinuteNow();
  const readNow = useMachineryReadClock();
  const tick = useTickingNow(TICK_MS);
  const search = useSearch({ strict: false }) as AerialSearch;
  const build = search.build ?? null;
  const run = search.run ?? null;
  const sidebar = useMachinerySidebar('aerial');
  const detailRef = useRef<HTMLElement | null>(null);
  const liveWrites = useLiveRunWrites();
  const writes = can('machinery.enrichment') ? liveWrites : null;

  const by =
    build !== null
      ? { campaignId: build }
      : run !== null
        ? { runId: run as Id<'importRuns'> }
        : null;
  const {
    reads: listReads,
    retry: retryList,
    pending: listPending,
  } = useConsoleReadSet({
    builds: canRead ? read(api.machineryAerial.builds, { now: readNow }) : null,
  });
  const {
    reads: buildReads,
    retry: retryBuild,
    pending: buildPending,
  } = useConsoleReadSet({
    build: canRead && by !== null ? read(api.machineryAerial.build, { ...by, now: readNow }) : null,
  });
  const buildsAsked = listReads.builds as Loadable<AerialBuildsView>;
  const buildAsked = buildReads.build as Loadable<AerialBuildRead>;
  const buildsFailed = isFailed(buildsAsked);
  const buildFailed = isFailed(buildAsked);
  useFailureToast(
    buildsFailed ? { failed: true, retry: retryList, pending: listPending } : null,
    W.BUILDS_FAILED,
    'aerial-builds',
  );
  useFailureToast(
    buildFailed ? { failed: true, retry: retryBuild, pending: buildPending } : null,
    W.BUILD_FAILED,
    'aerial-build',
  );

  // A failed read keeps what the list had (the toast says it failed): a read clock's next answer
  // that errors never blanks rows already on screen.
  const lastBuilds = useRef<AerialBuildsView | null>(null);
  if (!buildsFailed && buildsAsked !== undefined) lastBuilds.current = buildsAsked;
  const builds = buildsFailed || buildsAsked === undefined ? lastBuilds.current : buildsAsked;
  const view = buildFailed || buildAsked === undefined ? undefined : buildAsked;
  // This console's own deployment (the root route's tier): a build's run lines are offered only
  // here when it recorded here; `unknown` before the backend has answered offers none.
  const consoleTier = useLoaderData({ from: '__root__' })?.tier ?? 'unknown';
  const campaignId = view?.campaignId ?? build;
  const detail: AerialDetail =
    by === null
      ? { kind: 'none' }
      : buildFailed
        ? { kind: 'failed' }
        : view === undefined
          ? { kind: 'loading' }
          : view === null && campaignId === null
            ? { kind: 'missing' }
            : {
                kind: 'page',
                node: (
                  <AerialBuildView
                    // A build opened after another starts fresh (its picked stage, its tail).
                    key={campaignId ?? ''}
                    campaignId={campaignId as string}
                    view={view}
                    now={tick}
                    tail={(t) => <LiveRunTail {...t} />}
                    writes={writes}
                    pane={detailRef}
                    initialRun={run}
                    consoleTier={consoleTier}
                  />
                ),
              };

  const go = (next: AerialSearch, replace: boolean) =>
    void navigate({
      to: '/admin/machinery/aerial',
      search: next as never,
      ...(replace && { replace: true }),
    });

  return (
    <AerialPage
      sidebar={sidebar}
      list={{
        rows: (builds?.builds ?? []).map((b) => buildRowModel(b, tick)),
        status: buildsFailed ? 'failed' : builds !== null ? 'done' : 'loading',
        more: builds?.more ?? false,
      }}
      selectedId={campaignId}
      onOpen={(id, from) => {
        go({ build: id }, by !== null);
        if (from === 'keys') detailRef.current?.focus();
      }}
      onClose={() => go({}, true)}
      detail={detail}
      now={now}
      detailRef={detailRef}
    />
  );
}

/** How often the list's states and the page's heartbeat are re-read: the heartbeat counts seconds. */
const TICK_MS = 1_000;
