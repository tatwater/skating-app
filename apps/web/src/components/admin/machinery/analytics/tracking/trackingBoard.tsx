/**
 * Story support: *What we track* and the *By hand* details drawn from the fixtures through the
 * panes' own views — the open metric's 14 days from a fixture trend (or held, its failure through
 * the pane's own words and toast key), the catalog's releases likewise, a copy landing nowhere but
 * the board. Two shapes: the panes alone at the detail's size on board 6.8 (780 × 2120 of the 1440
 * board) or a phone's 360, and {@link BoardTrackingPane} / {@link BoardByHandPane} for the page's
 * own board (the integrated page's stories). Story-only; nothing in the app imports it.
 */
import type { MetricKey } from '@skating/core';
import { useEffect, useState } from 'react';

import { Toaster } from '@/components/kit/toast';
import { FAILED_READ } from '../../../reads/readFailureFixtures';
import { useFailureToast } from '../../crons/CronRunsDrawer';
import type { AnalyticsCatalogRead, AnalyticsTrendRead } from '../analyticsModel';
import type { AnalyticsByHand } from '../analyticsSearch';
import { BackfillView, type CatalogHistoryState, CatalogView } from './ByHandView';
import { TrackingView, TrendDays, type TrendState } from './TrackingView';
import {
  CATALOG_HISTORY,
  COMMENTS_TREND,
  NOW,
  QUIET_TRACKING,
  REPORTS_TREND,
  trendOf,
  ZONE,
} from './trackingFixtures';
import * as T from './trackingWords';

/** A metric's 14 days as the board answers them: its fixture, else a steady week. */
export function boardTrendOf(metric: MetricKey): AnalyticsTrendRead {
  if (metric === 'reports_created') return REPORTS_TREND;
  if (metric === 'comments_created') return COMMENTS_TREND;
  return trendOf(metric, [3, 4, 3, 5, 6, 4, 3, 5, 4, 6, 7, 5, 4, 6]);
}

/** How the board answers the trend: from the fixtures, still on its way, or failed. */
export type BoardTrend = 'view' | 'loading' | 'failed';
/** How the board answers the catalog's history. */
export type BoardHistory = CatalogHistoryState;

function Docked({ on, title, id }: { on: boolean; title: string; id: string }) {
  // Said once the dock is listening (its queue drops a toast added before it subscribes).
  const [docked, setDocked] = useState(false);
  useEffect(() => setDocked(true), []);
  useFailureToast(docked && on ? FAILED_READ : null, title, id);
  return null;
}

/** The trend's slot: its days from the board's answer, its failure toasted as the pane's. */
function BoardDays({
  metric,
  label,
  trend,
  now,
}: {
  metric: MetricKey;
  label: string;
  trend: BoardTrend;
  now: number;
}) {
  const state: TrendState =
    trend === 'view' ? { kind: 'view', read: boardTrendOf(metric) } : { kind: trend };
  return (
    <>
      <TrendDays label={label} state={state} endAt={now} />
      <Docked on={trend === 'failed'} title={T.TREND_FAILED} id={T.TREND_FAILED_KEY} />
    </>
  );
}

/** *What we track* in the page's slot: the fixtures' days, the zone pinned. */
export function BoardTrackingPane({
  catalog,
  now = NOW,
  metric,
  onMetric,
  trend = 'view',
}: {
  catalog: AnalyticsCatalogRead | undefined;
  now?: number;
  metric: MetricKey | undefined;
  onMetric: (metric: MetricKey | undefined) => void;
  trend?: BoardTrend;
}) {
  return (
    <TrackingView
      catalog={catalog}
      now={now}
      timeZone={ZONE}
      metric={metric}
      onMetric={onMetric}
      daysOf={(m, label) => <BoardDays key={m} metric={m} label={label} trend={trend} now={now} />}
    />
  );
}

/** A *By hand* detail in the page's slot: the backfill, or the catalog from the board's answer. */
export function BoardByHandPane({
  which,
  history = { kind: 'view', history: CATALOG_HISTORY },
  onCopy = () => true,
}: {
  which: AnalyticsByHand;
  history?: BoardHistory;
  onCopy?: (text: string) => boolean;
}) {
  return which === 'backfill' ? (
    <BackfillView onCopy={onCopy} consoleTier="dev" />
  ) : (
    <>
      <CatalogView state={history} onCopy={onCopy} consoleTier="dev" />
      <Docked on={history.kind === 'failed'} title={T.CATALOG_FAILED} id={T.CATALOG_FAILED_KEY} />
    </>
  );
}

export type TrackingBoardProps = {
  /** `'notIn'`: `catalog` not in, or failed (the route's toast). */
  catalog?: AnalyticsCatalogRead | 'notIn';
  now?: number;
  /** The metric open at the start (the URL's `metric`). */
  initialMetric?: MetricKey;
  trend?: BoardTrend;
  /** A stand-in for the browser's Back: closes the open metric as a URL without it would. */
  browserBack?: boolean;
  className?: string;
};

/** *What we track* alone at the detail's size, its open metric held in state like the URL. */
export function TrackingBoard({
  catalog = QUIET_TRACKING,
  now = NOW,
  initialMetric,
  trend = 'view',
  browserBack = false,
  className = 'h-[132.5rem] w-[48.75rem]',
}: TrackingBoardProps) {
  const [metric, setMetric] = useState<MetricKey | undefined>(initialMetric);
  return (
    <>
      <div
        data-slot="tracking-board"
        data-metric={metric}
        className={`flex flex-col border border-solid border-line bg-bg ${className}`}
      >
        <BoardTrackingPane
          catalog={catalog === 'notIn' ? undefined : catalog}
          now={now}
          metric={metric}
          onMetric={setMetric}
          trend={trend}
        />
      </div>
      {browserBack && (
        <button type="button" data-slot="browser-back" onClick={() => setMetric(undefined)}>
          Back
        </button>
      )}
      <Toaster />
    </>
  );
}

/** A *By hand* detail alone at the detail's size. */
export function ByHandBoard({
  which,
  history,
  className = 'h-[60rem] w-[48.75rem]',
}: {
  which: AnalyticsByHand;
  history?: BoardHistory;
  className?: string;
}) {
  const [copied, setCopied] = useState<string | null>(null);
  return (
    <>
      <div
        data-slot="by-hand-board"
        data-copied={copied ?? undefined}
        className={`flex flex-col border border-solid border-line bg-bg ${className}`}
      >
        <BoardByHandPane
          which={which}
          {...(history !== undefined && { history })}
          onCopy={(text) => {
            setCopied(text);
            return true;
          }}
        />
      </div>
      <Toaster />
    </>
  );
}
