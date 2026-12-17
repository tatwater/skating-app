/**
 * **The tier, as the web app reads it** (B07 §2.3, §5; D465): one small public query, so B07-3 can
 * draw dev's banner from what the backend says it is, never from the bundle's own idea of where it
 * runs. Open to anyone, signed in or not — the banner shows on signed-out pages too — and it answers
 * three facts that are no secret: the deployment's tier (`null` when it has none it can trust:
 * `lib/deployment`'s refusals), whether it writes shared data, and on dev when it last took
 * production's copy (the banner's "Last refreshed", B07-5). Never a variable's value.
 */

import { v } from 'convex/values';
import { query } from './_generated/server';
import { lastRefreshedAt } from './devRefresh';
import { DEPLOYMENT_TIERS, deploymentTier, writesSharedData } from './lib/deployment';
import { literals } from './lib/validators';

export const current = query({
  args: {},
  returns: v.object({
    tier: v.union(literals(DEPLOYMENT_TIERS), v.null()),
    writesSharedData: v.boolean(),
    /** When dev last took production's copy (`devRefresh`, B07-5): `null` never, and off dev. */
    lastRefreshedAt: v.union(v.number(), v.null()),
  }),
  handler: async (ctx) => ({
    tier: deploymentTier(),
    writesSharedData: writesSharedData(),
    lastRefreshedAt: await lastRefreshedAt(ctx),
  }),
});
