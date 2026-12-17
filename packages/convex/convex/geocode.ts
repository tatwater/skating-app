/**
 * Address suggestions for a typed home (B03 §11, board 7.18). An action because it calls out, and on
 * the server so the provider key stays here and the provider sees no skater. See `lib/geocoder.ts`.
 */

import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import { action, internalMutation } from './_generated/server';
import { GEOAPIFY_PROVIDER, meterGeoapify, recordApiCall } from './lib/apiMeter';
import {
  type GeocodeResult,
  type GeocoderAdapter,
  geoapifyGeocoder,
  suggestWith,
} from './lib/geocoder';
import { ceilingRefusalInAction } from './lib/limits';

/**
 * Which provider is on: **Geoapify** (founder, 2026-11-07; `04-integrations.md` § Geocoding has the
 * terms and the quota). It is off in effect until `GEOAPIFY_API_KEY` is set on the deployment: the
 * adapter answers `off` without it, and no address leaves the server.
 */
function activeGeocoder(): GeocoderAdapter {
  return geoapifyGeocoder;
}

/**
 * Signed in, then — only for a text that would really be sent — the day's Geoapify ceiling and the
 * person's 100 a day (B07-2), and the request counted on the meter just before it goes, so the
 * ceiling reads every one. Either refusal answers `quota`, the field's own "try later", carrying its words for the toast.
 */
export const suggest = action({
  args: { text: v.string() },
  handler: async (ctx, { text }): Promise<GeocodeResult> => {
    // Signed-in only: the quota is a shared pool, and this is the one thing standing in front of it.
    if (!(await ctx.auth.getUserIdentity())) throw new ConvexError('Not signed in');
    return suggestWith(activeGeocoder(), text, async () => {
      const ceiling = await ceilingRefusalInAction(ctx, 'geoapify');
      if (ceiling !== null) return ceiling;
      const refusal = await ctx.runMutation(internal.limits.take, { action: 'addressSuggest' });
      if (refusal !== null) return refusal;
      await meterGeoapify(ctx);
      return null;
    });
  },
});

/**
 * **One Geoapify request, metered** (B07-2): today's `externalApiCalls` row for `geoapify`, one call
 * of weight 1, for its ceiling to read. Internal: a count, never an address or a person.
 */
export const recordGeoapifyCallMutation = internalMutation({
  args: { nowMs: v.number() },
  returns: v.null(),
  handler: async (ctx, { nowMs }) => {
    await recordApiCall(ctx, GEOAPIFY_PROVIDER, 1, nowMs);
    return null;
  },
});
