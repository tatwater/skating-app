/**
 * **Which deployment a script reaches, chosen once, proven before it writes, and held** (B07-6,
 * D473).
 *
 * A loader's `--prod` used to lift its dev-first guard and nothing more: every call still went where
 * `packages/convex/.env.local` points, so "load production" loaded dev. Every script that reaches a
 * deployment now opens it here, once, with {@link openTarget}:
 *
 * - **the flag is passed on to every call** ({@link callerFor}): with `--prod`, `convex run --prod`,
 *   the project's production deployment; without it, wherever the key or `.env.local` points. The
 *   run logger takes the same caller, so the run row lands where the work does;
 * - **the choice is frozen at open.** The five variables the CLI chooses a deployment by are read
 *   once, the CLI's way (`deployment.ts`'s `selectDeployment`), and every call, the proof's first,
 *   runs with exactly those in its environment, an empty one for each it didn't have. The CLI reads
 *   its environment ahead of `.env.local` and `.env` for each name, and an empty value keeps a file's
 *   out, so a `.env.local` rewritten mid-run can't move a later call: a retry, a later page and the
 *   run row's close reach the deployment the proof reached;
 * - **the deployment that answers says what it is and who** (`deployment:current`: its
 *   `DEPLOYMENT_TIER`, and its own name off its own host) before the first write, and a dry run that
 *   reads asks too. With `--prod` it must say `production`; without it, `dev`. A deployment that
 *   states no tier, or can't be asked, is refused, and the message says what is wrong and the route
 *   that fixes it ({@link tierRefusal}). A name it gives is recorded on the run row and must agree
 *   with any the selection names; one that gives none (a backend older than the name, a local one)
 *   is judged by its tier alone, and the open line says its name is unknown;
 * - **a campaign's passes keep the campaign's target.** A shell campaign confirms once
 *   (`run-log confirm-target`) and exports the tier and name it proved as `RUN_TARGET_TIER` and
 *   `RUN_TARGET_NAME`; a pass that reaches another is refused. The variables are set only in the
 *   campaign's own environment, so they never outlive the campaign in an operator's shell, and they
 *   can only refuse, never choose;
 * - **no call runs as a person on production** ({@link OPERATOR_ON_PRODUCTION}): `--identity` on
 *   production has never been verified, so a run that would make one is refused before its first
 *   call, and a call that carries one under `--prod` throws.
 *
 * What a deployment's tier means (only an exact `production` is production; a value its own host
 * contradicts is no tier) is the server's rule, `packages/convex/convex/lib/deployment.ts`.
 */

import type { DeploymentSelection, DeploymentTarget, SelectionWorld } from './deployment';
import type { RunAs } from './runAs';
import type { ConvexCaller } from './runLogger';

import process from 'node:process';
import { labeledName, selectDeployment } from './deployment';

/** The tiers a deployment states. */
export type DeploymentTier = 'production' | 'dev';

/** What `deployment:current` answers, as far as this reads it. */
export interface CurrentDeployment {
  tier: DeploymentTier | null;
  /** Its own name (`agile-bee-397`); absent from a backend older than the field, `null` off the cloud. */
  name?: string | null;
  /** Whether it writes the shared data (`lib/deployment`'s `writesSharedData`); absent when older. */
  writesSharedData?: boolean;
}

/** The options a call takes: `convexRun`'s own. */
export interface CallOptions {
  runAs?: RunAs;
  timeoutMs?: number;
  shielded?: boolean;
  maxBufferBytes?: number;
  /** Variables the call's CLI is given over this process's own: the frozen choice of deployment. */
  env?: Readonly<Record<string, string>>;
}

/** A `convexRun`-shaped function: the real one, or a test's stand-in. */
export type ConvexRunner = <T>(
  fn: string,
  args: unknown,
  options?: CallOptions & { prod?: boolean },
) => T;

/** The variable a shell campaign passes its proven tier down in; see the file's comment. */
export const TARGET_TIER_VARIABLE = 'RUN_TARGET_TIER';

/** The variable a shell campaign passes its proven deployment's name down in. */
export const TARGET_NAME_VARIABLE = 'RUN_TARGET_NAME';

/** A deployment's own name, as Convex's cloud gives one. */
const DEPLOYMENT_NAME = /^[a-z]+(?:-[a-z]+)*-[0-9]+$/;

/**
 * **This project's two cloud deployments**, as `packages/convex/convex/lib/deployment.ts` names them
 * (`PROD_DEPLOYMENT`, `DEV_DEPLOYMENT`; `packages/guards`' `deploymentNames.test.ts` holds the copies
 * equal: run-log doesn't depend on the backend). `--prod` opens only production by this name.
 */
export const PRODUCTION_DEPLOYMENT_NAME = 'diligent-guanaco-965';
export const DEV_DEPLOYMENT_NAME = 'agile-bee-397';

/**
 * **Why a call as a person is refused on production**: `convex run --identity` has only ever been
 * run on dev, and what production's auth makes of an identity a script supplies hasn't been checked.
 */
export const OPERATOR_ON_PRODUCTION =
  'refusing: this run makes calls as you (--identity), and running as an operator on production has not been verified yet. Nothing was called. Run it on dev, or make the change in the console on production';

/** Where production's variables are set: never `convex env set … --prod`. */
const PRODUCTION_VARIABLES = `on production with \`pnpm --filter @skating/deployment-data set-variables -- --tier production --deployment ${PRODUCTION_DEPLOYMENT_NAME} --set DEPLOYMENT_TIER\` or on its dashboard (docs/deployment-and-release.md, the cutover)`;

/** Where dev's (and a local or rehearsal backend's) tier is set. */
const DEV_VARIABLES = `on dev with \`pnpm --filter @skating/deployment-data set-variables -- --tier dev --deployment ${DEV_DEPLOYMENT_NAME} --set DEPLOYMENT_TIER\` or on its dashboard; on a local or rehearsal backend, set DEPLOYMENT_TIER=dev on that backend`;

/** How a deployment gets main's code: never a hand deploy to production, never one mid-campaign. */
const PRODUCTION_CODE =
  'production gets it only from the Deploy production workflow (docs/deployment-and-release.md)';
const DEV_CODE =
  'dev gets it from the Deploy dev workflow, or by the hand deploy CLAUDE.md allows, never while a campaign runs';

/**
 * **The route that gives a deployment main's code**, for a loader's own refusal that finds a
 * deployment behind its source: production's only workflow, or dev's (never a hand deploy
 * mid-campaign). One wording, so no loader names a route of its own.
 */
export function mainCodeRoute(prod: boolean): string {
  return prod ? PRODUCTION_CODE : DEV_CODE;
}

/**
 * Every call through `call`, on production when `prod` is set (`convex run --prod`), and with `env`
 * (the frozen choice of deployment) in its environment when given. The run logger takes the same
 * caller, so the run row lands where the work does. A call as a person is refused under `--prod`
 * ({@link OPERATOR_ON_PRODUCTION}), before it is made.
 */
export function callerFor(
  call: ConvexRunner,
  prod: boolean,
  env?: Readonly<Record<string, string>>,
): ConvexCaller {
  return <T>(fn: string, args: unknown, options?: CallOptions) => {
    if (prod && options?.runAs !== undefined) throw new Error(OPERATOR_ON_PRODUCTION);
    const pinned = env === undefined ? options : { ...options, env };
    if (prod) return call<T>(fn, args, { ...pinned, prod: true });
    // Without `--prod`, exactly the call it was handed (and the pin): nothing else added.
    return pinned === undefined ? call<T>(fn, args) : call<T>(fn, args, pinned);
  };
}

/** What asking `deployment:current` came to: its answer, or why there was none. */
export type Asked = { answered: CurrentDeployment } | { unanswered: string };

/**
 * **The CLI's own word that no deployment is chosen** (Convex CLI 1.50, `cli/lib/api.js`: *No
 * CONVEX_DEPLOYMENT set, run `npx convex dev` to configure a Convex project*), matched loosely so a
 * reworded line still reads as one.
 */
const NO_DEPLOYMENT_CHOSEN = /\bno\s+CONVEX_DEPLOYMENT\b/i;

/**
 * Why a run must stop, or `null`. With `--prod` the deployment that answered must say `production`;
 * without it, `dev`. No tier, or no answer, is refused either way: a deployment that can't say what
 * it is can't be written to on a guess; a checkout that chooses no deployment is told so, not that a
 * deployment needs newer code. Each refusal says what is wrong and the route that fixes it
 * in this repository: production's variables and code only through the cutover's tools and the
 * Deploy production workflow, dev's never by a hand deploy mid-campaign.
 */
export function tierRefusal(prod: boolean, asked: Asked): string | null {
  const wanted: DeploymentTier = prod ? 'production' : 'dev';
  if ('unanswered' in asked && NO_DEPLOYMENT_CHOSEN.test(asked.unanswered)) {
    // No deployment was reached at all, so none needs newer code: this checkout names none.
    return (
      `refusing: no deployment is chosen: the Convex CLI found no CONVEX_DEPLOYMENT in the shell or ` +
      `in packages/convex/.env.local, so nothing was asked or written. Name dev there ` +
      `(CONVEX_DEPLOYMENT, docs/deployment-and-release.md's Convex section; dev is ` +
      `${DEV_DEPLOYMENT_NAME}), or run this from a checkout that has one` +
      `${prod ? ' (--prod finds production through the project it names)' : ''}. Not by \`convex dev\`, ` +
      "which the CLI suggests: it pushes this checkout's code. Then run this again"
    );
  }
  if ('unanswered' in asked) {
    return (
      `refusing: the deployment didn't answer deployment:current (${asked.unanswered}), so it can't be ` +
      `confirmed as ${wanted}. If it runs code from before that query, it needs main's: ` +
      `${prod ? PRODUCTION_CODE : DEV_CODE}. Then run this again`
    );
  }
  const tier = asked.answered.tier ?? null;
  if (tier === null) {
    return (
      `refusing: the deployment that answered states no tier (DEPLOYMENT_TIER is unset, misspelled, ` +
      `or contradicted by its own host), so it can't be confirmed as ${wanted}. Set it ` +
      `${prod ? PRODUCTION_VARIABLES : DEV_VARIABLES}, then run this again`
    );
  }
  if (tier === wanted) return null;
  return prod
    ? 'refusing: --prod was given, but the deployment that answered says it is dev. A ' +
        'CONVEX_DEPLOY_KEY or CONVEX_DEPLOYMENT_TOKEN in the shell or in packages/convex/.env.local ' +
        'outranks --prod: take it out until this command has finished (docs/deployment-and-release.md, ' +
        'the check before step 4.5)'
    : 'refusing: the deployment that answered is production; re-run with --prod if that is meant';
}

/**
 * Asks the deployment `call` reaches what it is: never throws. `timeoutMs` bounds the question
 * (the call's default, ten minutes, when absent); a stalled answer is no answer.
 */
export function askTier(call: ConvexCaller, timeoutMs?: number): Asked {
  try {
    const answered = call<CurrentDeployment | null | undefined>(
      'deployment:current',
      {},
      ...(timeoutMs === undefined ? [] : [{ timeoutMs }]),
    );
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

/** The name an answer gives, when it is one a deployment could have; anything else is none. */
export function answeredName(answered: CurrentDeployment): string | null {
  const name = answered.name;
  return typeof name === 'string' && DEPLOYMENT_NAME.test(name) ? name : null;
}

/** A deployment opened and proven: every call through `call` reaches it. */
export interface OpenedTarget {
  prod: boolean;
  tier: DeploymentTier;
  /** The deployment's own name, as it answered it; `null` when it gave none (judged by tier). */
  name: string | null;
  /**
   * Whether the deployment that answered writes the shared data (dev until the cutover's handover,
   * production after); `null` when its answer didn't say (code older than the field). A script that
   * writes shared outputs of its own (the aerial's imagery) reads it; the tier alone can't tell
   * dev before the handover from dev after.
   */
  writesSharedData: boolean | null;
  /** For the run row: its label, and the tier the deployment itself stated. */
  target: DeploymentTarget;
  /** What the choice of deployment named, before it answered: its key's or `.env.local`'s label. */
  chosen: DeploymentTarget;
  call: ConvexCaller;
}

/** What {@link resolveTarget} reads from the world; each defaults to the real one. */
export interface TargetWorld {
  env?: Readonly<Record<string, string | undefined>>;
  /** The deployment the CLI would choose now, and the variables it chooses by. */
  select?: (world: SelectionWorld) => DeploymentSelection;
  /** This run makes calls as a person (`--identity`): refused on production before any call. */
  asOperator?: boolean;
  /**
   * How long the proof may take. A bookkeeping caller (the campaign row, a receipt) gives it its
   * own one-beat bound (`RUN_LOG_CALL_TIMEOUT_MS`), so the proof never outlasts the limit a shell
   * holds the whole verb to; a loader leaves it at the call's default.
   */
  proofTimeoutMs?: number;
}

/** How the open line and a refusal name an answered deployment. */
export function describeAnswer(tier: DeploymentTier, name: string | null): string {
  return name === null
    ? `${tier} (its name is unknown: an older or local backend, judged by its tier alone)`
    : `${tier} (${name})`;
}

/**
 * **Why a target was refused**, typed, so a caller tells the cases apart without reading the words:
 * a call as a person under `--prod` (`operator`); a choice that names production without `--prod`
 * (`namesProduction`); no answer to `deployment:current` (`unanswered`); an answer with no tier
 * (`noTier`); the other tier than the one asked for (`wrongTier`, with the tier that answered); a
 * name that disagrees with the choice, or isn't this project's production under `--prod`, or none
 * where the choice named this project's dev (`name`); a campaign's held tier or name not met
 * (`campaign`).
 */
export type TargetRefusalReason =
  | { kind: 'operator' }
  | { kind: 'namesProduction' }
  | { kind: 'unanswered' }
  | { kind: 'noTier' }
  | { kind: 'wrongTier'; answered: DeploymentTier }
  | { kind: 'name' }
  | { kind: 'campaign' };

/** {@link resolveTarget}'s answer: the opened target, or why not, in words and by kind. */
export type ResolvedTarget =
  | { ok: true; opened: OpenedTarget }
  | { ok: false; why: string; reason: TargetRefusalReason; chosen?: DeploymentTarget };

/**
 * Opens the deployment `--prod` (or its absence) chooses and proves it, or answers why not. Never
 * exits: a caller with its own way to refuse (the aerial stages) uses this; a script uses
 * {@link openTarget}.
 */
export function resolveTarget(
  run: ConvexRunner,
  prod: boolean,
  world: TargetWorld = {},
): ResolvedTarget {
  if (prod && world.asOperator === true) {
    return { ok: false, why: OPERATOR_ON_PRODUCTION, reason: { kind: 'operator' } };
  }
  const env = world.env ?? process.env;
  const selection = (world.select ?? selectDeployment)({ env });
  const chosen: DeploymentTarget = {
    label: selection.label,
    isDev: selection.isDev,
    isProd: selection.isProd,
  };
  const refused = (why: string, reason: TargetRefusalReason) => ({
    ok: false as const,
    why,
    reason,
    chosen,
  });
  if (!prod && selection.isProd) {
    return refused(
      `refusing: ${selection.label} names production; re-run with --prod if that is meant`,
      { kind: 'namesProduction' },
    );
  }
  const call = callerFor(run, prod, selection.env);
  const asked = askTier(call, world.proofTimeoutMs);
  const refusal = tierRefusal(prod, asked);
  if (refusal !== null || !('answered' in asked) || asked.answered.tier === null) {
    const reason: TargetRefusalReason =
      'unanswered' in asked
        ? { kind: 'unanswered' }
        : asked.answered.tier === null || asked.answered.tier === undefined
          ? { kind: 'noTier' }
          : { kind: 'wrongTier', answered: asked.answered.tier };
    return refused(refusal ?? 'refusing: no tier', reason);
  }
  const tier = asked.answered.tier;
  const name = answeredName(asked.answered);
  // The name the choice was made by, where it is the one the CLI reaches: under `--prod` only a
  // choice that names production (a `CONVEX_DEPLOYMENT` naming dev reaches its project's production).
  const labeled = !prod || selection.isProd ? labeledName(selection.label) : null;
  if (name !== null && labeled !== null && labeled !== name) {
    return refused(
      `refusing: ${selection.label} names ${labeled}, but ${name} answered; nothing was written`,
      { kind: 'name' },
    );
  }
  // `--prod` reaches this project's production only, by its name: a `.env.local` or key naming
  // another project would otherwise reach that project's production, and a production too old to
  // give its name can't be told from one.
  if (prod && name !== PRODUCTION_DEPLOYMENT_NAME) {
    return refused(
      name === null
        ? `refusing: --prod was given and the deployment that answered says it is production, but it gives no name, so it can't be confirmed as this project's production (${PRODUCTION_DEPLOYMENT_NAME}). It needs main's code: ${PRODUCTION_CODE}. Then run this again; nothing was written`
        : `refusing: --prod was given, but the production that answered is ${name}, not this project's (${PRODUCTION_DEPLOYMENT_NAME}): the key or packages/convex/.env.local names another project; nothing was written`,
      { kind: 'name' },
    );
  }
  // A choice that names this project's dev must reach it by name too (a different name is refused
  // above): a local or rehearsal backend, named otherwise, is still judged by its tier.
  if (!prod && labeled === DEV_DEPLOYMENT_NAME && name === null) {
    return refused(
      `refusing: ${selection.label} names this project's dev, but the deployment that answered gives no name, so it can't be confirmed as it. It needs main's code: ${DEV_CODE}. Then run this again; nothing was written`,
      { kind: 'name' },
    );
  }
  const campaignTier = env[TARGET_TIER_VARIABLE];
  if (campaignTier !== undefined && campaignTier !== '' && campaignTier !== tier) {
    return refused(
      `refusing: this campaign confirmed ${campaignTier} (${TARGET_TIER_VARIABLE}), but this pass reached ${tier}; nothing was written`,
      { kind: 'campaign' },
    );
  }
  const campaignName = env[TARGET_NAME_VARIABLE];
  if (campaignName !== undefined && campaignName !== '' && campaignName !== name) {
    return refused(
      `refusing: this campaign confirmed ${campaignName} (${TARGET_NAME_VARIABLE}), but this pass reached ${name ?? 'a deployment that gives no name'}; nothing was written`,
      { kind: 'campaign' },
    );
  }
  // The run row names the deployment by the name it answered, in the CLI's own form; one that gave
  // none keeps the label its choice was made by.
  const prefix = tier === 'production' ? 'prod' : 'dev';
  const label = name !== null ? `${prefix}:${name}` : selection.label;
  return {
    ok: true,
    opened: {
      prod,
      tier,
      name,
      writesSharedData:
        typeof asked.answered.writesSharedData === 'boolean'
          ? asked.answered.writesSharedData
          : null,
      target: { label, isDev: tier === 'dev', isProd: tier === 'production' },
      chosen,
      call,
    },
  };
}

/** Where {@link openTarget} speaks and stops; each defaults to the real one. */
export interface OpenWorld extends TargetWorld {
  say?: (line: string) => void;
  exit?: (code: number) => never;
}

/** The options a script opens its target with. */
export interface OpenOptions {
  prod: boolean;
  tag: string;
  /** The run will make calls as a person (`--identity`): refused with `--prod`, before any call. */
  asOperator?: boolean;
}

/**
 * **The one way a script reaches a deployment.** Opens the deployment `--prod` chooses, asks it
 * what it is before anything else is called, and says so on stderr (`[tag] the deployment that
 * answered says it is dev (agile-bee-397).`); on a refusal it says why and exits 1, before any
 * write. Every call after it goes through the answer's `call`, pinned to the same choice of
 * deployment, so a retry or a resumed page reaches the same deployment.
 */
export function openTarget(
  run: ConvexRunner,
  options: OpenOptions,
  world: OpenWorld = {},
): OpenedTarget {
  const opened = tryOpenTarget(run, options, world);
  if (opened === null) return (world.exit ?? ((code: number) => process.exit(code)))(1);
  return opened;
}

/**
 * {@link openTarget} for a function that answers its exit status rather than exiting: it says the
 * same, and answers `null` on a refusal (the caller returns non-zero).
 */
export function tryOpenTarget(
  run: ConvexRunner,
  { prod, tag, asOperator }: OpenOptions,
  world: TargetWorld & { say?: (line: string) => void } = {},
): OpenedTarget | null {
  const say = world.say ?? ((line: string) => process.stderr.write(`${line}\n`));
  const result = resolveTarget(run, prod, {
    ...world,
    ...(asOperator !== undefined && { asOperator }),
  });
  if (!result.ok) {
    say(`[${tag}] ${result.why}.`);
    return null;
  }
  const { opened } = result;
  say(
    `[${tag}] the deployment that answered says it is ${describeAnswer(opened.tier, opened.name)}.`,
  );
  return opened;
}
