import { createFileRoute } from '@tanstack/react-router';
import { AnalyticsRoute } from '../components/admin/machinery/analytics/AnalyticsRoute';
import { analyticsSearchValidator } from '../components/admin/machinery/analytics/analyticsSearch';

/**
 * Machinery › Analytics (B01-8h-1): the operator-metrics pipeline — whether the numbers the console
 * draws are being written, on time, from whole reads, and if not which and why. Its search (`job`,
 * one of its five crons; `run`, a `cronRuns` id; `show`, a *By hand* row; `metric`, a metric's 14
 * days) is validated, never trusted. This file is only the route binding; the page lives in
 * `components/admin/machinery/analytics/AnalyticsRoute`.
 */
export const Route = createFileRoute('/admin/machinery/analytics')({
  validateSearch: analyticsSearchValidator,
  component: () => <AnalyticsRoute />,
});
