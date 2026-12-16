import { api } from '@skating/convex/api';
import { type ReactNode, useState } from 'react';

import { useRole } from '@/lib/useRole';
import { isFailed, type Loadable, read, useConsoleReadSet } from '../../../reads/consoleReads';
import { useFailureToast } from '../../crons/CronRunsDrawer';
import { useMachineryReadClock, utcDayStart } from '../../readClock';
import { GroupsView } from './GroupsView';
import type { GroupMailDaysRead, GroupMailDeletion, SkatingGroupRow } from './groupsModel';
import * as G from './groupsWords';
import { type GroupWrites, useLiveGroupWrites } from './useGroupWrites';

/**
 * **The *Groups* tab, wired** (B08-3a): `machineryGroups.groups` and `.days({ day })` (keyed on the
 * UTC day of Machinery's read clock, so asked again about once a day and live in between), and,
 * once a deletion is pressed here, `.deletion({ id })` live as it runs. Every read waits on
 * `machinery.read`; a failure is a toast with *Try again* (D268). The editor and the deletion are
 * drawn for `machinery.notifications` only (admins), through `useGroupWrites`.
 */

/** The toast keys for the reads' failures. */
export const GROUPS_FAILED_KEY = 'notifications-groups';
export const GROUP_DAYS_FAILED_KEY = 'notifications-group-days';
export const GROUP_DELETION_FAILED_KEY = 'notifications-group-deletion';

export function GroupsPane(): ReactNode {
  const writes = useLiveGroupWrites();
  return <GroupsPaneWith writes={writes} />;
}

/** The pane over its writes: what the wired pane draws, and what a test drives with a fake. */
export function GroupsPaneWith({ writes }: { writes: GroupWrites }): ReactNode {
  const { can } = useRole();
  const canRead = can('machinery.read');
  const canWrite = can('machinery.notifications');
  const day = utcDayStart(useMachineryReadClock());
  const [deletionId, setDeletionId] = useState<string | null>(null);
  const { reads } = useConsoleReadSet({
    groups: canRead ? read(api.machineryGroups.groups, {}) : null,
    days: canRead ? read(api.machineryGroups.days, { day }) : null,
    deletion:
      canRead && deletionId !== null
        ? read(api.machineryGroups.deletion, { id: deletionId })
        : null,
  });
  const groups = reads.groups as Loadable<SkatingGroupRow[]>;
  const days = reads.days as Loadable<GroupMailDaysRead>;
  const deletion = reads.deletion as Loadable<GroupMailDeletion | null>;
  useFailureToast(isFailed(groups) ? groups : null, G.GROUPS_FAILED, GROUPS_FAILED_KEY);
  useFailureToast(isFailed(days) ? days : null, G.DAYS_FAILED, GROUP_DAYS_FAILED_KEY);
  useFailureToast(
    isFailed(deletion) ? deletion : null,
    G.DELETION_FAILED,
    GROUP_DELETION_FAILED_KEY,
  );
  const groupsFailed = !canRead || isFailed(groups);
  const daysFailed = !canRead || isFailed(days);
  return (
    <GroupsView
      groups={groupsFailed ? undefined : (groups as SkatingGroupRow[] | undefined)}
      groupsFailed={groupsFailed}
      days={daysFailed ? undefined : (days as GroupMailDaysRead | undefined)}
      daysFailed={daysFailed}
      canWrite={canWrite}
      onSave={writes.save}
      onDelete={async (address) => {
        const id = await writes.deleteFrom(address);
        if (id !== null) setDeletionId(id);
        return id !== null;
      }}
      deletion={
        deletion === undefined || isFailed(deletion) ? null : (deletion as GroupMailDeletion | null)
      }
    />
  );
}
