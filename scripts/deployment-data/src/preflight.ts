/**
 * **The preflight** (B07 §3.1): the variables a tier needs, against the names set on a deployment.
 * By name only — no value enters this process, its output, or an error:
 *
 * - The deployment is named by its own name, and the CLI runs from an empty folder with no
 *   deployment-choosing variable; its own words say which deployment answered, and that must be the
 *   one named, of the tier's type ({@link readDeployment}).
 * - The names come from `convex env list --names-only` (CLI 1.50.0), run as a child process. The CLI
 *   fetches the variables to list them, so their values pass through *its* memory, but it prints
 *   only names in that mode, and nothing of the values reaches this process.
 * - Its output is accepted only as lines that are each a variable name. Any other line stops the run
 *   without showing it: if a future CLI ignored the flag and printed `NAME=value`, no value is shown.
 * - Its error output is shown only after `redact` (quotes, ids and addresses taken out).
 */

import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { rulingOf } from '@skating/convex/tableRulings';
import { redact, Stop } from './stop';
import {
  DEV_SHARING_SWITCH,
  PROVIDED,
  RUNBOOK_REMINDER,
  SHAPES_NOTE,
  type Tier,
  VARIABLES,
} from './variables';

export interface PreflightResult {
  /** Required and unset: the preflight fails. */
  missing: { name: string; why: string }[];
  /** Owed by launch and unset: listed, and a failure only with `--launch` on production. */
  owed: { name: string; why: string }[];
  /** Optional and unset: listed with what is off without it. */
  off: { name: string; why: string }[];
  /** Dev's own names, owed at the handover while dev's switch is set: listed, never a failure. */
  handover: { name: string; why: string }[];
  /** Dev with its switch set: it still writes production's shared data under production's names. */
  sharing: boolean;
  /** Set though it must never be: the preflight fails. */
  forbidden: { name: string; why: string }[];
  /** Set, allowed, but worth a look. */
  warnings: string[];
  reminder: string;
}

/** Compares the names set on a deployment with what its tier needs. */
export function comparePreflight(names: readonly string[], tier: Tier): PreflightResult {
  const set = new Set(names);
  const sharing = tier === 'dev' && set.has(DEV_SHARING_SWITCH);
  const result: PreflightResult = {
    missing: [],
    owed: [],
    off: [],
    handover: [],
    sharing,
    forbidden: [],
    warnings: [],
    reminder: RUNBOOK_REMINDER,
  };
  const groups = new Map<string, { set: string[]; unset: string[] }>();
  for (const [name, v] of Object.entries(VARIABLES)) {
    const need = sharing && v.devWhileSharing ? v.devWhileSharing : v[tier];
    const has = set.has(name);
    if (need === 'required' && !has) result.missing.push({ name, why: v.why });
    if (need === 'launch' && !has) result.owed.push({ name, why: v.why });
    if (need === 'optional' && !has) result.off.push({ name, why: v.why });
    if (need === 'handover' && !has) result.handover.push({ name, why: v.why });
    if (need === 'never' && has) result.forbidden.push({ name, why: v.why });
    if (v.group) {
      const g = groups.get(v.group) ?? { set: [], unset: [] };
      (has ? g.set : g.unset).push(name);
      groups.set(v.group, g);
    }
  }
  for (const g of groups.values()) {
    if (g.set.length > 0 && g.unset.length > 0) {
      result.warnings.push(
        `${g.set.join(', ')} set without ${g.unset.join(', ')}; they work together`,
      );
    }
  }
  for (const [name, v] of Object.entries(VARIABLES)) {
    const unset = v.needs && set.has(name) ? (groups.get(v.needs)?.unset ?? []) : [];
    if (unset.length > 0) {
      result.warnings.push(`${name} set without ${unset.join(', ')}; it works only with them`);
    }
  }
  for (const name of [...set].sort()) {
    if (!Object.hasOwn(VARIABLES, name) && !PROVIDED.has(name)) {
      result.warnings.push(`${name} is set but the code reads no such variable`);
    }
  }
  return result;
}

/** A name as Convex allows one. */
const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Reads the CLI's `--names-only` output: every non-empty line must be a bare name. */
export function parseNames(stdout: string): string[] {
  const names: string[] = [];
  const lines = stdout
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '');
  lines.forEach((line, i) => {
    if (!NAME.test(line)) {
      throw new Stop(`the CLI's line ${i + 1} isn't a variable name; nothing of it is shown`);
    }
    names.push(line);
  });
  return names;
}

/** The CLI's entry point: this package's own `convex`. */
export function convexCli(): { bin: string; version: string } {
  const pkgPath = createRequire(import.meta.url).resolve('convex/package.json');
  const { version } = createRequire(import.meta.url)('convex/package.json') as { version: string };
  return { bin: join(dirname(pkgPath), 'bin/main.js'), version };
}

/**
 * A deployment's own name, as the dashboard shows it (`happy-animal-123`). The preflight takes only
 * this: `--prod`, `prod`, `dev`, `local` and `team:project:ref` are resolved by the CLI against a
 * project, an env file or a key, any of which can name another deployment than the one meant.
 */
export const DEPLOYMENT_NAME = /^[a-z]+-[a-z]+-[0-9]+$/;

/** The name the preflight reads, so the CLI prints which deployment answered. Never set. */
export const PROBE = 'DEPLOYMENT_DATA_PREFLIGHT_PROBE';

/** `env get`'s answer for an unset name, without color: `… not found (on <type> deployment <name>)`. */
const ANSWERED = /not found \(on ([a-z]+) deployment ([a-z0-9-]+)\)/;

/** Color codes the CLI prints around the type and name. */
export const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');

/** What a deployment tier is called in the CLI's own words. */
const CLI_TYPE: Record<Tier, string> = { production: 'prod', dev: 'dev' };

/** Runs the CLI with `args` in `cwd`; `input`, when given, is written to its standard input. */
export type CliRunner = (
  args: readonly string[],
  cwd: string,
  input?: string,
) => Promise<{ code: number; stdout: string; stderr: string }>;

/**
 * A table's name, unquoted where the CLI quotes it, when it is one of ours: {@link redact} cuts at the
 * first quote, so a refusal naming a table in quotes would otherwise lose the name.
 */
function unquoteTables(line: string): string {
  return line.replace(/["'`]([A-Za-z][A-Za-z0-9_]*)["'`]/g, (quoted, name: string) =>
    rulingOf(name) ? name : quoted,
  );
}

export function failure(what: string, code: number, stderr: string): Stop {
  const said = stderr
    .replace(ANSI, '')
    .split('\n')
    .map(unquoteTables)
    .map((l) => redact(l.trim()))
    .filter(Boolean)
    .slice(-5)
    .join(' | ');
  return new Stop(`${what} failed (exit ${code})${said ? `: ${said}` : ''}`);
}

/** Stops if the CLI said it chose its deployment some other way than the name it was given. */
export function refuseIgnored(stderr: string): void {
  if (/Ignoring `--/.test(stderr.replace(ANSI, ''))) {
    throw new Stop(
      'the CLI ignored the deployment named and chose one from its environment; nothing was done',
    );
  }
}

/**
 * Runs `body` in an empty temporary folder holding only a `package.json` naming convex: no env file
 * there can choose a deployment for the CLI. The folder goes afterwards, whatever happened.
 */
export async function inCliFolder<T>(body: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'deployment-data-cli-'));
  try {
    const { version } = convexCli();
    await writeFile(
      join(dir, 'package.json'),
      `${JSON.stringify({ private: true, dependencies: { convex: version } })}\n`,
    );
    return await body(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * Proves which deployment the CLI reaches as `--deployment <deployment>`, before anything else is
 * asked of it: it is asked for {@link PROBE}, whose "not found" line names the deployment that
 * answered and its type, which must be the one named and the tier's. Run in {@link inCliFolder}.
 */
export async function proveDeployment(
  deployment: string,
  tier: Tier,
  dir: string,
  run: CliRunner = runCli,
): Promise<{ type: string; name: string }> {
  if (!DEPLOYMENT_NAME.test(deployment)) {
    throw new Stop(
      'name the deployment by its own name (as the dashboard shows it, like happy-animal-123): --prod, prod, dev, local and team:project references are refused',
    );
  }
  const probe = await run(['env', 'get', PROBE, '--deployment', deployment], dir);
  refuseIgnored(probe.stderr);
  if (probe.code !== 0) throw failure('convex env get', probe.code, probe.stderr);
  if (probe.stdout.trim() !== '') {
    throw new Stop(`${PROBE} is set on the deployment; unset it (nothing of it is shown)`);
  }
  const answered = ANSWERED.exec(probe.stderr.replace(ANSI, ''));
  if (!answered) {
    throw new Stop('the CLI didn’t say which deployment answered; nothing was done');
  }
  const [, type, name] = answered as unknown as [string, string, string];
  if (name !== deployment) {
    throw new Stop(`asked for ${deployment}, but ${name} answered; nothing was done`);
  }
  if (type !== CLI_TYPE[tier]) {
    throw new Stop(`${name} is a ${type} deployment, not ${tier}; nothing was done`);
  }
  return { type, name };
}

/** The names set on the deployment called `deployment`, once it is proven the one that answers. */
export function readDeployment(
  deployment: string,
  tier: Tier,
  run: CliRunner = runCli,
): Promise<{ names: string[]; type: string; name: string }> {
  return inCliFolder(async (dir) => {
    const proven = await proveDeployment(deployment, tier, dir, run);
    const listed = await run(['env', 'list', '--names-only', '--deployment', deployment], dir);
    refuseIgnored(listed.stderr);
    if (listed.code !== 0) throw failure('convex env list', listed.code, listed.stderr);
    return { names: parseNames(listed.stdout), ...proven };
  });
}

/**
 * Variables the child never sees. Those that choose a deployment ahead of the CLI's flags: with a
 * deploy key in the environment, CLI 1.50 ignores `--deployment` (a warning on stderr) and lists the
 * key's deployment, so the child runs without them and the deployment checked is the one named.
 * And the refresh's read key, which no child process is ever given.
 */
export const DEPLOYMENT_CHOOSERS: readonly string[] = [
  'REFRESH_SOURCE_KEY',
  'CONVEX_DEPLOY_KEY',
  'CONVEX_DEPLOYMENT_TOKEN',
  'CONVEX_DEPLOYMENT',
  'CONVEX_SELF_HOSTED_URL',
  'CONVEX_SELF_HOSTED_ADMIN_KEY',
];

/** The child's environment: the parent's, less the deployment choosers. */
export function childEnv(parent: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(parent).filter(([name]) => !DEPLOYMENT_CHOOSERS.includes(name)),
  );
}

export function runCli(
  args: readonly string[],
  cwd: string,
  input?: string,
): Promise<{ code: number; stdout: string; stderr: string }> {
  const { bin } = convexCli();
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [bin, ...args], {
      cwd,
      env: childEnv(process.env),
      stdio: 'pipe',
    });
    // A value reaches the CLI on its standard input, never as an argument, so no process list shows
    // it; without one the input is closed at once, as /dev/null would be.
    child.stdin.end(input ?? '');
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d: Buffer) => (stdout += d.toString('utf8')));
    child.stderr.on('data', (d: Buffer) => (stderr += d.toString('utf8')));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code: code ?? 1, stdout, stderr }));
  });
}

/**
 * The preflight's printed report: the three lists (required, owed by launch, optional), and on dev
 * with its switch set what is owed at the handover; the never-set names, warnings, the reminder,
 * and the note that values are the running deployment's to judge;
 * and whether it passed. Required always fails; owed
 * fails only with `launch`, which is production's alone.
 */
export function formatPreflight(
  result: PreflightResult,
  tier: Tier,
  options: { launch?: boolean } = {},
): { lines: string[]; ok: boolean } {
  if (options.launch && tier !== 'production') {
    throw new Stop('--launch is production’s last check before launch');
  }
  const launch = options.launch === true;
  const lines: string[] = [];
  lines.push(`required on ${tier}: ${result.missing.length} missing`);
  for (const m of result.missing) lines.push(`  MISSING  ${m.name}: ${m.why}`);
  lines.push(`owed by launch: ${result.owed.length} unset${launch ? ' (checked: --launch)' : ''}`);
  for (const o of result.owed)
    lines.push(`  ${launch ? 'MISSING' : 'OWED   '}  ${o.name}: ${o.why}`);
  if (result.sharing) {
    lines.push(
      `owed at the handover: ${result.handover.length} unset (${DEV_SHARING_SWITCH} is set: dev uses production’s names until then)`,
    );
    for (const h of result.handover) lines.push(`  HANDOVER ${h.name}: ${h.why}`);
  }
  lines.push(`optional: ${result.off.length} unset`);
  for (const o of result.off) lines.push(`  OFF      ${o.name}: off without it: ${o.why}`);
  for (const f of result.forbidden)
    lines.push(`SET      ${f.name} (never set on ${tier}): ${f.why}`);
  for (const w of result.warnings) lines.push(`warning  ${w}`);
  lines.push(`reminder ${result.reminder}`);
  lines.push(`note     ${SHAPES_NOTE}`);
  const ok =
    result.missing.length === 0 &&
    result.forbidden.length === 0 &&
    (!launch || result.owed.length === 0);
  lines.push(`preflight ${ok ? 'passed' : 'failed'} for ${tier}${launch ? ' at launch' : ''}`);
  return { lines, ok };
}
