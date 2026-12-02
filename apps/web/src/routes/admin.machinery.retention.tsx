import { RETENTION_JOBS } from '@skating/core';
import { createFileRoute } from '@tanstack/react-router';
import { familySearchValidator } from '../components/admin/machinery/family/familySearch';
import { RetentionRoute } from '../components/admin/machinery/retention/RetentionRoute';

/**
 * Machinery › Retention (B01-8g-1, D375–D380): storage upkeep and account deletions — what the app
 * promised to delete, expire or let go of, whether it is going on time, and what is stuck. Its search
 * (`job`, one of its thirteen crons; `run`, a `cronRuns` id) is validated, never trusted. This file is
 * only the route binding; the page lives in `components/admin/machinery/retention/RetentionRoute`.
 */
export const Route = createFileRoute('/admin/machinery/retention')({
  validateSearch: familySearchValidator(RETENTION_JOBS),
  component: () => <RetentionRoute />,
});
