import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { main } from './cli';
import { idOf, row, tempDir, writeSnapshot } from './testing';

let dir: string;
let cleanup: () => Promise<void>;
beforeAll(async () => ({ dir, cleanup } = await tempDir()));
afterAll(() => cleanup());

const F = idOf('profiles', 1);
async function run(...argv: string[]) {
  const lines: string[] = [];
  const code = await main(argv, (l) => lines.push(l));
  return { code, lines };
}

describe('the commands', () => {
  test('census, seed and verify run end to end on files; the seed never overwrites', async () => {
    const snap = await writeSnapshot(join(dir, 'snap.zip'), {
      rows: {
        profiles: [row('profiles', 1, { role: 'admin', clerkUserId: 'u' })],
        regionStats: [row('regionStats', 1)],
      },
    });
    const census = await run('census', '--snapshot', snap, '--founder', F);
    expect(census.code).toBe(0);
    const out = join(dir, 'seed.zip');
    const seeded = await run(
      'seed',
      '--',
      '--snapshot',
      snap,
      '--out',
      out,
      '--founder',
      F,
      '--target-empty',
    );
    expect(seeded.code).toBe(0);
    expect(seeded.lines.join('\n')).toMatch(/2 rows in, 2 out/);
    await expect(
      run('seed', '--snapshot', snap, '--out', out, '--founder', F, '--target-empty'),
    ).rejects.toThrow('already exists');
    const tables = join(dir, 't.json');
    await writeFile(tables, '{"profiles": 10001}');
    await expect(
      run(
        'seed',
        '--snapshot',
        snap,
        '--out',
        join(dir, 'x.zip'),
        '--founder',
        F,
        '--target-tables',
        tables,
        '--target-empty',
      ),
    ).rejects.toThrow('not both');
    const verified = await run('verify', '--expected', out, '--actual', out);
    expect(verified.code).toBe(0);
    const differs = await run(
      'verify',
      '--expected',
      snap,
      '--actual',
      out,
      '--tables',
      'regionStats,profiles',
    );
    expect(differs.code).toBe(0);
    const reports = await run(
      'verify',
      '--expected',
      snap,
      '--actual',
      await writeSnapshot(join(dir, 'e.zip')),
    );
    expect(reports.code).toBe(1);
  });

  test('arguments are checked before anything runs', async () => {
    await expect(run('seed', '--snapshot', 'x')).rejects.toThrow('--founder is required');
    await expect(run('preflight', '--tier', 'staging', '--prod')).rejects.toThrow(
      'production or dev',
    );
    await expect(run('preflight', '--tier', 'dev')).rejects.toThrow('exactly one');
    await expect(run('preflight', '--tier', 'dev', '--prod')).rejects.toThrow(
      '--prod is the production tier',
    );
    await expect(run('seed', '--bogus')).rejects.toThrow();
    const help = await run();
    expect(help.code).toBe(0);
    expect(help.lines[0]).toMatch(/^usage/);
    expect((await run('nope')).code).toBe(1);
  });

  test('a command that reads a deployment wants its key from the environment', async () => {
    const saved = process.env.CONVEX_DEPLOY_KEY;
    delete process.env.CONVEX_DEPLOY_KEY;
    try {
      await expect(
        run('tables', '--url', 'https://x.convex.cloud', '--out', join(dir, 'n.json')),
      ).rejects.toThrow('CONVEX_DEPLOY_KEY is unset');
    } finally {
      if (saved !== undefined) process.env.CONVEX_DEPLOY_KEY = saved;
    }
    expect(await readFile(join(dir, 't.json'), 'utf8')).toContain('profiles');
  });
});
