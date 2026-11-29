import type { HealthCounts } from '../laneHealth';
import type { HealthSummaryView } from '../machineryTypes';

/**
 * **The frame's readings of Health's summary** (B01-8e-2): one count in every place it is drawn —
 * the rail's Machinery badge, the sidebar's Health lane and the Overview's Machinery card all count
 * from {@link machineryCounts}, so the board's two numbers for one thing (1 on the rail, 3 on the lane)
 * can't come back. With none needing a hand, the lane shows the retrying count (amber) and the rail
 * nothing (the rail's rule: what waits on a person, never a `0`). A summary not read (loading, failed,
 * not the viewer's) draws nothing — never a guess.
 */

/** The Health lane's tail, as `MachineryLanes` takes it: the callout counts. */
export type HealthLaneTail = HealthCounts;

/**
 * **What needs a hand and what is retrying, across Machinery**: the summary's counts over every cron,
 * with the newest laptop run's tone added (`summary.corpus`, which the console's one read always asks
 * for) — a stalled or failed campaign waits on a person as much as a parked cron does, and the board's
 * *Needs a hand* counts it. `undefined` while the summary isn't read.
 */
export function machineryCounts(summary: HealthSummaryView | undefined): HealthCounts | undefined {
  if (summary === undefined) return undefined;
  const tone = summary.corpus?.verdict.tone ?? null;
  return {
    needsHand: summary.counts.needsHand + (tone === 'red' ? 1 : 0),
    retrying: summary.counts.retrying + (tone === 'amber' ? 1 : 0),
  };
}

/** The rail's Machinery badge (`RailMode`'s `count` / `countTone`): the needs-a-hand count, or nothing. */
export function machineryRailCount(summary: HealthSummaryView | undefined): {
  count?: number;
  countTone?: 'warn' | 'bad';
} {
  const counts = machineryCounts(summary);
  return counts === undefined || counts.needsHand === 0
    ? {}
    : { count: counts.needsHand, countTone: 'bad' };
}

/** The Health lane's tail from the summary, or `undefined` while it isn't read. */
export function healthLaneTail(summary: HealthSummaryView | undefined): HealthLaneTail | undefined {
  return machineryCounts(summary);
}
