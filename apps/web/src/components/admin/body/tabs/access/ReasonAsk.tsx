import { type ReactElement, type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogBody,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogReason,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/kit/alert-dialog';

/**
 * The reason dialog, for a Body console action that takes something away (D226: a reason only
 * then) — ruling no public access, hiding a put-in, declining or dismissing an ask. On the kit's
 * AlertDialog: the reason box, any extra fields, and the action inert until there's a reason to send
 * (or, with `optional`, not). A refusal is a toast (D268); the dialog stays open over the kept reason,
 * so it can be corrected and sent again. Shared by Access and Places.
 *
 * Uncontrolled, its `trigger` opens it. Controlled (`open` and `onOpenChange`), the caller opens it —
 * from a bar button or a key — and `trigger` may be left out; a fresh opening always starts with an
 * empty reason, and a send's answer still closes only the opening that sent it.
 */
export type ReasonAskProps = {
  /** The button that opens it; optional when the caller holds `open`. */
  trigger?: ReactElement;
  /** Open, held by the caller. Leave it out and the trigger opens it. */
  open?: boolean;
  /** Asked to open or close (a press, Esc, a landed send). */
  onOpenChange?: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  /** The action's label ("Hide", "Decline"). */
  confirm: string;
  /** Who reads the reason, on the box's kicker ("Reason · the skaters read it"). */
  label?: ReactNode;
  /** The reason may be left empty (a note, not a reason). */
  optional?: boolean;
  /** `false` while a choice in `extra` is still to make: the action waits for it. */
  ready?: boolean;
  placeholder?: string;
  /** Fields above the reason (a choice of why). */
  extra?: ReactNode;
  /**
   * The most the reason may hold: the cap its write's server field refuses past, from core's
   * `textCaps` (or the audit log's, `AUDIT_REASON_MAX`) — never a copied number.
   */
  maxLength: number;
  /** Sends it. Resolves whether it landed: the dialog closes, or stays open over the reason. */
  onConfirm: (reason: string) => Promise<boolean>;
  /** The action can't be taken back here: drawn red, and armed for a second press (the kit's rule). */
  destructive?: boolean;
};

export function ReasonAsk({
  trigger,
  open: openProp,
  onOpenChange,
  title,
  description,
  confirm,
  label = 'Reason',
  optional = false,
  ready = true,
  placeholder,
  extra,
  maxLength,
  onConfirm,
  destructive = false,
}: ReasonAskProps) {
  const [openInner, setOpenInner] = useState(false);
  const controlled = openProp !== undefined;
  const open = controlled ? openProp : openInner;
  const setOpen = (next: boolean) => {
    if (!controlled) setOpenInner(next);
    onOpenChange?.(next);
  };
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  // This opening of the dialog: a send's answer closes only the opening that sent it. The dialog
  // going (its page left) ends every opening — at the commit that removes it (a layout effect),
  // never a passive cleanup that runs later with the dialog already off screen.
  const opening = useRef(0);
  useLayoutEffect(
    () => () => {
      opening.current++;
    },
    [],
  );
  // Controlled, the caller opens it without a word to us: each opening it makes starts fresh here.
  const wasOpen = useRef(open);
  useLayoutEffect(() => {
    if (controlled && open && !wasOpen.current) {
      opening.current++;
      setReason('');
    }
    wasOpen.current = open;
  }, [controlled, open]);
  const trimmed = reason.trim();
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (busy) return;
        // (A controlled opening starts fresh in the effect above, once the caller opens it.)
        if (next && !controlled) {
          opening.current++;
          setReason('');
        }
        setOpen(next);
      }}
    >
      {trigger !== undefined && <AlertDialogTrigger render={trigger} />}
      <AlertDialogContent data-slot="reason-ask">
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          {description != null && <AlertDialogDescription>{description}</AlertDialogDescription>}
        </AlertDialogHeader>
        <AlertDialogBody>
          {extra}
          {/* A sent reason is held while its write is out: the dialog closes when it lands, so
              words typed then could never be sent — the field takes none. */}
          <AlertDialogReason
            label={label}
            placeholder={placeholder}
            maxLength={maxLength}
            value={reason}
            readOnly={busy}
            onChange={(e) => setReason(e.target.value)}
          />
        </AlertDialogBody>
        <AlertDialogFooter>
          <AlertDialogCancel />
          <AlertDialogAction
            destructive={destructive}
            waiting={!ready || (!optional && trimmed.length === 0) || busy}
            onClick={() => {
              setBusy(true);
              const mine = opening.current;
              void onConfirm(trimmed).then(
                (landed) => {
                  setBusy(false);
                  if (landed && opening.current === mine) setOpen(false);
                },
                // A sender that threw rather than answering: never a dialog stuck waiting.
                () => setBusy(false),
              );
            }}
          >
            {confirm}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
