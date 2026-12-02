import type { api } from '@skating/convex/api';
import type { FunctionReturnType } from 'convex/server';

/**
 * **Machinery › Notifications' reads, as the server types them** (B01-8g-2). The page is the family
 * scaffold's frame, head, detail slots, runs pane and `FamilyAction`'s `custom` press, with its own
 * list: the flush's runs as a tick list on *To skaters* (`machineryCrons.runsPage` / `runLog`), the
 * staff email records on *To staff*. Its own reads (`machineryNotifications.ts`):
 *
 * - `queue({ now })` — *In the queue now* and the parked counts (paced at ten minutes);
 * - `days({ day })` / `today({ day })` — the day counter: the 29 days before and today's row (today
 *   paced at ten minutes; the days re-run about once a day);
 * - `staffMail({ day })` — the *To staff* list (rare rows; not paced).
 *
 * Counts and kinds only (N2): no name, message, read time or device anywhere on the page. A read
 * failure is a toast (D268). The model below this line is W-A's to write; these types are the seam.
 */

export type NotificationsQueueRead = FunctionReturnType<typeof api.machineryNotifications.queue>;
export type NotificationsDaysRead = FunctionReturnType<typeof api.machineryNotifications.days>;
export type NotificationsTodayRead = FunctionReturnType<typeof api.machineryNotifications.today>;
export type StaffMailRead = FunctionReturnType<typeof api.machineryNotifications.staffMail>;
/** One staff email record, as the *To staff* tab draws it. */
export type StaffEmailRow = StaffMailRead['mail'][number];
/** *Send a test to me*'s receipt. */
export type SendTestReceipt = FunctionReturnType<typeof api.machineryNotifications.sendTest>;
