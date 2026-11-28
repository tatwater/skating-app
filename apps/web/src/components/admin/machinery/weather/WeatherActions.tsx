import { type RefObject, useState } from 'react';

import { ActionBar, type ActionBarButton } from '@/components/kit/action-bar';
import type { RunnableJob, WeatherWrites } from './useWeatherWrites';
import { cronOf, REPAIR, type WeatherCronView, type WeatherPageView } from './weatherModel';
import * as W from './weatherWords';

/**
 * **The floating bar** (board 6.5's *This cron: Run now (R) · Repair gaps now*), at the detail's
 * foot, for a viewer who may run the weather crons:
 *
 * - ***Run now*** (R) on the selected cron, pressable only when the server lists it as runnable
 *   (`runNowRefusal` is `null`); otherwise drawn disabled with the server's own sentence as its
 *   tooltip (the registry walk and the season watch say when they run; the archive says the season
 *   isn't open; a run already going says so).
 * - ***Repair gaps now*** always — the gap repair's *Run now*, the same rule read off the repair's
 *   own refusal. It has no key: *R* is *Run now*'s, and no key is used twice.
 *
 * `null` for a viewer who can't write. A press is busy until its write answers; a refusal is a toast
 * (the write path's).
 */
export function WeatherActions({
  page,
  cron,
  writes,
  pane,
}: {
  page: Pick<WeatherPageView, 'crons'>;
  cron: WeatherCronView;
  writes: WeatherWrites | null | undefined;
  pane?: RefObject<HTMLElement | null>;
}) {
  const [busy, setBusy] = useState<'run' | 'repair' | null>(null);
  if (writes == null) return null;
  const run = (which: NonNullable<typeof busy>, write: () => Promise<boolean>) => {
    if (busy !== null) return;
    setBusy(which);
    void write().finally(() => setBusy(null));
  };
  const repair = cronOf(page, REPAIR);
  const repairRefusal = repair === undefined ? W.SEASON_SHUT_NOTE : repair.runNowRefusal;
  const items: ActionBarButton[] = [
    {
      id: 'run',
      label: W.RUN_NOW,
      hotkey: 'R',
      what: cron.runNowRefusal ?? W.RUN_NOW_WHAT,
      disabled: cron.runNowRefusal !== null,
      loading: busy === 'run',
      // Only a cron the server lists as runnable is ever sent (the button is disabled otherwise).
      onPress: () => run('run', () => writes.runNow(cron.job as RunnableJob)),
    },
    {
      id: 'repair',
      label: W.REPAIR_GAPS_NOW,
      hotkey: null,
      what: repairRefusal ?? W.REPAIR_WHAT,
      disabled: repairRefusal !== null,
      loading: busy === 'repair',
      onPress: () => run('repair', () => writes.repairGapsNow()),
    },
  ];
  return (
    <ActionBar
      data-slot="weather-actions"
      aria-label={W.BAR}
      groups={[{ id: 'cron', label: W.BAR, items }]}
      {...(pane !== undefined && { pane })}
    />
  );
}
