import { useRef } from 'react';

import { useRole } from '@/lib/useRole';
import { CronRunsPane } from '../crons';
import { useLiveHealthWrites } from '../health/useHealthWrites';
import { laneOfFamily } from '../MachineryLanes';
import { useMachinerySidebar } from '../MachineryRoute';
import { FamilyActionBar } from './FamilyActionBar';
import { FamilyCronDetail, NothingToDoYet } from './FamilyCronDetail';
import { FamilyPageView } from './FamilyPageView';
import {
  countLabelsOf,
  type FamilyCronState,
  type FamilyPageSpec,
  familyRunHeadline,
  nothingToDoYet,
  runColumnsOf,
  selectedJobOf,
} from './familyModel';
import * as F from './familyWords';
import { useFamilyPage } from './useFamilyPage';

/**
 * **The cron-family page scaffold, wired** (B01-8g, D375) — what a family's route mounts inside
 * Machinery's frame (its sidebar from `useMachinerySidebar`, the lamp the frame's):
 *
 * - {@link FamilyPage} — the reads (`useFamilyPage`: the console's one Health summary, the day reads),
 *   the head (title, kicker, the family's needs-a-hand and retrying counts), the spec's `band`, the
 *   list pane, the detail. The cron shown is the URL's (`familySearch`'s `job`), else the most urgent
 *   (worst verdict, then oldest).
 * - `FamilyCronList` — the list pane on the kit's `MiddleList`, the spec's groups as sections.
 * - `FamilyCronDetail` — the detail: head, stats, the spec's sections, the runs (`CronRunsPane`,
 *   *All · Did something · Failed*; a cron with nothing to do yet says so instead, and its runs
 *   aren't read), and the bar (`FamilyActionBar`).
 *
 * A kit candidate, proposed and never added here (§12.3): `WeekBars`. A schedule-only cron's bar is
 * the kit's `ScheduleOnlyBar`, Weather's line too.
 */

export { FamilyCronDetail, type FamilyCronDetailProps } from './FamilyCronDetail';
export { FamilyCronList, type FamilyCronListProps } from './FamilyCronList';

export type FamilyPageProps<Job extends string = string> = {
  spec: FamilyPageSpec<Job>;
  /** The selected cron (the URL's `?job=`), or the most urgent when absent. */
  selected: Job | null;
  onSelect: (job: Job) => void;
  /** Back to the list on a narrow page (the route drops `?job=`). */
  onBack?: () => void;
  /** A run the URL names (`?run=`): its log starts open, for the selected cron only. */
  openRun?: string;
  /** The page's clock (the verdicts and ages); the browser's, each second, when absent. */
  now?: number;
  timeZone?: string;
};

export function FamilyPage<Job extends string>({
  spec,
  selected,
  onSelect,
  onBack,
  openRun,
  now,
  timeZone,
}: FamilyPageProps<Job>) {
  const { can } = useRole();
  const data = useFamilyPage(spec, {
    ...(now !== undefined && { now }),
    ...(timeZone !== undefined && { timeZone }),
  });
  const sidebar = useMachinerySidebar(laneOfFamily(spec.family));
  const liveWrites = useLiveHealthWrites();
  const writes = can('machinery.crons') ? liveWrites : null;
  const detailRef = useRef<HTMLElement | null>(null);
  const shownJob = selectedJobOf(data.crons, selected);
  const shown = data.crons.find((c) => c.job === shownJob) ?? null;
  return (
    <FamilyPageView
      spec={spec}
      sidebar={sidebar}
      data={data}
      selected={shown}
      chosen={selected !== null}
      onOpen={onSelect}
      {...(onBack !== undefined && { onBack })}
      detailRef={detailRef}
      detail={(cron: FamilyCronState<Job>, { narrow }) => (
        <FamilyCronDetail
          spec={spec}
          cron={cron}
          runs={
            nothingToDoYet(cron.cron) ? (
              <NothingToDoYet />
            ) : (
              <CronRunsPane
                key={cron.job}
                job={cron.job}
                filters
                columnsOf={() => runColumnsOf(spec, cron.job)}
                narrow={narrow}
                emptyLabel={F.EMPTY_RUNS}
                headlineOf={(run) => familyRunHeadline(run, countLabelsOf(spec, cron.job))}
                countLabels={countLabelsOf(spec, cron.job)}
                {...(openRun !== undefined && selected === cron.job && { openRun })}
                {...(timeZone !== undefined && { timeZone })}
              />
            )
          }
          actions={
            <FamilyActionBar
              // One bar a cron: a press still out on one never leaves another's busy.
              key={cron.job}
              action={spec.actionOf(cron.job, cron)}
              {...(spec.barNoun !== undefined && { noun: spec.barNoun })}
              summary={data.summary}
              writes={writes}
              pane={detailRef}
            />
          }
        />
      )}
    />
  );
}
