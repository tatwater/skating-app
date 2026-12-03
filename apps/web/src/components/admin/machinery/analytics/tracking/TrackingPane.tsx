import type { MetricKey } from '@skating/core';
import type { ReactNode } from 'react';
import type { AnalyticsCatalogRead } from '../analyticsModel';

/**
 * ***What we track*** (B01-8h-1, D398; W-B) — one row a metric of core's `METRICS`, in the board's
 * groups (core's `METRIC_HOME`): what it is, who writes it (*Rolled up every 6 hours*, *Weekly*,
 * *As it happens*, *Each 3DHP release*), the UTC day it was last written, its newest value as
 * numbers, its state (the model's `metricFreshness(row, catalog.lastRollup, now)`, core's one rule:
 * stale, partial, not recorded and failed amber, never red; a metric written past its cap or with a
 * text-length part saved as null reads partial; the season walk's two read fresh while the season's
 * record is closed) and where else it is drawn. Opening a row (`metric`) shows its 14 UTC days
 * (`machineryAnalytics.trend`, read only while open; its failure a toast). No six charts, no inbox
 * tile, nothing of PostHog (A1, A4, A5).
 *
 * The route mounts `catalog` once (paced at ten minutes) for the head and this pane and hands its
 * answer here: `undefined` while it isn't in, or after it failed (the route toasts the failure;
 * this pane draws its skeleton, never stale rows as current).
 *
 * The seams: the props are the contract; the body draws nothing until W-B.
 */
export type TrackingPaneProps = {
  catalog: AnalyticsCatalogRead | undefined;
  /** The viewer's clock on Machinery's read clock: freshness is judged against it. */
  now: number;
  /** The metric whose 14 days are open (the URL's `metric`). */
  metric: MetricKey | undefined;
  onMetric: (metric: MetricKey | undefined) => void;
};

export function TrackingPane(_props: TrackingPaneProps): ReactNode {
  return null;
}
