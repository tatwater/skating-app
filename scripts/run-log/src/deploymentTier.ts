/**
 * **A `--prod` that really chooses production, and a run without it that never reaches production**
 * (B07-5's runbook, step 4.5).
 *
 * A loader's `--prod` used to lift its dev-first guard and nothing more: every call still went where
 * `packages/convex/.env.local` points, so "rebuild production" rebuilt dev. Now the flag is passed on
 * to every call ({@link callerFor}), and before any write the loader asks the deployment that answers
 * what it is (`deployment:current`, its stated tier) and refuses a mismatch ({@link tierRefusal}):
 * with `--prod`, anything but `production`; without it, `production`.
 */

import type { DeploymentTarget } from './deployment';
import type { ConvexCaller } from './runLogger';

/** What `deployment:current` answers, as far as this reads it. */
export interface CurrentDeployment {
  tier: 'production' | 'dev' | null;
}

/**
 * Every call through `call`, on production when `prod` is set (`convex run --prod`). The run logger
 * takes the same caller, so the run row lands where the work does.
 */
export function callerFor(
  call: <T>(
    fn: string,
    args: unknown,
    options?: { timeoutMs?: number; shielded?: boolean; prod?: boolean },
  ) => T,
  prod: boolean,
): ConvexCaller {
  return <T>(fn: string, args: unknown, options: { timeoutMs?: number; shielded?: boolean } = {}) =>
    call<T>(fn, args, prod ? { ...options, prod: true } : options);
}

/**
 * Why a run must stop, or `null`: with `--prod` the deployment that answered must say `production`;
 * without it, it must not.
 */
export function tierRefusal(prod: boolean, answered: CurrentDeployment | null): string | null {
  const tier = answered?.tier ?? null;
  if (prod) {
    return tier === 'production'
      ? null
      : `refusing: --prod was given, but the deployment that answered says its tier is ${tier ?? 'unset'}, not production`;
  }
  return tier === 'production'
    ? 'refusing: the deployment that answered is production; re-run with --prod if that is meant'
    : null;
}

/**
 * Asks the deployment `call` reaches what it is, and answers the refusal or `null`. A deployment
 * that can't answer is refused under `--prod` (it can't be confirmed as production) and let through
 * without it (the key's own dev-first guard still holds).
 */
export function confirmTier(call: ConvexCaller, prod: boolean): string | null {
  let answered: CurrentDeployment | null = null;
  try {
    answered = call<CurrentDeployment>('deployment:current', {});
  } catch {
    answered = null;
  }
  return tierRefusal(prod, answered);
}

/** The run row's label under `--prod`: the CLI's own production deployment, not `.env.local`'s. */
export function prodTarget(): DeploymentTarget {
  return { label: 'prod (convex run --prod)', isDev: false, isProd: true };
}
