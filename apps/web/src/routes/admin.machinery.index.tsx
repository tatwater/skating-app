import { createFileRoute, redirect } from '@tanstack/react-router';

/**
 * `/admin/machinery` → `/admin/machinery/health` (D340, B01-8e-2): the mode opens on Health, its
 * landing page — what needs a hand across every cron and the laptop's runs.
 */
export const Route = createFileRoute('/admin/machinery/')({
  beforeLoad: () => {
    throw redirect({ to: '/admin/machinery/health', replace: true });
  },
});
