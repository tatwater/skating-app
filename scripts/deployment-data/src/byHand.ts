/**
 * **What the founder runs by hand** (B07 §3): a function, and a deployment's variables, through the
 * Convex CLI the way the preflight runs it. CLI 1.50 needs a `package.json` naming convex in the
 * folder it runs in, so a bare `convex run` or `convex env` from a folder outside the repository
 * fails; these run it from {@link inCliFolder}, without any deployment-choosing variable, with
 * `--deployment <its own name>`, once {@link proveDeployment} has shown that the deployment that
 * answers is the one named, of the tier's type. Each says what it is about to do before it does it.
 *
 * - {@link runFunction}: `convex run <function> <args>` (no push), its result printed as the CLI gives
 *   it.
 * - {@link setVariables}: sets and unsets variables **in one change**. Every set and every unset goes
 *   to the deployment in a single `convex env set --force` (one update call): a set with its value, an
 *   unset as an empty value, which the code reads as unset (`||` defaults, an exact `===` for dev's
 *   switch). Each emptied name is then removed. So the handover (dev's own `R2_BUCKET` and `FLY_APP`
 *   set, `DEV_WRITES_SHARED_DATA` unset) never leaves dev half switched, even if a later removal
 *   fails. Values reach the CLI on its standard input, never as an argument; names only are printed.
 *   A secret is refused: those are set on the dashboard (§3).
 */

import {
  type CliRunner,
  failure,
  inCliFolder,
  parseNames,
  proveDeployment,
  refuseIgnored,
  runCli,
} from './preflight';
import { Stop } from './stop';
import { DEV_SHARING_SWITCH, type Tier, VARIABLES } from './variables';

/** A function as `convex run` names it: `module/path:export`, or a module's default export. */
const FUNCTION = /^[A-Za-z0-9_]+(\/[A-Za-z0-9_]+)*(:[A-Za-z0-9_]+)?$/;

/** Checks `--args` is a JSON object, as `convex run` takes one; returns it as given. */
export function functionArgs(json: string | undefined): string {
  if (json === undefined) return '{}';
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Stop('--args must be a JSON object, like {"cursor": null}');
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Stop('--args must be a JSON object, like {"cursor": null}');
  }
  return json;
}

/** Runs `fn` on the deployment named, once it is proven; the CLI's result, as it printed it. */
export async function runFunction(
  deployment: string,
  tier: Tier,
  fn: string,
  args: string,
  run: CliRunner = runCli,
  print: (line: string) => void = () => undefined,
): Promise<{ type: string; name: string; result: string }> {
  if (!FUNCTION.test(fn)) {
    throw new Stop(`--function names a function as module:export, like inboxSeed:clear: ${fn}`);
  }
  return inCliFolder(async (dir) => {
    const proven = await proveDeployment(deployment, tier, dir, run);
    print(`about to run ${fn} ${args} on ${proven.type} deployment ${proven.name}`);
    const done = await run(['run', '--deployment', deployment, fn, args], dir);
    refuseIgnored(done.stderr);
    if (done.code !== 0) throw failure(`convex run ${fn}`, done.code, done.stderr);
    return { ...proven, result: done.stdout.trim() };
  });
}

/**
 * A name whose value is a credential: set on the dashboard, never here (§3), so it never passes
 * through a terminal or this process.
 */
export const isSecret = (name: string): boolean => /SECRET|_KEY|TOKEN/.test(name);

/** What each value must be, where the code reads an exact one; refused without showing the value. */
const EXACT: Readonly<Record<string, (tier: Tier) => string>> = {
  DEPLOYMENT_TIER: (tier) => tier,
  [DEV_SHARING_SWITCH]: () => 'until-cutover',
};

export interface VariableChange {
  set: { name: string; value: string }[];
  unset: string[];
}

/** Checks the names before any value is asked for: known, not secret, settable on this tier, once each. */
export function checkNames(set: readonly string[], unset: readonly string[], tier: Tier): void {
  if (set.length + unset.length === 0) throw new Stop('give --set <NAME> or --unset <NAME>');
  const all = [...set, ...unset];
  const twice = [...new Set(all.filter((n, i) => all.indexOf(n) !== i))];
  if (twice.length > 0) throw new Stop(`${twice.join(', ')} named more than once`);
  for (const name of all) {
    if (!Object.hasOwn(VARIABLES, name)) {
      throw new Stop(
        `${name} isn’t a variable the code reads (the preflight’s list); nothing was done`,
      );
    }
  }
  for (const name of set) {
    if (isSecret(name)) {
      throw new Stop(
        `${name} is a secret: set it on the deployment’s dashboard, not here; nothing was done`,
      );
    }
    if (VARIABLES[name]?.[tier] === 'never') {
      throw new Stop(`${name} is never set on ${tier}; nothing was done`);
    }
  }
}

/** A value as the change carries it: one line, single-quoted so dotenv reads it literally. */
function dotenvLine(name: string, value: string, tier: Tier): string {
  if (value === '') throw new Stop(`${name}’s value is empty: to unset it, use --unset ${name}`);
  if (/[\r\n']/.test(value)) {
    throw new Stop(`${name}’s value holds a line break or a single quote; set it on the dashboard`);
  }
  const exact = EXACT[name]?.(tier);
  if (exact !== undefined && value !== exact) {
    throw new Stop(`${name} must be exactly ${exact} on ${tier} (the value given is not shown)`);
  }
  return `${name}='${value}'`;
}

async function listNames(deployment: string, dir: string, run: CliRunner): Promise<Set<string>> {
  const listed = await run(['env', 'list', '--names-only', '--deployment', deployment], dir);
  refuseIgnored(listed.stderr);
  if (listed.code !== 0) throw failure('convex env list', listed.code, listed.stderr);
  return new Set(parseNames(listed.stdout));
}

const names = (list: readonly string[]) => (list.length > 0 ? list.join(', ') : 'none');

/**
 * Sets and unsets variables on the deployment named, once it is proven, in one change (see the
 * module note); then checks by name that each set is listed and each unset isn't.
 */
export async function setVariables(
  deployment: string,
  tier: Tier,
  change: VariableChange,
  run: CliRunner = runCli,
  print: (line: string) => void = () => undefined,
): Promise<{ type: string; name: string }> {
  const set = change.set.map((s) => s.name);
  checkNames(set, change.unset, tier);
  const lines = change.set.map((s) => dotenvLine(s.name, s.value, tier));
  return inCliFolder(async (dir) => {
    const proven = await proveDeployment(deployment, tier, dir, run);
    const before = await listNames(deployment, dir, run);
    const unset = change.unset.filter((n) => before.has(n));
    const absent = change.unset.filter((n) => !before.has(n));
    print(
      `about to change ${proven.type} deployment ${proven.name} in one step: set ${names(set)}; unset ${names(unset)}${
        absent.length > 0 ? ` (${absent.join(', ')} already unset)` : ''
      }`,
    );
    const done = await run(
      ['env', 'set', '--force', '--deployment', deployment],
      dir,
      `${[...lines, ...unset.map((n) => `${n}=`)].join('\n')}\n`,
    );
    refuseIgnored(done.stderr);
    if (done.code !== 0) throw failure('convex env set', done.code, done.stderr);
    for (const name of unset) {
      const removed = await run(['env', 'remove', name, '--deployment', deployment], dir);
      if (removed.code !== 0) {
        throw new Stop(
          `the change is made (set: ${names(set)}; ${names(unset)} emptied, which the code reads as unset), but ${name} couldn’t be removed: run set-variables with --unset ${name} again. ${failure('convex env remove', removed.code, removed.stderr).message}`,
        );
      }
    }
    const after = await listNames(deployment, dir, run);
    const notSet = set.filter((n) => !after.has(n));
    const stillSet = unset.filter((n) => after.has(n));
    if (notSet.length + stillSet.length > 0) {
      throw new Stop(
        `after the change the deployment lists ${names(stillSet)} and lacks ${names(notSet)}: look at its dashboard`,
      );
    }
    return proven;
  });
}

/**
 * The values for `names`, one per name: from a hidden prompt on a terminal, else one line each from
 * standard input, in the order the names were given. Never echoed.
 */
export async function readValues(
  names: readonly string[],
  stdin: NodeJS.ReadStream = process.stdin,
  prompt: (name: string) => Promise<string> = (name) => hiddenPrompt(name, stdin),
): Promise<string[]> {
  if (names.length === 0) return [];
  if (stdin.isTTY) {
    const values: string[] = [];
    for (const name of names) values.push(await prompt(name));
    return values;
  }
  let text = '';
  for await (const chunk of stdin) text += chunk.toString();
  const lines = text.replace(/\r?\n$/, '').split(/\r?\n/);
  if (lines.length !== names.length) {
    throw new Stop(
      `standard input gave ${lines.length} line(s) for ${names.length} value(s) (${names.join(', ')}): one line each, in that order`,
    );
  }
  return lines;
}

/* v8 ignore start -- a terminal's raw mode; driven by hand, with readValues' prompt replaced in tests */
function hiddenPrompt(name: string, stdin: NodeJS.ReadStream): Promise<string> {
  return new Promise((resolve, reject) => {
    process.stderr.write(`value for ${name} (not shown): `);
    let value = '';
    stdin.setRawMode(true);
    stdin.resume();
    const done = (error?: Error) => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.off('data', onData);
      process.stderr.write('\n');
      if (error) reject(error);
      else resolve(value);
    };
    const onData = (data: Buffer) => {
      for (const ch of data.toString('utf8')) {
        if (ch === '\r' || ch === '\n') return done();
        if (ch === '\u0003') return done(new Stop('stopped at the prompt; nothing was done'));
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
        else value += ch;
      }
    };
    stdin.on('data', onData);
  });
}
/* v8 ignore stop */
