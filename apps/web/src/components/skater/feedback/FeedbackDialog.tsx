import { MAX_FEEDBACK_LENGTH } from '@skating/core';
import { useRef } from 'react';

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
} from '../../kit/dialog';
import { Textarea } from '../../kit/textarea';
import { navLinkProps } from '../chrome';
import { INK_PRIMARY } from '../styles';
import { CharactersLeft } from './CharactersLeft';

/**
 * The dialog's words, and the thanks the hook says after it (a failure is the support doors' shared
 * toast, `toastSupportRefusal`).
 */
export const FEEDBACK_WORDS = {
  title: 'Tell us what you think',
  lede: 'Something broken, confusing, or missing? We read all of it.',
  field: 'Your feedback',
  placeholder: 'What’s on your mind?',
  send: 'Send',
  cancel: 'Cancel',
  sent: 'Got it — thanks. If we have a question we’ll email you.',
  hazardAsk: 'Seen something dangerous on the ice?',
  hazardLink: 'Report a hazard',
  hazardWhy: 'so other skaters see it too.',
} as const;

export interface FeedbackDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Runs when an open or a close has finished its fade. */
  onOpenChangeComplete?: (open: boolean) => void;
  text: string;
  onTextChange: (text: string) => void;
  sending: boolean;
  onSend: () => void;
  /**
   * On a lake's page, that page's hazard flow (`?act=hazard`); `null` everywhere else, and the line
   * pointing at it isn't drawn.
   */
  hazardHref: string | null;
  /** Follows the hazard link (the dialog closes first). */
  onHazard: (href: string) => void;
  /**
   * Where focus goes when it closes (Base UI's `finalFocus`): the host's opener in the layout on
   * screen. Absent, the dialog's own default (whatever was focused when it opened).
   */
  finalFocus?: () => HTMLElement | true;
  container?: HTMLElement | null;
}

/**
 * **Send feedback**: one text area and one button, to staff. Built from the kit (no board; the
 * founder's word). The words are the person's, so the form is never autocaptured.
 *
 * Feedback reaches staff, never skaters, so on a lake's page a second line points at the hazard
 * flow: nobody should believe that telling us warned anyone (D3's spirit — nothing here may read as
 * a word about the ice). Send waits for words; while it sends it is busy and the words are
 * read-only, so what is on screen is what went. The hook says what a send's answer does.
 */
export function FeedbackDialog({
  open,
  onOpenChange,
  onOpenChangeComplete,
  text,
  onTextChange,
  sending,
  onSend,
  hazardHref,
  onHazard,
  finalFocus,
  container,
}: FeedbackDialogProps) {
  // The kit's Textarea types its ref as Base UI's field control's (an input); it holds the textarea.
  const field = useRef<HTMLInputElement>(null);
  // What the field enforces: its `maxLength` caps the raw text in UTF-16 code units (`.length`),
  // spaces and all, so the line counts the same. The server checks the trimmed words, which then
  // always fit; Send waits for some that aren't space.
  const length = text.length;
  const sendable = text.trim() !== '' && length <= MAX_FEEDBACK_LENGTH;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => onOpenChange(next)}
      {...(onOpenChangeComplete !== undefined ? { onOpenChangeComplete } : {})}
    >
      <DialogContent
        container={container}
        data-attr="feedback-dialog"
        // Straight to the words, past the hazard link above them.
        initialFocus={field}
        {...(finalFocus !== undefined ? { finalFocus } : {})}
      >
        <form
          className="ph-no-capture contents"
          onSubmit={(event) => {
            event.preventDefault();
            if (!sending && sendable) onSend();
          }}
        >
          <DialogHeader>
            <DialogTitle>{FEEDBACK_WORDS.title}</DialogTitle>
            <DialogDescription>{FEEDBACK_WORDS.lede}</DialogDescription>
            {hazardHref !== null && (
              <p
                data-slot="feedback-hazard"
                className="m-0 text-assist leading-body font-regular text-fg2"
              >
                {FEEDBACK_WORDS.hazardAsk}{' '}
                <a
                  {...navLinkProps(hazardHref, onHazard)}
                  data-attr="feedback-report-hazard"
                  className="text-fg underline underline-offset-[3px] outline-none focus-visible:shadow-focus"
                >
                  {FEEDBACK_WORDS.hazardLink}
                </a>{' '}
                {FEEDBACK_WORDS.hazardWhy}
              </p>
            )}
          </DialogHeader>
          <DialogBody>
            <Textarea
              ref={field}
              aria-label={FEEDBACK_WORDS.field}
              placeholder={FEEDBACK_WORDS.placeholder}
              value={text}
              onValueChange={(value) => onTextChange(value)}
              maxLength={MAX_FEEDBACK_LENGTH}
              readOnly={sending}
              rows={6}
              data-attr="feedback-text"
              className="ph-no-capture min-h-[9rem]"
            />
            <CharactersLeft length={length} max={MAX_FEEDBACK_LENGTH} className="self-end" />
          </DialogBody>
          <DialogFooter>
            <DialogClose render={<Button type="button" />}>{FEEDBACK_WORDS.cancel}</DialogClose>
            <Button
              type="submit"
              variant="primary"
              className={INK_PRIMARY}
              data-attr="feedback-send"
              loading={sending}
              disabled={!sendable}
            >
              {FEEDBACK_WORDS.send}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
