/**
 * **The tier, as the web app reads it** (B07 §2.3, §5; D465): one small public query, so B07-3 can
 * draw dev's banner from what the backend says it is, never from the bundle's own idea of where it
 * runs. Open to anyone, signed in or not — the banner shows on signed-out pages too — and it answers
 * facts that are no secret: the deployment's tier (`null` when it has none it can trust:
 * `lib/deployment`'s refusals), whether it writes shared data, on dev when it last took production's
 * copy (the banner's "Last refreshed", B07-5), the commit its code was deployed from (the deploy
 * workflows measure against it: forward only, D469; `null` after a push by hand), and its own name,
 * read off its own host (a loader records which deployment it proved before its first write, D473;
 * `null` on a local backend). Never a variable's value.
 */

import { v } from 'convex/values';
import { query } from './_generated/server';
import { lastRefreshedAt } from './devRefresh';
import { DEPLOYED_COMMIT } from './lib/deployedCommit';
import { DEPLOYMENT_TIERS, deploymentName, deploymentTier, isProduction } from './lib/deployment';
import { literals } from './lib/validators';

export const current = query({
  args: {},
  returns: v.object({
    tier: v.union(literals(DEPLOYMENT_TIERS), v.null()),
    /**
     * Whether this deployment writes the shared data: production alone since the cutover, so the
     * tier's `production` (`lib/deployment`'s `isProduction`). Kept for the loaders that read it
     * (the aerial's imagery check, D474; `@skating/run-log`'s `openDeployment`).
     */
    writesSharedData: v.boolean(),
    /** When dev last took production's copy (`devRefresh`, B07-5): `null` never, and off dev. */
    lastRefreshedAt: v.union(v.number(), v.null()),
    /** The commit the deploy workflow recorded in this code (`lib/deployedCommit`), or `null`. */
    commit: v.union(v.string(), v.null()),
    /** This deployment's own name (`agile-bee-397`), or `null` off Convex's cloud (D473). */
    name: v.union(v.string(), v.null()),
  }),
  handler: async (ctx) => ({
    tier: deploymentTier(),
    writesSharedData: isProduction(),
    lastRefreshedAt: await lastRefreshedAt(ctx),
    commit: DEPLOYED_COMMIT,
    name: deploymentName(),
  }),
});
