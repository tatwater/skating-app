/**
 * The phone's toast, as state (D268: every server refusal is a toast, never inline). One toast at a
 * time, the rest waiting in order; the same words twice in a row are shown once (a double tap that
 * is refused twice is one thing to say), and a toast with a `key` replaces the one already up or
 * waiting under that key, as the web's do (one toast per limit, B07-2). `src/components/Toast.tsx`
 * draws it and runs the timer.
 */

export interface Toast {
  id: number;
  message: string;
  /** One toast per key: a later one takes the earlier's place, in its words. */
  key?: string;
}

export interface ToastQueue {
  current: Toast | null;
  waiting: readonly Toast[];
}

export const EMPTY_TOASTS: ToastQueue = { current: null, waiting: [] };

/** How long a toast stays up, unless it is tapped away. Long enough to read two lines. */
export const TOAST_MS = 5000;

/** How many toasts may wait: a burst of failures doesn't need a minute of toasts behind it. */
export const TOAST_WAITING_MAX = 3;

export function pushToast(queue: ToastQueue, toast: Toast): ToastQueue {
  if (toast.key !== undefined) {
    // The one up now: its words change and its time starts again (a new id restarts the timer).
    if (queue.current?.key === toast.key) return { ...queue, current: toast };
    const i = queue.waiting.findIndex((t) => t.key === toast.key);
    if (i >= 0) return { ...queue, waiting: queue.waiting.map((t, j) => (j === i ? toast : t)) };
  }
  const last = queue.waiting[queue.waiting.length - 1] ?? queue.current;
  if (last?.message === toast.message) return queue;
  if (queue.current === null) return { current: toast, waiting: [] };
  if (queue.waiting.length >= TOAST_WAITING_MAX) return queue;
  return { current: queue.current, waiting: [...queue.waiting, toast] };
}

/** The toast `id` is done (its time ran out, or it was tapped): the next one shows. */
export function dismissToast(queue: ToastQueue, id: number): ToastQueue {
  if (queue.current?.id !== id) return queue;
  const [next = null, ...rest] = queue.waiting;
  return { current: next, waiting: rest };
}

// ── Toasts from outside React ───────────────────────────────────────────────────────────────────

type Listener = (message: string, key?: string) => void;
const listeners = new Set<Listener>();

/**
 * Show a toast from code that has no hook to call — the queue's drain, which runs on reconnect with
 * no screen of its own (B07-2). The mounted `ToastProvider` listens; with none mounted it is dropped.
 */
export function announceToast(message: string, key?: string): void {
  for (const listener of listeners) listener(message, key);
}

/** What `ToastProvider` subscribes with; returns the unsubscribe. */
export function onAnnouncedToast(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** A limit's toast key, as the web keys it: one toast per limit. */
export function limitToastKey(limit: string): string {
  return `limit:${limit}`;
}
