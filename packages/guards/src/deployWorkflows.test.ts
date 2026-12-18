/**
 * **The deploy workflows' safety, held** (B07 §4 and §9, D466). Each test is a property a future edit
 * could quietly undo, read from `.github/` as GitHub would:
 *
 * - **Actions pinned by commit**, in every workflow and the shared setup action: a tag can be moved
 *   to other code; a commit can't.
 * - **Read-only tokens** unless a job needs more: every workflow sets its own default, no workflow
 *   writes but to move a website branch, and only the deploy workflows' website jobs do that.
 * - **No deploy key reachable from a pull request**: no workflow runs on the triggers that carry a
 *   fork's code with the repository's secrets (`pull_request_target`, `workflow_run`, comments);
 *   the deploy key is named only in the two deploy workflows, which run only on a push to main or by
 *   hand; only their backend jobs enter an environment (`convex-production`, `convex-dev`: named
 *   apart from Vercel's own Production and Preview, as names ignore case); the key reaches one
 *   step's `env` there, never a job's or the workflow's; and no workflow hands its secrets on
 *   wholesale.
 * - **Backend before website**: the website job needs the backend job and has no condition that
 *   would run it after a failure or a skip; only the backend job deploys and only the website job
 *   moves a branch.
 * - **One deploy per target, never cancelled halfway**: a concurrency group per workflow, never
 *   `cancel-in-progress`.
 * - **No injection**: no `${{ … }}` inside a deploy workflow's scripts, or the setup action's —
 *   inputs and variables reach the script through `env`.
 * - **Each gate reads its own hold**: dev's `DEV_DEPLOY_HOLD`, production's `PRODUCTION_DEPLOY_HOLD`;
 *   the backend steps get the run's own read-only token, to measure the commit again.
 * - **A fresh install that runs `postinstall`** before the backend deploys, by the setup action.
 * - **The refresh can't write production, or leak** (B07 §5): `refresh-dev.yml` runs only by hand,
 *   only its one job enters an environment (`convex-dev`); dev's deploy key reaches only that job's
 *   step envs, production's read key exactly one step, never beside a deploy key, and the staff
 *   list only that step; it shares dev's lock; no step uploads, caches or sends what it makes; and
 *   its close runs on every ending once `begin` has run.
 *
 * A lint over the files' YAML, not a run of GitHub Actions. The script the steps run is held by
 * `deployScript.test.ts`.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { parse } from 'yaml';

const REPO = resolve(__dirname, '../../..');
const WORKFLOWS = resolve(REPO, '.github/workflows');
const SETUP = resolve(REPO, '.github/actions/setup/action.yml');

type Step = {
  name?: string;
  uses?: string;
  run?: string;
  env?: Record<string, unknown>;
  with?: Record<string, unknown>;
};
type Job = {
  name?: string;
  needs?: string | string[];
  if?: string;
  environment?: string | { name: string };
  permissions?: Record<string, string> | string;
  env?: Record<string, unknown>;
  secrets?: unknown;
  uses?: string;
  steps?: Step[];
};
type Workflow = {
  name: string;
  on: Record<string, unknown> | string | string[];
  permissions?: Record<string, string> | string;
  env?: Record<string, unknown>;
  concurrency?: { group?: string; 'cancel-in-progress'?: unknown } | string;
  jobs: Record<string, Job>;
};

const files = readdirSync(WORKFLOWS).filter((f) => /\.ya?ml$/.test(f));
const TEXT = Object.fromEntries(files.map((f) => [f, readFileSync(join(WORKFLOWS, f), 'utf8')]));
const PARSED = Object.fromEntries(files.map((f) => [f, parse(TEXT[f] as string) as Workflow]));
const wf = (f: string) => PARSED[f] as Workflow;

/** The refresh of dev from production (B07 §5). */
const REFRESH = 'refresh-dev.yml';
/** The refresh's steps that act on dev, each holding dev's deploy key (`refresh.mjs`). */
const REFRESH_DEV_STEPS = ['begin', 'count', 'clear', 'import', 'seed', 'rebuild', 'finish'];

/** The two deploy workflows, by the target each deploys. */
const DEPLOYS = { 'deploy-production.yml': 'production', 'deploy-dev.yml': 'dev' } as const;
type DeployFile = keyof typeof DEPLOYS;
const DEPLOY_FILES = Object.keys(DEPLOYS) as DeployFile[];
/**
 * The GitHub environment each target's key lives in. Not `production` or `dev`: the repository
 * already holds Vercel's Production and Preview environments, and GitHub's names ignore case.
 */
const ENVIRONMENTS = { production: 'convex-production', dev: 'convex-dev' } as const;
/** Each gate's campaign hold. */
const HOLDS = { production: 'PRODUCTION_DEPLOY_HOLD', dev: 'DEV_DEPLOY_HOLD' } as const;

const triggers = (w: Workflow): string[] =>
  typeof w.on === 'string' ? [w.on] : Array.isArray(w.on) ? w.on : Object.keys(w.on ?? {});
const needsOf = (j: Job): string[] => (typeof j.needs === 'string' ? [j.needs] : (j.needs ?? []));
const envName = (j: Job) =>
  typeof j.environment === 'string' ? j.environment : j.environment?.name;

test('the workflows parsed, the two deploy workflows and the refresh among them', () => {
  expect(files.length).toBeGreaterThanOrEqual(4);
  for (const f of [...DEPLOY_FILES, REFRESH]) expect(files, f).toContain(f);
  for (const f of files) expect(Object.keys(wf(f).jobs ?? {}).length, f).toBeGreaterThan(0);
});

describe('actions are pinned by commit', () => {
  const sources = [
    ...files.map((f) => [`.github/workflows/${f}`, TEXT[f] as string] as const),
    ['.github/actions/setup/action.yml', readFileSync(SETUP, 'utf8')] as const,
  ];

  test('every `uses:` is a local action, or an action at a full commit sha with its version noted', () => {
    let seen = 0;
    for (const [path, text] of sources) {
      for (const m of text.matchAll(/^\s*(?:-\s+)?uses:\s*(\S+)(.*)$/gm)) {
        const [ref, rest] = [m[1] as string, (m[2] ?? '').trim()];
        seen++;
        if (ref.startsWith('./')) continue;
        expect(ref, `${path}: ${ref}`).toMatch(/^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/);
        expect(rest, `${path}: ${ref} names the version it pins`).toMatch(/^# v\d/);
      }
    }
    // A floor: the scan found the actions (checkout, setup-node, pnpm, the artifacts, the setup).
    expect(seen).toBeGreaterThanOrEqual(20);
  });

  test('no reusable workflow from another repository (it would run its own pinned-or-not actions)', () => {
    for (const f of files) {
      for (const [id, job] of Object.entries(wf(f).jobs)) {
        if (job.uses) expect(job.uses, `${f}: ${id}`).toMatch(/^\.\//);
      }
    }
  });
});

describe('tokens are read-only unless a job needs more', () => {
  const writes = (p: Job['permissions']) =>
    typeof p === 'string'
      ? p === 'write-all'
        ? ['write-all']
        : []
      : Object.entries(p ?? {})
          .filter(([, v]) => v === 'write')
          .map(([k]) => k);

  test('every workflow sets its own default, and that default writes nothing', () => {
    for (const f of files) {
      const p = wf(f).permissions;
      expect(p, `${f} sets permissions`).toBeDefined();
      expect(p, f).not.toBe('read-all');
      expect(writes(p), f).toEqual([]);
    }
  });

  test('the only job that writes is a deploy workflow’s website job, and only its contents', () => {
    const writers: string[] = [];
    for (const f of files) {
      for (const [id, job] of Object.entries(wf(f).jobs)) {
        const w = writes(job.permissions);
        if (w.length > 0) writers.push(`${f}:${id}:${w.join(',')}`);
      }
    }
    expect(writers.sort()).toEqual(
      ['deploy-dev.yml:website:contents', 'deploy-production.yml:website:contents'].sort(),
    );
  });
});

describe('no deploy key is reachable from a pull request', () => {
  /** The triggers that run with the repository's secrets on behalf of someone else's code. */
  const DANGEROUS = [
    'pull_request_target',
    'workflow_run',
    'issue_comment',
    'pull_request_review',
    'pull_request_review_comment',
    'discussion_comment',
  ];

  test('no workflow runs on a trigger that carries a fork’s change with the repository’s secrets', () => {
    for (const f of files) {
      for (const t of triggers(wf(f))) expect(DANGEROUS, `${f}: ${t}`).not.toContain(t);
    }
  });

  test('the deploy workflows run only by hand, or on a push to main', () => {
    for (const f of DEPLOY_FILES) {
      const on = wf(f).on as Record<string, { branches?: string[]; tags?: unknown } | null>;
      for (const t of triggers(wf(f))) {
        expect(['push', 'workflow_dispatch'], `${f}: ${t}`).toContain(t);
      }
      expect(on.workflow_dispatch, f).toBeDefined();
      if ('push' in on) {
        expect(on.push?.branches, f).toEqual(['main']);
        expect(on.push?.tags, f).toBeUndefined();
      }
    }
    expect(triggers(wf('deploy-production.yml'))).toEqual(['workflow_dispatch']);
    expect(triggers(wf('deploy-dev.yml')).sort()).toEqual(['push', 'workflow_dispatch']);
  });

  test('the refresh runs only by hand', () => {
    expect(triggers(wf(REFRESH))).toEqual(['workflow_dispatch']);
  });

  test('the deploy key is named only in a deploy workflow’s backend step, or a dev step of the refresh, inside an environment', () => {
    let named = 0;
    let refreshNamed = 0;
    for (const f of files) {
      const text = TEXT[f] as string;
      // Secrets handed on wholesale would carry the key anywhere.
      expect(text, f).not.toMatch(/secrets:\s*inherit/);
      expect(text, f).not.toMatch(/toJSON\(\s*secrets\s*\)/);
      const w = wf(f);
      expect(JSON.stringify(w.env ?? {}), `${f}: workflow env`).not.toContain('secrets.');
      for (const [id, job] of Object.entries(w.jobs)) {
        expect(JSON.stringify(job.env ?? {}), `${f}: ${id}'s env`).not.toContain('secrets.');
        for (const step of job.steps ?? []) {
          const inEnv = Object.values(step.env ?? {}).some((v) =>
            String(v).includes('secrets.CONVEX_DEPLOY_KEY'),
          );
          const anywhere = JSON.stringify({ ...step, env: undefined }).includes(
            'CONVEX_DEPLOY_KEY',
          );
          expect(anywhere, `${f}: ${id}: the key outside a step's env`).toBe(false);
          if (!inEnv) continue;
          if (f === REFRESH) {
            // Dev's key, in the refresh's one job, in dev's environment, for a step that acts on dev.
            refreshNamed++;
            expect(id, f).toBe('refresh');
            expect(envName(job), f).toBe(ENVIRONMENTS.dev);
            const step_ = /^node \.github\/scripts\/refresh\.mjs ([a-z]+)$/.exec(step.run ?? '');
            expect(REFRESH_DEV_STEPS, `${f}: ${step.name}`).toContain(step_?.[1]);
            continue;
          }
          named++;
          expect(DEPLOY_FILES as string[], `${f} names the deploy key`).toContain(f);
          expect(id, f).toBe('backend');
          expect(envName(job), f).toBe(ENVIRONMENTS[DEPLOYS[f as DeployFile]]);
        }
      }
      // And the text agrees with the parse: one mention per deploy workflow, the step's; one per
      // dev step in the refresh.
      const mentions = text.match(/secrets\.CONVEX_DEPLOY_KEY/g)?.length ?? 0;
      expect(mentions, f).toBe(f in DEPLOYS ? 1 : f === REFRESH ? REFRESH_DEV_STEPS.length : 0);
    }
    expect(named).toBe(2);
    expect(refreshNamed).toBe(REFRESH_DEV_STEPS.length);
  });

  test('production’s read key reaches one step of the refresh, which holds no deploy key', () => {
    let holders = 0;
    for (const f of files) {
      const text = TEXT[f] as string;
      const mentions = text.match(/secrets\.REFRESH_SOURCE_KEY/g)?.length ?? 0;
      expect(mentions, f).toBe(f === REFRESH ? 1 : 0);
      if (f !== REFRESH) expect(text, f).not.toContain('REFRESH_SOURCE_KEY');
      for (const [id, job] of Object.entries(wf(f).jobs)) {
        for (const step of job.steps ?? []) {
          const env = step.env ?? {};
          if (!('REFRESH_SOURCE_KEY' in env)) continue;
          holders++;
          expect(id).toBe('refresh');
          // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression, not a template
          expect(env.REFRESH_SOURCE_KEY).toBe('${{ secrets.REFRESH_SOURCE_KEY }}');
          expect(step.run).toBe('node .github/scripts/refresh.mjs read');
          // No deploy key or deployment beside it; the staff list is a secret of the environment,
          // since GitHub prints a step's variables in its public log and masks its secrets.
          expect(Object.keys(env).sort()).toEqual([
            'REFRESH_SOURCE_KEY',
            'REFRESH_STAFF_IDS',
            'RUN',
          ]);
          // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression, not a template
          expect(env.REFRESH_STAFF_IDS).toBe('${{ secrets.REFRESH_STAFF_IDS }}');
        }
      }
    }
    expect(holders).toBe(1);
  });

  test('a repository variable is a switch or a hold, never anything a public log shouldn’t show', () => {
    // GitHub prints a step's `env` in its log, variables' values in the clear; secrets are masked.
    const allowed = new Set([
      'DEPLOY_PRODUCTION',
      'PRODUCTION_DEPLOY_HOLD',
      'DEPLOY_DEV',
      'DEV_DEPLOY_HOLD',
      'DEPLOY_DEV_WEBSITE',
      'REFRESH_DEV',
    ]);
    const used = new Set<string>();
    for (const f of files) {
      for (const m of (TEXT[f] as string).matchAll(/\bvars\.([A-Za-z0-9_]+)/g)) {
        used.add(m[1] as string);
        expect(allowed.has(m[1] as string), `${f}: vars.${m[1]}`).toBe(true);
      }
    }
    expect([...used].sort()).toEqual([...allowed].sort());
  });

  test('the staff list reaches the refresh’s read step alone', () => {
    const holders: string[] = [];
    for (const f of files) {
      if (f !== REFRESH) expect(TEXT[f], f).not.toContain('REFRESH_STAFF_IDS');
      for (const job of Object.values(wf(f).jobs)) {
        for (const step of job.steps ?? []) {
          if (JSON.stringify(step).includes('REFRESH_STAFF_IDS')) holders.push(step.run ?? '');
        }
      }
    }
    expect(holders).toEqual(['node .github/scripts/refresh.mjs read']);
  });

  test('only the backend jobs enter an environment, each its own', () => {
    const entered: string[] = [];
    for (const f of files) {
      for (const [id, job] of Object.entries(wf(f).jobs)) {
        if (job.environment !== undefined) entered.push(`${f}:${id}:${envName(job)}`);
      }
    }
    expect(entered.sort()).toEqual(
      [
        'deploy-dev.yml:backend:convex-dev',
        'deploy-production.yml:backend:convex-production',
        'refresh-dev.yml:refresh:convex-dev',
      ].sort(),
    );
    // Never Vercel's names, in any case: GitHub's environment names ignore case.
    for (const e of entered) {
      expect(e.split(':')[2]?.toLowerCase(), e).not.toMatch(/^(production|preview|development)$/);
    }
  });

  test('the composite setup action reads no secret itself, and puts no expression inside a script', () => {
    const text = readFileSync(SETUP, 'utf8');
    expect(text).not.toMatch(/\$\{\{[^}]*secrets\./);
    const action = parse(text) as { runs: { steps: Step[] } };
    const scripts = action.runs.steps.flatMap((s) => (s.run === undefined ? [] : [s.run]));
    expect(scripts.length).toBeGreaterThan(0);
    for (const run of scripts) expect(run).not.toContain('${{');
  });
});

describe.each(DEPLOY_FILES)('%s: backend before website, one at a time', (f) => {
  const w = wf(f);
  const target = DEPLOYS[f];
  const scripts = (job: Job) =>
    (job.steps ?? []).flatMap((s) => (s.run === undefined ? [] : [s.run])).join('\n');

  test('three jobs: the gate, the backend after it, the website after both', () => {
    expect(Object.keys(w.jobs)).toEqual(['gate', 'backend', 'website']);
    expect(needsOf(w.jobs.gate as Job)).toEqual([]);
    expect(needsOf(w.jobs.backend as Job)).toEqual(['gate']);
    expect(needsOf(w.jobs.website as Job).sort()).toEqual(['backend', 'gate']);
  });

  test('the backend runs only on the gate’s word, and the website never after a failure or a skip', () => {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression, not a template
    expect(w.jobs.backend?.if).toBe("${{ needs.gate.outputs.go == 'true' }}");
    // A job-level `if` with no status function is `success() && …`: every job it needs succeeded.
    const websiteIf = w.jobs.website?.if ?? '';
    expect(websiteIf).not.toMatch(/always\(\)|failure\(\)|cancelled\(\)|success\(\)|\|\||!/);
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression, not a template
    expect(websiteIf).toBe(target === 'dev' ? "${{ needs.gate.outputs.website == 'true' }}" : '');
  });

  test('only the backend job deploys, and only the website job moves a branch — its target’s', () => {
    const deploys = Object.entries(w.jobs)
      .filter(([, j]) => /deploy\.mjs backend|convex deploy|convex-deploy/.test(scripts(j)))
      .map(([id]) => id);
    expect(deploys).toEqual(['backend']);
    expect(scripts(w.jobs.backend as Job)).toBe(
      `node .github/scripts/deploy.mjs backend ${target}`,
    );
    const movers = Object.entries(w.jobs)
      .filter(([, j]) => /move-branch|git push|\/git\/refs/.test(scripts(j)))
      .map(([id]) => id);
    expect(movers).toEqual(['website']);
    expect(scripts(w.jobs.website as Job)).toBe(
      `node .github/scripts/deploy.mjs move-branch ${target}`,
    );
    expect(scripts(w.jobs.gate as Job)).toBe(`node .github/scripts/deploy.mjs gate-${target}`);
  });

  test('a fresh install, by the setup action, before the backend deploys', () => {
    const steps = w.jobs.backend?.steps ?? [];
    const setup = steps.findIndex((s) => s.uses === './.github/actions/setup');
    const deploy = steps.findIndex((s) => (s.run ?? '').includes('deploy.mjs backend'));
    expect(setup).toBeGreaterThan(0);
    expect(deploy).toBeGreaterThan(setup);
    const action = readFileSync(SETUP, 'utf8');
    expect(action).toContain('run: pnpm install --frozen-lockfile\n');
    expect(action).not.toMatch(/--ignore-scripts|ignore-scripts\s*=\s*true/);
    // The checkout is the gate's commit, and leaves no token behind for the install or the deploy.
    expect(steps[0]?.with).toEqual({
      // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression, not a template
      ref: '${{ needs.gate.outputs.sha }}',
      'persist-credentials': false,
    });
  });

  test('the gate reads its own hold; the backend step gets the run’s token to measure again', () => {
    const gateEnv = w.jobs.gate?.steps?.at(-1)?.env ?? {};
    expect(gateEnv.HOLD).toBe(`\${{ vars.${HOLDS[target]} }}`);
    const backendEnv = (w.jobs.backend?.steps ?? []).find((s) =>
      (s.run ?? '').includes('deploy.mjs backend'),
    )?.env;
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression, not a template
    expect(backendEnv?.GH_TOKEN).toBe('${{ github.token }}');
    expect(w.jobs.backend?.permissions).toEqual({ contents: 'read' });
  });

  test('the backend step reads the hold again, and the attempt its gate answered in', () => {
    const backendEnv = (w.jobs.backend?.steps ?? []).find((s) =>
      (s.run ?? '').includes('deploy.mjs backend'),
    )?.env;
    // A campaign may have started while the run waited (the second line; deploy-settings 2.4 is the first).
    expect(backendEnv?.HOLD).toBe(`\${{ vars.${HOLDS[target]} }}`);
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression, not a template
    expect(backendEnv?.GATE_ATTEMPT).toBe('${{ needs.gate.outputs.attempt }}');
    const gateOutputs = (w.jobs.gate as { outputs?: Record<string, string> }).outputs;
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression, not a template
    expect(gateOutputs?.attempt).toBe('${{ steps.gate.outputs.attempt }}');
  });

  test('one run at a time per target, and none cancelled by another', () => {
    const c = w.concurrency as { group?: string; 'cancel-in-progress'?: unknown };
    expect(c.group).toBe(`deploy-${target}`);
    expect(c['cancel-in-progress']).toBe(false);
  });

  test('no expression inside a script: inputs and variables reach it through env', () => {
    for (const [id, job] of Object.entries(w.jobs)) {
      for (const step of job.steps ?? []) {
        expect(step.run ?? '', `${f}: ${id}`).not.toContain('${{');
      }
    }
  });

  test('every checkout leaves no credentials behind', () => {
    for (const [id, job] of Object.entries(w.jobs)) {
      for (const step of job.steps ?? []) {
        if (!(step.uses ?? '').startsWith('actions/checkout@')) continue;
        expect(step.with?.['persist-credentials'], `${f}: ${id}`).toBe(false);
      }
    }
  });
});

test('the two deploy workflows never share a concurrency group, nor one with CI; the refresh shares dev’s', () => {
  const groupOf = (f: string) => {
    const c = wf(f).concurrency;
    return typeof c === 'string' ? c : (c?.group ?? '');
  };
  const groups = files.filter((f) => f !== REFRESH).map(groupOf);
  expect(new Set(groups).size).toBe(groups.length);
  expect(groupOf(REFRESH)).toBe(groupOf('deploy-dev.yml'));
  const c = wf(REFRESH).concurrency as { 'cancel-in-progress'?: unknown };
  expect(c['cancel-in-progress']).toBe(false);
});

describe('refresh-dev.yml: the gate, then dev, read before written', () => {
  const w = wf(REFRESH);
  const job = w.jobs.refresh as Job;
  const steps = job.steps ?? [];
  const runs = steps.flatMap((s) => (s.run === undefined ? [] : [s.run]));

  test('two jobs: the gate, and the refresh only on its word', () => {
    expect(Object.keys(w.jobs)).toEqual(['gate', 'refresh']);
    expect(needsOf(job)).toEqual(['gate']);
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression, not a template
    expect(job.if).toBe("${{ needs.gate.outputs.go == 'true' }}");
    expect(w.jobs.gate?.steps?.at(-1)?.run).toBe('node .github/scripts/refresh.mjs gate');
    expect(JSON.stringify(w.jobs.gate)).not.toContain('secrets.');
    expect((job as { 'timeout-minutes'?: number })['timeout-minutes']).toBe(90);
  });

  test('its steps, in order: production read before dev is cleared or written', () => {
    expect(runs).toEqual(
      ['begin', 'count', 'read', 'clear', 'import', 'seed', 'rebuild', 'finish'].map(
        (s) => `node .github/scripts/refresh.mjs ${s}`,
      ),
    );
    const at = (s: string) => runs.indexOf(`node .github/scripts/refresh.mjs ${s}`);
    expect(at('read')).toBeLessThan(at('clear'));
    expect(at('read')).toBeLessThan(at('import'));
  });

  test('each step after begin runs only on its word; the close runs on every ending once begin ran', () => {
    for (const step of steps.slice(3)) {
      // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression, not a template
      const always = "${{ always() && steps.begin.outcome != 'skipped' }}";
      // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression, not a template
      const onGo = "${{ steps.begin.outputs.go == 'true' }}";
      const want = step.run === 'node .github/scripts/refresh.mjs finish' ? always : onGo;
      expect((step as { if?: string }).if, step.name).toBe(want);
    }
    // Only the seed may fail without stopping the rebuilds.
    const lenient = steps.filter(
      (s) => (s as { 'continue-on-error'?: boolean })['continue-on-error'],
    );
    expect(lenient.map((s) => s.run)).toEqual(['node .github/scripts/refresh.mjs seed']);
  });

  test('the checkout is the gate’s commit with no token kept; the install before any step', () => {
    expect(steps[0]?.with).toEqual({
      // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression, not a template
      ref: '${{ needs.gate.outputs.sha }}',
      'persist-credentials': false,
    });
    expect(steps[1]?.uses).toBe('./.github/actions/setup');
  });

  test('the close is told begin’s word, so a run begin didn’t pick up never closes as succeeded', () => {
    const finish = steps.find((s) => s.run === 'node .github/scripts/refresh.mjs finish');
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression, not a template
    expect(finish?.env?.GO).toBe('${{ steps.begin.outputs.go }}');
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression, not a template
    expect(finish?.env?.JOB_STATUS).toBe('${{ job.status }}');
  });

  test('no step uploads an artifact, writes a cache, makes a release or sends anything with curl', () => {
    expect(TEXT[REFRESH]).not.toMatch(/upload-artifact|actions\/cache|gh release|curl /);
  });

  test('no expression inside a script, and every checkout leaves no credentials behind', () => {
    for (const [id, j] of Object.entries(w.jobs)) {
      for (const step of j.steps ?? []) {
        expect(step.run ?? '', `${id}`).not.toContain('${{');
        if ((step.uses ?? '').startsWith('actions/checkout@')) {
          expect(step.with?.['persist-credentials'], id).toBe(false);
        }
      }
    }
  });
});
