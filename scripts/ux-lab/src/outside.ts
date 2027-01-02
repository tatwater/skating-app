/**
 * What counts as the app and what as leaving it. The lab's browser belongs on one origin, the page it was
 * started on; `fence.ts` holds it there, and this says which address is which and what a tester is told.
 */

import { shownRequest } from './redact';

/** `broken` is Chrome's own page for an address that didn't load. */
export type Place = 'app' | 'blank' | 'broken' | 'outside';

export function placeOf(url: string, home: string): Place {
  if (url === '' || url === ':' || url.startsWith('about:')) return 'blank';
  if (url.startsWith('chrome-error:')) return 'broken';
  try {
    // A `blob:` the app made has the app's origin; `data:` and `file:` have none.
    return new URL(url).origin === new URL(home).origin ? 'app' : 'outside';
  } catch {
    return 'outside';
  }
}

/**
 * Clerk's development instances sign a page in by sending it through their own host and straight back:
 * the web server's middleware asks for it on `lab start` and on some reloads. Only that, by its two
 * exact paths; every other page of Clerk's is outside.
 */
export function passesThrough(url: string): boolean {
  try {
    const u = new URL(url);
    return (
      u.protocol === 'https:' &&
      u.hostname.endsWith('.clerk.accounts.dev') &&
      (u.pathname === '/v1/client/handshake' || u.pathname === '/v1/client/touch')
    );
  } catch {
    return false;
  }
}

/** Where a whole page may be sent. */
export const pageMayGo = (url: string, home: string): boolean =>
  placeOf(url, home) === 'app' || passesThrough(url);

/**
 * What may be drawn inside the app's page: its own pages, and the bot check of the sign-in form, the two
 * hosts the app's own policy names under `frame-src` (`apps/web/src/lib/securityHeaders.ts`).
 */
export function frameMayShow(url: string, home: string): boolean {
  const place = placeOf(url, home);
  if (place !== 'outside') return true;
  if (url.startsWith('data:')) return true;
  try {
    const { protocol, hostname } = new URL(url);
    return (
      protocol === 'https:' &&
      (hostname === 'challenges.cloudflare.com' || hostname.endsWith('.protect.clerk.com'))
    );
  } catch {
    return false;
  }
}

/** Steps that may be taken while the page in front isn't the app's: they read, or they lead back. */
const NEEDS_NO_APP = new Set([
  'start',
  'look',
  'wait',
  'dialogs',
  'offline',
  'block',
  'back',
  'forward',
  'open',
  'close-tab',
]);
export const needsTheApp = (kind: string): boolean => !NEEDS_NO_APP.has(kind);

/** One try at leaving: where to, and what the lab did about it. */
export interface Attempt {
  to: string;
  did: 'closed' | 'kept' | 'stopped';
}

/** An address as a tester may see it. A blank window never got to say where it was going. */
export const shownPlace = (url: string | undefined): string =>
  url === undefined || placeOf(url, 'about:blank') !== 'outside'
    ? 'a new window that never said where it was going'
    : shownRequest(url);

const DID: Record<Attempt['did'], string> = {
  closed: 'The lab closed the tab it opened',
  kept: 'The lab kept the page where it was',
  stopped: 'The lab stopped it',
};

/** What the step that did it says, or the one after when it happened in between. */
export function leftWords(attempts: readonly Attempt[], when: 'now' | 'since'): string {
  const to = [...new Set(attempts.map((a) => a.to))].join(' and ');
  const did = [...new Set(attempts.map((a) => DID[a.did]))].join('. ');
  return when === 'now'
    ? `This step tried to leave the app, for ${to}. ${did}, and the step counts as refused. look before the next step.`
    : `Since the last step the app tried to leave for ${to}. ${did}, and this step wasn’t done. look, then decide.`;
}

/** Why a step isn't done while something else is in front. */
export function notTheApp(url: string, home: string, tabs: number): string {
  const place = placeOf(url, home);
  const what =
    place === 'outside' ? shownRequest(url) : place === 'blank' ? 'blank' : 'one that didn’t load';
  return `The page in front isn’t the app’s (${what}), so nothing was done. ${
    tabs > 1 ? 'close-tab goes back to the app.' : 'open / goes back to the app.'
  }`;
}
