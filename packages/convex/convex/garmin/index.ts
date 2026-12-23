/**
 * **The Garmin adapter** (B09 §10): everything about Garmin's servers that Gli knows, in this one
 * directory, behind the interface every watch maker has (`lib/watchAdapters`).
 *
 * The rest of the app reaches it only through the one line that registers it there, so the directory
 * can move to a package of its own, or go: without it and that line, Garmin reads as not available.
 * It imports nothing of the app's but the interface's types, core and the webhook-address check.
 * `packages/guards`' `garminAdapter.test.ts` holds both.
 *
 * Set up by three variables (`GARMIN_CLIENT_ID`, `GARMIN_CLIENT_SECRET`, `GARMIN_WEBHOOK_SECRET`),
 * on production only: without the first two nobody can connect, without the third nothing arrives.
 */

import type { ConnectionTokens, WatchAdapter } from '../lib/watchAdapters';
import { usableSecret } from '../lib/webhookAddress';
import {
  ACTIVITY_PERMISSION,
  authorizeUrl,
  credentials,
  deregister,
  GarminError,
  permissions,
  type Tokens,
  tradeCode,
  tradeRefresh,
  userId,
} from './api';
import { readNotice } from './notice';

/** A connection's tokens are traded for new ones this often, well inside the refresh token's life. */
const REFRESH_EVERY_MS = 30 * 24 * 60 * 60 * 1000;

/** The waits between tries at a deregistration that didn't get through. */
const LET_GO_WAITS_MS = [1000, 5000];

/** The answers that mean the access token no longer speaks for the person. */
const tokenRefused = (e: unknown) =>
  e instanceof GarminError && (e.status === 401 || e.status === 403);

/** End the registration with the access token, or with a fresh one when that has lapsed. */
async function letGo(tokens: ConnectionTokens, heldAgain: () => Promise<boolean>): Promise<void> {
  let access = tokens.accessToken;
  let refresh = tokens.refreshToken;
  for (let attempt = 0; ; attempt++) {
    if (await heldAgain()) return;
    try {
      if (access !== undefined) {
        try {
          await deregister(access);
          return;
        } catch (e) {
          if (!tokenRefused(e) || refresh === undefined) throw e;
        }
      }
      if (refresh === undefined) return;
      const fresh = await tradeRefresh(refresh);
      access = fresh.accessToken;
      refresh = fresh.refreshToken;
      await deregister(access);
      return;
    } catch (e) {
      const wait = LET_GO_WAITS_MS[attempt];
      // A refused token stays refused: the person has let go at Garmin already.
      if (wait === undefined || tokenRefused(e) || (e instanceof GarminError && e.grantRefused)) {
        throw e;
      }
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
}

const credentialsOf = ({ accessToken, refreshToken }: Tokens) => ({ accessToken, refreshToken });

/** Whether these tokens' person still lets Gli have their activities. */
async function stillShares(accessToken: string): Promise<boolean> {
  try {
    return (await permissions(accessToken)).includes(ACTIVITY_PERMISSION);
  } catch (e) {
    if (tokenRefused(e)) return false;
    throw e;
  }
}

export const garminAdapter: WatchAdapter = {
  configured: () => credentials() !== null,
  usesPkce: true,
  authorizeUrl,

  async completeConnect(args) {
    let tokens: Tokens;
    try {
      tokens = await tradeCode(args);
    } catch (e) {
      if (e instanceof GarminError) return { refused: 'failed' };
      throw e;
    }
    // From here the person is registered at Garmin: a connect that stops hands back what undoes it.
    // Without knowing who they are there is nothing safe to undo, since the registration may be one
    // Gli already holds; connecting again puts that right.
    const externalUserId = await userId(tokens.accessToken);
    const undo = { externalUserId, ...credentialsOf(tokens) };
    try {
      const allowed = await permissions(tokens.accessToken);
      if (allowed.includes(ACTIVITY_PERMISSION)) {
        return { externalUserId, ...tokens, scopes: allowed };
      }
    } catch {
      return { refused: 'failed', undo };
    }
    // Signed in, but with activities switched off: there would be nothing to deliver.
    return { refused: 'declined', undo };
  },

  letGo,

  keepFresh: {
    everyMs: REFRESH_EVERY_MS,
    async refresh(refreshToken) {
      try {
        return await tradeRefresh(refreshToken);
      } catch (e) {
        if (e instanceof GarminError && e.grantRefused) return 'lost';
        throw e;
      }
    },
  },

  notices: {
    secret: () => usableSecret(process.env.GARMIN_WEBHOOK_SECRET),
    read(headers, body) {
      // A call that names an app names ours.
      const app = headers.get('garmin-client-id');
      if (app !== null && app !== credentials()?.id) return null;
      return readNotice(JSON.parse(body));
    },
    stillShares,
  },
};
