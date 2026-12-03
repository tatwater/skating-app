import { createFileRoute } from '@tanstack/react-router';
import { NotificationsRoute } from '../components/admin/machinery/notifications/NotificationsRoute';
import { notificationsSearchValidator } from '../components/admin/machinery/notifications/notificationsSearch';

/**
 * Machinery › Notifications (B01-8g-2): did the app tell people what it promised to, on time, and is
 * anything stuck — the flush's ticks followed through Expo and Resend, the day's counts, the staff
 * mail, and a test send to oneself. Its search (`job`, one of its three crons; `run`, a `cronRuns`
 * id; `tab`; `mail`, a `staffEmails` id) is validated, never trusted. This file is only the route
 * binding; the page lives in `components/admin/machinery/notifications/NotificationsRoute`.
 */
export const Route = createFileRoute('/admin/machinery/notifications')({
  validateSearch: notificationsSearchValidator,
  component: () => <NotificationsRoute />,
});
