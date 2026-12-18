/**
 * **The refresh workflow's steps, held** (B07 §5): `.github/scripts/refresh.mjs`, driven with a
 * stand-in for every command it runs.
 *
 * - **Dev is the only target.** Every step that writes refuses a key that isn't dev's own, and a
 *   step holding production's read key beside it; the read step refuses a deploy key beside the
 *   read key. No child is handed a key it wasn't meant to hold.
 * - **Off, held, wrong branch or no row: nothing runs.** The gate decides with no key.
 * - **The log holds counts and table names only.** A command's lines go to a private file; the only
 *   ones shown are deployment-data's (through the redactor), the seed's two count lines and the
 *   import's count. A failure says which step stopped, never the command's own words.
 * - **The import is `--replace`, never `--replace-all`**; what the ZIP wrote and dev's counts after
 *   it are both recorded and read by dev: a difference in a table dev's own jobs write is theirs,
 *   any other needs a look (named in the summary, and the run closes so), and only a filled table
 *   left empty, that no job of dev's writes, stops the run.
 * - **The read takes the staff list from `REFRESH_STAFF_IDS`**, `none` when unset, and refuses
 *   anything else without repeating it.
 * - **The close is true**: succeeded only on `begin`'s word, canceled in words true of a timeout
 *   too, and a row `begin` wrote before its step failed is closed, not left running.
 * - **No import overlaps another.** `count`, before anything, and `import`, right before it, ask dev
 *   whether a snapshot import is running and start nothing unless dev answers none. A failed import
 *   is read by the seed tools' own rule (`importOutcome`): "as they were" only for one known to have
 *   ended; otherwise the stop says it may still be running and not to press Refresh until it ends.
 *
 * Here because it reads the repository's `.github/`, which only this uncached package may do (D236).
 */

import {
  chmodSync,
  existsSync,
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

type Exec = (
  cmd: string,
  args: string[],
  options: {
    cwd: string;
    env: Record<string, string | undefined>;
    privateLog: string;
    show?: (line: string) => string | null;
  },
) => Promise<{ code: number; stdout: string; stderr?: string }>;
type Decision = { go: boolean; fail: boolean; title: string; lines: string[] };

const script = (await import(resolve(REPO, '.github/scripts/refresh.mjs'))) as {
  DEV: { key: string; url: string; host: string };
  SOURCE: { key: string; url: string };
  SWITCH_NAME: string;
  HOLD_NAME: string;
  CLEAR_ATTEMPTS: number;
  decideRefresh: (input: {
    switchValue?: string;
    hold?: string;
    ref: string;
    run?: string;
  }) => Decision;
  checkKey: (
    name: string,
    key: string | undefined,
    expected: string,
  ) => { ok: boolean; why: string };
  devChildEnv: (env: Record<string, string | undefined>) => Record<string, string | undefined>;
  readerChildEnv: (
    env: Record<string, string | undefined>,
    key: string,
  ) => Record<string, string | undefined>;
  runCommand: Exec;
  seedCountLine: (line: string) => string | null;
  refreshReportLine: (line: string) => string | null;
  importedCount: (line: string) => string | null;
  importsRunning: (code: number, lines: string[]) => number | null;
  importFailedStop: (
    outcome: string,
    code: number,
    dashboard: string,
  ) => { title: string; lines: string[] };
  importRule: () => Promise<{
    importOutcome: (stderr: string) => string;
    IMPORTS_ON_THE_DASHBOARD: string;
  }>;
  CONVEX: { run: (fn: string, args: unknown) => string[]; importZip: (zip: string) => string[] };
  REBUILDS: { what: string; cmd: string[]; cwd: string }[];
  countMismatches: (
    after: Record<string, number>,
    wrote: Record<string, number>,
  ) => [string, number | null, number][];
  readReview: (
    answer: unknown,
  ) => { devJobs: string[]; unexplained: string[]; emptied: string[] } | null;
  STAFF_NAME: string;
  staffArg: (value: string | undefined) => string | null;
  closingOutcome: (go: string | undefined, jobStatus: string | undefined) => string;
  OUTCOME_WORDS: Record<string, string>;
  main: (
    argv: string[],
    env: Record<string, string | undefined>,
    deps?: { exec?: Exec; envFiles?: () => string[] },
  ) => Promise<number>;
  workDir: (env: Record<string, string | undefined>) => string;
  confirmDev: (answer: unknown) => void;
};

const DEV_KEY = 'dev:agile-bee-397|dev-secret-value';
const PROD_DEPLOY_KEY = 'prod:diligent-guanaco-965|prod-deploy-secret';
const READ_KEY = 'prod:diligent-guanaco-965|prod-read-secret';
const RUN = 'k17abcdefghijklmnopqrstuvwxyz0123';
const DEV_HOST = 'agile-bee-397.convex.cloud';

/**
 * A step run as the workflow runs it, with no `.env` in sight unless a test says so: the checkout
 * this suite runs in may hold one of its own.
 */
function runMain(
  argv: string[],
  env: Record<string, string | undefined>,
  deps: { exec?: Exec; envFiles?: () => string[] } = {},
) {
  return script.main(argv, env, { envFiles: () => [], ...deps });
}

let temp: string;
let logged: string[];
beforeEach(() => {
  temp = realpathSync(mkdtempSync(join(tmpdir(), 'refresh-script-')));
  logged = [];
  vi.spyOn(console, 'log').mockImplementation((line: unknown) => {
    logged.push(String(line));
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(temp, { recursive: true, force: true });
});

/** The environment a step runs with: the runner's temp folder, a summary file and an output file. */
function stepEnv(extra: Record<string, string | undefined>) {
  const summary = join(temp, 'summary.md');
  const output = join(temp, 'output.txt');
  writeFileSync(summary, '');
  writeFileSync(output, '');
  return {
    env: { RUNNER_TEMP: temp, GITHUB_STEP_SUMMARY: summary, GITHUB_OUTPUT: output, RUN, ...extra },
    summary: () => readFileSync(summary, 'utf8'),
    outputs: () =>
      Object.fromEntries(
        readFileSync(output, 'utf8')
          .split('\n')
          .filter(Boolean)
          .map((l) => l.split('=') as [string, string]),
      ),
  };
}

type Call = { cmd: string; args: string[]; cwd: string; env: Record<string, string | undefined> };

/**
 * A stand-in for every command: answers by the command's shape, writing the files the real one
 * would, and records each call with the environment it was handed.
 */
function fakeExec(
  answers: {
    convex?: (fn: string, args: unknown) => { code?: number; value?: unknown };
    data?: (command: string, args: string[]) => number;
    seed?: (args: string[]) => number;
    importCode?: number;
    /** What the import's CLI says on stderr. */
    importStderr?: string;
    /** How many imports `imports` finds running on dev (0 unless said); `null`: it can't tell. */
    imports?: number | null;
    rebuild?: (what: string[]) => number;
    lines?: string[];
    host?: string;
    stepHost?: string;
  } = {},
) {
  const calls: Call[] = [];
  /** The `devRefresh:answering` reads, kept apart: every dev step makes one before anything else. */
  const asked: Call[] = [];
  const exec: Exec = async (cmd, args, { cwd, env, privateLog, show }) => {
    (args[3] === 'devRefresh:answering' ? asked : calls).push({ cmd, args, cwd, env });
    const say = (text: string) => {
      writeFileSync(privateLog, `${text}\n`, { flag: 'a' });
      const out = show ? show(text) : null;
      if (out !== null) console.log(out);
    };
    for (const line of answers.lines ?? []) say(line);
    if (args[0] === '--filter' && args[1] === '@skating/deployment-data') {
      const command = args[2] as string;
      if (command === 'imports') {
        const running = answers.imports === undefined ? 0 : answers.imports;
        if (running !== null) say(`imports in progress: ${running}`);
        else say('stopped: the imports: the source refused (HTTP 500)');
        // pnpm turns any failure into 1.
        return { code: running === 0 ? 0 : 1, stdout: '' };
      }
      const out = args[args.indexOf('--out') + 1] as string;
      const code = answers.data?.(command, args) ?? 0;
      if (code === 0) {
        if (command === 'tables') writeFileSync(out, '{"regionStats":10001}\n');
        if (command === 'counts') writeFileSync(out, '{"regionStats":4,"weatherDays":2}\n');
        if (command === 'refresh') {
          writeFileSync(out, 'zip');
          const counts = args[args.indexOf('--counts') + 1] as string;
          writeFileSync(counts, '{"regionStats":4,"weatherDays":2}\n');
        }
        say(`2 tables counted, 6 rows ${env.REFRESH_SOURCE_KEY}`);
      }
      return { code, stdout: '' };
    }
    if (args[0] === '--filter' && args[1] === '@skating/seed-inbox') {
      say('[seed-inbox] target dev:agile-bee-397 · clear');
      say('[seed-inbox] removed: reports 3, photos 1');
      say('[seed-inbox] FAILED step-7 photos:create as user_secret — Bad id k17xyz');
      return { code: answers.seed?.(args) ?? 0, stdout: '' };
    }
    if (args.includes('import')) {
      say('Importing /tmp/refresh.zip (2 KB)');
      say('Added 6 documents.');
      return { code: answers.importCode ?? 0, stdout: '', stderr: answers.importStderr ?? '' };
    }
    if (args[2] === 'run') {
      const fn = args[3] as string;
      const parsed = JSON.parse(args[4] as string) as unknown;
      // Who answered: dev, unless the test says another host did.
      if (fn === 'devRefresh:answering') {
        return { code: 0, stdout: JSON.stringify({ host: answers.host ?? DEV_HOST }) };
      }
      const answer = answers.convex?.(fn, parsed) ?? {};
      if (fn === 'devRefresh:begin' || fn === 'devRefresh:step' || fn === 'devRefresh:finish') {
        const value = {
          host: answers.stepHost ?? answers.host ?? DEV_HOST,
          ...(fn === 'devRefresh:finish' ? { closed: true } : {}),
          ...(answer.value ?? {}),
        };
        return { code: answer.code ?? 0, stdout: JSON.stringify(value) };
      }
      if (answers.rebuild && script.REBUILDS.some((r) => r.cmd.join() === args.join())) {
        return { code: answers.rebuild(args), stdout: 'null' };
      }
      // Dev reads the counts with the count after; nothing moved, unless the test says.
      const after = fn === 'devRefresh:counts' && (parsed as { phase?: string }).phase === 'after';
      const value = answer.value ?? (after ? { devJobs: [], unexplained: [], emptied: [] } : null);
      return { code: answer.code ?? 0, stdout: JSON.stringify(value) };
    }
    return { code: answers.rebuild?.(args) ?? 0, stdout: '' };
  };
  return { exec, calls, asked };
}

describe('the gate', () => {
  const go = { switchValue: 'on', hold: '', ref: 'refs/heads/main', run: RUN };

  test('off and held end green and change nothing; the hold is the campaign’s', () => {
    expect(script.decideRefresh({ ...go, switchValue: undefined })).toMatchObject({
      go: false,
      fail: false,
      title: 'Off: dev not refreshed',
    });
    const held = script.decideRefresh({ ...go, hold: 'aerial until Friday' });
    expect(held).toMatchObject({ go: false, fail: false, title: 'Held: dev not refreshed' });
    expect(held.lines.join(' ')).toContain(script.HOLD_NAME);
    expect(script.HOLD_NAME).toBe('DEV_DEPLOY_HOLD');
    expect(script.SWITCH_NAME).toBe('REFRESH_DEV');
    // A hold of spaces is no hold.
    expect(script.decideRefresh({ ...go, hold: '  ' }).go).toBe(true);
  });

  test('another branch, or an input that isn’t a row id, ends red', () => {
    expect(script.decideRefresh({ ...go, ref: 'refs/heads/feature' })).toMatchObject({
      go: false,
      fail: true,
    });
    for (const run of [undefined, '', 'x', `${RUN}; rm -rf /`, RUN.toUpperCase()]) {
      expect(script.decideRefresh({ ...go, run }), String(run)).toMatchObject({
        go: false,
        fail: true,
      });
    }
    expect(script.decideRefresh(go)).toMatchObject({ go: true, fail: false });
  });

  test('main’s gate step writes go and the commit only when it goes', async () => {
    const on = stepEnv({ SWITCH: 'on', REF: 'refs/heads/main', SHA: 'a'.repeat(40) });
    expect(await runMain(['gate'], on.env)).toBe(0);
    expect(on.outputs()).toEqual({ go: 'true', sha: 'a'.repeat(40) });
    const off = stepEnv({ SWITCH: '', REF: 'refs/heads/main', SHA: 'a'.repeat(40) });
    expect(await runMain(['gate'], off.env)).toBe(0);
    expect(off.outputs()).toEqual({ go: 'false', sha: '' });
    expect(off.summary()).toContain('Off: dev not refreshed');
    const bad = stepEnv({ SWITCH: 'on', REF: 'refs/heads/main', RUN: 'nope' });
    expect(await runMain(['gate'], bad.env)).toBe(1);
  });
});

describe('keys: dev is the only target', () => {
  test('a key is checked by its prefix, and never repeated', () => {
    expect(script.checkKey('CONVEX_DEPLOY_KEY', DEV_KEY, script.DEV.key).ok).toBe(true);
    for (const key of [undefined, '', 'dev:agile-bee-397|', 'nonsense', PROD_DEPLOY_KEY]) {
      const check = script.checkKey('CONVEX_DEPLOY_KEY', key, script.DEV.key);
      expect(check.ok, String(key)).toBe(false);
      expect(check.why).not.toContain('secret');
    }
    expect(script.checkKey('CONVEX_DEPLOY_KEY', PROD_DEPLOY_KEY, script.DEV.key).why).toBe(
      "CONVEX_DEPLOY_KEY is a key for prod:diligent-guanaco-965, not dev:agile-bee-397's",
    );
    expect(script.DEV).toEqual({
      key: 'dev:agile-bee-397',
      url: 'https://agile-bee-397.convex.cloud',
      host: DEV_HOST,
    });
    expect(script.SOURCE).toEqual({
      key: 'prod:diligent-guanaco-965',
      url: 'https://diligent-guanaco-965.convex.cloud',
    });
  });

  test('a child acting on dev gets dev’s key alone; a reader gets its key under the reader’s name alone', () => {
    const env = {
      PATH: '/bin',
      CONVEX_DEPLOY_KEY: DEV_KEY,
      REFRESH_SOURCE_KEY: READ_KEY,
      CONVEX_DEPLOYMENT: 'prod:diligent-guanaco-965',
      CONVEX_DEPLOYMENT_TOKEN: 'x',
      CONVEX_SELF_HOSTED_URL: 'http://x',
      CONVEX_SELF_HOSTED_ADMIN_KEY: 'x',
    };
    expect(script.devChildEnv(env)).toEqual({
      PATH: '/bin',
      CONVEX_DEPLOY_KEY: DEV_KEY,
      CI: 'true',
    });
    expect(script.readerChildEnv(env, READ_KEY)).toEqual({
      PATH: '/bin',
      REFRESH_SOURCE_KEY: READ_KEY,
      CI: 'true',
    });
  });

  test.each(['begin', 'count', 'clear', 'import', 'seed', 'rebuild', 'finish'])(
    '%s refuses any key but dev’s, and a read key beside it, before running anything',
    async (step) => {
      for (const extra of [
        { CONVEX_DEPLOY_KEY: PROD_DEPLOY_KEY },
        { CONVEX_DEPLOY_KEY: '' },
        { CONVEX_DEPLOY_KEY: DEV_KEY, REFRESH_SOURCE_KEY: READ_KEY },
      ]) {
        const { env, summary } = stepEnv(extra);
        const { exec, calls } = fakeExec();
        expect(await runMain([step], env, { exec })).toBe(1);
        expect(calls).toEqual([]);
        expect(summary()).toMatch(/Refused/);
        expect(summary()).not.toContain('secret');
      }
    },
  );

  test('the read refuses a key that isn’t production’s, and a deploy key beside it', async () => {
    for (const extra of [
      { REFRESH_SOURCE_KEY: DEV_KEY },
      { REFRESH_SOURCE_KEY: '' },
      { REFRESH_SOURCE_KEY: READ_KEY, CONVEX_DEPLOY_KEY: DEV_KEY },
      { REFRESH_SOURCE_KEY: READ_KEY, CONVEX_DEPLOYMENT: 'dev:agile-bee-397' },
    ]) {
      const { env, summary } = stepEnv(extra);
      const { exec, calls } = fakeExec();
      expect(await runMain(['read'], env, { exec })).toBe(1);
      expect(calls).toEqual([]);
      expect(summary()).not.toContain('secret');
    }
  });
});

describe('nothing but dev’s key picks the deployment, and dev is who answers', () => {
  const DEV_STEPS = ['begin', 'count', 'clear', 'import', 'seed', 'rebuild', 'finish'];

  test.each(DEV_STEPS)(
    '%s refuses a token, a chooser variable or an env file before it calls anything',
    async (step) => {
      const cases: [Record<string, string>, string[]][] = [
        [{ CONVEX_DEPLOYMENT_TOKEN: 'token-secret' }, []],
        [{ CONVEX_DEPLOYMENT: 'prod:diligent-guanaco-965' }, []],
        [{}, ['packages/convex/.env.local']],
        [{}, ['.env']],
      ];
      for (const [extra, files] of cases) {
        const { env, summary } = stepEnv({ CONVEX_DEPLOY_KEY: DEV_KEY, ...extra });
        const { exec, calls, asked } = fakeExec();
        expect(await runMain([step], env, { exec, envFiles: () => files })).toBe(1);
        expect([...calls, ...asked]).toEqual([]);
        expect(summary()).toContain('could pick a deployment other than the key');
        expect(summary()).not.toContain('secret');
      }
    },
  );

  test.each(DEV_STEPS)(
    '%s asks who answered first, and stops before anything else when it isn’t dev',
    async (step) => {
      const { env } = stepEnv({ CONVEX_DEPLOY_KEY: DEV_KEY, JOB_STATUS: 'success' });
      const ok = fakeExec({ convex: () => ({ value: { go: true } }) });
      await runMain([step], env, { exec: ok.exec });
      expect(ok.asked.length).toBeGreaterThan(0);
      for (const host of ['diligent-guanaco-965.convex.cloud', '']) {
        const other = stepEnv({ CONVEX_DEPLOY_KEY: DEV_KEY, JOB_STATUS: 'success' });
        const { exec, calls, asked } = fakeExec({ host });
        expect(await runMain([step], other.env, { exec })).toBe(1);
        expect(asked).toHaveLength(1);
        expect(calls).toEqual([]);
        expect(other.summary()).toContain('the deployment that answered isn’t dev');
      }
    },
  );

  test('a begin or a step answered from another host stops the run there', async () => {
    const b = stepEnv({ CONVEX_DEPLOY_KEY: DEV_KEY });
    const begin = fakeExec({ stepHost: 'diligent-guanaco-965.convex.cloud' });
    expect(await runMain(['begin'], b.env, { exec: begin.exec })).toBe(1);
    expect(b.outputs()).toEqual({});
    const c = stepEnv({ CONVEX_DEPLOY_KEY: DEV_KEY });
    const clear = fakeExec({ stepHost: 'elsewhere.convex.cloud' });
    expect(await runMain(['clear'], c.env, { exec: clear.exec })).toBe(1);
    // Moved to clearing, the answer refused, and the seed never cleared.
    expect(clear.calls.map((x) => x.args[3] ?? x.args[1])).toEqual(['devRefresh:step']);
    expect(() => script.confirmDev(null)).toThrow();
    expect(() => script.confirmDev({ host: DEV_HOST })).not.toThrow();
  });

  test('the read refuses a token or a chooser beside production’s read key', async () => {
    for (const extra of [
      { CONVEX_DEPLOYMENT_TOKEN: 'x' },
      { CONVEX_SELF_HOSTED_URL: 'http://x' },
    ]) {
      const { env } = stepEnv({ REFRESH_SOURCE_KEY: READ_KEY, ...extra });
      const { exec, calls } = fakeExec();
      expect(await runMain(['read'], env, { exec })).toBe(1);
      expect(calls).toEqual([]);
    }
  });
});

describe('the run’s files', () => {
  test('they live in the runner’s temporary folder by absolute path, never inside the checkout', () => {
    expect(script.workDir({ RUNNER_TEMP: temp })).toBe(join(temp, 'refresh'));
    expect(script.workDir({})).toBe(join(tmpdir(), 'refresh'));
    rmSync(join(tmpdir(), 'refresh'), { recursive: true, force: true });
    for (const RUNNER_TEMP of ['relative/temp', REPO, join(REPO, 'tmp')]) {
      expect(() => script.workDir({ RUNNER_TEMP }), RUNNER_TEMP).toThrow();
    }
  });

  test('finish deletes the ZIP and every other file of the run, however the job ended', async () => {
    for (const convex of [() => ({}), () => ({ code: 1 })]) {
      const { env } = stepEnv({ CONVEX_DEPLOY_KEY: DEV_KEY, JOB_STATUS: 'failure' });
      mkdirSync(join(temp, 'refresh'), { recursive: true });
      writeFileSync(join(temp, 'refresh', 'refresh.zip'), 'zip');
      await runMain(['finish'], env, { exec: fakeExec({ convex }).exec });
      expect(existsSync(join(temp, 'refresh'))).toBe(false);
    }
    // Even when finish refuses its key.
    const { env } = stepEnv({ CONVEX_DEPLOY_KEY: PROD_DEPLOY_KEY });
    mkdirSync(join(temp, 'refresh'), { recursive: true });
    writeFileSync(join(temp, 'refresh', 'refresh.zip'), 'zip');
    expect(await runMain(['finish'], env, { exec: fakeExec().exec })).toBe(1);
    expect(existsSync(join(temp, 'refresh'))).toBe(false);
  });
});

describe('a whole run, step by step', () => {
  test('begin picks up the run, or ends quietly when dev says it isn’t waiting', async () => {
    const yes = stepEnv({
      CONVEX_DEPLOY_KEY: DEV_KEY,
      GITHUB_SERVER_URL: 'https://github.com',
      GITHUB_REPOSITORY: 'tatwater/skating-app',
      GITHUB_RUN_ID: '42',
    });
    const seen: unknown[] = [];
    const { exec, calls } = fakeExec({
      convex: (fn, args) => {
        seen.push([fn, args]);
        return { value: { go: true } };
      },
    });
    expect(await runMain(['begin'], yes.env, { exec })).toBe(0);
    expect(yes.outputs()).toEqual({ go: 'true' });
    expect(seen).toEqual([
      [
        'devRefresh:begin',
        { run: RUN, githubRunUrl: 'https://github.com/tatwater/skating-app/actions/runs/42' },
      ],
    ]);
    expect(calls[0]?.env).toEqual(expect.objectContaining({ CONVEX_DEPLOY_KEY: DEV_KEY }));
    expect(calls[0]?.cwd).toBe(join(REPO, 'packages/convex'));
    const no = stepEnv({ CONVEX_DEPLOY_KEY: DEV_KEY });
    const quiet = fakeExec({ convex: () => ({ value: { go: false } }) });
    expect(await runMain(['begin'], no.env, { exec: quiet.exec })).toBe(0);
    expect(no.outputs()).toEqual({ go: 'false' });
    expect(no.summary()).toContain('Nothing to do');
  });

  test('count writes dev’s numbers and counts, records them, then moves the row to reading', async () => {
    const { env } = stepEnv({ CONVEX_DEPLOY_KEY: DEV_KEY });
    const seen: [string, unknown][] = [];
    const { exec, calls } = fakeExec({
      convex: (fn, args) => {
        seen.push([fn, args]);
        return {};
      },
    });
    expect(await runMain(['count'], env, { exec })).toBe(0);
    const data = calls.filter((c) => c.args[1] === '@skating/deployment-data');
    // First, whether an import is running on dev; then the numbers and counts.
    expect(data.map((c) => c.args[2])).toEqual(['imports', 'tables', 'counts']);
    for (const c of data) {
      // Dev's key, under the reader's name, and no deploy key: deployment-data never writes.
      expect(c.env.REFRESH_SOURCE_KEY).toBe(DEV_KEY);
      expect(c.env.CONVEX_DEPLOY_KEY).toBeUndefined();
      expect(c.args).toContain('https://agile-bee-397.convex.cloud');
    }
    expect(seen).toEqual([
      [
        'devRefresh:counts',
        { run: RUN, phase: 'before', counts: { regionStats: 4, weatherDays: 2 } },
      ],
      ['devRefresh:step', { run: RUN, step: 'reading' }],
    ]);
    // Counts are shown; the key the reader held is not.
    expect(logged.join('\n')).toContain('2 tables counted, 6 rows');
    expect(logged.join('\n')).not.toContain('dev-secret-value');
  });

  test('count stops, naming the command, when dev can’t be counted', async () => {
    const { env, summary } = stepEnv({ CONVEX_DEPLOY_KEY: DEV_KEY });
    const { exec } = fakeExec({ data: (c) => (c === 'counts' ? 2 : 0) });
    expect(await runMain(['count'], env, { exec })).toBe(1);
    expect(summary()).toContain('`counts` exited 2. Nothing on dev changed.');
  });

  test('read takes production’s refresh set with the read key alone, into the runner’s folder', async () => {
    const { env } = stepEnv({ REFRESH_SOURCE_KEY: READ_KEY });
    const { exec, calls } = fakeExec();
    expect(await runMain(['read'], env, { exec })).toBe(0);
    expect(calls).toHaveLength(1);
    const [c] = calls;
    expect(c?.args.slice(0, 3)).toEqual(['--filter', '@skating/deployment-data', 'refresh']);
    expect(c?.args).toContain('https://diligent-guanaco-965.convex.cloud');
    expect(c?.args[c.args.indexOf('--out') + 1]).toBe(join(temp, 'refresh', 'refresh.zip'));
    // No staff list set: no production staff's drawings come.
    expect(c?.args.slice(-2)).toEqual(['--staff', 'none']);
    expect(c?.env).toEqual(expect.objectContaining({ REFRESH_SOURCE_KEY: READ_KEY, CI: 'true' }));
    expect(c?.env.CONVEX_DEPLOY_KEY).toBeUndefined();
    expect(logged.join('\n')).not.toContain('prod-read-secret');
    const failed = stepEnv({ REFRESH_SOURCE_KEY: READ_KEY });
    expect(await runMain(['read'], failed.env, { exec: fakeExec({ data: () => 1 }).exec })).toBe(1);
    expect(failed.summary()).toContain('Nothing on dev changed.');
  });

  test('read carries the report’s closing counts into the summary, and nothing else it says', async () => {
    const report = [
      "people's drawings left off dev: 3 (their bays 1); staff named: 0",
      'library counts adjusted for the dropped drawings: 2',
      'Corpus queue counts adjusted for the dropped tasks: 5',
      'dropped for naming a dropped row: waterBodies.mergedIntoId: 2',
      'cleaned of a dropped row: seasonWatchRoster.bodyIds: 1',
    ];
    for (const line of report) expect(script.refreshReportLine(line)).toBe(line);
    for (const bad of [
      'dropped for naming a dropped row: waterBodies.mergedIntoId: 2 pat@example.com',
      'cleaned of a dropped row: k17abc def: 1',
      'regionStats 4 1 10001 rows',
    ]) {
      expect(script.refreshReportLine(bad), bad).toBeNull();
    }
    const { env, summary } = stepEnv({ REFRESH_SOURCE_KEY: READ_KEY });
    const { exec } = fakeExec({ lines: [...report, 'a row named Lake Secret'] });
    expect(await runMain(['read'], env, { exec })).toBe(0);
    for (const line of report) expect(summary()).toContain(`- ${line}`);
    expect(summary()).not.toContain('Lake Secret');
    // Without the report's lines, the summary says nothing about them.
    const quiet = stepEnv({ REFRESH_SOURCE_KEY: READ_KEY });
    expect(await runMain(['read'], quiet.env, { exec: fakeExec().exec })).toBe(0);
    expect(quiet.summary()).not.toContain('What the copy left');
  });

  test('read passes the staff list from REFRESH_STAFF_IDS, and refuses one that isn’t ids without repeating it', async () => {
    const ids = ['k17abcdefghijklmnopqrstuvwxyz0001', 'k17abcdefghijklmnopqrstuvwxyz0002'];
    expect(script.STAFF_NAME).toBe('REFRESH_STAFF_IDS');
    expect(script.staffArg(undefined)).toBe('none');
    expect(script.staffArg(' none ')).toBe('none');
    expect(script.staffArg(` ${ids[0]} , ${ids[1]}`)).toBe(ids.join(','));
    for (const bad of ['all', `${ids[0]},`, `${ids[0]};rm -rf /`, 'none,x', 'K17ABC']) {
      expect(script.staffArg(bad), bad).toBeNull();
    }
    const listed = stepEnv({ REFRESH_SOURCE_KEY: READ_KEY, REFRESH_STAFF_IDS: ids.join(',') });
    const { exec, calls } = fakeExec();
    expect(await runMain(['read'], listed.env, { exec })).toBe(0);
    expect(calls[0]?.args.slice(-2)).toEqual(['--staff', ids.join(',')]);
    expect(listed.summary()).toContain('Drawings by 2 production staff come to dev');
    expect(listed.summary()).not.toContain(ids[0]);
    const bad = stepEnv({ REFRESH_SOURCE_KEY: READ_KEY, REFRESH_STAFF_IDS: 'pat@example.com' });
    const refused = fakeExec();
    expect(await runMain(['read'], bad.env, { exec: refused.exec })).toBe(1);
    expect(refused.calls).toEqual([]);
    expect(bad.summary()).toContain("isn't a list of profile ids");
    expect(bad.summary()).not.toContain('pat@example.com');
  });

  test('clear runs the seed’s clear, again while it isn’t done, showing only what it removed', async () => {
    const { env } = stepEnv({ CONVEX_DEPLOY_KEY: DEV_KEY });
    let tries = 0;
    const { exec, calls } = fakeExec({ seed: () => (++tries < 2 ? 1 : 0) });
    expect(await runMain(['clear'], env, { exec })).toBe(0);
    const seeds = calls.filter((c) => c.args[1] === '@skating/seed-inbox');
    expect(seeds).toHaveLength(2);
    expect(seeds[0]?.args).toEqual([
      '--filter',
      '@skating/seed-inbox',
      'seed',
      '--clear',
      '--apply',
    ]);
    expect(seeds[0]?.env.CONVEX_DEPLOY_KEY).toBe(DEV_KEY);
    const shown = logged.join('\n');
    expect(shown).toContain('Inbox seed: removed: reports 3, photos 1');
    expect(shown).not.toContain('user_secret');
    expect(shown).not.toContain('k17xyz');
    expect(shown).not.toContain('target dev');
    // The private file has every line.
    expect(readFileSync(join(temp, 'refresh', 'private.log'), 'utf8')).toContain('user_secret');
    const stuck = stepEnv({ CONVEX_DEPLOY_KEY: DEV_KEY });
    const never = fakeExec({ seed: () => 1 });
    expect(await runMain(['clear'], stuck.env, { exec: never.exec })).toBe(1);
    expect(never.calls.filter((c) => c.args[1] === '@skating/seed-inbox')).toHaveLength(
      script.CLEAR_ATTEMPTS,
    );
  });

  test('import replaces only the ZIP’s tables, and records what the ZIP wrote and dev’s counts after', async () => {
    const { env } = stepEnv({ CONVEX_DEPLOY_KEY: DEV_KEY });
    mkdirSync(join(temp, 'refresh'), { recursive: true });
    writeFileSync(join(temp, 'refresh', 'refresh.zip'), 'zip');
    writeFileSync(
      join(temp, 'refresh', 'refresh-counts.json'),
      '{"regionStats":4,"weatherDays":2}',
    );
    const seen: [string, unknown][] = [];
    const { exec, calls } = fakeExec({
      convex: (fn, args) => {
        seen.push([fn, args]);
        return {};
      },
    });
    expect(await runMain(['import'], env, { exec })).toBe(0);
    const imp = calls.find((c) => c.args.includes('import'));
    expect(imp?.args).toEqual([
      'exec',
      'convex',
      'import',
      '--replace',
      '-y',
      join(temp, 'refresh', 'refresh.zip'),
    ]);
    expect(seen).toEqual([
      ['devRefresh:step', { run: RUN, step: 'importing' }],
      [
        'devRefresh:counts',
        { run: RUN, phase: 'imported', counts: { regionStats: 4, weatherDays: 2 } },
      ],
      [
        'devRefresh:counts',
        { run: RUN, phase: 'after', counts: { regionStats: 4, weatherDays: 2 } },
      ],
    ]);
    expect(logged).toContain('Imported 6 documents into dev.');
    expect(logged.join('\n')).not.toContain('Importing /tmp');
  });

  test('a count that moved after the import is explained by dev’s jobs only where dev says so; the rest need a look', async () => {
    const { env, summary } = stepEnv({ CONVEX_DEPLOY_KEY: DEV_KEY });
    mkdirSync(join(temp, 'refresh'), { recursive: true });
    writeFileSync(join(temp, 'refresh', 'refresh.zip'), 'zip');
    // Dev counts regionStats 4 and weatherDays 2 after; the ZIP wrote 5, 2 and a queue of 7.
    writeFileSync(
      join(temp, 'refresh', 'refresh-counts.json'),
      '{"regionStats":5,"weatherDays":2,"bodyLibraryQueue":7}',
    );
    const { exec } = fakeExec({
      convex: (fn, args) =>
        fn === 'devRefresh:counts' && (args as { phase: string }).phase === 'after'
          ? { value: { devJobs: ['bodyLibraryQueue'], unexplained: ['regionStats'], emptied: [] } }
          : {},
    });
    expect(await runMain(['import'], env, { exec })).toBe(0);
    const text = summary();
    const jobs = text.indexOf('Moved since by dev’s own jobs');
    const look = text.indexOf('Needs a look');
    expect(jobs).toBeGreaterThan(-1);
    expect(look).toBeGreaterThan(jobs);
    // Each table under its own reading, with its counts.
    expect(text.slice(jobs, look)).toContain(
      "bodyLibraryQueue: production's copy wrote 7, dev held no count right after.",
    );
    expect(text.slice(look)).toContain(
      "regionStats: production's copy wrote 5, dev held 4 right after.",
    );
    expect(text.slice(look)).not.toContain('bodyLibraryQueue');
    expect(text).toContain('finished but needing a look');
    expect(script.countMismatches({ a: 1 }, { a: 1, b: 0 })).toEqual([['b', null, 0]]);
  });

  test('nothing moved: the import says every table holds what the copy wrote', async () => {
    const { env, summary } = stepEnv({ CONVEX_DEPLOY_KEY: DEV_KEY });
    mkdirSync(join(temp, 'refresh'), { recursive: true });
    writeFileSync(join(temp, 'refresh', 'refresh.zip'), 'zip');
    writeFileSync(
      join(temp, 'refresh', 'refresh-counts.json'),
      '{"regionStats":4,"weatherDays":2}',
    );
    expect(await runMain(['import'], env, { exec: fakeExec().exec })).toBe(0);
    expect(summary()).toContain('Every refreshed table holds what production’s copy wrote.');
    expect(summary()).not.toContain('Needs a look');
  });

  test('import stops when dev reads a filled table as emptied, naming tables and counts only', async () => {
    const { env, summary } = stepEnv({ CONVEX_DEPLOY_KEY: DEV_KEY });
    mkdirSync(join(temp, 'refresh'), { recursive: true });
    writeFileSync(join(temp, 'refresh', 'refresh.zip'), 'zip');
    writeFileSync(
      join(temp, 'refresh', 'refresh-counts.json'),
      '{"regionStats":4,"weatherDays":2,"waterBodies":900}',
    );
    const { exec } = fakeExec({
      convex: (fn, args) =>
        fn === 'devRefresh:counts' && (args as { phase: string }).phase === 'after'
          ? {
              value: { devJobs: [], unexplained: ['waterBodies'], emptied: ['waterBodies'] },
            }
          : {},
    });
    expect(await runMain(['import'], env, { exec })).toBe(1);
    expect(summary()).toContain('a table production’s copy filled is empty on dev');
    expect(summary()).toContain(
      "waterBodies: production's copy wrote 900, dev held no count right after.",
    );
    expect(summary()).not.toContain('regionStats: production');
  });

  test('an answer that isn’t dev’s reading stops the step; only table names pass', async () => {
    expect(script.readReview({ devJobs: ['a'], unexplained: [], emptied: [] })).toEqual({
      devJobs: ['a'],
      unexplained: [],
      emptied: [],
    });
    for (const bad of [
      null,
      {},
      { devJobs: [], unexplained: ['a b'], emptied: [] },
      { devJobs: [1], unexplained: [], emptied: [] },
      { devJobs: [], unexplained: [], emptied: 'x' },
    ]) {
      expect(script.readReview(bad)).toBeNull();
    }
    const { env, summary } = stepEnv({ CONVEX_DEPLOY_KEY: DEV_KEY });
    mkdirSync(join(temp, 'refresh'), { recursive: true });
    writeFileSync(join(temp, 'refresh', 'refresh.zip'), 'zip');
    writeFileSync(join(temp, 'refresh', 'refresh-counts.json'), '{"regionStats":4}');
    const { exec } = fakeExec({
      convex: (fn) => (fn === 'devRefresh:counts' ? { value: { surprise: true } } : {}),
    });
    expect(await runMain(['import'], env, { exec })).toBe(1);
    expect(summary()).toContain('dev didn’t read the counts');
  });

  test('import stops before anything with no ZIP', async () => {
    const none = stepEnv({ CONVEX_DEPLOY_KEY: DEV_KEY });
    const { exec, calls } = fakeExec();
    expect(await runMain(['import'], none.env, { exec })).toBe(1);
    expect(calls).toEqual([]);
  });

  test('the seed is filed as the admin who pressed, masked first; skipped for anyone else', async () => {
    const { env, outputs } = stepEnv({ CONVEX_DEPLOY_KEY: DEV_KEY });
    const { exec, calls } = fakeExec({
      convex: (fn) =>
        fn === 'devRefresh:seedOperator' ? { value: { clerkUserId: 'user_admin1' } } : {},
    });
    expect(await runMain(['seed'], env, { exec })).toBe(0);
    expect(logged[0]).toBe('::add-mask::user_admin1');
    const seed = calls.find((c) => c.args[1] === '@skating/seed-inbox');
    expect(seed?.args).toEqual(['--filter', '@skating/seed-inbox', 'seed', '--apply']);
    expect(seed?.env.CONVEX_RUN_AS).toBe('user_admin1');
    expect(outputs()).toEqual({ seed: 'refiled' });
    const mod = stepEnv({ CONVEX_DEPLOY_KEY: DEV_KEY });
    const skipped = fakeExec({ convex: () => ({ value: null }) });
    expect(await runMain(['seed'], mod.env, { exec: skipped.exec })).toBe(0);
    expect(mod.outputs()).toEqual({ seed: 'notRefiled' });
    expect(skipped.calls.some((c) => c.args[1] === '@skating/seed-inbox')).toBe(false);
    const failed = stepEnv({ CONVEX_DEPLOY_KEY: DEV_KEY });
    const broken = fakeExec({
      convex: (fn) => (fn === 'devRefresh:seedOperator' ? { value: { clerkUserId: 'u' } } : {}),
      seed: () => 1,
    });
    expect(await runMain(['seed'], failed.env, { exec: broken.exec })).toBe(1);
    expect(failed.outputs()).toEqual({ seed: 'failed' });
  });

  test('rebuild runs each rebuild in order, on dev, and stops at the first that fails', async () => {
    const { env } = stepEnv({ CONVEX_DEPLOY_KEY: DEV_KEY });
    const { exec, calls } = fakeExec();
    expect(await runMain(['rebuild'], env, { exec })).toBe(0);
    const cmds = calls.slice(1).map((c) => c.args);
    expect(cmds).toEqual(script.REBUILDS.map((r) => r.cmd));
    expect(cmds.map((a) => a.join(' '))).toEqual([
      '--filter @skating/etl backfill-cells',
      'exec convex run bodyLibrary:backfillAll {}',
      'exec convex run bodyLibrary:repairDrift {}',
      'exec convex run waterBodies:sweepAllBodySummaries {}',
      'exec convex run corpusTaskJobs:repair {}',
    ]);
    for (const c of calls) expect(c.env.CONVEX_DEPLOY_KEY).toBe(DEV_KEY);
    const stops = stepEnv({ CONVEX_DEPLOY_KEY: DEV_KEY });
    const failing = fakeExec({
      rebuild: (args) => (args.includes('bodyLibrary:backfillAll') ? 1 : 0),
    });
    expect(await runMain(['rebuild'], stops.env, { exec: failing.exec })).toBe(1);
    expect(stops.summary()).toContain('rebuilding the Bodies library failed');
    expect(failing.calls.some((c) => c.args.includes('bodyLibrary:repairDrift'))).toBe(false);
  });

  test('finish closes the row by how the job ended, with the seed’s word', async () => {
    for (const [status, seed, outcome] of [
      ['success', 'refiled', 'succeeded'],
      ['failure', '', 'failed'],
      ['cancelled', 'notRefiled', 'canceled'],
      ['', 'bogus', 'failed'],
    ] as const) {
      const { env, summary } = stepEnv({
        CONVEX_DEPLOY_KEY: DEV_KEY,
        GO: 'true',
        JOB_STATUS: status,
        SEED: seed,
      });
      const seen: unknown[] = [];
      const { exec } = fakeExec({
        convex: (fn, args) => {
          seen.push([fn, args]);
          return {};
        },
      });
      expect(await runMain(['finish'], env, { exec })).toBe(0);
      expect(seen).toEqual([
        [
          'devRefresh:finish',
          {
            run: RUN,
            outcome,
            ...(['refiled', 'notRefiled'].includes(seed) ? { seed } : {}),
          },
        ],
      ]);
      expect(summary()).toContain(`## Closed: ${script.OUTCOME_WORDS[outcome]}`);
    }
    // GitHub's one word for a canceled job, and perhaps a timed-out one: the words are true of both.
    expect(script.OUTCOME_WORDS.canceled).toBe('canceled or out of time');
  });

  test('succeeded only on begin’s word; a row begin wrote before its step failed is closed failed', () => {
    expect(script.closingOutcome('true', 'success')).toBe('succeeded');
    // Begin didn't say go (it failed after writing, or found nothing waiting): never succeeded.
    expect(script.closingOutcome(undefined, 'success')).toBe('failed');
    expect(script.closingOutcome('false', 'success')).toBe('failed');
    expect(script.closingOutcome('', 'failure')).toBe('failed');
    expect(script.closingOutcome('true', 'cancelled')).toBe('canceled');
  });

  test('a run that went through with differences dev’s jobs don’t explain closes needing a look, by name', async () => {
    const { env, summary } = stepEnv({
      CONVEX_DEPLOY_KEY: DEV_KEY,
      GO: 'true',
      JOB_STATUS: 'success',
    });
    const { exec } = fakeExec({
      convex: () => ({ value: { unexplained: ['putIns', 'regionStats'] } }),
    });
    expect(await runMain(['finish'], env, { exec })).toBe(0);
    expect(summary()).toContain('## Closed: finished, needs a look');
    expect(summary()).toContain('putIns, regionStats');
    expect(summary()).not.toContain('## Closed: succeeded');
    // A run that failed says it failed, whatever its counts.
    const failed = stepEnv({ CONVEX_DEPLOY_KEY: DEV_KEY, GO: 'true', JOB_STATUS: 'failure' });
    expect(await runMain(['finish'], failed.env, { exec })).toBe(0);
    expect(failed.summary()).toContain('## Closed: failed');
  });

  test('finish leaves a row that isn’t running as it is, and says so', async () => {
    const { env, summary } = stepEnv({ CONVEX_DEPLOY_KEY: DEV_KEY, JOB_STATUS: 'failure' });
    const { exec } = fakeExec({ convex: () => ({ value: { closed: false } }) });
    expect(await runMain(['finish'], env, { exec })).toBe(0);
    expect(summary()).toContain('## Nothing to close');
  });

  test('the seed says failed before it does anything, so an early stop never reads as filed', async () => {
    const { env, outputs } = stepEnv({ CONVEX_DEPLOY_KEY: PROD_DEPLOY_KEY });
    expect(await runMain(['seed'], env, { exec: fakeExec().exec })).toBe(1);
    expect(outputs()).toEqual({ seed: 'failed' });
  });

  test('a convex call that fails or answers nonsense stops its step, its words withheld', async () => {
    const { env, summary } = stepEnv({ CONVEX_DEPLOY_KEY: DEV_KEY });
    const { exec } = fakeExec({ convex: () => ({ code: 1 }) });
    expect(await runMain(['begin'], env, { exec })).toBe(1);
    expect(summary()).toContain('`devRefresh:begin` failed on dev');
    const odd = stepEnv({ CONVEX_DEPLOY_KEY: DEV_KEY });
    const nonsense: Exec = async () => ({ code: 0, stdout: 'not json {' });
    expect(await runMain(['begin'], odd.env, { exec: nonsense })).toBe(1);
    expect(odd.summary()).toContain('unreadable');
    const unknown = stepEnv({});
    expect(await runMain(['nope'], unknown.env)).toBe(1);
    const thrown = stepEnv({ CONVEX_DEPLOY_KEY: DEV_KEY });
    const boom: Exec = async () => {
      throw new Error(`boom ${DEV_KEY}`);
    };
    expect(await runMain(['begin'], thrown.env, { exec: boom })).toBe(1);
    expect(thrown.summary()).not.toContain('dev-secret-value');
  });
});

describe('an import that may still be running', () => {
  /** The ZIP and what it wrote, as the read step leaves them. */
  function readLeft() {
    mkdirSync(join(temp, 'refresh'), { recursive: true });
    writeFileSync(join(temp, 'refresh', 'refresh.zip'), 'zip');
    writeFileSync(
      join(temp, 'refresh', 'refresh-counts.json'),
      '{"regionStats":4,"weatherDays":2}',
    );
  }
  const imported = (calls: Call[]) => calls.filter((c) => c.args.includes('import'));
  const DASHBOARD = 'its dashboard’s Data page lists snapshot imports and their state';

  test('the import is read by the seed tools’ own rule, the same code', async () => {
    const rule = await script.importRule();
    const shared = await import(resolve(REPO, 'scripts/deployment-data/src/importOutcome.ts'));
    expect(rule.importOutcome).toBe(shared.importOutcome);
    expect(rule.IMPORTS_ON_THE_DASHBOARD).toBe(DASHBOARD);
  });

  test('imports answers none, some, or can’t tell; only its own line counts, and pnpm’s 1 never means none', () => {
    expect(script.importsRunning(0, ['$ tsx src/cli.ts imports', 'imports in progress: 0'])).toBe(
      0,
    );
    expect(script.importsRunning(1, ['imports in progress: 2'])).toBe(2);
    expect(script.importsRunning(0, ['imports in progress: 1'])).toBe(1);
    for (const [code, lines] of [
      [1, []],
      [0, []],
      [1, ['imports in progress: 0']],
      [0, ['imports in progress: x']],
      [0, ['not imports in progress: 0']],
    ] as const) {
      expect(script.importsRunning(code, [...lines]), JSON.stringify(lines)).toBeNull();
    }
  });

  test.each([
    [
      'one running',
      1,
      'Stopped: an import is still running on dev',
      'Dev lists a snapshot import still in progress',
    ],
    [
      'two running',
      2,
      'Stopped: an import is still running on dev',
      'Dev lists 2 snapshot imports still in progress',
    ],
    [
      'a list it can’t read',
      null,
      'Stopped: whether an import is running on dev couldn’t be told',
      "Dev's list of imports couldn't be read",
    ],
  ])(
    'count asks dev about imports first, and starts nothing with %s',
    async (_, running, title, said) => {
      const { env, summary } = stepEnv({ CONVEX_DEPLOY_KEY: DEV_KEY });
      const seen: string[] = [];
      const { exec, calls } = fakeExec({
        imports: running,
        convex: (fn) => {
          seen.push(fn);
          return {};
        },
      });
      expect(await runMain(['count'], env, { exec })).toBe(1);
      // Asked with dev's key under the reader's name, of dev by its address; nothing else ran.
      expect(calls.map((c) => c.args[2])).toEqual(['imports']);
      expect(calls[0]?.args).toContain('https://agile-bee-397.convex.cloud');
      expect(calls[0]?.env.REFRESH_SOURCE_KEY).toBe(DEV_KEY);
      expect(calls[0]?.env.CONVEX_DEPLOY_KEY).toBeUndefined();
      expect(seen).toEqual([]);
      const text = summary();
      expect(text).toContain(`## ${title}`);
      expect(text).toContain(said);
      expect(text).toContain('Nothing was started, and nothing on dev changed.');
      expect(text).toContain(DASHBOARD);
      expect(text).toMatch(/Refresh again/);
      expect(text).not.toContain('dev-secret-value');
    },
  );

  test('a press while an import runs on dev starts nothing: no read, no clear, no import', async () => {
    // The steps as refresh-dev.yml runs them: each after begin only while every one before it
    // passed (the seed alone may fail), then the close on every ending. deployWorkflows.test.ts
    // holds that shape.
    const ran: string[] = [];
    const outputs: Record<string, string> = {};
    const { exec, calls } = fakeExec({
      imports: 1,
      convex: (fn) => (fn === 'devRefresh:begin' ? { value: { go: true } } : {}),
    });
    let ok = true;
    for (const step of ['begin', 'count', 'read', 'clear', 'import', 'seed', 'rebuild']) {
      if (!ok) break;
      const key =
        step === 'read' ? { REFRESH_SOURCE_KEY: READ_KEY } : { CONVEX_DEPLOY_KEY: DEV_KEY };
      const { env, outputs: out } = stepEnv(key);
      ran.push(step);
      const code = await runMain([step], env, { exec });
      Object.assign(outputs, out());
      if (code !== 0 && step !== 'seed') ok = false;
    }
    const { env, summary } = stepEnv({
      CONVEX_DEPLOY_KEY: DEV_KEY,
      GO: outputs.go,
      JOB_STATUS: ok ? 'success' : 'failure',
    });
    expect(await runMain(['finish'], env, { exec })).toBe(0);
    expect(ran).toEqual(['begin', 'count']);
    expect(calls.some((c) => c.args[2] === 'refresh')).toBe(false);
    expect(calls.some((c) => c.args[1] === '@skating/seed-inbox')).toBe(false);
    expect(imported(calls)).toEqual([]);
    expect(calls.some((c) => c.args[3] === 'devRefresh:step')).toBe(false);
    expect(summary()).toContain('## Closed: failed');
  });

  test('import asks again right before it, and never starts one beside an import running', async () => {
    for (const running of [1, null]) {
      readLeft();
      const { env, summary } = stepEnv({ CONVEX_DEPLOY_KEY: DEV_KEY });
      const { exec, calls } = fakeExec({ imports: running });
      expect(await runMain(['import'], env, { exec })).toBe(1);
      expect(imported(calls)).toEqual([]);
      // Moved to importing (the page's words for it say an import may still be running), then asked.
      const what = (c: Call) => (c.args[1] === '@skating/deployment-data' ? c.args[2] : c.args[3]);
      expect(calls.map(what)).toEqual(['devRefresh:step', 'imports']);
      expect(summary()).toContain("This refresh's import wasn't started");
      expect(summary()).toContain(DASHBOARD);
    }
  });

  // How each ending reads (the CLI's own words, as `importOutcome` knows them). Every one fails the
  // step, so the job closes the run failed and the button is free: the next press is what's held,
  // by the check above, which starts nothing while an import still runs.
  test.each([
    [
      'ended',
      '✖ Importing data from "/tmp/refresh/refresh.zip" failed\n\nHit an error while importing',
      'Stopped: the import failed',
    ],
    [
      'running',
      '\u001b[33mWARNING: Import is continuing to run on the server. Visit https://dashboard.convex.dev/d/agile-bee-397/data?showSnapshotImport=true to monitor its progress.\u001b[39m',
      'Stopped: the import is still running on dev',
    ],
    [
      'another',
      'There is already a snapshot import in progress. You can view its progress at https://dashboard.convex.dev/d/agile-bee-397.\n(Start another import?)',
      'Stopped: another import is running on dev',
    ],
    ['unknown', '', 'Stopped: the import may still be running on dev'],
  ])(
    'a failed import read as %s: its words, and nothing counted after',
    async (outcome, stderr, title) => {
      readLeft();
      const { env, summary } = stepEnv({ CONVEX_DEPLOY_KEY: DEV_KEY });
      const seen: string[] = [];
      const { exec, calls } = fakeExec({
        importCode: 1,
        importStderr: stderr,
        convex: (fn) => {
          seen.push(fn);
          return {};
        },
      });
      expect(await runMain(['import'], env, { exec })).toBe(1);
      expect(imported(calls)).toHaveLength(1);
      // Nothing after the import: no counts recorded, none read.
      expect(seen).toEqual(['devRefresh:step']);
      const text = summary();
      expect(text).toContain(`## ${title}`);
      expect(text).toContain('`convex import` exited 1.');
      // The CLI's own words stay off the public log.
      expect(text).not.toContain('dashboard.convex.dev');
      if (outcome === 'ended') {
        expect(text).toContain("dev's refreshed tables are as they were");
        expect(text).not.toContain('Refresh again');
      } else {
        // Never "as they were" while the import may still be going.
        expect(text).not.toMatch(/as (it|they) w(as|ere)/);
        expect(text).toContain(DASHBOARD);
        expect(text).toContain("don't press Refresh again until it has");
      }
      // Read by the shared rule, from the CLI's own words.
      expect((await script.importRule()).importOutcome(stderr)).toBe(outcome);
    },
  );
});

describe('what reaches the public log', () => {
  test('the seed’s count lines only, and only when they are names and numbers', () => {
    expect(script.seedCountLine('[seed-inbox] removed: reports 3, photos 1')).toBe(
      'Inbox seed: removed: reports 3, photos 1',
    );
    expect(
      script.seedCountLine(
        '[seed-inbox] filed 40 · failed 0 · done 40 · still ready 0 · waiting 0 · unavailable 0',
      ),
    ).toContain('filed 40');
    for (const line of [
      '[seed-inbox] filed step-1 reports:create as cleo',
      '[seed-inbox] removed: a@b.example 1',
      '[seed-inbox] run log /home/runner/runs/x.json',
      'removed: reports 3',
    ]) {
      expect(script.seedCountLine(line), line).toBeNull();
    }
  });

  test('the import’s count, and nothing else it says', () => {
    expect(script.importedCount('✔ Added 548369 documents.')).toBe(
      'Imported 548369 documents into dev.',
    );
    expect(
      script.importedCount('Importing "refresh.zip" failed: Document k17… is invalid'),
    ).toBeNull();
  });

  test('the import is --replace, never --replace-all; a run is one function and its JSON', () => {
    const args = script.CONVEX.importZip('/x/refresh.zip');
    expect(args).toContain('--replace');
    expect(args.join(' ')).not.toMatch(/replace-all|append/);
    expect(script.CONVEX.run('a:b', { n: 1 })).toEqual(['exec', 'convex', 'run', 'a:b', '{"n":1}']);
  });

  test('each staff id is masked before the read starts, and no line the child says carries one to the log or the summary', async () => {
    // Made up, shaped like profile ids.
    const ids = ['j57madeupstaffprofileidnumber001', 'j57madeupstaffprofileidnumber002'];
    /** pnpm's header repeats the script's arguments; the stand-in says it, then the report. */
    const echoing = (seen: string[][]): Exec => {
      const { exec } = fakeExec({
        lines: [
          `stopped: profile ${ids[1]} isn't staff`,
          // Shaped like a report line, so before the filter it would reach the summary.
          `cleaned of a dropped row: ${ids[0]}: 1`,
        ],
      });
      return async (cmd, args, options) => {
        seen.push([...logged]);
        const header = `> @skating/deployment-data@0.0.0 ${args[2]} ${args.slice(4).join(' ')}`;
        writeFileSync(options.privateLog, `${header}\n`, { flag: 'a' });
        const out = options.show ? options.show(header) : null;
        if (out !== null) console.log(out);
        return exec(cmd, args, options);
      };
    };
    // GitHub masks only the value as stored: neither `a,b` from `a, b` nor one id of a list.
    for (const stored of [`${ids[0]}, ${ids[1]}`, `${ids[0]},${ids[1]}`]) {
      logged.length = 0;
      const seen: string[][] = [];
      const { env, summary } = stepEnv({ REFRESH_SOURCE_KEY: READ_KEY, REFRESH_STAFF_IDS: stored });
      expect(await runMain(['read'], env, { exec: echoing(seen) }), stored).toBe(0);
      expect(seen).toHaveLength(1);
      for (const id of ids) expect(seen[0], stored).toContain(`::add-mask::${id}`);
      const shown = logged.filter((l) => !l.startsWith('::add-mask::')).join('\n');
      expect(shown, stored).toContain('--staff ***,***');
      expect(shown, stored).toContain('cleaned of a dropped row: ***: 1');
      for (const id of ids) {
        expect(shown, stored).not.toContain(id);
        expect(summary(), stored).not.toContain(id);
      }
      expect(summary()).toContain('Drawings by 2 production staff come to dev');
      expect(summary()).not.toContain('cleaned of a dropped row');
      // The private file on the runner keeps the line whole.
      expect(readFileSync(join(temp, 'refresh', 'private.log'), 'utf8')).toContain(
        `--staff ${ids.join(',')}`,
      );
    }
    // `none`, and no secret at all: nothing to mask, and no mask.
    for (const stored of ['none', undefined]) {
      logged.length = 0;
      const { env } = stepEnv({ REFRESH_SOURCE_KEY: READ_KEY, REFRESH_STAFF_IDS: stored });
      expect(await runMain(['read'], env, { exec: echoing([]) }), String(stored)).toBe(0);
      expect(
        logged.some((l) => l.startsWith('::add-mask::')),
        String(stored),
      ).toBe(false);
      expect(logged.join('\n')).toContain('--staff none');
    }
  });

  test('a real command: every line to the private file, only the shown ones printed', async () => {
    const bin = join(temp, 'bin');
    mkdirSync(bin);
    const tool = join(bin, 'tool');
    writeFileSync(
      tool,
      '#!/bin/sh\necho "public 1"\necho "secret line" >&2\necho "{\\"ok\\":true}"\nexit 3\n',
    );
    chmodSync(tool, 0o755);
    const privateLog = join(temp, 'private.log');
    const out = await script.runCommand(tool, [], {
      cwd: temp,
      env: { PATH: process.env.PATH },
      privateLog,
      show: (l) => (l.startsWith('public') ? l : null),
    });
    expect(out.code).toBe(3);
    expect(out.stdout).toContain('{"ok":true}');
    expect(out.stdout).not.toContain('secret line');
    expect(logged).toEqual(['public 1']);
    const kept = readFileSync(privateLog, 'utf8');
    expect(kept).toContain('secret line');
    expect(kept).toContain('public 1');
    // A command that can't start answers a failure, never a throw.
    const missing = await script.runCommand(join(temp, 'absent'), [], {
      cwd: temp,
      env: {},
      privateLog,
    });
    expect(missing.code).toBe(1);
    expect(existsSync(privateLog)).toBe(true);
  });
});
