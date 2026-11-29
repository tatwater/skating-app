import { createFileRoute } from '@tanstack/react-router';
import { HealthRoute } from '../components/admin/machinery/health/HealthRoute';
import { validateHealthSearch } from '../components/admin/machinery/healthSearch';

/**
 * Machinery › Health (B01-8e, D356–D358): what needs a hand, what is retrying on its own, seven days
 * of failures, each family's heartbeat, the quotas metered without dollars, and every cron. Its search
 * (`job`, a cron whose family has no built page: the runs drawer open on it) is validated, never
 * trusted. This file is only the route binding; the page lives in
 * `components/admin/machinery/health/HealthRoute`.
 */
export const Route = createFileRoute('/admin/machinery/health')({
  validateSearch: validateHealthSearch,
  component: () => <HealthRoute />,
});
