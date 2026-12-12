/**
 * Story support: Machinery › Lists at board 6.12's size (1440 × 1590, or a phone's 360), drawn
 * through the family scaffold's board (`../family/familyBoard`) with Lists' own spec, built from the
 * fixture reads exactly as the route builds it; the drain's *Last 6 hours* through the strip's own
 * view over fixture ticks; a failed Lists read through the route's own words and toast keys.
 * Story-only; nothing in the app imports it.
 */
import { type ListsJob, machineryReadClock, type RetentionJob } from '@skating/core';
import { useEffect, useMemo, useState } from 'react';

import { Button } from '@/components/kit/button';
import { FAILED_READ } from '../../reads/readFailureFixtures';
import { useFailureToast } from '../crons/CronRunsDrawer';
import type { CronRunView, CronStripView } from '../crons/cronViews';
import { FamilyBoard, type FamilyBoardProps } from '../family/familyBoard';
import type { FamilyPageSpec } from '../family/familyModel';
import { LastSixHoursView } from './ListsSections';
import {
  drainStrip,
  HEAD_QUIET,
  LISTS_DAYS,
  LISTS_SUMMARY,
  LISTS_TODAY,
  listsRunsFor,
  PARKED_NONE,
} from './listsFixtures';
import { dailyRetryOf, type ListsHeadRead, type ListsParkedRead } from './listsModel';
import { listsSpecOf } from './listsSpec';
import * as L from './listsWords';

export type ListsBoardProps = Omit<FamilyBoardProps, 'spec' | 'initialJob' | 'runsOf'> & {
  initialJob?: ListsJob;
  head?: ListsHeadRead;
  parked?: ListsParkedRead;
  strip?: CronStripView;
  /** The runs as the busy and drift boards keep them (the runs after this afternoon's work). */
  busyRuns?: boolean;
  /** One of the page's own reads failed: its toast, and nothing of it drawn. */
  failedRead?: 'head' | 'parked' | 'strip';
};

function Toasts({ failed }: { failed: ListsBoardProps['failedRead'] }) {
  const [docked, setDocked] = useState(false);
  useEffect(() => setDocked(true), []);
  useFailureToast(docked && failed === 'head' ? FAILED_READ : null, L.HEAD_FAILED, 'lists-head');
  useFailureToast(
    docked && failed === 'parked' ? FAILED_READ : null,
    L.PARKED_FAILED,
    'lists-parked',
  );
  useFailureToast(
    docked && failed === 'strip' ? FAILED_READ : null,
    L.STRIP_FAILED,
    'lists-strip:drain the bodies library queue',
  );
  return null;
}

export function ListsBoard({
  head = HEAD_QUIET,
  parked = PARKED_NONE,
  strip = drainStrip(),
  busyRuns = false,
  failedRead,
  summary = LISTS_SUMMARY,
  days = LISTS_DAYS,
  today = LISTS_TODAY,
  initialJob,
  ...props
}: ListsBoardProps) {
  const spec = useMemo(
    () =>
      listsSpecOf({
        head: failedRead === 'head' ? undefined : head,
        parked: failedRead === 'parked' ? undefined : parked,
        dailyRetry: dailyRetryOf(summary.crons),
        parkedFailure: failedRead === 'parked' ? FAILED_READ : null,
        openBody: () => {},
        corpusLink: (
          <Button variant="link" size="xs" data-slot="corpus-link">
            {L.CORPUS_LINK}
          </Button>
        ),
        strip: (_job, at) => (
          <LastSixHoursView
            strip={failedRead === 'strip' ? undefined : strip}
            to={machineryReadClock(at.now)}
            sparse={at.cron.record === 'sparse'}
            now={at.now}
            {...(at.timeZone !== undefined && { timeZone: at.timeZone })}
          />
        ),
      }),
    [head, parked, strip, summary, failedRead],
  );
  // The board's frame is typed on Retention's crons; Lists' spec draws through it unchanged.
  const asBoard = spec as unknown as FamilyPageSpec<RetentionJob>;
  const runsOf = (job: RetentionJob): CronRunView[] =>
    listsRunsFor(job as unknown as ListsJob, busyRuns);
  return (
    <>
      <FamilyBoard
        {...props}
        summary={summary}
        days={days}
        today={today}
        spec={asBoard}
        runsOf={runsOf}
        {...(initialJob !== undefined && { initialJob: initialJob as unknown as RetentionJob })}
      />
      <Toasts failed={failedRead} />
    </>
  );
}
