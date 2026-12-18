/**
 * **The tier, as the web app reads it** (B07 §2.3, §5; D465): one small public query, so B07-3 can
 * draw dev's banner from what the backend says it is, never from the bundle's own idea of where it
 * runs. Open to anyone, signed in or not — the banner shows on signed-out pages too — and it answers
 * facts that are no secret: the deployment's tier (`null` when it has none it can trust:
 * `lib/deployment`'s refusals), whether it writes shared data, and the commit its code was deployed
 * from (the deploy workflows measure against it: forward only, D469; `null` after a push by hand).
 * Never a variable's value.
 */

import { v } from 'convex/values';
import { query } from './_generated/server';
import { DEPLOYED_COMMIT } from './lib/deployedCommit';
import { DEPLOYMENT_TIERS, deploymentTier, writesSharedData } from './lib/deployment';
import { literals } from './lib/validators';

export const current = query({
  args: {},
  returns: v.object({
    tier: v.union(literals(DEPLOYMENT_TIERS), v.null()),
    writesSharedData: v.boolean(),
    /** The commit the deploy workflow recorded in this code (`lib/deployedCommit`), or `null`. */
    commit: v.union(v.string(), v.null()),
  }),
  handler: async () => ({
    tier: deploymentTier(),
    writesSharedData: writesSharedData(),
    commit: DEPLOYED_COMMIT,
  }),
});
