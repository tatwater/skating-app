import type { HealthSummaryView } from '../machineryTypes';

/**
 * **The frame's readings of Health's summary** (B01-8e-2): one count in two places — the rail's
 * Machinery badge and the sidebar's Health lane both show the needs-a-hand count (red); with none, the
 * retrying count (amber) on the lane and nothing on the rail (the rail's rule: what waits on a person,
 * never a `0`). A summary not read (loading, failed, not the viewer's) draws nothing — never a guess.
 *
 * PLACEHOLDER (B01-8e-2 seams): both answer nothing until W9 builds them; the signatures are the
 * contract `ConsoleLayout` and `MachineryLanes` are wired to. W9 owns this file.
 */

/** The Health lane's tail, as `MachineryLanes` takes it: the summary's callout counts. */
export type HealthLaneTail = HealthSummaryView['counts'];

/** The rail's Machinery badge (`RailMode`'s `count` / `countTone`), or nothing. */
export function machineryRailCount(_summary: HealthSummaryView | undefined): {
  count?: number;
  countTone?: 'warn' | 'bad';
} {
  return {};
}

/** The Health lane's tail from the summary, or `undefined` while it isn't read. */
export function healthLaneTail(
  _summary: HealthSummaryView | undefined,
): HealthLaneTail | undefined {
  return undefined;
}
