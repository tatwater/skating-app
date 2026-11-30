/**
 * **A Ctrl-C during a stage stops the build there** (D369; B05 §11, *What the full run found*).
 *
 * Campaign `naip-20261130`'s first launch was stopped by the founder with a Ctrl-C three seconds in,
 * during select; `run-aerial.sh` then printed `══ tiles` and ran tiles, which refused for want of a
 * manifest, and select's row stayed open for good. The cause is the launch chain, not the stage:
 * `run-aerial.sh` → `pnpm` (on this laptop a version-switching launcher, pnpm 10 starting the
 * workspace's pnpm 12) → `tsx` → the stage's Node. The stage took the signal and exited 130, and the
 * chain above it reported **0** — so `set -e` saw a stage that succeeded.
 *
 * And `tsx`'s own CLI, the stage's parent then, **kills its child outright (SIGKILL) when the child
 * hasn't answered a signal within about 60 ms** — a stage busy in a synchronous `convex run` at the
 * Ctrl-C never got to its handlers, its exit, its row's close or its lock's release. So the stages
 * now run as `node --import tsx` (the package's scripts, held here), with no parent of their own to
 * kill them.
 *
 * Here the chain is real — `run-aerial.sh`, this machine's `pnpm`, the stage scripts' own command,
 * the campaign lock's signal handlers, the run logger and `runCli` — and only the stage's work and its
 * deployment are stand-ins: the row's calls are lines in a file, and the stage waits until it is
 * interrupted. The Ctrl-C goes to the script's whole process group, as a terminal sends it. The
 * laptop's launcher itself is not started here (it switches by the repo root's `packageManager`, and a
 * test in a cached package reads nothing above its own root, D236); its measured answer, 0, is played
 * by a stand-in `pnpm` in front of the real one.
 */

import { spawn, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, describe, expect, test } from 'vitest';

const HERE = dirname(fileURLToPath(import.meta.url));
const PKG = join(HERE, '..');
/** The workspace's root, by name only (never read): its `node_modules/.bin` are the test runner's. */
const ROOT = PKG.replace(/[/\\]scripts[/\\]aerial[/\\]?$/, '');
const require = createRequire(import.meta.url);
/** `--import tsx`, by path: the fixture's workspace has no `node_modules` of its own. */
const TSX_LOADER = pathToFileURL(
  join(dirname(require.resolve('tsx/package.json')), 'dist', 'loader.mjs'),
).href;
const RUN_LOG = require.resolve('@skating/run-log');
const LOCK = join(HERE, 'campaignLock.ts');
const RUN_CLI = join(HERE, 'runCli.ts');

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function until(test: () => boolean, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (test()) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return test();
}

/** The package's own stage scripts. */
const STAGE_SCRIPTS = (
  JSON.parse(readFileSync(join(PKG, 'package.json'), 'utf8')) as { scripts: Record<string, string> }
).scripts;

/**
 * A workspace shaped as the repo's, `@skating/aerial` with two stages, each
 * run by the package's own script for it, pointed at the stand-in stage. `blocked`: select is inside
 * a synchronous call (as in a `convex run`) when the Ctrl-C comes, one that takes a second to give way.
 */
function workspace(blocked = false): { dir: string; events: string; calls: string } {
  const dir = mkdtempSync(join(tmpdir(), 'aerial-interrupt-'));
  dirs.push(dir);
  writeFileSync(join(dir, 'pnpm-workspace.yaml'), 'packages:\n  - aerial\n');
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({ name: 'interrupt-fixture', private: true }),
  );
  const aerial = join(dir, 'aerial');
  mkdirSync(aerial);
  const stage = (name: string) =>
    (STAGE_SCRIPTS[name] as string)
      .replace('--import tsx', `--import ${TSX_LOADER}`)
      .replace(`src/cli/${name}.ts`, `stage.mts ${name}`);
  writeFileSync(
    join(aerial, 'package.json'),
    JSON.stringify({
      name: '@skating/aerial',
      private: true,
      scripts: { select: stage('select'), tiles: stage('tiles') },
    }),
  );
  copyFileSync(join(PKG, 'run-aerial.sh'), join(aerial, 'run-aerial.sh'));
  const events = join(dir, 'events');
  const calls = join(dir, 'calls.jsonl');
  writeFileSync(events, '');
  writeFileSync(calls, '');
  // A stage as the real ones are built: under its campaign's lock (whose handlers turn a signal into
  // an exit), its row opened through the real run logger, its `main` run by `runCli`. Select waits to
  // be interrupted; tiles only says that it ran.
  writeFileSync(
    join(aerial, 'stage.mts'),
    [
      `const { RunLogger } = await import(${JSON.stringify(RUN_LOG)});`,
      `const { releaseOnExit } = await import(${JSON.stringify(LOCK)});`,
      `const { runCli } = await import(${JSON.stringify(RUN_CLI)});`,
      "const { appendFileSync } = await import('node:fs');",
      `const note = (line) => appendFileSync(${JSON.stringify(events)}, line + '\\n');`,
      'const call = (fn, args) => {',
      `  appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ fn, args }) + '\\n');`,
      "  if (fn === 'importRuns:start') return 'run_1';",
      "  if (fn === 'runEvents:append') return { stop: false, markedFailed: false, stored: 1, dropped: 0 };",
      '  return undefined;',
      '};',
      'const name = process.argv[2];',
      'async function main() {',
      "  const unregister = releaseOnExit(process)(() => note(name + ' released its lock'));",
      "  if (name === 'tiles') { note('tiles ran'); unregister(); return 0; }",
      '  const row = new RunLogger({',
      "    kind: 'aerial_select', label: 'fixture', env: {}, call,",
      "    target: { label: 'dev:fixture', isDev: true, isProd: false },",
      '  });',
      '  row.start();',
      "  note('select is up');",
      ...(blocked
        ? [
            "  const { spawnSync } = await import('node:child_process');",
            `  spawnSync(process.execPath, ['-e', 'process.on("SIGINT", () => {}); setTimeout(() => {}, 1500)']);`,
          ]
        : []),
      '  await new Promise((r) => setTimeout(r, 60_000));',
      '  row.succeed();',
      '  unregister();',
      '  return 0;',
      '}',
      'void runCli(main, { name, exitAtOnce: true, onError: () => 1 });',
    ].join('\n'),
  );
  // The stage list the script would ask `tilesRunArgs.ts` for: select, then tiles.
  const stages = join(dir, 'stages');
  writeFileSync(stages, '#!/bin/sh\necho select tiles\n', { mode: 0o755 });
  return { dir, events, calls };
}

/**
 * The operator's environment, not the test runner's: `pnpm test` puts its own pnpm's directory first
 * on `PATH` and sets `npm_*` variables, which make a pnpm started under it skip the version switch the
 * operator's terminal goes through. Both are taken out, so the script meets the `pnpm` a terminal finds.
 * Only the workspace's own `node_modules/.bin` directories go: one elsewhere is the machine's, and on
 * CI (`pnpm/action-setup`) it is where the only `pnpm` lives.
 */
function operatorEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(npm_|pnpm_|PNPM_PACKAGE_NAME$|PNPM_SCRIPT_SRC_DIR$|INIT_CWD$|NODE$)/i.test(k)) continue;
    env[k] = v;
  }
  const workspace = (p: string) => p === ROOT || p.startsWith(`${ROOT}/`);
  env.PATH = (process.env.PATH ?? '')
    .split(':')
    .filter((p) => !(p.endsWith('node_modules/.bin') && workspace(p)))
    .filter((p) => !/[/\\]\.tools[/\\]pnpm[/\\]/.test(p))
    .join(':');
  return env;
}

/**
 * A `pnpm` that does what the operator's launcher was measured doing: runs the real one and reports
 * 0 whatever became of it — so the case holds on a machine (CI) whose `pnpm` reports the interrupt.
 */
function reportsZero(dir: string, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const real = spawnSync('sh', ['-c', 'command -v pnpm'], { encoding: 'utf8', env }).stdout.trim();
  const bin = join(dir, 'launcher-bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'pnpm'), `#!/bin/sh\n"${real}" "$@"\nexit 0\n`, { mode: 0o755 });
  return { ...env, PATH: `${bin}:${env.PATH ?? ''}` };
}

describe('run-aerial.sh, interrupted', () => {
  test('every stage runs as `node --import tsx`, never under the tsx CLI that kills a slow child', () => {
    for (const stage of ['select', 'foliage', 'tiles', 'assemble', 'verify', 'cleanup']) {
      expect(STAGE_SCRIPTS[stage]).toBe(`node --import tsx src/cli/${stage}.ts`);
    }
  });

  const CTRL_C = ['SIGINT', 130, 'Stopped by a signal: SIGINT, a Ctrl-C (exit code 130)'] as const;
  test.each([
    ['a Ctrl-C, the pnpm this machine’s terminal finds', false, false, ...CTRL_C],
    [
      'a Ctrl-C, a pnpm that reports 0 for an interrupted stage, as the laptop’s launcher does',
      true,
      false,
      ...CTRL_C,
    ],
    [
      'a Ctrl-C, the pnpm this machine’s terminal finds, select busy in a synchronous call',
      false,
      true,
      ...CTRL_C,
    ],
    // A `kill` of the job and a closed terminal: the log's own writer outlives them too.
    [
      'a SIGTERM to the job',
      false,
      false,
      'SIGTERM',
      143,
      'Stopped by a signal: SIGTERM (exit code 143)',
    ],
    [
      'a hang-up',
      false,
      false,
      'SIGHUP',
      129,
      'Stopped by a signal: SIGHUP, the terminal closed (exit code 129)',
    ],
  ] as const)(
    'during select, %s: the script stops there, the row is closed failed, nothing else runs',
    async (_, zero, blocked, signal, stopped, said) => {
      const w = workspace(blocked);
      const base = operatorEnv();
      const lines = () => readFileSync(w.events, 'utf8').split('\n').filter(Boolean);
      const child = spawn('bash', [join(w.dir, 'aerial', 'run-aerial.sh'), 'naip-20261130'], {
        cwd: w.dir,
        // Its own process group, as a terminal's foreground job is: the Ctrl-C goes to all of it.
        detached: true,
        stdio: ['ignore', 'ignore', 'ignore'],
        env: {
          ...(zero ? reportsZero(w.dir, base) : base),
          AERIAL_TSX: join(w.dir, 'stages'),
          AERIAL_ENV_FILE: join(w.dir, 'no-env-file'),
          AERIAL_SCRATCH_DIR: join(w.dir, 'scratch'),
          AERIAL_LOCK_DIR: join(w.dir, 'locks'),
          CONVEX_DEPLOYMENT: 'dev:fixture',
        },
      });
      const closed = new Promise<number | null>((done) => child.on('close', (code) => done(code)));
      expect(await until(() => lines().includes('select is up'), 30_000)).toBe(true);
      process.kill(-(child.pid as number), signal);
      const status = await closed;

      // The script stops with the interrupt's status, and tiles never starts.
      expect(status).toBe(stopped);
      expect(lines()).not.toContain('tiles ran');
      // Select took the signal as a stage does: its lock released, its row closed failed, saying so.
      const log = join(w.dir, 'scratch', 'run-naip-20261130.log');
      const said_ = () => (existsSync(log) ? readFileSync(log, 'utf8') : '(no log)');
      expect(lines(), said_()).toContain('select released its lock');
      const finishes = readFileSync(w.calls, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l) as { fn: string; args: Record<string, unknown> })
        .filter((c) => c.fn === 'importRuns:finish');
      expect(finishes).toHaveLength(1);
      expect(finishes[0]?.args).toMatchObject({ status: 'failed', error: said });
      // And the run's log says where it stopped, and never that it was done.
      expect(existsSync(log)).toBe(true);
      const text = readFileSync(log, 'utf8');
      expect(text).toContain('select was stopped');
      expect(text).not.toContain('══ tiles');
      expect(text).not.toMatch(/done —/);
    },
    60_000,
  );
});
