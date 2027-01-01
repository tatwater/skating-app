import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faFlag } from '@fortawesome/sharp-light-svg-icons';
import { FLAG_NOTE_MAX_CHARS } from '@skating/core';
import { useRef, useState } from 'react';
import { toastServerRefusal } from '../../../lib/limitToast';
import { Button } from '../../kit/button';
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '../../kit/dialog';
import { PHOTO_CONTROL } from '../../kit/photo-viewer';
import { RadioGroup, RadioRow } from '../../kit/radio';
import { Textarea } from '../../kit/textarea';
import { CharactersLeft } from '../feedback/CharactersLeft';
import { useRoomToWrite } from '../feedback/useRoomToWrite';
import { type UnsentFlag, useOwnFlag } from './unsentFlag';
import { useCaretAtEnd } from './useCaretAtEnd';

/** Flag targets and reasons mirror the server's enums (`FLAG_TARGET_TYPES`, `FLAG_REASONS`). */
export type FlagTarget = 'report' | 'comment' | 'hazard' | 'photo';
export type FlagReason =
  | 'unsafe_false_report'
  | 'not_their_photo'
  | 'spam'
  | 'harassment'
  | 'inappropriate'
  | 'other';

/** A dangerously false report leads: it's a safety issue (D3), the rest are manners. */
const FLAG_REASONS: ReadonlyArray<{ value: FlagReason; label: string; only?: FlagTarget }> = [
  { value: 'unsafe_false_report', label: 'Dangerously false ice report' },
  { value: 'not_their_photo', label: 'Not their photo', only: 'photo' },
  { value: 'spam', label: 'Spam' },
  { value: 'harassment', label: 'Harassment' },
  { value: 'inappropriate', label: 'Inappropriate' },
  { value: 'other', label: 'Other' },
];

/** The reasons for flagging one kind of thing: somebody else's picture is a reason for a photo only. */
export const flagReasons = (target: FlagTarget) =>
  FLAG_REASONS.filter(({ only }) => only === undefined || only === target);

export interface FlagDialogViewProps {
  target: FlagTarget;
  /** The trigger's words: "Flag" in a foot. */
  label?: string;
  onSubmit: (reason: FlagReason, note: string | undefined) => Promise<void>;
  /** Story quads keep the dialog inside themselves. */
  container?: HTMLElement | null;
  /** The trigger's size: `sm` in a foot, `xs` under a comment. */
  size?: 'sm' | 'xs';
  /** The trigger is one of the photo viewer's own controls, the bare icon. */
  inViewer?: boolean;
  /** What's picked and typed, kept past this box. Without it, the box's own to forget. */
  unsent?: UnsentFlag;
}

/**
 * Flag something for a moderator (D32): a reason, an optional note, then "Thanks". The server keeps
 * one a person for each reason (D645): another reason is another flag, and new words on the same one are
 * added to it. A note not sent yet is still there when the box opens again, however it was closed.
 */
export function FlagDialogView({
  target,
  label = 'Flag',
  onSubmit,
  container,
  size = 'sm',
  inViewer = false,
  unsent,
}: FlagDialogViewProps) {
  const own = useOwnFlag();
  const flag = unsent ?? own;
  const { reason, note } = flag;
  const [state, setState] = useState<'idle' | 'sent' | 'failed'>('idle');
  const open = useRef(false);
  const toEnd = useCaretAtEnd();
  const room = useRoomToWrite(FLAG_NOTE_MAX_CHARS);

  const send = async () => {
    if (reason === null) return;
    setState('idle');
    const out = flag.sent();
    try {
      await onSubmit(reason, note.trim() === '' ? undefined : note.trim());
      out.done();
      // Closed meanwhile, the next flag here is another one, and hasn't been sent.
      if (open.current) setState('sent');
    } catch (error) {
      out.failed();
      // What the server said no with is a toast (D268), with what was typed still here. The line below
      // is for a flag that never got an answer.
      setState(toastServerRefusal(error) ? 'idle' : 'failed');
    }
  };

  return (
    <Dialog
      onOpenChange={(next) => {
        open.current = next;
        if (next) return;
        flag.closed();
        setState('idle');
      }}
    >
      <DialogTrigger
        data-attr={`flag-${target}`}
        render={
          inViewer ? (
            <Button variant="bare" size="icon" className={PHOTO_CONTROL} />
          ) : (
            <Button size={size} className="text-fg2" />
          )
        }
      >
        <FontAwesomeIcon
          icon={faFlag}
          aria-hidden="true"
          className={inViewer ? 'h-5' : 'h-[0.8125rem]'}
        />
        {/* A narrow card's foot (`CARD_FOOT`) keeps the flag and drops the word. */}
        <span className={inViewer ? 'sr-only' : '@max-[24rem]/card-foot:sr-only'}>{label}</span>
      </DialogTrigger>
      <DialogContent {...(container !== undefined ? { container } : {})}>
        <DialogHeader>
          <DialogTitle>Flag this {target}</DialogTitle>
          <DialogDescription>
            A moderator reads every flag. A dangerously false ice report is treated as a safety
            issue.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          {state === 'sent' ? (
            <p className="m-0">Thanks. A moderator will review it.</p>
          ) : (
            <>
              <RadioGroup
                aria-label="Reason"
                value={reason}
                onValueChange={(value) => flag.write({ reason: value as FlagReason })}
              >
                {flagReasons(target).map((r) => (
                  <RadioRow key={r.value} value={r.value} label={r.label} />
                ))}
              </RadioGroup>
              <div ref={room.around} className="flex flex-col gap-(--space-3)">
                <Textarea
                  aria-label="Note (optional)"
                  placeholder="Anything that helps a moderator (optional)"
                  grows
                  {...toEnd}
                  value={note}
                  maxLength={FLAG_NOTE_MAX_CHARS}
                  onPaste={room.onPaste}
                  onValueChange={(value) => {
                    room.changed(value);
                    flag.write({ note: value });
                  }}
                />
                <CharactersLeft
                  length={note.length}
                  max={FLAG_NOTE_MAX_CHARS}
                  cut={room.cut}
                  className="self-end"
                />
              </div>
              {state === 'failed' && (
                <p role="alert" className="m-0 text-assist text-bad">
                  Not sent. Check your connection and try again.
                </p>
              )}
            </>
          )}
        </DialogBody>
        <DialogFooter>
          {state === 'sent' ? (
            <DialogClose render={<Button />}>Close</DialogClose>
          ) : (
            <>
              <DialogClose render={<Button />}>Cancel</DialogClose>
              <Button
                variant="primary"
                data-attr="flag-send"
                disabled={reason === null}
                loading={flag.sending}
                onClick={() => void send()}
              >
                Send
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
