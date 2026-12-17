/**
 * **Offline codegen can't reach a real deployment** (2026-12-16). CI's codegen check used to be four
 * raw lines — `convex init`, `convex env set` of a placeholder Clerk issuer, `convex dev --once`, a
 * diff — and they were copied by hand into a folder whose `.env.local` named dev: `init` kept dev,
 * and the placeholder replaced dev's real issuer. `packages/convex/scripts/codegen-check.mjs` is now
 * the one way to run them, and it refuses first.
 *
 * Two halves:
 *
 * - **The script refuses**, run for real against a stand-in `convex` on the `PATH` that logs every
 *   call: a refusal must come before any `convex` command (or, after `init`, before `env set`), name
 *   the variable, and never print its value. The values here are made up.
 * - **Nothing goes around it**: CI's step runs it, and no other tracked file carries the raw
 *   `env set` of the issuer to be copied again.
 *
 * Here rather than in `packages/convex` because it reads the repo (the workflow, every tracked
 * file), which only this uncached package may do (D236).
 */

import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { parse } from 'yaml';

const REPO = resolve(__dirname, '../../..');
const SCRIPT = join(REPO, 'packages/convex/scripts/codegen-check.mjs');
const ISSUER_SET = ['env set', 'CLERK_JWT_ISSUER_DOMAIN'].join(' ');

/** Made-up values, assembled at runtime so no literal here could ever pass for a real one. */
const FAKE = {
  cloud: ['dev', ['made', 'up', 'deployment', '123'].join('-')].join(':'),
  key: ['dev', 'made-up', ['key', 'not', 'real'].join('_')].join(':'),
  url: ['https://', 'made-up-self-hosted', '.example.invalid'].join(''),
  /** A real-looking deployment name behind an `anonymous:` prefix: the CLI targets the name. */
  posing: ['anonymous', ['made', 'up', 'bee', '397'].join('-')].join(':'),
  local: ['local', ['made', 'up', 'local'].join('-')].join(':'),
  typed: ['dev', 'anonymous-made-up'].join(':'),
};

/**
 * The stand-in CLI: logs each call (its arguments and `CONVEX_AGENT_MODE`) and does what the test
 * asks — `init` writes the `.env.local` in `FAKE_INIT_WRITES`, `env set` answers with the notice
 * `FAKE_ENV_SET_SAYS`, `dev --once` touches `_generated` when `FAKE_DEV_DRIFTS` is set.
 */
const FAKE_CONVEX = `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ args: process.argv.slice(2), mode: process.env.CONVEX_AGENT_MODE }) + '\\n');
const [cmd, sub] = process.argv.slice(2);
if (cmd === 'init') {
  if (process.env.FAKE_INIT_WRITES) fs.writeFileSync('.env.local', process.env.FAKE_INIT_WRITES + '\\n');
  fs.mkdirSync('.convex', { recursive: true });
  // As the real one does: a tsconfig in the functions folder, when there is none.
  const tsconfig = path.join('convex', 'tsconfig.json');
  if (!fs.existsSync(tsconfig)) fs.writeFileSync(tsconfig, '{}\\n');
}
if (cmd === 'env' && sub === 'set') {
  console.error('✔ Successfully set CLERK_JWT_ISSUER_DOMAIN' + (process.env.FAKE_ENV_SET_SAYS ?? ''));
}
if (cmd === 'dev' && process.env.FAKE_DEV_DRIFTS) {
  fs.appendFileSync(path.join('convex', '_generated', 'api.d.ts'), '// drift\\n');
}
`;

let dir: string;
let pkg: string;
let log: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'codegen-check-'));
  pkg = join(dir, 'pkg');
  mkdirSync(join(pkg, 'scripts'), { recursive: true });
  mkdirSync(join(pkg, 'convex', '_generated'), { recursive: true });
  copyFileSync(SCRIPT, join(pkg, 'scripts', 'codegen-check.mjs'));
  writeFileSync(join(pkg, 'convex', '_generated', 'api.d.ts'), 'export {};\n');
  // A repo of its own, so the script's diff has something committed to compare with.
  const git = (...args: string[]) => execFileSync('git', args, { cwd: pkg, stdio: 'ignore' });
  git('init', '-q');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'add', '.');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'base');
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'convex'), FAKE_CONVEX);
  chmodSync(join(bin, 'convex'), 0o755);
  log = join(dir, 'calls.log');
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** The environment the script runs in: this one, minus anything Convex, plus the stand-in first. */
function envWith(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) if (!k.startsWith('CONVEX_')) env[k] = v;
  return {
    ...env,
    PATH: `${join(dir, 'bin')}:${process.env.PATH ?? ''}`,
    FAKE_LOG: log,
    FAKE_INIT_WRITES: 'CONVEX_DEPLOYMENT=anonymous:anonymous-agent',
    FAKE_ENV_SET_SAYS: ' (on anonymous deployment anonymous-agent)',
    ...extra,
  };
}

function runScript(env: NodeJS.ProcessEnv) {
  const r = spawnSync('node', [join(pkg, 'scripts', 'codegen-check.mjs')], {
    cwd: pkg,
    env,
    encoding: 'utf8',
  });
  const calls = existsSync(log)
    ? readFileSync(log, 'utf8')
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l) as { args: string[]; mode: string })
    : [];
  return { status: r.status, out: `${r.stdout}${r.stderr}`, calls };
}

const commands = (calls: { args: string[] }[]) => calls.map((c) => c.args.slice(0, 2).join(' '));

describe('codegen-check refuses a real deployment before any convex command', () => {
  test.each([
    ['.env.local', `CONVEX_DEPLOYMENT=${FAKE.cloud}`, 'CONVEX_DEPLOYMENT'],
    ['.env.local', `CONVEX_DEPLOYMENT="${FAKE.cloud}" # dev`, 'CONVEX_DEPLOYMENT'],
    // The CLI takes the name from the last segment: an `anonymous:` prefix proves nothing.
    ['.env.local', `CONVEX_DEPLOYMENT=${FAKE.posing}`, 'CONVEX_DEPLOYMENT'],
    ['.env.local', `CONVEX_DEPLOYMENT=${FAKE.typed}`, 'CONVEX_DEPLOYMENT'],
    ['.env.local', `CONVEX_DEPLOYMENT=${FAKE.local}`, 'CONVEX_DEPLOYMENT'],
    // Lines dotenv reads and a plain parser might not: fail closed.
    ['.env.local', `CONVEX_DEPLOYMENT: ${FAKE.cloud}`, 'CONVEX_DEPLOYMENT'],
    ['.env.local', `A=1\rCONVEX_DEPLOYMENT=${FAKE.cloud}`, 'CONVEX_DEPLOYMENT'],
    ['.env.local', `# CONVEX_DEPLOYMENT=${FAKE.cloud}`, 'CONVEX_DEPLOYMENT'],
    ['.env.local', `CONVEX_DEPLOYMENT='${FAKE.cloud}\n'`, 'CONVEX_DEPLOYMENT'],
    [
      '.env.local',
      `CONVEX_DEPLOYMENT=anonymous:anonymous-agent\nCONVEX_DEPLOY_KEY=${FAKE.key}`,
      'CONVEX_DEPLOY_KEY',
    ],
    [
      '.env.local',
      `CONVEX_DEPLOYMENT=anonymous:anonymous-agent\nCONVEX_DEPLOYMENT=${FAKE.cloud}`,
      'CONVEX_DEPLOYMENT',
    ],
    ['.env.local', `CONVEX_DEPLOYMENT_TOKEN=${FAKE.key}`, 'CONVEX_DEPLOYMENT_TOKEN'],
    ['.env.local', `CONVEX_SELF_HOSTED_URL=${FAKE.url}`, 'CONVEX_SELF_HOSTED_URL'],
    ['.env', `CONVEX_DEPLOYMENT=${FAKE.cloud}`, 'CONVEX_DEPLOYMENT'],
    ['.env', `export CONVEX_SELF_HOSTED_ADMIN_KEY=${FAKE.key}`, 'CONVEX_SELF_HOSTED_ADMIN_KEY'],
  ])('a %s with %j', (file, content, name) => {
    writeFileSync(join(pkg, file), `${content}\n`);
    const { status, out, calls } = runScript(envWith());
    expect(status).toBe(2);
    expect(calls).toEqual([]);
    expect(out).toContain(name);
    expect(out).toContain(`packages/convex/${file}`);
    for (const value of Object.values(FAKE)) expect(out).not.toContain(value);
  });

  test.each([
    ['empty', ''],
    ['holding other lines', 'CONVEX_URL=http://127.0.0.1:3210\n# a note\n'],
  ])('a .env.local already here that names no deployment: %s', (_, content) => {
    writeFileSync(join(pkg, '.env.local'), content);
    const { status, out, calls } = runScript(envWith());
    expect(status).toBe(2);
    expect(calls).toEqual([]);
    expect(out).toContain('CONVEX_DEPLOYMENT');
    // Refused, and never deleted: it was there first.
    expect(readFileSync(join(pkg, '.env.local'), 'utf8')).toBe(content);
  });

  test.each([
    ['CONVEX_DEPLOYMENT', FAKE.cloud],
    ['CONVEX_DEPLOYMENT', 'anonymous:anonymous-agent'],
    ['CONVEX_DEPLOY_KEY', FAKE.key],
    ['CONVEX_DEPLOYMENT_TOKEN', FAKE.key],
    ['CONVEX_SELF_HOSTED_URL', FAKE.url],
    ['CONVEX_SELF_HOSTED_ADMIN_KEY', FAKE.key],
  ])('%s set in the environment', (name, value) => {
    const { status, out, calls } = runScript(envWith({ [name]: value }));
    expect(status).toBe(2);
    expect(calls).toEqual([]);
    expect(out).toContain(name);
    expect(out).not.toContain(value);
  });
});

describe('codegen-check checks again after init, before anything is written', () => {
  test.each([
    ['a cloud deployment', FAKE.cloud],
    ['a real name behind an anonymous prefix', FAKE.posing],
  ])('stops before env set when init leaves %s', (_, value) => {
    const { status, out, calls } = runScript(
      envWith({ FAKE_INIT_WRITES: `CONVEX_DEPLOYMENT=${value}` }),
    );
    expect(status).toBe(2);
    expect(commands(calls)).toEqual(['init']);
    expect(out).toContain('CONVEX_DEPLOYMENT');
    expect(out).not.toContain(value);
  });

  test('stops before env set when init leaves an unreadable line', () => {
    const { status, out, calls } = runScript(
      envWith({ FAKE_INIT_WRITES: `CONVEX_DEPLOYMENT: ${FAKE.cloud}` }),
    );
    expect(status).toBe(2);
    expect(commands(calls)).toEqual(['init']);
    expect(out).toContain('plain NAME=value');
    expect(out).not.toContain(FAKE.cloud);
  });

  test('stops before env set when init leaves no .env.local', () => {
    const { status, calls } = runScript(envWith({ FAKE_INIT_WRITES: '' }));
    expect(status).toBe(2);
    expect(commands(calls)).toEqual(['init']);
  });

  test.each([
    ' (on dev deployment made-up-deployment-123)',
    ' (on local deployment made-up-local)',
    ' (on anonymous deployment made-up-bee-397)',
  ])('stops before the push when env set says %j', (says) => {
    const { status, out, calls } = runScript(envWith({ FAKE_ENV_SET_SAYS: says }));
    expect(status).toBe(2);
    expect(commands(calls)).toEqual(['init', 'env set']);
    expect(out).toContain('did not say it wrote to an anonymous deployment');
  });
});

describe('codegen-check, all the way through', () => {
  test('runs init, env set, dev --once in anonymous mode, and passes on matching codegen', () => {
    const { status, out, calls } = runScript(envWith());
    expect(status, out).toBe(0);
    expect(commands(calls)).toEqual(['init', 'env set', 'dev --once']);
    expect(calls.every((c) => c.mode === 'anonymous')).toBe(true);
    expect(calls[1]?.args).toEqual([
      'env',
      'set',
      'CLERK_JWT_ISSUER_DOMAIN',
      'https://placeholder.clerk.accounts.dev',
    ]);
    // The CLI's own output is shown, not swallowed.
    expect(out).toContain('Successfully set CLERK_JWT_ISSUER_DOMAIN');
  });

  test('leaves nothing it created, on a pass or a refusal after init, and keeps what was there', () => {
    const made = ['.env.local', '.convex', join('convex', 'tsconfig.json')].map((p) =>
      join(pkg, p),
    );
    expect(runScript(envWith()).status).toBe(0);
    for (const path of made) expect(existsSync(path)).toBe(false);
    expect(runScript(envWith({ FAKE_INIT_WRITES: `CONVEX_DEPLOYMENT=${FAKE.cloud}` })).status).toBe(
      2,
    );
    for (const path of made) expect(existsSync(path)).toBe(false);
    writeFileSync(made[0] as string, 'CONVEX_DEPLOYMENT=anonymous:anonymous-agent\n');
    mkdirSync(made[1] as string);
    writeFileSync(made[2] as string, '{"kept": true}\n');
    expect(runScript(envWith()).status).toBe(0);
    for (const path of made) expect(existsSync(path)).toBe(true);
    expect(readFileSync(made[2] as string, 'utf8')).toContain('kept');
  });

  test.each([
    'CONVEX_DEPLOYMENT=anonymous:anonymous-agent',
    'CONVEX_DEPLOYMENT=anonymous-agent',
    'export CONVEX_DEPLOYMENT="anonymous:anonymous-agent" # an earlier run',
  ])('takes a .env.local that names only an anonymous deployment: %j', (line) => {
    writeFileSync(
      join(pkg, '.env.local'),
      `# Deployment used by convex dev\n${line}\nCONVEX_URL=http://127.0.0.1:3210\n`,
    );
    const { status, calls } = runScript(envWith());
    expect(status).toBe(0);
    expect(commands(calls)).toEqual(['init', 'env set', 'dev --once']);
  });

  test('fails when the generated files drift from what is committed', () => {
    const { status, out } = runScript(envWith({ FAKE_DEV_DRIFTS: '1' }));
    expect(status).toBe(1);
    expect(out).toContain('// drift');
  });
});

describe('nothing goes around it', () => {
  test('CI’s codegen step runs the script, in the Convex package', () => {
    type Step = { name?: string; run?: string; 'working-directory'?: string };
    const workflow = parse(readFileSync(join(REPO, '.github/workflows/ci.yml'), 'utf8')) as {
      jobs: Record<string, { steps?: Step[] }>;
    };
    const steps = Object.values(workflow.jobs).flatMap((j) => j.steps ?? []);
    const codegen = steps.filter(
      (s) => s.run?.includes('convex/_generated') || s.run?.includes('codegen:check'),
    );
    expect(codegen).toHaveLength(1);
    expect(codegen[0]?.run?.trim()).toBe('pnpm codegen:check');
    expect(codegen[0]?.['working-directory']).toBe('packages/convex');
    const scripts = (
      JSON.parse(readFileSync(join(REPO, 'packages/convex/package.json'), 'utf8')) as {
        scripts: Record<string, string>;
      }
    ).scripts;
    expect(scripts['codegen:check']).toBe('node scripts/codegen-check.mjs');
  });

  test('no other tracked file sets the Clerk issuer raw', () => {
    // `--untracked`, so a file not yet added is held too.
    const files = execFileSync('git', ['grep', '--untracked', '-l', '-F', ISSUER_SET], {
      cwd: REPO,
      encoding: 'utf8',
    }).trim();
    // Paths only, never the lines. The script is the one place it may be said (this file builds the
    // phrase at runtime, so it can't match itself).
    expect(files.split('\n')).toEqual(['packages/convex/scripts/codegen-check.mjs']);
  });
});
