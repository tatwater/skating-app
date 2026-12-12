import { LISTS_JOBS } from '@skating/core';
import { createFileRoute } from '@tanstack/react-router';
import { familySearchValidator } from '../components/admin/machinery/family/familySearch';
import { ListsRoute } from '../components/admin/machinery/lists/ListsRoute';

/**
 * Machinery › Lists (B01-8i): a cron family's page on the scaffold. Its search (`job`, one of its
 * crons; `run`, a `cronRuns` id) is validated, never trusted. This file is only the route binding;
 * the page lives in `components/admin/machinery/lists/ListsRoute`.
 */
export const Route = createFileRoute('/admin/machinery/lists')({
  validateSearch: familySearchValidator(LISTS_JOBS),
  component: () => <ListsRoute />,
});
