import { api } from '@skating/convex/api';
import {
  ANALYTICS_ROLLUP_JOB,
  type AnalyticsJob,
  MACHINERY_READ_CLOCK_MS,
  type MetricKey,
} from '@skating/core';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useRole } from '@/lib/useRole';

import { isFailed, type Loadable, loaded, read, useConsoleReadSet } from '../../reads/consoleReads';
import { CronRunsPane } from '../crons';
import { useCronRunsRead, useFailureToast } from '../crons/CronRunsDrawer';
import { dayClock } from '../crons/cronFormat';
import type { CronRunView } from '../crons/cronViews';
import { FamilyActionBar } from '../family/FamilyActionBar';
import { FamilyCronDetail, NothingToDoYet } from '../family/FamilyCronDetail';
import {
  countLabelsOf,
  type FamilyCronState,
  runColumnsOf as familyRunColumnsOf,
  familyRunHeadline,
  nothingToDoYet,
} from '../family/familyModel';
import * as F from '../family/familyWords';
import { useFamilyPage } from '../family/useFamilyPage';
import { useLiveHealthWrites } from '../health/useHealthWrites';
import { laneOfFamily } from '../MachineryLanes';
import { useMachinerySidebar } from '../MachineryRoute';
import { useMachineryReadClock, usePacedRead } from '../readClock';
import { AnalyticsPage } from './AnalyticsPage';
import {
  type AnalyticsCatalogRead,
  byHandRowsOf,
  headTilesOf,
  type RollupLinksRead,
  rollupPartRowsOf,
  rollupRunFactsOf,
  rollupRunHeadline,
  shownRollupRunOf,
  trackingRowOf,
} from './analyticsModel';
import { type AnalyticsSearch, searchOfSelection, selectionOf } from './analyticsSearch';
import { type AnalyticsSpecInputs, analyticsSpecOf } from './analyticsSpec';
import * as A from './analyticsWords';
import { ByHandPane } from './tracking/ByHandPane';
import { TrackingPane } from './tracking/TrackingPane';

/**
 * **Machinery › Analytics, wired** (B01-8h-1; W-A) — the page `/admin/machinery/analytics` mounts:
 *
 * - **The URL's search** (`analyticsSearch`): the row selected (`job`, `show`, else *What we
 *   track*), a rollup run (`run`), a metric's 14 days (`metric`). A row chosen from the list pushes
 *   history when nothing was open (Back closes it on a phone); a change while one is open replaces.
 * - **The family scaffold's reads** (`useFamilyPage`): the console's one Health summary (the five
 *   crons' verdicts, schedules and last runs; never a read of its own) and
 *   `machineryFamily.days`/`today` for `analytics`.
 * - **`machineryAnalytics.catalog({})`, once, paced at ten minutes** (`usePacedRead`, Machinery's
 *   read clock) for the head, the list's *What we track* and *By hand* rows, W-B's `TrackingPane`
 *   (handed the answer and the read clock's `now`) and the rollup's newest run's parts
 *   (`catalog.lastRollup`).
 * - **The rollup's runs** (`machineryCrons.runsPage` through the scaffold's runs read, only while
 *   the rollup is shown — the same read its runs pane makes): the shown run's counts and what it
 *   still owes for *Reported back*, and the start of a run the URL names.
 *   **`machineryAnalytics.links({ startedAt })`** only while the rollup's detail shows a run older
 *   than the newest.
 * - **The press**: the rollup's *Run now* is Health's (`useLiveHealthWrites`, `machinery.crons`; its
 *   refusal a toast); the other four say *Runs on schedule only* and why.
 *
 * Every read failure is a toast with *Try again* (D268), and what it held is not drawn as current:
 * the tiles and the parts go back to their skeletons, never a zero or *Never written*. Every read
 * waits on `machinery.read`. Nothing here sends an event.
 */

/** How long `catalog` rests after an answer that moved: Machinery's read clock. */
export const ANALYTICS_PACE_MS = MACHINERY_READ_CLOCK_MS;

const PATH = '/admin/machinery/analytics';
const same = <T,>(a: T, b: T) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** Anything beyond the page itself in the URL: a row's detail is open. */
const anyOpen = (s: AnalyticsSearch) =>
  s.job !== undefined || s.show !== undefined || s.metric !== undefined;

/** The newest run as the runs read has it: its start, and whether every part has reported. */
export function rollupPhaseOf(
  run: Pick<CronRunView, 'startedAt' | 'counts'> | undefined,
): string | null {
  if (run === undefined) return null;
  const c = run.counts ?? {};
  const reported = (c.linksDone ?? 0) + (c.linksFailed ?? 0);
  return `${run.startedAt}:${reported >= (c.links ?? 0) ? 'done' : 'open'}`;
}

/** The same for the run `catalog` holds, judged against that run's part count. */
export function heldRollupPhaseOf(
  held: RollupLinksRead | null | undefined,
  run: Pick<CronRunView, 'startedAt' | 'counts'> | undefined,
): string | null {
  if (held == null) return null;
  const parts =
    run !== undefined && run.startedAt === held.startedAt ? (run.counts?.links ?? 0) : 0;
  return `${held.startedAt}:${held.more || held.links.length >= parts ? 'done' : 'open'}`;
}

export function AnalyticsRoute(): ReactNode {
  const navigate = useNavigate();
  const { can } = useRole();
  const canRead = can('machinery.read');
  const clock = useMachineryReadClock();
  const search = useSearch({ strict: false }) as AnalyticsSearch;
  const selection = selectionOf(search);
  const rollupShown = selection.kind === 'job' && selection.job === ANALYTICS_ROLLUP_JOB;

  // ── `catalog`, once, paced ──
  const [askCatalog, setAskCatalog] = useState(true);
  const { reads } = useConsoleReadSet({
    catalog: canRead && askCatalog ? read(api.machineryAnalytics.catalog, {}) : null,
  });
  const catalogAsked = reads.catalog as Loadable<AnalyticsCatalogRead>;
  useFailureToast(
    isFailed(catalogAsked) ? catalogAsked : null,
    A.CATALOG_FAILED,
    'analytics-catalog',
  );
  const pacedCatalog = usePacedRead(loaded(catalogAsked), ANALYTICS_PACE_MS, same);
  if (pacedCatalog.ask !== askCatalog) setAskCatalog(pacedCatalog.ask);
  // A failed answer is never drawn as current, even one held from before.
  const catalog = isFailed(catalogAsked) ? undefined : pacedCatalog.value;

  // ── The rollup's runs, and an older run's parts ──
  const runsRead = useCronRunsRead(ANALYTICS_ROLLUP_JOB, 'all', canRead && rollupShown);
  const runs = runsRead.rows as readonly CronRunView[] | undefined;
  const shownRun = rollupShown
    ? shownRollupRunOf(catalog?.lastRollup, runs, search.run)
    : ({ kind: 'newest' } as const);
  const olderAt = shownRun.kind === 'older' ? shownRun.startedAt : null;
  // The runs read is live while the rollup shows; `catalog` rests ten minutes after a change. When
  // the runs read has a newer run than `catalog`'s, or that run has finished reporting while
  // `catalog` still holds it part-filled, the rest ends: at most two reads a run, so the parts and
  // their tiles never sit behind *Reported back* (a press of *Run now* lands the same way).
  const wakeCatalog = pacedCatalog.wake;
  const runsPhase = rollupPhaseOf(runs?.[0]);
  const heldPhase = heldRollupPhaseOf(catalog?.lastRollup, runs?.[0]);
  useEffect(() => {
    if (runsPhase !== null && runsPhase !== heldPhase) wakeCatalog();
  }, [runsPhase, heldPhase, wakeCatalog]);
  const { reads: linkReads } = useConsoleReadSet({
    links:
      canRead && olderAt !== null
        ? read(api.machineryAnalytics.links, { startedAt: olderAt })
        : null,
  });
  const linksAsked = linkReads.links as Loadable<RollupLinksRead> | undefined;
  useFailureToast(
    linksAsked !== undefined && isFailed(linksAsked) ? linksAsked : null,
    A.LINKS_FAILED,
    'analytics-links',
  );
  const olderLinks =
    olderAt === null || linksAsked === undefined || isFailed(linksAsked)
      ? undefined
      : loaded(linksAsked);

  // ── The shown run's parts and figures (the newest's from `catalog`, an older one's read) ──
  const inputs = useMemo((): Omit<AnalyticsSpecInputs, 'narrow' | 'partsTitle'> => {
    const links =
      olderAt !== null ? olderLinks : catalog === undefined ? undefined : catalog.lastRollup;
    const facts = links == null ? undefined : rollupRunFactsOf(links);
    return {
      catalog,
      rollup: facts,
      rollupRun:
        facts === undefined ? undefined : runs?.find((r) => r.startedAt === facts.startedAt),
      parts: links === undefined ? undefined : links === null ? null : rollupPartRowsOf(links),
      partsMore: links?.more ?? false,
    };
  }, [catalog, olderLinks, olderAt, runs]);
  const spec = useMemo(() => analyticsSpecOf({ ...inputs, partsTitle: A.PARTS_TITLE }), [inputs]);

  // ── The scaffold ──
  const data = useFamilyPage(spec);
  const sidebar = useMachinerySidebar(laneOfFamily('analytics'));
  const liveWrites = useLiveHealthWrites();
  const writes = can('machinery.crons') ? liveWrites : null;
  const detailRef = useRef<HTMLElement | null>(null);

  const go = useCallback(
    (next: AnalyticsSearch, replace: boolean) =>
      void navigate({ to: PATH, search: next as never, ...(replace && { replace: true }) }),
    [navigate],
  );

  const cronDetail = (cron: FamilyCronState<AnalyticsJob>, { narrow }: { narrow: boolean }) => {
    const partsTitle =
      olderAt === null ? A.PARTS_TITLE : A.partsOfRun(dayClock(olderAt, data.now, data.timeZone));
    const shownSpec = analyticsSpecOf({ ...inputs, partsTitle, narrow });
    const labels = countLabelsOf(shownSpec, cron.job);
    const rollup = cron.job === ANALYTICS_ROLLUP_JOB;
    return (
      <FamilyCronDetail
        spec={shownSpec}
        cron={cron}
        runs={
          nothingToDoYet(cron.cron) ? (
            <NothingToDoYet />
          ) : (
            <CronRunsPane
              key={cron.job}
              job={cron.job}
              filters
              columnsOf={() => familyRunColumnsOf(shownSpec, cron.job)}
              narrow={narrow}
              emptyLabel={F.EMPTY_RUNS}
              headlineOf={(run) =>
                rollup ? rollupRunHeadline(run) : familyRunHeadline(run, labels)
              }
              countLabels={labels}
              {...(search.run !== undefined && { openRun: search.run })}
            />
          )
        }
        actions={
          <FamilyActionBar
            // One bar a cron: a press still out on one never leaves another's busy.
            key={cron.job}
            action={shownSpec.actionOf(cron.job)}
            noun={A.BAR_NOUN[cron.job]}
            summary={data.summary}
            writes={writes}
            pane={detailRef}
          />
        }
      />
    );
  };

  return (
    <AnalyticsPage
      search={search}
      selection={selection}
      onSelect={(next) => go(searchOfSelection(next), anyOpen(search))}
      onBack={() => go({}, true)}
      trackingPane={
        <TrackingPane
          catalog={catalog}
          now={clock}
          metric={search.metric}
          onMetric={(metric: MetricKey | undefined) => {
            const { metric: _drop, ...rest } = search;
            // Opening a metric's days pushes (Back closes them); changing or closing replaces.
            go(
              metric === undefined ? rest : { ...rest, metric },
              search.metric !== undefined || metric === undefined,
            );
          }}
        />
      }
      byHandPane={selection.kind === 'byHand' ? <ByHandPane which={selection.which} /> : null}
      sidebar={sidebar}
      data={data}
      tiles={headTilesOf({
        catalog,
        crons: data.status === 'view' ? data.crons : null,
        now: data.now,
        ...(data.timeZone !== undefined && { timeZone: data.timeZone }),
      })}
      tracking={trackingRowOf(catalog, clock)}
      byHand={byHandRowsOf(catalog)}
      cronDetail={cronDetail}
      detailRef={detailRef}
    />
  );
}
