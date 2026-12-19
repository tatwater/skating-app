import { describe, expect, it, vi } from 'vitest';
import { CONVEX_RUN_TIMEOUT_MS, ConvexRunTimeout, convexRun, convexRunVia } from './convexRun';
import { runTeed } from './tee';

vi.mock('./tee', () => ({ runTeed: vi.fn() }));
const teed = vi.mocked(runTeed);

describe('convexRun', () => {
  it('runs the function as a person, through the tee, and parses what it returned', () => {
    teed.mockReturnValueOnce({ status: 0, stdout: '{ "ok": true }\n', stderr: 'a log line\n' });
    expect(
      convexRun('inboxSeed:state', { a: 1 }, { runAs: { as: 'user_1', via: 'seed-inbox' } }),
    ).toEqual({ ok: true });
    expect(teed).toHaveBeenLastCalledWith(
      'pnpm',
      [
        '--filter',
        '@skating/convex',
        'exec',
        'convex',
        'run',
        'inboxSeed:state',
        '{"a":1}',
        '--identity',
        '{"subject":"user_1","via":"seed-inbox"}',
      ],
      { timeoutMs: CONVEX_RUN_TIMEOUT_MS },
    );
  });

  it('a --prod caller reaches production: the flag passes on to the CLI; without it, nothing added', () => {
    teed.mockReturnValueOnce({ status: 0, stdout: '{"tier":"production"}', stderr: '' });
    convexRun('deployment:current', {}, { prod: true });
    expect(teed.mock.lastCall?.[1]).toEqual([
      '--filter',
      '@skating/convex',
      'exec',
      'convex',
      'run',
      'deployment:current',
      '{}',
      '--prod',
    ]);
    teed.mockReturnValueOnce({ status: 0, stdout: '1', stderr: '' });
    convexRun('deployment:current', {}, { prod: false });
    expect(teed.mock.lastCall?.[1]).not.toContain('--prod');
  });

  it('bounds every call: ten minutes by default (an action’s own limit), or the caller’s', () => {
    expect(CONVEX_RUN_TIMEOUT_MS).toBe(10 * 60_000);
    teed.mockReturnValueOnce({ status: 0, stdout: '1', stderr: '' });
    convexRun('importRuns:progress', {}, { timeoutMs: 60_000 });
    expect(teed.mock.lastCall?.[2]).toEqual({ timeoutMs: 60_000 });
    teed.mockReturnValueOnce({ status: 0, stdout: '1', stderr: '' });
    convexRun('importRuns:finish', {}, { timeoutMs: 20_000, shielded: true });
    expect(teed.mock.lastCall?.[2]).toEqual({ timeoutMs: 20_000, shielded: true });
  });

  it('a call that sends a big answer back may raise the buffer; none is set by default', () => {
    teed.mockReturnValueOnce({ status: 0, stdout: '{}', stderr: '' });
    convexRun('waterBodies:matchBathymetryLakes', {}, { maxBufferBytes: 256 * 1024 * 1024 });
    expect(teed.mock.lastCall?.[2]).toEqual({
      timeoutMs: CONVEX_RUN_TIMEOUT_MS,
      maxBufferBytes: 256 * 1024 * 1024,
    });
    teed.mockReturnValueOnce({ status: 0, stdout: '{}', stderr: '' });
    convexRun('waterBodies:get', {});
    expect(teed.mock.lastCall?.[2]).not.toHaveProperty('maxBufferBytes');
  });

  it('a pinned call hands the CLI its frozen variables; another CLI runs from its own folder', () => {
    const env = { CONVEX_DEPLOYMENT: 'dev:agile-bee-397', CONVEX_DEPLOY_KEY: '' };
    teed.mockReturnValueOnce({ status: 0, stdout: '1', stderr: '' });
    convexRun('importRuns:start', {}, { env });
    expect(teed.mock.lastCall?.[2]).toEqual({ timeoutMs: CONVEX_RUN_TIMEOUT_MS, env });
    teed.mockReturnValueOnce({ status: 0, stdout: '2', stderr: '' });
    const fake = convexRunVia({ command: 'node', args: ['fake.js'], cwd: '/tmp/fake' });
    expect(fake('x:y', { a: 1 }, { prod: true })).toBe(2);
    expect(teed).toHaveBeenLastCalledWith('node', ['fake.js', 'x:y', '{"a":1}', '--prod'], {
      timeoutMs: CONVEX_RUN_TIMEOUT_MS,
      cwd: '/tmp/fake',
    });
  });

  it('a call given up at its limit throws saying so, never the empty sentence', () => {
    teed.mockReturnValueOnce({ status: 124, stdout: '', stderr: '', timedOut: true });
    let thrown: unknown;
    try {
      convexRun('importRuns:finish', {}, { timeoutMs: 60_000 });
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(ConvexRunTimeout);
    expect((thrown as Error).message).toBe(
      "convex run importRuns:finish didn't answer within 60 s and was stopped",
    );
  });

  it("a failed call throws the server's sentence, never pnpm's line", () => {
    teed.mockReturnValueOnce({
      status: 1,
      stdout: '',
      stderr: [
        '✖ Failed to run function "bounties:createChecked":',
        'Error: [Request ID: 6a1f] Server Error',
        "Could not find function for 'bounties:createChecked'.",
        '',
        'Available functions:',
        '• bounties:create',
        ' ERR_PNPM_RECURSIVE_EXEC_FIRST_FAIL  Command failed with exit code 1: convex run …',
      ].join('\n'),
    });
    expect(() => convexRun('bounties:createChecked', {})).toThrow(
      "Could not find function for 'bounties:createChecked'.",
    );
  });

  it('a call that never started throws why', () => {
    teed.mockReturnValueOnce({
      status: null,
      stdout: '',
      stderr: '',
      error: new Error('spawn ENOENT'),
    });
    expect(() => convexRun('x:y', {})).toThrow('spawn ENOENT');
  });
});
