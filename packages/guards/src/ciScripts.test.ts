/**
 * **CI's two deciding scripts, run** (the docs lane, `plans/README.md`): `changes`, which decides
 * whether a pull request is docs only and fails a `docs` label it can't vouch for, and
 * `already-tested`, which lets a push to main skip only on a green full run of the same tree. Each
 * step's `run:` is taken from `ci.yml` as written, put in a file and run as `bash -e <file>`, with
 * the real `node` and `jq`, against a fake `gh` first on the PATH: a small Node script answering
 * from a case's fixtures, counting calls so a read can fail twice and then succeed. A fake `sleep`
 * on the same PATH keeps the retries instant and counts them, so the workflow's own text stays
 * plain.
 *
 * `bash -e` because neither step, its job nor the workflow's `defaults` sets `shell:`, and that is
 * GitHub's default for a `run:` with no shell on Linux (`bash -e {0}`: no `pipefail`, profile files
 * read). `bash --noprofile --norc -eo pipefail` is only what an explicit `shell: bash` gets. The
 * first test below holds the workflow to setting no shell, so the two can't drift apart silently.
 *
 * Skipped, by name, only where `bash` or `jq` is missing: GitHub's ubuntu runners and the founder's
 * Mac have both, and the scripts are bash and jq, so there is nothing to run them with otherwise.
 *
 * Here rather than beside the workflow because it reads the repository's `.github/`, which only
 * this uncached package may do (D236).
 */

import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { parse } from 'yaml';

const REPO = resolve(__dirname, '../../..');
type Step = { run?: string; env?: Record<string, string> };
type Shell = { defaults?: { run?: { shell?: string } } };
const CI = parse(readFileSync(resolve(REPO, '.github/workflows/ci.yml'), 'utf8')) as Shell & {
  jobs: Record<string, Shell & { steps?: (Step & { shell?: string })[] }>;
};
const stepOf = (job: string) => CI.jobs[job]?.steps?.at(-1) as Step;

const MISSING = ['bash', 'jq'].filter((tool) => spawnSync(tool, ['--version']).status !== 0);
const SKIP = MISSING.length > 0;
const WHY = SKIP ? ` (skipped: no ${MISSING.join(' or ')} on this machine)` : '';

/** The fake `gh`: `routes.json` maps `api <path>` or `run list` to a body, or pages, and a fail count. */
const FAKE_GH = `#!${process.execPath}
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const FX = process.env.FX;
const args = process.argv.slice(2);
let jq = null;
const rest = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--jq') jq = args[++i];
  else if (args[i] === '--paginate') continue;
  else rest.push(args[i]);
}
const key = rest[0] === 'api' ? 'api ' + rest[1] : rest.slice(0, 2).join(' ');
const routes = JSON.parse(fs.readFileSync(path.join(FX, 'routes.json'), 'utf8'));
const callsFile = path.join(FX, 'calls.json');
const calls = fs.existsSync(callsFile) ? JSON.parse(fs.readFileSync(callsFile, 'utf8')) : {};
calls[key] = (calls[key] || 0) + 1;
fs.writeFileSync(callsFile, JSON.stringify(calls));
const route = routes[key];
if (!route) { process.stderr.write('HTTP 404: Not Found (' + key + ')\\n'); process.exit(1); }
if (calls[key] <= (route.fail || 0)) { process.stderr.write('HTTP 502: Bad Gateway\\n'); process.exit(1); }
let out = '';
for (const page of route.pages || [route.body]) {
  const text = JSON.stringify(page);
  if (jq === null) { out += text + '\\n'; continue; }
  const j = spawnSync('jq', ['-r', jq], { input: text, encoding: 'utf8' });
  if (j.status !== 0) { process.stderr.write(j.stderr); process.exit(1); }
  out += j.stdout;
}
process.stdout.write(out);
`;
const FAKE_SLEEP = '#!/bin/sh\necho "$1" >> "$FX/sleeps"\n';

const ROOT = mkdtempSync(join(tmpdir(), 'ci-scripts-'));
const BIN = join(ROOT, 'bin');
mkdirSync(BIN);
writeFileSync(join(BIN, 'gh'), FAKE_GH);
writeFileSync(join(BIN, 'sleep'), FAKE_SLEEP);
chmodSync(join(BIN, 'gh'), 0o755);
chmodSync(join(BIN, 'sleep'), 0o755);
afterAll(() => rmSync(ROOT, { recursive: true, force: true }));

type Route = { body?: unknown; pages?: unknown[]; fail?: number };
type Outcome = { status: number | null; stdout: string; output: string; sleeps: number };
let n = 0;

test("the two deciding steps run in GitHub's default shell, as the harness runs them", () => {
  expect(CI.defaults?.run?.shell, "the workflow's defaults set no shell").toBeUndefined();
  for (const job of ['changes', 'already-tested']) {
    expect(CI.jobs[job]?.defaults?.run?.shell, `${job}'s defaults set no shell`).toBeUndefined();
    expect(stepOf(job).run, `${job}'s last step is a script`).toBeTruthy();
    expect(
      (stepOf(job) as { shell?: string }).shell,
      `${job}'s step sets no shell`,
    ).toBeUndefined();
  }
});

/** Runs one step's script as GitHub would (`bash -e <file>`), with these routes and this env. */
function runStep(job: string, routes: Record<string, Route>, env: Record<string, string>): Outcome {
  const step = stepOf(job);
  const fx = join(ROOT, `case-${++n}`);
  mkdirSync(fx);
  writeFileSync(join(fx, 'routes.json'), JSON.stringify(routes));
  writeFileSync(join(fx, 'script.sh'), step.run ?? '');
  const outputFile = join(fx, 'output');
  writeFileSync(outputFile, '');
  // The step's literal env (a job's display name) as the workflow gives it; the rest per case.
  const literal = Object.fromEntries(
    Object.entries(step.env ?? {}).filter(([, v]) => !String(v).includes('${{')),
  );
  const r = spawnSync('bash', ['-e', join(fx, 'script.sh')], {
    cwd: REPO,
    encoding: 'utf8',
    env: {
      PATH: `${BIN}:${dirname(process.execPath)}:${process.env.PATH}`,
      HOME: process.env.HOME ?? ROOT,
      FX: fx,
      GH_TOKEN: 'fake',
      REPO: 'o/r',
      GITHUB_OUTPUT: outputFile,
      ...literal,
      ...env,
    },
  });
  const sleeps = existsSync(join(fx, 'sleeps'))
    ? readFileSync(join(fx, 'sleeps'), 'utf8').trim().split('\n').length
    : 0;
  return {
    status: r.status,
    stdout: `${r.stdout}${r.stderr}`,
    output: readFileSync(outputFile, 'utf8').trim(),
    sleeps,
  };
}

// ── changes ──────────────────────────────────────────────────────────────────────────────────

const PR_KEY = 'api repos/o/r/pulls/7';
const FILES_KEY = 'api repos/o/r/pulls/7/files?per_page=100';
const pr = (o: { base?: string; count: number; labels?: string[]; head?: string }) => ({
  head: { sha: o.head ?? 'abc' },
  base: { ref: o.base ?? 'main' },
  changed_files: o.count,
  labels: (o.labels ?? []).map((name) => ({ name })),
});
const files = (...names: (string | [string, string])[]) =>
  names.map((f) =>
    typeof f === 'string' ? { filename: f } : { filename: f[0], previous_filename: f[1] },
  );
const DOCS = files('docs/a.md', 'CLAUDE.md');
const CODE = files('docs/a.md', 'apps/web/src/a.ts');

type ChangesCase = {
  name: string;
  routes: Record<string, Route>;
  head?: string;
  status: number;
  docsOnly: 'true' | 'false' | null;
  says?: string;
  sleeps?: number;
};
const changesRoutes = (p: Route, f?: Route): Record<string, Route> =>
  f === undefined ? { [PR_KEY]: p } : { [PR_KEY]: p, [FILES_KEY]: f };

const NOT_DOCS = "isn't docs only (above)";
const UNCERTAIN = "CI couldn't decide whether it is docs only (above): re-run this job";
const NOT_MAIN =
  'targets feature/x, not main, and the docs lane is only for pull requests into main';

const CHANGES: ChangesCase[] = [
  {
    name: 'docs only into main, unlabeled',
    routes: changesRoutes({ body: pr({ count: 2 }) }, { body: DOCS }),
    status: 0,
    docsOnly: 'true',
  },
  {
    name: 'docs only into main, labeled',
    routes: changesRoutes({ body: pr({ count: 2, labels: ['docs'] }) }, { body: DOCS }),
    status: 0,
    docsOnly: 'true',
  },
  {
    name: 'code, unlabeled',
    routes: changesRoutes({ body: pr({ count: 2 }) }, { body: CODE }),
    status: 0,
    docsOnly: 'false',
  },
  {
    name: 'code, labeled',
    routes: changesRoutes({ body: pr({ count: 2, labels: ['docs'] }) }, { body: CODE }),
    status: 1,
    docsOnly: 'false',
    says: NOT_DOCS,
  },
  {
    name: 'base not main, labeled',
    routes: changesRoutes({ body: pr({ base: 'feature/x', count: 2, labels: ['docs'] }) }),
    status: 1,
    docsOnly: 'false',
    says: NOT_MAIN,
  },
  {
    name: 'base not main, unlabeled',
    routes: changesRoutes({ body: pr({ base: 'feature/x', count: 2 }) }),
    status: 0,
    docsOnly: 'false',
    says: 'the lane is only for main',
  },
  {
    name: 'a rename out of code into docs',
    routes: changesRoutes(
      { body: pr({ count: 1 }) },
      { body: files(['docs/a.md', 'apps/web/src/a.ts']) },
    ),
    status: 0,
    docsOnly: 'false',
  },
  {
    name: 'two pages of docs',
    routes: changesRoutes(
      { body: pr({ count: 3 }) },
      { pages: [files('docs/a.md'), files('plans/b.md', 'README.md')] },
    ),
    status: 0,
    docsOnly: 'true',
  },
  {
    name: 'two pages, code on the second',
    routes: changesRoutes(
      { body: pr({ count: 3 }) },
      { pages: [files('docs/a.md'), files('plans/b.md', 'apps/x.ts')] },
    ),
    status: 0,
    docsOnly: 'false',
  },
  {
    name: 'a newline in a name',
    routes: changesRoutes({ body: pr({ count: 1 }) }, { body: files('apps/x.md\ndocs/y.md') }),
    status: 0,
    docsOnly: 'false',
  },
  {
    name: 'names that start with a dash',
    routes: changesRoutes({ body: pr({ count: 2 }) }, { body: files('docs/-n.md', '--help.md') }),
    status: 0,
    docsOnly: 'true',
  },
  {
    name: 'no files, unlabeled',
    routes: changesRoutes({ body: pr({ count: 0 }) }, { body: [] }),
    status: 0,
    docsOnly: 'false',
    says: 'changes no file',
  },
  // Nothing changed is decided, not uncertain: there is nothing for the lane to vouch for.
  {
    name: 'no files, labeled',
    routes: changesRoutes({ body: pr({ count: 0, labels: ['docs'] }) }, { body: [] }),
    status: 1,
    docsOnly: 'false',
    says: NOT_DOCS,
  },
  {
    name: 'a count that disagrees, labeled',
    routes: changesRoutes({ body: pr({ count: 5, labels: ['docs'] }) }, { body: DOCS }),
    status: 1,
    docsOnly: 'false',
    says: UNCERTAIN,
  },
  {
    name: 'the 3,000-file cap',
    routes: changesRoutes(
      { body: pr({ count: 3000 }) },
      { body: files(...Array.from({ length: 3000 }, (_, i) => `docs/${i}.md`)) },
    ),
    status: 0,
    docsOnly: 'false',
    says: 'not certain of the list',
  },
  {
    name: 'a head that moved',
    routes: changesRoutes({ body: pr({ count: 2 }) }, { body: DOCS }),
    head: 'zzz',
    status: 0,
    docsOnly: 'false',
    says: 'not certain of the list',
  },
  {
    name: 'the file list failing three times, unlabeled',
    routes: changesRoutes({ body: pr({ count: 2 }) }, { body: DOCS, fail: 3 }),
    status: 0,
    docsOnly: 'false',
    says: "couldn't list the files in 3 tries",
    sleeps: 2,
  },
  {
    name: 'the file list failing three times, labeled',
    routes: changesRoutes({ body: pr({ count: 2, labels: ['docs'] }) }, { body: DOCS, fail: 3 }),
    status: 1,
    docsOnly: 'false',
    says: UNCERTAIN,
    sleeps: 2,
  },
  {
    name: 'the file list failing twice, then read',
    routes: changesRoutes({ body: pr({ count: 2 }) }, { body: DOCS, fail: 2 }),
    status: 0,
    docsOnly: 'true',
    sleeps: 2,
  },
  {
    name: 'the pull request failing twice, then read',
    routes: changesRoutes({ body: pr({ count: 2, labels: ['docs'] }), fail: 2 }, { body: DOCS }),
    status: 0,
    docsOnly: 'true',
    sleeps: 2,
  },
  {
    name: 'the pull request failing three times',
    routes: changesRoutes({ body: pr({ count: 2 }), fail: 3 }, { body: DOCS }),
    status: 1,
    docsOnly: null,
    says: "Couldn't read pull request #7 in 3 tries",
    sleeps: 2,
  },
  {
    name: 'the label as Docs, on code',
    routes: changesRoutes({ body: pr({ count: 2, labels: ['Docs'] }) }, { body: CODE }),
    status: 1,
    docsOnly: 'false',
    says: NOT_DOCS,
  },
  {
    name: 'several labels, docs among them, on docs',
    routes: changesRoutes(
      { body: pr({ count: 2, labels: ['bug', 'docs', 'documentation'] }) },
      { body: DOCS },
    ),
    status: 0,
    docsOnly: 'true',
  },
  {
    name: 'several labels, docs among them, on code',
    routes: changesRoutes({ body: pr({ count: 2, labels: ['bug', 'docs'] }) }, { body: CODE }),
    status: 1,
    docsOnly: 'false',
    says: NOT_DOCS,
  },
  {
    name: 'several labels, none of them docs, on code',
    routes: changesRoutes(
      { body: pr({ count: 2, labels: ['documentation', 'docs-later'] }) },
      { body: CODE },
    ),
    status: 0,
    docsOnly: 'false',
  },
  {
    name: 'PRIVACY.md, which a test reads',
    routes: changesRoutes({ body: pr({ count: 1 }) }, { body: files('PRIVACY.md') }),
    status: 0,
    docsOnly: 'false',
  },
];

describe.skipIf(SKIP)(`the changes step, run${WHY}`, () => {
  test.each(CHANGES)('$name', (c) => {
    const r = runStep('changes', c.routes, { PR: '7', HEAD: c.head ?? 'abc' });
    expect(r.status, r.stdout).toBe(c.status);
    expect(r.output, r.stdout).toBe(c.docsOnly === null ? '' : `docs_only=${c.docsOnly}`);
    if (c.says) expect(r.stdout).toContain(c.says);
    if (c.status === 1) expect(r.stdout).toContain('::error::');
    expect(r.sleeps).toBe(c.sleeps ?? 0);
  });
});

// ── already-tested ───────────────────────────────────────────────────────────────────────────

const job = (name: string, conclusion: string) => ({ name, conclusion });
const FULL = {
  jobs: [
    job('docs only?', 'success'),
    job('test · guards (docs only)', 'skipped'),
    job('lint · Convex codegen · typecheck', 'success'),
    job('CI', 'success'),
  ],
};
const LANE_ONLY = {
  jobs: [
    job('docs only?', 'success'),
    job('test · guards (docs only)', 'success'),
    job('lint · Convex codegen · typecheck', 'skipped'),
    job('CI', 'success'),
  ],
};
const tested = (o: {
  runs?: unknown;
  jobs?: Record<number, Route>;
  pulls?: unknown;
  headTree?: string;
}) => ({
  'api repos/o/r/git/commits/m1': { body: { tree: { sha: 'T' } } },
  'api repos/o/r/commits/m1/pulls': {
    body: o.pulls ?? [{ merged_at: '2026-12-18T00:00:00Z', head: { sha: 'h1' } }],
  },
  'api repos/o/r/git/commits/h1': { body: { tree: { sha: o.headTree ?? 'T' } } },
  'run list': { body: o.runs ?? [{ databaseId: 11 }] },
  ...Object.fromEntries(
    Object.entries(o.jobs ?? {}).map(([id, r]) => [`api repos/o/r/actions/runs/${id}/jobs`, r]),
  ),
});

const TESTED: { name: string; routes: Record<string, Route>; skip: 'true' | 'false' }[] = [
  {
    name: 'a green full run on the same tree',
    routes: tested({ jobs: { 11: { body: FULL } } }),
    skip: 'true',
  },
  {
    name: 'a green lane-only run on the same tree',
    routes: tested({ jobs: { 11: { body: LANE_ONLY } } }),
    skip: 'false',
  },
  {
    name: 'a lane run and a full run on the same head',
    routes: tested({
      runs: [{ databaseId: 11 }, { databaseId: 12 }],
      jobs: { 11: { body: LANE_ONLY }, 12: { body: FULL } },
    }),
    skip: 'true',
  },
  {
    name: 'a full run whose jobs come in two pages',
    routes: tested({
      jobs: { 11: { pages: [{ jobs: FULL.jobs.slice(0, 2) }, { jobs: FULL.jobs.slice(2) }] } },
    }),
    skip: 'true',
  },
  {
    name: 'a run from before the lane (no lane job)',
    routes: tested({
      jobs: { 11: { body: { jobs: [job('lint · Convex codegen · typecheck', 'success')] } } },
    }),
    skip: 'false',
  },
  {
    name: 'the jobs API failing',
    routes: tested({ jobs: { 11: { body: FULL, fail: 9 } } }),
    skip: 'false',
  },
  { name: 'no green run', routes: tested({ runs: [] }), skip: 'false' },
  {
    name: 'no merged pull request',
    routes: tested({ pulls: [], jobs: { 11: { body: FULL } } }),
    skip: 'false',
  },
  {
    name: 'a different tree',
    routes: tested({ headTree: 'U', jobs: { 11: { body: FULL } } }),
    skip: 'false',
  },
];

describe.skipIf(SKIP)(`the already-tested step, run${WHY}`, () => {
  test.each(TESTED)('$name → skip=$skip', (c) => {
    const r = runStep('already-tested', c.routes, { SHA: 'm1' });
    expect(r.status, r.stdout).toBe(0);
    expect(r.output, r.stdout).toBe(`skip=${c.skip}`);
  });
});
