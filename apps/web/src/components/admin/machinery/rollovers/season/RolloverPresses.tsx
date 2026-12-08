import { type ReactNode, useEffect, useRef, useState } from 'react';

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogBody,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/kit/alert-dialog';
import { Button } from '@/components/kit/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/kit/tooltip';
import { useRole } from '@/lib/useRole';

import { LockedPress } from '../../LockedPress';
import type { RolloverSeasonsRead } from '../rolloversModel';
import type { RolloversSelection } from '../rolloversSearch';
import { costWords, dryRunRefusal, resumeShown, whenWords } from './seasonModel';
import * as W from './seasonWords';
import { type RolloverWrites, useLiveRolloverWrites } from './useRolloverPresses';

/**
 * **The page's two presses** (B01-8h-2; W-B), `machinery.rollovers` (admin), each one audit row, no
 * undo, every refusal a toast in the server's words (core's `ROLLOVER_REFUSALS`, or the role's own):
 *
 * - `standing` — **Dry run now** (V1 (a), D409, D413): guarded — a confirm that **warns it is
 *   expensive**: it reads every lake's record, exactly as the July pass does, with what the last
 *   measured walk read and how long it took (`seasons.lastMeasured`; *it hasn't been measured here*
 *   when `null`), and that it changes nothing but its own record. Drawn disabled with its reason as a
 *   tooltip (never a toast) where the read already says the server would refuse: inside 1–14 July,
 *   while a dry run or this season's July pass is still going (core's `standingWalkGoing`), within a
 *   week of the last *successful* dry run (a failed one starts no wait). A landing selects the season
 *   it previews (`onSelect`) and the job row goes live by the read; a refusal selects nothing. Its
 *   tooltip says when it was last pressed (`seasons.lastDryRunPress`) — never who.
 * - `recurrence` — **Resume the pass** (V4 (a), D414): rendered **only** when this season's pass is
 *   `computing` and its run has stopped, closed or has none on record (core's `chainLiveness` on the
 *   page's clock), never as a disabled button otherwise. It is the recurrence pass's alone: a failed
 *   standing walk has no press (D419).
 *
 * A viewer without `machinery.rollovers` sees neither. An admin without the expensive-runs grant
 * (`machinery.expensive`, D426) sees each press where it would be drawn, disabled, with what it needs
 * as its tooltip (`LockedPress`) — *Resume the pass* saying someone who has it has to press it. While
 * `seasons` is loading or failed, neither is drawn (the warning needs the read). Nothing in a test or
 * story calls the real mutations.
 */
export type RolloverPressesProps = {
  which: 'standing' | 'recurrence';
  seasons: RolloverSeasonsRead | null | undefined;
  now: number;
  /** After a landing: the season to show (the page's `onSelect`). A refusal selects nothing. */
  onSelect?: (selection: RolloversSelection) => void;
};

export function RolloverPresses(props: RolloverPressesProps): ReactNode {
  const { can } = useRole();
  const writes = useLiveRolloverWrites();
  return (
    <RolloverPressesView
      {...props}
      canPress={can('machinery.rollovers')}
      canRunExpensive={can('machinery.expensive')}
      writes={writes}
    />
  );
}

/** The presses, from their writes: what the wired press draws, and what a story drives with a fake. */
export function RolloverPressesView({
  which,
  seasons,
  now,
  onSelect,
  canPress,
  canRunExpensive = true,
  writes,
  timeZone,
}: RolloverPressesProps & {
  /** The viewer holds `machinery.rollovers`; without it, neither press is drawn. */
  canPress: boolean;
  /** The viewer holds expensive runs (D426); without it each press is drawn locked. A holder unless said. */
  canRunExpensive?: boolean;
  writes: RolloverWrites;
  timeZone?: string;
}): ReactNode {
  if (!canPress || seasons === null || seasons === undefined) return null;
  if (which === 'recurrence') {
    if (!resumeShown(seasons, now)) return null;
    return canRunExpensive ? (
      <ResumePress writes={writes} onSelect={onSelect} />
    ) : (
      <LockedPress
        label={W.RESUME}
        reason={W.RESUME_LOCKED}
        render={lockedButton('resume-press')}
      />
    );
  }
  if (!canRunExpensive) {
    return <LockedPress label={W.DRY_RUN} render={lockedButton('dry-run-press')} />;
  }
  return (
    <DryRunPress
      seasons={seasons}
      now={now}
      writes={writes}
      onSelect={onSelect}
      {...(timeZone !== undefined && { timeZone })}
    />
  );
}

/** A press's button, drawn disabled for a viewer without expensive runs: still focusable. */
function lockedButton(slot: string) {
  return <Button variant="outline" size="xs" data-slot={slot} disabled focusableWhenDisabled />;
}

function DryRunPress({
  seasons,
  now,
  writes,
  onSelect,
  timeZone,
}: {
  seasons: RolloverSeasonsRead;
  now: number;
  writes: RolloverWrites;
  onSelect: ((selection: RolloversSelection) => void) | undefined;
  timeZone?: string;
}) {
  const [open, setOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const busy = useRef(false);
  const refusal = dryRunRefusal(seasons, now);
  const pressed = seasons.lastDryRunPress;
  // A refusal that arrives while the confirm is open closes it for good: when the refusal clears,
  // the confirm never comes back on its own (it is one click from a whole-corpus walk).
  useEffect(() => {
    if (refusal !== null && !busy.current) setOpen(false);
  }, [refusal]);
  if (refusal !== null) {
    return (
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="outline"
              size="xs"
              data-slot="dry-run-press"
              data-refused=""
              disabled
              focusableWhenDisabled
            />
          }
        >
          {W.DRY_RUN}
        </TooltipTrigger>
        <TooltipContent title={W.DRY_RUN}>{refusal}</TooltipContent>
      </Tooltip>
    );
  }
  const confirm = () => {
    if (busy.current) return;
    busy.current = true;
    setSending(true);
    void writes.dryRun().then((season) => {
      busy.current = false;
      setSending(false);
      setOpen(false);
      if (season !== null) onSelect?.({ kind: 'season', season });
    });
  };
  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="outline"
              size="xs"
              data-slot="dry-run-press"
              onClick={() => setOpen(true)}
            />
          }
        >
          {W.DRY_RUN}
        </TooltipTrigger>
        <TooltipContent title={W.DRY_RUN}>
          {W.DRY_RUN_WHAT}
          {pressed !== null && ` ${W.lastPressed(whenWords(pressed.at, now, timeZone))}`}
        </TooltipContent>
      </Tooltip>
      <AlertDialog
        open={open}
        onOpenChange={(next) => {
          if (!next && busy.current) return;
          setOpen(next);
        }}
      >
        <AlertDialogContent data-slot="dry-run-confirm">
          <AlertDialogHeader>
            <AlertDialogTitle>{W.CONFIRM_TITLE}</AlertDialogTitle>
            <AlertDialogDescription data-slot="dry-run-cost">
              {costWords(seasons.lastMeasured, now, timeZone)}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogBody className="flex flex-col gap-(--space-2) text-row leading-body text-fg2">
            <p data-slot="dry-run-nothing" className="m-0">
              {W.CONFIRM_CHANGES_NOTHING}
            </p>
            <p className="m-0">{W.CONFIRM_WEEK}</p>
          </AlertDialogBody>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={sending} />
            <AlertDialogAction loading={sending} onClick={confirm}>
              {W.CONFIRM_ACTION}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function ResumePress({
  writes,
  onSelect,
}: {
  writes: RolloverWrites;
  onSelect: ((selection: RolloversSelection) => void) | undefined;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="outline"
            size="xs"
            data-slot="resume-press"
            loading={busy}
            onClick={() => {
              if (busy) return;
              setBusy(true);
              void writes
                .resume()
                .then((season) => {
                  if (season !== null) onSelect?.({ kind: 'season', season });
                })
                .finally(() => setBusy(false));
            }}
          />
        }
      >
        {W.RESUME}
      </TooltipTrigger>
      <TooltipContent title={W.RESUME}>{W.RESUME_WHAT}</TooltipContent>
    </Tooltip>
  );
}
