import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { main } from './cli';
import { idOf, NUMBERS, row, tempDir, writeSnapshot } from './testing';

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

  test('the census exits 2 on a reference to a row the seed drops, and names the field', async () => {
    const K = idOf('profiles', 2);
    const B3 = idOf('waterBodies', 3);
    const snap = await writeSnapshot(join(dir, 'dangling.zip'), {
      rows: {
        profiles: [
          row('profiles', 1, { role: 'admin', clerkUserId: 'u' }),
          row('profiles', 2, { role: 'skater', clerkUserId: 'k' }),
        ],
        waterBodies: [row('waterBodies', 3, { source: 'user', createdByUserId: K })],
        bodyGeoLinks: [row('bodyGeoLinks', 1, { waterBodyId: B3, neighborId: B3 })],
        corpusTasks: [row('corpusTasks', 1, { kind: 'reason', pairedWaterBodyId: B3 })],
      },
    });
    const census = await run('census', '--snapshot', snap, '--founder', F);
    expect(census.code).toBe(2);
    expect(census.lines).toContain(
      'dangling after the filter: corpusTasks.pairedWaterBodyId → waterBodies: 1',
    );
    expect(census.lines.at(-1)).toMatch(
      /^census: 0 unknown profile id\(s\), 1 dangling field\(s\)/,
    );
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
    await expect(
      run('preflight', '--tier', 'dev', '--deployment', 'some-dev', '--launch'),
    ).rejects.toThrow('--launch is production’s last check');
    await expect(run('seed', '--bogus')).rejects.toThrow();
    const help = await run();
    expect(help.code).toBe(0);
    expect(help.lines[0]).toMatch(/^usage/);
    expect((await run('nope')).code).toBe(1);
  });

  test('a command that reads a deployment wants its key from the environment', async () => {
    const saved = process.env.REFRESH_SOURCE_KEY;
    delete process.env.REFRESH_SOURCE_KEY;
    try {
      await expect(
        run('tables', '--url', 'https://x.convex.cloud', '--out', join(dir, 'n.json')),
      ).rejects.toThrow('REFRESH_SOURCE_KEY is unset');
    } finally {
      if (saved !== undefined) process.env.REFRESH_SOURCE_KEY = saved;
    }
    expect(await readFile(join(dir, 't.json'), 'utf8')).toContain('profiles');
  });

  test('counts writes each refresh-set table’s count, and prints only the totals', async () => {
    vi.stubEnv('REFRESH_SOURCE_KEY', 'dev:agile-bee-397|secret');
    const seen: string[] = [];
    vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { args: { tableName: string } };
      seen.push(body.args.tableName);
      return new Response(JSON.stringify({ status: 'success', value: 2 }));
    });
    try {
      const out = join(dir, 'counts.json');
      const all = await run('counts', '--url', 'https://agile-bee-397.convex.cloud', '--out', out);
      expect(all.code).toBe(0);
      const written = JSON.parse(await readFile(out, 'utf8')) as Record<string, number>;
      expect(Object.keys(written)).toEqual([...seen]);
      expect(Object.keys(written)).toEqual([...Object.keys(written)].sort());
      expect(all.lines).toEqual([`${seen.length} tables counted, ${2 * seen.length} rows`]);
      expect(all.lines.join('\n')).not.toContain('secret');
      const some = await run(
        'counts',
        '--url',
        'https://agile-bee-397.convex.cloud',
        '--out',
        join(dir, 'some.json'),
        '--tables',
        'regionStats',
      );
      expect(some.lines).toEqual(['1 tables counted, 2 rows']);
      // Never overwrites.
      await expect(
        run('counts', '--url', 'https://agile-bee-397.convex.cloud', '--out', out),
      ).rejects.toThrow();
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });

  test('refresh --counts writes the rows each entry holds, for the import to be held to', async () => {
    vi.stubEnv('REFRESH_SOURCE_KEY', 'prod:diligent-guanaco-965|secret');
    const id = idOf('regionStats', 1);
    const number = NUMBERS.get('regionStats') as number;
    vi.stubGlobal('fetch', async (url: string) => {
      if (String(url).endsWith('/api/query')) {
        return new Response(
          JSON.stringify({ status: 'success', value: { [String(number)]: 'regionStats' } }),
        );
      }
      return new Response(
        JSON.stringify({
          truncates: [{ table: 'regionStats', component: null }],
          values: [{ table: 'regionStats', component: '', deleted: false, value: { _id: id } }],
          status: { type: 'upToDate' },
        }),
      );
    });
    try {
      const tables = join(dir, 'dev-tables.json');
      await run('tables', '--url', 'https://agile-bee-397.convex.cloud', '--out', tables);
      const counts = join(dir, 'refresh-counts.json');
      const done = await run(
        'refresh',
        '--url',
        'https://diligent-guanaco-965.convex.cloud',
        '--target-tables',
        tables,
        '--out',
        join(dir, 'refresh.zip'),
        '--tables',
        'regionStats',
        '--counts',
        counts,
      );
      expect(done.code).toBe(0);
      expect(JSON.parse(await readFile(counts, 'utf8'))).toEqual({ regionStats: 1 });
      expect(done.lines.join('\n')).not.toContain(id);
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });
});
