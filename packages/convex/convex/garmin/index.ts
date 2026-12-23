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

/** The answers that mean the access token no longer speaks for the person. */
const tokenRefused = (e: unknown) =>
  e instanceof GarminError && (e.status === 401 || e.status === 403);

/** An outage, a limit or no answer: worth another try, where a refusal is not. */
const passing = (e: unknown) => !(e instanceof GarminError) || e.status === 429 || e.status >= 500;

/** End the registration with the access token, or with a fresh one when that has lapsed. */
async function letGo(tokens: ConnectionTokens): Promise<ConnectionTokens | null> {
  let held = tokens;
  try {
    if (held.accessToken !== undefined) {
      try {
        await deregister(held.accessToken);
        return null;
      } catch (e) {
        if (!tokenRefused(e) || held.refreshToken === undefined) throw e;
      }
    }
    if (held.refreshToken === undefined) return null;
    const fresh = await tradeRefresh(held.refreshToken);
    held = { externalUserId: tokens.externalUserId, ...credentialsOf(fresh) };
    await deregister(fresh.accessToken);
    return null;
  } catch (e) {
    if (passing(e)) return held;
    throw e;
  }
}

const credentialsOf = ({ accessToken, refreshToken }: Tokens) => ({ accessToken, refreshToken });

/** Whether these tokens' person still lets Gli have their activities. */
async function sharing(accessToken: string): Promise<'shares' | 'stopped' | 'gone'> {
  try {
    return (await permissions(accessToken)).includes(ACTIVITY_PERMISSION) ? 'shares' : 'stopped';
  } catch (e) {
    if (tokenRefused(e)) return 'gone';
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
    sharing,
  },
};
