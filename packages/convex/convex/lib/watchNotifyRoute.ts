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
 * {@link WORK_MS} is answered 503 and sent again too, each time worked through from another place in
 * it, so a skate is reached however many other activities came with it.
 *
 * **A call past about 32 MB fails before any of this runs.** The whole body is read at once and an
 * HTTP action has 64 MiB of memory, so Convex answers 500 itself, logging *ran out of memory* and
 * nothing of ours, each time it is sent again; every activity in the call is lost with it. A skate of
 * three hours at a sample a second is 4 MB, and one of twenty-four is 32 (local backend, 2026-12-22).
 *
 * **A person who let go is asked about before their connection goes** (`connections.noteLetGo`), a
 * minute later and out of this request.
 *
 * Logs a maker, counts and an outcome's word, never a person, a place, a time or a device: one line
 * a call, so a call Gli can make nothing of still shows.
 */

import type { WatchMakerId } from '@skating/core';
import { internal } from '../_generated/api';
import type { ActionCtx } from '../_generated/server';
import { receiveDelivery } from '../deliveries';
import { watchAdapterFor } from './watchAdapters';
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
  if (notice === null) {
    console.warn(`watch notify: ${provider} named another app`);
    return notRouted(url);
  }

  if (notice.letGo.length > 0) {
    await ctx.runMutation(internal.connections.noteLetGo, {
      provider,
      externalUserIds: [...notice.letGo],
    });
  }
  let failed = 0;
  let taken = 0;
  const total = notice.activities.length;
  // From anywhere in the list and round, so a call too long for one go is covered over its resends.
  const from = Math.floor(Math.random() * total);
  for (let i = 0; i < total; i++) {
    if (Date.now() > until) {
      console.warn(`watch notify: ${provider} out of time after ${i} of ${total}`);
      return new Response(null, { status: 503 });
    }
    try {
      const activity = notice.activities[(from + i) % total]?.() ?? null;
      if (activity === null) continue;
      taken++;
      await receiveDelivery(ctx, activity);
    } catch (e) {
      failed++;
      // The kind of error alone: its message could quote what it choked on.
      console.error(`watch notify: ${provider} ${e instanceof Error ? e.name : 'error'}`);
    }
  }
  const counts = `read ${notice.seen}, took ${taken}, ${notice.letGo.length} let go`;
  if (failed > 0) {
    console.error(`watch notify: ${provider} ${counts}, ${failed} failed`);
    return new Response(null, { status: 500 });
  }
  console.log(`watch notify: ${provider} ${counts}`);
  return new Response(null, { status: 200 });
}
