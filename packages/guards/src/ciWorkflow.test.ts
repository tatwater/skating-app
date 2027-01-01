/**
 * **CI's own rules, held** (B01-5f review R12): the nightly full run is the backstop for a push to
 * main that skipped as already tested, so nothing may cancel it — not a merge landing while it runs.
 * Read from `.github/workflows/ci.yml`: the concurrency group and `cancel-in-progress`, evaluated for
 * each event the workflow runs on (GitHub's `==` and `||` over `github.event_name` and `github.ref`).
 *
 * And its shape since the tests were split into parallel jobs (2026-11-23): every job honors the
 * already-tested skip, one final `CI` check depends on every other job, and the test jobs together
 * run every package's tests — one job runs whatever the others don't name, and a package split by
 * Vitest project is split into a filter and its negation, so a new package or project lands
 * somewhere rather than nowhere.
 *
 * And since the long suites run in shards (2026-12-16): a sharded job's matrix lists every shard
 * from 1 to the N its command divides by — a matrix of `[1, 2, 3]` under `--shard=…/4` would drop
 * a quarter of the suite and stay green — and the Convex merge expects that many reports and
 * checks the coverage thresholds over them.
 *
 * And since the docs lane (2026-12-18): a pull request that changes only documentation runs the
 * guards alone, so every heavy job also honors the lane's skip, the guards-only job runs only in the
 * lane, and `CI`'s rule is `docs-lane.mjs gather` (the lane's own checks are `docsLane.test.ts`).
 *
 * And a pull request's jobs all fit on the runners GitHub gives at once, with every coverage
 * threshold still checked there (D619).
 *
 * And every job has a time limit (2026-12-31), since a test that never lets go of its thread can't be
 * stopped by Vitest's.
 *
 * A lint over the workflow's text, not a run of GitHub Actions: the expressions are evaluated here
 * as GitHub would for the few operators they use.
 */

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from 'vitest';
import { parse } from 'yaml';

const REPO = resolve(__dirname, '../../..');
const CI = readFileSync(resolve(REPO, '.github/workflows/ci.yml'), 'utf8');

/** A job as the YAML parser reads it: the fields these checks look at. */
type Job = {
  name?: string;
  needs?: string | string[];
  if?: string;
  'continue-on-error'?: unknown;
  'timeout-minutes'?: unknown;
  strategy?: { matrix?: Record<string, unknown> };
  steps?: {
    name?: string;
    uses?: string;
    with?: Record<string, unknown>;
    run?: string;
    env?: Record<string, string>;
    'continue-on-error'?: unknown;
    'timeout-minutes'?: unknown;
  }[];
};
/** The workflow parsed — the structural checks read this, not the text. */
const WORKFLOW = parse(CI) as { jobs: Record<string, Job> };
const JOBS = WORKFLOW.jobs;

/** The workflow-level `concurrency:` block's two values, as written. */
function concurrency(): { group: string; cancel: string } {
  const block = /^concurrency:\n((?:[ ]{2}.*\n)+)/m.exec(CI)?.[1] ?? '';
  const value = (key: string) =>
    (new RegExp(`^\\s+${key}:\\s*(.+)$`, 'm').exec(block)?.[1] ?? '').trim();
  return { group: value('group'), cancel: value('cancel-in-progress') };
}

/** A value with its `${{ … }}` expressions evaluated for an event on a ref. */
function evaluate(text: string, event: string, ref: string): string {
  return text.replace(/\$\{\{\s*([\s\S]+?)\s*\}\}/g, (_, expr: string) => {
    const js = expr
      .replace(/github\.event_name/g, JSON.stringify(event))
      .replace(/github\.ref/g, JSON.stringify(ref))
      .replace(/'([^']*)'/g, (_m, s: string) => JSON.stringify(s))
      .replace(/==/g, '===')
      .replace(/!===/g, '!==');
    if (!/^[\s"\w/.\-=!|&()]+$/.test(js))
      throw new Error(`An expression this lint can't read: ${expr}`);
    return String(new Function(`return (${js});`)());
  });
}

const MAIN = 'refs/heads/main';
const at = (event: string, ref = MAIN) => {
  const { group, cancel } = concurrency();
  return { group: evaluate(group, event, ref), cancel: evaluate(cancel, event, ref) === 'true' };
};

test('the workflow runs nightly and by hand, beside pushes and pull requests', () => {
  expect(CI).toMatch(/^\s+schedule:\n\s+- cron: /m);
  expect(CI).toMatch(/^\s+workflow_dispatch:/m);
});

test('the nightly and a manual run are never cancelled, and never share a push’s group', () => {
  for (const event of ['schedule', 'workflow_dispatch']) {
    expect(at(event).cancel, event).toBe(false);
    expect(at(event).group, event).not.toBe(at('push').group);
  }
  expect(at('schedule').group).not.toBe(at('workflow_dispatch').group);
});

test('every job has a time limit, so a stuck one can’t run for GitHub’s six hours', () => {
  for (const [id, job] of Object.entries(JOBS)) {
    const minutes = job['timeout-minutes'];
    expect(Number.isInteger(minutes), `${id} has timeout-minutes`).toBe(true);
    // The slowest passes in under ten: one that needs more than this wants splitting, not more time.
    expect(minutes, id).toBeGreaterThanOrEqual(5);
    expect(minutes, id).toBeLessThanOrEqual(20);
  }
});

test('core’s log is streamed, so one stopped at the time limit says which file it was stuck on', () => {
  // Turbo's own choice on GitHub is to print a package's log once its task has ended.
  for (const id of ['test-core', 'test-rest']) {
    const run = JOBS[id]?.steps?.find((s) => s.run?.includes('turbo run test'));
    expect(run?.env?.TURBO_LOG_ORDER, id).toBe('stream');
  }
});

/** Each job's block of text under `jobs:`, by its id. */
function jobs(): Map<string, string> {
  const body = CI.slice(CI.search(/^jobs:\n/m));
  const out = new Map<string, string>();
  const ids = [...body.matchAll(/^ {2}([\w-]+):\n/gm)];
  ids.forEach((m, i) => {
    out.set(m[1] as string, body.slice(m.index, ids[i + 1]?.index ?? body.length));
  });
  return out;
}

/** A job's `needs:`, parsed: one id or a list, always a list here. */
function needsOf(id: string): string[] {
  const needs = JOBS[id]?.needs ?? [];
  return typeof needs === 'string' ? [needs] : needs;
}

/** Every `run:` script of a job's steps, joined: the text the script checks read. */
const scriptsOf = (id: string) =>
  (JOBS[id]?.steps ?? []).flatMap((s) => (s.run === undefined ? [] : [s.run])).join('\n');

const SKIP_IF =
  // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression, not a template
  "${{ !cancelled() && needs.already-tested.outputs.skip != 'true' && needs.changes.outputs.docs_only != 'true' }}";
const FINAL = 'ci';
/** The docs lane's two jobs: the decision, and the guards that run alone in the lane. */
const LANE_JOBS = ['changes', 'docs-guards'];
/** The one job that waits on another before it starts: the Convex merge, on the Convex shards. */
const AFTER: Record<string, string[]> = { 'coverage-convex': ['test-convex'] };

test('every job honors the already-tested skip and the docs lane’s, the same way', () => {
  const ids = Object.keys(JOBS);
  // A floor: the split parsed (a parse that found nothing would pass anything), and the text's
  // job list is the parser's (the script checks below read the text).
  expect(ids.length).toBeGreaterThanOrEqual(10);
  expect([...jobs().keys()]).toEqual(ids);
  for (const id of ids) {
    if (id === 'already-tested' || id === FINAL || LANE_JOBS.includes(id)) continue;
    // Nothing else waits: a job that needed another would run after it, not beside it. A job
    // added later lands here too, so it can neither run in the lane nor be forgotten by it.
    expect(needsOf(id).sort(), id).toEqual(
      ['already-tested', 'changes', ...(AFTER[id] ?? [])].sort(),
    );
    expect(JOBS[id]?.if, id).toBe(SKIP_IF);
  }
});

test('already-tested counts only a full run, by the two jobs’ own names', () => {
  // A rename of either job would otherwise make every push run everything (the checks job never
  // found) or, worse, match nothing it should: so the names it asks for are the jobs' own.
  const env = JOBS['already-tested']?.steps?.[0]?.env ?? {};
  expect(env.CHECKS_JOB).toBe(JOBS.checks?.name);
  expect(env.LANE_JOB).toBe(JOBS['docs-guards']?.name);
  expect(env.CHECKS_JOB).toBe('lint · Convex codegen · typecheck');
  expect(env.LANE_JOB).toBe('test · guards (docs only)');
  const run = scriptsOf('already-tested');
  expect(run).toContain('gh api --paginate "repos/$REPO/actions/runs/$id/jobs"');
  expect(run).toContain(
    `any(.name == $checks and .conclusion == "success") and any(.name == $lane and .conclusion == "skipped")`,
  );
  expect(run).toContain('if [ "$headTree" = "$tree" ] && [ "$full" -gt 0 ]; then skip=true; fi');
});

test('the guards-only job runs in the docs lane alone, and runs the guards and nothing else', () => {
  const job = JOBS['docs-guards'];
  expect(needsOf('docs-guards')).toEqual(['changes']);
  // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression, not a template
  expect(job?.if).toBe("${{ !cancelled() && needs.changes.outputs.docs_only == 'true' }}");
  expect(scriptsOf('docs-guards')).toBe('pnpm exec turbo run test --filter=@skating/guards');
  expect(job?.steps?.[1]?.uses).toBe('./.github/actions/setup');
  // `changes` runs on a pull request alone, so on a push, the nightly and a manual run the lane
  // never opens: they behave exactly as before it.
  expect(JOBS.changes?.if).toBe("github.event_name == 'pull_request'");
  expect(needsOf('changes')).toEqual([]);
});

test('one final check passes only when every other job has, and depends on all of them', () => {
  const final = JOBS[FINAL];
  expect(final?.name).toBe('CI');
  // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression, not a template
  expect(final?.if).toBe('${{ always() }}');
  const needs = needsOf(FINAL);
  expect(needs.length).toBeGreaterThan(0);
  expect(needs.sort()).toEqual(
    Object.keys(JOBS)
      .filter((id) => id !== FINAL)
      .sort(),
  );
  // Its one rule is `docs-lane.mjs gather`, every job's result in and the run's two outputs beside
  // them (its three green modes and its reds are `docsLane.test.ts`'s). The script is the only one
  // folder of the checkout, which keeps no credentials.
  const steps = final?.steps ?? [];
  expect(steps).toHaveLength(2);
  expect(steps[0]?.uses).toMatch(/^actions\/checkout@/);
  expect(steps[0]?.with).toEqual({
    'persist-credentials': false,
    'sparse-checkout': '.github/scripts',
  });
  expect(steps[1]?.env).toEqual({
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression, not a template
    NEEDS: '${{ toJSON(needs) }}',
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression, not a template
    SKIP: '${{ needs.already-tested.outputs.skip }}',
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression, not a template
    DOCS_ONLY: '${{ needs.changes.outputs.docs_only }}',
  });
  expect(steps[1]?.run).toBe('node .github/scripts/docs-lane.mjs gather');
});

/**
 * Every test run in the workflow, its package filters and the args passed to vitest: `turbo run test`,
 * and the web units' own `vitest run` (Turbo would drop the `TZ` they run under).
 */
function testRuns(): { job: string; filters: string[]; args: string }[] {
  // The lane's guards-only run is the docs lane's alternative to the split, not a part of it.
  return [...jobs()]
    .filter(([job]) => job !== 'docs-guards')
    .flatMap(([job, text]) => [
      ...[...text.matchAll(/turbo run test((?: --filter=\S+)*)(?: -- (.+))?$/gm)].map((m) => ({
        job,
        filters: [...(m[1] ?? '').matchAll(/--filter='?([^'\s]+)'?/g)].map((f) => f[1] as string),
        args: (m[2] ?? '').trim(),
      })),
      ...[...text.matchAll(/pnpm --filter (\S+) exec vitest run (.+)$/gm)].map((m) => ({
        job,
        filters: [m[1] as string],
        args: (m[2] as string).trim(),
      })),
    ]);
}

/** The `--project` a run's args name, or '' for none. */
const projectOf = (args: string) =>
  /(?:^|\s)--project[= ]'?([^'\s]+)'?(?=\s|$)/.exec(args)?.[1] ?? '';

test('the test jobs together run every package’s tests — pnpm test, split, with nothing left out', () => {
  const runs = testRuns();
  expect(runs.length).toBeGreaterThanOrEqual(4);
  // The packages a job names on its own, and the one job that runs everything but those.
  const named = new Set(runs.flatMap((r) => r.filters.filter((f) => !f.startsWith('!'))));
  const rest = runs.filter(
    (r) => r.filters.length > 0 && r.filters.every((f) => f.startsWith('!')),
  );
  expect(rest, 'exactly one job runs every package not named elsewhere').toHaveLength(1);
  expect(new Set(rest[0]?.filters.map((f) => f.slice(1)))).toEqual(named);
  // No run is unfiltered (that would be the whole suite again) or mixes the two shapes.
  for (const r of runs) {
    expect(r.filters.length, r.job).toBeGreaterThan(0);
  }
  // A package split across jobs by Vitest project is split exactly in two: a filter and its negation.
  for (const pkg of named) {
    const projects = runs.filter((r) => r.filters.includes(pkg)).map((r) => projectOf(r.args));
    if (projects.length === 1) {
      expect(projects, pkg).toEqual(['']);
      continue;
    }
    expect(projects, pkg).toHaveLength(2);
    const [positive, negative] = [...projects].sort(
      (a, b) => Number(a.startsWith('!')) - Number(b.startsWith('!')),
    );
    expect(negative, pkg).toBe(`!${positive}`);
  }
});

/** A job's `shard:` matrix, parsed, or null when it has none. */
function shardMatrix(id: string): number[] | null {
  const shard = JOBS[id]?.strategy?.matrix?.shard;
  return Array.isArray(shard) ? (shard as number[]) : null;
}

/** Every shard count a job's commands divide its suite by: the N of each `--shard=…/N` (or `--shard …/N`). */
const shardCounts = (text: string) =>
  [...text.matchAll(/--shard[= ](?:\$\{\{[^}]*\}\}|[^\s/])*\/(\d+)/g)].map((m) => Number(m[1]));

/** Every N a job's names and messages say it is split into: `… ${{ matrix.shard }}/N`, `$SHARD/N`. */
const shardLabels = (text: string) =>
  [...text.matchAll(/(?:\$\{\{ matrix\.shard \}\}|\$SHARD)\/(\d+)/g)].map((m) => Number(m[1]));

test('a sharded job runs every shard, 1 to the N its command divides by, and only there', () => {
  const sharded = [...jobs()].filter(([id]) => shardMatrix(id) !== null);
  // A floor: the three sharded suites parsed (Convex, the web units, the web stories).
  expect(sharded.map(([id]) => id).sort()).toEqual([
    'test-convex',
    'test-web-stories',
    'test-web-units',
  ]);
  for (const [id, text] of sharded) {
    const matrix = shardMatrix(id) as number[];
    // Every combination runs: an `exclude:` (or an `include:`) would drop or add a leg silently —
    // `exclude: [{ zone: Etc/GMT+11, shard: 2 }]` is half a zone's tests gone, and CI still green.
    const keys = Object.keys(JOBS[id]?.strategy?.matrix ?? {});
    expect(keys, `${id}'s matrix`).not.toContain('exclude');
    expect(keys, `${id}'s matrix`).not.toContain('include');
    const counts = shardCounts(text);
    expect(counts.length, `${id} runs a --shard`).toBeGreaterThan(0);
    for (const n of [...counts, ...shardLabels(text)]) {
      expect(matrix, `${id}: …/${n} needs every shard 1–${n}`).toEqual(
        Array.from({ length: n }, (_, i) => i + 1),
      );
    }
    // The shard comes from the matrix, never a number written into the command.
    expect(text, id).toMatch(/--shard=(?:\$\{\{ matrix\.shard \}\}|"\$SHARD)\//);
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression, not a template
    if (text.includes('$SHARD')) expect(text, id).toContain('SHARD: ${{ matrix.shard }}');
  }
  // No job without a shard matrix runs a shard: it would run a part of a suite and nothing the rest.
  for (const [id, text] of jobs()) {
    if (shardMatrix(id) === null) expect(shardCounts(text), id).toEqual([]);
  }
});

test('the Convex shards’ coverage is checked once, merged: every shard’s report, the whole suite', () => {
  const all = jobs();
  const shards = all.get('test-convex') ?? '';
  const merge = all.get('coverage-convex') ?? '';
  const n = (shardMatrix('test-convex') ?? []).length;
  expect(n).toBeGreaterThan(1);
  // Each shard writes a blob and uploads it; the merge needs the shards and takes every blob.
  expect(shards).toContain('--reporter=blob');
  expect(shards).toContain('path: packages/convex/.vitest/blob');
  expect(needsOf('coverage-convex')).toContain('test-convex');
  expect(merge).toContain('pattern: convex-blob-*');
  // It counts N reports, runs the merge with coverage (the thresholds), and matches the files run
  // to the suite's files.
  // Each check in its failing form: a count that is not N, and a file list that differs, exit 1
  // under `set -euo pipefail` — never a warning.
  const script = scriptsOf('coverage-convex');
  expect(script.startsWith('set -euo pipefail\n'), 'the merge script fails fast').toBe(true);
  expect(script).toContain(
    `if [ "$blobs" -ne ${n} ]; then echo "::error::$blobs of ${n} shard reports"; exit 1; fi\n`,
  );
  expect(script).toMatch(/\npnpm exec vitest run --merge-reports --coverage [^\n|;&]*\n/);
  expect(script).toContain('vitest list --filesOnly');
  expect(script).toMatch(
    /\nif ! diff \.vitest\/want\.txt \.vitest\/ran\.txt; then\n {2}echo "::error::[^\n]*"\n {2}exit 1\nfi\n/,
  );
  expect(merge).toContain('path: packages/convex/coverage');
  // The package's config drops the thresholds for a `--shard` run only — never for the merge.
  const config = readFileSync(resolve(REPO, 'packages/convex/vitest.config.ts'), 'utf8');
  expect(config).toContain(
    "const SHARD_RUN = ARGV.some((arg) => arg === '--shard' || arg.startsWith('--shard='));",
  );
  expect(config).toMatch(/thresholds: SHARD_RUN\s+\? undefined\s+: \{/);
});

/** The jobs that test something, and the merge: none of them may pass a failure. */
const TESTING = [
  'docs-guards',
  'checks',
  'test-convex',
  'coverage-convex',
  'test-web-units',
  'test-web-stories',
  'test-core',
  'test-rest',
];

test('no job or step that tests anything can pass a failure: no continue-on-error, no || true', () => {
  expect(TESTING.filter((id) => JOBS[id] === undefined)).toEqual([]);
  // `continue-on-error` anywhere: on a job, its failure reads as success to `CI`; on a step, the job
  // goes on green.
  for (const [id, job] of Object.entries(JOBS)) {
    expect(job['continue-on-error'], id).toBeUndefined();
    for (const step of job.steps ?? []) {
      expect(step['continue-on-error'], `${id}: ${step.name ?? step.run}`).toBeUndefined();
    }
  }
  // A command whose failure is swallowed: `|| true`, `|| :`, `|| echo …`, `|| exit 0`, `; true`,
  // `set +e`. (`already-tested` alone may: any doubt there runs everything.)
  const SWALLOW = /\|\|\s*(?:true|:|echo\b|exit 0)|;\s*true\b|\bset\s+\+e\b/;
  for (const id of TESTING) {
    for (const line of scriptsOf(id).split('\n')) {
      expect(SWALLOW.test(line), `${id}: ${line.trim()}`).toBe(false);
    }
  }
});

test('the Convex suite’s slowest-first list names files that are still there, each once', () => {
  const list = JSON.parse(
    readFileSync(resolve(REPO, 'packages/convex/test/slowestFirst.json'), 'utf8'),
  ) as string[];
  expect(list.length).toBeGreaterThan(0);
  expect(new Set(list).size).toBe(list.length);
  const gone = list.filter((f) => !existsSync(resolve(REPO, 'packages/convex', f)));
  expect(gone, 'a renamed or deleted file: update packages/convex/test/slowestFirst.json').toEqual(
    [],
  );
});

test('Chromium is installed only where the stories run', () => {
  const installs = [...jobs()].filter(([, text]) => text.includes('playwright install'));
  expect(installs.map(([id]) => id)).toEqual(['test-web-stories']);
  expect(installs[0]?.[1]).toContain('--project=storybook');
});

test('no job installs system packages for Chromium, and its steps can’t wait on a slow server for long', () => {
  // `--with-deps` runs apt on every run, for fonts no story draws with: a slow mirror held a job nine minutes.
  for (const id of Object.keys(JOBS))
    expect(scriptsOf(id), id).not.toMatch(/--with-deps|install-deps/);
  const steps = JOBS['test-web-stories']?.steps ?? [];
  const cache = steps.findIndex((step) => step.uses?.startsWith('actions/cache@'));
  const install = steps.findIndex((step) => step.run?.includes('playwright install'));
  // Kept by Playwright's version, so an upgrade never finds the old browser, and restored before the
  // install, which downloads only what's missing.
  expect(steps[cache]?.with?.key).toContain('steps.playwright.outputs.version');
  expect(cache).toBeGreaterThan(-1);
  expect(install).toBeGreaterThan(cache);
  for (const at of [cache, install]) expect(steps[at]?.['timeout-minutes']).toBeLessThanOrEqual(3);
});

/** The zones the web units run in for an event, from the matrix's `fromJSON(a && b || c)`. */
function zonesFor(event: string): string[] {
  const zone = JOBS['test-web-units']?.strategy?.matrix?.zone;
  const m =
    /^\$\{\{ fromJSON\(github\.event_name == '(\w+)' && '(\[[^']+\])' \|\| '(\[[^']+\])'\) \}\}$/.exec(
      String(zone),
    );
  if (m === null) throw new Error(`A zone matrix this lint can't read: ${String(zone)}`);
  return JSON.parse((event === m[1] ? m[2] : m[3]) as string) as string[];
}

test('the web units run in three zones, 1 AM local and both ends of the date line, and off a pull request in UTC too', () => {
  const three = ['1 AM local', 'Etc/GMT-14', 'Etc/GMT+11'];
  expect(zonesFor('pull_request')).toEqual(three);
  for (const event of ['push', 'schedule', 'workflow_dispatch']) {
    expect(zonesFor(event), event).toEqual([...three, 'UTC']);
  }
  const script = scriptsOf('test-web-units');
  expect(script).toContain('if [ "$ZONE" = "1 AM local" ]; then');
  expect(script).toContain(
    `TZ="$ZONE" pnpm --filter @skating/web exec vitest run --project '!storybook' --shard="$SHARD/`,
  );
});

/** How many runners a job takes on a pull request: one for each combination of its matrix, whatever its keys. */
function legsOf(id: string): number {
  return Object.entries(JOBS[id]?.strategy?.matrix ?? {}).reduce((legs, [key, written]) => {
    const values = id === 'test-web-units' && key === 'zone' ? zonesFor('pull_request') : written;
    if (!Array.isArray(values)) throw new Error(`${id}: a matrix this lint can't count: ${key}`);
    return legs * values.length;
  }, 1);
}

test('a pull request’s jobs fit under the 20 GitHub runs at once, so none waits for a runner', () => {
  // The jobs that run side by side on a full pull request run, each matrix leg one: not those before
  // them (`changes`), after them (the Convex merge, `CI`), or skipped (the lane's, a push's).
  const apart = ['already-tested', ...LANE_JOBS, ...Object.keys(AFTER), FINAL];
  const legs = Object.keys(JOBS)
    .filter((id) => !apart.includes(id))
    .map(legsOf);
  expect(legs.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(20);
});

test('coverage that can fail a pull request is collected on one, and only the web’s, which can’t, is not', () => {
  // The web package has no thresholds. Were it given some, a pull request would have to collect it.
  const web = readFileSync(resolve(REPO, 'apps/web/vitest.config.ts'), 'utf8');
  expect(web).toContain('coverage: {');
  expect(web).not.toMatch(/\bthresholds\b/);
  for (const [id, text] of jobs()) {
    if (id.startsWith('test-web-')) expect(text, id).toContain('--coverage.enabled=');
    else expect(text, id).not.toMatch(/--(?:no-)?coverage[.=]|--no-coverage/);
  }
});

test('a push or a pull request still cancels its own superseded run', () => {
  expect(at('push')).toMatchObject({ cancel: true });
  expect(at('push').group).toBe(at('push').group);
  expect(at('pull_request', 'refs/pull/7/merge')).toMatchObject({ cancel: true });
  expect(at('pull_request', 'refs/pull/7/merge').group).not.toBe(
    at('pull_request', 'refs/pull/8/merge').group,
  );
});
