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

/** What a test stubs the environment with: vitest's own. */
type StubEnv = typeof import('vitest').vi.stubEnv;

/**
 * **The deployment the CLI would choose, and nothing else**: `CONVEX_DEPLOYMENT` as given, and the
 * other four variables the CLI chooses by held empty, so a `packages/convex/.env.local` on the
 * machine running the test (a deploy key in it, say) can't choose instead, as it can't for the CLI
 * (run-log's `selectDeployment`). No campaign hold either.
 */
export function chooseDeployment(stubEnv: StubEnv, convexDeployment: string): void {
  stubEnv('CONVEX_DEPLOYMENT', convexDeployment);
  for (const name of [
    'CONVEX_DEPLOY_KEY',
    'CONVEX_DEPLOYMENT_TOKEN',
    'CONVEX_SELF_HOSTED_URL',
    'CONVEX_SELF_HOSTED_ADMIN_KEY',
  ]) {
    stubEnv(name, '');
  }
  stubEnv('RUN_TARGET_TIER', undefined);
  stubEnv('RUN_TARGET_NAME', undefined);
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
    chooseDeployment(vi.stubEnv, 'dev:fixture');
    vi.stubEnv('RUN_CORPUS_PASS', undefined);
    vi.stubEnv('RUN_CORPUS_PARENT', undefined);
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
  /** The name it gives (none by default: an older backend, judged by its tier). */
  name?: string;
}

/**
 * Answer the logger's calls as a deployment does, and the loader's write by `answer`. The deployment
 * says it is `tier` (`dev` by default) when asked (`deployment:current`).
 */
export function serve(
  call: Call,
  harness: Harness,
  { mutation, answer, msPerBatch = 1_000, failing, tier = 'dev', name }: Server,
): void {
  let batch = 0;
  call.mockImplementation(((fn: string, args: unknown) => {
    if (fn === failing) throw new Error(`${fn} unreachable`);
    if (fn === 'deployment:current') return { tier, ...(name !== undefined && { name }) };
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

/**
 * **How a loader reached its deployment**, read off every call it made: whether it asked
 * `deployment:current` before anything else, whether every call carried `--prod` (`true`), none did
 * (`false`) or some did (`mixed`), whether every call carried the same frozen choice of deployment
 * (the pin, D473), and how many calls came after the question.
 */
export interface ProvenPath {
  askedFirst: boolean;
  prod: boolean | 'mixed';
  pinned: boolean;
  after: number;
}

export function provenPath(call: Call): ProvenPath {
  const calls = call.mock.calls;
  const options = calls.map(
    ([, , o]) => (o ?? {}) as { prod?: boolean; env?: Readonly<Record<string, string>> },
  );
  const prods = new Set(options.map((o) => o.prod === true));
  const pins = new Set(options.map((o) => (o.env === undefined ? '' : JSON.stringify(o.env))));
  return {
    askedFirst: calls[0]?.[0] === 'deployment:current',
    prod: prods.size === 1 ? [...prods][0] === true : 'mixed',
    pinned: pins.size === 1 && !pins.has(''),
    after: Math.max(0, calls.length - 1),
  };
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
