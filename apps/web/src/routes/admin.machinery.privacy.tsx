import { PRIVACY_JOBS } from '@skating/core';
import { createFileRoute } from '@tanstack/react-router';
import { familySearchValidator } from '../components/admin/machinery/family/familySearch';
import { PrivacyRoute } from '../components/admin/machinery/privacy/PrivacyRoute';

/**
 * Machinery › Privacy (B01-8i): a cron family's page on the scaffold. Its search (`job`, one of its
 * crons; `run`, a `cronRuns` id) is validated, never trusted. This file is only the route binding;
 * the page lives in `components/admin/machinery/privacy/PrivacyRoute`.
 */
export const Route = createFileRoute('/admin/machinery/privacy')({
  validateSearch: familySearchValidator(PRIVACY_JOBS),
  component: () => <PrivacyRoute />,
});
