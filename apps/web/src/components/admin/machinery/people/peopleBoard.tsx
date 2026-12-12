/**
 * Story support: Machinery › People at board 6.13's size (1440 × 1400, or a phone's 360), drawn
 * through the family scaffold's board (`../family/familyBoard`) with People's own spec, built from the
 * fixture reads exactly as the route builds it; a failed People read through the route's own words
 * and toast keys; Health's press a stand-in that answers. Story-only; nothing in the app imports it.
 */
import type { PeopleJob, RetentionJob } from '@skating/core';
import { useEffect, useMemo, useState } from 'react';

import { Button } from '@/components/kit/button';
import { FAILED_READ } from '../../reads/readFailureFixtures';
import { useFailureToast } from '../crons/CronRunsDrawer';
import type { CronRunView } from '../crons/cronViews';
import { FamilyBoard, type FamilyBoardProps } from '../family/familyBoard';
import type { FamilyPageSpec } from '../family/familyModel';
import type { HealthWrites } from '../health/useHealthWrites';
import {
  FACTS,
  PARKED_NONE,
  PEOPLE_DAYS,
  PEOPLE_SUMMARY,
  PEOPLE_TODAY,
  peopleRunsFor,
  RESETS,
} from './peopleFixtures';
import {
  type PeopleFactsRead,
  type PeopleParkedRead,
  type PeopleResetsRead,
  RESET_JOB,
  RETRY_JOB,
  summaryCronOf,
} from './peopleModel';
import { peopleSpecOf } from './peopleSpec';
import * as P from './peopleWords';

export type PeopleBoardProps = Omit<FamilyBoardProps, 'spec' | 'initialJob' | 'runsOf'> & {
  /** Each cron's runs; the fixtures' otherwise. */
  runsOf?: (job: string) => CronRunView[];
  initialJob?: PeopleJob;
  facts?: PeopleFactsRead | null;
  resets?: PeopleResetsRead | null;
  parked?: PeopleParkedRead | null;
  /** One of the page's own reads failed: its toast, and nothing of it drawn as current. */
  failedRead?: 'facts' | 'resets' | 'parked';
};

function Toasts({ failed }: { failed: PeopleBoardProps['failedRead'] }) {
  const [docked, setDocked] = useState(false);
  useEffect(() => setDocked(true), []);
  useFailureToast(
    docked && failed === 'facts' ? FAILED_READ : null,
    P.FACTS_FAILED,
    'people-facts',
  );
  useFailureToast(
    docked && failed === 'resets' ? FAILED_READ : null,
    P.RESETS_FAILED,
    'people-resets',
  );
  useFailureToast(
    docked && failed === 'parked' ? FAILED_READ : null,
    P.PARKED_FAILED,
    'people-parked',
  );
  return null;
}

/** Health's press, stood in: it answers at once (a story never writes). */
const STORY_WRITES: HealthWrites = { runNow: async () => true };

export function PeopleBoard({
  facts = FACTS,
  resets = RESETS,
  parked = PARKED_NONE,
  failedRead,
  summary = PEOPLE_SUMMARY,
  days = PEOPLE_DAYS,
  today = PEOPLE_TODAY,
  initialJob,
  runsOf = peopleRunsFor,
  className = 'h-[87.5rem] w-[90rem]',
  ...props
}: PeopleBoardProps) {
  const spec = useMemo(
    () =>
      peopleSpecOf({
        facts: facts === null || failedRead === 'facts' ? undefined : facts,
        resets: resets === null || failedRead === 'resets' ? undefined : resets,
        parked: parked === null || failedRead === 'parked' ? undefined : parked,
        retry: summaryCronOf(summary.crons, RETRY_JOB),
        sweep: summaryCronOf(summary.crons, RESET_JOB),
        parkedFailure: failedRead === 'parked' ? { retry: () => {} } : null,
        openPerson: () => (
          <Button variant="link" size="xs" data-slot="open-in-people">
            {P.OPEN_IN_PEOPLE}
          </Button>
        ),
        peopleLink: (
          <Button variant="link" size="xs" data-slot="people-link">
            {P.PEOPLE_LINK}
          </Button>
        ),
      }),
    [facts, resets, parked, failedRead, summary],
  );
  return (
    <>
      <FamilyBoard
        {...props}
        className={className}
        summary={summary}
        days={days}
        today={today}
        // The board's props are typed on the stand-in family's crons; People's are its own.
        spec={spec as unknown as FamilyPageSpec<RetentionJob>}
        {...(initialJob !== undefined && { initialJob: initialJob as unknown as RetentionJob })}
        runsOf={(job) => runsOf(job)}
        writes={STORY_WRITES}
      />
      <Toasts failed={failedRead} />
    </>
  );
}
