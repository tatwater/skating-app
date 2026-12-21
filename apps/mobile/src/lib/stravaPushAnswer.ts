import type { StravaPushOutcome } from '@skating/core';
import { STRAVA_LOST_TOAST_KEY, stravaLostNotice } from './stravaLost';

/**
 * Push failures that mean *we never sent anything* — an unconfigured deployment, an unconnected
 * account, a recording too short to be a GPX. The "also upload to Strava" toggle defaults on, so for
 * every phone-only skater who never linked an account this is the normal answer; recording it as a
 * failure would manufacture an error out of a feature they simply don't use. Settled, but the history
 * list still offers "Send to Strava" — connecting an account later is exactly the case this covers.
 */
const PUSH_NOT_ATTEMPTED = new Set(['not_configured', 'not_connected', 'too_short']);

/**
 * Failures a retry cannot fix: the activity is gone, isn't theirs, or has no path to send. Everything
 * *else* — a 5xx, an upload still processing when we stopped polling, an auth token not attached yet
 * — is temporary, so it goes back in the queue rather than being written off after one bad moment.
 * That default matters more than the list: a wrongly-terminal push is silently lost, while a
 * wrongly-retried one costs three attempts and then settles anyway. (A skate never sent on,
 * `account_bound`, settles as `refused` instead: final, and offered to no one.)
 */
const PUSH_TERMINAL = new Set(['not_found', 'not_owner', 'no_path']);

/** One toast for a skate kept from Strava however many queued pushes find one (D485). */
export const STRAVA_KEPT_BACK_TOAST_KEY = 'strava-kept-back';

/** What `pushActivity` answers: its failures are returned, never thrown. */
export interface StravaPushAnswer {
  ok: boolean;
  reason?: string;
  error?: string;
}

/**
 * How the track queue settles one push answer, and the toast it owes the person, if any. Every
 * refusal that is the person's to know about reaches a toast (D268): Strava letting go of Gli
 * (D482), and a skate from a provider whose tracks are never sent on, in the server's own words
 * (D485). The phone's queue holds only skates the phone recorded, so the second is a guard, not a
 * path a skater walks today.
 */
export function settleStravaPush(res: StravaPushAnswer): {
  outcome: StravaPushOutcome;
  toast?: { text: string; key: string };
} {
  // A duplicate is Strava telling us the skate is already on the account (a watch got there
  // first). Nothing to send, nothing to retry — that's an upload, not a failure.
  if (res.ok || res.reason === 'duplicate') return { outcome: 'uploaded' };
  // Our own per-person limit (B07-2): Strava was never asked, so no try is used up.
  if (res.reason === 'rate_limited') return { outcome: 'held' };
  if (res.reason === 'account_bound') {
    return res.error !== undefined && res.error !== ''
      ? { outcome: 'refused', toast: { text: res.error, key: STRAVA_KEPT_BACK_TOAST_KEY } }
      : { outcome: 'refused' };
  }
  // Strava let go of Gli and the server forgot the connection (D482): settled like a skater who
  // never connected, but said, once, so they know why Settings no longer shows it.
  const lost = stravaLostNotice(res);
  const toast = lost !== null ? { toast: { text: lost, key: STRAVA_LOST_TOAST_KEY } } : {};
  if (res.reason !== undefined && PUSH_NOT_ATTEMPTED.has(res.reason)) {
    return { outcome: 'skipped', ...toast };
  }
  return {
    outcome: res.reason !== undefined && PUSH_TERMINAL.has(res.reason) ? 'failed' : 'retry',
    ...toast,
  };
}
