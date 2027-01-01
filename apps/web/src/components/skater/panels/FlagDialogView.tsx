import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faFlag } from '@fortawesome/sharp-light-svg-icons';
import { FLAG_NOTE_MAX_CHARS, flagNoteRoom } from '@skating/core';
import { useEffect, useRef, useState } from 'react';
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
import { StillWaiting } from '../StillWaiting';
import {
  type FlagReason,
  type FlagTarget,
  flagNoun,
  flagReading,
  flagReasons,
} from './flagReasons';
import { agoInSentence } from './panelTime';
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
  /** The trigger's size: `sm` in a foot or beside a name, `xs` under a comment. */
  size?: 'sm' | 'xs';
  /** The trigger is one of the photo viewer's own controls, the bare icon. */
  inViewer?: boolean;
  /** What's picked and typed, kept past this box. Without it, the box's own to forget. */
  unsent?: UnsentFlag;
  /** What this reader has sent about it already: `undefined` while that's being read. */
  sent?: readonly SentFlag[] | undefined;
  /** What was sent couldn't be read: the form, and a word that there may be something. */
  unread?: boolean;
  onTakeBack?: (flagId: string) => Promise<void>;
  /** One that's on its way back already, from when the box was open before. */
  takingBack?: string | null;
  /** It opened, or has closed and gone: what was sent is only asked for in between. */
  onShown?: (shown: boolean) => void;
  /** The instant its ages are read against: when it opened, but for a story. */
  now?: number;
}

const NONE_SENT: readonly SentFlag[] = [];

/** How long the form waits to hear what was sent before. With no signal that never comes. */
const WAIT_FOR_SENT_MS = 1_500;
/** Said over the form, which with nothing over it would say that they've sent nothing. */
export const CANT_TELL =
  'We can’t check right now whether you’ve flagged this already. You can still send it.';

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
  unread = false,
  onTakeBack,
  takingBack = null,
  onShown,
  now: pinned,
  ...given
}: FlagDialogViewProps) {
  // Left out, there's nothing to read; `undefined`, it's still being read.
  const sent = 'sent' in given ? given.sent : NONE_SENT;
  const own = useOwnFlag();
  const flag = unsent ?? own;
  const { reason, note } = flag;
  const [state, setState] = useState<'idle' | 'sent' | 'added' | 'failed'>('idle');
  const [face, setFace] = useState<'mine' | 'form' | null>(null);
  const [waited, setWaited] = useState(false);
  const [taking, setTaking] = useState<SentFlag | null>(null);
  const takingId = taking?.flagId ?? takingBack;
  const [takenBack, setTakenBack] = useState<readonly string[]>([]);
  /** The last of them, said until something else is done. */
  const [gone, setGone] = useState<SentFlag | null>(null);
  const popup = useRef<HTMLDivElement>(null);
  const showing = useRef(false);
  const toEnd = useCaretAtEnd();
  // Read as it opens, and not as the minutes turn: a thread has one of these under each comment, and an age
  // that moved would have its line read out again over somebody's typing.
  const [opened, setOpened] = useState(() => Date.now());
  const now = pinned ?? opened;
  const [open, setOpen] = useState(false);

  if (face === null && sent !== undefined) setFace(sent.length > 0 ? 'mine' : 'form');
  if (face !== 'form' && unread) setFace('form');
  // Out on the ice with no signal, a flag can still be written. What was sent is said over the form, if it comes.
  const reading = sent === undefined && !unread;
  useEffect(() => {
    if (!open || !reading) return;
    const timer = setTimeout(() => {
      setWaited(true);
      setFace((is) => is ?? 'form');
    }, WAIT_FOR_SENT_MS);
    return () => {
      clearTimeout(timer);
      setWaited(false);
    };
  }, [open, reading]);
  const cantTell = unread || (reading && waited);
  const done = state === 'sent' || state === 'added';
  const mine = face === 'mine' && !done;
  // A row goes when the server says it's taken it back, whichever of its answer and its list comes first.
  const standing = (sent ?? NONE_SENT).filter((f) => !takenBack.includes(f.flagId));
  const shown =
    taking === null || standing.some((f) => f.flagId === taking.flagId)
      ? standing
      : [...standing, taking];

  // What's sent for the reason picked is what these words are added to, and share the room of. Not while
  // they go out: the list has them before the thanks does.
  const held = flag.sending ? undefined : standing.find((f) => f.reason === reason);
  const most = held === undefined ? FLAG_NOTE_MAX_CHARS : flagNoteRoom(held.note);
  const room = useRoomToWrite(most);
  const words = note.trim();
  const tooMany = Math.max(0, words.length - most);
  const canSend = reason !== null && tooMany === 0 && (held === undefined || words !== '');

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
    const adds = held !== undefined;
    const out = flag.sent();
    try {
      await onSubmit(reason, words === '' ? undefined : words);
      out.done();
      // Closed meanwhile, the next flag here is another one, and hasn't been sent.
      if (showing.current) setState(adds ? 'added' : 'sent');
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
        showing.current = next;
        setOpen(next);
        if (!next) {
          flag.closed();
          return;
        }
        setOpened(Date.now());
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
        data-attr={target === 'user' ? 'profile-flag' : `flag-${target}`}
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
          <DialogTitle>Flag this {flagNoun(target)}</DialogTitle>
          <DialogDescription>
            {mine && shown.length > 0
              ? 'You’ve flagged this already. Here’s what you sent. You can take it back until a moderator decides.'
              : flagReading(target)}
          </DialogDescription>
        </DialogHeader>
        <DialogBody loading={face === null || (mine && sent === undefined)}>
          {done ? (
            <p role="status" className="m-0">
              {state === 'added'
                ? 'Thanks. That’s added to the flag you sent before.'
                : 'Thanks. A moderator will review it.'}
            </p>
          ) : mine ? (
            <SentFlags
              target={target}
              flags={shown}
              taking={takingId}
              gone={gone}
              now={now}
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
              <div role="status" className="contents">
                {cantTell && !flag.sending && (
                  <p className="m-0 text-assist leading-snug text-fg2">{CANT_TELL}</p>
                )}
              </div>
              <RadioGroup
                aria-label="Reason"
                value={reason}
                onValueChange={(value) => flag.write({ reason: value as FlagReason })}
              >
                {flagReasons(target).map((r) => (
                  <RadioRow key={r.value} value={r.value} label={r.label} />
                ))}
              </RadioGroup>
              {/* Always here, so that what comes into it is read out. Empty, it takes no room. */}
              <p
                role="status"
                className="m-0 text-assist leading-snug text-fg2 empty:-mb-(--space-3)"
              >
                {held !== undefined && addingWords(held, most, now)}
              </p>
              {/* Full, there's nothing to write in, but words already here are theirs to copy or move. */}
              {(most > 0 || note !== '') && (
                <div ref={room.around} className="flex flex-col gap-(--space-3)">
                  <Textarea
                    className="ph-no-capture"
                    aria-label={held === undefined ? 'Note (optional)' : 'What to add'}
                    placeholder={
                      held === undefined
                        ? 'Anything that helps a moderator (optional)'
                        : 'Anything else a moderator should know'
                    }
                    grows
                    {...toEnd}
                    value={note}
                    maxLength={most}
                    onPaste={room.onPaste}
                    onValueChange={(value) => {
                      room.changed(value);
                      flag.write({ note: value });
                    }}
                  />
                  {tooMany > 0 ? (
                    // Written under another reason, which had more room.
                    <span role="status" className="self-end text-assist leading-snug text-fg1">
                      {tooMany === 1
                        ? '1 character too many'
                        : `${tooMany.toLocaleString('en-US')} characters too many`}
                    </span>
                  ) : (
                    <CharactersLeft
                      length={note.length}
                      max={most}
                      cut={room.cut}
                      className="self-end"
                    />
                  )}
                </div>
              )}
              {state === 'failed' && (
                <p role="alert" className="m-0 text-assist text-bad">
                  Not sent. Check your connection and try again.
                </p>
              )}
            </>
          )}
        </DialogBody>
        {/* By the button it's about: on a small phone the body scrolls, and its foot is out of sight. */}
        <StillWaiting
          waiting={flag.sending || takingId !== null}
          className="shrink-0 px-gutter pt-(--space-2) pb-(--space-3) max-md:px-(--space-5)"
        />
        <DialogFooter>
          {done ? (
            <DialogClose render={<Button />}>Close</DialogClose>
          ) : mine ? (
            <>
              <DialogClose render={<Button />}>Close</DialogClose>
              <Button
                data-attr="flag-more"
                disabled={takingId !== null}
                onClick={() => turnTo('form')}
              >
                {shown.length > 0 ? 'Say more' : 'Flag it again'}
              </Button>
            </>
          ) : (
            <>
              {/* What's on its way can't be called back: the box closes, and it still goes. */}
              <DialogClose render={<Button />}>{flag.sending ? 'Close' : 'Cancel'}</DialogClose>
              <Button
                variant="primary"
                data-attr="flag-send"
                disabled={!canSend}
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

/** What writing more does for a reason they've sent, and where it can go when that one's note is full. */
function addingWords(held: SentFlag, most: number, now: number): string {
  const sent = `You sent this one ${agoInSentence(held.sentAt, now)}.`;
  if (most > 0) return `${sent} What you write here is added to it.`;
  return `${sent} There’s no room left in its note. You can say the rest under another reason${
    held.canTakeBack ? ', or take it back and write it again' : ''
  }.`;
}
