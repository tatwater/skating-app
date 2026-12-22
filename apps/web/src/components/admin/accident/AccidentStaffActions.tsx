import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { type Accident, AUDIT_REASON_MAX, accidentStripUntil } from '@skating/core';
import { useMutation } from 'convex/react';
import { useState } from 'react';

import { Button } from '@/components/kit/button';
import { toast } from '@/components/kit/toast';
import { AskDialog } from '../people/person/AskDialog';
import { said } from '../said';
import type { Receipt } from '../shell/undo';
import { ACCIDENT_ADMIN_WORDS as W } from './accidentAdminWords';

export type AccidentAction = 'clear' | 'strip';

const ASKS = {
  clear: { title: W.clear, body: W.clearBody },
  strip: { title: W.strip, body: W.stripBody },
} as const;

/**
 * The two things staff can do to an accident report short of hiding it: clear the rescue words, for
 * someone named there who asks to be left out, and take it out of the strip. Each asks once, with a
 * reason if there's one to give.
 */
export function AccidentStaffActionsView({
  canClear,
  canStrip,
  onAct,
}: {
  /** There are rescue words to clear. */
  canClear: boolean;
  /** The strip could still be showing it. */
  canStrip: boolean;
  /** Resolves whether it landed; a refusal has said itself already. */
  onAct: (action: AccidentAction, reason: string) => Promise<boolean>;
}) {
  const [ask, setAsk] = useState<AccidentAction>('clear');
  const [open, setOpen] = useState(false);
  if (!canClear && !canStrip && !open) return null;
  const press = (action: AccidentAction) => {
    setAsk(action);
    setOpen(true);
  };
  return (
    <div data-slot="accident-staff-actions" className="flex flex-wrap gap-(--space-2)">
      {canClear && (
        <Button size="sm" data-attr="accident-clear-rescue" onClick={() => press('clear')}>
          {W.clear}
        </Button>
      )}
      {canStrip && (
        <Button size="sm" data-attr="accident-hide-from-strip" onClick={() => press('strip')}>
          {W.strip}
        </Button>
      )}
      <AskDialog
        open={open}
        onOpenChange={setOpen}
        title={ASKS[ask].title}
        description={ASKS[ask].body}
        confirm={ASKS[ask].title}
        reason="optional"
        reasonLabel={W.reason}
        maxLength={AUDIT_REASON_MAX}
        onConfirm={async (reason) => ((await onAct(ask, reason)) ? 'landed' : 'refused')}
      />
    </div>
  );
}

/** The actions, wired: `announce` is the console's receipt, or a plain toast off the console. */
export function AccidentStaffActions({
  reportId,
  accident,
  skateEndTime,
  postedAt,
  now,
  announce = plainReceipt,
}: {
  reportId: string;
  accident: Pick<Accident, 'rescue'>;
  skateEndTime: number;
  postedAt: number;
  now: number;
  announce?: (receipt: Receipt) => void;
}) {
  const clearRescue = useMutation(api.accidents.clearRescue);
  const hideFromStrip = useMutation(api.accidents.hideFromStrip);
  // Nothing on the report says it's out of the strip, so the button goes once this page has done it.
  const [out, setOut] = useState(false);
  const until = accidentStripUntil(skateEndTime, postedAt);
  const id = reportId as Id<'reports'>;
  return (
    <AccidentStaffActionsView
      canClear={accident.rescue !== undefined}
      canStrip={!out && until !== null && until > now}
      onAct={async (action, reason) => {
        const args = { reportId: id, ...(reason !== '' ? { reason } : {}) };
        const answer = await said(
          () => (action === 'clear' ? clearRescue(args) : hideFromStrip(args)),
          (why) => ({
            title: action === 'clear' ? W.clearRefused : W.stripRefused,
            description: why,
          }),
        );
        if (!answer.landed) return false;
        if (action === 'strip') setOut(true);
        announce({
          title: action === 'clear' ? W.clearDone : W.stripDone,
          target: { targetType: 'report', targetId: reportId },
          // Neither goes back (`undoPolicy`): the words are gone, and only the author writes new ones.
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
