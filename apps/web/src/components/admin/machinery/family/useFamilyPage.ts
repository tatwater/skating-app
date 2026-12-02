import { api } from '@skating/convex/api';
import { MACHINERY_READ_CLOCK_MS } from '@skating/core';
import { useMemo, useState } from 'react';

import { useRole } from '@/lib/useRole';
import { useTickingNow } from '../../body/tabs/tabParts';
import { isFailed, type Loadable, loaded, read, useConsoleReadSet } from '../../reads/consoleReads';
import { useFailureToast } from '../crons/CronRunsDrawer';
import { useHealthSummary } from '../healthSummary';
import type { HealthSummaryView } from '../machineryTypes';
import { useMachineryReadClock, usePacedRead, utcDayStart } from '../readClock';
import {
  type FamilyCronGroupView,
  type FamilyCronState,
  type FamilyDaysRead,
  type FamilyPageSpec,
  type FamilyTodayRead,
  familyCountsOf,
  familyCronsOf,
  familyGroupsOf,
} from './familyModel';
import * as F from './familyWords';

/**
 * **A family page's reads, wired** (B01-8g, D400) — everything the scaffold draws, through the
 * console's one read layer:
 *
 * - **The console's one Health summary** (`useHealthSummary`, read once by the layout and paced
 *   there): every cron's schedule, heartbeat, last run and work. No second summary read, ever.
 * - **`machineryFamily.days({ family, day })`**: the rolled-up days before today, keyed on the UTC
 *   day (Machinery's read clock's, so it turns within ten minutes of midnight); about one execution a
 *   day per open tab.
 * - **`machineryFamily.today({ family, day })`**: today's run rows, **paced at ten minutes**
 *   (`usePacedRead`, as Weather paces its meter): it re-runs on every run row the family writes.
 *
 * Every verdict is re-read on the browser's clock (`now`, each second unless the page passes its
 * own) from the summary's inputs, by core's rule. A day read that fails is a toast with *Try again*
 * (D268), and its numbers are not drawn as current (the totals and bars go blank, never zero).
 * Every read waits on `machinery.read`.
 */

/** How long today's read rests after an answer that moved: Machinery's ten-minute read clock. */
export const FAMILY_TODAY_PACE_MS = MACHINERY_READ_CLOCK_MS;

/** Where the page stands: the summary not in yet, held, or failed with nothing held (its toast said). */
export type FamilyPageStatus = 'loading' | 'view' | 'none';

export type FamilyPageData<Job extends string = string> = {
  status: FamilyPageStatus;
  /** The family's crons the summary carries, in board order, each at `now`. */
  crons: FamilyCronState<Job>[];
  groups: FamilyCronGroupView[];
  /** The head's counts (core's `healthCounts` over the family's verdicts). */
  counts: { needsHand: number; retrying: number };
  summary: HealthSummaryView | undefined;
  now: number;
  timeZone?: string;
};

/** Two answers of today's read that draw the same. */
const sameToday = (a: FamilyTodayRead, b: FamilyTodayRead) =>
  a === b || JSON.stringify(a) === JSON.stringify(b);

/**
 * The two day reads' failures, as toasts (never inline). Exported for a story that draws a failure
 * through the same words and keys.
 */
export function useFamilyReadToasts(
  family: string,
  days: Loadable<unknown>,
  today: Loadable<unknown>,
) {
  useFailureToast(isFailed(days) ? days : null, F.DAYS_FAILED, `family-days:${family}`);
  useFailureToast(isFailed(today) ? today : null, F.TODAY_FAILED, `family-today:${family}`);
}

/** The day reads, paced, with their failures said. */
function useFamilyDayReads(family: FamilyPageSpec['family'], canRead: boolean) {
  const clock = useMachineryReadClock();
  const day = utcDayStart(clock);
  const { reads } = useConsoleReadSet({
    days: canRead ? read(api.machineryFamily.days, { family, day }) : null,
  });
  const [ask, setAsk] = useState(true);
  const { reads: todayReads } = useConsoleReadSet({
    today: canRead && ask ? read(api.machineryFamily.today, { family, day }) : null,
  });
  const daysAsked = reads.days as Loadable<FamilyDaysRead>;
  const todayAsked = todayReads.today as Loadable<FamilyTodayRead>;
  const paced = usePacedRead(loaded(todayAsked), FAMILY_TODAY_PACE_MS, sameToday, day);
  if (paced.ask !== ask) setAsk(paced.ask);
  useFamilyReadToasts(family, daysAsked, todayAsked);
  return {
    days: loaded(daysAsked),
    // A failed answer is never drawn as current, even one held from before.
    today: isFailed(todayAsked) ? undefined : paced.value,
  };
}

export function useFamilyPage<Job extends string>(
  spec: FamilyPageSpec<Job>,
  options: { now?: number; timeZone?: string } = {},
): FamilyPageData<Job> {
  const { can } = useRole();
  const canRead = can('machinery.read');
  const ticking = useTickingNow(TICK_MS);
  const now = options.now ?? ticking;
  const { summary, failed } = useHealthSummary();
  const { days, today } = useFamilyDayReads(spec.family, canRead);
  const timeZone = options.timeZone;
  return useMemo(() => {
    const family = (summary?.crons ?? []).filter((c) => c.family === spec.family);
    const crons = familyCronsOf(spec, family, days, today, now, timeZone);
    return {
      status: summary !== undefined ? 'view' : failed === true || !canRead ? 'none' : 'loading',
      crons,
      groups: familyGroupsOf(spec, crons),
      counts: familyCountsOf(crons),
      summary,
      now,
      ...(timeZone !== undefined && { timeZone }),
    };
  }, [spec, summary, failed, canRead, days, today, now, timeZone]);
}

/** How often the verdicts and the rows' ages are re-read. */
const TICK_MS = 1_000;
