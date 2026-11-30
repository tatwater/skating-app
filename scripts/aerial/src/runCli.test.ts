import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { type CliProcess, runCli, UNFINISHED_EXIT, unfinishedLine } from './runCli';

/** A process stand-in: `beforeExit` is emitted by the test; `exit` and stderr are recorded. */
function fakeProcess() {
  const emitter = new EventEmitter();
  const exits: number[] = [];
  let stderr = '';
  const proc: CliProcess & { emitter: EventEmitter } = {
    emitter,
    once: (event, listener) => emitter.once(event, listener),
    off: (event, listener) => emitter.off(event, listener),
    exit: (code) => {
      exits.push(code);
    },
    exitCode: undefined,
    stderr: {
      write: (text: string) => {
        stderr += text;
        return true;
      },
    },
  };
  return { proc, exits, stderr: () => stderr };
}

describe('runCli', () => {
  it('a main that settles: its status, when the loop empties; the guard gone', async () => {
    const f = fakeProcess();
    await runCli(async () => 3, { name: 'x', onError: () => 9, proc: f.proc });
    expect(f.proc.exitCode).toBe(3);
    expect(f.exits).toEqual([]);
    expect(f.proc.emitter.listenerCount('beforeExit')).toBe(0);
    // A loop that then empties is the ordinary end: nothing said.
    f.proc.emitter.emit('beforeExit');
    expect(f.stderr()).toBe('');
  });

  it('a main that resolves nothing exits 0; with exitAtOnce, at once', async () => {
    const f = fakeProcess();
    await runCli(async () => undefined, { name: 'x', onError: () => 9, proc: f.proc });
    expect(f.proc.exitCode).toBe(0);
    const g = fakeProcess();
    await runCli(async () => 2, { name: 'x', onError: () => 9, exitAtOnce: true, proc: g.proc });
    expect(g.exits).toEqual([2]);
  });

  it('a main that throws: onError says why and gives the status', async () => {
    const f = fakeProcess();
    const seen: unknown[] = [];
    await runCli(
      async () => {
        throw new Error('refused');
      },
      {
        name: 'x',
        onError: (e) => {
          seen.push(e);
          return 1;
        },
        exitAtOnce: true,
        proc: f.proc,
      },
    );
    expect((seen[0] as Error).message).toBe('refused');
    expect(f.exits).toEqual([1]);
    expect(f.proc.emitter.listenerCount('beforeExit')).toBe(0);
  });

  it('a main still pending when the loop empties: says it ended without finishing, exits non-zero', () => {
    const f = fakeProcess();
    void runCli(() => new Promise<number>(() => {}), {
      name: 'select',
      onError: () => 9,
      proc: f.proc,
    });
    f.proc.emitter.emit('beforeExit');
    expect(f.stderr()).toBe(unfinishedLine('select'));
    expect(f.stderr()).toContain('[select] ended without finishing');
    expect(f.exits).toEqual([UNFINISHED_EXIT]);
    expect(UNFINISHED_EXIT).not.toBe(0);
  });
});

// ── In a real process ──────────────────────────────────────────────────────────────────────────

const HERE = dirname(fileURLToPath(import.meta.url));
const PKG = join(HERE, '..');
const RUN_CLI = join(HERE, 'runCli.ts');
/** The real run logger, by path: the script lives in a temporary directory, outside the workspace. */
const RUN_LOG = createRequire(import.meta.url).resolve('@skating/run-log');

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A stage CLI in a process of its own, its row's calls lines in a file, run through `runCli`. */
async function stage(main: string) {
  const dir = mkdtempSync(join(tmpdir(), 'aerial-cli-'));
  dirs.push(dir);
  const out = join(dir, 'calls.jsonl');
  writeFileSync(out, '');
  const script = join(dir, 'stage.mts');
  writeFileSync(
    script,
    [
      `const { runCli } = await import(${JSON.stringify(RUN_CLI)});`,
      `const { RunLogger } = await import(${JSON.stringify(RUN_LOG)});`,
      "const { appendFileSync } = await import('node:fs');",
      'const call = (fn, args) => {',
      `  appendFileSync(${JSON.stringify(out)}, JSON.stringify({ fn, args }) + '\\n');`,
      "  if (fn === 'importRuns:start') return 'run_1';",
      "  if (fn === 'runEvents:append') return { stop: false, markedFailed: false, stored: 1, dropped: 0 };",
      '  return undefined;',
      '};',
      'const row = new RunLogger({',
      "  kind: 'aerial_select', label: 'fixture', env: {}, call,",
      "  target: { label: 'dev:fixture', isDev: true, isProd: false },",
      '});',
      `async function main() {\n${main}\n}`,
      "void runCli(main, { name: 'select', onError: () => 1 });",
    ].join('\n'),
  );
  const result = await new Promise<{ code: number | null; stderr: string }>((done) => {
    const child = spawn(process.execPath, ['--import', 'tsx', script], {
      cwd: PKG,
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let stderr = '';
    child.stderr?.on('data', (c: Buffer) => {
      stderr += c.toString();
    });
    child.on('close', (code) => done({ code, stderr }));
  });
  const finishes = readFileSync(out, 'utf8')
    .split('\n')
    .filter((l) => l !== '')
    .map((l) => JSON.parse(l) as { fn: string; args: Record<string, unknown> })
    .filter((c) => c.fn === 'importRuns:finish');
  return { ...result, finishes };
}

describe('a stage CLI, in a real process', () => {
  it('whose main awaits a promise nothing will settle: exits non-zero, says so, its row closed failed', async () => {
    const r = await stage('row.start();\nawait new Promise(() => {});\nrow.succeed();');
    expect(r.code).toBe(UNFINISHED_EXIT);
    expect(r.stderr).toContain('[select] ended without finishing');
    expect(r.finishes).toHaveLength(1);
    expect(r.finishes[0]?.args).toMatchObject({
      status: 'failed',
      error: `The process ended without closing its row (exit code ${UNFINISHED_EXIT})`,
    });
  });

  it('whose main finishes: exits 0, its own close the only one', async () => {
    const r = await stage(
      'row.start();\nawait new Promise((r) => setTimeout(r, 20));\nrow.succeed();',
    );
    expect(r.code).toBe(0);
    expect(r.stderr).toBe('');
    expect(r.finishes.map((f) => f.args.status)).toEqual(['succeeded']);
  });
});
