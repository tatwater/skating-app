/**
 * A stand-in deployment for the loaders' tests (B01-8d-2), as `@skating/run-log/testing`:
 * `convexRun` mocked, the logger's clock driven by the batches, and the run's counts read back as
 * the server would keep them. Test-only; no loader imports it, and nothing in it reaches a
 * deployment.
 */

import type { convexRun } from '@skating/run-log';
import type { Mock } from 'vitest';

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';

type Call = Mock<typeof convexRun>;

/** What `process.exit` throws under the harness, so a loader's refusal ends the test, not vitest. */
export class Exited extends Error {
  constructor(readonly code: number | string | null | undefined) {
    super(`exit ${code}`);
  }
}

export interface Harness {
  /** The test's scratch directory. */
  dir(): string;
  /** Move the logger's clock on. */
  tick(ms: number): void;
}

interface Hooks {
  beforeEach(fn: () => void): void;
  afterEach(fn: () => void): void;
  vi: {
    spyOn: typeof import('vitest').vi.spyOn;
    stubEnv: typeof import('vitest').vi.stubEnv;
    unstubAllEnvs: typeof import('vitest').vi.unstubAllEnvs;
    restoreAllMocks: typeof import('vitest').vi.restoreAllMocks;
  };
}

/**
 * A dev deployment, a scratch directory, a quiet stderr, a `process.exit` that throws
 * {@link Exited}, and a clock the batches move.
 */
export function useLoaderHarness(call: Call, { beforeEach, afterEach, vi }: Hooks): Harness {
  let dir = '';
  let clock = 0;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'run-log-loader-'));
    clock = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => clock);
    vi.stubEnv('CONVEX_DEPLOYMENT', 'dev:fixture');
    vi.stubEnv('CONVEX_DEPLOY_KEY', undefined);
    vi.stubEnv('RUN_CORPUS_PASS', undefined);
    vi.stubEnv('RUN_CORPUS_PARENT', undefined);
    vi.stubEnv('RUN_TARGET_TIER', undefined);
    vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    vi.spyOn(process, 'exit').mockImplementation(((code?: number | string | null) => {
      throw new Exited(code);
    }) as typeof process.exit);
    call.mockReset();
    process.exitCode = undefined;
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    process.exitCode = undefined;
  });
  return {
    dir: () => dir,
    tick: (ms) => {
      clock += ms;
    },
  };
}

export interface Server {
  /** The loader's write. */
  mutation: string;
  /** Each batch's answer, by its index; throw to fail the batch. */
  answer: (batch: number, args: unknown) => unknown;
  /** How long a batch takes, on the logger's clock. */
  msPerBatch?: number;
  /** A logger call that throws (the bookkeeping unreachable, the write fine). */
  failing?: string;
  /** What the deployment says it is. */
  tier?: 'production' | 'dev' | null;
}

/**
 * Answer the logger's calls as a deployment does, and the loader's write by `answer`. The deployment
 * says it is `tier` (`dev` by default) when asked (`deployment:current`).
 */
export function serve(
  call: Call,
  harness: Harness,
  { mutation, answer, msPerBatch = 1_000, failing, tier = 'dev' }: Server,
): void {
  let batch = 0;
  call.mockImplementation(((fn: string, args: unknown) => {
    if (fn === failing) throw new Error(`${fn} unreachable`);
    if (fn === 'deployment:current') return { tier };
    if (fn === 'importRuns:start') return 'run1';
    if (fn === mutation) {
      harness.tick(msPerBatch);
      return answer(batch++, args);
    }
    if (fn === 'runEvents:append')
      return { stop: false, markedFailed: false, stored: 1, dropped: 0 };
    return undefined;
  }) as typeof convexRun);
}

// biome-ignore lint/suspicious/noExplicitAny: a test reads the loose JSON it sent.
export type Sent = Record<string, any>;

/** The arguments of every call to `fn`. */
export const callsTo = (call: Call, fn: string): Sent[] =>
  call.mock.calls.filter(([name]) => name === fn).map(([, args]) => args as Sent);

/** The run's counts as the server keeps them: each report's replace-by-name, merged in order. */
export function recordedCounts(call: Call): Record<string, number> {
  const counts = new Map<string, number>();
  for (const [fn, args] of call.mock.calls) {
    if (fn !== 'importRuns:progress' && fn !== 'importRuns:finish') continue;
    for (const c of (args as { counts: { name: string; value: number }[] }).counts) {
      counts.set(c.name, c.value);
    }
  }
  return Object.fromEntries([...counts].sort(([a], [b]) => a.localeCompare(b)));
}

/** The `beat` lines the run's log received. */
export const beatLines = (call: Call): { kind: string; text: string }[] =>
  callsTo(call, 'runEvents:append').flatMap((a) =>
    (a.events as { kind: string; text: string }[]).filter((e) => e.kind === 'beat'),
  );
