import { EXPENSIVE_RUN_REFUSAL, meterRunRefusal } from '@skating/core';
import { type RefObject, useState } from 'react';

import { ActionBar, type ActionBarItem } from '@/components/kit/action-bar';
import { ScheduleOnlyBar } from '@/components/kit/schedule-only-bar';
import type { RunnableJob, WeatherWrites } from './useWeatherWrites';
import {
  APPENDS,
  cronOf,
  REPAIR,
  RUNS_ON_SCHEDULE_ONLY,
  type WeatherCronView,
  type WeatherPageView,
} from './weatherModel';
import * as W from './weatherWords';

/**
 * **The floating bar** (board 6.5's *This cron: Run now (R) · Repair gaps now*), at the detail's
 * foot, for a viewer who may run the weather crons. Everything in it acts on the cron selected, or
 * says plainly where its run lands:
 *
 * - ***Run now*** (R) on the selected cron, pressable only when the server lists it as runnable
 *   (`runNowRefusal` is `null`) and the meter's rule lets it run; otherwise drawn disabled with the
 *   server's own sentence as its tooltip — `runNowRefusal ?? meterRunRefusal(today, expected)`, the
 *   two halves `runNow` throws in that order (the registry walk and the season watch say when they
 *   run; the archive says the season isn't open; a run already going says so; a fixed-time cron due
 *   on its own within half an hour says so; a run that would take today's Open-Meteo count past the
 *   line runs by hand stop at, 6,000 of the plan trigger's 7,000, says so and why). While today's
 *   meter hasn't answered
 *   (`meterWeighted` `null`) only the first half is drawn: the server judges the meter on the press.
 * - **A cron no one runs by hand** (the registry walk, the season watch: {@link RUNS_ON_SCHEDULE_ONLY})
 *   gets no button at all, but a plain line in its place — *Runs on schedule only* and the server's
 *   own reason — since a disabled button's tooltip never shows on a tap.
 * - ***Repair gaps now*** only on the two archive appends — the gap repair's *Run now*, the same
 *   rule read off the repair's own refusal (the meter never refuses it: the repair budgets itself).
 *   It starts the repair, not the selected cron, so its toast says the run shows under the repair.
 *   Not on the repair itself (its *Run now* is the same press), nor on any other cron. It has no
 *   key: *R* is *Run now*'s, and no key is used twice. It is an expensive run (D426): an admin
 *   without the expensive-runs grant sees it disabled, its tooltip saying what it needs, ahead of
 *   any other refusal. *Run now* needs no grant (the meter's rule guards it), except on the repair
 *   itself, which is this same press and is locked the same way.
 *
 * `null` for a viewer who can't write. A press is busy until its write answers; a refusal is a toast
 * (the write path's).
 */
export function WeatherActions({
  page,
  cron,
  meterWeighted,
  writes,
  canRunExpensive = true,
  pane,
}: {
  page: Pick<WeatherPageView, 'crons'>;
  cron: WeatherCronView;
  /** Today's weighted Open-Meteo calls (`meterToday`), or `null` before it answers. */
  meterWeighted: number | null;
  writes: WeatherWrites | null | undefined;
  /** The viewer holds expensive runs (D426); without it *Repair gaps now* is drawn locked. */
  canRunExpensive?: boolean;
  pane?: RefObject<HTMLElement | null>;
}) {
  const [busy, setBusy] = useState<'run' | 'repair' | null>(null);
  if (writes == null) return null;
  const run = (which: NonNullable<typeof busy>, write: () => Promise<boolean>) => {
    if (busy !== null) return;
    setBusy(which);
    void write().finally(() => setBusy(null));
  };
  if (RUNS_ON_SCHEDULE_ONLY.includes(cron.job)) {
    return (
      <ScheduleOnlyBar
        data-slot="weather-actions"
        label={W.BAR}
        text={W.scheduledOnly(cron.runNowRefusal)}
        lineSlot="weather-scheduled-only"
      />
    );
  }
  const repair = cronOf(page, REPAIR);
  const repairRefusal = !canRunExpensive
    ? EXPENSIVE_RUN_REFUSAL
    : repair === undefined
      ? W.SEASON_SHUT_NOTE
      : runRefusal(repair, meterWeighted);
  // *Run now* on the repair itself is *Repair gaps now* by another door: locked the same way.
  const cronRefusal =
    cron.job === REPAIR && !canRunExpensive
      ? EXPENSIVE_RUN_REFUSAL
      : runRefusal(cron, meterWeighted);
  const items: ActionBarItem[] = [
    {
      id: 'run',
      label: W.RUN_NOW,
      hotkey: 'R',
      what: cronRefusal ?? W.RUN_NOW_WHAT,
      disabled: cronRefusal !== null,
      loading: busy === 'run',
      // Only a cron the server lists as runnable is ever sent (the button is disabled otherwise).
      onPress: () => run('run', () => writes.runNow(cron.job as RunnableJob)),
    },
  ];
  if (APPENDS.includes(cron.job)) {
    items.push({
      id: 'repair',
      label: W.REPAIR_GAPS_NOW,
      hotkey: null,
      what: repairRefusal ?? W.REPAIR_WHAT,
      disabled: repairRefusal !== null,
      loading: busy === 'repair',
      onPress: () => run('repair', () => writes.repairGapsNow(cron.job)),
    });
  }
  return (
    <ActionBar
      data-slot="weather-actions"
      aria-label={W.BAR}
      groups={[{ id: 'cron', label: W.BAR, items }]}
      {...(pane !== undefined && { pane })}
    />
  );
}

/**
 * The sentence a press of `cron` would be refused with, or `null`: the server's `runNowRefusal`
 * first, then core's `meterRunRefusal` on today's meter — the order `runNow` checks them in.
 */
export function runRefusal(
  cron: Pick<WeatherCronView, 'runNowRefusal' | 'expectedWeighted'>,
  meterWeighted: number | null,
): string | null {
  if (cron.runNowRefusal !== null) return cron.runNowRefusal;
  return meterWeighted === null ? null : meterRunRefusal(meterWeighted, cron.expectedWeighted);
}
