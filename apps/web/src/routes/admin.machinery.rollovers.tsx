import { createFileRoute } from '@tanstack/react-router';
import { RolloversRoute } from '../components/admin/machinery/rollovers/RolloversRoute';
import { rolloversSearchValidator } from '../components/admin/machinery/rollovers/rolloversSearch';

/**
 * Machinery › Rollovers (B01-8h-2): will the July passes run, did they, and what will they do — the
 * standing pass (unused bodies go dormant) and the hazard recurrence pass (the Pre-Season Pass's
 * compute half), a preview by dry run, and a stopped pass resumed. Its search (`job`, one of its two
 * crons; `run`, a `cronRuns` id; `season`; `walk`, an `importRuns` id; `page`) is validated, never
 * trusted. This file is only the route binding; the page lives in
 * `components/admin/machinery/rollovers/RolloversRoute`.
 */
export const Route = createFileRoute('/admin/machinery/rollovers')({
  validateSearch: rolloversSearchValidator,
  component: () => <RolloversRoute />,
});
