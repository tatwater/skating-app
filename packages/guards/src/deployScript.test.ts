/**
 * **The deploy workflows' script** (B07 §4, D466): `.github/scripts/deploy.mjs`, which every step of
 * `deploy-production.yml` and `deploy-dev.yml` runs. Its gates, its key check, its output filter
 * and its branch move, each against a fake of GitHub's API — no network, no deploy.
 *
 * The safety properties it carries, each held here:
 *
 * - **Off until switched on, and held during a campaign**, with a summary that says so and a run
 *   that ends green (a merge never leaves a red run on main).
 * - **Production only from main, only a commit that passed CI, never older than what the backend
 *   runs** (by its own word, `deployment:current`; the branch when it gives none: the backend has no
 *   rollback), the same commit again allowed (finishing a failed website step), and **no re-run**:
 *   a re-run keeps the gate's old answer. Each deploy records its commit in the code it pushes.
 * - **A swapped key can't deploy**: dev's key refused for production and production's for dev,
 *   before `convex deploy` is reached; no part of the secret in a message.
 * - **Logs carry no key and no customer data**: a schema failure's document dump withheld.
 * - **The website moves forward only**, and a move that can't says where it leaves the two sites,
 *   and, when GitHub refused the write, the command that moves it by hand.
 *
 * Here rather than beside the script because it reads the repository's `.github/`, which only this
 * uncached package may do (D236).
 */

import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const REPO = resolve(__dirname, '../../..');

type Answer = { status: number; json: unknown };
type Api = (method: string, path: string, body?: unknown) => Promise<Answer>;
type Decision = {
  go: boolean;
  sha?: string;
  website?: boolean;
  fail: boolean;
  title: string;
  lines: string[];
};
type Target = { key: string; branch: string; switchName: string; environment: string };
type Held = { reached: boolean; answered: boolean; commit: string | null; why: string };
type ReadCommit = (target: string) => Promise<Held>;
const script = (await import(resolve(REPO, '.github/scripts/deploy.mjs'))) as {
  TARGETS: Record<'production' | 'dev', Target & Record<string, string>>;
  CI_CHECK: string;
  githubApi: (o: {
    token: string;
    repo: string;
    base?: string;
    fetchImpl?: (url: string, init: RequestInit) => Promise<Response>;
  }) => Api;
  branchTip: (api: Api, branch: string) => Promise<string | null>;
  compare: (api: Api, base: string, head: string) => Promise<string>;
  ciPassed: (api: Api, sha: string) => Promise<{ passed: boolean; why: string }>;
  decideDev: (input: Record<string, string | null | undefined>) => Decision;
  decideProduction: (input: {
    switchValue?: string;
    hold?: string;
    ref: string;
    commit?: string;
    api: Api;
    readCommit?: ReadCommit;
  }) => Promise<Decision>;
  measureDev: (d: Decision, deps: { api: Api; readCommit: ReadCommit }) => Promise<Decision>;
  readDeployedCommit: (
    target: string,
    fetchImpl?: (url: string, init: RequestInit) => Promise<Response>,
  ) => Promise<Held>;
  measureAgainst: (input: {
    target: string;
    sha: string;
    api: Api;
    readCommit: ReadCommit;
  }) => Promise<{ ok: boolean; unreachable?: true; lines: string[] }>;
  COMMIT_MODULE: string;
  COMMIT_LINE_NULL: string;
  commitLine: (sha: string) => string;
  writeDeployedCommit: (sha: string, root?: string) => { ok: true } | { ok: false; why: string };
  RERUN_REFUSAL: string;
  EMERGENCY: string[];
  handMoveCommand: (
    repo: string | undefined,
    branch: string,
    sha: string,
    byHand: string,
  ) => string;
  checkDeployKey: (key: string | undefined, expected: string) => { ok: boolean; why: string };
  makeRedactor: (
    secret?: string,
    others?: readonly string[],
  ) => {
    line: (t: string) => string | null;
    end: () => string | null;
  };
  lineSplitter: (onLine: (l: string) => void) => { push: (c: string) => void; flush: () => void };
  planBackend: (input: {
    target: string;
    hold?: string;
    attempt?: string;
    gateAttempt?: string;
    key?: string;
    missing: string[];
    env: Record<string, string | undefined>;
    envFiles: string[];
    sha?: string;
    runUrl?: string;
    largeIndexOk?: boolean;
  }) => { ok: true; args: string[] } | { ok: false; why: string };
  chooserRefusal: (env: Record<string, string | undefined>, files: string[]) => string | null;
  envFilesFound: (root?: string) => string[];
  targetHost: (target: string) => string;
  confirmAnswered: (
    target: string,
    url: string | undefined,
  ) => { ok: true } | { ok: false; why: string };
  ANSWERED_URL: string;
  moveBranch: (
    api: Api,
    branch: string,
    sha: string,
  ) => Promise<{ ok: boolean; lines: string[]; byHand?: string }>;
  main: (
    argv: string[],
    env: Record<string, string | undefined>,
    deps?: { api?: Api; envFiles?: () => string[]; readCommit?: ReadCommit; root?: string },
  ) => Promise<number>;
};

// No test reaches the network: a call the test didn't stand in for throws.
beforeEach(() => {
  vi.stubGlobal('fetch', async () => {
    throw new Error('no network in this test');
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const C = 'c'.repeat(40);
const MAIN = 'refs/heads/main';
const PROD_KEY = `${script.TARGETS.production.key}|eyJzZWNyZXQiOiJ0b3Atc2VjcmV0In0=`;
const DEV_KEY = `${script.TARGETS.dev.key}|eyJzZWNyZXQiOiJkZXYtc2VjcmV0In0=`;

/**
 * A fake of the GitHub API over a tiny repository: branch tips, an ancestry relation, and each
 * commit's `CI` check runs. Records every call, so a test can say nothing was written.
 */
function fakeGitHub(opts: {
  branches: Record<string, string>;
  /** `[older, newer]` pairs: `newer` contains `older`. Transitive closure is the caller's. */
  ancestry?: [string, string][];
  checks?: Record<string, unknown[]>;
  /** Every write answered with this status (`true`: 422, GitHub refusing the token). */
  failWrites?: boolean | number;
}) {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const branches = { ...opts.branches };
  const contains = (newer: string, older: string) =>
    (opts.ancestry ?? []).some(([o, n]) => o === older && n === newer);
  const api: Api = async (method, path, body) => {
    calls.push({ method, path, body });
    let m = /^\/git\/ref\/heads\/(.+)$/.exec(path);
    if (method === 'GET' && m) {
      const tip = branches[m[1] as string];
      return tip ? { status: 200, json: { object: { sha: tip } } } : { status: 404, json: null };
    }
    m = /^\/compare\/([0-9a-f]+)\.\.\.([0-9a-f]+)$/.exec(path);
    if (method === 'GET' && m) {
      const [base, head] = [m[1] as string, m[2] as string];
      const status =
        base === head
          ? 'identical'
          : contains(head, base)
            ? 'ahead'
            : contains(base, head)
              ? 'behind'
              : 'diverged';
      return { status: 200, json: { status } };
    }
    m = /^\/commits\/([0-9a-f]+)\/check-runs\?check_name=CI&filter=all&per_page=100$/.exec(path);
    if (method === 'GET' && m) {
      return { status: 200, json: { check_runs: opts.checks?.[m[1] as string] ?? [] } };
    }
    if (opts.failWrites) {
      return {
        status: opts.failWrites === true ? 422 : opts.failWrites,
        json: { message: 'nope' },
      };
    }
    if (method === 'POST' && path === '/git/refs') {
      const { ref, sha } = body as { ref: string; sha: string };
      branches[ref.replace('refs/heads/', '')] = sha;
      return { status: 201, json: {} };
    }
    m = /^\/git\/refs\/heads\/(.+)$/.exec(path);
    if (method === 'PATCH' && m) {
      branches[m[1] as string] = (body as { sha: string }).sha;
      return { status: 200, json: {} };
    }
    return { status: 500, json: null };
  };
  const writes = () => calls.filter((c) => c.method !== 'GET');
  return { api, calls, writes, branches };
}

/**
 * A backend that says it runs `commit`; `silent` for one that answers with an error of its own (no
 * `deployment:current` yet); `unreachable` for one that can't be reached at all.
 */
const runs =
  (commit: string | null): ReadCommit =>
  async () => ({ reached: true, answered: true, commit, why: '' });
const silent: ReadCommit = async () => ({
  reached: true,
  answered: false,
  commit: null,
  why: 'its `deployment:current` answered with an error (404)',
});
const unreachable: ReadCommit = async () => ({
  reached: false,
  answered: false,
  commit: null,
  why: 'no answer within 20 s',
});

const ci = (
  conclusion: string,
  completed_at = '2026-12-17T10:00:00Z',
  slug = 'github-actions',
) => ({
  name: 'CI',
  status: 'completed',
  conclusion,
  completed_at,
  app: { slug },
});

describe('the targets', () => {
  test('production and dev name different deployments, each by its own key type', () => {
    const { production, dev } = script.TARGETS;
    expect(production.key).toMatch(/^prod:[a-z]+-[a-z]+-\d+$/);
    expect(dev.key).toMatch(/^dev:[a-z]+-[a-z]+-\d+$/);
    expect(production.key.split(':')[1]).not.toBe(dev.key.split(':')[1]);
    expect(production.branch).toBe('production');
    expect(dev.branch).not.toBe('main');
    expect(dev.branch).not.toBe(production.branch);
  });

  test('the CI check production waits on is the name of ci.yml’s final job', () => {
    expect(readFileSync(resolve(REPO, '.github/workflows/ci.yml'), 'utf8')).toMatch(
      new RegExp(`^ {2}ci:\\n {4}name: ${script.CI_CHECK}\\n`, 'm'),
    );
  });
});

describe('the dev gate', () => {
  const on = {
    switchValue: 'on',
    hold: '',
    websiteValue: 'on',
    event: 'push',
    ref: MAIN,
    sha: A,
    mainTip: A,
  };

  test('off unless the switch is exactly `on`: green, nothing deployed, the summary says so', () => {
    for (const switchValue of [undefined, '', 'true', 'On', 'yes', ' on']) {
      const d = script.decideDev({ ...on, switchValue });
      expect(d, String(switchValue)).toMatchObject({ go: false, fail: false });
      expect(d.title).toMatch(/^Off/);
      expect(d.lines.join(' ')).toContain('DEPLOY_DEV');
    }
  });

  test('held while the hold is set to anything: green, and it says how to catch up', () => {
    for (const hold of ['1', 'imagery run until Friday', ' x ']) {
      const d = script.decideDev({ ...on, hold });
      expect(d).toMatchObject({ go: false, fail: false });
      expect(d.title).toMatch(/^Held/);
      const text = d.lines.join(' ');
      expect(text).toContain('DEV_DEPLOY_HOLD');
      expect(text).toContain('Run workflow');
      // The hold's own text is the founder's, and stays out of the summary.
      expect(text).not.toContain('until Friday');
    }
    expect(script.decideDev({ ...on, hold: '   ' }).go).toBe(true);
  });

  test('a push whose commit main has moved past deploys nothing, green', () => {
    const d = script.decideDev({ ...on, sha: A, mainTip: B });
    expect(d).toMatchObject({ go: false, fail: false });
    expect(d.title).toMatch(/^Superseded/);
  });

  test('a run by hand deploys main’s newest commit, whatever its own commit', () => {
    const d = script.decideDev({ ...on, event: 'workflow_dispatch', sha: A, mainTip: B });
    expect(d).toMatchObject({ go: true, sha: B, fail: false });
  });

  test('only from main', () => {
    const d = script.decideDev({ ...on, event: 'workflow_dispatch', ref: 'refs/heads/feature' });
    expect(d).toMatchObject({ go: false, fail: true });
    expect(script.decideDev({ ...on, mainTip: null })).toMatchObject({ go: false, fail: true });
  });

  test('the website moves only while its own switch is on, and says so when it doesn’t', () => {
    expect(script.decideDev(on)).toMatchObject({ go: true, sha: A, website: true });
    for (const websiteValue of [undefined, '', 'off', 'true']) {
      const d = script.decideDev({ ...on, websiteValue });
      expect(d).toMatchObject({ go: true, website: false });
      expect(d.lines.join(' ')).toContain('DEPLOY_DEV_WEBSITE');
    }
  });
});

describe('the production gate', () => {
  const repo = (extra: Partial<Parameters<typeof fakeGitHub>[0]> = {}) =>
    fakeGitHub({
      branches: { main: C, production: A },
      ancestry: [
        [A, B],
        [A, C],
        [B, C],
      ],
      checks: { [A]: [ci('success')], [B]: [ci('success')], [C]: [ci('success')] },
      ...extra,
    });
  const decide = (
    gh: ReturnType<typeof fakeGitHub>,
    commit = '',
    switchValue = 'on',
    ref = MAIN,
    readCommit: ReadCommit = silent,
  ) => script.decideProduction({ switchValue, ref, commit, api: gh.api, readCommit });

  test('off unless the switch is `on`: green, and not a call to GitHub', async () => {
    const gh = repo();
    const d = await decide(gh, '', 'yes');
    expect(d).toMatchObject({ go: false, fail: false });
    expect(d.lines.join(' ')).toContain('DEPLOY_PRODUCTION');
    expect(gh.calls).toEqual([]);
  });

  test('main’s newest commit by default; a named one when it is on main and newer than production', async () => {
    expect(await decide(repo())).toMatchObject({ go: true, sha: C, fail: false });
    expect(await decide(repo(), B.toUpperCase())).toMatchObject({ go: true, sha: B });
  });

  test('refused, red: from another branch, a short or malformed sha, a commit off main', async () => {
    expect(await decide(repo(), '', 'on', 'refs/heads/x')).toMatchObject({ go: false, fail: true });
    for (const commit of ['abc1234', `${A}0`, 'main', '$(rm -rf /)']) {
      expect(await decide(repo(), commit), commit).toMatchObject({ go: false, fail: true });
    }
    const gh = repo({ branches: { main: C } });
    const offMain = await decide(gh, 'd'.repeat(40));
    expect(offMain).toMatchObject({ go: false, fail: true, title: 'Refused: not on main' });
  });

  test('refused unless the newest finished CI check by GitHub Actions passed', async () => {
    const cases: [unknown[], boolean][] = [
      [[], false],
      [[ci('failure')], false],
      [[ci('cancelled')], false],
      [[{ ...ci('success'), status: 'in_progress', completed_at: null }], false],
      [[ci('success', '2026-12-17T10:00:00Z', 'someone-else')], false],
      [[ci('success', '2026-12-17T09:00:00Z'), ci('failure', '2026-12-17T10:00:00Z')], false],
      [[ci('failure', '2026-12-17T09:00:00Z'), ci('success', '2026-12-17T10:00:00Z')], true],
      [[ci('success'), { ...ci('failure'), status: 'in_progress', completed_at: null }], true],
    ];
    for (const [runs, go] of cases) {
      const d = await decide(repo({ checks: { [C]: runs } }));
      expect(d.go, JSON.stringify(runs)).toBe(go);
      if (!go) expect(d.title).toBe('Refused: CI');
    }
  });

  test('never older than what production serves: the backend has no rollback', async () => {
    const gh = repo({ branches: { main: C, production: C } });
    const older = await decide(gh, B);
    expect(older).toMatchObject({ go: false, fail: true, title: 'Refused: older than production' });
    expect(older.lines.join(' ')).toContain('no rollback');
    // The way out is said with the refusal: forward, by a revert.
    for (const line of script.EMERGENCY) expect(older.lines).toContain(line);
    // A production branch someone moved off main's line is refused too.
    const diverged = repo({ branches: { main: C, production: 'e'.repeat(40) } });
    expect(await decide(diverged)).toMatchObject({ go: false, fail: true });
  });

  test('the same commit again is allowed (a rerun to finish the website), and the first deploy too', async () => {
    const again = await decide(repo({ branches: { main: C, production: C } }));
    expect(again).toMatchObject({ go: true, sha: C });
    expect(again.lines.join(' ')).toContain('already at this commit');
    const first = await decide(repo({ branches: { main: C } }));
    expect(first).toMatchObject({ go: true, sha: C });
    expect(first.lines.join(' ')).toContain('first deploy from here');
    expect(first.lines.join(' ')).toContain('convex-production');
  });

  test('measured against what the backend runs, by its own word, when it says: the branch can lag', async () => {
    // The branch lags at A (its move failed), but the backend runs C: B is older, and refused.
    const gh = repo({ branches: { main: C, production: A } });
    const older = await decide(gh, B, 'on', MAIN, runs(C));
    expect(older).toMatchObject({ go: false, fail: true, title: 'Refused: older than production' });
    expect(older.lines.join(' ')).toContain("production's backend runs `ccccccc`");
    // The backend runs B and the branch lags at A: C goes, said against the backend.
    const newer = await decide(
      repo({ branches: { main: C, production: A } }),
      '',
      'on',
      MAIN,
      runs(B),
    );
    expect(newer).toMatchObject({ go: true, sha: C });
    expect(newer.lines.join(' ')).toContain("production's backend runs `bbbbbbb`");
    // The same commit the backend runs: allowed, whatever the branch says.
    const same = await decide(
      repo({ branches: { main: C, production: A } }),
      '',
      'on',
      MAIN,
      runs(C),
    );
    expect(same).toMatchObject({ go: true, sha: C });
    expect(same.lines.join(' ')).toContain('already runs');
  });

  test('a backend that answers without a commit, or with an error, falls back to the branch and says so', async () => {
    for (const [read, said] of [
      [runs(null), "didn't say which commit it runs"],
      [silent, 'answered, but not with a commit'],
    ] as const) {
      const ok = await decide(repo(), '', 'on', MAIN, read);
      expect(ok).toMatchObject({ go: true, sha: C });
      expect(ok.lines.join(' ')).toContain(said);
      expect(ok.lines.join(' ')).toContain('measured against the `production` branch instead');
      const refused = await decide(
        repo({ branches: { main: C, production: C } }),
        B,
        'on',
        MAIN,
        read,
      );
      expect(refused).toMatchObject({ go: false, fail: true });
    }
  });

  test('a backend that can’t be reached is refused while the branch exists, never measured against it', async () => {
    // The branch lags at A; C would pass against it, but the backend may run something newer.
    const refused = await decide(repo(), '', 'on', MAIN, unreachable);
    expect(refused).toMatchObject({
      go: false,
      fail: true,
      title: 'Refused: production unreachable',
    });
    expect(refused.lines.join(' ')).toContain("production's backend couldn't be reached");
    expect(refused.lines.join(' ')).toContain('start a new run');
    // With no branch, nothing was ever deployed from here: the first deploy goes through.
    const first = await decide(repo({ branches: { main: C } }), '', 'on', MAIN, unreachable);
    expect(first).toMatchObject({ go: true, sha: C });
    expect(first.lines.join(' ')).toContain('first deploy from here');
  });

  test('the way out of an emergency: forward by a revert, the schema’s trap, Vercel’s rollback, never by hand', () => {
    const text = script.EMERGENCY.join(' ');
    expect(text).toContain('revert the bad change on main by a pull request, wait for its CI');
    expect(text).toContain('schema');
    expect(text).toContain('Instant Rollback');
    expect(text).toContain('without touching the backend');
    expect(text).toContain('`convex deploy` by hand is never the answer');
  });

  test('held, green, while PRODUCTION_DEPLOY_HOLD is set to anything; nothing read from GitHub', async () => {
    const gh = repo();
    const held = await script.decideProduction({
      switchValue: 'on',
      hold: 'campaign',
      ref: MAIN,
      api: gh.api,
      readCommit: silent,
    });
    expect(held).toMatchObject({ go: false, fail: false, title: 'Held: nothing deployed' });
    expect(held.lines.join(' ')).toContain('PRODUCTION_DEPLOY_HOLD');
    expect(gh.calls).toEqual([]);
    expect(script.TARGETS.production.holdName).toBe('PRODUCTION_DEPLOY_HOLD');
  });

  test('the gate never writes', async () => {
    const gh = repo();
    await decide(gh);
    expect(gh.writes()).toEqual([]);
  });
});

describe('the deploy key', () => {
  test('production takes only production’s key, and dev only dev’s', () => {
    const { production, dev } = script.TARGETS;
    expect(script.checkDeployKey(PROD_KEY, production.key).ok).toBe(true);
    expect(script.checkDeployKey(DEV_KEY, dev.key).ok).toBe(true);
    expect(script.checkDeployKey(DEV_KEY, production.key)).toMatchObject({ ok: false });
    expect(script.checkDeployKey(PROD_KEY, dev.key)).toMatchObject({ ok: false });
  });

  test('refuses an empty, bare, preview, project or prefix-only key, and never repeats its secret', () => {
    const expected = script.TARGETS.production.key;
    const keys = [
      undefined,
      '',
      'eyJzZWNyZXQiOiJ0b3Atc2VjcmV0In0=',
      `preview:team:project|eyJzZWNyZXQiOiJ0b3Atc2VjcmV0In0=`,
      `project:team:project|eyJzZWNyZXQiOiJ0b3Atc2VjcmV0In0=`,
      `prod:other-deployment-123|eyJzZWNyZXQiOiJ0b3Atc2VjcmV0In0=`,
      `${expected}|`,
      `${expected}x|eyJzZWNyZXQiOiJ0b3Atc2VjcmV0In0=`,
    ];
    for (const key of keys) {
      const r = script.checkDeployKey(key, expected);
      expect(r.ok, String(key)).toBe(false);
      expect(r.why).not.toContain('eyJzZWNyZXQ');
    }
    // A key with no recognizable prefix isn't quoted at all.
    expect(script.checkDeployKey('sk_live_123|abc', expected).why).toContain('not a deploy key');
  });

  test('the hold is read again first: set after the gate passed, nothing is pushed', () => {
    for (const target of ['dev', 'production'] as const) {
      const base = {
        target,
        key: target === 'dev' ? DEV_KEY : PROD_KEY,
        missing: [],
        env: {},
        envFiles: [],
        sha: A,
      };
      expect(script.planBackend({ ...base, hold: '  ' }).ok).toBe(true);
      // Before the attempt and the key: a held deploy says it is held, whatever else is wrong.
      const held = script.planBackend({ ...base, hold: 'campaign', attempt: '2', key: '' });
      expect(held.ok).toBe(false);
      const why = (held as { why: string }).why;
      expect(why).toContain(script.TARGETS[target].holdName);
      expect(why).toContain("it was set after this run's gate passed");
      expect(why).not.toContain('campaign,');
    }
  });

  test('a backend run again without its gate is refused; with its gate run again, it goes on', () => {
    const base = { target: 'dev', key: DEV_KEY, missing: [], env: {}, envFiles: [], sha: A };
    expect(script.planBackend({ ...base, attempt: '1', gateAttempt: '1' }).ok).toBe(true);
    expect(script.planBackend({ ...base, attempt: undefined }).ok).toBe(true);
    // Re-run all jobs: the gate ran again in this attempt.
    expect(script.planBackend({ ...base, attempt: '2', gateAttempt: '2' }).ok).toBe(true);
    expect(script.planBackend({ ...base, attempt: '3', gateAttempt: '3' }).ok).toBe(true);
    // Re-run failed jobs: the gate that passed is kept from an earlier attempt.
    for (const [attempt, gateAttempt] of [
      ['2', '1'],
      ['3', '2'],
      ['2', undefined],
      ['2', ''],
    ] as const) {
      const r = script.planBackend({ ...base, attempt, gateAttempt });
      expect(r, `${attempt}/${gateAttempt}`).toEqual({ ok: false, why: script.RERUN_REFUSAL });
    }
    expect(script.RERUN_REFUSAL).toContain('Re-run all jobs');
    expect(script.RERUN_REFUSAL).toContain('start a new run');
  });

  test('nothing reaches `convex deploy` until the key is the target’s and the links are there', () => {
    const base = {
      target: 'production',
      key: PROD_KEY,
      missing: [],
      env: {},
      envFiles: [],
      sha: A,
      runUrl: 'https://x/1',
    };
    const plan = script.planBackend(base);
    expect(plan).toMatchObject({
      ok: true,
      args: [
        'exec',
        'convex',
        'deploy',
        '--message',
        `${A} from GitHub Actions (https://x/1)`,
        '--cmd',
        expect.stringMatching(
          /^node ".*\/\.github\/scripts\/deploy\.mjs" confirm-answered production a{40}$/,
        ),
        '--cmd-url-env-var-name',
        script.ANSWERED_URL,
      ],
    });
    expect(script.planBackend({ ...base, largeIndexOk: true })).toMatchObject({
      ok: true,
      args: expect.arrayContaining(['--skip-large-indexes-check']),
    });
    const refusals = [
      { ...base, key: DEV_KEY },
      { ...base, target: 'dev' },
      { ...base, target: 'staging' },
      { ...base, missing: ['@resvg/resvg-wasm'] },
      { ...base, env: { CONVEX_DEPLOYMENT: 'dev:agile-bee-397' } },
      { ...base, env: { CONVEX_DEPLOYMENT_TOKEN: 'x' } },
      { ...base, env: { CONVEX_SELF_HOSTED_URL: 'http://127.0.0.1:3210' } },
      { ...base, envFiles: ['packages/convex/.env.local'] },
      { ...base, sha: 'abc' },
    ];
    for (const input of refusals) {
      const r = script.planBackend(input);
      expect(r.ok, JSON.stringify({ ...input, key: '…' })).toBe(false);
      if (!r.ok) expect(r.why).not.toContain('eyJzZWNyZXQ');
    }
    // No argument ever carries the key: it reaches the CLI by its environment only.
    if (plan.ok) expect(plan.args.join(' ')).not.toContain('eyJ');
  });
});

describe('nothing but the key picks the deployment', () => {
  test('a chooser variable or an env file is refused by name, never by value', () => {
    expect(script.chooserRefusal({}, [])).toBeNull();
    expect(script.chooserRefusal({ CONVEX_DEPLOYMENT: '' }, [])).toBeNull();
    const token = script.chooserRefusal({ CONVEX_DEPLOYMENT_TOKEN: 'secret-value' }, []);
    expect(token).toContain('CONVEX_DEPLOYMENT_TOKEN is set');
    expect(token).not.toContain('secret-value');
    expect(
      script.chooserRefusal({ CONVEX_DEPLOYMENT: 'a', CONVEX_SELF_HOSTED_ADMIN_KEY: 'b' }, []),
    ).toContain('CONVEX_DEPLOYMENT, CONVEX_SELF_HOSTED_ADMIN_KEY are set');
    expect(script.chooserRefusal({}, ['.env', 'packages/convex/.env.local'])).toContain(
      '.env, packages/convex/.env.local are in the checkout',
    );
  });

  test('the env files are looked for in the root and where the CLI runs, and nowhere else', () => {
    const root = mkdtempSync(join(tmpdir(), 'choosers-'));
    try {
      expect(script.envFilesFound(root)).toEqual([]);
      mkdirSync(join(root, 'packages/convex'), { recursive: true });
      writeFileSync(join(root, 'packages/convex/.env.local'), '');
      writeFileSync(join(root, '.env'), '');
      mkdirSync(join(root, 'apps/web'), { recursive: true });
      writeFileSync(join(root, 'apps/web/.env.local'), '');
      expect(script.envFilesFound(root)).toEqual(['packages/convex/.env.local', '.env']);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('which deployment answered', () => {
  test('the push goes on only when the deployment that answered is the target’s', () => {
    expect(script.targetHost('production')).toBe('diligent-guanaco-965.convex.cloud');
    expect(script.targetHost('dev')).toBe('agile-bee-397.convex.cloud');
    expect(script.targetHost('staging')).toBe('');
    expect(script.confirmAnswered('dev', 'https://agile-bee-397.convex.cloud')).toEqual({
      ok: true,
    });
    for (const [target, url] of [
      ['production', 'https://agile-bee-397.convex.cloud'],
      ['dev', 'https://diligent-guanaco-965.convex.cloud'],
      ['dev', 'https://agile-bee-397.convex.cloud.example.com'],
      ['dev', undefined],
      ['dev', 'not a url'],
      ['staging', 'https://agile-bee-397.convex.cloud'],
    ] as const) {
      expect(script.confirmAnswered(target, url).ok, `${target} ${url}`).toBe(false);
    }
  });

  test('the step `convex deploy --cmd` runs: green for the target with its commit recorded, red and said otherwise', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'answered-'));
    const file = join(dir, 'summary.md');
    // A copy of the module in a stand-in checkout: the test never writes the repository's own.
    const module = join(dir, script.COMMIT_MODULE);
    mkdirSync(join(module, '..'), { recursive: true });
    writeFileSync(module, readFileSync(join(REPO, script.COMMIT_MODULE), 'utf8'));
    const deps = { root: dir };
    try {
      const log = vi.spyOn(console, 'log').mockImplementation(() => {});
      expect(
        await script.main(
          ['confirm-answered', 'dev', A],
          {
            [script.ANSWERED_URL]: 'https://agile-bee-397.convex.cloud',
            GITHUB_STEP_SUMMARY: file,
          },
          deps,
        ),
      ).toBe(0);
      log.mockRestore();
      expect(readFileSync(module, 'utf8')).toContain(script.commitLine(A));
      // Another deployment answering: refused, and nothing recorded.
      writeFileSync(module, readFileSync(join(REPO, script.COMMIT_MODULE), 'utf8'));
      expect(
        await script.main(
          ['confirm-answered', 'dev', A],
          {
            [script.ANSWERED_URL]: 'https://diligent-guanaco-965.convex.cloud',
            GITHUB_STEP_SUMMARY: file,
          },
          deps,
        ),
      ).toBe(1);
      expect(readFileSync(module, 'utf8')).toContain(script.COMMIT_LINE_NULL);
      // The right deployment, but no commit to record: refused before the push.
      expect(
        await script.main(
          ['confirm-answered', 'dev'],
          {
            [script.ANSWERED_URL]: 'https://agile-bee-397.convex.cloud',
            GITHUB_STEP_SUMMARY: file,
          },
          deps,
        ),
      ).toBe(1);
      expect(readFileSync(file, 'utf8')).toContain('Refused before anything was pushed');
      expect(readFileSync(file, 'utf8')).toContain('no commit to record');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('the commit the backend runs', () => {
  test('the repository’s module holds null, on its one line, so a push by hand records nothing', () => {
    const text = readFileSync(join(REPO, script.COMMIT_MODULE), 'utf8');
    expect(text.split(script.COMMIT_LINE_NULL)).toHaveLength(2);
    expect(text).not.toMatch(/DEPLOYED_COMMIT: string \| null = '/);
  });

  test('a deploy records its commit in place of the null line, and refuses a module it can’t', () => {
    const root = mkdtempSync(join(tmpdir(), 'commit-module-'));
    const module = join(root, script.COMMIT_MODULE);
    try {
      expect(script.writeDeployedCommit(A, root)).toMatchObject({
        ok: false,
        why: expect.stringContaining('missing'),
      });
      mkdirSync(join(module, '..'), { recursive: true });
      const original = readFileSync(join(REPO, script.COMMIT_MODULE), 'utf8');
      writeFileSync(module, original);
      for (const sha of ['', 'abc', `${A}0`, "a'; process.exit(1); '"]) {
        expect(script.writeDeployedCommit(sha, root).ok, sha).toBe(false);
      }
      expect(readFileSync(module, 'utf8')).toBe(original);
      expect(script.writeDeployedCommit(A, root)).toEqual({ ok: true });
      expect(readFileSync(module, 'utf8')).toBe(
        original.replace(script.COMMIT_LINE_NULL, script.commitLine(A)),
      );
      // Already written once (or edited): the null line isn't there, so it's refused, not doubled.
      expect(script.writeDeployedCommit(B, root).ok).toBe(false);
      writeFileSync(module, `${original}\n${script.COMMIT_LINE_NULL}\n`);
      expect(script.writeDeployedCommit(A, root).ok).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test('read from the target’s own host, by its public query, and nothing else counted as an answer', async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    const answer = (status: number, body: string) => async (url: string, init: RequestInit) => {
      seen.push({ url, init });
      return new Response(body, { status });
    };
    const ok = (value: unknown) => JSON.stringify({ status: 'success', value });
    expect(
      await script.readDeployedCommit('dev', answer(200, ok({ tier: 'dev', commit: A }))),
    ).toEqual({ reached: true, answered: true, commit: A, why: '' });
    expect(seen[0]?.url).toBe('https://agile-bee-397.convex.cloud/api/query');
    expect(JSON.parse(String(seen[0]?.init.body))).toEqual({
      path: 'deployment:current',
      args: {},
      format: 'json',
    });
    await script.readDeployedCommit('production', answer(200, ok({ commit: null })));
    expect(seen[1]?.url).toBe('https://diligent-guanaco-965.convex.cloud/api/query');
    for (const [value, commit] of [
      [{ commit: null }, null],
      [{ tier: 'dev' }, null],
      [{ commit: 'abc1234' }, null],
      [{ commit: A.toUpperCase() }, null],
    ] as const) {
      expect(await script.readDeployedCommit('dev', answer(200, ok(value)))).toEqual({
        reached: true,
        answered: true,
        commit,
        why: '',
      });
    }
  });

  test('a function error is an answer; a timeout, a network error, a 5xx or a stranger’s page is unreachable', async () => {
    const answer = (status: number, body: string) => async () => new Response(body, { status });
    // Convex answered, with an error of the function's own: the deploy may fall back to the branch.
    for (const [fetchImpl, status] of [
      [answer(404, JSON.stringify({ code: 'NotFound', message: 'no such function' })), 404],
      [answer(400, JSON.stringify({ code: 'BadRequest' })), 400],
      [answer(200, JSON.stringify({ status: 'error', errorMessage: 'x' })), 200],
    ] as const) {
      expect(await script.readDeployedCommit('dev', fetchImpl)).toEqual({
        reached: true,
        answered: false,
        commit: null,
        why: `its \`deployment:current\` answered with an error (${status})`,
      });
    }
    // Nothing is known about what it runs: never measured against the branch alone.
    const timeout = async () => {
      throw Object.assign(new Error('timed out'), { name: 'TimeoutError' });
    };
    const offline = async () => {
      throw new TypeError('fetch failed');
    };
    for (const [fetchImpl, why] of [
      [timeout, 'no answer within 20 s'],
      [offline, 'a network error'],
      [answer(502, '<html>bad gateway</html>'), 'it answered 502'],
      [answer(503, JSON.stringify({ code: 'Unavailable' })), 'it answered 503'],
      [answer(429, ''), 'it answered 429'],
      [answer(200, '<html>'), "it answered 200 with something that isn't Convex's"],
    ] as const) {
      expect(await script.readDeployedCommit('dev', fetchImpl), why).toEqual({
        reached: false,
        answered: false,
        commit: null,
        why,
      });
    }
    expect(await script.readDeployedCommit('staging', answer(200, '{}'))).toMatchObject({
      reached: false,
    });
  });

  test('the backend unreachable: refused while the branch exists, the first deploy when it doesn’t', async () => {
    const gh = fakeGitHub({ branches: { main: B, dev: A }, ancestry: [[A, B]] });
    const refused = await script.measureAgainst({
      target: 'dev',
      sha: B,
      api: gh.api,
      readCommit: unreachable,
    });
    expect(refused).toMatchObject({ ok: false, unreachable: true });
    expect(refused.lines.join(' ')).toContain(
      "dev's backend couldn't be reached (no answer within 20 s)",
    );
    expect(refused.lines.join(' ')).toContain('Try again');
    // Even a commit newer than the branch: the backend may run newer still.
    const first = await script.measureAgainst({
      target: 'dev',
      sha: B,
      api: fakeGitHub({ branches: { main: B } }).api,
      readCommit: unreachable,
    });
    expect(first.ok).toBe(true);
    expect(first.lines.join(' ')).toContain("doesn't exist yet");
    // A function error, by contrast, still falls back to the branch.
    const fallback = await script.measureAgainst({
      target: 'dev',
      sha: B,
      api: gh.api,
      readCommit: silent,
    });
    expect(fallback.ok).toBe(true);
    expect(fallback.lines.join(' ')).toContain('measured against the `dev` branch instead');
  });

  test('dev’s gate is measured against dev’s backend: refused red when main is behind it, else said', async () => {
    const go: Decision = {
      go: true,
      sha: B,
      website: false,
      fail: false,
      title: 'Deploying',
      lines: [],
    };
    const gh = fakeGitHub({
      branches: { main: B },
      ancestry: [
        [A, B],
        [B, C],
        [A, C],
      ],
    });
    expect(await script.measureDev(go, { api: gh.api, readCommit: runs(C) })).toMatchObject({
      go: false,
      fail: true,
      title: "Refused: older than dev's backend",
    });
    const ahead = await script.measureDev(go, { api: gh.api, readCommit: runs(A) });
    expect(ahead).toMatchObject({ go: true, sha: B });
    expect(ahead.lines.join(' ')).toContain("dev's backend runs `aaaaaaa`");
    const off: Decision = { go: false, fail: false, title: 'Off', lines: [] };
    expect(await script.measureDev(off, { api: gh.api, readCommit: runs(C) })).toBe(off);
    // No word from the backend, and no dev branch yet: the first deploy from here.
    const first = await script.measureDev(go, { api: gh.api, readCommit: silent });
    expect(first.lines.join(' ')).toContain("the `dev` branch doesn't exist yet");
    // Unreachable while the dev branch exists: refused red, to be tried again.
    const branched = fakeGitHub({ branches: { main: B, dev: A }, ancestry: [[A, B]] });
    expect(
      await script.measureDev(go, { api: branched.api, readCommit: unreachable }),
    ).toMatchObject({ go: false, fail: true, title: "Refused: dev's backend unreachable" });
    expect((await script.measureDev(go, { api: gh.api, readCommit: unreachable })).go).toBe(true);
  });
});

describe('the log filter', () => {
  const run = (lines: string[], secret = PROD_KEY) => {
    const r = script.makeRedactor(secret);
    const out = lines.map((l) => r.line(l)).filter((l): l is string => l !== null);
    const end = r.end();
    return end === null ? out : [...out, end];
  };

  test('passes a successful deploy’s output through untouched', () => {
    const lines = [
      '✔ Deployed Convex functions to https://diligent-guanaco-965.convex.cloud',
      'Added table indexes:',
      '  [+] profiles.by_handle ["handle","_creationTime"]',
    ];
    expect(run(lines)).toEqual(lines);
  });

  test('withholds a schema failure’s document, keeping the table', () => {
    const out = run([
      'Preparing Convex functions...',
      '✖ Error: Unable to push deployment config',
      'Hit an error while pushing:',
      'Schema validation failed.',
      'Document with ID "k57abc" in table "profiles" does not match the schema: Object is missing the required field `handle`.',
      '',
      'Object: {email: "skater@example.com", name: "Pat Example"}',
      'Validator: v.object({handle: v.string()})',
    ]);
    expect(out.slice(0, 3)).toEqual([
      'Preparing Convex functions...',
      '✖ Error: Unable to push deployment config',
      'Hit an error while pushing:',
    ]);
    expect(out).toContain(
      'A document in table "profiles" doesn\'t match the schema (its values are withheld).',
    );
    const text = out.join('\n');
    expect(text).not.toContain('skater@example.com');
    expect(text).not.toContain('Pat Example');
    expect(text).not.toContain('k57abc');
    expect(out.at(-1)).toMatch(/^5 lines of the CLI's output withheld/);
  });

  test('blanks the key, anything shaped like a key, and email addresses on any line', () => {
    const out = run([
      `using ${PROD_KEY}`,
      'other dev:some-deployment-1|c2VjcmV0 here',
      'contact support@skate.report',
      '  Object: {a: 1}',
    ]);
    expect(out[0]).toBe('using ***');
    expect(out[1]).toBe('other dev:some-deployment-1|*** here');
    expect(out[2]).toBe('contact [email withheld]');
    expect(out).toHaveLength(4);
    expect(out[3]).toMatch(/^1 line of/);
    expect(out.join('\n')).not.toContain('eyJzZWNyZXQ');
  });

  test('blanks every other value it is given, on every line, and nothing for an empty one', () => {
    const r = script.makeRedactor(PROD_KEY, ['', 'abc', 'abcdef']);
    expect(r.line('--staff abcdef,abc using x')).toBe('--staff ***,*** using x');
    expect(r.line(`key ${PROD_KEY}`)).toBe('key ***');
    expect(r.line('nothing here')).toBe('nothing here');
    expect(r.end()).toBeNull();
  });

  test('splits streamed chunks into whole lines, CRLF included', () => {
    const lines: string[] = [];
    const split = script.lineSplitter((l) => lines.push(l));
    split.push('one\r\ntw');
    split.push('o\nthree');
    expect(lines).toEqual(['one', 'two']);
    split.flush();
    split.flush();
    expect(lines).toEqual(['one', 'two', 'three']);
  });
});

describe('the website branch', () => {
  test('creates it on the first deploy, moves it forward, and leaves it when it is there', async () => {
    const gh = fakeGitHub({ branches: { main: C }, ancestry: [[B, C]] });
    expect((await script.moveBranch(gh.api, 'production', B)).ok).toBe(true);
    expect(gh.branches.production).toBe(B);
    const moved = await script.moveBranch(gh.api, 'production', C);
    expect(moved.ok).toBe(true);
    expect(gh.branches.production).toBe(C);
    // A fast-forward, never forced.
    expect(gh.writes().at(-1)).toEqual({
      method: 'PATCH',
      path: '/git/refs/heads/production',
      body: { sha: C, force: false },
    });
    const n = gh.writes().length;
    expect((await script.moveBranch(gh.api, 'production', C)).lines[0]).toContain('already at');
    expect(gh.writes()).toHaveLength(n);
  });

  test('never moves it back, or off its line', async () => {
    for (const [tip, sha] of [
      [C, B],
      ['e'.repeat(40), C],
    ] as const) {
      const gh = fakeGitHub({ branches: { production: tip }, ancestry: [[B, C]] });
      const r = await script.moveBranch(gh.api, 'production', sha);
      expect(r.ok).toBe(false);
      expect(gh.writes()).toEqual([]);
      expect(gh.branches.production).toBe(tip);
    }
  });

  test('an API refusal names the step, not the token, and the form of the command by hand', async () => {
    const gh = fakeGitHub({ branches: { production: B }, ancestry: [[B, C]], failWrites: true });
    expect(await script.moveBranch(gh.api, 'production', C)).toEqual({
      ok: false,
      byHand: 'move',
      lines: ['GitHub answered 422 to moving the production branch.'],
    });
    const none = fakeGitHub({ branches: {}, failWrites: true });
    expect(await script.moveBranch(none.api, 'production', C)).toMatchObject({
      ok: false,
      byHand: 'create',
    });
    const forbidden = fakeGitHub({
      branches: { production: B },
      ancestry: [[B, C]],
      failWrites: 403,
    });
    expect(await script.moveBranch(forbidden.api, 'production', C)).toMatchObject({
      byHand: 'move',
    });
  });

  test('a failure that isn’t GitHub refusing the token gives no command by hand', async () => {
    for (const status of [500, 502, 409, 404]) {
      for (const branches of [{ production: B }, {}] as Record<string, string>[]) {
        const gh = fakeGitHub({ branches, ancestry: [[B, C]], failWrites: status });
        const r = await script.moveBranch(gh.api, 'production', C);
        expect(r.ok).toBe(false);
        expect(r.byHand, `${status}`).toBeUndefined();
        expect(r.lines[0]).toContain(`GitHub answered ${status}`);
      }
    }
  });
});

describe('the GitHub caller', () => {
  test('sends the token as a header only, and answers status and body, 404 included', async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    const fetchImpl = async (url: string, init: RequestInit) => {
      seen.push({ url, init });
      return new Response(url.endsWith('/missing') ? '' : '{"ok":true}', {
        status: url.endsWith('/missing') ? 404 : 200,
      });
    };
    const api = script.githubApi({ token: 'ghs_secret', repo: 'o/r', fetchImpl });
    expect(await api('GET', '/x')).toEqual({ status: 200, json: { ok: true } });
    expect(await api('GET', '/missing')).toEqual({ status: 404, json: null });
    await api('POST', '/y', { a: 1 });
    expect(seen[0]?.url).toBe('https://api.github.com/repos/o/r/x');
    expect((seen[0]?.init.headers as Record<string, string> | undefined)?.authorization).toBe(
      'Bearer ghs_secret',
    );
    expect(seen[0]?.init.body).toBeUndefined();
    expect(seen[2]?.init.body).toBe('{"a":1}');
    const garbled = script.githubApi({
      token: 't',
      repo: 'o/r',
      fetchImpl: async () => new Response('<html>', { status: 502 }),
    });
    expect(await garbled('GET', '/z')).toEqual({ status: 502, json: null });
    await expect(script.branchTip(garbled, 'main')).rejects.toThrow(
      'GitHub answered 502 to reading the main branch',
    );
  });
});

describe('the steps, end to end with a fake GitHub', () => {
  let dir: string;
  let env: Record<string, string>;
  const summary = () => readFileSync(env.GITHUB_STEP_SUMMARY as string, 'utf8');
  const outputs = () =>
    Object.fromEntries(
      readFileSync(env.GITHUB_OUTPUT as string, 'utf8')
        .trim()
        .split('\n')
        .map((l) => l.split('=') as [string, string]),
    );

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'deploy-steps-'));
    env = { GITHUB_STEP_SUMMARY: join(dir, 'summary.md'), GITHUB_OUTPUT: join(dir, 'out') };
    writeFileSync(env.GITHUB_STEP_SUMMARY as string, '');
    writeFileSync(env.GITHUB_OUTPUT as string, '');
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  test('dev’s gate, off: green, outputs go=false, and reads nothing from GitHub', async () => {
    const gh = fakeGitHub({ branches: { main: A } });
    const code = await script.main(['gate-dev'], { ...env, EVENT: 'push', REF: MAIN, SHA: A }, gh);
    expect(code).toBe(0);
    expect(outputs()).toEqual({ go: 'false', sha: '', website: 'false', attempt: '' });
    expect(summary()).toContain('## Off: nothing deployed');
    expect(gh.calls).toEqual([]);
  });

  test('dev’s gate, on: deploys main’s tip and passes the website switch on', async () => {
    const gh = fakeGitHub({ branches: { main: A } });
    const code = await script.main(
      ['gate-dev'],
      {
        ...env,
        SWITCH: 'on',
        WEBSITE: 'on',
        EVENT: 'push',
        REF: MAIN,
        SHA: A,
        GITHUB_RUN_ATTEMPT: '2',
      },
      { ...gh, readCommit: silent },
    );
    expect(code).toBe(0);
    // The attempt it answered in goes out with its answer, for the backend to compare.
    expect(outputs()).toEqual({ go: 'true', sha: A, website: 'true', attempt: '2' });
  });

  test('production’s gate refuses red, and an API failure stops the step red', async () => {
    const gh = fakeGitHub({ branches: { main: C }, checks: {} });
    expect(
      await script.main(
        ['gate-production'],
        { ...env, SWITCH: 'on', REF: MAIN },
        { ...gh, readCommit: silent },
      ),
    ).toBe(1);
    expect(outputs().go).toBe('false');
    const broken: Api = async () => ({ status: 500, json: null });
    expect(
      await script.main(
        ['gate-production'],
        { ...env, SWITCH: 'on', REF: MAIN },
        { api: broken, readCommit: silent },
      ),
    ).toBe(1);
    expect(summary()).toContain('## Stopped');
  });

  test('the backend step refuses a swapped key before it runs anything', async () => {
    const code = await script.main(['backend', 'production'], {
      ...env,
      CONVEX_DEPLOY_KEY: DEV_KEY,
      SHA: A,
    });
    expect(code).toBe(1);
    expect(summary()).toContain('Refused before anything was pushed');
    expect(summary()).not.toContain('eyJzZWNyZXQ');
  });

  /**
   * The step's whole path with a stand-in `pnpm` first on the PATH: it records its arguments and
   * whether it saw the key, prints what a failed push prints, and exits as told. What the log shows
   * is what reached stdout and stderr.
   */
  const fakeCli = (exit: number) => {
    const bin = join(dir, 'bin');
    mkdirSync(bin);
    const record = join(dir, 'args.json');
    writeFileSync(
      join(bin, 'pnpm'),
      [
        '#!/usr/bin/env node',
        `require('node:fs').writeFileSync(${JSON.stringify(record)}, JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(), keyed: !!process.env.CONVEX_DEPLOY_KEY }));`,
        `console.log('Deploying with ' + process.env.CONVEX_DEPLOY_KEY);`,
        `console.error('Schema validation failed.');`,
        `console.error('Document with ID "k1" in table "profiles" does not match the schema');`,
        `console.error('Object: {email: "pat@example.com"}');`,
        `process.exit(${exit});`,
      ].join('\n'),
    );
    chmodSync(join(bin, 'pnpm'), 0o755);
    return { path: `${bin}:${process.env.PATH}`, record };
  };

  test('the backend step runs the CLI with the key in its environment only, and filters its log', async () => {
    const { path, record } = fakeCli(0);
    const written: string[] = [];
    vi.spyOn(process.stdout, 'write').mockImplementation((s) => {
      written.push(String(s));
      return true;
    });
    vi.spyOn(process.stderr, 'write').mockImplementation((s) => {
      written.push(String(s));
      return true;
    });
    const code = await script.main(
      ['backend', 'production'],
      {
        ...env,
        PATH: path,
        CONVEX_DEPLOY_KEY: PROD_KEY,
        SHA: A,
        LARGE_INDEX_OK: 'true',
        GITHUB_RUN_ID: '42',
        GITHUB_SERVER_URL: 'https://github.com',
        GITHUB_REPOSITORY: 'o/r',
      },
      { envFiles: () => [], readCommit: silent, api: fakeGitHub({ branches: {} }).api },
    );
    expect(code).toBe(0);
    const ran = JSON.parse(readFileSync(record, 'utf8'));
    expect(ran.args).toEqual([
      'exec',
      'convex',
      'deploy',
      '--message',
      `${A} from GitHub Actions (https://github.com/o/r/actions/runs/42)`,
      '--cmd',
      `node ${JSON.stringify(join(REPO, '.github/scripts/deploy.mjs'))} confirm-answered production ${A}`,
      '--cmd-url-env-var-name',
      'DEPLOY_ANSWERED_URL',
      '--skip-large-indexes-check',
    ]);
    expect(realpathSync(ran.cwd)).toBe(realpathSync(resolve(REPO, 'packages/convex')));
    expect(ran.keyed).toBe(true);
    const log = written.join('');
    expect(log).toContain('Deploying with ***');
    expect(log).toContain('A document in table "profiles"');
    expect(log).not.toContain('eyJzZWNyZXQ');
    expect(log).not.toContain('pat@example.com');
    expect(summary()).toContain('## Backend deployed');
  });

  test('a failed push says the website wasn’t moved, and the exit code passes through', async () => {
    const { path } = fakeCli(3);
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const code = await script.main(
      ['backend', 'dev'],
      { ...env, PATH: path, CONVEX_DEPLOY_KEY: DEV_KEY, SHA: A },
      { envFiles: () => [], readCommit: runs(A), api: fakeGitHub({ branches: {} }).api },
    );
    expect(code).toBe(3);
    expect(summary()).toContain('## Backend deploy failed');
    expect(summary()).toContain("the website wasn't moved");
    expect(summary()).toContain('start a new run');
  });

  test('a re-run, or a commit behind what the backend now runs, stops before the CLI runs', async () => {
    const { path, record } = fakeCli(0);
    const gh = fakeGitHub({ branches: {}, ancestry: [[A, B]] });
    const rerun = await script.main(
      ['backend', 'dev'],
      { ...env, PATH: path, CONVEX_DEPLOY_KEY: DEV_KEY, SHA: B, GITHUB_RUN_ATTEMPT: '2' },
      { envFiles: () => [], readCommit: runs(A), api: gh.api },
    );
    expect(rerun).toBe(1);
    expect(summary()).toContain('runs the backend again without its gate');
    // A deploy of B landed after the gate passed A: A is now behind, and refused.
    const behind = await script.main(
      ['backend', 'dev'],
      { ...env, PATH: path, CONVEX_DEPLOY_KEY: DEV_KEY, SHA: A, GITHUB_RUN_ATTEMPT: '1' },
      { envFiles: () => [], readCommit: runs(B), api: gh.api },
    );
    expect(behind).toBe(1);
    expect(summary()).toContain("dev's backend runs `bbbbbbb`");
    expect(() => readFileSync(record)).toThrow();
    expect(gh.writes()).toEqual([]);
  });

  test('a hold set while the run waited stops the push, for production and dev', async () => {
    const { path, record } = fakeCli(0);
    for (const [target, key] of [
      ['production', PROD_KEY],
      ['dev', DEV_KEY],
    ] as const) {
      const code = await script.main(
        ['backend', target],
        { ...env, PATH: path, CONVEX_DEPLOY_KEY: key, SHA: A, HOLD: 'aerial campaign' },
        { envFiles: () => [], readCommit: runs(A), api: fakeGitHub({ branches: {} }).api },
      );
      expect(code).toBe(1);
      expect(summary()).toContain(script.TARGETS[target].holdName);
    }
    expect(() => readFileSync(record)).toThrow();
  });

  test('Re-run all jobs deploys (its gate ran again); a backend run without its gate doesn’t', async () => {
    const { path, record } = fakeCli(0);
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const base = { ...env, PATH: path, CONVEX_DEPLOY_KEY: DEV_KEY, SHA: A };
    const deps = { envFiles: () => [], readCommit: runs(A), api: fakeGitHub({ branches: {} }).api };
    const kept = await script.main(
      ['backend', 'dev'],
      { ...base, GITHUB_RUN_ATTEMPT: '2', GATE_ATTEMPT: '1' },
      deps,
    );
    expect(kept).toBe(1);
    expect(() => readFileSync(record)).toThrow();
    const again = await script.main(
      ['backend', 'dev'],
      { ...base, GITHUB_RUN_ATTEMPT: '2', GATE_ATTEMPT: '2' },
      deps,
    );
    expect(again).toBe(0);
    expect(JSON.parse(readFileSync(record, 'utf8')).args.slice(0, 3)).toEqual([
      'exec',
      'convex',
      'deploy',
    ]);
  });

  test('the backend step, measuring again: unreachable is refused while the branch exists', async () => {
    const { path, record } = fakeCli(0);
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const base = { ...env, PATH: path, CONVEX_DEPLOY_KEY: PROD_KEY, SHA: B };
    const branched = fakeGitHub({ branches: { production: A }, ancestry: [[A, B]] });
    expect(
      await script.main(['backend', 'production'], base, {
        envFiles: () => [],
        readCommit: unreachable,
        api: branched.api,
      }),
    ).toBe(1);
    expect(summary()).toContain("production's backend couldn't be reached");
    expect(() => readFileSync(record)).toThrow();
    // A function error falls back to the branch, which B is ahead of: it deploys.
    expect(
      await script.main(['backend', 'production'], base, {
        envFiles: () => [],
        readCommit: silent,
        api: branched.api,
      }),
    ).toBe(0);
    // No branch at all: the first deploy goes through, unreachable or not.
    writeFileSync(record, '');
    expect(
      await script.main(['backend', 'production'], base, {
        envFiles: () => [],
        readCommit: unreachable,
        api: fakeGitHub({ branches: {} }).api,
      }),
    ).toBe(0);
    expect(branched.writes()).toEqual([]);
  });

  test('a token or an env file that could pick the deployment stops the push before the CLI runs', async () => {
    const { path, record } = fakeCli(0);
    const inputs: [Record<string, string>, string[]][] = [
      [{ CONVEX_DEPLOYMENT_TOKEN: 'token-value' }, []],
      [{}, ['packages/convex/.env.local']],
    ];
    for (const [extra, files] of inputs) {
      const code = await script.main(
        ['backend', 'dev'],
        { ...env, PATH: path, CONVEX_DEPLOY_KEY: DEV_KEY, SHA: A, ...extra },
        { envFiles: () => files },
      );
      expect(code).toBe(1);
      expect(() => readFileSync(record)).toThrow();
      expect(summary()).toContain('could pick a deployment other than the key');
      expect(summary()).not.toContain('token-value');
    }
  });

  test('a move GitHub refuses says the backend is live and the website isn’t, and gives the command', async () => {
    for (const [branches, verb] of [
      [{ dev: A }, `gh api --method PATCH repos/o/r/git/refs/heads/dev -f sha=${B} -F force=false`],
      [{}, `gh api --method POST repos/o/r/git/refs -f ref=refs/heads/dev -f sha=${B}`],
    ] as const) {
      writeFileSync(env.GITHUB_STEP_SUMMARY as string, '');
      const refused = fakeGitHub({ branches, ancestry: [[A, B]], failWrites: true });
      expect(
        await script.main(['move-branch', 'dev'], { ...env, SHA: B, REPO: 'o/r' }, refused),
      ).toBe(1);
      const text = summary();
      expect(text).toContain('GitHub answered 422');
      expect(text).toContain(
        "The backend is deployed: `bbbbbbb` is live on dev's Convex deployment.",
      );
      expect(text).toContain("The website isn't");
      expect(text).toContain(verb);
      expect(text).toContain('.github/workflows');
      // gh may need the workflow scope; checked without printing the token.
      expect(text).toContain('`gh auth status`');
      expect(text).toContain('`gh auth refresh -s workflow`');
    }
    // A failure that isn't a refusal of the token: re-run the failed job, no command by hand.
    writeFileSync(env.GITHUB_STEP_SUMMARY as string, '');
    const broken = fakeGitHub({ branches: { dev: A }, ancestry: [[A, B]], failWrites: 502 });
    expect(await script.main(['move-branch', 'dev'], { ...env, SHA: B, REPO: 'o/r' }, broken)).toBe(
      1,
    );
    expect(summary()).toContain('Re-run failed jobs');
    expect(summary()).not.toContain('gh api');
    expect(script.handMoveCommand('$(x)', 'dev', B, 'move')).toContain('repos/OWNER/REPO/');
  });

  test('the website step moves the branch, and a refusal says where the two sites stand', async () => {
    const gh = fakeGitHub({ branches: { production: A }, ancestry: [[A, B]] });
    expect(await script.main(['move-branch', 'production'], { ...env, SHA: B }, gh)).toBe(0);
    expect(gh.branches.production).toBe(B);
    const stuck = fakeGitHub({ branches: { production: C }, ancestry: [[B, C]] });
    expect(await script.main(['move-branch', 'production'], { ...env, SHA: B }, stuck)).toBe(1);
    const failed = fakeGitHub({
      branches: { production: A },
      ancestry: [[A, B]],
      failWrites: true,
    });
    expect(await script.main(['move-branch', 'production'], { ...env, SHA: B }, failed)).toBe(1);
    const text = summary();
    expect(text).toContain('## Website not moved');
    expect(text).toContain('it still serves the previous commit');
    expect(text).toContain('Re-run failed jobs');
    expect(await script.main(['move-branch', 'staging'], { ...env, SHA: B }, gh)).toBe(1);
    expect(await script.main(['nonsense'], env, gh)).toBe(1);
  });
});
