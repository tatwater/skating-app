import { healthTitleOf } from '@skating/core';
import { type RefObject, useState } from 'react';

import { ActionBar } from '@/components/kit/action-bar';
import { ScheduleOnlyBar } from '@/components/kit/schedule-only-bar';
import { runNowGate } from '../health/healthModel';
import * as H from '../health/healthWords';
import type { HealthWrites } from '../health/useHealthWrites';
import type { HealthSummaryView } from '../machineryTypes';
import { scheduleOnlyLine } from '../words/machineryWords';
import type { FamilyAction } from './familyModel';
import * as F from './familyWords';

/**
 * **A cron's action bar**, from its family's `FamilyAction`:
 *
 * - `scheduleOnly` — *Runs on schedule only · <reason>*, one plain line in the bar (R1: nothing to
 *   press, so nothing a tap can't explain; the kit's `ScheduleOnlyBar`, Weather's line too); drawn
 *   for every viewer.
 * - `runNow` — Health's own press (`useHealthWrites`: the audit, the receipt, a refusal as a toast),
 *   for a viewer with `machinery.crons`; drawn disabled with the reason as its tooltip only where the
 *   summary already knows the server would refuse (Health's `runNowGate`). Nothing for anyone else.
 * - `custom` — the family's own.
 */
export function FamilyActionBar({
  action,
  noun = F.BAR,
  summary,
  writes,
  pane,
}: {
  action: FamilyAction;
  /** The bar's kicker, the family's word for one of its crons (*This sweep*); *This cron* otherwise. */
  noun?: string;
  summary: HealthSummaryView | undefined;
  /** Health's press; `null` for a viewer without `machinery.crons`. */
  writes: HealthWrites | null;
  pane?: RefObject<HTMLElement | null>;
}) {
  const [busy, setBusy] = useState(false);
  switch (action.kind) {
    case 'scheduleOnly':
      return (
        <ScheduleOnlyBar
          data-slot="family-actions"
          label={noun}
          text={scheduleOnlyLine(action.reason)}
        />
      );
    case 'custom':
      return <>{action.render()}</>;
    default: {
      const gate = runNowGate(action.job, summary, writes !== null);
      if (gate === null || writes === null) return null;
      const kicker = action.noun ?? noun;
      // The family's own refusal where it gives one (Geometry's retry while it runs), else Health's:
      // a family adds a refusal, never lifts Health's.
      const refusal = action.refusal ?? gate.refusal;
      return (
        <ActionBar
          data-slot="family-actions"
          aria-label={kicker}
          groups={[
            {
              id: 'cron',
              label: kicker,
              items: [
                {
                  id: 'run',
                  label: action.label,
                  hotkey: 'R',
                  what: refusal ?? action.what ?? H.runNowWhat(healthTitleOf(action.job)),
                  disabled: refusal !== null,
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
