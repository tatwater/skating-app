import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { Link, useLoaderData, useNavigate, useSearch } from '@tanstack/react-router';
import { type RefObject, useEffect, useMemo, useRef, useState } from 'react';

import { useRole } from '@/lib/useRole';

import { useTickingNow } from '../../body/tabs/tabParts';
import { isFailed, type Loadable, loaded, read, useConsoleReadSet } from '../../reads/consoleReads';
import { useMinuteNow } from '../../shell/presence';
import { zoneNote } from '../../shell/timeWords';
import { type RunWrites, useLiveRunWrites } from '../actions/useRunWrites';
import { useFailureToast } from '../crons/CronRunsDrawer';
import type { EnrichmentSearch } from '../enrichmentSearch';
import { rowsAt } from '../liveness';
import { useMachinerySidebar } from '../MachineryRoute';
import type { RunRead } from '../machineryTypes';
import { METER_PACE_MS, useMachineryReadClock, usePacedRead } from '../readClock';
import { LiveAfterwards } from '../runs/Afterwards';
import type { RunDetailState, RunPages } from '../runs/RunDetail';
import { RunsView } from '../runs/RunsView';
import { LiveRunTail } from '../runs/RunTail';
import { useRunList } from '../runs/runListRead';
import { useRunReadToasts } from '../runs/runReadToasts';
import { withMonths } from '../runs/runRows';
import { EnrichmentHead } from './EnrichmentHead';
import { EnrichmentRunView, type StepsState } from './EnrichmentRunView';
import {
  ENRICHMENT_LOOK,
  type EnrichmentHeadView,
  type EnrichmentStepsView,
  type HeadModel,
  headModel,
  listingOfRun,
  sameHead,
} from './enrichmentModel';
import * as W from './enrichmentWords';

/**
 * **Machinery › Enrichment, wired** — the page `/admin/machinery/enrichment` mounts, beside the
 * sidebar the layout hands it. Its place comes from the URL (`run`; `validateEnrichmentSearch`).
 *
 * - **The head** (`machineryEnrichment.head`, the library's stored counts) is read on Machinery's
 *   read clock and **paced** (`usePacedRead`): drawn at a change, then let go a minute, so a campaign
 *   patching the counts reruns it at most once a minute per tab; idle, six times an hour.
 * - **The list** is the shared one (`useRunList('enrichment')`), on the read clock, its states
 *   re-read every second from the inputs its rows carry.
 * - **The open run** (`machineryRuns.run`, on the read clock) and its **Steps**
 *   (`machineryEnrichment.steps`, no clock: it computes nothing from the time). A run that lists on
 *   Corpus — an old imports-page link, a campaign's pass — is **replaced onto Corpus's page**; a
 *   summer aerial stage row (listed here until B05-3) onto Summer aerial's, which opens its build.
 * - **Every read waits on `machinery.read`**; **Mark failed** and **Wait** on `machinery.enrichment`
 *   (the run writes Corpus uses, gated by the run's listing on the server): a viewer without it gets
 *   the page with no bar. A failed read is a toast with *Try again* (D268).
 * - **Three clocks**, as Corpus's: the reads' ten minutes (`readNow`), the months' minute (`now`),
 *   and the second (`tick`) every state and age is re-read on.
 */
export function EnrichmentRoute() {
  const navigate = useNavigate();
  const { can } = useRole();
  const canRead = can('machinery.read');
  const now = useMinuteNow();
  const readNow = useMachineryReadClock();
  const tick = useTickingNow(TICK_MS);
  const search = useSearch({ strict: false }) as EnrichmentSearch;
  const runId = search.run ?? null;
  const sidebar = useMachinerySidebar('enrichment');
  const detailRef = useRef<HTMLElement | null>(null);
  const liveWrites = useLiveRunWrites();
  const writes = can('machinery.enrichment') ? liveWrites : null;

  // ── The head, paced ──
  const [pace, setPace] = useState(true);
  const { reads: headReads } = useConsoleReadSet({
    head: canRead && pace ? read(api.machineryEnrichment.head, { now: readNow }) : null,
  });
  const headAsked = headReads.head as Loadable<EnrichmentHeadView>;
  const paced = usePacedRead(loaded(headAsked), METER_PACE_MS, sameHead);
  if (paced.ask !== pace) setPace(paced.ask);
  useFailureToast(isFailed(headAsked) ? headAsked : null, W.HEAD_FAILED, 'enrichment-head');
  const headView = isFailed(headAsked) ? undefined : paced.value;
  const head = headModel(headView);

  // ── The list ──
  const { chain, joined } = useRunList('enrichment', canRead, readNow);

  // ── The open run, and its steps ──
  const {
    reads: runReads,
    retry: retryRun,
    pending: runPending,
  } = useConsoleReadSet({
    run:
      canRead && runId !== null
        ? read(api.machineryRuns.run, { runId: runId as Id<'importRuns'>, now: readNow })
        : null,
  });
  const runAsked = runReads.run as Loadable<RunRead>;
  const runValue = loaded(runAsked);
  const lane = runValue == null ? null : listingOfRun(runValue.doc);
  // A run listed elsewhere moves there: Corpus's, or a summer aerial stage row's build (B05-3).
  const elsewhere = lane === 'corpus' || lane === 'aerial' ? lane : null;
  const movesAway = elsewhere !== null;
  useEffect(() => {
    if (elsewhere === null || runId === null) return;
    void navigate({
      to: elsewhere === 'aerial' ? '/admin/machinery/aerial' : '/admin/machinery/corpus',
      search: { run: runId } as never,
      replace: true,
    });
  }, [elsewhere, runId, navigate]);
  const { reads: stepReads } = useConsoleReadSet({
    steps:
      canRead && runValue != null && !movesAway
        ? read(api.machineryEnrichment.steps, { runId: runValue.doc._id })
        : null,
  });
  const stepsAsked = stepReads.steps as Loadable<EnrichmentStepsView>;
  useFailureToast(isFailed(stepsAsked) ? stepsAsked : null, W.STEPS_FAILED, 'enrichment-steps');
  const steps: StepsState = isFailed(stepsAsked)
    ? { kind: 'failed' }
    : stepsAsked === undefined
      ? { kind: 'loading' }
      : { kind: 'view', view: stepsAsked };

  const detail: RunDetailState =
    runId === null
      ? { kind: 'none' }
      : isFailed(runAsked)
        ? { kind: 'failed', retry: retryRun, retrying: runPending }
        : runAsked === undefined || movesAway
          ? { kind: 'loading' }
          : runAsked === null
            ? { kind: 'missing' }
            : { kind: 'run', view: runAsked };

  const pages = useLivePages(tick, writes, detailRef, steps, head, headView?.depthBySource);
  const go = (next: string | null, replace: boolean) =>
    void navigate({
      to: '/admin/machinery/enrichment',
      search: (next === null ? {} : { run: next }) as never,
      ...(replace && { replace: true }),
    });

  useRunReadToasts('enrichment', { joined, retry: chain.retry, retrying: chain.retrying }, detail);

  return (
    <RunsView
      lane="enrichment"
      sidebar={sidebar}
      head={(narrow) => (
        <EnrichmentHead
          head={head}
          narrow={narrow}
          zone={zoneNote(now)}
          corpusLink={
            <Link
              to="/admin/machinery/corpus"
              className="text-kick leading-none font-semibold tracking-kick text-fg2 uppercase"
            >
              {W.TO_CORPUS}
            </Link>
          }
          waitingLink={
            can('corpus.read') ? (
              <Link
                to="/admin/corpus"
                search={{ curation: 'enrichment' } as never}
                className="text-assist text-fg2"
              >
                {W.WAITING_LINK}
              </Link>
            ) : undefined
          }
        />
      )}
      list={{
        entries: withMonths(rowsAt(joined.rows, tick), now, undefined, ENRICHMENT_LOOK),
        status: joined.status,
        indexed: joined.indexed,
      }}
      onLoadMore={chain.loadMore}
      selectedId={runId !== null && joined.rows.some((r) => r.id === runId) ? runId : null}
      onOpen={(id, from) => {
        go(id, runId !== null);
        if (from === 'keys') detailRef.current?.focus();
      }}
      onClose={() => go(null, true)}
      detail={detail}
      pages={pages}
      now={now}
      detailRef={detailRef}
    />
  );
}

/** How often the list's states and the page's heartbeat are re-read: the heartbeat counts seconds. */
const TICK_MS = 1_000;

/** The live run page: the tail and *Afterwards* read from Convex, the steps and the head handed down. */
function useLivePages(
  now: number,
  writes: RunWrites | null,
  pane: RefObject<HTMLElement | null>,
  steps: StepsState,
  head: HeadModel,
  bySource: EnrichmentHeadView['depthBySource'] | undefined,
): RunPages {
  // This console's own deployment (the root route's tier): *Run it again* and the *Steps* commands
  // are offered only for it, and none before it has answered (D474).
  const consoleTier = useLoaderData({ from: '__root__' })?.tier ?? 'unknown';
  return useMemo(
    () => ({
      // Enrichment lists no campaign; a campaign row opened here is replaced onto Corpus.
      campaign: () => null,
      run: (view) => (
        <EnrichmentRunView
          view={view}
          now={now}
          consoleTier={consoleTier}
          tail={(t) => <LiveRunTail {...t} />}
          afterwards={(a) => <LiveAfterwards {...a} />}
          steps={steps}
          head={head}
          bySource={bySource}
          writes={writes}
          pane={pane}
        />
      ),
    }),
    [now, consoleTier, writes, pane, steps, head, bySource],
  );
}
