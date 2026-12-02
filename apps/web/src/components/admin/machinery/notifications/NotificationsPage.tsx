import type { ReactNode } from 'react';
import type { NotificationsSearch, NotificationsTab } from './notificationsSearch';

/**
 * **The Notifications page's contract** (B01-8g-2, D386–D391): what the route (W-A,
 * `NotificationsRoute`) hands the page, and the two slots W-B fills from `staff/` — the *To staff*
 * pane and the action bar's *Send a test to me*. The page (W-A) owns the frame, the head (its stat
 * tiles from the day counter and the queue read; *Today* is the UTC day, and the head says so), the
 * cron strip, the *To skaters* tick list and the tick's detail; it draws
 * `staffPane` in the list-and-detail area when `tab` is `staff`, and `sendTest` in the action bar
 * (`FamilyAction`'s `custom`), or nothing there for a viewer without `machinery.notifications`.
 *
 * The seams: the props are the contract; the body draws nothing until W-A.
 */
export type NotificationsPageProps = {
  search: NotificationsSearch;
  tab: NotificationsTab;
  /** Switch tabs (the URL's `tab`); the selection of the other tab is kept in the URL. */
  onTab: (tab: NotificationsTab) => void;
  /** *To staff*: W-B's `staff/StaffMailPane`, drawn when `tab` is `staff`. */
  staffPane: ReactNode;
  /** The action bar's press: W-B's `staff/SendTestAction`; `null` without the capability. */
  sendTest: ReactNode | null;
};

export function NotificationsPage(_props: NotificationsPageProps): ReactNode {
  return null;
}
