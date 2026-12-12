import { PEOPLE_JOBS } from '@skating/core';
import { createFileRoute } from '@tanstack/react-router';
import { familySearchValidator } from '../components/admin/machinery/family/familySearch';
import { PeopleRoute } from '../components/admin/machinery/people/PeopleRoute';

/**
 * Machinery › People (B01-8i): a cron family's page on the scaffold. Its search (`job`, one of its
 * crons; `run`, a `cronRuns` id) is validated, never trusted. This file is only the route binding;
 * the page lives in `components/admin/machinery/people/PeopleRoute`.
 */
export const Route = createFileRoute('/admin/machinery/people')({
  validateSearch: familySearchValidator(PEOPLE_JOBS),
  component: () => <PeopleRoute />,
});
