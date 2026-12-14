import {
  isSupportRoute,
  isSupportViewport,
  MAX_SUPPORT_CONTEXT_LABEL_LENGTH,
  MAX_SUPPORT_SENTRY_EVENT_ID_LENGTH,
  SUPPORT_REFUSAL_CODES,
  SUPPORT_REFUSAL_MESSAGES,
  type SupportRefusalCode,
} from '@skating/core';
import { ConvexError } from 'convex/values';

/**
 * What the web attaches to a support ticket, and what it says when `support.create` refuses one —
 * shared by the Settings form and the Feedback dialog, so the two doors send the same shape and
 * speak the same way.
 */

/** The build's version, or `web` when the build carries none. */
export const APP_VERSION: string = import.meta.env.VITE_APP_VERSION ?? 'web';

/** `support.create`'s `context`, as the web fills it. */
export interface SupportContext {
  platform: 'web';
  appVersion?: string;
  route?: string;
  viewport?: string;
  sentryEventId?: string;
}

/**
 * The context for a ticket. The server's validator is strict — a field that doesn't fit refuses the
 * whole ticket — so every field is checked against the server's own rules here, and a field that
 * doesn't fit is left out: what a person wrote must never be refused for what the page attached.
 *
 * - `pathname` is cut at any `?` or `#` before it is checked, so a query string or a fragment never
 *   rides along, whatever the caller passed.
 * - `viewport` is `<width>x<height>` in whole CSS pixels.
 */
export function supportContext(input: {
  appVersion?: string;
  pathname?: string;
  viewport?: { width: number; height: number };
  sentryEventId?: string | undefined;
}): SupportContext {
  const context: SupportContext = { platform: 'web' };
  const label = input.appVersion?.trim();
  if (label && label.length <= MAX_SUPPORT_CONTEXT_LABEL_LENGTH) context.appVersion = label;
  if (input.pathname !== undefined) {
    const route = input.pathname.split(/[?#]/)[0] ?? '';
    if (isSupportRoute(route)) context.route = route;
  }
  if (input.viewport !== undefined) {
    const { width, height } = input.viewport;
    const viewport = `${Math.round(width)}x${Math.round(height)}`;
    if (isSupportViewport(viewport)) context.viewport = viewport;
  }
  const eventId = input.sentryEventId?.trim();
  if (eventId && eventId.length <= MAX_SUPPORT_SENTRY_EVENT_ID_LENGTH) {
    context.sentryEventId = eventId;
  }
  return context;
}

/** What a ticket that didn't go says when the server gave no words a person can use. */
export const SUPPORT_NOT_SENT = 'That didn’t send. Try again in a minute.';

const CODES: ReadonlySet<string> = new Set(SUPPORT_REFUSAL_CODES);

/**
 * What a failed ticket says, as a toast. A coded refusal (`ConvexError({ code, message })`: over
 * the hourly cap, too long, a context the server wouldn't store) is said in the server's own words,
 * or core's for a code it knows when the words are missing. Anything else — a plain-string refusal,
 * a dropped connection, Convex's redacted server error — gets `fallback`: its text is for logs.
 */
export function supportFailureWords(error: unknown, fallback: string): string {
  if (!(error instanceof ConvexError)) return fallback;
  const data: unknown = error.data;
  if (typeof data !== 'object' || data === null) return fallback;
  const { code, message } = data as { code?: unknown; message?: unknown };
  if (typeof code !== 'string') return fallback;
  if (typeof message === 'string' && message.trim() !== '') return message;
  return CODES.has(code) ? SUPPORT_REFUSAL_MESSAGES[code as SupportRefusalCode] : fallback;
}
