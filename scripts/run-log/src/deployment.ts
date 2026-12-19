/**
 * Which Convex deployment `convex run` will target, and what it chooses it by.
 *
 * Lifted out of `scripts/etl/src/load.ts`, where it was written for the ETL's dev-first guard and
 * then copied by nobody — the other four loaders each grew their own partial version. It belongs
 * here for a second reason now: an `importRuns` row records the target verbatim, and a run history
 * that mislabels which deployment it wrote to is worse than no run history.
 *
 * **What the CLI chooses by (CLI 1.50, read in its source, `cli/lib/deploymentSelection.ts` and
 * `envvars.ts`).** Without `--url`/`--admin-key`, `--env-file` or a `--deployment` name, `convex run`
 * chooses from five variables ({@link SELECTION_VARIABLES}): a deploy key (`CONVEX_DEPLOY_KEY`, or
 * `CONVEX_DEPLOYMENT_TOKEN`) first, which outranks `--prod`; then a self-hosted URL and admin key;
 * then `CONVEX_DEPLOYMENT`. Each is read from the process's environment first and, only where the
 * environment doesn't hold the name at all, from `.env.local` and then `.env` in the folder it runs in
 * (`packages/convex`, which `pnpm --filter @skating/convex exec` runs it from). A name the
 * environment holds as an empty string keeps the files' value out and reads as unset.
 *
 * {@link selectDeployment} reads the five the same way, once, and answers them as a frozen
 * environment: every call a loader makes after its proof is given exactly that environment
 * (`deploymentTier.ts`), so a `.env.local` rewritten mid-run, or a shell that changed, can't move a
 * later call to another deployment (D473).
 */

import { readFileSync } from 'node:fs';
import process from 'node:process';

export interface DeploymentTarget {
  /** Recorded verbatim on the run row. */
  label: string;
  isDev: boolean;
  isProd: boolean;
}

/** The variables `convex run` chooses its deployment by, in the CLI's own order. */
export const SELECTION_VARIABLES = [
  'CONVEX_DEPLOY_KEY',
  'CONVEX_DEPLOYMENT_TOKEN',
  'CONVEX_SELF_HOSTED_URL',
  'CONVEX_SELF_HOSTED_ADMIN_KEY',
  'CONVEX_DEPLOYMENT',
] as const;

export type SelectionVariable = (typeof SELECTION_VARIABLES)[number];

/**
 * A deployment as the CLI would choose it now: its label, and the five variables it chooses by,
 * each its value or `''` (none, which the CLI reads as unset, and which keeps a file's value out).
 */
export interface DeploymentSelection extends DeploymentTarget {
  env: Readonly<Record<SelectionVariable, string>>;
}

/**
 * A deployment's own deploy key names it before its `|`: `dev:<name>|…` or `prod:<name>|…`, and the
 * CLI addresses that deployment from it. Any other shape (a preview or project key, a self-hosted
 * admin key) names no one deployment.
 */
const NAMED_KEY = /^(dev|prod):([a-z]+(?:-[a-z]+)*-[0-9]+)\|/;

/**
 * One line of an env file, as `dotenv` (the CLI's reader) takes it: `NAME=value`, an optional
 * `export `, a value in matching quotes taken whole, an unquoted one cut at its first `#`.
 */
const ENV_LINE = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.-]*)\s*=\s*(.*)?\s*$/;

/** The variables an env file sets, as the CLI's `dotenv` reads them (the later of two lines wins). */
export function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    const match = ENV_LINE.exec(line);
    if (match === null) continue;
    const [, name, raw = ''] = match as unknown as [string, string, string | undefined];
    let value = raw.trim();
    const quote = value[0];
    if ((quote === '"' || quote === "'" || quote === '`') && value.lastIndexOf(quote) > 0) {
      value = value.slice(1, value.lastIndexOf(quote));
    } else {
      value = value.replace(/#.*$/, '').trim();
    }
    out[name] = value;
  }
  return out;
}

/** What {@link selectDeployment} reads; each defaults to the real one. */
export interface SelectionWorld {
  env?: Readonly<Record<string, string | undefined>>;
  /** The folder the CLI runs in: `packages/convex/` by default. */
  convexPackageDir?: URL;
}

/** An env file in `dir`, or nothing when it can't be read. */
function readEnvFile(dir: URL, name: string): Record<string, string> {
  try {
    return parseEnvFile(readFileSync(new URL(name, dir), 'utf8'));
  } catch {
    // no such file — nothing chosen by it
    return {};
  }
}

/**
 * **The deployment `convex run` would reach now, and what it chooses it by.** The label names it as
 * the CLI would: a deployment's own deploy key by its prefix (`dev:agile-bee-397`; the secret after
 * the `|` is never kept in the label), a deploy key of any other shape as unknown, a self-hosted
 * backend as such, else `CONVEX_DEPLOYMENT`'s value.
 *
 * **An unknown target is treated as non-dev**, so the dev-first guard fails closed: the cost of
 * being wrong in that direction is one extra `--prod` flag, and in the other direction it is an
 * OSM extract upserted into production.
 */
export function selectDeployment(world: SelectionWorld = {}): DeploymentSelection {
  const shell = world.env ?? process.env;
  // Default: `packages/convex/` relative to this file at `scripts/run-log/src/`.
  const dir = world.convexPackageDir ?? new URL('../../../packages/convex/', import.meta.url);
  const local = readEnvFile(dir, '.env.local');
  const dotEnv = readEnvFile(dir, '.env');
  const env = Object.fromEntries(
    SELECTION_VARIABLES.map((name) => {
      // The CLI's order: the environment wherever it holds the name (an empty string included),
      // then `.env.local`, then `.env`.
      const value = shell[name] ?? local[name] ?? dotEnv[name] ?? '';
      return [name, value];
    }),
  ) as Record<SelectionVariable, string>;

  const keyName = env.CONVEX_DEPLOY_KEY !== '' ? 'CONVEX_DEPLOY_KEY' : 'CONVEX_DEPLOYMENT_TOKEN';
  const key = env[keyName];
  if (key !== '') {
    const named = NAMED_KEY.exec(key);
    if (named === null) {
      return { label: `${keyName} (target unknown)`, isDev: false, isProd: false, env };
    }
    const [, type, name] = named;
    return { label: `${type}:${name}`, isDev: type === 'dev', isProd: type === 'prod', env };
  }
  if (env.CONVEX_SELF_HOSTED_URL !== '' && env.CONVEX_SELF_HOSTED_ADMIN_KEY !== '') {
    return { label: 'self-hosted backend', isDev: false, isProd: false, env };
  }
  // `convex dev` writes a trailing `# team: …, project: …` comment on this line; the reader above
  // strips it, as the CLI's does: it is not part of the deployment name.
  const deployment = env.CONVEX_DEPLOYMENT.trim();
  if (deployment === '') return { label: 'unknown', isDev: false, isProd: false, env };
  return {
    label: deployment,
    isDev: deployment.startsWith('dev:'),
    isProd: deployment.startsWith('prod:'),
    env,
  };
}

/**
 * {@link selectDeployment}'s label alone. `convexPackageDir` is injectable so this is testable
 * without a repo layout.
 */
export function resolveDeployment(convexPackageDir?: URL): DeploymentTarget {
  const { label, isDev, isProd } = selectDeployment(
    convexPackageDir === undefined ? {} : { convexPackageDir },
  );
  return { label, isDev, isProd };
}

/** The deployment name a label carries (`dev:agile-bee-397` → `agile-bee-397`), or `null`. */
export function labeledName(label: string): string | null {
  const named = /^(?:dev|prod):([a-z]+(?:-[a-z]+)*-[0-9]+)$/.exec(label);
  return named === null ? null : (named[1] as string);
}
