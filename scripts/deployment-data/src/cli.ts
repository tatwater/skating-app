/**
 * The commands (see the README for their order). Each reads files or a deployment and writes a new
 * file; none writes to a deployment, and none overwrites a file that exists.
 */

import { writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { REFRESH_TABLES } from '@skating/convex/tableRulings';
import { runCensus } from './census';
import { comparePreflight, formatPreflight, readDeploymentNames } from './preflight';
import { runRefresh } from './refresh';
import { formatCensus, formatRefresh, formatSeed, formatVerify } from './report';
import { runSeed } from './seed';
import type { Source } from './source';
import { readTableNumbers, readTableSizes } from './source';
import { describeError, Stop } from './stop';
import { formatTableNumbers, loadTableNumbers, type TableNumbers } from './tableNumbers';
import type { Tier } from './variables';
import { verifyZips } from './verify';
import { ZipWriter } from './zip';

const USAGE = `usage: pnpm --filter @skating/deployment-data <command> -- [options]

  tables    --url <deployment url> --out <file.json>
            The deployment's table numbers. Key from REFRESH_SOURCE_KEY.
  counts    --url <deployment url> --out <file.json> [--tables <a,b>]
            Each refresh-set table's row count. Key from REFRESH_SOURCE_KEY.
  census    --snapshot <dev.zip> --founder <profile id> [--repoint <id,id>]
            Every profile reference that would cross, grouped by profile (§3.2.4).
  seed      --snapshot <dev.zip> --out <seed.zip> --founder <profile id> [--repoint <id,id>]
            [--founder-clerk <production subject>] (--target-tables <file> | --target-empty)
  refresh   --url <source url> --target-tables <file> --out <refresh.zip> [--tables <a,b>]
            [--counts <file.json>]  Key from REFRESH_SOURCE_KEY: production's view-only key.
  verify    --expected <a.zip> --actual <b.zip> [--tables <a,b> | --seed-set | --refresh-set]
  preflight --tier <production|dev> (--prod | --deployment <name>) [--launch]
`;

function list(value: string | undefined): string[] {
  return value
    ? value
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
}

function need(values: Record<string, unknown>, name: string): string {
  const v = values[name];
  if (typeof v !== 'string' || v === '') throw new Stop(`--${name} is required\n${USAGE}`);
  return v;
}

function sourceFromEnv(url: string): Source {
  // Its own name, never CONVEX_DEPLOY_KEY: the CLI prefers that over --prod, and the refresh job
  // also imports into dev. Read here only; no child process is started with it.
  const key = process.env.REFRESH_SOURCE_KEY;
  if (!key) throw new Stop('REFRESH_SOURCE_KEY is unset: the deployment’s key is read from it');
  return { url, key };
}

async function target(values: Record<string, unknown>): Promise<TableNumbers> {
  if (values['target-empty'] === true) {
    if (values['target-tables'] !== undefined)
      throw new Stop('give --target-tables or --target-empty, not both');
    return new Map();
  }
  return loadTableNumbers(need(values, 'target-tables'));
}

/** Writes a new file through the zip writer; the partial file goes if anything stops. */
async function withZip<T>(path: string, body: (out: ZipWriter) => Promise<T>): Promise<T> {
  const out = await ZipWriter.create(path);
  try {
    const result = await body(out);
    await out.finish();
    return result;
  } catch (error) {
    await out.abort();
    throw error;
  }
}

const OPTIONS = {
  snapshot: { type: 'string' },
  out: { type: 'string' },
  founder: { type: 'string' },
  repoint: { type: 'string' },
  'founder-clerk': { type: 'string' },
  'target-tables': { type: 'string' },
  'target-empty': { type: 'boolean' },
  counts: { type: 'string' },
  url: { type: 'string' },
  tables: { type: 'string' },
  expected: { type: 'string' },
  actual: { type: 'string' },
  'seed-set': { type: 'boolean' },
  'refresh-set': { type: 'boolean' },
  tier: { type: 'string' },
  prod: { type: 'boolean' },
  deployment: { type: 'string' },
  launch: { type: 'boolean' },
} as const;

export async function main(
  argv: readonly string[],
  print: (line: string) => void,
): Promise<number> {
  const [command, ...rest] = argv;
  const { values } = parseArgs({
    args: rest.filter((a) => a !== '--'),
    options: OPTIONS,
    strict: true,
  });
  const started = Date.now();
  switch (command) {
    case 'tables': {
      const numbers = await readTableNumbers(sourceFromEnv(need(values, 'url')));
      await writeFile(need(values, 'out'), formatTableNumbers(numbers), {
        flag: 'wx',
        mode: 0o644,
      });
      print(`${numbers.size} tables written`);
      return 0;
    }
    case 'counts': {
      const tables = values.tables ? list(values.tables) : [...REFRESH_TABLES].sort();
      const sizes = await readTableSizes(sourceFromEnv(need(values, 'url')), tables);
      await writeFile(need(values, 'out'), `${JSON.stringify(Object.fromEntries(sizes))}\n`, {
        flag: 'wx',
        mode: 0o644,
      });
      let rows = 0;
      for (const n of sizes.values()) rows += n;
      print(`${sizes.size} tables counted, ${rows} rows`);
      return 0;
    }
    case 'census': {
      const report = await runCensus(need(values, 'snapshot'), {
        founder: need(values, 'founder'),
        repoint: list(values.repoint),
      });
      for (const line of formatCensus(report, need(values, 'founder'), list(values.repoint)))
        print(line);
      return report.unknownProfiles.size === 0 &&
        report.dangling.size === 0 &&
        report.pendingGroupMail === 0
        ? 0
        : 2;
    }
    case 'seed': {
      const founderClerk = values['founder-clerk'];
      const options = {
        founder: need(values, 'founder'),
        repoint: list(values.repoint),
        target: await target(values),
        ...(founderClerk ? { founderClerkUserId: founderClerk } : {}),
      };
      const report = await withZip(need(values, 'out'), (out) =>
        runSeed(need(values, 'snapshot'), options, out),
      );
      for (const line of formatSeed(report)) print(line);
      print(`seed written in ${Math.round((Date.now() - started) / 1000)} s`);
      return 0;
    }
    case 'refresh': {
      const source = sourceFromEnv(need(values, 'url'));
      const numbers = await loadTableNumbers(need(values, 'target-tables'));
      const only = values.tables ? list(values.tables) : undefined;
      const counts = await withZip(need(values, 'out'), (out) =>
        runRefresh(source, numbers, out, only),
      );
      for (const line of formatRefresh(counts)) print(line);
      // The rows each table's entry holds, for the workflow to hold dev's count to after the import.
      if (values.counts !== undefined) {
        const rows = Object.fromEntries([...counts].map(([table, c]) => [table, c.rows]));
        await writeFile(values.counts, `${JSON.stringify(rows)}\n`, { flag: 'wx', mode: 0o644 });
      }
      print(`refresh written in ${Math.round((Date.now() - started) / 1000)} s`);
      return 0;
    }
    case 'verify': {
      const tables = values.tables ? list(values.tables) : undefined;
      const seedSet = values['seed-set'] === true;
      const refreshSet = values['refresh-set'] === true;
      if ([tables !== undefined, seedSet, refreshSet].filter(Boolean).length > 1) {
        throw new Stop('give one of --tables, --seed-set or --refresh-set');
      }
      const result = await verifyZips(need(values, 'expected'), need(values, 'actual'), {
        ...(tables ? { tables } : {}),
        ...(seedSet ? { set: 'seed' as const } : refreshSet ? { set: 'refresh' as const } : {}),
      });
      const { lines, ok } = formatVerify([...result].map(([table, c]) => ({ table, ...c })));
      for (const line of lines) print(line);
      return ok ? 0 : 1;
    }
    case 'preflight': {
      const tier = need(values, 'tier');
      if (tier !== 'production' && tier !== 'dev') throw new Stop('--tier is production or dev');
      if ((values.prod === true) === (values.deployment !== undefined)) {
        throw new Stop('name the deployment: exactly one of --prod or --deployment <name>');
      }
      if (values.prod === true && tier !== 'production')
        throw new Stop('--prod is the production tier');
      if (values.launch === true && tier !== 'production') {
        throw new Stop('--launch is production’s last check before launch');
      }
      const targetArgs = values.prod ? ['--prod'] : ['--deployment', need(values, 'deployment')];
      const names = await readDeploymentNames(targetArgs);
      const { lines, ok } = formatPreflight(comparePreflight(names, tier as Tier), tier as Tier, {
        launch: values.launch === true,
      });
      for (const line of lines) print(line);
      return ok ? 0 : 1;
    }
    default:
      print(USAGE);
      return command === undefined || command === 'help' ? 0 : 1;
  }
}

/* v8 ignore start -- the process entry; main is what the tests drive */
if (process.argv[1]?.endsWith('cli.ts')) {
  main(process.argv.slice(2), (line) => process.stdout.write(`${line}\n`)).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      process.stderr.write(`${describeError(error)}\n`);
      process.exitCode = 1;
    },
  );
}
/* v8 ignore stop */
