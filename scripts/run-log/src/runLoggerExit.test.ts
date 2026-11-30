/**
 * **The row closes itself when the process ends** (D369, `runLogger.ts`' file comment): in process,
 * through a stand-in hook, for every branch; as a state machine under fast-check, which never
 * double-closes; and in real child processes, one per way a loader can end — the only place an
 * `exit` listener, `process.exit`, an uncaught throw or a signal behave as they will on a laptop.
 */

import type { DeploymentTarget } from './deployment';

import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConvexRunTimeout } from './convexRun';
import {
  DEFAULT_BEAT_MS,
  EXIT_CLOSE_TIMEOUT_MS,
  endedWithoutClosing,
  RUN_LOG_CALL_TIMEOUT_MS,
  RunLogger,
  STOPPED_ERROR,
} from './runLogger';

const DEV: DeploymentTarget = { label: 'dev:fixture', isDev: true, isProd: false };

interface Sent {
  fn: string;
  args: Record<string, unknown>;
  options?: { timeoutMs?: number };
}

/** A deployment: records every call; `answer` says what each append directs; `fail` throws. */
function deployment(
  opts: {
    answer?: () => { stop: boolean; markedFailed: boolean };
    fail?: (fn: string) => boolean;
  } = {},
) {
  const sent: Sent[] = [];
  const call = <T>(fn: string, args: unknown, options?: { timeoutMs?: number }): T => {
    sent.push({ fn, args: args as Record<string, unknown>, options });
    if (opts.fail?.(fn)) throw new ConvexRunTimeout(fn, options?.timeoutMs ?? 0);
    if (fn === 'importRuns:start') return 'run_1' as T;
    if (fn === 'runEvents:append') {
      return { ...(opts.answer?.() ?? { stop: false, markedFailed: false }), stored: 1 } as T;
    }
    return undefined as T;
  };
  const finishes = () => sent.filter((s) => s.fn === 'importRuns:finish');
  return { sent, call, finishes };
}

function open(
  d: ReturnType<typeof deployment>,
  hook: EventEmitter,
  extra: Partial<ConstructorParameters<typeof RunLogger>[0]> = {},
) {
  const warnings: string[] = [];
  const logger = new RunLogger({
    kind: 'aerial_select',
    label: 'fixture',
    target: DEV,
    call: d.call,
    env: {},
    warn: (m) => warnings.push(m),
    exitHook: hook,
    onStop: (() => undefined) as () => never,
    ...extra,
  });
  return { logger, warnings };
}

describe('the close on the way out', () => {
  it('names the exit status, and the signal a shell status stands for', () => {
    expect(endedWithoutClosing(0)).toBe('The process ended without closing its row (exit code 0)');
    expect(endedWithoutClosing(130)).toBe('Stopped by a signal: SIGINT, a Ctrl-C (exit code 130)');
    expect(endedWithoutClosing(129)).toBe(
      'Stopped by a signal: SIGHUP, the terminal closed (exit code 129)',
    );
    expect(endedWithoutClosing(143)).toBe('Stopped by a signal: SIGTERM (exit code 143)');
    expect(endedWithoutClosing('2')).toMatch(/exit code 2\)$/);
    expect(endedWithoutClosing(undefined)).toMatch(/exit code 0\)$/);
    expect(endedWithoutClosing('x')).toMatch(/exit code 0\)$/);
  });

  it('a row still open when the process ends is closed failed, with its line, under the exit’s limit', () => {
    const d = deployment();
    const hook = new EventEmitter();
    const { logger } = open(d, hook);
    logger.start();
    logger.count('items', 3);
    hook.emit('exit', 0);
    const [finish] = d.finishes();
    expect(d.finishes()).toHaveLength(1);
    expect(finish?.args).toMatchObject({
      runId: 'run_1',
      status: 'failed',
      error: 'The process ended without closing its row (exit code 0)',
      counts: [{ name: 'items', value: 3 }],
    });
    expect(finish?.options).toEqual({ timeoutMs: EXIT_CLOSE_TIMEOUT_MS, shielded: true });
    const last = d.sent.at(-1);
    expect(last?.fn).toBe('runEvents:append');
    expect(JSON.stringify(last?.args)).toContain(
      'Failed: The process ended without closing its row (exit code 0)',
    );
    // Heard once: a second exit (or a later close) sends nothing more.
    const n = d.sent.length;
    hook.emit('exit', 1);
    logger.succeed();
    expect(d.sent).toHaveLength(n);
  });

  it('while the rows close, a repeated signal is taken and dropped, and the operator is told', () => {
    const d = deployment();
    const hook = new EventEmitter();
    const { logger, warnings } = open(d, hook);
    logger.start();
    expect(hook.listenerCount('SIGINT')).toBe(0);
    hook.emit('exit', 130);
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
      expect(hook.listenerCount(signal)).toBe(1);
      expect(() => hook.emit(signal)).not.toThrow();
    }
    expect(warnings.join('')).toContain("Closing this run's row before the process ends");
    // With no row left open, an exit takes nothing over.
    const idle = new EventEmitter();
    const quiet = open(deployment(), idle).logger;
    quiet.start();
    quiet.succeed();
    idle.emit('exit', 0);
    expect(idle.listenerCount('SIGINT')).toBe(0);
  });

  it('a row closed by its loader is left alone', () => {
    for (const close of [
      (l: RunLogger) => l.succeed(),
      (l: RunLogger) => l.failed(new Error('a refusal')),
    ]) {
      const d = deployment();
      const hook = new EventEmitter();
      const { logger } = open(d, hook);
      logger.start();
      close(logger);
      const n = d.sent.length;
      hook.emit('exit', 0);
      expect(d.sent).toHaveLength(n);
      expect(d.finishes()).toHaveLength(1);
    }
  });

  it('a refusal before the row opens writes nothing, on the way out or before it', () => {
    const d = deployment({ fail: (fn) => fn === 'importRuns:start' });
    const hook = new EventEmitter();
    const { logger } = open(d, hook);
    logger.start();
    expect(hook.listenerCount('exit')).toBe(0);
    hook.emit('exit', 1);
    expect(d.sent.map((s) => s.fn)).toEqual(['importRuns:start']);
    // And a logger never started is never watched.
    const quiet = deployment();
    open(quiet, hook).logger.flush();
    hook.emit('exit', 1);
    expect(quiet.sent).toEqual([]);
  });

  it('a row the console marked failed keeps its mark: nothing is closed on the way out', () => {
    const d = deployment({ answer: () => ({ stop: false, markedFailed: true }) });
    const hook = new EventEmitter();
    const { logger } = open(d, hook);
    logger.start();
    hook.emit('exit', 0);
    expect(d.finishes()).toEqual([]);
  });

  it('a row the console stopped closed itself before its exit: no second close', () => {
    const d = deployment({ answer: () => ({ stop: true, markedFailed: false }) });
    const hook = new EventEmitter();
    const onStop = vi.fn(() => hook.emit('exit', 130));
    open(d, hook, { onStop: onStop as unknown as () => never }).logger.start();
    expect(onStop).toHaveBeenCalledTimes(1);
    expect(d.finishes()).toHaveLength(1);
    expect(d.finishes()[0]?.args.error).toBe(STOPPED_ERROR);
  });

  it('a close on the way out that doesn’t land is not followed by its line, and nothing escapes', () => {
    const d = deployment({ fail: (fn) => fn === 'importRuns:finish' });
    const hook = new EventEmitter();
    const { logger, warnings } = open(d, hook);
    logger.start();
    expect(() => hook.emit('exit', 1)).not.toThrow();
    expect(d.sent.map((s) => s.fn)).toEqual([
      'importRuns:start',
      'runEvents:append',
      'importRuns:finish',
    ]);
    expect(warnings.join('')).toContain("didn't answer within 20 s");
  });

  it('a warning that itself throws still never escapes the exit', () => {
    const d = deployment({ fail: (fn) => fn === 'importRuns:finish' });
    const hook = new EventEmitter();
    const { logger } = open(d, hook, {
      warn: () => {
        throw new Error('stderr is gone');
      },
    });
    logger.start();
    expect(() => hook.emit('exit', 1)).not.toThrow();
  });

  it('a stderr that is gone (EPIPE) never keeps the close on the way out from landing', () => {
    const d = deployment();
    const hook = new EventEmitter();
    const { logger } = open(d, hook, {
      warn: () => {
        throw Object.assign(new Error('write EPIPE'), { code: 'EPIPE' });
      },
    });
    logger.start();
    hook.emit('exit', 130);
    expect(d.finishes()).toHaveLength(1);
    expect(d.finishes()[0]?.args.error).toBe(
      'Stopped by a signal: SIGINT, a Ctrl-C (exit code 130)',
    );
  });

  it('the exit’s limit is never longer than a call’s own', () => {
    const d = deployment();
    const hook = new EventEmitter();
    const { logger } = open(d, hook, { callTimeoutMs: 5_000, exitCloseTimeoutMs: 9_000 });
    logger.start();
    hook.emit('exit', 0);
    expect(d.finishes()[0]?.options).toEqual({ timeoutMs: 5_000, shielded: true });
  });

  it('many rows, one listener: a process that opens rows one after another piles none up', () => {
    const hook = new EventEmitter();
    const d = deployment();
    for (let i = 0; i < 30; i++) {
      const { logger } = open(d, hook);
      logger.start();
      if (i < 29) logger.succeed();
    }
    expect(hook.listenerCount('exit')).toBe(1);
    hook.emit('exit', 0);
    // Only the one left open is closed on the way out.
    expect(d.finishes().filter((f) => f.args.status === 'failed')).toHaveLength(1);
  });

  it('`exitHook: null` closes nothing on exit', () => {
    const d = deployment();
    const logger = new RunLogger({
      kind: 'aerial_select',
      label: 'fixture',
      target: DEV,
      call: d.call,
      env: {},
      warn: () => {},
      exitHook: null,
    });
    logger.start();
    logger.processExited(0);
    expect(d.finishes()).toHaveLength(1);
    // Called directly it still closes (the hook only decides who calls it); with no hook, nothing
    // was registered on the process either.
    logger.succeed();
    expect(d.finishes()).toHaveLength(1);
  });
});

describe('every call is bounded (a hung call costs one beat, never the stage)', () => {
  it('each call carries one beat as its limit', () => {
    expect(RUN_LOG_CALL_TIMEOUT_MS).toBe(DEFAULT_BEAT_MS);
    const d = deployment();
    const { logger } = open(d, new EventEmitter());
    logger.start();
    logger.flush();
    logger.succeed();
    expect(new Set(d.sent.map((s) => s.options?.timeoutMs))).toEqual(
      new Set([RUN_LOG_CALL_TIMEOUT_MS]),
    );
  });

  it('a call that times out is a warning, and the run carries on to its own close', () => {
    let hung = true;
    const d = deployment({ fail: (fn) => fn === 'importRuns:progress' && hung });
    const { logger, warnings } = open(d, new EventEmitter());
    logger.start();
    logger.count('n', 1);
    expect(() => logger.flush()).not.toThrow();
    expect(warnings.join('')).toContain(
      "progress failed (the import itself is unaffected): convex run importRuns:progress didn't answer within 60 s",
    );
    hung = false;
    logger.count('n', 2);
    logger.flush();
    logger.succeed();
    expect(d.finishes()[0]?.args.status).toBe('succeeded');
  });

  it('a start with the campaign’s keys that times out is not retried without them (it may have landed)', () => {
    const d = deployment({ fail: (fn) => fn === 'importRuns:start' });
    const hook = new EventEmitter();
    const { logger, warnings } = open(d, hook, {
      env: { RUN_CORPUS_PASS: 'full-canonical', RUN_CORPUS_PARENT: 'parent_1' },
    });
    logger.start();
    // One start, never a second row beside one that may have opened; no row, so nothing on exit.
    expect(d.sent.map((s) => s.fn)).toEqual(['importRuns:start']);
    expect(warnings.join('')).toContain(
      "start failed (the import itself is unaffected): convex run importRuns:start didn't answer",
    );
    expect(warnings.join('')).not.toContain("refused the campaign's keys");
    hook.emit('exit', 1);
    expect(d.sent).toHaveLength(1);
  });
});

/** The ways a row's life can go, as the logger is driven. */
type Step =
  | { op: 'flush' }
  | { op: 'succeed' }
  | { op: 'failed' }
  | { op: 'exit'; code: number }
  | { op: 'mark' }
  | { op: 'stop' };

const step: fc.Arbitrary<Step> = fc.oneof(
  fc.constant({ op: 'flush' as const }),
  fc.constant({ op: 'succeed' as const }),
  fc.constant({ op: 'failed' as const }),
  fc.integer({ min: 0, max: 255 }).map((code) => ({ op: 'exit' as const, code })),
  fc.constant({ op: 'mark' as const }),
  fc.constant({ op: 'stop' as const }),
);

describe('the closed / open / marked state machine (fast-check)', () => {
  it('never closes a row twice; an open, unmarked row is always closed once the process exits', () => {
    fc.assert(
      fc.property(fc.boolean(), fc.array(step, { maxLength: 12 }), (opens, steps) => {
        let directive = { stop: false, markedFailed: false };
        let marked = false;
        const d = deployment({
          answer: () => directive,
          fail: (fn) => fn === 'importRuns:start' && !opens,
        });
        const hook = new EventEmitter();
        const { logger } = open(d, hook);
        logger.start();
        let exited = false;
        for (const s of steps) {
          if (s.op === 'exit') {
            hook.emit('exit', s.code);
            exited = true;
          } else if (s.op === 'mark' || s.op === 'stop') {
            directive = { stop: s.op === 'stop', markedFailed: s.op === 'mark' };
            logger.flush();
            if (s.op === 'mark' && d.finishes().length === 0) marked = true;
            directive = { stop: false, markedFailed: false };
          } else if (s.op === 'flush') logger.flush();
          else if (s.op === 'succeed') logger.succeed();
          else logger.failed(new Error('boom'));
        }
        if (!exited) hook.emit('exit', 0);
        const finishes = d.finishes();
        expect(finishes.length).toBeLessThanOrEqual(1);
        if (!opens) expect(finishes).toEqual([]);
        // Open and never marked: whatever happened, the row ends closed.
        if (opens && !marked) expect(finishes).toHaveLength(1);
        // A row marked while open, and never closed by its loader, keeps the mark alone.
        if (opens && marked && finishes.length === 1) {
          expect(String(finishes[0]?.args.error)).not.toMatch(/ended without closing/);
        }
      }),
      { numRuns: 500 },
    );
  });
});

// ── In real processes ──────────────────────────────────────────────────────────────────────────

const HERE = dirname(fileURLToPath(import.meta.url));
const PKG = join(HERE, '..');
const LOGGER = join(HERE, 'runLogger.ts');
const TEE = join(HERE, 'tee.ts');

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/**
 * A loader in a process of its own: it opens a row whose calls are lines in `calls.jsonl`, then
 * does `body`. Resolves with its exit status, its signal, its stderr and every call it made.
 * `interruptSlow`: once the slow call (`slowOn`) is running — its command started, not merely asked
 * for — a Ctrl-C goes to the loader's process group.
 */
async function loader(body: string, setup = '', options = '', interruptSlow = false) {
  const dir = mkdtempSync(join(tmpdir(), 'run-log-exit-'));
  dirs.push(dir);
  const out = join(dir, 'calls.jsonl');
  const slowStarted = join(dir, 'slow-started');
  writeFileSync(out, '');
  const script = join(dir, 'loader.mts');
  writeFileSync(
    script,
    [
      `const { RunLogger } = await import(${JSON.stringify(LOGGER)});`,
      `const { runTeed } = await import(${JSON.stringify(TEE)});`,
      "const { appendFileSync } = await import('node:fs');",
      'let answer = { stop: false, markedFailed: false };',
      'let hangOn = null;',
      'let slowOn = null;',
      'const call = (fn, args, options) => {',
      `  appendFileSync(${JSON.stringify(out)}, JSON.stringify({ fn, args, options }) + '\\n');`,
      '  if (fn === hangOn) {',
      "    const res = runTeed(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], options);",
      "    if (res.timedOut) throw new Error(fn + ' timed out');",
      '  }',
      '  if (fn === slowOn) {',
      // A `convex run` that takes a second and a half, as the real one can.
      `    const slow = "require('node:fs').writeFileSync(" + ${JSON.stringify(JSON.stringify(slowStarted))} + ", ''); setTimeout(() => {}, 1500)";`,
      "    const res = runTeed(process.execPath, ['-e', slow], options);",
      `    appendFileSync(${JSON.stringify(out)}, JSON.stringify({ fn: fn + ' landed', args: { status: res.status, error: res.error?.message ?? null } }) + '\\n');`,
      '  }',
      "  if (fn === 'importRuns:start') return 'run_1';",
      "  if (fn === 'runEvents:append') return { ...answer, stored: 1, dropped: 0 };",
      '  return undefined;',
      '};',
      setup,
      'const logger = new RunLogger({',
      "  kind: 'aerial_select', label: 'fixture', env: {}, call,",
      "  target: { label: 'dev:fixture', isDev: true, isProd: false },",
      '  exitCloseTimeoutMs: 1_000,',
      options,
      '});',
      'logger.start();',
      body,
    ].join('\n'),
  );
  const result = await new Promise<{
    code: number | null;
    signal: NodeJS.Signals | null;
    stderr: string;
  }>((done) => {
    const child = spawn(process.execPath, ['--import', 'tsx', script], {
      cwd: PKG,
      stdio: ['ignore', 'ignore', 'pipe'],
      // Its own process group, as a terminal's job is: a Ctrl-C goes to it and its children.
      detached: true,
    });
    if (interruptSlow) {
      const watch = setInterval(() => {
        if (existsSync(slowStarted)) {
          clearInterval(watch);
          try {
            process.kill(-(child.pid as number), 'SIGINT');
          } catch {
            // gone already
          }
        }
      }, 20);
      child.on('close', () => clearInterval(watch));
    }
    let stderr = '';
    child.stderr?.on('data', (c: Buffer) => {
      stderr += c.toString();
    });
    child.on('close', (code, signal) => done({ code, signal, stderr }));
  });
  const calls = readFileSync(out, 'utf8')
    .split('\n')
    .filter((l) => l !== '')
    .map((l) => JSON.parse(l) as Sent);
  const finishes = calls.filter((c) => c.fn === 'importRuns:finish');
  return { ...result, calls, finishes };
}

/**
 * A `main` awaiting a promise nothing will ever settle, called as the stage CLIs call theirs (never a
 * top-level await, which Node reports as exit 13): a stage left waiting on nothing, which `runCli`
 * then fails loudly.
 */
const NEVER_SETTLES = [
  'async function main() {',
  '  await new Promise(() => {});',
  '  logger.succeed();',
  '}',
  'main().catch(() => { process.exitCode = 1; });',
].join('\n');

describe('in a real process, every way a loader ends', () => {
  it('settles normally: its own close, and nothing on the way out', async () => {
    const r = await loader('await new Promise((r) => setTimeout(r, 20));\nlogger.succeed();');
    expect(r.code).toBe(0);
    expect(r.finishes.map((f) => f.args.status)).toEqual(['succeeded']);
  });

  it('a main that never settles (Node exits 0 with nothing left to wait for): closed failed', async () => {
    const r = await loader(NEVER_SETTLES);
    expect(r.code).toBe(0);
    expect(r.finishes).toHaveLength(1);
    expect(r.finishes[0]?.args).toMatchObject({
      status: 'failed',
      error: 'The process ended without closing its row (exit code 0)',
    });
    expect(r.calls.at(-1)?.fn).toBe('runEvents:append');
  });

  it('`process.exit(1)` mid-run: closed failed, the status kept', async () => {
    const r = await loader('process.exit(1);');
    expect(r.code).toBe(1);
    expect(r.finishes[0]?.args.error).toBe(
      'The process ended without closing its row (exit code 1)',
    );
  });

  it('a deliberate `process.exit(0)` after a clean close: untouched', async () => {
    const r = await loader('logger.succeed();\nprocess.exit(0);');
    expect(r.code).toBe(0);
    expect(r.finishes.map((f) => f.args.status)).toEqual(['succeeded']);
  });

  it('an uncaught exception: closed failed, the stack still printed', async () => {
    const r = await loader("setTimeout(() => { throw new Error('boom from the loader'); }, 10);");
    expect(r.code).toBe(1);
    expect(r.stderr).toContain('boom from the loader');
    expect(r.finishes[0]?.args.error).toMatch(/exit code 1\)$/);
  });

  it('an unhandled rejection: closed failed', async () => {
    const r = await loader("await Promise.reject(new Error('rejected'));");
    expect(r.code).toBe(1);
    expect(r.finishes[0]?.args.status).toBe('failed');
  });

  it('a signal the stage turns into an exit (as `releaseOnExit` does): closed failed, stopped by it', async () => {
    const r = await loader(
      [
        "process.once('SIGTERM', () => process.exit(143));",
        'setInterval(() => {}, 1000);',
        "setTimeout(() => process.kill(process.pid, 'SIGTERM'), 20);",
      ].join('\n'),
    );
    expect(r.code).toBe(143);
    expect(r.finishes[0]?.args.error).toBe('Stopped by a signal: SIGTERM (exit code 143)');
  });

  it('a signal left to Node’s default ends the process with no `exit`: the row stays open (as SIGKILL’s does)', async () => {
    const r = await loader(
      [
        'setInterval(() => {}, 1000);',
        "setTimeout(() => process.kill(process.pid, 'SIGTERM'), 20);",
      ].join('\n'),
    );
    expect(r.signal).toBe('SIGTERM');
    expect(r.finishes).toEqual([]);
  });

  it('a row the console stopped: its own close and exit 130, never a second close', async () => {
    const r = await loader(NEVER_SETTLES, 'answer = { stop: true, markedFailed: false };');
    expect(r.code).toBe(130);
    expect(r.finishes.map((f) => f.args.error)).toEqual([STOPPED_ERROR]);
  });

  it('a row the console marked failed: the mark stands, nothing closed on the way out', async () => {
    const r = await loader(NEVER_SETTLES, 'answer = { stop: false, markedFailed: true };');
    expect(r.code).toBe(0);
    expect(r.finishes).toEqual([]);
  });

  it('a deployment that hangs on the close made on the way out: the exit still comes, bounded', async () => {
    const started = Date.now();
    const r = await loader('process.exit(1);', "hangOn = 'importRuns:finish';");
    expect(r.code).toBe(1);
    // The finish was tried under the exit's limit and given up; no line followed it.
    expect(r.finishes).toHaveLength(1);
    expect(r.finishes[0]?.options).toEqual({ timeoutMs: 1_000, shielded: true });
    expect(r.calls.at(-1)?.fn).toBe('importRuns:finish');
    expect(r.stderr).toContain('importRuns:finish timed out');
    expect(Date.now() - started).toBeLessThan(15_000);
  });

  it('a second Ctrl-C during the close on the way out: taken and dropped, and the close still lands', async () => {
    const r = await loader(
      [
        "process.once('SIGINT', () => process.exit(130));",
        'setInterval(() => {}, 1000);',
        "setTimeout(() => process.kill(-process.pid, 'SIGINT'), 20);",
      ].join('\n'),
      "slowOn = 'importRuns:finish';",
      '  exitCloseTimeoutMs: 10_000,',
      true,
    );
    expect(r.code).toBe(130);
    expect(r.stderr).toContain("Closing this run's row before the process ends");
    expect(r.finishes).toHaveLength(1);
    expect(r.finishes[0]?.options).toEqual({ timeoutMs: 10_000, shielded: true });
    // The second Ctrl-C reached neither the process nor the call: the close ran to its end.
    expect(r.calls.find((c) => c.fn === 'importRuns:finish landed')?.args).toEqual({
      status: 0,
      error: null,
    });
    expect(r.calls.at(-1)?.fn).toBe('runEvents:append');
  });

  it('a call that hangs mid-run is given up after its limit, and the loader carries on to its close', async () => {
    const r = await loader(
      [
        "logger.count('n', 1);",
        'logger.flush();',
        "process.stderr.write('carried on\\n');",
        'logger.succeed();',
      ].join('\n'),
      "hangOn = 'importRuns:progress';",
      // A second, not the beat, so the test is quick; the mechanism is the one a beat bounds.
      '  callTimeoutMs: 1_000,',
    );
    expect(r.code).toBe(0);
    expect(r.stderr).toContain('progress failed (the import itself is unaffected)');
    expect(r.stderr).toContain('carried on');
    expect(r.finishes.map((f) => f.args.status)).toEqual(['succeeded']);
  });
});
