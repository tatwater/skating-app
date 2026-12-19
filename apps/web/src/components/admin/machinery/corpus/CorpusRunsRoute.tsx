import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { Link, useLoaderData, useNavigate, useSearch } from '@tanstack/react-router';
import { type RefObject, useEffect, useMemo, useRef } from 'react';

import { useRole } from '@/lib/useRole';

import { useTickingNow } from '../../body/tabs/tabParts';
import { isFailed, type Loadable, loaded, read, useConsoleReadSet } from '../../reads/consoleReads';
import { useMinuteNow } from '../../shell/presence';
import { type RunWrites, useLiveRunWrites } from '../actions/useRunWrites';
import { listingOfRun } from '../enrichment/enrichmentModel';
import { rowsAt } from '../liveness';
import { useMachinerySidebar } from '../MachineryRoute';
import {
  isOpen,
  type MachineryPlace,
  type MachinerySearch,
  placeOf,
  searchOf,
} from '../machinerySearch';
import type { CampaignRead, RunRead, RunRowView } from '../machineryTypes';
import { useMachineryReadClock } from '../readClock';
import { LiveAfterwards } from '../runs/Afterwards';
import type { RunDetailState, RunPages } from '../runs/RunDetail';
import { RunsView } from '../runs/RunsView';
import { LiveRunTail } from '../runs/RunTail';
import { joinRuns, RUN_PAGE_SIZE, useRunList } from '../runs/runListRead';
import { useRunReadToasts } from '../runs/runReadToasts';
import { withMonths } from '../runs/runRows';
import { CampaignView } from './CampaignView';
import { type CommandBuilders, coreCommandsOn } from './machineModel';
import { RunView } from './RunView';

/**
 * **Machinery › Corpus, wired** — the page `/admin/machinery/corpus` mounts, beside the sidebar the
 * layout hands it. Its place comes from the URL (`campaign`, `run`; validated by
 * `validateMachinerySearch`); the list and the open run come through the console's one read layer.
 *
 * - **The list is read on the minute**, its cursor chain kept: a run going late is a change in the
 *   clock, not in any row, so the clock moving on re-asks each page where it stands rather than
 *   holding a stale verdict (the server rounds and clamps it, `callerNow`).
 * - **A campaign row opens by its campaign id** (`?campaign=`, the URL `run-corpus.sh` prints);
 *   **a pass by its run id** (`?run=`). A `?run=` that names a campaign row (an audit feed's link to
 *   a marked campaign) opens the campaign page, read by its id. A `?run=` that names a run listed on
 *   Enrichment (a person's audit row on one, the Overview's import row) is **replaced onto
 *   Enrichment's page**, as Enrichment sends a Corpus run here.
 * - **Every change of place is a navigation**, so the back button, a reload and a shared link put
 *   the page back as it was; opening a run beside one already open replaces the entry.
 * - **Every read waits on `machinery.read`**; a viewer without it reads nothing. **The actions wait
 *   on `machinery.corpus`**: a viewer without it gets the pages with no action bar.
 * - **Three clocks.** The reads ask on Machinery's read clock (`readNow`, ten minutes: the free
 *   plan); the months and the pages' write paths use the minute (`now`); the list's states and the pages' heartbeat
 *   and ages are re-read every second (`tick`) from the inputs each read carries, by core's rule
 *   through `../liveness` — one re-reading for the list and the page, so the two never disagree.
 *
 * `pages` overrides the live run pages (a test's own).
 */
export function CorpusRunsRoute({ pages }: { pages?: RunPages } = {}) {
  const navigate = useNavigate();
  const { can } = useRole();
  const canRead = can('machinery.read');
  const now = useMinuteNow();
  // The reads' clock: ten minutes (the rows' and pages' states are re-read on `tick`).
  const readNow = useMachineryReadClock();
  const tick = useTickingNow(TICK_MS);
  const place = placeOf(useSearch({ strict: false }) as MachinerySearch);
  const sidebar = useMachinerySidebar('corpus');
  const detailRef = useRef<HTMLElement | null>(null);
  const liveWrites = useLiveRunWrites();
  const writes = can('machinery.corpus') ? liveWrites : null;
  const livePages = useLivePages(tick, writes, detailRef);

  // ── The list ──
  const { chain, joined } = useRunList('corpus', canRead, readNow);

  // ── The open run ──
  const target = detailTarget(place, joined.rows);
  const {
    reads: runReads,
    retry: retryRun,
    pending: runPending,
  } = useConsoleReadSet({
    run:
      canRead && target.run !== null
        ? read(api.machineryRuns.run, { runId: target.run as Id<'importRuns'>, now: readNow })
        : null,
  });
  const runValue = loaded(runReads.run as Loadable<RunRead>);
  // A run that lists on Enrichment (a person's audit row on one, the Overview's import row) is
  // replaced onto Enrichment's page, as Enrichment sends a Corpus run here; a summer aerial stage
  // row (B05-3) onto Summer aerial's, which opens the build it belongs to.
  const listing = runValue == null ? null : (runValue.listedIn ?? listingOfRun(runValue.doc));
  const elsewhere = listing === 'enrichment' || listing === 'aerial' ? listing : null;
  const movesAway = elsewhere !== null;
  const runToMove = movesAway ? target.run : null;
  useEffect(() => {
    if (runToMove === null || elsewhere === null) return;
    void navigate({
      to: elsewhere === 'aerial' ? '/admin/machinery/aerial' : '/admin/machinery/enrichment',
      search: { run: runToMove } as never,
      replace: true,
    });
  }, [runToMove, elsewhere, navigate]);
  const campaignBy = campaignArgs(place, target, runValue);
  const {
    reads: campaignReads,
    retry: retryCampaign,
    pending: campaignPending,
  } = useConsoleReadSet({
    campaign:
      canRead && campaignBy !== null
        ? read(api.machineryRuns.campaign, { ...campaignBy, now: readNow })
        : null,
  });

  const detail: RunDetailState =
    campaignBy !== null
      ? stateOf(
          campaignReads.campaign as Loadable<CampaignRead>,
          retryCampaign,
          campaignPending,
          (view) => ({
            kind: 'campaign',
            view,
          }),
        )
      : target.run !== null
        ? movesAway
          ? { kind: 'loading' }
          : stateOf(runReads.run as Loadable<RunRead>, retryRun, runPending, (view) => ({
              kind: 'run',
              view,
            }))
        : { kind: 'none' };

  // ── Navigation ──
  const go = (next: MachineryPlace, replace: boolean) =>
    void navigate({
      to: '/admin/machinery/corpus',
      search: searchOf(next) as never,
      ...(replace && { replace: true }),
    });

  useRunReadToasts('corpus', { joined, retry: chain.retry, retrying: chain.retrying }, detail);

  return (
    <RunsView
      lane="corpus"
      sidebar={sidebar}
      list={{
        entries: withMonths(rowsAt(joined.rows, tick), now),
        status: joined.status,
        indexed: joined.indexed,
      }}
      onLoadMore={chain.loadMore}
      selectedId={selectedRow(place, joined.rows, runValue)}
      onOpen={(id, from) => {
        go(placeForRow(id), isOpen(place));
        if (from === 'keys') detailRef.current?.focus();
      }}
      onClose={() => go({ campaign: null, run: null }, true)}
      detail={detail}
      pages={pages ?? livePages}
      now={now}
      detailRef={detailRef}
    />
  );
}

/** How often the list's states and the pages' heartbeat are re-read: the heartbeat counts seconds. */
const TICK_MS = 1_000;

/**
 * Core's command builders on this console's own deployment: the root route's tier, asked of the
 * backend itself (`lib/deploymentTier`); `unknown` (no commands) before it has answered. A campaign
 * copied here from another deployment gets no command, only where it ran (D473).
 */
function useConsoleCommands(): CommandBuilders {
  const tier = useLoaderData({ from: '__root__' })?.tier ?? 'unknown';
  return useMemo(() => coreCommandsOn(tier), [tier]);
}

/** The live run pages: the tail read from Convex, the writes (or none), the campaign link. */
function useLivePages(
  now: number,
  writes: RunWrites | null,
  pane: RefObject<HTMLElement | null>,
): RunPages {
  const commands = useConsoleCommands();
  return useMemo(
    () => ({
      campaign: (view) => (
        <CampaignView
          view={view}
          now={now}
          tail={(t) => <LiveRunTail {...t} />}
          afterwards={(a) => <LiveAfterwards {...a} />}
          writes={writes}
          pane={pane}
          commands={commands}
        />
      ),
      run: (view) => (
        <RunView
          view={view}
          now={now}
          tail={(t) => <LiveRunTail {...t} />}
          afterwards={(a) => <LiveAfterwards {...a} />}
          writes={writes}
          pane={pane}
          commands={commands}
          linkToRun={(id, label) => (
            <Link
              to="/admin/machinery/corpus"
              search={searchOf({ campaign: null, run: id }) as never}
              className="text-assist text-fg2"
            >
              {label}
            </Link>
          )}
        />
      ),
    }),
    [now, writes, pane, commands],
  );
}

export { joinRuns, RUN_PAGE_SIZE };

/**
 * The place a row opens: always its own row, by its run id — a campaign's too. A campaign id can be
 * run again, and `?campaign=` opens the id's newest campaign (the script's printed link), so an older
 * row opened by its campaign id would show another campaign's passes and log.
 */
export function placeForRow(id: string): MachineryPlace {
  return { campaign: null, run: id };
}

/** What the open place reads: a run by its id (unless the list already says it is a campaign). */
export function detailTarget(
  place: MachineryPlace,
  rows: readonly RunRowView[],
): { run: string | null; runIsCampaign: boolean } {
  if (place.run === null) return { run: null, runIsCampaign: false };
  const row = rows.find((r) => r.id === place.run);
  return row?.kind === 'campaign'
    ? { run: null, runIsCampaign: true }
    : { run: place.run, runIsCampaign: false };
}

/**
 * How the campaign page is read, or `null` for none: by the run's id when `?run=` names a campaign
 * row (the list says so, or the run read does), else by `?campaign=` when no run is open.
 */
export function campaignArgs(
  place: MachineryPlace,
  target: { runIsCampaign: boolean },
  run: RunRead | undefined,
): { runId: Id<'importRuns'> } | { campaignId: string } | null {
  if (place.run !== null) {
    const isCampaign = target.runIsCampaign || run?.doc.kind === 'corpus_campaign';
    return isCampaign ? { runId: place.run as Id<'importRuns'> } : null;
  }
  return place.campaign !== null ? { campaignId: place.campaign } : null;
}

/** A detail read's state: on its way, failed, not there, or its page. */
function stateOf<T>(
  value: Loadable<T | null>,
  retry: () => void,
  retrying: boolean,
  page: (view: T) => RunDetailState,
): RunDetailState {
  if (isFailed(value)) return { kind: 'failed', retry, retrying };
  if (value === undefined) return { kind: 'loading' };
  if (value === null) return { kind: 'missing' };
  return page(value);
}

/**
 * The list's open row: the run's own row; for a pass open under its campaign, the campaign's row;
 * for a campaign open by its id, its row.
 */
export function selectedRow(
  place: MachineryPlace,
  rows: readonly RunRowView[],
  run: RunRead | undefined,
): string | null {
  if (place.run !== null) {
    if (rows.some((r) => r.id === place.run)) return place.run;
    const parent = run?.parent?.id;
    if (parent !== undefined && rows.some((r) => r.id === parent)) return parent;
  }
  if (place.campaign !== null) {
    return rows.find((r) => r.kind === 'campaign' && r.campaignId === place.campaign)?.id ?? null;
  }
  return null;
}
