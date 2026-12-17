/**
 * The commands (see the README for their order). Each reads files or a deployment and writes a new
 * file; none writes to a deployment, and none overwrites a file that exists.
 */

import { writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { runCensus } from './census';
import { inputPath, outputPath } from './paths';
import { comparePreflight, formatPreflight, readDeployment } from './preflight';
import { runRefresh } from './refresh';
import { formatCensus, formatRefresh, formatSeed, formatVerify } from './report';
import { runSeed, seedFindings } from './seed';
import type { Source } from './source';
import { readTableNumbers } from './source';
import { describeError, Stop } from './stop';
import { formatTableNumbers, loadTableNumbers, type TableNumbers } from './tableNumbers';
import type { Tier } from './variables';
import { verifyZips } from './verify';
import { ZipWriter } from './zip';

const USAGE = `usage: pnpm --filter @skating/deployment-data <command> -- [options]

  tables    --url <deployment url> --out <file.json>
            The deployment's table numbers. Key from REFRESH_SOURCE_KEY.
  census    --snapshot <dev.zip> --founder <profile id> [--repoint <id,id>] [--leave-staff-drawings]
            [--leave-incomplete-audit]
            Every profile reference that would cross, grouped by profile, and every other
            finding the seed would stop on (§3.2.6). Exit 2 on any.
  seed      --snapshot <dev.zip> --out <seed.zip> --founder <profile id> [--repoint <id,id>]
            [--leave-staff-drawings] [--leave-incomplete-audit] (--target-tables <file> | --target-empty --founder-clerk
            <production subject>)
  refresh   --url <source url> --target-tables <file> --out <refresh.zip> [--tables <a,b>]
            [--staff <id,id>]  Key from REFRESH_SOURCE_KEY: production's view-only key.
            --staff: production staff profile ids whose drawings come to dev; anyone
            else's drawing stays on production (D464).
  verify    --expected <a.zip> --actual <b.zip> [--tables <a,b> | --seed-set | --refresh-set]
  preflight --tier <production|dev> --deployment <name> [--launch]
            The deployment by its own name (like happy-animal-123); prints which one answered.
`;

function list(value: string | undefined): string[] {
  return value
    ? value
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
}

/** A list option whose names must each appear once: a repeated one stops, named. */
function distinct(value: string | undefined, flag: string): string[] | undefined {
  if (!value) return undefined;
  const names = list(value);
  const twice = [...new Set(names.filter((n, i) => names.indexOf(n) !== i))];
  if (twice.length > 0) throw new Stop(`--${flag} names ${twice.join(', ')} more than once`);
  return names;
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
  return loadTableNumbers(await inputPath(need(values, 'target-tables'), 'table list'));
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
  'leave-staff-drawings': { type: 'boolean' },
  'leave-incomplete-audit': { type: 'boolean' },
  url: { type: 'string' },
  tables: { type: 'string' },
  staff: { type: 'string' },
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
      const outPath = outputPath(need(values, 'out'));
      const numbers = await readTableNumbers(sourceFromEnv(need(values, 'url')));
      await writeFile(outPath, formatTableNumbers(numbers), { flag: 'wx', mode: 0o644 }).catch(
        (error: NodeJS.ErrnoException) => {
          if (error.code === 'EEXIST') throw new Stop(`refused: ${outPath} already exists`);
          throw error;
        },
      );
      print(`${numbers.size} tables written`);
      return 0;
    }
    case 'census': {
      const report = await runCensus(await inputPath(need(values, 'snapshot'), 'snapshot'), {
        founder: need(values, 'founder'),
        repoint: list(values.repoint),
        leaveStaffDrawings: values['leave-staff-drawings'] === true,
        leaveIncompleteAudit: values['leave-incomplete-audit'] === true,
      });
      for (const line of formatCensus(report, need(values, 'founder'), list(values.repoint)))
        print(line);
      return seedFindings(report) === 0 && report.notQuiet.size === 0 ? 0 : 2;
    }
    case 'seed': {
      const founderClerk = values['founder-clerk'];
      // Production's first seed re-points the founder's row to his production Clerk user; without
      // it he couldn't sign in to the row that holds his grants.
      if (values['target-empty'] === true && !founderClerk) {
        throw new Stop(
          '--target-empty seeds production, which needs --founder-clerk <the subject of his production Clerk user> (§3.1)',
        );
      }
      const options = {
        founder: need(values, 'founder'),
        repoint: list(values.repoint),
        target: await target(values),
        leaveStaffDrawings: values['leave-staff-drawings'] === true,
        leaveIncompleteAudit: values['leave-incomplete-audit'] === true,
        ...(founderClerk ? { founderClerkUserId: founderClerk } : {}),
      };
      const snapshot = await inputPath(need(values, 'snapshot'), 'snapshot');
      const report = await withZip(outputPath(need(values, 'out')), (out) =>
        runSeed(snapshot, options, out),
      );
      for (const line of formatSeed(report)) print(line);
      print(`seed written in ${Math.round((Date.now() - started) / 1000)} s`);
      return 0;
    }
    case 'refresh': {
      const source = sourceFromEnv(need(values, 'url'));
      const numbers = await loadTableNumbers(
        await inputPath(need(values, 'target-tables'), 'table list'),
      );
      const only = distinct(values.tables, 'tables');
      const staff = list(values.staff);
      const report = await withZip(outputPath(need(values, 'out')), (out) =>
        runRefresh(source, numbers, out, { ...(only ? { only } : {}), staff }),
      );
      for (const line of formatRefresh(report)) print(line);
      print(`refresh written in ${Math.round((Date.now() - started) / 1000)} s`);
      return 0;
    }
    case 'verify': {
      const tables = distinct(values.tables, 'tables');
      const seedSet = values['seed-set'] === true;
      const refreshSet = values['refresh-set'] === true;
      if ([tables !== undefined, seedSet, refreshSet].filter(Boolean).length > 1) {
        throw new Stop('give one of --tables, --seed-set or --refresh-set');
      }
      const expected = await inputPath(need(values, 'expected'), 'export');
      const actual = await inputPath(need(values, 'actual'), 'export');
      const result = await verifyZips(expected, actual, {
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
      if (values.prod === true) {
        throw new Stop(
          '--prod is refused: name the deployment (--deployment <name>), so the check can confirm which one answered',
        );
      }
      if (values.launch === true && tier !== 'production') {
        throw new Stop('--launch is production’s last check before launch');
      }
      const checked = await readDeployment(need(values, 'deployment'), tier as Tier);
      print(`checked ${checked.type} deployment ${checked.name}`);
      const { lines, ok } = formatPreflight(
        comparePreflight(checked.names, tier as Tier),
        tier as Tier,
        {
          launch: values.launch === true,
        },
      );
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
