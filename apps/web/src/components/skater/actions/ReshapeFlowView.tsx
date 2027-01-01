import { HAZARD_TYPE_LABELS } from '@skating/core';
import { useEffect, useId, useRef } from 'react';

import { Button } from '@/components/kit/button';
import { Note } from '@/components/kit/note';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/kit/tooltip';
import { cn } from '@/lib/utils';
import type { HazardDrawKind } from '@/stores/hazardDraftStore';
import { StillWaiting } from '../StillWaiting';
import { useSheetPhone } from '../sheet/sheetLayout';
import { useHoldStill } from '../sheet/useHoldStill';
import { INK_PRIMARY } from '../styles';
import {
  DrawingButtons,
  type DrawingButtonsProps,
  FootLine,
  Question,
  SizeQuestion,
  WhereBody,
} from './HazardFlowView';
import { stepOf } from './hazardFlowModel';
import { type CrossingsAfter, crossingLines, REDRAW_ONLY, RESHAPE_KEEPS } from './reshapeModel';
import { useMeantPress } from './useMeantPress';

export interface ReshapeFlowViewProps extends DrawingButtonsProps {
  cleared?: boolean;
  offLake?: boolean;
  bay?: string | null;
  crossed?: string | null;
  /** Its drawing couldn't be taken up piece by piece: it's drawn again. */
  redrawOnly?: boolean;
  /** What saving would do to the crossings its author marked on it. */
  crossings: CrossingsAfter;
  /** Why Save is asleep; `null` when it can go. */
  blocker: string | null;
  saving: boolean;
  container?: HTMLElement | null;
  onChooseDrawKind: (kind: HazardDrawKind) => void;
  onFlipShore: () => void;
  onResize: (direction: 1 | -1) => void;
  onSave: () => void;
  onCancel: () => void;
}

/**
 * Moving or redrawing a hazard that's up already, Convex-free: *Report a hazard*'s own Where and size
 * questions, and none of the others. What kind it is stands above them, said and not asked.
 */
export function ReshapeFlowView({
  crossings,
  blocker,
  saving,
  redrawOnly = false,
  onResize,
  onSave,
  onCancel,
  ...where
}: ReshapeFlowViewProps) {
  const { draft, container } = where;
  const phone = useSheetPhone();
  const placed = stepOf(draft) === 'details';
  // On a phone the drawing's own buttons take the foot while a line or an area is being tapped out, as
  // they do when one is posted.
  const drawing =
    phone && draft.placing && (draft.drawKind === 'line' || draft.drawKind === 'area');
  // Save comes up right where Done was.
  const meant = useMeantPress(drawing ? 'drawing' : 'save', !drawing);
  const heldId = useId();
  const tip = container !== undefined ? { container } : {};
  const question = useRef<HTMLElement>(null);
  useEffect(() => {
    if (phone && draft.placing) question.current?.scrollIntoView?.({ block: 'start' });
  }, [phone, draft.placing]);
  const said = crossingLines(crossings);
  const flow = useRef<HTMLDivElement>(null);
  useHoldStill(flow);
  return (
    <div ref={flow} data-slot="hazard-flow" className="flex flex-col gap-(--space-4)">
      <section
        className={cn('flex flex-col gap-(--space-1_5)', draft.placing && 'opacity-50')}
        aria-label="What it is"
      >
        <p className="m-0 text-row font-semibold text-fg">
          {draft.hazardType !== null && HAZARD_TYPE_LABELS[draft.hazardType]}
        </p>
        <p className="m-0 text-assist text-fg2 [text-wrap:pretty]">{RESHAPE_KEEPS}</p>
      </section>
      {redrawOnly && <Note>{REDRAW_ONLY}</Note>}
      <Question ref={question} title="Where is it?" done={placed} listening={draft.placing}>
        <WhereBody {...where} drawingInFoot={drawing} />
      </Question>
      {(draft.drawKind !== 'spot' || placed) && (
        <SizeQuestion
          draft={draft}
          placed={placed}
          dim={draft.placing}
          tip={tip}
          onResize={onResize}
        />
      )}
      <div aria-live="polite" className="empty:hidden">
        {said.along !== undefined && <Note>{said.along}</Note>}
      </div>
      <div
        data-slot="hazard-flow-foot"
        className={cn(
          'flex flex-wrap items-center justify-between gap-(--space-2_5) border-0 border-t border-solid border-line pt-(--space-3)',
          draft.placing && !drawing && '*:opacity-50',
        )}
      >
        {/* What Save takes off the map is said by Save, which is all of the form a phone may be showing. */}
        <div
          data-slot="hazard-comes-off"
          aria-live="polite"
          className="flex basis-full flex-col gap-(--space-2) empty:hidden"
        >
          {!drawing && said.far !== undefined && <Note tone="warn">{said.far}</Note>}
          {!drawing && said.ashore !== undefined && <Note tone="warn">{said.ashore}</Note>}
        </div>
        <StillWaiting waiting={saving} className="basis-full" />
        {drawing ? (
          <DrawingButtons {...where} />
        ) : (
          <>
            <FootLine id={heldId} blocker={blocker} />
            <Button data-attr="hazard-reshape-cancel" onClick={onCancel}>
              {/* Nothing calls it back once it's sent. */}
              {saving ? 'Close' : 'Cancel'}
            </Button>
            {blocker !== null ? (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      variant="primary"
                      className={cn(INK_PRIMARY, 'ms-auto')}
                      data-attr="hazard-reshape-save"
                      aria-disabled="true"
                      data-disabled=""
                      aria-describedby={heldId}
                      onClick={(e) => e.preventDefault()}
                    />
                  }
                >
                  Save
                </TooltipTrigger>
                <TooltipContent {...tip}>{blocker}</TooltipContent>
              </Tooltip>
            ) : (
              <Button
                variant="primary"
                className={cn(INK_PRIMARY, 'ms-auto')}
                data-attr="hazard-reshape-save"
                loading={saving}
                onClick={meant(onSave)}
              >
                Save
              </Button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
