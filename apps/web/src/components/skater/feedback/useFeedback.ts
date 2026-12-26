import * as Sentry from '@sentry/tanstackstart-react';
import { api } from '@skating/convex/api';
import { MAX_FEEDBACK_LENGTH } from '@skating/core';
import { useRouter, useRouterState } from '@tanstack/react-router';
import { useMutation } from 'convex/react';
import { useCallback, useEffect, useRef, useState } from 'react';

import { bucketFeedbackLength, useAnalytics } from '@/lib/analytics';
import { APP_VERSION, supportContext } from '@/lib/supportContext';

import { toast } from '../../kit/toast';
import { hrefWith } from '../lake/lakeNav';
import { toastSupportRefusal } from '../supportRefusal';
import { useUnsentWords } from '../unsentWords';
import { FEEDBACK_WORDS, type FeedbackDialogProps } from './FeedbackDialog';

/**
 * The lake a page is about, when it is a lake's own page (`/water/$id`) — the only page the dialog
 * points at the hazard flow from. A bay rides the same page (`?sub=`), so it counts too.
 */
export function waterIdOf(pathname: string): string | null {
  const m = /^\/water\/([^/]+)\/?$/.exec(pathname);
  if (m === null) return null;
  try {
    return decodeURIComponent(m[1] as string);
  } catch {
    return null;
  }
}

/**
 * **The Feedback dialog's state and its one write** (`support.create`, category `feedback`).
 * `request` opens it; `dialog` is its props. On success it says thanks in a toast; on any refusal
 * the words stay and the toast says why (a coded refusal — the hourly cap — in the server's words,
 * anything else one plain line). What it attaches is the page's path, the window's size, the build
 * and the last Sentry event: never the query string, a place or the map.
 *
 * **One rule for a send, whatever the dialog does meanwhile.** While it sends, the words are
 * read-only and a second press sends nothing. When it goes through, the words that went are
 * cleared — open dialog or not, so a dialog closed mid-send (Esc, Cancel, the hazard link) never
 * opens again on words already sent; being read-only, the field still holds them. It closes the dialog
 * only if that is still the opening that sent: one closed and opened again meanwhile stays open.
 * A refusal keeps the words, open or not. A dialog closed by hand keeps them for next time, and so
 * does a page with no feedback on it (`useUnsentWords`).
 */
export function useFeedback(): {
  request: () => void;
  dialog: Omit<FeedbackDialogProps, 'container'>;
} {
  const create = useMutation(api.support.create);
  const { capture } = useAnalytics();
  const router = useRouter();
  const location = useRouterState({ select: (s) => s.location });
  const [open, setOpenState] = useState(false);
  const [{ feedback: text, feedbackSending: sending }, write] = useUnsentWords();
  const setText = useCallback((next: string) => write({ feedback: next }), [write]);
  // The send reads this after its await, when the render it started from is stale.
  const openRef = useRef(false);
  /** Which opening is on screen: each open counts one, so a send knows whether it is still its. */
  const opening = useRef(0);
  /** A send is in flight: the double-press guard, ahead of the next render's `sending`. */
  const inFlight = useRef(false);
  /** A send went through and closed its dialog: clear the words once it has faded, not mid-fade. */
  const clearOnClose = useRef(false);

  // Refs and steady setters only, so it — and `request` — keep one identity across renders: the
  // host hands `request` to both menus without redrawing them on every keystroke.
  const setOpen = useCallback(
    (next: boolean) => {
      if (next && !openRef.current) {
        opening.current += 1;
        // Opened again before the last close finished fading: the sent words still go.
        if (clearOnClose.current) {
          clearOnClose.current = false;
          setText('');
        }
      }
      openRef.current = next;
      setOpenState(next);
    },
    [setText],
  );
  const request = useCallback(() => setOpen(true), [setOpen]);

  // Leaving the pages that hold this takes the dialog with it, and no fade will finish: words that
  // went go now, and a send still out finds nothing open.
  const leave = useRef(() => {});
  leave.current = () => {
    openRef.current = false;
    if (clearOnClose.current) setText('');
  };
  useEffect(() => () => leave.current(), []);

  const onLake = waterIdOf(location.pathname) !== null;
  const hazardHref = onLake
    ? hrefWith(location.pathname, location.searchStr, { act: 'hazard' })
    : null;

  const send = async () => {
    const raw = text;
    const body = raw.trim();
    // The field's `maxLength` caps the raw text, so the trimmed words the server checks always fit.
    if (body === '' || raw.length > MAX_FEEDBACK_LENGTH || sending || inFlight.current) return;
    inFlight.current = true;
    const sentFrom = opening.current;
    write({ feedbackSending: true });
    try {
      await create({
        category: 'feedback',
        body,
        context: supportContext({
          appVersion: APP_VERSION,
          pathname: location.pathname,
          viewport: { width: window.innerWidth, height: window.innerHeight },
          sentryEventId: Sentry.lastEventId(),
        }),
      });
    } catch (error) {
      inFlight.current = false;
      write({ feedbackSending: false });
      toastSupportRefusal(error);
      return;
    }
    inFlight.current = false;
    capture('feedback_sent', { length_bucket: bucketFeedbackLength(body.length) });
    write({ feedbackSending: false });
    // The words can't change while it sends (read-only, and the hook ignores a change), so the
    // field still holds what went: clear it, now if the dialog is gone or is a later opening.
    if (openRef.current && opening.current === sentFrom) {
      clearOnClose.current = true;
      setOpen(false);
    } else {
      setText('');
    }
    toast({ title: FEEDBACK_WORDS.sent });
  };

  return {
    request,
    dialog: {
      open,
      onOpenChange: setOpen,
      onOpenChangeComplete: (now) => {
        if (now || !clearOnClose.current) return;
        clearOnClose.current = false;
        setText('');
      },
      text,
      onTextChange: (next) => {
        if (!sending && !inFlight.current) setText(next);
      },
      sending,
      onSend: () => void send(),
      hazardHref,
      onHazard: (href) => {
        setOpen(false);
        router.history.push(href);
      },
    },
  };
}
