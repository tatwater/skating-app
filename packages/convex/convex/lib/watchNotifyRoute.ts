/**
 * **A watch maker's servers calling Gli** (B09 §10): the one route every maker's calls come in by,
 * `POST /<maker>/notify/?key=<secret>`. The maker's adapter reads the call (`notices.read`); what becomes
 * of it is here and in `deliveries.ts`, alike for every maker.
 *
 * **The address is the key** (`lib/webhookAddress`): it carries a secret only the maker was given,
 * and a wrong one, a maker with no adapter, or a deployment without its credentials is answered as a
 * path nothing routes. The secret goes in the query, which Convex's log leaves out. For a maker
 * whose form takes no query, `/<maker>/notify/<secret>` works too, and shows the secret in that log.
 *
 * **Worked through before it is answered.** An activity is filtered in memory and dropped unless it
 * was on or near a lake (`receiveDelivery`), so a call is never stored to be worked on later. When
 * something of ours fails, the answer is a 500 and the maker sends the call again: an activity kept
 * the first time is then a duplicate, and nothing is lost. A call too long to finish in
 * {@link WORK_MS} is answered the same way and picked up from where it got to.
 *
 * **A call past about 32 MB fails before any of this runs.** The whole body is read at once and an
 * HTTP action has 64 MiB of memory, so Convex answers 500 itself, logging *ran out of memory* and
 * nothing of ours, each time it is sent again; every activity in the call is lost with it. A skate of
 * three hours at a sample a second is 4 MB, and one of twenty-four is 32 (local backend, 2026-12-22).
 *
 * **A person who let go is believed, unless their connection says otherwise.** The maker tells Gli
 * about a deregistration late as well as promptly, Gli's own disconnect included, so one can land
 * after the person has connected again. While the connection we hold has a live token, the maker is
 * asked with it first, and a person who still shares is left alone.
 *
 * Logs a maker and an outcome's word, never a person, a place, a time or a device.
 */

import type { WatchMakerId } from '@skating/core';
import { internal } from '../_generated/api';
import type { ActionCtx } from '../_generated/server';
import { providerLetGo, receiveDelivery } from '../deliveries';
import { type WatchAdapter, watchAdapterFor } from './watchAdapters';
import { notRouted, pathCarries, queryCarries } from './webhookAddress';

/** Where a maker's calls arrive. */
export const watchNotifyPrefix = (provider: WatchMakerId): string => `/${provider}/notify/`;

/** How long a call is worked on before it is answered. */
export const WORK_MS = 20_000;

export async function receiveWatchNotice(
  ctx: ActionCtx,
  request: Request,
  provider: WatchMakerId,
): Promise<Response> {
  const url = new URL(request.url);
  const notices = watchAdapterFor(provider)?.notices;
  if (notices === undefined) return notRouted(url);
  const at = watchNotifyPrefix(provider);
  const secret = notices.secret();
  if (!(await queryCarries(url, at, secret)) && !(await pathCarries(url, at, secret))) {
    return notRouted(url);
  }
  const until = Date.now() + WORK_MS;
  let notice: ReturnType<typeof notices.read>;
  try {
    notice = notices.read(request.headers, await request.text());
  } catch {
    console.warn(`watch notify: ${provider} unreadable`);
    return new Response(null, { status: 400 });
  }
  if (notice === null) return notRouted(url);

  let failed = 0;
  const attempt = async (work: () => Promise<unknown>) => {
    try {
      await work();
    } catch {
      failed++;
    }
  };
  for (const userId of notice.ended) {
    await attempt(() => letGo(ctx, provider, notices, userId, false));
  }
  for (const userId of notice.withdrawn) {
    await attempt(() => letGo(ctx, provider, notices, userId, true));
  }
  for (const activity of notice.activities) {
    if (Date.now() > until) {
      console.warn(`watch notify: ${provider} out of time`);
      return new Response(null, { status: 503 });
    }
    await attempt(() => receiveDelivery(ctx, activity));
  }
  if (failed > 0) {
    console.error(`watch notify: ${provider} ${failed} failed`);
    return new Response(null, { status: 500 });
  }
  return new Response(null, { status: 200 });
}

/** One person the maker says has let go: asked about first while we hold a live token of theirs. */
async function letGo(
  ctx: ActionCtx,
  provider: WatchMakerId,
  notices: NonNullable<WatchAdapter['notices']>,
  externalUserId: string,
  stillRegistered: boolean,
): Promise<void> {
  const live = await ctx.runQuery(internal.connections.liveToken, { provider, externalUserId });
  if (live !== null && (await notices.stillShares(live))) {
    console.log(`watch notify: ${provider} still connected`);
    return;
  }
  await providerLetGo(ctx, provider, externalUserId, { stillRegistered });
}
