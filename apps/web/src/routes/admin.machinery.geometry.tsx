import { GEOMETRY_JOBS } from '@skating/core';
import { createFileRoute } from '@tanstack/react-router';
import { familySearchValidator } from '../components/admin/machinery/family/familySearch';
import { GeometryRoute } from '../components/admin/machinery/geometry/GeometryRoute';

/**
 * Machinery › Geometry (B01-8i): a cron family's page on the scaffold. Its search (`job`, one of its
 * crons; `run`, a `cronRuns` id) is validated, never trusted. This file is only the route binding;
 * the page lives in `components/admin/machinery/geometry/GeometryRoute`.
 */
export const Route = createFileRoute('/admin/machinery/geometry')({
  validateSearch: familySearchValidator(GEOMETRY_JOBS),
  component: () => <GeometryRoute />,
});
