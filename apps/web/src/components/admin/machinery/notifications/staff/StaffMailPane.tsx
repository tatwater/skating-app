import { api } from '@skating/convex/api';
import { useNavigate } from '@tanstack/react-router';
import { type ReactNode, useCallback, useMemo } from 'react';

import { useRole } from '@/lib/useRole';
import { isFailed, type Loadable, read, useConsoleReadSet } from '../../../reads/consoleReads';
import { useFailureToast } from '../../crons/CronRunsDrawer';
import { useMachineryReadClock, utcDayStart } from '../../readClock';
import type { StaffEmailRow, StaffMailRead } from '../notificationsModel';
import { StaffMailView } from './StaffMailView';
import { goToStaffLink, type StaffLink } from './staffMailModel';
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
 *
 * A selected record outside the list (older than its 30 days, or past its 100 — the REF box opens
 * any it finds) is read on its own (`staffMailRecord`) and placed in the list by its time, so it
 * opens like any other; one that's gone is the view's *missing* line.
 */
export type StaffMailPaneProps = {
  /** The selected record (the URL's `mail`), or none: the newest. */
  selected: string | undefined;
  onSelect: (id: string) => void;
};

/** The toast key for the read's failure. */
export const STAFF_MAIL_FAILED_KEY = 'notifications-staff-mail';
/** The toast key for the selected record's own read failing. */
export const STAFF_MAIL_RECORD_FAILED_KEY = 'notifications-staff-mail-record';

/** The list with the selected record in it, by its time, when the window didn't hold it. */
export function withRecord(read: StaffMailRead, record: StaffEmailRow | null): StaffMailRead {
  if (record === null || read.mail.some((row) => row.id === record.id)) return read;
  const mail = [...read.mail, record].sort((a, b) => b.sentAt - a.sentAt);
  return { ...read, mail };
}

export function StaffMailPane({ selected, onSelect }: StaffMailPaneProps): ReactNode {
  const navigate = useNavigate();
  const { can } = useRole();
  const canRead = can('machinery.read');
  const clock = useMachineryReadClock();
  const day = utcDayStart(clock);
  const { reads } = useConsoleReadSet({
    mail: canRead ? read(api.machineryNotifications.staffMail, { day }) : null,
    record:
      canRead && selected !== undefined
        ? read(api.machineryNotifications.staffMailRecord, { id: selected })
        : null,
  });
  const asked = reads.mail as Loadable<StaffMailRead>;
  const record = reads.record as Loadable<StaffEmailRow | null>;
  const failed = isFailed(asked);
  const recordFailed = isFailed(record);
  useFailureToast(failed ? asked : null, W.READ_FAILED, STAFF_MAIL_FAILED_KEY);
  useFailureToast(recordFailed ? record : null, W.READ_FAILED, STAFF_MAIL_RECORD_FAILED_KEY);
  const shown = useMemo(
    () =>
      failed || asked === undefined
        ? undefined
        : withRecord(asked, recordFailed || record === undefined ? null : record),
    [asked, failed, record, recordFailed],
  );

  const onLink = useCallback((link: StaffLink) => goToStaffLink(navigate, link), [navigate]);

  return (
    <StaffMailView
      status={failed || !canRead ? 'failed' : asked === undefined ? 'loading' : 'view'}
      read={shown}
      selected={selected}
      recordPending={selected !== undefined && (recordFailed || record === undefined)}
      onSelect={onSelect}
      onLink={onLink}
      now={clock}
    />
  );
}
