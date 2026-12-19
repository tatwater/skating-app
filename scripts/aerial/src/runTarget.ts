/**
 * **Where a stage's run rows may go** (B05 §2.6, §3.1) — the one rule every stage CLI and
 * `run-aerial.sh` apply before they write anything. The target is the deployment `convex run`
 * reaches, asked what it is first ({@link confirmedTarget}, B07-5): it must state its tier, and a
 * build's must say `dev`; the aerial has no `--prod`.
 *
 * - **a pilot** (`--pilot`) writes its rows to a throwaway local backend only — a `local:` or
 *   `anonymous:` deployment (`convex dev --local`) — never dev, never prod, never a deploy key whose
 *   target can't be known (G-8 a);
 * - **a build** writes them to dev only (the founder, F-4 a: dev only; prod has never been
 *   initialized), and an unknown target is refused rather than guessed, as `resolveDeployment`'s
 *   dev-first guard does.
 *
 * A dry run writes no row and needs no target; the callers skip this check for one.
 */

import {
  type ConvexCaller,
  type ConvexRunner,
  type DeploymentSelection,
  type resolveDeployment,
  resolveTarget,
} from '@skating/run-log';
import { StageRefusal } from './refusals';

/** Where `convex run` will write (run-log exports the resolver, not its type). */
export type DeploymentTarget = ReturnType<typeof resolveDeployment>;

/** A refusal of the run rows' target: nothing has been written. */
export class RunTargetRefusal extends StageRefusal {
  override name = 'RunTargetRefusal';
}

/** Is this a throwaway local backend (`convex dev --local`, or an anonymous one)? */
export function isLocalTarget(target: Pick<DeploymentTarget, 'label'>): boolean {
  return /^(local|anonymous):/.test(target.label);
}

const describe = (target: DeploymentTarget): string =>
  target.isProd ? 'prod' : target.isDev ? 'dev' : JSON.stringify(target.label);

/** A target asked what it is, and the caller every row call goes through: pinned to it (D473). */
export interface ConfirmedTarget {
  target: DeploymentTarget;
  call: ConvexCaller;
}

/** The caller of a target that names production: it is refused before any row, so never called. */
const neverCalled: ConvexCaller = () => {
  throw new RunTargetRefusal(
    'target.prod',
    'the summer aerial is built for dev only; this one targets prod',
  );
};

/**
 * **The deployment `convex run` reaches, asked what it is** (`deployment:current`), as a target for
 * {@link checkRunTarget}: refused (`target.unconfirmed`) when it can't be asked or states no tier,
 * and as production (`target.prod`) when it names or says production. Its label stays the one its
 * key or `.env.local` gives, so a pilot's local backend is still known by its `local:` label — and
 * must state `DEPLOYMENT_TIER=dev` like any other (set on that backend). Every row call the stage
 * makes after goes through the answer's `call`, pinned to the choice the proof was made on (no
 * `--prod`: the aerial has none), so its rows land where this looked whatever `.env.local` says
 * later.
 */
export function confirmedOpen(
  run: ConvexRunner,
  select?: (world: { env?: Readonly<Record<string, string | undefined>> }) => DeploymentSelection,
): ConfirmedTarget {
  const result = resolveTarget(run, false, select === undefined ? {} : { select });
  if (!result.ok) {
    // A choice that names production is refused before any call; `checkRunTarget` says which way.
    if (result.chosen?.isProd === true) return { target: result.chosen, call: neverCalled };
    if (/is production;/.test(result.why)) {
      throw new RunTargetRefusal(
        'target.prod',
        'the summer aerial is built for dev only; the deployment that answered says it is production',
      );
    }
    throw new RunTargetRefusal('target.unconfirmed', result.why.replace(/^refusing: /, ''));
  }
  // A build still needs dev by name as well as by answer: a local backend that states dev stays a
  // local backend (a pilot's), never a build's target.
  const { label, isDev, isProd } = result.opened.chosen;
  return {
    target: { label, isDev: isDev && result.opened.tier === 'dev', isProd },
    call: result.opened.call,
  };
}

/** {@link confirmedOpen}'s target alone. */
export function confirmedTarget(
  run: ConvexRunner,
  select?: (world: { env?: Readonly<Record<string, string | undefined>> }) => DeploymentSelection,
): DeploymentTarget {
  return confirmedOpen(run, select).target;
}

/** Refuse a target this run's rows may not reach (see the file's comment). */
export function checkRunTarget(pilot: string | null, target: DeploymentTarget): void {
  if (pilot !== null) {
    if (!isLocalTarget(target)) {
      throw new RunTargetRefusal(
        'target.pilotNotLocal',
        `a pilot writes its run rows to a local deployment only; this one targets ${describe(target)}`,
      );
    }
    return;
  }
  if (target.isProd) {
    throw new RunTargetRefusal(
      'target.prod',
      'the summer aerial is built for dev only; this one targets prod',
    );
  }
  if (!target.isDev) {
    throw new RunTargetRefusal(
      'target.notDev',
      `a build writes its run rows to dev only; this one targets ${describe(target)}`,
    );
  }
}
