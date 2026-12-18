/**
 * **The tier, as the web app reads it** (B07 §2.3, §5; D465): one small public query, so B07-3 can
 * draw dev's banner from what the backend says it is, never from the bundle's own idea of where it
 * runs. Open to anyone, signed in or not — the banner shows on signed-out pages too — and it answers
 * two facts that are no secret: the deployment's tier (`null` when it has none it can trust:
 * `lib/deployment`'s refusals) and whether it writes shared data. Never a variable's value.
 */

import { v } from 'convex/values';
import { query } from './_generated/server';
import { DEPLOYMENT_TIERS, deploymentTier, writesSharedData } from './lib/deployment';
import { literals } from './lib/validators';

export const current = query({
  args: {},
  returns: v.object({
    tier: v.union(literals(DEPLOYMENT_TIERS), v.null()),
    writesSharedData: v.boolean(),
  }),
  handler: async () => ({ tier: deploymentTier(), writesSharedData: writesSharedData() }),
});
