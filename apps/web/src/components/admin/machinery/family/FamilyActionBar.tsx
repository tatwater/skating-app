import { healthTitleOf } from '@skating/core';
import { type RefObject, useState } from 'react';

import { ActionBar } from '@/components/kit/action-bar';
import { runNowGate } from '../health/healthModel';
import * as H from '../health/healthWords';
import type { HealthWrites } from '../health/useHealthWrites';
import type { HealthSummaryView } from '../machineryTypes';
import type { FamilyAction } from './familyModel';
import * as F from './familyWords';
import { ScheduleOnlyPill } from './ScheduleOnlyPill';

/**
 * **A cron's action bar**, from its family's `FamilyAction`:
 *
 * - `scheduleOnly` — *Runs on schedule only* with its reason in plain words (R1: nothing to press, so
 *   nothing a tap can't explain); drawn for every viewer.
 * - `runNow` — Health's own press (`useHealthWrites`: the audit, the receipt, a refusal as a toast),
 *   for a viewer with `machinery.crons`; drawn disabled with the reason as its tooltip only where the
 *   summary already knows the server would refuse (Health's `runNowGate`). Nothing for anyone else.
 * - `custom` — the family's own.
 */
export function FamilyActionBar({
  action,
  summary,
  writes,
  pane,
}: {
  action: FamilyAction;
  summary: HealthSummaryView | undefined;
  /** Health's press; `null` for a viewer without `machinery.crons`. */
  writes: HealthWrites | null;
  pane?: RefObject<HTMLElement | null>;
}) {
  const [busy, setBusy] = useState(false);
  switch (action.kind) {
    case 'scheduleOnly':
      return <ScheduleOnlyPill kicker={F.BAR} label={F.SCHEDULE_ONLY} reason={action.reason} />;
    case 'custom':
      return <>{action.render()}</>;
    default: {
      const gate = runNowGate(action.job, summary, writes !== null);
      if (gate === null || writes === null) return null;
      return (
        <ActionBar
          data-slot="family-actions"
          aria-label={F.BAR}
          groups={[
            {
              id: 'cron',
              label: F.BAR,
              items: [
                {
                  id: 'run',
                  label: action.label,
                  hotkey: 'R',
                  what: gate.refusal ?? H.runNowWhat(healthTitleOf(action.job)),
                  disabled: gate.refusal !== null,
                  loading: busy,
                  onPress: () => {
                    if (busy) return;
                    setBusy(true);
                    void writes.runNow(action.job).finally(() => setBusy(false));
                  },
                },
              ],
            },
          ]}
          {...(pane !== undefined && { pane })}
        />
      );
    }
  }
}
