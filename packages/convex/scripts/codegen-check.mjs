/**
 * `pnpm codegen:check` — the **only** way to regenerate `convex/_generated/` offline and check it
 * against what is committed. CI runs it; so does anyone (or any agent) who would otherwise copy CI's
 * steps by hand. Nothing else in the repo runs `convex env set CLERK_JWT_ISSUER_DOMAIN` (a guard in
 * `packages/guards` holds that).
 *
 * It provisions a throwaway **anonymous** local backend (`CONVEX_AGENT_MODE=anonymous`: no account,
 * no login, no deploy key), gives it a placeholder Clerk issuer (`auth.config.ts` reads one at push
 * time, and nothing here validates a real token), pushes the functions to it — which also proves
 * the backend compiles and deploys — and fails if what the CLI generated differs from what is
 * committed.
 *
 * ## Why a script and not four lines in CI
 *
 * The four lines were copied by hand, and in a folder whose `.env.local` names a real deployment
 * they are not harmless: `convex init` keeps the deployment it finds, and `env set` then writes the
 * placeholder issuer **to it**, and `dev --once` pushes to it. On 2026-12-16 that is how dev's Clerk
 * issuer was overwritten: every sign-in on dev was refused, and existing accounts were offered
 * "Create your account". So this refuses before any `convex` command runs if anything in reach could
 * point the CLI at a real deployment, and checks the folder again after `init`, before `env set`:
 *
 * - **A deployment that isn't anonymous.** The CLI (1.50, `cli/lib/deployment.ts`) takes a
 *   deployment's name from the *last* `:` segment of `CONVEX_DEPLOYMENT` and its type from the first,
 *   and treats it as anonymous only when the name starts with `anonymous-`. So `anonymous:<a real
 *   name>` is the real deployment, and a prefix proves nothing: only a value whose last segment
 *   starts with `anonymous-` and whose type isn't `prod`, `dev` or `preview` is accepted, in
 *   `.env.local` or `.env` (the CLI reads both). `CONVEX_AGENT_MODE=anonymous` doesn't stop the CLI
 *   using a named deployment, and a logged-in machine can reach it.
 * - **A deploy key, a deployment token, or a self-hosted URL or admin key** in either file.
 * - **A line it can't read for certain.** Any line of either file that mentions one of those names
 *   and isn't a plain `NAME=value` assignment (dotenv also reads `NAME: value`, and a lone carriage
 *   return as a line break) is refused rather than guessed at.
 * - **Any of those names set in the environment** — even an anonymous one: a shell variable outranks
 *   the files, and this run picks its own.
 * - **A `.env.local` already here that names no deployment.** It is the file `init` writes into, so
 *   one that was here first must name an anonymous deployment by the rule above.
 *
 * The `env set` output's own "(on anonymous deployment anonymous-…)" is checked too, but only as a
 * last word: by then the write has happened, which is why the checks before it are the ones that
 * count. It names the variable and the reason, never a value: a value can be a credential, and a
 * transcript is forever. Every `convex` command's own output is shown as it runs.
 *
 * It leaves nothing behind it didn't find: the `.env.local`, the `.convex/` backend state and the
 * `convex/tsconfig.json` the CLI creates are removed once the run ends, pass or fail. It never
 * deletes what was there first.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/** The variables the CLI picks a deployment by (`convex/src/cli/lib/utils/utils.ts`, 1.50). */
const DEPLOYMENT = 'CONVEX_DEPLOYMENT';
const CREDENTIALS = [
  'CONVEX_DEPLOY_KEY',
  'CONVEX_DEPLOYMENT_TOKEN',
  'CONVEX_SELF_HOSTED_URL',
  'CONVEX_SELF_HOSTED_ADMIN_KEY',
];
/** The env files the CLI loads, in its order (`loadProjectEnvironmentVariables`). */
const ENV_FILES = ['.env.local', '.env'];
const WATCHED = [DEPLOYMENT, ...CREDENTIALS];
const PLACEHOLDER_ISSUER = 'https://placeholder.clerk.accounts.dev';

class Refusal extends Error {}

/**
 * Whether a `CONVEX_DEPLOYMENT` value is an anonymous local deployment, read the way the CLI reads it:
 * the name is the last `:` segment, the type the first.
 */
function isAnonymousDeployment(value) {
  const parts = value.split(':');
  const name = parts.at(-1) ?? '';
  return name.startsWith('anonymous-') && !['prod', 'dev', 'preview'].includes(parts[0]);
}

/**
 * Every assignment of a watched name in an env file, as `[name, value]` pairs. Fails closed: a line
 * that mentions a watched name but isn't a plain `NAME=value` (or `export NAME=value`) assignment is a
 * `Refusal`, since dotenv may read it in a way this doesn't.
 */
function readWatched(path, where) {
  const found = [];
  // dotenv takes a lone carriage return as a line break too.
  for (const line of readFileSync(path, 'utf8').split(/\r\n|\r|\n/)) {
    // The longest name the line mentions (`CONVEX_DEPLOYMENT` is a prefix of `CONVEX_DEPLOYMENT_TOKEN`).
    const named = WATCHED.filter((name) => line.includes(name)).sort(
      (a, b) => b.length - a.length,
    )[0];
    if (!named) continue;
    const match = line.match(/^\s*(?:export\s+)?([A-Z_][A-Z0-9_]*)=([^\s'"`#]*)(?:\s+#.*)?\s*$/);
    const quoted = line.match(
      /^\s*(?:export\s+)?([A-Z_][A-Z0-9_]*)=(['"])([^'"`]*)\2(?:\s+#.*)?\s*$/,
    );
    const name = match?.[1] ?? quoted?.[1];
    const value = match?.[2] ?? quoted?.[3];
    if (name === undefined || value === undefined || !WATCHED.includes(name)) {
      throw new Refusal(
        `${where} has a line naming ${named} that isn't a plain NAME=value assignment, so it can't be checked.`,
      );
    }
    found.push([name, value]);
  }
  return found;
}

/** Throws a `Refusal` naming the first assignment that could aim the CLI at a real deployment. */
function checkFile(path, where) {
  for (const [name, value] of readWatched(path, where)) {
    if (name === DEPLOYMENT) {
      if (value !== '' && !isAnonymousDeployment(value)) {
        throw new Refusal(`${where} sets ${DEPLOYMENT} to a deployment that isn't anonymous.`);
      }
    } else if (value !== '') {
      throw new Refusal(`${where} sets ${name}, which can point the CLI at a real deployment.`);
    }
  }
}

function checkBeforeAnything(env) {
  // In the environment, any of them is too many: a shell's variable outranks every file.
  for (const name of WATCHED) {
    if (env[name]) {
      throw new Refusal(`${name} is set in the environment, and it outranks every file here.`);
    }
  }
  for (const file of ENV_FILES) {
    const path = join(root, file);
    if (existsSync(path)) checkFile(path, `packages/convex/${file}`);
  }
  // A `.env.local` already here is the file `init` writes into: unless it names an anonymous
  // deployment, the CLI would pick one and write it there, beside whatever else the file holds.
  const local = join(root, '.env.local');
  if (existsSync(local)) {
    const where = 'packages/convex/.env.local';
    if (!readWatched(local, where).some(([name]) => name === DEPLOYMENT)) {
      throw new Refusal(
        `${where} is already here and names no ${DEPLOYMENT}, so \`convex init\` would write into it. Move it aside first.`,
      );
    }
  }
}

function checkAfterInit() {
  const path = join(root, '.env.local');
  if (!existsSync(path)) {
    throw new Refusal('`convex init` left no packages/convex/.env.local to check.');
  }
  const where = 'After `convex init`, packages/convex/.env.local';
  const deployments = readWatched(path, where).filter(([name]) => name === DEPLOYMENT);
  if (deployments.length === 0 || deployments.some(([, value]) => !isAnonymousDeployment(value))) {
    throw new Refusal(`${where} doesn't name an anonymous deployment in ${DEPLOYMENT}.`);
  }
  for (const file of ENV_FILES) {
    const at = join(root, file);
    if (existsSync(at)) checkFile(at, `After \`convex init\`, packages/convex/${file}`);
  }
}

/** The package's own CLI when installed, else whatever `convex` is on the PATH (`pnpm` puts it there). */
function convexBin() {
  const local = join(root, 'node_modules', '.bin', 'convex');
  return existsSync(local) ? local : 'convex';
}

function run(command, args, env, { capture = false } = {}) {
  console.log(`\n> ${[command === convexBin() ? 'convex' : command, ...args].join(' ')}`);
  const result = spawnSync(command, args, {
    cwd: root,
    env,
    stdio: capture ? ['inherit', 'pipe', 'pipe'] : 'inherit',
    encoding: 'utf8',
  });
  if (result.error) throw result.error;
  if (capture) {
    process.stdout.write(result.stdout ?? '');
    process.stderr.write(result.stderr ?? '');
  }
  if (result.status !== 0) {
    throw new Error(`\`${args[0]}\` exited with ${result.status ?? result.signal}.`);
  }
  return `${result.stdout ?? ''}${result.stderr ?? ''}`;
}

// The notice `convex env set` appends: " (on <type> deployment <name>)", in bold on a terminal.
const WROTE_ANONYMOUS = /\(on anonymous deployment anonymous-/;

/**
 * What a run may create, removed again if it wasn't there before: the CLI's `.env.local` and backend
 * state, and the `convex/tsconfig.json` it writes when it finds none (the package's own covers
 * `convex/`). Removed only after `dev --once` has stopped the backend, or the run has failed.
 */
const CREATED = [
  join(root, '.env.local'),
  join(root, '.convex'),
  join(root, 'convex', 'tsconfig.json'),
];

function main() {
  checkBeforeAnything(process.env);
  const env = { ...process.env, CONVEX_AGENT_MODE: 'anonymous' };
  const convex = convexBin();

  const found = CREATED.filter((path) => existsSync(path));
  try {
    check(convex, env);
  } finally {
    for (const path of CREATED) {
      if (found.includes(path) || !existsSync(path)) continue;
      rmSync(path, { recursive: true, force: true });
      console.log(`Removed ${relative(root, path)}, which this run created.`);
    }
  }
}

function check(convex, env) {
  run(convex, ['init'], env);
  checkAfterInit();
  const said = run(convex, ['env', 'set', 'CLERK_JWT_ISSUER_DOMAIN', PLACEHOLDER_ISSUER], env, {
    capture: true,
  });
  if (!WROTE_ANONYMOUS.test(stripVTControlCharacters(said))) {
    throw new Refusal(
      '`convex env set` did not say it wrote to an anonymous deployment; stopping before the push.',
    );
  }
  run(convex, ['dev', '--once'], env);

  run('git', ['diff', '--exit-code', '--', 'convex/_generated'], env);
  const untracked = run(
    'git',
    ['ls-files', '--others', '--exclude-standard', '--', 'convex/_generated'],
    env,
    { capture: true },
  ).trim();
  if (untracked !== '') {
    throw new Error('`convex dev` generated files that are not committed (listed above).');
  }
  console.log('\n`convex/_generated` matches what the CLI generates.');
}

try {
  main();
} catch (error) {
  if (error instanceof Refusal) {
    console.error(`\nRefusing to run: ${error.message}`);
    console.error(
      'Run this in a folder whose Convex setup points nowhere real: no .env.local or .env naming a cloud deployment, and none of the variables above set. A copied .env.local belongs deleted right after a dev deploy.',
    );
    process.exit(2);
  }
  console.error(`\n${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
