/**
 * **"You were signed out on this device"** (B08 §21): what the website says when a session ends that
 * nobody here ended — signed out from another device, removed by Clerk, or run out — so landing on
 * sign-in is explained. The gate decides when (`AuthGate`), and a *Sign out* pressed in this browser
 * is never one of them:
 *
 * - in this tab, `lib/returnPath`'s `takeSigningOut` knows;
 * - in another tab of this browser, that tab says so over a channel before it asks Clerk
 *   ({@link tellTabsSigningOut}), and this one remembers the session it named;
 * - in a tab that loads afterwards, the boot cookie already reads signed out
 *   (`lib/boot`'s `bootAsSignedOut`), where one that still names a page of the app means the session ended
 *   while no tab was looking.
 */

import { toast, toastManager } from '../components/kit/toast';
import { openTabChannel, type TabChannel } from './tabChannel';

/**
 * Only what happened (the founder, 2026-12-22): it also reaches someone whose account was just
 * deleted or banned, for whom "sign in again" is wrong.
 */
export const SIGNED_OUT_WORDS = 'You were signed out on this device.';

const TOAST_ID = 'signed-out-here';

/**
 * Say it, once however many times it's asked. It stays until it's dismissed or someone signs in: a
 * phone signed out in a pocket is read later than any toast's usual few seconds.
 */
export function saySignedOut(): void {
  toast({ title: SIGNED_OUT_WORDS, id: TOAST_ID, timeout: 0 });
}

/** Someone signed in: there is nothing left to explain. */
export function dropSignedOut(): void {
  toastManager.close(TOAST_ID);
}

export const STILL_SIGNED_IN = {
  title: 'You’re still signed in',
  offline: 'There’s no connection to sign you out. Try again when you’re back online.',
  after: 'The sign-out didn’t go through.',
} as const;

const STILL_ID = 'still-signed-in';

/** It isn't so any more, or no longer why: they've gone, or there's a connection to try again with. */
export function dropStillSignedIn(): void {
  window.removeEventListener('online', dropStillSignedIn);
  toastManager.close(STILL_ID);
}

/** *Sign out* was pressed and they aren't: `offline`, it never began; `after`, as the next page finds out. */
export function sayStillSignedIn(why: 'offline' | 'after'): void {
  toast({
    title: STILL_SIGNED_IN.title,
    description: STILL_SIGNED_IN[why],
    id: STILL_ID,
    tone: 'bad',
    timeout: 0,
  });
  if (why === 'offline') window.addEventListener('online', dropStillSignedIn);
  else window.removeEventListener('online', dropStillSignedIn);
}

const CHANNEL = 'gli-signing-out';
type Message = { type: 'leaving' | 'stayed'; session: string };

function isMessage(m: unknown): m is Message {
  if (typeof m !== 'object' || m === null) return false;
  const { type, session } = m as Record<string, unknown>;
  return (type === 'leaving' || type === 'stayed') && typeof session === 'string';
}

function tell(message: Message): void {
  let channel: TabChannel | null = null;
  try {
    channel = openTabChannel(CHANNEL);
    channel?.post(message);
  } catch {
    // The other tabs weren't told: they say one line too many, and nothing else changes.
  } finally {
    channel?.close();
  }
}

/** *Sign out* was pressed here, for `session`: this browser's other tabs have nothing to explain. */
export function tellTabsSigningOut(session: string): void {
  tell({ type: 'leaving', session });
}

/** Clerk didn't sign `session` out after all: should it end later, that is news again. */
export function tellTabsStillHere(session: string): void {
  tell({ type: 'stayed', session });
}

/**
 * How long another tab's word that it is signing out holds. Clerk's own word to this tab follows in
 * seconds; with no network clerk-js finishes a sign-out it never sent as though it had, and a session
 * still going minutes later was not signed out: its end, whenever it comes, is news.
 */
export const LEAVING_MS = 2 * 60_000;

/** Sessions another tab said it was signing out, and when. Clerk's ids, in this page's memory only. */
const leaving = new Map<string, number>();

/** Hear the other tabs while mounted; returns the stop. */
export function hearTabsSigningOut(): () => void {
  const channel = openTabChannel(CHANNEL);
  if (channel === null) return () => {};
  const stop = channel.listen((m) => {
    if (!isMessage(m)) return;
    if (m.type === 'leaving') leaving.set(m.session, Date.now());
    else leaving.delete(m.session);
  });
  return () => {
    stop();
    channel.close();
  };
}

/** Whether `session` was just signed out by hand in another tab of this browser. */
export function leftInAnotherTab(session: string | null | undefined): boolean {
  const at = typeof session === 'string' ? leaving.get(session) : undefined;
  return at !== undefined && Date.now() - at < LEAVING_MS;
}
