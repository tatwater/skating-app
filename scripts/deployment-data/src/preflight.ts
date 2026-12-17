/**
 * **The preflight** (B07 §3.1): the variables a tier needs, against the names set on a deployment.
 * By name only — no value enters this process, its output, or an error:
 *
 * - The names come from `convex env list --names-only` (CLI 1.50.0), run as a child process. The CLI
 *   fetches the variables to list them, so their values pass through *its* memory, but it prints
 *   only names in that mode, and nothing of the values reaches this process.
 * - Its output is accepted only as lines that are each a variable name. Any other line stops the run
 *   without showing it: if a future CLI ignored the flag and printed `NAME=value`, no value is shown.
 * - Its error output is shown only after `redact` (quotes, ids and addresses taken out).
 */

import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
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

/**
 * The CLI's entry point (this package's own `convex`) and the folder it runs in: `@skating/convex`'s,
 * whose project and login `--prod` and `--deployment` resolve against.
 */
export function convexCli(): { cwd: string; bin: string } {
  const here = dirname(fileURLToPath(import.meta.url));
  const pkg = createRequire(import.meta.url).resolve('convex/package.json');
  return { cwd: resolve(here, '../../../packages/convex'), bin: join(dirname(pkg), 'bin/main.js') };
}

/** Runs `convex env list --names-only` with the target's flags and returns the names. */
export async function readDeploymentNames(
  targetArgs: readonly string[],
  run: (
    args: readonly string[],
  ) => Promise<{ code: number; stdout: string; stderr: string }> = runCli,
): Promise<string[]> {
  const { code, stdout, stderr } = await run(['env', 'list', '--names-only', ...targetArgs]);
  if (code !== 0) {
    const said = stderr
      .split('\n')
      .map((l) => redact(l.trim()))
      .filter(Boolean)
      .slice(-5)
      .join(' | ');
    throw new Stop(`convex env list failed (exit ${code})${said ? `: ${said}` : ''}`);
  }
  return parseNames(stdout);
}

/**
 * Variables the child never sees. Those that choose a deployment ahead of the CLI's flags: with a
 * deploy key in the environment, CLI 1.50 ignores `--prod` (a warning on stderr) and lists the key's
 * deployment, so the child runs without them and the deployment checked is the one the flags name.
 * And the refresh's read key, which no child process is ever given.
 */
export const DEPLOYMENT_CHOOSERS: readonly string[] = [
  'REFRESH_SOURCE_KEY',
  'CONVEX_DEPLOY_KEY',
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

function runCli(
  args: readonly string[],
): Promise<{ code: number; stdout: string; stderr: string }> {
  const { cwd, bin } = convexCli();
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [bin, ...args], {
      cwd,
      env: childEnv(process.env),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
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
