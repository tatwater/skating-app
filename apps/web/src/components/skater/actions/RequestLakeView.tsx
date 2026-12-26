import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faXmark } from '@fortawesome/sharp-light-svg-icons';
import { MAX_REQUEST_NOTE_LENGTH } from '@skating/core';
import { useId, useLayoutEffect, useState } from 'react';

import { Button } from '@/components/kit/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/kit/dialog';
import { Note } from '@/components/kit/note';
import { Textarea } from '@/components/kit/textarea';
import { INK_PRIMARY } from '../styles';

/**
 * Request a lake's box (board 3.13), props only, so a story can draw it: `RequestLakePane` wires it.
 */

export type Coord = { lat: number; lng: number };

/** `43.6317° N, 72.0859° W` — four places, about 10 m, which is what a click can claim. */
export function formatCoord({ lat, lng }: Coord): string {
  const ns = lat >= 0 ? 'N' : 'S';
  const ew = lng >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(4)}° ${ns}, ${Math.abs(lng).toFixed(4)}° ${ew}`;
}

/**
 * Where a dialog of `size` sits beside a viewport point: to its right and a little above, flipped
 * left when the right has no room, and clamped `margin` inside the viewport either way.
 */
export function pinNear(
  point: { x: number; y: number },
  size: { width: number; height: number },
  viewport: { width: number; height: number },
  margin = 16,
  gap = 16,
): { left: number; top: number } {
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, Math.max(lo, hi)));
  const right = point.x + gap;
  const left = right + size.width <= viewport.width - margin ? right : point.x - gap - size.width;
  return {
    left: clamp(left, margin, viewport.width - size.width - margin),
    top: clamp(point.y - size.height / 3, margin, viewport.height - size.height - margin),
  };
}

export interface RequestLakeViewProps {
  coord: Coord;
  /** Where the click landed in the viewport: the dialog opens beside it, else centered. */
  anchor?: { x: number; y: number };
  note: string;
  error: string | null;
  pending: boolean;
  container?: HTMLElement | null;
  /** Modal in the app; a side-by-side story confines each quad's dialog to its quad instead. */
  modal?: boolean;
  onNoteChange: (note: string) => void;
  onSend: () => void;
  onClose: () => void;
}

export function RequestLakeView({
  coord,
  note,
  error,
  pending,
  container,
  modal = true,
  anchor,
  onNoteChange,
  onSend,
  onClose,
}: RequestLakeViewProps) {
  const noteId = useId();
  // Pinned beside the click once the popup can be measured — before paint, so it never jumps.
  // The dialog mounts its popup a beat after it opens, so the popup is held as state, not a ref.
  const [popup, setPopup] = useState<HTMLDivElement | null>(null);
  const [pin, setPin] = useState<{ left: number; top: number } | null>(null);
  const ax = anchor?.x;
  const ay = anchor?.y;
  useLayoutEffect(() => {
    if (ax === undefined || ay === undefined || popup === null) return;
    setPin(
      pinNear(
        { x: ax, y: ay },
        { width: popup.offsetWidth, height: popup.offsetHeight },
        { width: window.innerWidth, height: window.innerHeight },
      ),
    );
  }, [ax, ay, popup]);
  return (
    <Dialog open modal={modal} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        ref={setPopup}
        data-slot="request-lake"
        className="w-[min(25rem,calc(100vw-2rem))]"
        {...(pin !== null && container === undefined
          ? { style: { left: pin.left, top: pin.top, translate: 'none', transform: 'none' } }
          : {})}
        {...(container !== undefined ? { container } : {})}
      >
        <DialogHeader className="relative pe-(--space-12)">
          <Button
            variant="bare"
            size="icon-sm"
            aria-label="Close"
            data-attr="dialog-close"
            className="absolute top-(--space-3) right-(--space-3)"
            onClick={onClose}
          >
            <FontAwesomeIcon icon={faXmark} aria-hidden="true" />
          </Button>
          <span className="text-kick leading-none font-medium tracking-head text-fg3 uppercase">
            Water we don’t list
          </span>
          <DialogTitle className="text-h tracking-head">Ask us to add it</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <p className="m-0 text-row text-fg1 [text-wrap:pretty]">
            Say what it is and how you reach it. A moderator will look it up in the catalog and add
            it with its real outline.
          </p>
          <span
            data-slot="request-coord"
            className="font-(family-name:--family-mono) text-mono-sm text-fg2"
          >
            {formatCoord(coord)}
          </span>
          <label htmlFor={noteId} className="sr-only">
            Your note to the moderators
          </label>
          <Textarea
            id={noteId}
            className="ph-no-capture"
            data-attr="request-lake-note"
            rows={4}
            maxLength={MAX_REQUEST_NOTE_LENGTH}
            value={note}
            placeholder="A pond behind the school; the trail from the parking lot reaches the shore."
            onChange={(e) => onNoteChange(e.target.value)}
          />
          {error !== null && (
            <Note tone="warn" role="alert">
              {error}
            </Note>
          )}
        </DialogBody>
        <DialogFooter>
          <Button size="sm" data-attr="request-lake-cancel" disabled={pending} onClick={onClose}>
            Cancel
          </Button>
          <Button
            size="sm"
            variant="primary"
            className={INK_PRIMARY}
            data-attr="request-lake-send"
            loading={pending}
            onClick={onSend}
          >
            Send to the moderators
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
