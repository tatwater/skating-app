/**
 * `pnpm --filter @skating/seed-lake-cams seed [--prod] [--corpus=<bodies.ndjson>]`
 *
 * **A dry run, and nothing else yet.** It checks `cameras.json`, matches each camera to its water
 * body, writes `.report.json` and changes nothing. The write waits for the phase's contract.
 *
 * `--corpus` matches against the ETL merge's `bodies.ndjson` and reaches no deployment.
 */

import { createReadStream, readFileSync, writeFileSync } from 'node:fs';
import process from 'node:process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { convexRun, openTarget } from '@skating/run-log';
import { readArgs } from './args';
import { type CandidateBody, describePlan, planLoad } from './plan';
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

function bodiesFromDeployment(prod: boolean): CandidateBody[] {
  const { call } = openTarget(convexRun, { prod, tag: 'lake-cams' });
  const bodies: CandidateBody[] = [];
  let cursor: string | undefined;
  for (;;) {
    const page = call<{ bodies: CandidateBody[]; cursor: string; isDone: boolean }>(
      'waterBodies:listNamedForSeeding',
      cursor === undefined ? {} : { cursor },
    );
    bodies.push(...page.bodies);
    if (page.isDone) return bodies;
    cursor = page.cursor;
  }
}

async function main(): Promise<number> {
  const args = readArgs(process.argv.slice(2));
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
  const bodies =
    args.corpus === undefined ? bodiesFromDeployment(args.prod) : await bodiesFromFile(args.corpus);
  say(`${bodies.length} named water bodies read`);
  // No query lists the cameras a deployment holds until the contract lands, so none are assumed.
  const plan = planLoad(list, bodies, []);
  for (const line of describePlan(plan)) say(line);
  writeFileSync(REPORT, `${JSON.stringify(plan, null, 2)}\n`);
  say(`report written to ${REPORT}; nothing else was changed`);
  return 0;
}

main().then(
  (status) => {
    process.exitCode = status;
  },
  (error: unknown) => {
    say(`failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  },
);
