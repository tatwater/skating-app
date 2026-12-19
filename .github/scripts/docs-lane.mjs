/**
 * **The docs lane** (`plans/README.md`, *The docs lane*): a pull request into main that changes
 * only Markdown runs the guards alone in CI, and Greptile skips it by its `docs` label. CI's
 * `ci.yml` runs this file in two places, one subcommand each:
 *
 * - `classify` reads the pull request's changed paths on stdin, one a line (each file's name and,
 *   for a rename, its old name too), and prints `true` when there is at least one and every one is
 *   in the lane, else `false`. The `changes` job lists the paths from GitHub's API; it decides from
 *   the files, never from the label.
 * - `gather` is the one check named `CI`: it reads every job's result (`NEEDS`, the run's
 *   `toJSON(needs)`), `SKIP` (a push `already-tested` matched) and `DOCS_ONLY`, prints each job's
 *   result and what this run wanted of it, and exits 1 unless every job is what the run's mode
 *   wants.
 *
 * The lane's promise: no check outside `packages/guards` can change its result because of a file
 * in it. The lane is Markdown alone (`*.md`, anywhere): the linter ignores Markdown (`biome.json`),
 * and nothing else under `docs/` or `plans/` would be safe, since Biome checks JSON, scripts and
 * the like wherever they are. Every Markdown file is in it but the few a test or the web build
 * reads (`EXCLUDED`); `packages/guards`' `docsLane.test.ts` scans the code outside the guards for
 * code that names a `.md` file and reads a file, and holds this list to what it finds (a reader set
 * up by config, a linter's or a bundler's, gets past that scan). It holds the pattern to the agreed
 * list too, so widening the lane is a reviewed change. Plain Node, no dependencies: `changes` runs
 * before any install.
 */

import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** The lane, as patterns, each a file ending anywhere (`**\/*.ext`): Markdown alone. */
export const LANE = ['**/*.md'];

/** Markdown that something other than the guards reads, so never in the lane, each with its reader. */
export const EXCLUDED = new Map([
  [
    'PRIVACY.md',
    'the web app bundles it as the /privacy page (apps/web/src/components/public/privacyNotice.ts), and its tests render it',
  ],
  [
    'packages/core/src/imageClean/testing/README.md',
    "core's imageClean/readmeTables.test.ts checks its tables",
  ],
  [
    'packages/core/src/imageClean/testing/realFiles.md',
    "core's imageClean/readmeTables.test.ts checks its tables, and testing/realFiles.mjs reads it",
  ],
  ['scripts/aerial/README.md', "the aerial package's src/readme.test.ts runs its commands"],
]);

/** Whether one lane pattern matches a path. Only the shape `LANE` uses; any other is a mistake. */
export function matches(pattern, path) {
  const ending = /^\*\*\/\*(\.[^*/]+)$/.exec(pattern);
  if (ending) {
    const name = path.slice(path.lastIndexOf('/') + 1);
    return name.endsWith(ending[1]) && name.length > ending[1].length;
  }
  throw new Error(`A lane pattern this file can't read: ${pattern}`);
}

/**
 * Whether a path, as GitHub lists it, is in the lane. A path that isn't plainly a file in the
 * repository (empty, absolute, a `.` or `..` part, an empty part, a backslash or a control
 * character) never is.
 */
export function inLane(path) {
  if (typeof path !== 'string' || path === '') return false;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: refusing control characters is the point
  if (/[\u0000-\u001f\u007f\\]/.test(path)) return false;
  const parts = path.split('/');
  if (parts.some((p) => p === '' || p === '.' || p === '..')) return false;
  if (EXCLUDED.has(path)) return false;
  return LANE.some((pattern) => matches(pattern, path));
}

/** Whether a pull request's paths are docs only: at least one, and every one in the lane. */
export function docsOnly(paths) {
  return paths.length > 0 && paths.every(inLane);
}

/** The lines of stdin's text, each one a path; a trailing newline ends the last, not another. */
export function pathsOf(text) {
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

/** The jobs `CI` names on its own; every other job it needs is a heavy job, a test or a check. */
export const SPECIAL = ['already-tested', 'changes', 'docs-guards'];

/**
 * What each mode wants of each job: `null` is any result. A job added later is heavy, so it must
 * pass on a full run and be skipped in the other two.
 */
export const MODES = {
  // Every heavy job ran and passed: a pull request, the nightly, a manual run, a push not tested.
  full: {
    'already-tested': null,
    changes: ['success', 'skipped'],
    'docs-guards': ['skipped'],
    heavy: ['success'],
  },
  // A push whose tree a green pull request run already tested: everything skipped.
  tested: {
    'already-tested': ['success'],
    changes: ['skipped'],
    'docs-guards': ['skipped'],
    heavy: ['skipped'],
  },
  // A pull request that changes only the lane: the guards ran and passed, nothing else ran.
  docs: {
    'already-tested': ['skipped'],
    changes: ['success'],
    'docs-guards': ['success'],
    heavy: ['skipped'],
  },
};

/**
 * `CI`'s verdict over the run's jobs. `needs` is `toJSON(needs)` parsed; `skip` and `docsOnly` are
 * the two outputs as GitHub passes them (`'true'`, or anything else). Both at once is no mode.
 */
export function verdict({ needs, skip, docsOnly: docs }) {
  const tested = skip === 'true';
  const lane = docs === 'true';
  const lines = [];
  const bad = [];
  if (tested && lane) {
    bad.push('the run says both already tested and docs only, which no run can be');
  }
  const mode = tested ? 'tested' : lane ? 'docs' : 'full';
  const want = MODES[mode];
  const ids = [...new Set([...SPECIAL, ...Object.keys(needs ?? {})])];
  // A run with no heavy job at all tested nothing, whatever its mode.
  if (!ids.some((id) => !SPECIAL.includes(id)))
    bad.push('no job but the lane’s own ran or skipped');
  for (const id of ids) {
    const result = needs?.[id]?.result ?? 'missing';
    const wanted = SPECIAL.includes(id) ? want[id] : want.heavy;
    const ok = wanted === null || wanted.includes(result);
    lines.push(`${id}: ${result}${wanted === null ? '' : ` (wants ${wanted.join(' or ')})`}`);
    if (!ok) bad.push(`${id}: ${result}`);
  }
  return { mode, ok: bad.length === 0, lines, bad };
}

const DESCRIBE = {
  full: 'every job passed',
  tested: 'every job skipped, as already tested',
  docs: 'docs only: the guards passed, every other job skipped',
};

const RUN = { full: 'full', tested: 'already-tested', docs: 'docs-only' };

/** The two subcommands. Returns the exit code; writes through `out` and `err`. */
export function main(argv, { env = {}, stdin = '', out = console.log, err = console.error } = {}) {
  const [command] = argv;
  if (command === 'classify') {
    out(String(docsOnly(pathsOf(stdin))));
    return 0;
  }
  if (command === 'gather') {
    let needs;
    try {
      needs = JSON.parse(env.NEEDS ?? '');
    } catch {
      err("::error::NEEDS isn't the run's jobs as JSON");
      return 1;
    }
    const v = verdict({ needs, skip: env.SKIP, docsOnly: env.DOCS_ONLY });
    out(`mode: ${v.mode}`);
    for (const line of v.lines) out(line);
    if (!v.ok) {
      err(`::error::Not what a ${RUN[v.mode]} run wants: ${v.bad.join('; ')}`);
      return 1;
    }
    out(`CI passed: ${DESCRIBE[v.mode]}`);
    return 0;
  }
  err(`::error::Unknown step: ${command ?? '(none)'}; the steps are classify and gather`);
  return 1;
}

/** Whether this file is the one Node was started with, through any symlink. */
export function isEntry(argv1, self = fileURLToPath(import.meta.url)) {
  if (!argv1) return false;
  try {
    return realpathSync(argv1) === realpathSync(self);
  } catch {
    return false;
  }
}

if (isEntry(process.argv[1])) {
  const stdin = process.argv[2] === 'classify' ? readFileSync(0, 'utf8') : '';
  process.exitCode = main(process.argv.slice(2), { env: process.env, stdin });
}
