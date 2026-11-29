import { createFileRoute } from '@tanstack/react-router';
import { EnrichmentRoute } from '../components/admin/machinery/enrichment/EnrichmentRoute';
import { validateEnrichmentSearch } from '../components/admin/machinery/enrichmentSearch';

/**
 * Machinery › Enrichment (B01-8d-2, D351, D352): the loaders that add facts to a body after the
 * campaign — depth, elevation, wind, contours, access, region stats — their runs, newest first, and
 * coverage from the Bodies library's stored counts. Its search (`run`, an `importRuns` id) is
 * validated, never trusted. This file is only the route binding; the page lives in
 * `components/admin/machinery/enrichment/EnrichmentRoute`.
 */
export const Route = createFileRoute('/admin/machinery/enrichment')({
  validateSearch: validateEnrichmentSearch,
  component: () => <EnrichmentRoute />,
});
