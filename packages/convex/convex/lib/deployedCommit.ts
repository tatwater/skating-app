/**
 * **The commit this deployment's code came from** (B07 §4, D469), or `null`.
 *
 * It is `null` in the repository, and stays `null` on any push by hand. The deploy workflows write
 * the commit here on their runner only — `.github/scripts/deploy.mjs`, run by `convex deploy --cmd`
 * after the deployment has said who it is and before the CLI bundles — so the record lands with the
 * code it describes, in the same push, and needs no permission beyond the deploy's own.
 * `deployment.current` answers it, and each deploy measures its commit against it: never older,
 * never off main's line.
 *
 * The script replaces the one line below exactly, and refuses to deploy if it isn't there exactly
 * once; `packages/guards` `deployScript.test.ts` holds that the committed file still reads `null`.
 * Edit the line's shape only together with the script.
 */

export const DEPLOYED_COMMIT: string | null = null;
