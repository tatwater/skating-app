import { type HealthVerdict, healthCounts, healthFamilyOf, healthVerdict } from '@skating/core';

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
 * **What needs a hand and what is retrying, across Machinery** — the one count the rail badge, the
 * Health lane, Health's two callouts and the Overview card all draw: core's `healthCounts` over every
 * cron's verdict as the summary answered it (one instant, `answeredAt`, so no surface runs a tick
 * ahead of another) and the newest laptop runs' — the corpus run, the enrichment run and the summer
 * aerial build's lead row (`summary.corpus`, `summary.enrichment`, `summary.aerial`, which
 * the console's one read always asks for), so a stalled build raises the rail as a stalled campaign
 * does. A failed
 * or stalled laptop run waits on a person as much as a parked cron does, and the board's *Needs a
 * hand* counts it. A cron no family holds (a server newer than this page) is left out, as Health's
 * rows leave it out. `undefined` while the summary isn't read.
 */
export function machineryCounts(summary: HealthSummaryView | undefined): HealthCounts | undefined {
  if (summary === undefined) return undefined;
  const verdicts: HealthVerdict[] = summary.crons
    .filter((c) => healthFamilyOf(c.job) !== null)
    .map((c) => c.verdict);
  if (summary.corpus !== null) verdicts.push(summary.corpus.verdict);
  // An older server's answer may not carry the enrichment run yet.
  const enrichment = summary.enrichment ?? null;
  if (enrichment !== null) verdicts.push(enrichment.verdict);
  // Summer aerial (B05-3): optional on the server's type, absent from an older answer.
  const aerial = summary.aerial ?? null;
  if (aerial !== null) verdicts.push(aerial.verdict);
  // A deployment that states no tier (B07 §2.3): one item needing a hand, as the server counts it.
  if (summary.sharedData === 'noTier') verdicts.push(healthVerdict('noTier'));
  return healthCounts(verdicts);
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
