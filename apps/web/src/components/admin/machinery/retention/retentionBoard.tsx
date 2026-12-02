/**
 * Story support: Machinery › Retention at board 6.9's size (1440 × 1590, or a phone's 360), drawn
 * through the family scaffold's board (`../family/familyBoard`) with Retention's own spec, built from
 * the fixture reads exactly as the route builds it; a failed Retention read through the route's own
 * words and toast keys. Story-only; nothing in the app imports it.
 */
import { useEffect, useMemo, useState } from 'react';

import { Button } from '@/components/kit/button';
import { FAILED_READ } from '../../reads/readFailureFixtures';
import { useFailureToast } from '../crons/CronRunsDrawer';
import { FamilyBoard, type FamilyBoardProps } from '../family/familyBoard';
import { DELETIONS, RETENTION_DAYS, RETENTION_TODAY, WAITING } from './retentionFixtures';
import type { RetentionDeletionsRead, RetentionWaitingRead } from './retentionModel';
import { retentionSpecOf } from './retentionSpec';
import * as R from './retentionWords';

export type RetentionBoardProps = Omit<FamilyBoardProps, 'spec'> & {
  waiting?: RetentionWaitingRead | null;
  deletions?: RetentionDeletionsRead | null;
  /** One of the page's own reads failed: its toast, and nothing of it drawn. */
  failedRead?: 'waiting' | 'deletions';
};

function Toasts({ failed }: { failed: RetentionBoardProps['failedRead'] }) {
  const [docked, setDocked] = useState(false);
  useEffect(() => setDocked(true), []);
  useFailureToast(
    docked && failed === 'waiting' ? FAILED_READ : null,
    R.WAITING_FAILED,
    'retention-waiting',
  );
  useFailureToast(
    docked && failed === 'deletions' ? FAILED_READ : null,
    R.DELETIONS_FAILED,
    'retention-deletions',
  );
  return null;
}

export function RetentionBoard({
  waiting = WAITING,
  deletions = DELETIONS,
  failedRead,
  days = RETENTION_DAYS,
  today = RETENTION_TODAY,
  ...props
}: RetentionBoardProps) {
  const spec = useMemo(
    () =>
      retentionSpecOf({
        waiting: waiting === null || failedRead === 'waiting' ? undefined : waiting,
        deletions: deletions === null || failedRead === 'deletions' ? undefined : deletions,
        leaving: (
          <Button variant="link" size="xs" data-slot="deletions-leaving">
            {R.LEAVING_LINK}
          </Button>
        ),
      }),
    [waiting, deletions, failedRead],
  );
  return (
    <>
      <FamilyBoard {...props} days={days} today={today} spec={spec} />
      <Toasts failed={failedRead} />
    </>
  );
}
