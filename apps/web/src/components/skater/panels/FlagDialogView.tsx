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
import { toast } from '../../kit/toast';
import { CharactersLeft } from '../feedback/CharactersLeft';
import { useRoomToWrite } from '../feedback/useRoomToWrite';
import { type FlagReason, type FlagTarget, flagReasons } from './flagReasons';
import { type SentFlag, SentFlags } from './SentFlags';
import { type UnsentFlag, useOwnFlag } from './unsentFlag';
import { useCaretAtEnd } from './useCaretAtEnd';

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
  /** What this reader has sent about it already: `undefined` while that's being read. */
  sent?: readonly SentFlag[] | undefined;
  onTakeBack?: (flagId: string) => Promise<void>;
  /** It opened, or has closed and gone: what was sent is only asked for in between. */
  onShown?: (shown: boolean) => void;
}

const NONE_SENT: readonly SentFlag[] = [];

/**
 * Flag something for a moderator (D32): a reason, an optional note, then "Thanks". The server keeps
 * one a person for each reason (D645): another reason is another flag, and new words on the same one are
 * added to it. A note not sent yet is still there when the box opens again, however it was closed.
 *
 * Somebody who has flagged it already is shown what they sent, to take back or to add to (D671). Which of the
 * two it opens on is settled once, as it opens: what was sent changes under it when they send.
 */
export function FlagDialogView({
  target,
  label = 'Flag',
  onSubmit,
  container,
  size = 'sm',
  inViewer = false,
  unsent,
  onTakeBack,
  onShown,
  ...given
}: FlagDialogViewProps) {
  // Left out, there's nothing to read; `undefined`, it's still being read.
  const sent = 'sent' in given ? given.sent : NONE_SENT;
  const own = useOwnFlag();
  const flag = unsent ?? own;
  const { reason, note } = flag;
  const [state, setState] = useState<'idle' | 'sent' | 'added' | 'failed'>('idle');
  const [face, setFace] = useState<'mine' | 'form' | null>(null);
  const [taking, setTaking] = useState<SentFlag | null>(null);
  const [takenBack, setTakenBack] = useState<readonly string[]>([]);
  /** The last of them, said until something else is done. */
  const [gone, setGone] = useState<SentFlag | null>(null);
  const popup = useRef<HTMLDivElement>(null);
  const open = useRef(false);
  const toEnd = useCaretAtEnd();
  const room = useRoomToWrite(FLAG_NOTE_MAX_CHARS);

  if (face === null && sent !== undefined) setFace(sent.length > 0 ? 'mine' : 'form');
  const done = state === 'sent' || state === 'added';
  const mine = face === 'mine' && !done;
  // A row goes when the server says it's taken it back, whichever of its answer and its list comes first.
  const standing = (sent ?? NONE_SENT).filter((f) => !takenBack.includes(f.flagId));
  const shown =
    taking === null || standing.some((f) => f.flagId === taking.flagId)
      ? standing
      : [...standing, taking];

  // The button pressed goes, and the focus with it.
  const toTheTop = () => popup.current?.focus({ preventScroll: true });
  const turnTo = (to: 'mine' | 'form') => {
    setFace(to);
    setGone(null);
    toTheTop();
  };

  const takeBack = async (it: SentFlag) => {
    setTaking(it);
    setGone(null);
    try {
      await onTakeBack?.(it.flagId);
      setTakenBack((ids) => [...ids, it.flagId]);
      setGone(it);
      toTheTop();
    } catch (error) {
      if (!toastServerRefusal(error)) {
        toast({ title: 'Not taken back. Check your connection and try again.', tone: 'bad' });
      }
    } finally {
      setTaking(null);
    }
  };

  const send = async () => {
    if (reason === null) return;
    setState('idle');
    const adds = note.trim() !== '' && standing.some((f) => f.reason === reason);
    const out = flag.sent();
    try {
      await onSubmit(reason, note.trim() === '' ? undefined : note.trim());
      out.done();
      // Closed meanwhile, the next flag here is another one, and hasn't been sent.
      if (open.current) setState(adds ? 'added' : 'sent');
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
        if (!next) {
          flag.closed();
          return;
        }
        setState('idle');
        setGone(null);
        // Words half written are what they came back for.
        setFace(note.trim() !== '' || flag.sending ? 'form' : null);
        onShown?.(true);
      }}
      onOpenChangeComplete={(shownNow) => {
        if (!shownNow) onShown?.(false);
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
      <DialogContent
        ref={popup}
        // Not the first thing in it: that may still be on its way.
        initialFocus={popup}
        {...(container !== undefined ? { container } : {})}
      >
        <DialogHeader>
          <DialogTitle>Flag this {target}</DialogTitle>
          <DialogDescription>
            {mine && shown.length > 0
              ? 'You’ve flagged this already. Here’s what you sent. You can take it back until a moderator decides.'
              : 'A moderator reads every flag. A dangerously false ice report is treated as a safety issue.'}
          </DialogDescription>
        </DialogHeader>
        <DialogBody loading={face === null}>
          {done ? (
            <p role="status" className="m-0">
              {state === 'added'
                ? 'Thanks. That’s added to the flag you sent before.'
                : 'Thanks. A moderator will review it.'}
            </p>
          ) : mine ? (
            <SentFlags
              flags={shown}
              taking={taking?.flagId ?? null}
              gone={gone}
              onTakeBack={(it) => void takeBack(it)}
            />
          ) : (
            <>
              {/* Not as one goes out: the list has it a moment before the thanks. */}
              {standing.length > 0 && !flag.sending && (
                <p className="m-0 flex flex-wrap items-center gap-x-(--space-2) text-assist text-fg2">
                  You’ve flagged this already.
                  <Button
                    variant="bare"
                    size="sm"
                    data-attr="flag-see-sent"
                    className="text-assist underline decoration-line2 underline-offset-[3px]"
                    onClick={() => turnTo('mine')}
                  >
                    See what you sent
                  </Button>
                </p>
              )}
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
          {done ? (
            <DialogClose render={<Button />}>Close</DialogClose>
          ) : mine ? (
            <>
              <DialogClose render={<Button />}>Close</DialogClose>
              <Button
                data-attr="flag-more"
                disabled={taking !== null}
                onClick={() => turnTo('form')}
              >
                {shown.length > 0 ? 'Say more' : 'Flag it again'}
              </Button>
            </>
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
