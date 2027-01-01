import { useEffect, useRef, useState } from 'react';

import { useBrowserOnline } from '@/lib/useConnection';
import { cn } from '@/lib/utils';

/**
 * Under anything that's been sent and not answered (a comment, a reply, an edit, a flag, a rating):
 * what it's waiting on. Convex holds a write until the connection is back and then sends it, once, so
 * none of this is a failure. It holds it in the page's memory, though: another page of the app is fine,
 * and a closed or reloaded tab loses it. So the words ask for the one thing it takes.
 *
 * Said at once as something's sent, it's brought into view: a card's foot can be over half of it.
 *
 * Said at once when the browser knows it has no network, and otherwise after `SLOW_ANSWER_MS`, in words
 * that don't blame the connection. Once it's said there's no signal, that stays as the signal comes back:
 * the moment before the answer isn't news, and would be read out. Past `SLOW_ANSWER_MS` of it, it isn't so.
 */
export const WAITING_FOR_SIGNAL =
  'No connection. Keep Gli open and it’ll send when you’re back online.';
export const STILL_TRYING = 'Still trying to send it. Keep Gli open until it goes through.';

/** How long an answer may take before its absence is worth a word. */
export const SLOW_ANSWER_MS = 4_000;

export function StillWaiting({
  waiting,
  about,
  className,
}: {
  waiting: boolean;
  /** What's waiting, in a sentence, where that isn't plain from what it's under. */
  about?: string;
  className?: string;
}) {
  const online = useBrowserOnline();
  const [slow, setSlow] = useState(false);
  const [lostSignal, setLostSignal] = useState(false);
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setTimeout(() => setSlow(true), SLOW_ANSWER_MS);
    return () => {
      window.clearTimeout(timer);
      setSlow(false);
      setLostSignal(false);
    };
  }, [waiting]);
  useEffect(() => {
    if (!waiting) return;
    if (!online) {
      setLostSignal(true);
      return;
    }
    const timer = window.setTimeout(() => setLostSignal(false), SLOW_ANSWER_MS);
    return () => window.clearTimeout(timer);
  }, [waiting, online]);

  let words: string | null = null;
  if (waiting && (lostSignal || !online)) words = WAITING_FOR_SIGNAL;
  else if (waiting && slow) words = STILL_TRYING;

  const line = useRef<HTMLParagraphElement>(null);
  const waited = useRef(waiting);
  useEffect(() => {
    // Only under the press that sent it. Later, or as the place opens, they may be reading elsewhere.
    if (waiting && !waited.current) line.current?.scrollIntoView?.({ block: 'nearest' });
    waited.current = waiting;
  }, [waiting]);
  return (
    // Always here, so what comes into it is read out, and no box of its own to take a gap while empty.
    <div role="status" className="contents">
      {words !== null && (
        <p
          ref={line}
          data-slot="still-waiting"
          className={cn('m-0 text-assist leading-snug text-fg1', className)}
        >
          {about !== undefined ? `${about} ${words}` : words}
        </p>
      )}
    </div>
  );
}
