import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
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
      '--founder-clerk',
      'user_prod',
      '--target-empty',
    );
    expect(seeded.code).toBe(0);
    expect(seeded.lines.join('\n')).toMatch(/2 rows in, 2 out/);
    await expect(
      run(
        'seed',
        '--snapshot',
        snap,
        '--out',
        out,
        '--founder',
        F,
        '--founder-clerk',
        'user_prod',
        '--target-empty',
      ),
    ).rejects.toThrow('already exists');
    // Production's first seed needs the founder's production Clerk subject.
    await expect(
      run(
        'seed',
        '--snapshot',
        snap,
        '--out',
        join(dir, 'y.zip'),
        '--founder',
        F,
        '--target-empty',
      ),
    ).rejects.toThrow('--target-empty seeds production, which needs --founder-clerk');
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
        '--founder-clerk',
        'user_prod',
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
    // The founder's row now holds his production Clerk subject; the rest is as dev held it.
    expect(differs.code).toBe(1);
    expect(differs.lines).toEqual(['profiles: 1 row(s) differ', '1 of 2 tables differ']);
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
        seasonWatchSettings: [
          row('seasonWatchSettings', 1, {
            sentinels: [{ waterBodyId: B3, name: 'x' }],
            pinned: [],
          }),
        ],
      },
    });
    const census = await run('census', '--snapshot', snap, '--founder', F);
    expect(census.code).toBe(2);
    expect(census.lines).toContainEqual(
      expect.stringMatching(
        /^dangling after the filter: seasonWatchSettings\.sentinels\[\]\.waterBodyId → waterBodies: 1: take it off the season watch’s sentinels on dev .*; or pass --clean-references to census and seed/,
      ),
    );
    expect(census.lines.at(-1)).toMatch(
      /^census: 0 unknown profile id\(s\), 1 dangling field\(s\)/,
    );
    // With the flag, the census treats it as a refresh does and finds nothing.
    const cleaned = await run('census', '--snapshot', snap, '--founder', F, '--clean-references');
    expect(cleaned.code).toBe(0);
  });

  test('arguments are checked before anything runs', async () => {
    await expect(run('seed', '--snapshot', 'x')).rejects.toThrow('--founder is required');
    await expect(run('preflight', '--tier', 'staging', '--prod')).rejects.toThrow(
      'production or dev',
    );
    await expect(run('preflight', '--tier', 'dev')).rejects.toThrow('--deployment is required');
    await expect(run('preflight', '--tier', 'production', '--prod')).rejects.toThrow(
      '--prod is refused: name the deployment',
    );
    await expect(
      run('preflight', '--tier', 'dev', '--deployment', 'some-dev-1', '--launch'),
    ).rejects.toThrow('--launch is production’s last check');
    // `prod`, `dev`, `local` and references are resolved by the CLI, not named: refused before it runs.
    for (const deployment of ['prod', 'dev', 'local', 'team:project:prod', 'Some-Dev-1']) {
      await expect(
        run('preflight', '--tier', 'production', '--deployment', deployment),
      ).rejects.toThrow('name the deployment by its own name');
    }
    // The commands that reach a deployment take the tier and its own name, like the preflight.
    for (const command of [
      'export-data',
      'read-group-mail',
      'import-data',
      'empty-production',
      'run-function',
      'set-variables',
    ]) {
      await expect(run(command, '--tier', 'production', '--prod')).rejects.toThrow(
        '--prod is refused',
      );
      await expect(run(command, '--tier', 'staging')).rejects.toThrow('production or dev');
    }
    await expect(
      run(
        'export-data',
        '--tier',
        'dev',
        '--deployment',
        'dev',
        '--out',
        join(dir, 'export-name.zip'),
      ),
    ).rejects.toThrow('name the deployment by its own name');
    // read-group-mail: the date and the output's place are checked before the deployment is asked.
    const mail = ['read-group-mail', '--tier', 'dev', '--deployment', 'x-y-1'] as const;
    await expect(run(...mail, '--since', 'July', '--out', join(dir, 'm.jsonl'))).rejects.toThrow(
      '--since is a date like 2026-07-01',
    );
    await expect(run(...mail)).rejects.toThrow('--out is required');
    await expect(
      run(...mail, '--out', fileURLToPath(new URL('m.jsonl', import.meta.url))),
    ).rejects.toThrow('is inside the repository');
    await expect(
      run('import-data', '--tier', 'dev', '--deployment', 'x-y-1', '--file', join(dir, 'no.zip')),
    ).rejects.toThrow(`no file to import at ${join(dir, 'no.zip')}`);
    await expect(run('empty-production', '--tier', 'dev', '--deployment', 'x-y-1')).rejects.toThrow(
      'empty-production is for production alone',
    );
    // run-function: a function by its name and a JSON object, before the deployment is asked.
    await expect(run('run-function', '--tier', 'dev', '--deployment', 'x-y-1')).rejects.toThrow(
      '--function is required',
    );
    await expect(
      run(
        'run-function',
        '--tier',
        'dev',
        '--deployment',
        'x-y-1',
        '--function',
        'a:b',
        '--args',
        '[]',
      ),
    ).rejects.toThrow('--args must be a JSON object');
    // set-variables: names are checked before any value is asked for, so a secret is never typed.
    await expect(
      run('set-variables', '--tier', 'dev', '--deployment', 'x-y-1', '--set', 'FLY_API_TOKEN'),
    ).rejects.toThrow('FLY_API_TOKEN is a secret: set it on the deployment’s dashboard');
    await expect(run('set-variables', '--tier', 'dev', '--deployment', 'x-y-1')).rejects.toThrow(
      'give --set <NAME> or --unset <NAME>',
    );
    // The refresh's --staff is required: ids, or none.
    const refresh = (...staff: string[]) =>
      run(
        'refresh',
        '--url',
        'https://x.convex.cloud',
        '--target-tables',
        join(dir, 't.json'),
        '--out',
        join(dir, 'r.zip'),
        ...staff,
      );
    const saved = process.env.REFRESH_SOURCE_KEY;
    process.env.REFRESH_SOURCE_KEY = 'not-a-key';
    try {
      await expect(refresh()).rejects.toThrow(
        "--staff is required: production's staff profile ids whose drawings come to dev, or --staff none",
      );
      await expect(refresh('--staff', `${F},none`)).rejects.toThrow('ids or none, not both');
    } finally {
      if (saved === undefined) delete process.env.REFRESH_SOURCE_KEY;
      else process.env.REFRESH_SOURCE_KEY = saved;
    }
    await expect(run('seed', '--bogus')).rejects.toThrow();
    const help = await run();
    expect(help.code).toBe(0);
    expect(help.lines[0]).toMatch(/^usage/);
    expect((await run('nope')).code).toBe(1);
  });

  test('inputs and outputs: a missing input named, an output in the repository or a leftover partial refused, a table named twice', async () => {
    await expect(
      run('census', '--snapshot', join(dir, 'missing.zip'), '--founder', F),
    ).rejects.toThrow(`no snapshot at ${join(dir, 'missing.zip')}`);
    const snap = await writeSnapshot(join(dir, 'paths.zip'), {
      rows: { profiles: [row('profiles', 1, { role: 'admin', clerkUserId: 'u' })] },
    });
    // Run from inside the repository (here, this package's folder), a relative output would land in
    // it. INIT_CWD is set for the check, so it holds wherever the suite itself was started from.
    const saved = process.env.INIT_CWD;
    process.env.INIT_CWD = fileURLToPath(new URL('..', import.meta.url));
    try {
      await expect(
        run(
          'seed',
          '--snapshot',
          snap,
          '--out',
          'seed.zip',
          '--founder',
          F,
          '--founder-clerk',
          'user_prod',
          '--target-empty',
        ),
      ).rejects.toThrow('is inside the repository');
    } finally {
      if (saved === undefined) delete process.env.INIT_CWD;
      else process.env.INIT_CWD = saved;
    }
    const out = join(dir, 'left.zip');
    await writeFile(`${out}.partial`, '');
    await expect(
      run(
        'seed',
        '--snapshot',
        snap,
        '--out',
        out,
        '--founder',
        F,
        '--founder-clerk',
        'user_prod',
        '--target-empty',
      ),
    ).rejects.toThrow(
      `refused: ${out}.partial is left from an earlier run; delete it once you've checked no other run is writing it`,
    );
    await expect(
      run(
        'verify',
        '--expected',
        snap,
        '--actual',
        snap,
        '--tables',
        'profiles,regionStats,profiles',
      ),
    ).rejects.toThrow('--tables names profiles more than once');
    await expect(
      run('verify', '--expected', snap, '--actual', join(dir, 'nope.zip')),
    ).rejects.toThrow(`no export at ${join(dir, 'nope.zip')}`);
  });

  test('a relative path is taken from INIT_CWD, the folder the command was run from', async () => {
    const saved = process.env.INIT_CWD;
    process.env.INIT_CWD = dir;
    try {
      await writeSnapshot(join(dir, 'rel.zip'), {
        rows: { profiles: [row('profiles', 1, { role: 'admin', clerkUserId: 'u' })] },
      });
      const seeded = await run(
        'seed',
        '--snapshot',
        'rel.zip',
        '--out',
        'rel-seed.zip',
        '--founder',
        F,
        '--founder-clerk',
        'user_prod',
        '--target-empty',
      );
      expect(seeded.code).toBe(0);
      expect(existsSync(join(dir, 'rel-seed.zip'))).toBe(true);
    } finally {
      if (saved === undefined) delete process.env.INIT_CWD;
      else process.env.INIT_CWD = saved;
    }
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

  test('imports prints how many are running, and exits 2 for any', async () => {
    vi.stubEnv('REFRESH_SOURCE_KEY', 'dev:agile-bee-397|secret');
    let value: unknown[] = [];
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ status: 'success', value })));
    try {
      const url = 'https://agile-bee-397.convex.cloud';
      expect(await run('imports', '--url', url)).toEqual({
        code: 0,
        lines: ['imports in progress: 0'],
      });
      value = [{ state: { state: 'in_progress' } }, { state: { state: 'completed' } }];
      expect(await run('imports', '--url', url)).toEqual({
        code: 2,
        lines: ['imports in progress: 1'],
      });
      // A list it can't read stops, with no line the refresh would take for an answer.
      value = [{ state: { state: 'paused' } }];
      await expect(run('imports', '--url', url)).rejects.toThrow(
        'a state this reader doesn’t know',
      );
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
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
        '--staff',
        'none',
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
