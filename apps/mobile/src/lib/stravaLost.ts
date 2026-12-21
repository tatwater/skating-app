import { STRAVA_AUTHORIZATION_LOST } from '@skating/core';

/** One toast for it however many queued pushes find it (D482). */
export const STRAVA_LOST_TOAST_KEY = 'strava-lost';

/**
 * What to tell the person when a push finds Strava has let go of Gli (D482): the server has
 * forgotten the connection and says so in the push's answer, which the queue otherwise settles
 * quietly as "never connected". `null` for every other answer.
 */
export function stravaLostNotice(res: { reason?: string; error?: string }): string | null {
  return res.reason === 'not_connected' && res.error === STRAVA_AUTHORIZATION_LOST
    ? STRAVA_AUTHORIZATION_LOST
    : null;
}
