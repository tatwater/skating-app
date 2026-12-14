import * as Sentry from '@sentry/tanstackstart-react';
import { api } from '@skating/convex/api';
import { MAX_FEEDBACK_LENGTH } from '@skating/core';
import { useRouter, useRouterState } from '@tanstack/react-router';
import { useMutation } from 'convex/react';
import { useRef, useState } from 'react';

import { bucketFeedbackLength, useAnalytics } from '@/lib/analytics';
import { APP_VERSION, supportContext } from '@/lib/supportContext';

import { toast } from '../../kit/toast';
import { hrefWith } from '../lake/lakeNav';
import { toastSupportRefusal } from '../supportRefusal';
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
 * `request` opens it; `dialog` is its props. On success it closes and says thanks in a toast; on
 * any refusal it stays open with the words kept and the toast says why (a coded refusal — the
 * hourly cap — in the server's words, anything else one plain line). What it attaches is the page's
 * path, the window's size, the build and the last Sentry event: never the query string, a place or
 * the map. The words are cleared only once a send has gone through, so a dialog closed by accident
 * opens again with them still there.
 */
export function useFeedback(): {
  request: () => void;
  dialog: Omit<FeedbackDialogProps, 'container'>;
} {
  const create = useMutation(api.support.create);
  const { capture } = useAnalytics();
  const router = useRouter();
  const location = useRouterState({ select: (s) => s.location });
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  /** A send went through: clear the words once the dialog has faded, not while it fades. */
  const sent = useRef(false);

  const onLake = waterIdOf(location.pathname) !== null;
  const hazardHref = onLake
    ? hrefWith(location.pathname, location.searchStr, { act: 'hazard' })
    : null;

  const send = async () => {
    const body = text.trim();
    // What the server counts: the trimmed words' UTF-16 length. Send is drawn off past it too.
    if (body === '' || body.length > MAX_FEEDBACK_LENGTH || sending) return;
    setSending(true);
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
      setSending(false);
      toastSupportRefusal(error);
      return;
    }
    capture('feedback_sent', { length_bucket: bucketFeedbackLength(body.length) });
    sent.current = true;
    setSending(false);
    setOpen(false);
    toast({ title: FEEDBACK_WORDS.sent });
  };

  return {
    request: () => setOpen(true),
    dialog: {
      open,
      onOpenChange: setOpen,
      onOpenChangeComplete: (now) => {
        if (now || !sent.current) return;
        sent.current = false;
        setText('');
      },
      text,
      onTextChange: setText,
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
