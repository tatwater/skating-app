/**
 * `pnpm --filter @skating/seed-lake-cams seed [--apply] [--prod] [--corpus=<bodies.ndjson>]`
 *
 * **A dry run unless it's told `--apply`.** It checks `cameras.json`, says which deployment answered,
 * matches each camera to its water body there, writes `.report.json`, and with `--apply` adds the ones
 * that are missing. `--prod` is production; without it, dev.
 *
 * `--corpus` matches against the ETL merge's `bodies.ndjson` and reaches no deployment.
 */

import { createReadStream, readFileSync, writeFileSync } from 'node:fs';
import process from 'node:process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { convexRun, openTarget } from '@skating/run-log';
import { readArgs } from './args';
import { addRows, describeLoaded, type Loaded, lakeFinder, readKnown } from './deployment';
import { type CandidateBody, describePlan, findWaterBody, type LoadPlan, planLoad } from './plan';
import type { CameraList } from './types';
import { validateList } from './validate';

const LIST = fileURLToPath(new URL('../cameras.json', import.meta.url));
const REPORT = fileURLToPath(new URL('../.report.json', import.meta.url));
const say = (line: string) => process.stderr.write(`[lake-cams] ${line}\n`);

async function bodiesFromFile(path: string): Promise<CandidateBody[]> {
  const bodies: CandidateBody[] = [];
  for await (const line of createInterface({ input: createReadStream(path) })) {
    if (line === '') continue;
    const row = JSON.parse(line) as CandidateBody & { externalId: string };
    if (!row.name) continue;
    bodies.push({ _id: row.externalId, name: row.name, states: row.states, bbox: row.bbox });
  }
  return bodies;
}

/** Says the plan, and keeps it beside what was done with it. */
function report(plan: LoadPlan, done: Loaded[] | null): void {
  writeFileSync(REPORT, `${JSON.stringify({ plan, done }, null, 2)}\n`);
  say(`report written to ${REPORT}`);
}

export async function main(argv: readonly string[]): Promise<number> {
  const args = readArgs(argv);
  if (!args.ok) {
    say(args.why);
    return 2;
  }
  const list = JSON.parse(readFileSync(LIST, 'utf8')) as CameraList;
  const problems = validateList(list);
  if (problems.length > 0) {
    for (const problem of problems) say(problem);
    return 1;
  }

  if (args.corpus !== undefined) {
    const bodies = await bodiesFromFile(args.corpus);
    say(`${bodies.length} named water bodies read from the file; no deployment asked`);
    const plan = planLoad(list, (lake) => findWaterBody(lake, bodies), { here: [], gone: [] });
    for (const line of describePlan(plan)) say(line);
    report(plan, null);
    return 0;
  }

  const { call } = openTarget(convexRun, { prod: args.prod, tag: 'lake-cams' });
  const known = readKnown(call);
  say('finding each camera’s lake, one read a lake: about a minute');
  const plan = planLoad(list, lakeFinder(call), known);
  for (const line of describePlan(plan)) say(line);
  if (!args.apply) {
    report(plan, null);
    say('a dry run: nothing was written. --apply adds them');
    return 0;
  }
  const done = addRows(
    call,
    plan.create.map(({ row }) => row),
  );
  for (const line of describeLoaded(done)) say(line);
  report(plan, done);
  return done.some(({ did }) => did === 'refused') ? 1 : 0;
}

if (import.meta.main) {
  main(process.argv.slice(2)).then(
    (status) => {
      process.exitCode = status;
    },
    (error: unknown) => {
      say(`failed: ${error instanceof Error ? error.message : String(error)}`);
      process.exitCode = 1;
    },
  );
}
