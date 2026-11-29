import { HEALTH_FAMILY_OF, healthTitleOf, healthVerdict } from '@skating/core';

import { NOW } from '../crons/cronFixtures';
import type {
  HealthCronView,
  HealthMetersView,
  HealthSummaryView,
  HealthWeekView,
} from '../machineryTypes';

/**
 * **Health's fixtures** (stories and tests only), shaped exactly as `machineryHealth`'s reads answer,
 * on the cron pieces' pinned clock (`cronFixtures.NOW`, Wed 14 Oct 2026, 14:12:30 in New York).
 *
 * PLACEHOLDER (B01-8e-2 seams): only the *nothing recorded yet* states — every cron by its family and
 * title with no tick, no bars, nothing metered. W8 adds the board's busy state, all ok, a capped count
 * and the failed reads; W9's frame stories read the same builders. The four builders' names and
 * signatures are the contract both builders code against.
 */

export const HEALTH_NOW = NOW;

const DAY = 86_400_000;
/** The fixtures' UTC day (what `week` and `meters` are asked with). */
export const HEALTH_DAY = Math.floor(HEALTH_NOW / DAY) * DAY;

/** One cron as `summary` sends it; with no override, a cron with no tick recorded yet. */
export function healthCron(job: string, over: Partial<HealthCronView> = {}): HealthCronView {
  const family = HEALTH_FAMILY_OF[job];
  if (family === undefined) throw new Error(`healthFixtures: "${job}" has no family`);
  return {
    job,
    title: healthTitleOf(job),
    family,
    // The registry's finer label; Health draws the family, never this.
    pipeline: 'hygiene',
    schedule: { every: 6 * 3_600_000 },
    record: 'every',
    inputs: {},
    facts: { failStreak: 0, lastFailedAt: null, parked: 0, failing: 0 },
    capped: false,
    lastRun: null,
    lastOkAt: null,
    lastError: null,
    openRun: null,
    verdict: healthVerdict('notRecorded'),
    ...over,
  };
}

/** Every cron, nothing recorded yet (core's family table's order), over `over`. */
export function healthSummaryFixture(over: Partial<HealthSummaryView> = {}): HealthSummaryView {
  return {
    answeredAt: HEALTH_NOW,
    crons: Object.keys(HEALTH_FAMILY_OF).map((job) => healthCron(job)),
    running: [],
    counts: { needsHand: 0, retrying: 0 },
    corpus: null,
    ...over,
  };
}

/** Seven days before the first rollup: no bars, today quiet. */
export function healthWeekFixture(over: Partial<HealthWeekView> = {}): HealthWeekView {
  return {
    days: [],
    today: { day: HEALTH_DAY, red: 0, amber: 0, jobs: [], local: { failed: 0, stalled: 0 } },
    rolledUpThrough: null,
    ...over,
  };
}

/** Nothing metered: no ORS request today or before, no season counted. */
export function healthMetersFixture(over: Partial<HealthMetersView> = {}): HealthMetersView {
  return {
    ors: { today: 0, history: [] },
    fly: { season: null, machineMinutes: null },
    ...over,
  };
}
