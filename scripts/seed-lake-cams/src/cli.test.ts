/** The command itself, against a stand-in deployment: what it proves first, and when it writes. */
import { writeFileSync } from 'node:fs';
import process from 'node:process';
import { convexRun } from '@skating/run-log';
import { Exited, provenPath, useLoaderHarness } from '@skating/run-log/testing';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { main } from './cli';
import { readList } from './testList';

vi.mock('@skating/run-log', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@skating/run-log')>()),
  convexRun: vi.fn(),
}));
// The report is beside the list; a test leaves the real one alone.
vi.mock('node:fs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:fs')>()),
  writeFileSync: vi.fn(),
}));

const call = vi.mocked(convexRun);
useLoaderHarness(call, { beforeEach, afterEach, vi });

const names = new Map(
  readList().cameras.flatMap(({ waterBody: w }) =>
    w === null ? [] : [[JSON.stringify(w.near), w.name] as const],
  ),
);

/** A deployment with every lake that keeps what it's sent, and refuses the keys in `refuses`. */
function deployment(tier: 'dev' | 'production', refuses: string[] = []) {
  const cameras: { key: string }[] = [];
  call.mockImplementation(((fn: string, args: { coord: unknown; cameras: { key: string }[] }) => {
    switch (fn) {
      case 'deployment:current':
        return tier === 'production' ? { tier, name: 'diligent-guanaco-965' } : { tier };
      case 'waterBodies:resolveBodyForCoord':
        return { waterBodyId: 'w', name: names.get(JSON.stringify(args.coord)) };
      case 'lakeCamsLoad:listCameras':
        return { cameras: [...cameras], cursor: '', isDone: true };
      case 'lakeCamsLoad:listGone':
        return { gone: [], cursor: '', isDone: true };
      default:
        return args.cameras.map(({ key }) => {
          if (refuses.includes(key)) return { key, did: 'refused', why: 'No room.' };
          cameras.push({ key });
          return { key, did: 'added' };
        });
    }
  }) as typeof convexRun);
  return cameras;
}
const writes = () => call.mock.calls.filter(([fn]) => fn === 'lakeCamsLoad:addMissing');
const said = () => vi.mocked(process.stderr.write).mock.calls.join('');

test('writes nothing unless told to', async () => {
  const cameras = deployment('dev');
  expect(await main([])).toBe(0);
  expect(writes()).toEqual([]);
  expect(cameras).toEqual([]);
  expect(said()).toContain('a dry run: nothing was written');
  expect(provenPath(call)).toMatchObject({ askedFirst: true, prod: false, pinned: true });
});

test('adds what is missing, and nothing the second time', async () => {
  const cameras = deployment('dev');
  expect(await main(['--apply'])).toBe(0);
  expect(cameras).toHaveLength(62);
  const before = writes().length;
  expect(await main(['--apply'])).toBe(0);
  expect(writes()).toHaveLength(before);
  expect(cameras).toHaveLength(62);
  expect(vi.mocked(writeFileSync)).toHaveBeenCalled();
});

test('a refused camera fails the run, with the rest in', async () => {
  const cameras = deployment('dev', ['morey-resort']);
  expect(await main(['--apply'])).toBe(1);
  expect(cameras).toHaveLength(61);
  expect(said()).toContain('morey-resort: No room.');
});

test('production needs its own flag, and carries it on every call', async () => {
  deployment('production');
  await expect(main(['--apply'])).rejects.toBeInstanceOf(Exited);
  expect(writes()).toEqual([]);
  call.mockClear();
  expect(await main(['--apply', '--prod'])).toBe(0);
  expect(provenPath(call)).toMatchObject({ askedFirst: true, prod: true, pinned: true });
  expect(writes().length).toBeGreaterThan(0);
});

test('--prod refuses a deployment that says it is dev', async () => {
  deployment('dev');
  await expect(main(['--apply', '--prod'])).rejects.toBeInstanceOf(Exited);
  expect(writes()).toEqual([]);
});

test('a mistyped flag reaches nothing', async () => {
  expect(await main(['--aply'])).toBe(2);
  expect(call).not.toHaveBeenCalled();
});
