import { readFileSync } from 'node:fs';
import process from 'node:process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NOT_RECORDED, recordFromCommandLine } from './cli';
import { chooseDeployment } from './loaderTesting';
import { RUN_LOG_CALL_TIMEOUT_MS } from './runLogger';
import { runTeed } from './tee';

vi.mock('./tee', () => ({ runTeed: vi.fn() }));
vi.mock('node:fs', { spy: true });

const execute = vi.mocked(runTeed);
/** `convex run` exiting cleanly with `stdout`. */
const ran = (stdout: string) => ({ status: 0, stdout, stderr: '' });
const receipt = { kind: 'r2_mirror', label: 'fixture receipt' };

/** Every call after the first, which asks the deployment what it is. */
function calls() {
  const all = execute.mock.calls.map(([command, args]) => {
    expect(command).toBe('pnpm');
    expect(args?.slice(0, 5)).toEqual(['--filter', '@skating/convex', 'exec', 'convex', 'run']);
    return [args?.[5], JSON.parse(args?.[6] ?? ''), ...(args?.slice(7) ?? [])];
  });
  expect(all[0]?.slice(0, 2)).toEqual(['deployment:current', {}]);
  return all.slice(1);
}

beforeEach(() => {
  chooseDeployment(vi.stubEnv, 'dev:receipt-fixture');
  vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  vi.mocked(readFileSync).mockClear();
  execute
    .mockReset()
    .mockReturnValueOnce(ran('{"tier":"dev"}\n'))
    .mockReturnValueOnce(ran('"fixture-row"\n'))
    .mockReturnValue(ran(''));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('record command', () => {
  it('records a live receipt from stdin without restamping or sending absent fields', () => {
    vi.mocked(readFileSync).mockReturnValueOnce(
      JSON.stringify({ ...receipt, error: null, failuresTotal: 0 }),
    );
    expect(recordFromCommandLine([])).toBe(0);
    expect(readFileSync).toHaveBeenCalledWith(0, 'utf8');
    expect(calls()).toEqual([
      [
        'importRuns:start',
        { ...receipt, deployment: 'dev:receipt-fixture', isProd: false, stages: [] },
      ],
      ['importRuns:finish', { runId: 'fixture-row', status: 'succeeded', failuresTotal: 0 }],
    ]);
    expect(process.stderr.write).toHaveBeenCalledWith(
      '[run-log] recorded r2_mirror "fixture receipt" on dev:receipt-fixture (fixture-row)\n',
    );
  });

  it("carries a receipt's scope onto the row it opens", () => {
    const scope = { pass: 'archive', states: ['VT'], complete: false };
    vi.mocked(readFileSync).mockReturnValueOnce(JSON.stringify({ ...receipt, scope }));
    expect(recordFromCommandLine([])).toBe(0);
    expect(calls()[0]).toEqual([
      'importRuns:start',
      { ...receipt, deployment: 'dev:receipt-fixture', isProd: false, stages: [], scope },
    ]);
  });

  it('records a failed historical receipt with explicit deployment metadata and its original time', () => {
    const startedAt = 1_720_000_000_000;
    const input = JSON.stringify({
      ...receipt,
      deployment: 'other-target-label',
      isProd: false,
      status: 'failed',
      startedAt,
      error: 'fixture failure',
      stages: [{ name: 'mirror' }],
    });
    expect(recordFromCommandLine(['--ignored', input])).toBe(0);
    expect(readFileSync).not.toHaveBeenCalledWith(0, 'utf8');
    expect(calls()).toEqual([
      [
        'importRuns:start',
        {
          ...receipt,
          deployment: 'other-target-label',
          isProd: false,
          stages: [{ name: 'mirror' }],
        },
      ],
      ['importRuns:finish', { runId: 'fixture-row', status: 'failed', error: 'fixture failure' }],
      ['importRuns:restamp', { runId: 'fixture-row', startedAt, finishedAt: startedAt }],
    ]);
  });

  it('files a receipt on production only with --prod, proven first; a refusal is loud and gives the row', () => {
    const input = JSON.stringify(receipt);
    vi.stubEnv('CONVEX_DEPLOYMENT', 'prod:fixture-only');
    expect(recordFromCommandLine([input])).toBe(NOT_RECORDED);
    expect(execute).not.toHaveBeenCalled();
    expect(process.stderr.write).toHaveBeenCalledWith(
      `[run-log] the run was NOT recorded (the work itself is done): refusing: prod:fixture-only names production; re-run with --prod if that is meant\n[run-log] to record it by hand, once the deployment is right, pass this to \`pnpm --filter @skating/run-log record\` (add --prod for production):\n${input}\n`,
    );
    execute
      .mockReset()
      .mockReturnValueOnce(ran('{"tier":"production","name":"diligent-guanaco-965"}\n'))
      .mockReturnValueOnce(ran('"fixture-row"\n'))
      .mockReturnValue(ran(''));
    expect(recordFromCommandLine([input, '--prod'])).toBe(0);
    expect(execute.mock.calls[0]?.[1]?.slice(5)).toEqual(['deployment:current', '{}', '--prod']);
    expect(calls()[0]).toEqual([
      'importRuns:start',
      { ...receipt, deployment: 'prod:diligent-guanaco-965', isProd: true, stages: [] },
      '--prod',
    ]);
    // Every call carried the choice frozen when the receipt opened its target.
    for (const [, , options] of execute.mock.calls) {
      expect(options).toMatchObject({ env: { CONVEX_DEPLOYMENT: 'prod:fixture-only' } });
    }
  });

  it('a receipt on a deployment that says the wrong tier is refused, said, and fails', () => {
    execute.mockReset().mockReturnValueOnce(ran('{"tier":"dev"}\n'));
    const err: string[] = [];
    expect(
      recordFromCommandLine([JSON.stringify(receipt), '--prod'], undefined, (t) => err.push(t)),
    ).toBe(NOT_RECORDED);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(err.join('')).toMatch(/NOT recorded.*--prod was given, but the deployment/s);
  });

  it('a stalled proof is given up in one beat: the receipt is loud at once, never held ten minutes', () => {
    execute
      .mockReset()
      .mockReturnValueOnce({ status: null, stdout: '', stderr: '', timedOut: true });
    const err: string[] = [];
    expect(recordFromCommandLine([JSON.stringify(receipt)], undefined, (t) => err.push(t))).toBe(
      NOT_RECORDED,
    );
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0]?.[2]).toMatchObject({ timeoutMs: RUN_LOG_CALL_TIMEOUT_MS });
    expect(err.join('')).toMatch(/NOT recorded.*didn't answer within 60 s/s);
  });

  it('uses the command clock if only a finish timestamp is supplied', () => {
    const startedAt = 1_720_000_000_000;
    const finishedAt = startedAt + 1_000;
    vi.spyOn(Date, 'now').mockReturnValue(startedAt);
    const input = JSON.stringify({ ...receipt, finishedAt });
    expect(recordFromCommandLine([input])).toBe(0);
    expect(calls().at(-1)).toEqual([
      'importRuns:restamp',
      { runId: 'fixture-row', startedAt, finishedAt },
    ]);
  });

  it.each([
    ['   ', /usage:/],
    ['{bad JSON', /not valid JSON/],
  ])('rejects invalid input %j before attempting any write', (input, diagnostic) => {
    expect(recordFromCommandLine([input])).toBe(1);
    expect(process.stderr.write).toHaveBeenCalledWith(expect.stringMatching(diagnostic));
    expect(execute).not.toHaveBeenCalled();
  });

  it('reports usage if the stdin descriptor cannot be read', () => {
    vi.mocked(readFileSync).mockImplementationOnce(() => {
      throw new Error('stdin unavailable');
    });
    expect(recordFromCommandLine([])).toBe(1);
    expect(readFileSync).toHaveBeenCalledWith(0, 'utf8');
    expect(process.stderr.write).toHaveBeenCalledWith(expect.stringMatching(/usage:/));
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([new Error('finish unavailable'), 'finish unavailable'])(
    'says so, gives the row and fails when the receipt write fails: %s',
    (failure) => {
      execute.mockImplementationOnce(() => {
        throw failure;
      });
      const input = JSON.stringify({ ...receipt, startedAt: 1_720_000_000_000 });
      expect(recordFromCommandLine([input])).toBe(NOT_RECORDED);
      expect(calls().map(([functionName]) => functionName)).toEqual([
        'importRuns:start',
        'importRuns:finish',
      ]);
      expect(process.stderr.write).toHaveBeenCalledExactlyOnceWith(
        expect.stringMatching(
          /^\[run-log\] the run was NOT recorded \(the work itself is done\): finish unavailable\n.*record it by hand.*\n\{"kind":"r2_mirror"/s,
        ),
      );
    },
  );
});
