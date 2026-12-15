import { api } from '@skating/convex/api';
import { useNavigate } from '@tanstack/react-router';
import { type ReactNode, useCallback, useState } from 'react';

import { useRole } from '@/lib/useRole';
import { isFailed, type Loadable, read, useConsoleReadSet } from '../../../reads/consoleReads';
import { useFailureToast } from '../../crons/CronRunsDrawer';
import { goToStaffLink } from '../staff/staffMailModel';
import { RefLookupView } from './RefLookupView';
import { type RefLink, type RefLookupRead, refBoxOf } from './refLookupModel';
import * as R from './refWords';

/**
 * **The REF box, wired** (B08): what was typed is asked of `machineryNotifications.lookupEmailRef`
 * when Find (or ⏎) is pressed — never as it is typed — and the answer is live until the card is put
 * away or the text changes. The server reads the code (case, spaces and the dash forgiven), so the
 * text goes as typed. It waits on `machinery.read`, as every read on the page; a viewer without it
 * gets no box. A failed read is a toast with *Try again* and draws no card (D268); a code that
 * can't be a REF and one nobody holds are calm lines in the card.
 *
 * The links navigate: the person's page (`/admin/people/$id`), the record on *To staff* (the route's
 * `onOpenStaffMail`, which sets the tab and `mail`), or what a staff record points at.
 */
export type RefLookupProps = {
  /** Open a staff record on the *To staff* tab. */
  onOpenStaffMail: (id: string) => void;
  timeZone?: string;
  className?: string;
};

/** The toast key for the read's failure. */
export const REF_LOOKUP_FAILED_KEY = 'notifications-ref-lookup';

export function RefLookup({ onOpenStaffMail, timeZone, className }: RefLookupProps): ReactNode {
  const navigate = useNavigate();
  const { can } = useRole();
  const canRead = can('machinery.read');
  const [text, setText] = useState('');
  const [asked, setAsked] = useState<string | null>(null);
  const { reads } = useConsoleReadSet({
    found:
      canRead && asked !== null
        ? read(api.machineryNotifications.lookupEmailRef, { code: asked })
        : null,
  });
  const got = reads.found as Loadable<RefLookupRead>;
  const failed = isFailed(got);
  useFailureToast(failed ? got : null, R.LOOKUP_FAILED, REF_LOOKUP_FAILED_KEY);

  const onLink = useCallback(
    (link: RefLink) => {
      if (link.to === 'person') {
        void navigate({ to: '/admin/people/$id', params: { id: link.id } });
      } else if (link.to === 'staffMail') {
        setAsked(null);
        onOpenStaffMail(link.id);
      } else {
        goToStaffLink(navigate, link.link);
      }
    },
    [navigate, onOpenStaffMail],
  );

  if (!canRead) return null;
  return (
    <RefLookupView
      text={text}
      onText={(next) => {
        setText(next);
        setAsked(null);
      }}
      onFind={() => setAsked(text.trim())}
      onClose={() => setAsked(null)}
      box={refBoxOf(asked !== null, failed ? undefined : got, failed, timeZone)}
      onLink={onLink}
      {...(className !== undefined && { className })}
    />
  );
}
