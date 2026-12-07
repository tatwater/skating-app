import { api } from '@skating/convex/api';
import {
  ROLLOVER_JOB_KEY,
  ROLLOVER_JOBS,
  ROLLOVER_STANDING_JOB,
  type RolloverJob,
  rolloverCountdown,
} from '@skating/core';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { type ReactNode, useCallback, useMemo } from 'react';

import { ScheduleOnlyBar } from '@/components/kit/schedule-only-bar';
import { useRole } from '@/lib/useRole';

import { useTickingNow } from '../../body/tabs/tabParts';
import { isFailed, type Loadable, loaded, read, useConsoleReadSet } from '../../reads/consoleReads';
import { CronRunsDrawer, useFailureToast } from '../crons/CronRunsDrawer';
import { familyCountsOf } from '../family/familyModel';
import { readingOf } from '../health/healthModel';
import { useHealthSummary } from '../healthSummary';
import { laneOfFamily } from '../MachineryLanes';
import { useMachinerySidebar } from '../MachineryRoute';
import { useMachineryReadClock } from '../readClock';
import { scheduleOnlyLine } from '../words/machineryWords';
import { RolloversPage } from './RolloversPage';
import type { RolloverSeasonsRead } from './rolloversModel';
import { detailInputOf, firstSeasonOf, stripRangeOf } from './rolloversPageModel';
import { type RolloversSearch, type RolloversSelection, selectionOf } from './rolloversSearch';
import * as R from './rolloversWords';
import { RolloverPresses } from './season/RolloverPresses';
import { SeasonDetail } from './season/SeasonDetail';

/**
 * **Machinery › Rollovers, wired** (B01-8h-2; W-A) — the page `/admin/machinery/rollovers` mounts:
 *
 * - **The URL's search** (`rolloversSearch`): the row selected (`season`, or a *By hand* `walk`;
 *   else the list's first row — this July's season inside the window, the coming July's otherwise),
 *   the going-dormant list's `page`, and the runs drawer's `job` and `run`. A row chosen from the
 *   list pushes history when nothing was open (Back closes it on a phone); a change while one is
 *   open replaces.
 * - **The console's one Health summary** (`useHealthSummary`, never a read of its own): the two
 *   crons' verdicts, schedules and last checks, re-read on the page's clock.
 * - **`machineryRollovers.seasons({ season })`, mounted once**, no pacing — it changes only in July
 *   and on a press. `season` is core's `rolloverCountdown(clock).current` on Machinery's ten-minute
 *   read clock, so the subscription's argument changes once a year. The read carries no clock:
 *   every liveness and countdown is judged on the page's clock (`now`, the browser's, each second),
 *   which costs no execution.
 * - **The runs** through the scaffold's drawer (`machineryCrons.*`, read only while it is open, on
 *   the URL's `job`): two tabs, the strip's 35 days, *Runs on schedule only* and why in each foot
 *   (neither check is one Health can press).
 * - **W-B's slots**: `season/SeasonDetail`, mounted only once `seasons` has answered (its `row: null`
 *   means *outside the read's range*, never *loading*), handed the selected season's row — or, for a
 *   *By hand* row, the dry run and its season's row (for *Use counts from*), or the standing seed —
 *   `now`, the URL's `page` and its setter (paging replaces: it isn't Back-worthy); and
 *   `season/RolloverPresses` (one per job row), whose landing selects the season it moved
 *   (`onSelect`, dropping the list's page).
 *
 * Every read failure is a toast with *Try again* (D268), and what it held is not drawn as current.
 * Every read waits on `machinery.read`. Nothing here sends an event.
 */

const PATH = '/admin/machinery/rollovers';

/** Anything selected in the URL: a row's detail is open. */
const anyOpen = (s: RolloversSearch) => s.season !== undefined || s.walk !== undefined;

/** A selection's place in the URL (the drawer and the list's page dropped). */
export const searchOfSelection = (selection: RolloversSelection): RolloversSearch =>
  selection.kind === 'walk' ? { walk: selection.runId } : { season: selection.season };

export function RolloversRoute(): ReactNode {
  const navigate = useNavigate();
  const { can } = useRole();
  const canRead = can('machinery.read');
  const clock = useMachineryReadClock();
  const now = useTickingNow(1_000);
  const search = useSearch({ strict: false }) as RolloversSearch;

  // ── `seasons`, once ──
  const season = rolloverCountdown(clock).current;
  const { reads } = useConsoleReadSet({
    seasons: canRead ? read(api.machineryRollovers.seasons, { season }) : null,
  });
  const asked = reads.seasons as Loadable<RolloverSeasonsRead> | undefined;
  useFailureToast(
    asked !== undefined && isFailed(asked) ? asked : null,
    R.SEASONS_FAILED,
    'rollovers-seasons',
  );
  // A failed answer is never drawn as current, even one held from before.
  const seasons: RolloverSeasonsRead | null | undefined =
    asked === undefined ? undefined : isFailed(asked) ? null : loaded(asked);

  // ── The summary's two crons ──
  const { summary, failed } = useHealthSummary();
  const crons = useMemo(
    () =>
      summary === undefined
        ? failed === true
          ? null
          : undefined
        : summary.crons.filter((c) => (ROLLOVER_JOBS as readonly string[]).includes(c.job)),
    [summary, failed],
  );
  const counts = familyCountsOf((crons ?? []).map((c) => ({ verdict: readingOf(c, now).verdict })));
  const sidebar = useMachinerySidebar(laneOfFamily('rollovers'));

  const selection = selectionOf(search, firstSeasonOf(seasons, now));
  const go = useCallback(
    (next: RolloversSearch, replace: boolean) =>
      void navigate({ to: PATH, search: next as never, ...(replace && { replace: true }) }),
    [navigate],
  );

  // `rest` drops the drawer's place: closing it, or a tab change, leaves the named run behind.
  const { job, run, ...rest } = search;
  const drawer = (
    <CronRunsDrawer
      job={job ?? ROLLOVER_STANDING_JOB}
      open={job !== undefined}
      {...(run !== undefined && { openRun: run })}
      onClose={() => go(rest, true)}
      tabs={ROLLOVER_JOBS}
      onJobChange={(next) => go({ ...rest, job: next as RolloverJob }, true)}
      pipeline={R.DRAWER_PIPELINE}
      labelOf={(name) => R.CRON_TAB[ROLLOVER_JOB_KEY[name as RolloverJob]] ?? name}
      stripRangeOf={stripRangeOf}
      countLabels={R.COUNT_LABELS}
      footOf={(name) => {
        const key = ROLLOVER_JOB_KEY[name as RolloverJob];
        return key === undefined ? null : (
          <ScheduleOnlyBar
            data-slot="drawer-schedule-only"
            floating={false}
            label={R.CRON_BAR}
            text={scheduleOnlyLine(R.SCHEDULE_ONLY_REASON[key])}
          />
        );
      }}
    />
  );

  const onSelect = (next: RolloversSelection) => go(searchOfSelection(next), anyOpen(search));
  const detail = detailInputOf(seasons, selection);
  return (
    <RolloversPage
      search={search}
      selection={selection}
      now={now}
      seasons={seasons}
      onSelect={onSelect}
      onRuns={(nextJob, run) => {
        if (nextJob == null) go(rest, true);
        else go({ ...rest, job: nextJob, ...(run !== undefined && { run }) }, false);
      }}
      onBack={() => go({}, true)}
      seasonDetail={
        // Only once `seasons` has answered: `row: null` is "outside the read's range", never loading.
        detail === null ? null : (
          <SeasonDetail
            key={selection.kind === 'season' ? `s${selection.season}` : `w${selection.runId}`}
            selection={selection}
            row={detail.row}
            walk={detail.walk}
            seed={detail.seed}
            now={now}
            page={search.page ?? 0}
            onPage={(page) => go({ ...search, page: page === 0 ? undefined : page }, true)}
          />
        )
      }
      presses={{
        standing: (
          <RolloverPresses which="standing" seasons={seasons} now={now} onSelect={onSelect} />
        ),
        recurrence: (
          <RolloverPresses which="recurrence" seasons={seasons} now={now} onSelect={onSelect} />
        ),
      }}
      sidebar={sidebar}
      crons={crons}
      counts={counts}
      drawer={drawer}
    />
  );
}
