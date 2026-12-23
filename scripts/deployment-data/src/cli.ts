/**
 * The commands (see the README for their order). Each reads files or a deployment and writes a new
 * file, and none overwrites a file that exists; `import-data`, `empty-production`, `run-function` and
 * `set-variables` write to a deployment, the one each names and proves (`convexData.ts`, `byHand.ts`).
 */

import { writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { REFRESH_TABLES } from '@skating/convex/tableRulings';
import { checkNames, functionArgs, readValues, runFunction, setVariables } from './byHand';
import { runCensus } from './census';
import { emptyProduction, exportDeployment, importDeployment } from './convexData';
import { formatGroupMail, readGroupMail, sinceMs } from './groupMail';
import { inputPath, outputPath } from './paths';
import { comparePreflight, formatPreflight, readDeployment } from './preflight';
import { runRefresh } from './refresh';
import { formatCensus, formatRefresh, formatSeed, formatVerify } from './report';
import { runSeed, seedFindings } from './seed';
import type { Source } from './source';
import { readImportsInProgress, readTableNumbers, readTableSizes } from './source';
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
  imports   --url <deployment url>
            How many snapshot imports are running on the deployment: exit 0 for none, 2 for
            any. Key from REFRESH_SOURCE_KEY. The refresh workflow asks it before it changes dev.
  census    --snapshot <dev.zip> --founder <profile id> [--repoint <id,id>] [--leave-staff-drawings]
            [--leave-incomplete-audit] [--clean-references]
            Every profile reference that would cross, grouped by profile, and every other
            finding the seed would stop on (§3.2.6). Exit 2 on any.
  seed      --snapshot <dev.zip> --out <seed.zip> --founder <profile id> [--repoint <id,id>]
            [--leave-staff-drawings] [--leave-incomplete-audit] [--clean-references] (--target-tables <file> | --target-empty --founder-clerk
            <production subject>)
  refresh   --url <source url> --target-tables <file> --out <refresh.zip> --staff <id,id | none>
            [--tables <a,b>] [--counts <file.json>]  Key from REFRESH_SOURCE_KEY: production's
            view-only key. --counts: each table's rows in the ZIP, for the refresh workflow.
            --staff: production staff profile ids whose drawings come to dev, or none;
            anyone else's drawing stays on production (D464).
  verify    --expected <a.zip> --actual <b.zip> [--tables <a,b> | --seed-set | --refresh-set]
  preflight --tier <production|dev> --deployment <name> [--launch]
            The deployment by its own name (like happy-animal-123); prints which one answered.
  export-data --tier <production|dev> --deployment <name> --out <file.zip>
            convex export, without file storage, from the deployment named and proven.
  read-group-mail --tier <production|dev> --deployment <name> [--since <YYYY-MM-DD>]
            --out <file.jsonl>
            The group emails the deployment named and proven has archived, one JSON line each,
            oldest first; --since from that day's midnight UTC. Reads only; prints counts only.
            The file holds people's mail: keep it out of the repository, and delete it after.
  import-data --tier <production|dev> --deployment <name> --file <file.zip>
            convex import into the deployment named and proven: onto production a seed, into
            empty tables only; onto dev a refresh's ZIP, replacing the tables it lists.
  empty-production --tier production --deployment <name>
            Deletes every table on production, only while it has never been deployed (a cutover
            abandoned after the seed's import), so the seed can be imported again.
  run-function --tier <production|dev> --deployment <name> --function <module:export>
            [--args <json object>]
            convex run on the deployment named and proven; prints its result.
  set-variables --tier <production|dev> --deployment <name> [--set <NAME>]… [--unset <NAME>]…
            Sets and unsets in one change on the deployment named and proven; each value from a
            hidden prompt, or one line each on standard input. Names only are printed; secrets
            are refused (set them on the dashboard).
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

/** `--tier`, and never `--prod`: the deployment is named, so the run can prove which one answered. */
function tierOf(values: Record<string, unknown>): Tier {
  const tier = need(values, 'tier');
  if (tier !== 'production' && tier !== 'dev') throw new Stop('--tier is production or dev');
  if (values.prod === true) {
    throw new Stop(
      '--prod is refused: name the deployment (--deployment <name>), so the run can prove which one answered',
    );
  }
  return tier;
}

/** `--staff`: required, as ids or `none`, so leaving it out never means "nobody" by accident. */
function staffOf(value: unknown): string[] {
  if (typeof value !== 'string' || value === '') {
    throw new Stop(
      "--staff is required: production's staff profile ids whose drawings come to dev, or --staff none to keep every drawing on production",
    );
  }
  if (value.trim() === 'none') return [];
  const ids = list(value);
  if (ids.includes('none')) throw new Stop('--staff takes ids or none, not both');
  return ids;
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
  'clean-references': { type: 'boolean' },
  counts: { type: 'string' },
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
  since: { type: 'string' },
  launch: { type: 'boolean' },
  file: { type: 'string' },
  function: { type: 'string' },
  args: { type: 'string' },
  set: { type: 'string', multiple: true },
  unset: { type: 'string', multiple: true },
} as const;

export async function main(
  argv: readonly string[],
  print: (line: string) => void,
  stdin: NodeJS.ReadStream = process.stdin,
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
    case 'counts': {
      const outPath = outputPath(need(values, 'out'));
      const tables = distinct(values.tables, 'tables') ?? [...REFRESH_TABLES].sort();
      const sizes = await readTableSizes(sourceFromEnv(need(values, 'url')), tables);
      await writeFile(outPath, `${JSON.stringify(Object.fromEntries(sizes))}\n`, {
        flag: 'wx',
        mode: 0o644,
      });
      let rows = 0;
      for (const n of sizes.values()) rows += n;
      print(`${sizes.size} tables counted, ${rows} rows`);
      return 0;
    }
    case 'imports': {
      const running = await readImportsInProgress(sourceFromEnv(need(values, 'url')));
      print(`imports in progress: ${running}`);
      return running === 0 ? 0 : 2;
    }
    case 'census': {
      const report = await runCensus(await inputPath(need(values, 'snapshot'), 'snapshot'), {
        founder: need(values, 'founder'),
        repoint: list(values.repoint),
        leaveStaffDrawings: values['leave-staff-drawings'] === true,
        leaveIncompleteAudit: values['leave-incomplete-audit'] === true,
        cleanReferences: values['clean-references'] === true,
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
        cleanReferences: values['clean-references'] === true,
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
      const staff = staffOf(values.staff);
      const report = await withZip(outputPath(need(values, 'out')), (out) =>
        runRefresh(source, numbers, out, { ...(only ? { only } : {}), staff }),
      );
      for (const line of formatRefresh(report)) print(line);
      // The rows each table's entry holds, for the workflow to hold dev's count to after the import.
      if (values.counts !== undefined) {
        const rows = Object.fromEntries([...report.tables].map(([table, c]) => [table, c.rows]));
        await writeFile(outputPath(values.counts), `${JSON.stringify(rows)}\n`, {
          flag: 'wx',
          mode: 0o644,
        });
      }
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
    case 'export-data': {
      const tier = tierOf(values);
      const out = outputPath(need(values, 'out'));
      const done = await exportDeployment(need(values, 'deployment'), tier, out);
      print(`exported ${done.type} deployment ${done.name}: ${done.bytes} bytes to ${out}`);
      return 0;
    }
    case 'read-group-mail': {
      const tier = tierOf(values);
      const since = sinceMs(values.since);
      const out = outputPath(need(values, 'out'));
      const read = await readGroupMail(need(values, 'deployment'), tier, out, since);
      for (const line of formatGroupMail(read)) print(line);
      print(`written to ${out}`);
      return 0;
    }
    case 'import-data': {
      const tier = tierOf(values);
      const file = await inputPath(need(values, 'file'), 'file to import');
      const done = await importDeployment(need(values, 'deployment'), tier, file, undefined, print);
      print(
        `imported into ${done.type} deployment ${done.name}: ${done.added ?? 'an unreported number of'} documents added`,
      );
      return 0;
    }
    case 'empty-production': {
      if (tierOf(values) !== 'production')
        throw new Stop('empty-production is for production alone');
      const done = await emptyProduction(need(values, 'deployment'), undefined, print);
      print(`${done.type} deployment ${done.name} is empty: it lists no tables`);
      return 0;
    }
    case 'run-function': {
      const tier = tierOf(values);
      const fn = need(values, 'function');
      const done = await runFunction(
        need(values, 'deployment'),
        tier,
        fn,
        functionArgs(values.args),
        undefined,
        print,
      );
      print(`ran ${fn} on ${done.type} deployment ${done.name}`);
      if (done.result !== '') print(done.result);
      return 0;
    }
    case 'set-variables': {
      const tier = tierOf(values);
      const deployment = need(values, 'deployment');
      const set = values.set ?? [];
      const unset = values.unset ?? [];
      // Names are checked before any value is asked for: a secret is never typed here.
      checkNames(set, unset, tier);
      const valuesGiven = await readValues(set, stdin);
      const done = await setVariables(
        deployment,
        tier,
        { set: set.map((name, i) => ({ name, value: valuesGiven[i] as string })), unset },
        undefined,
        print,
      );
      print(
        `changed ${done.type} deployment ${done.name}: set ${set.join(', ') || 'none'}; unset ${unset.join(', ') || 'none'}`,
      );
      return 0;
    }
    case 'preflight': {
      const tier = tierOf(values);
      if (values.launch === true && tier !== 'production') {
        throw new Stop('--launch is production’s last check before launch');
      }
      const checked = await readDeployment(need(values, 'deployment'), tier);
      print(`checked ${checked.type} deployment ${checked.name}`);
      const { lines, ok } = formatPreflight(comparePreflight(checked.names, tier), tier, {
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
