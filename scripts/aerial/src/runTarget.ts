/**
 * **Where a stage's run rows may go** (B05 §2.6, §3.1) — the one rule every stage CLI and
 * `run-aerial.sh` apply before they write anything. The target is the deployment `convex run`
 * reaches, asked what it is first ({@link confirmedOpen}, B07-5) and pinned from then on (D473): it
 * must state its tier and name, a build without `--prod` must say `dev`, and one with it
 * `production`.
 *
 * - **a pilot** (`--pilot`) writes its rows to a throwaway local backend only — a `local:` or
 *   `anonymous:` deployment (`convex dev --local`) — never dev, never prod, never a deploy key whose
 *   target can't be known (G-8 a); it never takes `--prod` (`args.pilotProd`);
 * - **a build** writes them to dev without `--prod`, and to production with it. The founder's F-4 a
 *   ("dev only": production had never been initialized) is superseded by his ruling of 2026-12-18:
 *   after the cutover a build records on production when given `--prod`, proven and pinned like
 *   every other loader. An unknown target is refused rather than guessed.
 *
 * A dry run writes no row and needs no target; the callers skip this check for one.
 */

import {
  type ConvexCaller,
  type ConvexRunner,
  type DeploymentSelection,
  type resolveDeployment,
  resolveTarget,
  type TargetRefusalReason,
} from '@skating/run-log';
import { StageRefusal } from './refusals';

/**
 * Where `convex run` will write (run-log exports the resolver, not its type), and, once the
 * deployment has answered, whether it writes the shared data: `true` or `false` as it said, `null`
 * when its answer didn't say (code older than the field), absent when it was never asked (a label
 * refused before any call). `preflight.ts`' `checkedTarget` reads it for a build's imagery.
 */
export type DeploymentTarget = ReturnType<typeof resolveDeployment> & {
  writesSharedData?: boolean | null;
};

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

/** The words for production answering a build that wasn't given `--prod`. */
const PROD_WITHOUT_FLAG =
  'the deployment that answered says it is production; a build records there only with --prod';

/** The caller of a target that names production without `--prod`: refused before any row. */
const neverCalled: ConvexCaller = () => {
  throw new RunTargetRefusal('target.prod', PROD_WITHOUT_FLAG);
};

/**
 * Which refusal a run-log refusal is, by its typed reason (never by its words): the other tier than
 * the one asked for is `target.prod` (production, without `--prod`) or `target.notProd` (dev, with
 * it); a choice that names production without `--prod` is `target.prod`; anything else — no answer,
 * no tier, a name or a campaign's hold not met — is `target.unconfirmed`.
 */
export function refusalIdOf(reason: TargetRefusalReason): RunTargetRefusal['id'] {
  if (reason.kind === 'namesProduction') return 'target.prod';
  if (reason.kind === 'wrongTier') {
    return reason.answered === 'production' ? 'target.prod' : 'target.notProd';
  }
  return 'target.unconfirmed';
}

/**
 * **The deployment `convex run` reaches with `--prod` or without, asked what it is**
 * (`deployment:current`), as a target for {@link checkRunTarget}: refused (`target.unconfirmed`)
 * when it can't be asked or states no tier, as `target.prod` when production answers a build
 * without `--prod`, and as `target.notProd` when dev answers one with it. Without `--prod` its
 * label stays the one its key or `.env.local` gives, so a pilot's local backend is still known by
 * its `local:` label — and must state `DEPLOYMENT_TIER=dev` like any other (set on that backend).
 * Every row call the stage makes after goes through the answer's `call`, pinned to the choice the
 * proof was made on and carrying the same `--prod`, so its rows land where this looked whatever
 * `.env.local` says later.
 */
export function confirmedOpen(
  run: ConvexRunner,
  prod: boolean,
  select?: (world: { env?: Readonly<Record<string, string | undefined>> }) => DeploymentSelection,
): ConfirmedTarget {
  const result = resolveTarget(run, prod, select === undefined ? {} : { select });
  if (!result.ok) {
    // A choice that names production without `--prod` is refused before any call;
    // `checkRunTarget` says which way (a pilot's refusal, or a build's).
    if (!prod && result.chosen?.isProd === true) {
      return { target: result.chosen, call: neverCalled };
    }
    const id = refusalIdOf(result.reason);
    const why = result.why.replace(/^refusing: /, '');
    // Each id written out, so the refusal inventory finds it (`refusals.test.ts`).
    if (id === 'target.prod') throw new RunTargetRefusal('target.prod', PROD_WITHOUT_FLAG);
    if (id === 'target.notProd') throw new RunTargetRefusal('target.notProd', why);
    throw new RunTargetRefusal('target.unconfirmed', why);
  }
  const { writesSharedData } = result.opened;
  if (prod)
    return { target: { ...result.opened.target, writesSharedData }, call: result.opened.call };
  // A build still needs dev by name as well as by answer: a local backend that states dev stays a
  // local backend (a pilot's), never a build's target.
  const { label, isDev, isProd } = result.opened.chosen;
  return {
    target: { label, isDev: isDev && result.opened.tier === 'dev', isProd, writesSharedData },
    call: result.opened.call,
  };
}

/**
 * **A stage's one opening of its deployment** (D473): the first ask is made with its `--prod` or
 * without and pinned; a later ask with the same answers the same target and never asks again. A
 * later ask with the other is a bug (one process records one build, on one deployment) and throws
 * rather than serve the first's target as the other's. A refused open leaves nothing pinned.
 * `proven` is the target already opened, for a row call: none yet throws.
 */
export function openedOnce(open: (prod: boolean) => ConfirmedTarget): {
  open: (prod: boolean) => ConfirmedTarget;
  proven: () => ConfirmedTarget;
} {
  let pinned: { prod: boolean; opened: ConfirmedTarget } | undefined;
  return {
    open(prod) {
      if (pinned === undefined) pinned = { prod, opened: open(prod) };
      else if (pinned.prod !== prod) {
        throw new Error(
          `the deployment was opened ${pinned.prod ? 'with' : 'without'} --prod, and is asked for ${prod ? 'with' : 'without'} it`,
        );
      }
      return pinned.opened;
    },
    proven() {
      if (pinned === undefined) throw new Error('a run row before its deployment was proven');
      return pinned.opened;
    },
  };
}

/** {@link confirmedOpen}'s target alone. */
export function confirmedTarget(
  run: ConvexRunner,
  prod: boolean,
  select?: (world: { env?: Readonly<Record<string, string | undefined>> }) => DeploymentSelection,
): DeploymentTarget {
  return confirmedOpen(run, prod, select).target;
}

/** Refuse a target this run's rows may not reach (see the file's comment). */
export function checkRunTarget(pilot: string | null, target: DeploymentTarget, prod = false): void {
  if (pilot !== null) {
    if (!isLocalTarget(target)) {
      throw new RunTargetRefusal(
        'target.pilotNotLocal',
        `a pilot writes its run rows to a local deployment only; this one targets ${describe(target)}`,
      );
    }
    return;
  }
  if (prod) {
    if (!target.isProd) {
      throw new RunTargetRefusal(
        'target.notProd',
        `--prod writes a build's run rows to production only; this one targets ${describe(target)}`,
      );
    }
    return;
  }
  if (target.isProd) throw new RunTargetRefusal('target.prod', PROD_WITHOUT_FLAG);
  if (!target.isDev) {
    throw new RunTargetRefusal(
      'target.notDev',
      `a build without --prod writes its run rows to dev only; this one targets ${describe(target)}`,
    );
  }
}
