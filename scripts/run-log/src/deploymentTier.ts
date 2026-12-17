/**
 * **Which deployment a script reaches, chosen once and proven before it writes** (B07-5).
 *
 * A loader's `--prod` used to lift its dev-first guard and nothing more: every call still went where
 * `packages/convex/.env.local` points, so "load production" loaded dev. Every script that reaches a
 * deployment now opens it here, once, with {@link openTarget}:
 *
 * - **the flag is passed on to every call** ({@link callerFor}): with `--prod`, `convex run --prod`,
 *   the project's production deployment; without it, wherever the key or `.env.local` points. The
 *   run logger takes the same caller, so the run row lands where the work does;
 * - **the deployment that answers says what it is** (`deployment:current`, its `DEPLOYMENT_TIER`)
 *   before the first write, and a dry run that reads asks too. With `--prod` it must say
 *   `production`; without it, `dev`. A deployment that states no tier, or can't be asked, is refused,
 *   and the message says what to set ({@link tierRefusal});
 * - **a campaign's passes keep the campaign's target.** A shell campaign confirms once
 *   (`run-log confirm-target`) and exports the tier it proved as `RUN_TARGET_TIER`; a pass that
 *   reaches another tier is refused. The variable is set only in the campaign's own environment, so
 *   it never outlives the campaign in an operator's shell, and it can only refuse, never choose.
 *
 * What a deployment's tier means (only an exact `production` is production; a value its own host
 * contradicts is no tier) is the server's rule, `packages/convex/convex/lib/deployment.ts`.
 */

import type { DeploymentTarget } from './deployment';
import type { RunAs } from './runAs';
import type { ConvexCaller } from './runLogger';

import process from 'node:process';
import { resolveDeployment } from './deployment';

/** The tiers a deployment states. */
export type DeploymentTier = 'production' | 'dev';

/** What `deployment:current` answers, as far as this reads it. */
export interface CurrentDeployment {
  tier: DeploymentTier | null;
}

/** The options a call takes: `convexRun`'s own. */
export interface CallOptions {
  runAs?: RunAs;
  timeoutMs?: number;
  shielded?: boolean;
  maxBufferBytes?: number;
}

/** A `convexRun`-shaped function: the real one, or a test's stand-in. */
export type ConvexRunner = <T>(
  fn: string,
  args: unknown,
  options?: CallOptions & { prod?: boolean },
) => T;

/** The variable a shell campaign passes its proven tier down in; see the file's comment. */
export const TARGET_TIER_VARIABLE = 'RUN_TARGET_TIER';

/** The command that sets a deployment's tier, for the refusal that needs it. */
const SET_TIER = (tier: DeploymentTier) =>
  `pnpm --filter @skating/convex exec convex env set DEPLOYMENT_TIER ${tier}${tier === 'production' ? ' --prod' : ''}`;

/**
 * Every call through `call`, on production when `prod` is set (`convex run --prod`). The run logger
 * takes the same caller, so the run row lands where the work does.
 */
export function callerFor(call: ConvexRunner, prod: boolean): ConvexCaller {
  return <T>(fn: string, args: unknown, options?: CallOptions) => {
    if (prod) return call<T>(fn, args, { ...options, prod: true });
    // Without `--prod`, exactly the call it was handed: nothing added.
    return options === undefined ? call<T>(fn, args) : call<T>(fn, args, options);
  };
}

/** What asking `deployment:current` came to: its answer, or why there was none. */
export type Asked = { answered: CurrentDeployment } | { unanswered: string };

/**
 * Why a run must stop, or `null`. With `--prod` the deployment that answered must say `production`;
 * without it, `dev`. No tier, or no answer, is refused either way: a deployment that can't say what
 * it is can't be written to on a guess.
 */
export function tierRefusal(prod: boolean, asked: Asked): string | null {
  const wanted: DeploymentTier = prod ? 'production' : 'dev';
  if ('unanswered' in asked) {
    return (
      `refusing: the deployment didn't answer deployment:current (${asked.unanswered}), so it can't be ` +
      `confirmed as ${wanted}. If it runs code from before that query, push main to it first ` +
      `(${prod ? 'the Deploy production workflow' : 'on dev: pnpm convex-dev --once'}), then run this again`
    );
  }
  const tier = asked.answered.tier ?? null;
  if (tier === null) {
    return (
      `refusing: the deployment that answered states no tier (DEPLOYMENT_TIER is unset, misspelled, ` +
      `or contradicted by its own host), so it can't be confirmed as ${wanted}. Set it on that ` +
      `deployment (${SET_TIER(wanted)}), then run this again`
    );
  }
  if (tier === wanted) return null;
  return prod
    ? 'refusing: --prod was given, but the deployment that answered says it is dev. A ' +
        'CONVEX_DEPLOY_KEY in the shell or in packages/convex/.env.local outranks --prod: take it out'
    : 'refusing: the deployment that answered is production; re-run with --prod if that is meant';
}

/** Asks the deployment `call` reaches what it is: never throws. */
export function askTier(call: ConvexCaller): Asked {
  try {
    const answered = call<CurrentDeployment | null | undefined>('deployment:current', {});
    if (answered === null || answered === undefined || typeof answered !== 'object') {
      return { unanswered: 'it answered nothing' };
    }
    return { answered };
  } catch (error) {
    const said = error instanceof Error ? error.message : String(error);
    const line = said.split('\n').find((l) => l.trim() !== '') ?? 'no reason given';
    return { unanswered: line.length > 160 ? `${line.slice(0, 157)}...` : line };
  }
}

/**
 * Asks the deployment `call` reaches what it is, and answers the refusal or `null`. For a caller that
 * holds its own caller; a script opens its target with {@link openTarget}.
 */
export function confirmTier(call: ConvexCaller, prod: boolean): string | null {
  return tierRefusal(prod, askTier(call));
}

/** The run row's label under `--prod`: the CLI's own production deployment, not `.env.local`'s. */
export function prodTarget(): DeploymentTarget {
  return { label: 'prod (convex run --prod)', isDev: false, isProd: true };
}

/** A deployment opened and proven: every call through `call` reaches it. */
export interface OpenedTarget {
  prod: boolean;
  tier: DeploymentTier;
  /** For the run row: its label, and the tier the deployment itself stated. */
  target: DeploymentTarget;
  call: ConvexCaller;
}

/** What {@link resolveTarget} reads from the world; each defaults to the real one. */
export interface TargetWorld {
  env?: Readonly<Record<string, string | undefined>>;
  resolve?: () => DeploymentTarget;
}

/**
 * Opens the deployment `--prod` (or its absence) chooses and proves it, or answers why not. Never
 * exits: a caller with its own way to refuse (the aerial stages) uses this; a script uses
 * {@link openTarget}.
 */
export function resolveTarget(
  run: ConvexRunner,
  prod: boolean,
  world: TargetWorld = {},
): { ok: true; opened: OpenedTarget } | { ok: false; why: string } {
  const env = world.env ?? process.env;
  const named = prod ? prodTarget() : (world.resolve ?? resolveDeployment)();
  if (!prod && named.isProd) {
    return {
      ok: false,
      why: `refusing: ${named.label} names production; re-run with --prod if that is meant`,
    };
  }
  const call = callerFor(run, prod);
  const asked = askTier(call);
  const refusal = tierRefusal(prod, asked);
  if (refusal !== null || !('answered' in asked) || asked.answered.tier === null) {
    return { ok: false, why: refusal ?? 'refusing: no tier' };
  }
  const tier = asked.answered.tier;
  const campaign = env[TARGET_TIER_VARIABLE];
  if (campaign !== undefined && campaign !== '' && campaign !== tier) {
    return {
      ok: false,
      why: `refusing: this campaign confirmed ${campaign} (${TARGET_TIER_VARIABLE}), but this pass reached ${tier}; nothing was written`,
    };
  }
  return {
    ok: true,
    opened: {
      prod,
      tier,
      target: { label: named.label, isDev: tier === 'dev', isProd: tier === 'production' },
      call,
    },
  };
}

/** Where {@link openTarget} speaks and stops; each defaults to the real one. */
export interface OpenWorld extends TargetWorld {
  say?: (line: string) => void;
  exit?: (code: number) => never;
}

/**
 * **The one way a script reaches a deployment.** Opens the deployment `--prod` chooses, asks it
 * what it is before anything else is called, and says so on stderr (`[tag] the deployment that
 * answered says it is dev (dev:agile-bee-397)`); on a refusal it says why and exits 1, before any
 * write. Every call after it goes through the answer's `call`, so a retry or a resumed page reaches
 * the same deployment.
 */
export function openTarget(
  run: ConvexRunner,
  options: { prod: boolean; tag: string },
  world: OpenWorld = {},
): OpenedTarget {
  const opened = tryOpenTarget(run, options, world);
  if (opened === null) return (world.exit ?? ((code: number) => process.exit(code)))(1);
  return opened;
}

/**
 * {@link openTarget} for a function that answers its exit status rather than exiting: it says the
 * same, and answers `null` on a refusal (the caller returns 1).
 */
export function tryOpenTarget(
  run: ConvexRunner,
  { prod, tag }: { prod: boolean; tag: string },
  world: TargetWorld & { say?: (line: string) => void } = {},
): OpenedTarget | null {
  const say = world.say ?? ((line: string) => process.stderr.write(`${line}\n`));
  const result = resolveTarget(run, prod, world);
  if (!result.ok) {
    say(`[${tag}] ${result.why}.`);
    return null;
  }
  const { opened } = result;
  say(`[${tag}] the deployment that answered says it is ${opened.tier} (${opened.target.label}).`);
  return opened;
}
