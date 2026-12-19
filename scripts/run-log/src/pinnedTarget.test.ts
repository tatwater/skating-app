/**
 * **The pin, end to end** (D473): a real child process per call, through the real tee, against a
 * stand-in CLI that chooses its deployment the way `convex run` 1.50 does (`cli/lib/envvars.ts` and
 * `deploymentSelection.ts`, read in its source): each of the five variables from its environment
 * where the environment holds the name at all (an empty value included, which reads as unset), else
 * from `.env.local`, else `.env`, in the folder it runs in; a deploy key first (outranking `--prod`),
 * then `CONVEX_DEPLOYMENT` (`--prod` taking that project's production). Between the proof and the
 * next call the test rewrites `.env.local`, and changes this process's own environment, to point at
 * another deployment: the pinned call still reaches the one proven; an unpinned one would not.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { convexRunVia } from './convexRun';
import { SELECTION_VARIABLES, selectDeployment } from './deployment';
import { resolveTarget } from './deploymentTier';

/** The stand-in CLI: answers `deployment:current` as the deployment it chose, anything else with its name. */
const FAKE_CLI = `
const { readFileSync } = require('node:fs');
const read = (file) => {
  try {
    const out = {};
    for (const line of readFileSync(file, 'utf8').split('\\n')) {
      const m = /^([A-Z_]+)=(.*)$/.exec(line.trim());
      if (m) out[m[1]] = m[2].replace(/#.*$/, '').trim();
    }
    return out;
  } catch { return {}; }
};
const local = read('.env.local');
const dotEnv = read('.env');
const pick = (name) => {
  const v = process.env[name] !== undefined ? process.env[name] : (local[name] ?? dotEnv[name]);
  return v === undefined || v === '' ? null : v;
};
const args = process.argv.slice(2);
const prod = args.includes('--prod');
const TIERS = { 'agile-bee-397': 'dev', 'other-dev-5': 'dev', 'diligent-guanaco-965': 'production' };
let name = null;
const key = pick('CONVEX_DEPLOY_KEY') ?? pick('CONVEX_DEPLOYMENT_TOKEN');
if (key) name = /^(?:dev|prod):([a-z0-9-]+)\\|/.exec(key)[1];
else if (pick('CONVEX_DEPLOYMENT')) name = prod ? 'diligent-guanaco-965' : pick('CONVEX_DEPLOYMENT').split(':')[1];
if (name === null) { process.stderr.write('No CONVEX_DEPLOYMENT set\\n'); process.exit(1); }
const fn = args[0];
process.stdout.write(JSON.stringify(fn === 'deployment:current' ? { tier: TIERS[name], name } : { reached: name }) + '\\n');
`;

let dir = '';
const writeEnvLocal = (text: string) => writeFileSync(join(dir, '.env.local'), text);
const run = () =>
  convexRunVia({ command: process.execPath, args: [join(dir, 'cli.cjs')], cwd: dir });
const select = () => (world: Parameters<typeof selectDeployment>[0]) =>
  selectDeployment({ ...world, convexPackageDir: pathToFileURL(`${dir}/`) });

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'run-log-pin-'));
  writeFileSync(join(dir, 'cli.cjs'), FAKE_CLI);
  // Nothing in this process's own environment chooses: the files do, as on a laptop.
  for (const name of SELECTION_VARIABLES) vi.stubEnv(name, undefined);
  vi.stubEnv('RUN_TARGET_TIER', undefined);
  vi.stubEnv('RUN_TARGET_NAME', undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

describe('every call after the proof reaches the deployment the proof reached', () => {
  it('a .env.local rewritten mid-run moves an unpinned call, never a pinned one', () => {
    writeEnvLocal('CONVEX_DEPLOYMENT=dev:agile-bee-397 # team: t, project: p\n');
    const result = resolveTarget(run(), false, { env: {}, select: select() });
    expect(result).toMatchObject({ ok: true, opened: { tier: 'dev', name: 'agile-bee-397' } });
    if (!result.ok) return;

    // Mid-run, the file now names another dev deployment, by its deployment and by a key.
    writeEnvLocal('CONVEX_DEPLOYMENT=dev:other-dev-5\nCONVEX_DEPLOY_KEY=dev:other-dev-5|secret\n');
    expect(result.opened.call('waterBodies:importCanonical', {})).toEqual({
      reached: 'agile-bee-397',
    });
    // The same call, not pinned, goes where the file now says: the stand-in is honest.
    expect(run()('waterBodies:importCanonical', {})).toEqual({ reached: 'other-dev-5' });
  });

  it('a key that appears in this process’s environment after the proof can’t move a pinned call', () => {
    writeEnvLocal('CONVEX_DEPLOYMENT=dev:agile-bee-397\n');
    const result = resolveTarget(run(), false, { env: {}, select: select() });
    if (!result.ok) throw new Error(result.why);
    vi.stubEnv('CONVEX_DEPLOY_KEY', 'dev:other-dev-5|secret');
    expect(result.opened.call('importRuns:start', {})).toEqual({ reached: 'agile-bee-397' });
    expect(run()('importRuns:start', {})).toEqual({ reached: 'other-dev-5' });
  });

  it('under --prod, a dev key written into .env.local after the proof can’t steer a later call', () => {
    writeEnvLocal('CONVEX_DEPLOYMENT=dev:agile-bee-397\n');
    const result = resolveTarget(run(), true, { env: {}, select: select() });
    expect(result).toMatchObject({
      ok: true,
      opened: { tier: 'production', name: 'diligent-guanaco-965' },
    });
    if (!result.ok) return;
    writeEnvLocal('CONVEX_DEPLOYMENT=dev:agile-bee-397\nCONVEX_DEPLOY_KEY=dev:agile-bee-397|s\n');
    expect(result.opened.call('waterBodies:backfillCells', {})).toEqual({
      reached: 'diligent-guanaco-965',
    });
    // Unpinned, the key outranks --prod: the trap the proof exists for.
    expect(run()('waterBodies:backfillCells', {}, { prod: true })).toEqual({
      reached: 'agile-bee-397',
    });
  });

  it('a key already in .env.local when the run opens is read as the CLI reads it, and refused under --prod', () => {
    writeEnvLocal('CONVEX_DEPLOYMENT=dev:agile-bee-397\nCONVEX_DEPLOY_KEY=dev:agile-bee-397|s\n');
    const label = select()({ env: {} }).label;
    expect(label).toBe('dev:agile-bee-397');
    expect(resolveTarget(run(), true, { env: {}, select: select() })).toMatchObject({
      ok: false,
      why: expect.stringContaining(
        '--prod was given, but the deployment that answered says it is dev',
      ),
    });
  });
});
