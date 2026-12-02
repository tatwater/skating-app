import type { ReactNode } from 'react';

/**
 * **Machinery › Notifications, wired** (B01-8g-2; W-A) — the page `/admin/machinery/notifications`
 * mounts: the URL's search (`notificationsSearch`), the page's reads (`notificationsModel`), the
 * family scaffold's pieces, and W-B's two slots (`staff/StaffMailPane`, `staff/SendTestAction`, the
 * latter only with `machinery.notifications`).
 *
 * The seams: nothing is drawn until W-A; the route is not linked from anywhere until the page lands
 * (`HEALTH_FAMILY_PAGE.notifications` stays `mocked`).
 */
export function NotificationsRoute(): ReactNode {
  return null;
}
