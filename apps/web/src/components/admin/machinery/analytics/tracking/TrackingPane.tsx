import { api } from '@skating/convex/api';
import type { MetricKey } from '@skating/core';
import type { ReactNode } from 'react';

import { useRole } from '@/lib/useRole';

import { isFailed, type Loadable, read, useConsoleReadSet } from '../../../reads/consoleReads';
import { useFailureToast } from '../../crons/CronRunsDrawer';
import { utcDayStart } from '../../readClock';
import type { AnalyticsCatalogRead, AnalyticsTrendRead } from '../analyticsModel';
import { MetricDays, TrackingView, type TrendState } from './TrackingView';
import * as T from './trackingWords';

/**
 * ***What we track*** (B01-8h-1, D398; W-B) — one row a metric of core's `METRICS`, in the board's
 * groups (core's `METRIC_HOME`): what it is, who writes it (*Every 6 hours*, *Weekly*, *As it
 * happens*, *Each 3DHP release*), the UTC day it was last written, its newest value as numbers, its
 * state (the model's `metricFreshness(row, catalog.lastRollup, now)`, core's one rule: stale,
 * partial, not recorded and failed amber, never red; a metric written past its cap or with a
 * text-length part saved as null reads partial; the season walk's two read fresh while the season's
 * record is closed) and where else it is drawn. Opening a row (`metric`) shows its 14 UTC days
 * (`machineryAnalytics.trend`, read only while open; its failure a toast). No six charts, no inbox
 * tile, nothing of PostHog (A1, A4, A5).
 *
 * The route mounts `catalog` once (paced at ten minutes) for the head and this pane and hands its
 * answer here: `undefined` while it isn't in, or after it failed (the route toasts the failure;
 * this pane draws its skeleton, never stale rows as current).
 *
 * Wired: the trend read lives in {@link MetricTrend}, mounted only inside the open row, so a pane
 * with nothing open asks nothing. It is keyed on the open metric and the read clock's UTC day; it
 * waits on `machinery.read`; a failure is a toast with *Try again* and the days hold their
 * skeleton. Drawn by `TrackingView`.
 */
export type TrackingPaneProps = {
  catalog: AnalyticsCatalogRead | undefined;
  /** The viewer's clock on Machinery's read clock: freshness is judged against it. */
  now: number;
  /** The metric whose 14 days are open (the URL's `metric`). */
  metric: MetricKey | undefined;
  onMetric: (metric: MetricKey | undefined) => void;
};

export function TrackingPane({ catalog, now, metric, onMetric }: TrackingPaneProps): ReactNode {
  return (
    <TrackingView
      catalog={catalog}
      now={now}
      metric={metric}
      onMetric={onMetric}
      daysOf={(m, label) => <MetricTrend key={m} metric={m} label={label} now={now} />}
    />
  );
}

/** One metric's 14 days, read while its row is open. */
export function MetricTrend({
  metric,
  label,
  now,
}: {
  metric: MetricKey;
  label: string;
  now: number;
}): ReactNode {
  const { can } = useRole();
  const canRead = can('machinery.read');
  // The read clock's UTC day: the 14 days end with it, and the read is asked again once a day.
  const day = utcDayStart(now);
  const { reads } = useConsoleReadSet({
    trend: canRead ? read(api.machineryAnalytics.trend, { metric, day }) : null,
  });
  const asked = reads.trend as Loadable<AnalyticsTrendRead>;
  const failed = isFailed(asked);
  useFailureToast(failed ? asked : null, T.TREND_FAILED, T.TREND_FAILED_KEY);
  const state: TrendState =
    failed || !canRead
      ? { kind: 'failed' }
      : asked === undefined
        ? { kind: 'loading' }
        : { kind: 'view', read: asked };
  return <MetricDays label={label} state={state} endAt={day} />;
}
