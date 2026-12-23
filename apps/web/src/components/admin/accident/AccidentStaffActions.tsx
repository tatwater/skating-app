import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import {
  ACCIDENT_OUTCOME_WORDS,
  type Accident,
  AUDIT_REASON_MAX,
  isGraveOutcome,
} from '@skating/core';
import { useMutation } from 'convex/react';
import { type ReactNode, useState } from 'react';

import { Button } from '@/components/kit/button';
import { toast } from '@/components/kit/toast';
import { AskDialog } from '../people/person/AskDialog';
import { said } from '../said';
import type { Receipt } from '../shell/undo';
import { ACCIDENT_ADMIN_WORDS as W } from './accidentAdminWords';

export type AccidentAction = 'clear' | 'strip' | 'show' | 'hide';

const ATTRS: Record<AccidentAction, string> = {
  show: 'accident-show-outcome',
  hide: 'accident-hide-outcome',
  clear: 'accident-clear-rescue',
  strip: 'accident-hide-from-strip',
};
const DONE: Record<AccidentAction, { done: string; refused: string }> = {
  show: { done: W.showDone, refused: W.showRefused },
  hide: { done: W.hideDone, refused: W.hideRefused },
  clear: { done: W.clearDone, refused: W.clearRefused },
  strip: { done: W.stripDone, refused: W.stripRefused },
};

/** What each one asks before it runs. */
function asks(action: AccidentAction, outcome: Accident['outcome']): ReactNode {
  if (action === 'clear') return W.clearBody;
  if (action === 'strip') return W.stripBody;
  if (action === 'hide' || outcome === undefined) return W.hideBody;
  return (
    <>
      {W.showBody(ACCIDENT_OUTCOME_WORDS[outcome])}
      {isGraveOutcome(outcome) && <strong className="font-semibold text-fg"> {W.showGrave}</strong>}
    </>
  );
}

/**
 * What staff can do to an accident report short of hiding it: let readers see how everyone is, where that
 * would help the community, or take it off again; clear the rescue words, for someone named there who asks
 * to be left out; and take it out of the strip. Each asks once. Showing how everyone is has to say why,
 * since the author was told it would stay with moderators; the others take a reason if there's one to give.
 */
export function AccidentStaffActionsView({
  accident,
  canStrip,
  onAct,
}: {
  accident: Accident;
  /** The strip could still be showing it. */
  canStrip: boolean;
  /** Resolves whether it landed; a refusal has said itself already. */
  onAct: (action: AccidentAction, reason: string, outcome: Accident['outcome']) => Promise<boolean>;
}) {
  // How everyone was as they pressed: an answer that changes under the open question isn't what they read.
  const [{ ask, read }, setAsked] = useState<{ ask: AccidentAction; read: Accident['outcome'] }>({
    ask: 'clear',
    read: undefined,
  });
  const [open, setOpen] = useState(false);
  const { outcome, outcomeShown, rescue } = accident;
  const offered: AccidentAction[] = [
    ...(outcome !== undefined
      ? [outcomeShown === true ? ('hide' as const) : ('show' as const)]
      : []),
    ...(rescue !== undefined ? ['clear' as const] : []),
    ...(canStrip ? ['strip' as const] : []),
  ];
  if (offered.length === 0 && !open) return null;
  return (
    <div data-slot="accident-staff-actions" className="flex flex-wrap gap-(--space-2)">
      {offered.map((action) => (
        <Button
          key={action}
          size="sm"
          data-attr={ATTRS[action]}
          onClick={() => {
            setAsked({ ask: action, read: outcome });
            setOpen(true);
          }}
        >
          {W[action]}
        </Button>
      ))}
      <AskDialog
        open={open}
        onOpenChange={setOpen}
        title={W[ask]}
        description={asks(ask, read)}
        confirm={W[ask]}
        reason={ask === 'show' ? true : 'optional'}
        reasonLabel={ask === 'show' ? W.showReason : W.reason}
        maxLength={AUDIT_REASON_MAX}
        onConfirm={async (reason) => ((await onAct(ask, reason, read)) ? 'landed' : 'refused')}
      />
    </div>
  );
}

/** The actions, wired: `announce` is the console's receipt, or a plain toast off the console. */
export function AccidentStaffActions({
  reportId,
  accident,
  canStrip,
  announce = plainReceipt,
}: {
  reportId: string;
  accident: Accident;
  canStrip: boolean;
  announce?: (receipt: Receipt) => void;
}) {
  const clearRescue = useMutation(api.accidents.clearRescue);
  const hideFromStrip = useMutation(api.accidents.hideFromStrip);
  const showOutcome = useMutation(api.accidents.showOutcome);
  const hideOutcome = useMutation(api.accidents.hideOutcome);
  const id = reportId as Id<'reports'>;
  return (
    <AccidentStaffActionsView
      accident={accident}
      canStrip={canStrip}
      onAct={async (action, reason, outcome) => {
        const args = { reportId: id, ...(reason !== '' ? { reason } : {}) };
        const answer = await said(
          () => {
            if (action === 'clear') return clearRescue(args);
            if (action === 'strip') return hideFromStrip(args);
            // The answer they were shown goes with it, so one that has changed since is refused.
            if (action === 'show' && outcome !== undefined)
              return showOutcome({ reportId: id, outcome, reason });
            return hideOutcome(args);
          },
          (why) => ({ title: DONE[action].refused, description: why }),
        );
        if (!answer.landed) return false;
        announce({
          title: DONE[action].done,
          target: { targetType: 'report', targetId: reportId },
          // None goes back from here (`undoPolicy`): showing and hiding are each other's button.
          undoable: false,
        });
        return true;
      }}
    />
  );
}

const plainReceipt = ({ title }: Receipt) => {
  toast({ title });
};
