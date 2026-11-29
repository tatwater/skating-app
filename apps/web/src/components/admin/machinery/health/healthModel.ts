import type { HealthFamily, HealthHeartbeatCell, HealthTone, HealthVerdict } from '@skating/core';

import type {
  HealthMetersView,
  HealthRunnableJob,
  HealthSummaryView,
  HealthWeekView,
  LaneTailView,
} from '../machineryTypes';

/**
 * **Health's view model** (board 6.0): what each of the page's five sections draws, derived from the
 * reads on the browser's clock — `summary` (the console's one read, `useHealthSummary`), `week`,
 * `meters`, Weather's Open-Meteo meter, and the frame's lanes for *On your machine*. Every verdict is
 * core's `healthState` (re-read on the page's tick from the inputs `summary` carries); every word is
 * core's `HEALTH_WORD_TONE` / the shared word tables, so the page, the lanes and the Overview give one
 * answer.
 *
 * PLACEHOLDER (B01-8e-2 seams): the types are the contract; {@link healthPageOf} answers an empty page
 * until W8 builds it. W8 owns this file and may add fields; renaming or removing one W9 reads (none
 * today) is a seam request.
 */

/** Where a row goes: its family's built page (the cron selected there), or the runs drawer on Health. */
export type HealthRowLink =
  | { kind: 'page'; family: HealthFamily; to: string }
  | { kind: 'drawer'; job: string };

/** A *Needs a look* row: every red and amber cron (and laptop run), red first, then oldest first. */
export type NeedsALookRow = {
  /** The cron's registry name, or `corpus` / `enrichment` for a laptop run. */
  key: string;
  title: string;
  verdict: HealthVerdict;
  /** When the trouble began, for the ordering and the sub-line; `null` when no read says. */
  since: number | null;
  /** The tone's one sub-line (*Failed 3 times running since 04:12 · storage timed out*). */
  detail: string;
  link: HealthRowLink;
  /** *Run now* as the row's second button: one of the six, with parked work. */
  runNow: HealthRunnableJob | null;
};

/** One bar of *Failures · last 7 days*. */
export type HealthBar = {
  day: number;
  /** *Wed*, …, *Today*. */
  label: string;
  red: number;
  amber: number;
  /** Names the crons (*Sat · Depth load failed · repair gaps late*). */
  tooltip: string;
  today: boolean;
};

/** One of the twelve heartbeat cells (two rows of six). */
export type HeartbeatCellView = {
  cell: HealthHeartbeatCell;
  title: string;
  /** The family's newest recorded tick, `null` for none (*Not recorded yet*). */
  lastAt: number | null;
  /** The family's worst tone. */
  tone: HealthTone;
  /** Its fastest cron's schedule, or *Within the hour* for an all-sparse family. */
  detail: string;
};

/** A *Quotas* cell: no dollars (they wait for the Cost ledger). */
export type QuotaCellView =
  | { id: 'openMeteo'; today: number | null }
  | { id: 'ors'; today: number | null }
  | { id: 'fly'; machineMinutes: number | null; season: string | null };

/** One *Every job* row. */
export type EveryJobRow = {
  key: string;
  title: string;
  /** *Every 6 hours*, *Daily · 07:00* in the viewer's zone, *After a campaign*, *By hand*. */
  schedule: string;
  verdict: HealthVerdict;
  /** The last recorded tick (or run), `null` for none. */
  lastAt: number | null;
  link: HealthRowLink | null;
};

/** One family of *Every job*: a built family's head links its page; no link otherwise. */
export type EveryJobFamily = {
  family: HealthFamily | 'onYourMachine';
  title: string;
  /** The family's page when built (*Weather →*); `null` for a page still to come. */
  to: string | null;
  rows: EveryJobRow[];
};

/** The page, drawn. */
export type HealthPageView = {
  /** *53 crons on Convex · N by hand*. */
  cronCount: number;
  byHand: number;
  counts: HealthSummaryView['counts'];
  needsALook: NeedsALookRow[];
  /** `null` while `week` hasn't answered (or failed: a toast). */
  bars: HealthBar[] | null;
  heartbeats: HeartbeatCellView[];
  quotas: QuotaCellView[];
  families: EveryJobFamily[];
};

/** What the page is built from. */
export type HealthPageInputs = {
  summary: HealthSummaryView;
  week: HealthWeekView | undefined;
  meters: HealthMetersView | undefined;
  /** Open-Meteo's weighted calls today (Weather's `meterToday`), `undefined` until it answers. */
  openMeteoToday: number | undefined;
  /** The frame's lanes: *On your machine*'s Corpus and Enrichment tails. */
  lanes: { corpus?: LaneTailView; enrichment?: LaneTailView } | undefined;
  now: number;
  timeZone?: string;
};

/** The page at `now`. PLACEHOLDER: an empty page until W8 builds it. */
export function healthPageOf(inputs: HealthPageInputs): HealthPageView {
  return {
    cronCount: inputs.summary.crons.length,
    byHand: 0,
    counts: inputs.summary.counts,
    needsALook: [],
    bars: null,
    heartbeats: [],
    quotas: [],
    families: [],
  };
}
