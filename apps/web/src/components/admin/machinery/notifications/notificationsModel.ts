import type { api } from '@skating/convex/api';
import type { NotificationDayKey } from '@skating/core';
import type { FunctionReturnType } from 'convex/server';

/**
 * **Machinery › Notifications' reads, as the server types them** (B01-8g-2, D386–D391). The page is
 * the family scaffold's frame, head, detail slots, runs pane and `FamilyAction`'s `custom` press, with
 * its own list: the flush's runs as a tick list on *To skaters* (`machineryCrons.runsPage` / `runLog`),
 * the staff email records on *To staff*. Its own reads (`machineryNotifications.ts`, all
 * `machinery.read`):
 *
 * - `queue({ now })` — *In the queue now* (unparked rows to 100, split due · settling · for a digest's
 *   8 pm; `capped` past the cap) and the parked counts (notifications and skate prompts, each to 20);
 *   paced at ten minutes.
 * - `days({ day })` / `today({ day })` — the day counter (D388): one `notificationDays` row per UTC day
 *   **and writer**, which the server sums per day (`dayTotalsOf`) before answering, so the page sees
 *   one row a day — `days` the 29 UTC days before `day`, oldest first, a day with nothing counted
 *   absent; `today` that day's sum, or `row: null` before anything was counted. Today is paced at ten
 *   minutes; the days are day-keyed (re-run about once a day). **The page's day is the UTC day**
 *   (the server's `pageDayOf`, a founder default): the head says so.
 * - `staffMail({ day })` — the *To staff* list (D390): the records of the 30 UTC days ending with
 *   `day`, up to its next midnight, newest first, at most 100 (`more` past that); rare rows, not paced.
 * - `sendTest()` — *Send a test to me* (D389, `machinery.notifications`): the receipt, or a refusal
 *   thrown as one sentence (anyone's press under a minute ago; nowhere to send it), a toast.
 *
 * A day's and a run's counts are keyed by core's `NOTIFICATION_DAY_KEYS` / `NOTIFICATION_DELIVERY_KEYS`
 * (`emailSkipped`: due an email with no address or unsubscribe link, never sent; `unreported`: a
 * delivery batch or receipt check that never reported back, settled by `cronRuns.settleOwedRuns` — the
 * run stays `ok` and the page reads it as an amber count, never red). A run still waiting on its
 * delivery or receipts carries `owed` / `owedUntil` and never reads as cut off.
 *
 * Counts and kinds only (N2): no name, message, read time or device anywhere on the page. A read
 * failure is a toast (D268). The model below this line is W-A's to write; these types are the seam.
 */

export type NotificationsQueueRead = FunctionReturnType<typeof api.machineryNotifications.queue>;
export type NotificationsDaysRead = FunctionReturnType<typeof api.machineryNotifications.days>;
export type NotificationsTodayRead = FunctionReturnType<typeof api.machineryNotifications.today>;
/** One day's counts, every writer's row already summed by the server. */
export type NotificationDayRow = NotificationsDaysRead['days'][number];
/** A day's counts by key; a key nothing added to is absent (read it as 0). */
export type NotificationDayCounts = Partial<Record<NotificationDayKey, number>>;
export type StaffMailRead = FunctionReturnType<typeof api.machineryNotifications.staffMail>;
/** One staff email record, as the *To staff* tab draws it. */
export type StaffEmailRow = StaffMailRead['mail'][number];
/** *Send a test to me*'s receipt. */
export type SendTestReceipt = FunctionReturnType<typeof api.machineryNotifications.sendTest>;
