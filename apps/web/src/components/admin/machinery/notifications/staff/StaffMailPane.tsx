import { api } from '@skating/convex/api';
import { useNavigate } from '@tanstack/react-router';
import { type ReactNode, useCallback } from 'react';

import { useRole } from '@/lib/useRole';
import { isFailed, type Loadable, read, useConsoleReadSet } from '../../../reads/consoleReads';
import { useFailureToast } from '../../crons/CronRunsDrawer';
import { useMachineryReadClock, utcDayStart } from '../../readClock';
import type { StaffMailRead } from '../notificationsModel';
import { StaffMailView } from './StaffMailView';
import type { StaffLink } from './staffMailModel';
import * as W from './staffWords';

/**
 * **The *To staff* tab** (B01-8g-2, N6 (b), D390; W-B): the staff email records of the 30 UTC days
 * ending with today (`machineryNotifications.staffMail`, up to the next midnight; at most 100, `more`
 * past that), newest first, each its kind, time and *N of M accepted*, and
 * the selected one's detail (kind, when, how many staff, how many accepted, its reference as a link
 * where it names an Inbox item or a page). Never a body, an address or a name. A failed read is a
 * toast (D268).
 *
 * Wired: the read is day-keyed on Machinery's read clock (`utcDayStart`; the server takes the UTC
 * day), so it is asked again about once a day and is live in between — staff mail is rare, so the
 * read is not paced. It waits on `machinery.read`. A failure is a toast with *Try again*, and the list
 * draws no rows for it (never *nothing went out*). The links navigate: an Inbox item by its key
 * (`?item=flag:…`), Seasons, Imagery. Drawn by `StaffMailView`.
 */
export type StaffMailPaneProps = {
  /** The selected record (the URL's `mail`), or none: the newest. */
  selected: string | undefined;
  onSelect: (id: string) => void;
};

/** The toast key for the read's failure. */
export const STAFF_MAIL_FAILED_KEY = 'notifications-staff-mail';

export function StaffMailPane({ selected, onSelect }: StaffMailPaneProps): ReactNode {
  const navigate = useNavigate();
  const { can } = useRole();
  const canRead = can('machinery.read');
  const clock = useMachineryReadClock();
  const day = utcDayStart(clock);
  const { reads } = useConsoleReadSet({
    mail: canRead ? read(api.machineryNotifications.staffMail, { day }) : null,
  });
  const asked = reads.mail as Loadable<StaffMailRead>;
  const failed = isFailed(asked);
  useFailureToast(failed ? asked : null, W.READ_FAILED, STAFF_MAIL_FAILED_KEY);

  const onLink = useCallback(
    (link: StaffLink) => {
      if (link.to === '/admin/inbox') {
        const search = 'item' in link ? { item: link.item } : { lane: link.lane };
        void navigate({ to: '/admin/inbox', search: search as never });
      } else {
        void navigate({ to: link.to });
      }
    },
    [navigate],
  );

  return (
    <StaffMailView
      status={failed || !canRead ? 'failed' : asked === undefined ? 'loading' : 'view'}
      read={failed ? undefined : asked}
      selected={selected}
      onSelect={onSelect}
      onLink={onLink}
      now={clock}
    />
  );
}
