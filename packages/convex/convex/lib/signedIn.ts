/**
 * **Reports, their photos and people's names are for signed-in readers** (B07-2, the founder's
 * ruling on Q16). A public query that serves a report, a post or a comment on one, a report photo's
 * address, or a person's name or avatar answers a caller with no identity with its empty answer:
 * nothing, never a refusal, because a client asks before its sign-in token has loaded. The clients
 * skip these queries until Convex says the caller is signed in, so their empty answer never draws.
 *
 * Hazard reads are not gated here (an empty hazard answer could read as "no hazards", D3), nor are
 * the map's reads (D384). The guard (`packages/guards/src/signedInReads.test.ts`) holds every public
 * query that reaches report content, a photo address or a name to this, or to a written exemption.
 */

import type { Auth } from 'convex/server';

/** No identity on the call: the query answers empty. */
export async function signedOut(ctx: { auth: Auth }): Promise<boolean> {
  return (await ctx.auth.getUserIdentity()) === null;
}

/** A paginated query's empty page. */
export const NO_PAGE = { page: [] as never[], isDone: true, continueCursor: '' };
