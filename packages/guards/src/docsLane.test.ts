/**
 * **The docs lane, held** (`plans/README.md`, *The docs lane*): a pull request into main that
 * changes only Markdown costs no Greptile review and runs the guards alone in CI. Each test is a
 * property a future edit could quietly undo:
 *
 * - **The lane is exactly the agreed list**, Markdown alone, so widening it is a reviewed change; a
 *   table of paths classifies as agreed, an odd path never counts, and a rename counts both its
 *   names.
 * - **The lane's promise holds, as far as a scan can see**: no Markdown that code outside the guards
 *   reads is in it. The scan finds code that names a `.md` file and reads a file; it must find
 *   exactly the readers listed here, and each file they read is excluded. It does not find a reader
 *   driven by configuration (a linter, a formatter, a bundler's glob over a folder) or one that
 *   builds its path without a `.md` literal: those are held by hand, and today the one such tool,
 *   Biome, ignores Markdown (`biome.json`). A lint, not a proof.
 * - **The workflow's two deciding scripts run** against a fake `gh` (`ciScripts.test.ts`); here,
 *   their shape.
 * - **`changes` decides from the files, never the label**: on a pull request into main alone (its
 *   base read live), from GitHub's files list with each rename's old name, failing closed; the
 *   label only fails the run.
 * - **`CI` is green in exactly three modes** (`gather`): every job passed; every job skipped as
 *   already tested; docs only, the guards passed and every other job skipped.
 * - **Greptile skips the `docs` label**, and still reviews only the founder's pull requests.
 * - **Adding or removing the label runs CI again**, and marking a draft ready doesn't: the
 *   trigger's types.
 *
 * Here rather than beside the script because it reads the repository's `.github/` and the other
 * packages' sources, which only this uncached package may do (D236).
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { parse } from 'yaml';

const REPO = resolve(__dirname, '../../..');
/** Every file in the checkout git would commit: tracked, and new ones not ignored. */
const FILES = execFileSync(
  'git',
  ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
  {
    cwd: REPO,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  },
)
  .split('\0')
  .filter((f) => f !== '' && existsSync(resolve(REPO, f)));
const SCRIPT = resolve(REPO, '.github/scripts/docs-lane.mjs');

type Needs = Record<string, { result: string }>;
type Verdict = { mode: string; ok: boolean; lines: string[]; bad: string[] };
const lane = (await import(SCRIPT)) as {
  LANE: string[];
  EXCLUDED: Map<string, string>;
  SPECIAL: string[];
  matches: (pattern: string, path: string) => boolean;
  inLane: (path: unknown) => boolean;
  docsOnly: (paths: string[]) => boolean;
  pathsOf: (text: string) => string[];
  isEntry: (argv1: string | undefined, self?: string) => boolean;
  verdict: (input: { needs: unknown; skip?: string; docsOnly?: string }) => Verdict;
  main: (
    argv: string[],
    io?: {
      env?: Record<string, string | undefined>;
      stdin?: string;
      out?: (s: string) => void;
      err?: (s: string) => void;
    },
  ) => number;
};

type Step = {
  name?: string;
  uses?: string;
  with?: Record<string, unknown>;
  run?: string;
  env?: Record<string, string>;
};
type Job = {
  name?: string;
  if?: string;
  needs?: string | string[];
  permissions?: Record<string, string>;
  outputs?: Record<string, string>;
  steps?: Step[];
};
const CI = parse(readFileSync(resolve(REPO, '.github/workflows/ci.yml'), 'utf8')) as {
  on: { pull_request?: { types?: string[] } };
  jobs: Record<string, Job>;
};

describe('the lane is exactly the agreed list', () => {
  test('its patterns, and the Markdown kept out of it', () => {
    expect(lane.LANE).toEqual(['**/*.md']);
    expect([...lane.EXCLUDED.keys()].sort()).toEqual(
      [
        'PRIVACY.md',
        'packages/core/src/imageClean/testing/README.md',
        'packages/core/src/imageClean/testing/realFiles.md',
        'scripts/aerial/README.md',
      ].sort(),
    );
    // Each excluded file exists (a renamed one would leave a stale entry) and says who reads it.
    for (const [path, why] of lane.EXCLUDED) {
      expect(existsSync(resolve(REPO, path)), path).toBe(true);
      expect(why.length, path).toBeGreaterThan(10);
    }
  });

  test.each([
    // In the lane.
    ['docs/a.md', true],
    ['docs/deploy-settings.md', true],
    ['plans/phases/B07-web-launch.md', true],
    ['plans/README.md', true],
    ['CLAUDE.md', true],
    ['README.md', true],
    ['TERMS.md', true],
    ['packages/convex/README.md', true],
    ['scripts/deployment-data/README.md', true],
    ['.github/pull_request_template.md', true],
    // Read by a test or the build outside the guards.
    ['PRIVACY.md', false],
    ['packages/core/src/imageClean/testing/README.md', false],
    ['packages/core/src/imageClean/testing/realFiles.md', false],
    ['scripts/aerial/README.md', false],
    // Not Markdown, wherever it is: Biome checks it, and the lane never runs Biome.
    ['docs/x.json', false],
    ['plans/x.ts', false],
    ['docs/images/a.png', false],
    ['docs/ci.yml', false],
    ['plans/sub/.gitmodules', false],
    ['docs/a.MD', false],
    ['docs/a.mdx', false],
    ['.github/workflows/ci.yml', false],
    ['.github/scripts/docs-lane.mjs', false],
    ['greptile.json', false],
    ['package.json', false],
    ['apps/web/src/a.ts', false],
    ['apps/web/src/components/kit/Introduction.mdx', false],
    ['docs.ts', false],
    ['plansx/a.md.ts', false],
    ['a.md.ts', false],
    ['a.MD', false],
    // Odd paths: never plainly a file in the repository.
    ['docs/../apps/web/src/a.ts', false],
    ['docs/./a.md', false],
    ['./docs/a.md', false],
    ['/docs/a.md', false],
    ['docs//a.md', false],
    ['docs/', false],
    ['.md', false],
    ['docs\\a.md', false],
    ['docs/a\nb.md', false],
    ['docs/a\u0007.md', false],
    ['', false],
  ])('%j → %s', (path, want) => {
    expect(lane.inLane(path)).toBe(want);
  });

  test('a value that isn’t a path is never in the lane', () => {
    expect(lane.inLane(undefined)).toBe(false);
    expect(lane.inLane(7)).toBe(false);
  });

  test('docs only: at least one path, every one in the lane', () => {
    expect(lane.docsOnly(['docs/a.md'])).toBe(true);
    expect(lane.docsOnly(['docs/a.md', 'CLAUDE.md', 'plans/x.md'])).toBe(true);
    expect(lane.docsOnly([])).toBe(false);
    expect(lane.docsOnly(['docs/x.md', 'apps/web/src/a.ts'])).toBe(false);
    // A rename lists both names: out of code into docs is not docs only.
    expect(lane.docsOnly(['docs/a.md', 'apps/web/src/a.ts'])).toBe(false);
    expect(lane.docsOnly(['docs/a.md', 'PRIVACY.md'])).toBe(false);
  });

  test('stdin’s lines: a trailing newline ends the last path, and nothing else is dropped', () => {
    expect(lane.pathsOf('')).toEqual([]);
    expect(lane.pathsOf('\n')).toEqual(['']);
    expect(lane.pathsOf('docs/a.md\n')).toEqual(['docs/a.md']);
    expect(lane.pathsOf('docs/a.md\nCLAUDE.md')).toEqual(['docs/a.md', 'CLAUDE.md']);
    expect(lane.pathsOf('docs/a.md\n\nCLAUDE.md\n')).toEqual(['docs/a.md', '', 'CLAUDE.md']);
  });

  test('a pattern of any other shape is refused, so the lane can’t widen by a typo', () => {
    expect(lane.matches('**/*.md', 'a/b/c.md')).toBe(true);
    expect(lane.matches('**/*.md', 'a/b/c.mdx')).toBe(false);
    expect(() => lane.matches('docs/**', 'docs/a.md')).toThrow(/can't read/);
    expect(() => lane.matches('**', 'a')).toThrow(/can't read/);
    expect(() => lane.matches('docs/*.md', 'docs/a.md')).toThrow(/can't read/);
  });
});

/**
 * Every file outside the guards whose code (comments aside) both reads files and names a `.md`
 * file, with the repository's Markdown it reads. An empty list is a name that isn't a file in the
 * repository. What this scan can't see (a reader driven by configuration, or a path built without a
 * `.md` literal) is in the header above.
 */
const READERS: Record<string, string[]> = {
  'apps/web/src/components/public/privacyNotice.ts': ['PRIVACY.md'],
  'packages/core/src/imageClean/readmeTables.test.ts': [
    'packages/core/src/imageClean/testing/README.md',
    'packages/core/src/imageClean/testing/realFiles.md',
  ],
  'packages/core/src/imageClean/testing/realFiles.mjs': [
    'packages/core/src/imageClean/testing/realFiles.md',
  ],
  'scripts/aerial/src/readme.test.ts': ['scripts/aerial/README.md'],
  // `README.md` there is an entry inside a test's ZIP, not a file in the repository.
  'scripts/deployment-data/src/zip.test.ts': [],
  // `ideas.md` and `scenarios/matrix.md` there are in the lab's run folder, which git ignores (held
  // below): a session's own notes, never files in the repository.
  'scripts/ux-lab/register-page.mjs': [],
  // Each names a doc in a message, or the lane's own exclusions, and reads none of them.
  '.github/scripts/deploy.mjs': [],
  '.github/scripts/docs-lane.mjs': [],
};

describe('the lane’s promise: no Markdown a test or build outside the guards reads', () => {
  const CODE = /\.(?:ts|tsx|mts|cts|mjs|js|cjs|jsx)$/;
  const MD_LITERAL = /(["'`])[^"'`\n]*\.md(?:\?raw)?\1/;
  const READS = /readFileSync|readFile\(|createReadStream|\?raw|import\.meta\.glob/;

  test('the scan finds exactly the known readers, and what each reads is out of the lane', () => {
    const found: string[] = [];
    for (const file of FILES) {
      if (!CODE.test(file) || file.startsWith('packages/guards/')) continue;
      const code = readFileSync(resolve(REPO, file), 'utf8')
        .split('\n')
        .filter((line) => !/^\s*(?:\*|\/\/|\/\*)/.test(line))
        .join('\n');
      if (MD_LITERAL.test(code) && READS.test(code)) found.push(file);
    }
    expect(
      found.sort(),
      'a new reader of Markdown: add what it reads to EXCLUDED in .github/scripts/docs-lane.mjs, and list it here',
    ).toEqual(Object.keys(READERS).sort());
    for (const [reader, files] of Object.entries(READERS)) {
      for (const file of files) {
        expect(existsSync(resolve(REPO, file)), `${reader}: ${file}`).toBe(true);
        expect(lane.inLane(file), `${reader} reads ${file}`).toBe(false);
      }
    }
  });

  test('the UX lab’s run folder, whose Markdown its register reads, stays out of git', () => {
    // It also holds test accounts, screenshots and cards paraphrased from private mail, and this
    // repository is public, so a file of it committed by force fails here too.
    const runs = 'scripts/ux-lab/.runs/';
    const ignored = spawnSync('git', ['check-ignore', '-q', `${runs}ideas.md`], { cwd: REPO });
    expect(ignored.status, `${runs} must stay in .gitignore`).toBe(0);
    expect(FILES.filter((f) => f.startsWith(runs))).toEqual([]);
  });
});

describe('`changes` decides from the files, never the label', () => {
  const job = CI.jobs.changes as Job;
  const steps = job.steps ?? [];
  const run = steps.at(-1)?.run ?? '';
  const lines = run.split('\n');

  test('on a pull request alone, reading pull requests and nothing more', () => {
    expect(job.if).toBe("github.event_name == 'pull_request'");
    expect(job.permissions).toEqual({ contents: 'read', 'pull-requests': 'read' });
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression, not a template
    expect(job.outputs).toEqual({ docs_only: '${{ steps.decide.outputs.docs_only }}' });
  });

  test('the script from one folder of the checkout, with no credentials kept', () => {
    expect(steps[0]?.uses).toMatch(/^actions\/checkout@/);
    expect(steps[0]?.with).toEqual({
      'persist-credentials': false,
      'sparse-checkout': '.github/scripts',
    });
  });

  test('every input through env, no expression in the script', () => {
    expect(Object.keys(steps.at(-1)?.env ?? {}).sort()).toEqual(['GH_TOKEN', 'HEAD', 'PR', 'REPO']);
    expect(run).not.toContain('${{');
    expect(run).not.toMatch(/\beval\b/);
    expect(lines.slice(0, 3)).toEqual(['set -u', 'docs_only=false', 'why=notdocs']);
  });

  test('from the files list, paged, with each rename’s old name, classified by the script', () => {
    expect(run).toContain('gh api --paginate "repos/$REPO/pulls/$PR/files?per_page=100"');
    expect(run).toContain('.filename, (.previous_filename // empty)');
    // A name with a control character (a newline would split it in two) never reaches the script.
    expect(run).toContain('if test("[[:cntrl:]]") then "(a name with a control character)"');
    expect(run).toContain(
      `answer=$(printf '%s\\n' "$paths" | node .github/scripts/docs-lane.mjs classify) || answer=`,
    );
    expect(run).toContain(
      '[ "$listed" -gt 0 ] && [ "$listed" -lt 3000 ] && [ "$listed" = "$count" ] && [ "$before" = "$HEAD" ] && [ "$after" = "$HEAD" ]; then',
    );
    // `docs_only` is false but in one place: the script's answer, exactly `true`.
    expect(lines.filter((l) => /^\s*docs_only=/.test(l)).map((l) => l.trim())).toEqual([
      'docs_only=false',
      'docs_only=true',
    ]);
  });

  test('the base, the labels and the count come from the pull request read live, not the event', () => {
    expect(run).toContain(`labels=$(jq -r '(.labels // [])[].name' <<<"$pr")`);
    expect(run).toContain(`base=$(jq -r '.base.ref' <<<"$pr")`);
    const text = JSON.stringify(CI);
    expect(text).not.toContain('github.event.pull_request.labels');
    expect(text).not.toMatch(/github\.base_ref|github\.event\.pull_request\.base/);
  });

  test('the label only fails the run, after the answer is written, case-insensitively', () => {
    const output = lines.findIndex((l) =>
      l.includes('echo "docs_only=$docs_only" >> "$GITHUB_OUTPUT"'),
    );
    const uses = lines.flatMap((l, i) => (l.includes('$labels') ? [i] : []));
    expect(output).toBeGreaterThan(0);
    expect(uses).toHaveLength(1);
    expect(uses[0]).toBeGreaterThan(output);
    expect(lines[uses[0] as number]).toBe(
      'if grep -qix docs <<<"$labels" && [ "$docs_only" != true ]; then',
    );
  });

  test('each read gets three tries, and the sleep between them is the plain command', () => {
    expect(lines.filter((l) => l.trim() === 'for try in 1 2 3; do')).toHaveLength(2);
    expect(run.match(/; sleep 5; fi/g)).toHaveLength(2);
  });
});

describe('`CI` is green in exactly three modes', () => {
  const ok = (result: string) => ({ result });
  /** Every job the workflow's `CI` needs, each with a result. */
  const run = (results: Record<string, string>): Needs =>
    Object.fromEntries(Object.entries(results).map(([id, r]) => [id, ok(r)]));
  const HEAVY = ((CI.jobs.ci?.needs ?? []) as string[]).filter((id) => !lane.SPECIAL.includes(id));
  const all = (result: string) => Object.fromEntries(HEAVY.map((id) => [id, result]));

  test('the jobs it names apart are the lane’s two and already-tested; the rest are heavy', () => {
    expect([...lane.SPECIAL].sort()).toEqual(['already-tested', 'changes', 'docs-guards']);
    for (const id of lane.SPECIAL) expect(CI.jobs[id], id).toBeDefined();
    expect(HEAVY.length).toBeGreaterThanOrEqual(7);
  });

  const FULL_PR = run({
    'already-tested': 'skipped',
    changes: 'success',
    'docs-guards': 'skipped',
    ...all('success'),
  });
  const FULL_NIGHTLY = run({
    'already-tested': 'skipped',
    changes: 'skipped',
    'docs-guards': 'skipped',
    ...all('success'),
  });
  const FULL_PUSH = run({
    'already-tested': 'success',
    changes: 'skipped',
    'docs-guards': 'skipped',
    ...all('success'),
  });
  const TESTED = run({
    'already-tested': 'success',
    changes: 'skipped',
    'docs-guards': 'skipped',
    ...all('skipped'),
  });
  const DOCS = run({
    'already-tested': 'skipped',
    changes: 'success',
    'docs-guards': 'success',
    ...all('skipped'),
  });

  test.each([
    ['a pull request, every job passed', FULL_PR, '', '', 'full'],
    ['the nightly or a manual run, every job passed', FULL_NIGHTLY, '', '', 'full'],
    ['a push not already tested, every job passed', FULL_PUSH, 'false', '', 'full'],
    ['a pull request not docs only', FULL_PR, '', 'false', 'full'],
    ['a push already tested, every job skipped', TESTED, 'true', '', 'tested'],
    ['docs only, the guards passed and every other job skipped', DOCS, '', 'true', 'docs'],
  ])('green: %s', (_, needs, skip, docsOnly, mode) => {
    const v = lane.verdict({ needs, skip, docsOnly });
    expect(v).toMatchObject({ ok: true, mode, bad: [] });
    expect(v.lines).toHaveLength(Object.keys(needs).length);
  });

  const heavy = HEAVY[0] as string;
  test.each([
    ['a heavy job failed', { ...FULL_PR, [heavy]: ok('failure') }, '', ''],
    ['a heavy job cancelled', { ...FULL_PR, [heavy]: ok('cancelled') }, '', ''],
    ['a heavy job skipped on a full run', { ...FULL_PR, [heavy]: ok('skipped') }, '', ''],
    ['changes failed (the docs label on code)', { ...FULL_PR, changes: ok('failure') }, '', ''],
    ['changes cancelled', { ...FULL_PR, changes: ok('cancelled') }, '', ''],
    ['the guards-only job ran on a full run', { ...FULL_PR, 'docs-guards': ok('success') }, '', ''],
    ['docs only, the guards failed', { ...DOCS, 'docs-guards': ok('failure') }, '', 'true'],
    ['docs only, the guards skipped', { ...DOCS, 'docs-guards': ok('skipped') }, '', 'true'],
    ['docs only, a heavy job ran', { ...DOCS, [heavy]: ok('success') }, '', 'true'],
    ['docs only, changes failed', { ...DOCS, changes: ok('failure') }, '', 'true'],
    ['docs only on a push', { ...DOCS, 'already-tested': ok('success') }, '', 'true'],
    ['already tested, a heavy job ran', { ...TESTED, [heavy]: ok('success') }, 'true', ''],
    [
      'already tested, the check itself not a success',
      { ...TESTED, 'already-tested': ok('failure') },
      'true',
      '',
    ],
    ['both modes at once', { ...DOCS, ...TESTED }, 'true', 'true'],
    [
      'a job missing from the run',
      Object.fromEntries(Object.entries(DOCS).filter(([id]) => id !== 'docs-guards')),
      '',
      'true',
    ],
    [
      'no heavy job at all',
      run({ 'already-tested': 'skipped', changes: 'success', 'docs-guards': 'success' }),
      '',
      'true',
    ],
    ['nothing', {}, '', ''],
    ['not an object', null, '', ''],
  ])('red: %s', (_, needs, skip, docsOnly) => {
    const v = lane.verdict({ needs, skip, docsOnly });
    expect(v.ok).toBe(false);
    expect(v.bad.length).toBeGreaterThan(0);
  });

  test('a job added later is heavy: it must pass on a full run and skip in the lane', () => {
    expect(lane.verdict({ needs: { ...FULL_PR, later: ok('success') } }).ok).toBe(true);
    expect(lane.verdict({ needs: { ...FULL_PR, later: ok('skipped') } }).ok).toBe(false);
    expect(lane.verdict({ needs: { ...DOCS, later: ok('success') }, docsOnly: 'true' }).ok).toBe(
      false,
    );
  });
});

describe('the script’s two steps', () => {
  const io = (env: Record<string, string> = {}, stdin = '') => {
    const out: string[] = [];
    const err: string[] = [];
    return {
      io: { env, stdin, out: (s: string) => out.push(s), err: (s: string) => err.push(s) },
      out,
      err,
    };
  };

  test('classify prints true or false and always exits 0', () => {
    const yes = io({}, 'docs/a.md\nCLAUDE.md\n');
    expect(lane.main(['classify'], yes.io)).toBe(0);
    expect(yes.out).toEqual(['true']);
    const no = io({}, 'docs/a.md\napps/web/src/a.ts\n');
    expect(lane.main(['classify'], no.io)).toBe(0);
    expect(no.out).toEqual(['false']);
    const empty = io({}, '');
    expect(lane.main(['classify'], empty.io)).toBe(0);
    expect(empty.out).toEqual(['false']);
  });

  test('gather prints each job and passes or fails with the reason', () => {
    const needs = {
      'already-tested': { result: 'skipped' },
      changes: { result: 'success' },
      'docs-guards': { result: 'success' },
      checks: { result: 'skipped' },
    };
    const green = io({ NEEDS: JSON.stringify(needs), SKIP: '', DOCS_ONLY: 'true' });
    expect(lane.main(['gather'], green.io)).toBe(0);
    expect(green.out[0]).toBe('mode: docs');
    expect(green.out).toContain('docs-guards: success (wants success)');
    expect(green.out).toContain('already-tested: skipped (wants skipped)');
    expect(green.out.at(-1)).toMatch(/^CI passed: docs only/);
    const red = io({
      NEEDS: JSON.stringify({ ...needs, checks: { result: 'failure' } }),
      DOCS_ONLY: 'true',
    });
    expect(lane.main(['gather'], red.io)).toBe(1);
    expect(red.err).toEqual(['::error::Not what a docs-only run wants: checks: failure']);
    // A full run's `already-tested` may be anything, and prints so.
    const full = io({
      NEEDS: JSON.stringify({
        ...needs,
        'docs-guards': { result: 'skipped' },
        checks: { result: 'success' },
      }),
    });
    expect(lane.main(['gather'], full.io)).toBe(0);
    expect(full.out).toContain('already-tested: skipped');
  });

  test('gather refuses needs that aren’t JSON; an unknown step is refused', () => {
    const bad = io({ NEEDS: 'not json' });
    expect(lane.main(['gather'], bad.io)).toBe(1);
    expect(bad.err[0]).toMatch(/^::error::NEEDS isn't/);
    const none = io();
    expect(lane.main(['gather'], none.io)).toBe(1);
    const unknown = io();
    expect(lane.main(['deploy'], unknown.io)).toBe(1);
    expect(unknown.err[0]).toMatch(/^::error::Unknown step: deploy/);
    expect(lane.main([], io().io)).toBe(1);
  });

  test('run as the workflow runs it: plain Node, stdin in, the answer out', () => {
    const classify = spawnSync(process.execPath, [SCRIPT, 'classify'], {
      input: 'docs/a.md\nplans/b.md\n',
      encoding: 'utf8',
    });
    expect(classify.status).toBe(0);
    expect(classify.stdout).toBe('true\n');
    const gather = spawnSync(process.execPath, [SCRIPT, 'gather'], {
      env: { NEEDS: JSON.stringify({ changes: { result: 'failure' } }), PATH: process.env.PATH },
      encoding: 'utf8',
    });
    expect(gather.status).toBe(1);
    expect(gather.stderr).toContain('::error::');
  });
});

describe('the script knows it was started, through a symlink too', () => {
  test('isEntry: its own path or a link to it, and nothing else', () => {
    expect(lane.isEntry(SCRIPT)).toBe(true);
    expect(lane.isEntry(undefined)).toBe(false);
    expect(lane.isEntry('')).toBe(false);
    expect(lane.isEntry(resolve(REPO, 'no/such/file.mjs'))).toBe(false);
    expect(lane.isEntry(resolve(REPO, '.github/scripts/deploy.mjs'))).toBe(false);
  });

  test('started through a symlink, gather still decides: a failing run exits 1', () => {
    const dir = mkdtempSync(join(tmpdir(), 'docs-lane-link-'));
    try {
      const link = join(dir, 'docs-lane.mjs');
      symlinkSync(SCRIPT, link);
      const gather = spawnSync(process.execPath, [link, 'gather'], {
        env: { NEEDS: JSON.stringify({ changes: { result: 'failure' } }), PATH: process.env.PATH },
        encoding: 'utf8',
      });
      expect(gather.status).toBe(1);
      expect(gather.stderr).toContain('::error::');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('Greptile and the trigger', () => {
  test('greptile.json skips the docs label, and still reviews only the founder’s pull requests', () => {
    const config = JSON.parse(readFileSync(resolve(REPO, 'greptile.json'), 'utf8'));
    expect(config).toEqual({ includeAuthors: ['tatwater'], disabledLabels: ['docs'] });
  });

  test('adding or removing a label runs CI again; marking a draft ready doesn’t', () => {
    expect(CI.on.pull_request?.types).toEqual([
      'opened',
      'synchronize',
      'reopened',
      'labeled',
      'unlabeled',
    ]);
  });
});
