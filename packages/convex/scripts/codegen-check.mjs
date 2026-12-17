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
 * point the CLI at a real deployment, and checks again after `init`, before `env set` writes:
 *
 * - `.env.local` or `.env` here (the CLI reads both) setting `CONVEX_DEPLOYMENT` to anything but an
 *   `anonymous:` or `local:` deployment, or setting a deploy key, a deployment token, or a
 *   self-hosted URL or admin key;
 * - any of those set in the environment (there, even an anonymous `CONVEX_DEPLOYMENT` is refused:
 *   a shell variable outranks the files, and this run should pick its own);
 * - after `init`: `.env.local` not naming an anonymous or local deployment, or `env set` not saying
 *   it wrote to one.
 *
 * It names the variable and the reason, never a value: a value can be a credential, and a transcript
 * is forever. Every `convex` command's own output is shown as it runs.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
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
const OFFLINE = /^(anonymous|local):/;
const PLACEHOLDER_ISSUER = 'https://placeholder.clerk.accounts.dev';

class Refusal extends Error {}

/** `NAME=value` lines, read the way dotenv does closely enough to find a name and test its value. */
function readEnvFile(path) {
  const vars = new Map();
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;
    let value = match[2].trim();
    const quoted = value.match(/^(['"`])(.*)\1$/);
    if (quoted) value = quoted[2];
    else value = value.replace(/\s+#.*$/, '');
    vars.set(match[1], value);
  }
  return vars;
}

/** Throws a `Refusal` naming the first thing in `vars` that could aim the CLI at a real deployment. */
function checkVars(vars, where) {
  const deployment = vars.get(DEPLOYMENT);
  if (deployment && !OFFLINE.test(deployment)) {
    throw new Refusal(
      `${where} sets ${DEPLOYMENT} to a deployment that is neither anonymous nor local.`,
    );
  }
  for (const name of CREDENTIALS) {
    if (vars.get(name)) {
      throw new Refusal(`${where} sets ${name}, which can point the CLI at a real deployment.`);
    }
  }
}

function checkBeforeAnything(env) {
  // In the environment, any of them is too many: a shell's variable outranks every file.
  for (const name of [DEPLOYMENT, ...CREDENTIALS]) {
    if (env[name]) {
      throw new Refusal(`${name} is set in the environment, and it outranks every file here.`);
    }
  }
  for (const file of ENV_FILES) {
    const path = join(root, file);
    if (existsSync(path)) checkVars(readEnvFile(path), `packages/convex/${file}`);
  }
}

function checkAfterInit() {
  const path = join(root, '.env.local');
  if (!existsSync(path)) {
    throw new Refusal('`convex init` left no packages/convex/.env.local to check.');
  }
  const deployment = readEnvFile(path).get(DEPLOYMENT);
  if (!deployment || !OFFLINE.test(deployment)) {
    throw new Refusal(
      `After \`convex init\`, packages/convex/.env.local's ${DEPLOYMENT} names a deployment that is neither anonymous nor local.`,
    );
  }
  for (const file of ENV_FILES) {
    const at = join(root, file);
    if (existsSync(at))
      checkVars(readEnvFile(at), `After \`convex init\`, packages/convex/${file}`);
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
const WROTE_OFFLINE = /\(on (anonymous|local) deployment /;

/** The CLI writes one when it finds none; the package's own tsconfig covers `convex/`. */
const INIT_TSCONFIG = join(root, 'convex', 'tsconfig.json');

function main() {
  checkBeforeAnything(process.env);
  const env = { ...process.env, CONVEX_AGENT_MODE: 'anonymous' };
  const convex = convexBin();

  const hadTsconfig = existsSync(INIT_TSCONFIG);
  try {
    check(convex, env);
  } finally {
    if (!hadTsconfig && existsSync(INIT_TSCONFIG)) {
      rmSync(INIT_TSCONFIG);
      console.log('Removed the convex/tsconfig.json the Convex CLI wrote; the repo keeps none.');
    }
  }
}

function check(convex, env) {
  run(convex, ['init'], env);
  checkAfterInit();
  const said = run(convex, ['env', 'set', 'CLERK_JWT_ISSUER_DOMAIN', PLACEHOLDER_ISSUER], env, {
    capture: true,
  });
  if (!WROTE_OFFLINE.test(stripVTControlCharacters(said))) {
    throw new Refusal(
      '`convex env set` did not say it wrote to an anonymous or local deployment; stopping before the push.',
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
