/**
 * **The refresh workflow's steps** (B07 §5): `refresh-dev.yml` runs this file and nothing else, one
 * subcommand a step. The console's Refresh page on dev starts the workflow with its run's row id;
 * each step records where it is on that row, so the page follows the run.
 *
 * - `gate` decides whether the run goes: off unless the repository variable `REFRESH_DEV` is `on`,
 *   held while `DEV_DEPLOY_HOLD` is set (a campaign is running), only from main, and only for an
 *   input that is a row id. It holds no key.
 * - `begin` (dev's key) picks up the row: only the newest press, still waiting. Anything else ends
 *   the run without touching dev.
 * - `count` (dev's key) first asks dev whether a snapshot import is running (`imports`, the list
 *   `convex import` itself checks) and stops, starting nothing, unless dev answers none: an import an
 *   earlier refresh left running (stopped waiting, canceled or out of time) would otherwise overlap
 *   this one's. Then it writes dev's table numbers and each refreshed table's count before.
 * - `read` (production's read key, and no other) reads production's refresh set into the ZIP,
 *   bringing the drawings of the production staff named in the `convex-dev` environment's
 *   secret `REFRESH_STAFF_IDS` (`none` when it is unset; a secret, as GitHub prints a variable's
 *   value in the step's log). GitHub masks a secret only as it is stored, so before the read starts
 *   each id is masked on its own and blanked by the step's own filter, which the summary is drawn
 *   from. It reads only the refresh set, never a full export of production.
 * - `clear` (dev's key) clears the Inbox seed, so the import never strands its rows.
 * - `import` (dev's key) asks again that no import is running, then imports the ZIP with `--replace`
 *   (never `--replace-all`), then records what the ZIP wrote and dev's count of each table after.
 *   The import lands whole or not at all (a table the ZIP holds with no rows is emptied), so a count
 *   that differs afterwards moved since. A failed import is read by the seed tools' own rule
 *   (`scripts/deployment-data/src/importOutcome.ts`): "as they were" only for one known to have
 *   ended; otherwise it may still be running on dev, and the stop says to wait for it.
 *   Dev reads the counts (`devRefresh:counts`): a move in a table its own jobs write
 *   (`lib/devJobTables`, by the cron marks) is theirs; any other difference, or rows left in a
 *   table the copy emptied, is named and the run finishes needing a look. It stops only when a
 *   table production's copy filled is empty and no job of dev's writes it.
 * - `seed` (dev's key) files the Inbox's sample work again, as the person who pressed if they are
 *   an active admin on dev. It says `failed` before it starts, so a step that dies early never
 *   reads as filed.
 * - `rebuild` (dev's key) runs the rebuilds a refresh needs (B07 §2.2, §3.4): the cells, the Bodies
 *   library and its drift, the body summaries, and the Corpus tasks' repair.
 * - `finish` (dev's key, on every way the job ends after `begin` ran) closes the row, if it is
 *   running: succeeded only when `begin` picked it up and the job succeeded (and then, if dev's
 *   reading of the counts left differences unexplained, *finished, needs a look*, naming them);
 *   else failed, or canceled (GitHub's word for a canceled job, and perhaps for one out of time).
 *
 * **What can't happen.** Dev is the only target: every step that writes checks first that the key
 * it holds is dev's own (`dev:agile-bee-397|…`), and the job's environment holds no other deploy
 * key. Before it writes, each step asks dev who answered (`devRefresh:answering`) and stops unless
 * the host is dev's own; it also refuses `CONVEX_DEPLOYMENT_TOKEN`, `CONVEX_DEPLOYMENT`, and a
 * `.env` or `.env.local` in the repository's root or `packages/convex`, since each of those can
 * choose a deployment of its own. Production's read key reaches the one step that reads, which
 * refuses to run with a deploy key beside it, and is never passed to a command that could write. **The public log and the run summary
 * hold counts and table names only:** the tools that print counts (`scripts/deployment-data`) are
 * shown; every other command's output goes to a private file on the runner, never printed and never
 * uploaded, and its step says only whether it worked and how to look closer. The ZIP lives in the
 * runner's temporary folder (by absolute path, never inside the checkout), is never an artifact, and
 * `finish` deletes it with every other file of the run, however the job ended.
 *
 * Every function is exported and tested in `packages/guards` (`refreshScript.test.ts`);
 * `deployWorkflows.test.ts` holds the workflow's shape. Plain Node, no dependencies; the one file it
 * loads from outside this folder is the import rule above, when a step needs it (the gate's checkout
 * holds this folder alone).
 */

import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chooserRefusal, envFilesFound, lineSplitter, makeRedactor, TARGETS } from './deploy.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const CONVEX_ROOT = join(REPO_ROOT, 'packages/convex');

/** Dev, the only deployment a refresh writes. */
export const DEV = {
  key: TARGETS.dev.key,
  url: 'https://agile-bee-397.convex.cloud',
  host: 'agile-bee-397.convex.cloud',
};
/** Production, read through its view-only key and never written. */
export const SOURCE = {
  key: TARGETS.production.key,
  url: 'https://diligent-guanaco-965.convex.cloud',
};

/** The repository variable that switches refreshes on. */
export const SWITCH_NAME = 'REFRESH_DEV';
/** The campaign hold dev deploys honor; refreshes honor it too. */
export const HOLD_NAME = TARGETS.dev.holdName;

const MAIN = 'refs/heads/main';
/** A Convex document id, as the console sends a run's row. */
const ROW_ID = /^[a-z0-9]{31,37}$/;
/** The keys a child must never inherit unless this file gives it one. */
const KEY_NAMES = [
  'CONVEX_DEPLOY_KEY',
  'CONVEX_DEPLOYMENT_TOKEN',
  'REFRESH_SOURCE_KEY',
  'CONVEX_DEPLOYMENT',
  'CONVEX_SELF_HOSTED_URL',
  'CONVEX_SELF_HOSTED_ADMIN_KEY',
];

/** How many times the seed's clear is run before the step gives up (each run takes what it can). */
export const CLEAR_ATTEMPTS = 3;

/**
 * The seed tools' rule for how a failed import ended, and where the dashboard lists imports: one rule
 * for every import the tools make. Loaded when a step needs it, as plain Node strips its types; the
 * gate's checkout holds `.github/scripts` alone, so nothing loads it at the top.
 */
export const importRule = () => import('../../scripts/deployment-data/src/importOutcome.ts');

/**
 * The `convex-dev` environment's secret naming the production staff whose drawn bodies come to dev:
 * profile ids, comma-separated, or `none`. Unset is `none` (no drawing comes). A secret, not a
 * variable: GitHub prints a step's variables in its public log, and a person's id stays out of it.
 */
export const STAFF_NAME = 'REFRESH_STAFF_IDS';
/** A Convex document id, as a profile's. */
const PROFILE_ID = /^[a-z0-9]{31,37}$/;

/**
 * The refresh's `--staff` value: `none`, or the ids, or `null` when the variable holds anything
 * else (it is refused, never repeated).
 *
 * @param {string | undefined} value
 * @returns {string | null}
 */
export function staffArg(value) {
  const text = (value ?? '').trim();
  if (text === '' || text === 'none') return 'none';
  const ids = text.split(',').map((id) => id.trim());
  return ids.every((id) => PROFILE_ID.test(id)) ? ids.join(',') : null;
}

// ---------------------------------------------------------------------------------------------
// The gate
// ---------------------------------------------------------------------------------------------

/**
 * Whether this run refreshes dev. Off and held end green (the page's press just isn't picked up,
 * and it says so after a while); a run from another branch, or with an input that isn't a row id,
 * ends red.
 *
 * @param {{ switchValue?: string, hold?: string, ref: string, run?: string }} input
 */
export function decideRefresh({ switchValue, hold, ref, run }) {
  if (switchValue !== 'on') {
    return {
      go: false,
      fail: false,
      title: 'Off: dev not refreshed',
      lines: [
        `Refreshes are off: the repository variable \`${SWITCH_NAME}\` isn't \`on\`. Nothing on dev changed.`,
      ],
    };
  }
  if ((hold ?? '').trim() !== '') {
    return {
      go: false,
      fail: false,
      title: 'Held: dev not refreshed',
      lines: [
        `Dev is held: the repository variable \`${HOLD_NAME}\` is set, which means a corpus or aerial campaign is running, and a refresh now would replace the tables it is loading. Nothing on dev changed.`,
        `When the campaign ends and \`${HOLD_NAME}\` is deleted, press Refresh on the console again.`,
      ],
    };
  }
  if (ref !== MAIN) {
    return {
      go: false,
      fail: true,
      title: 'Refused: not main',
      lines: [`A refresh runs only from main; this run is on \`${ref}\`.`],
    };
  }
  if (!ROW_ID.test(run ?? '')) {
    return {
      go: false,
      fail: true,
      title: 'Refused: no refresh to run',
      lines: [
        "The `run` input isn't a refresh's row. Start a refresh from the console's Refresh page on dev, which fills it in.",
      ],
    };
  }
  return {
    go: true,
    fail: false,
    title: 'Refreshing dev from production',
    lines: [
      'Production is read first, with its view-only key; dev is changed only once that read is whole.',
    ],
  };
}

// ---------------------------------------------------------------------------------------------
// Keys and environments
// ---------------------------------------------------------------------------------------------

/**
 * Whether `key` (from the variable `name`) is the one `expected` names, by its prefix. Never repeats
 * the key, and names another deployment's prefix only in the form Convex writes it.
 *
 * @returns {{ ok: boolean, why: string }}
 */
export function checkKey(name, key, expected) {
  if (!key) return { ok: false, why: `${name} is empty: the environment has no key` };
  const bar = key.indexOf('|');
  const prefix = bar === -1 ? '' : key.slice(0, bar);
  if (prefix === expected && key.length > bar + 1) return { ok: true, why: '' };
  const shown = /^[a-z]+(?::[a-z0-9-]+){1,2}$/.test(prefix)
    ? `a key for ${prefix}`
    : 'not a deploy key';
  return { ok: false, why: `${name} is ${shown}, not ${expected}'s` };
}

/** `env` without any key or deployment a child could act on. */
function withoutKeys(env) {
  const out = { ...env };
  for (const name of KEY_NAMES) delete out[name];
  return out;
}

/** A child that acts on dev: dev's deploy key, and nothing that could name another deployment. */
export function devChildEnv(env) {
  return { ...withoutKeys(env), CONVEX_DEPLOY_KEY: env.CONVEX_DEPLOY_KEY ?? '', CI: 'true' };
}

/**
 * A child of `scripts/deployment-data` that reads a deployment over HTTP. It takes its key from
 * `REFRESH_SOURCE_KEY` only (dev's, to count dev; production's read key, to read production) and is
 * given no deploy key under the CLI's name.
 */
export function readerChildEnv(env, key) {
  return { ...withoutKeys(env), REFRESH_SOURCE_KEY: key, CI: 'true' };
}

// ---------------------------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------------------------

/**
 * Runs a command. Every line of its output goes to the private log; a line `show` returns goes to
 * the public log too (`show` answers `null` to keep a line private). Answers its exit code, its
 * stdout and its stderr (in memory only: the import's outcome is read from the CLI's words there).
 *
 * @param {string} cmd
 * @param {string[]} args
 * @param {{ cwd: string, env: Record<string, string | undefined>, privateLog: string, show?: (line: string) => string | null }} options
 * @returns {Promise<{ code: number, stdout: string, stderr: string }>}
 */
export function runCommand(cmd, args, { cwd, env, privateLog, show }) {
  return new Promise((done) => {
    const kept = { stdout: '', stderr: '' };
    const child = spawn(cmd, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    const pipe = (stream, name) => {
      const split = lineSplitter((text) => {
        appendFileSync(privateLog, `${text}\n`, { mode: 0o600 });
        const out = show ? show(text) : null;
        if (out !== null) console.log(out);
      });
      stream.setEncoding('utf8');
      stream.on('data', (chunk) => {
        kept[name] += chunk;
        split.push(chunk);
      });
      stream.on('end', () => split.flush());
    };
    pipe(child.stdout, 'stdout');
    pipe(child.stderr, 'stderr');
    child.on('error', () => done({ code: 1, ...kept }));
    child.on('close', (status) => done({ code: status ?? 1, ...kept }));
  });
}

/**
 * Lines of `scripts/deployment-data`, which prints counts and table names only, through the redactor:
 * pnpm's own header among them, which repeats the command's arguments (`--staff` and its ids).
 */
function shownThrough(redactor) {
  return (line) => redactor.line(line);
}

/**
 * The refresh report's closing lines (`scripts/deployment-data`'s `formatRefresh`): what the copy
 * left on production and what it adjusted or cleaned, by table and field, each with its count. The
 * run's summary carries them; a line with anything but names and numbers is kept off it.
 */
export function refreshReportLine(line) {
  const m =
    /^(people's drawings left off dev: \d+ \(their bays \d+\); staff named: \d+|(?:library|Corpus queue) counts adjusted for the dropped (?:drawings|tasks): \d+|(?:dropped for naming|cleaned of) a dropped row: [A-Za-z0-9_.]+: \d+)$/.exec(
      line.trim(),
    );
  return m ? m[1] : null;
}

/** The seed's two count lines (what a clear removed, what an apply filed), and nothing else it says. */
export function seedCountLine(line) {
  const m = /^\[seed-inbox\] ((?:removed: |filed \d+ · failed \d+).*)$/.exec(line);
  if (!m) return null;
  // A tally is table names and numbers; anything else in it stays private.
  return /^[A-Za-z0-9 ·,:()_-]*$/.test(m[1]) ? `Inbox seed: ${m[1]}` : null;
}

/** `convex import`'s closing count, the one line of it shown. */
export function importedCount(line) {
  const m = /Added ([0-9]+) documents/.exec(line);
  return m ? `Imported ${m[1]} documents into dev.` : null;
}

/** The arguments of every call to the Convex CLI a refresh makes, in one place. */
export const CONVEX = {
  run: (fn, args) => ['exec', 'convex', 'run', fn, JSON.stringify(args)],
  // `--replace` empties and refills only the tables in the ZIP. Never `--replace-all`, which would
  // empty every other table on dev — its people's content among them. `-y` confirms the replace,
  // which a job can't answer; it also starts a second import beside one already running, which is
  // why the steps ask dev for a running import first (`imports`).
  importZip: (zip) => ['exec', 'convex', 'import', '--replace', '-y', zip],
};

/** The rebuilds after a refresh, in order (B07 §2.2, §3.4's third step). */
export const REBUILDS = [
  {
    what: 'the map cells and prominence',
    cmd: ['--filter', '@skating/etl', 'backfill-cells'],
    cwd: 'root',
  },
  { what: 'the Bodies library', cmd: CONVEX.run('bodyLibrary:backfillAll', {}), cwd: 'convex' },
  { what: 'the library’s drift', cmd: CONVEX.run('bodyLibrary:repairDrift', {}), cwd: 'convex' },
  {
    what: 'the body summaries',
    cmd: CONVEX.run('waterBodies:sweepAllBodySummaries', {}),
    cwd: 'convex',
  },
  { what: 'the Corpus tasks', cmd: CONVEX.run('corpusTaskJobs:repair', {}), cwd: 'convex' },
];

/** The deployment-data command line, from the repository root. */
const dataCommand = (command, ...args) => [
  '--filter',
  '@skating/deployment-data',
  command,
  '--',
  ...args,
];

/**
 * Tables whose count on dev after the import isn't what the ZIP wrote: `[table, after, wrote]`.
 *
 * @param {Record<string, number>} after
 * @param {Record<string, number>} wrote
 */
export function countMismatches(after, wrote) {
  const out = [];
  for (const [table, rows] of Object.entries(wrote)) {
    if (after[table] !== rows) out.push([table, after[table] ?? null, rows]);
  }
  return out;
}

/**
 * Dev's reading of the counts (`devRefresh:counts` with the count after), or `null` for an answer
 * that isn't one: every list must be table names.
 *
 * @returns {{ devJobs: string[], unexplained: string[], emptied: string[] } | null}
 */
export function readReview(answer) {
  const names = (list) =>
    Array.isArray(list) && list.every((t) => typeof t === 'string' && /^[A-Za-z0-9_]+$/.test(t));
  if (!answer || !names(answer.devJobs) || !names(answer.unexplained) || !names(answer.emptied)) {
    return null;
  }
  return { devJobs: answer.devJobs, unexplained: answer.unexplained, emptied: answer.emptied };
}

/**
 * How the run closes: succeeded only when `begin` picked it up and the job succeeded; canceled when
 * GitHub says so (a person's cancel, and perhaps a run out of time: GitHub's word may be the same
 * for both); failed otherwise, a start that went wrong after `begin` wrote among them.
 *
 * @param {string | undefined} go `begin`'s answer
 * @param {string | undefined} jobStatus `job.status`
 * @returns {'succeeded' | 'failed' | 'canceled'}
 */
export function closingOutcome(go, jobStatus) {
  if (jobStatus === 'cancelled') return 'canceled';
  return go === 'true' && jobStatus === 'success' ? 'succeeded' : 'failed';
}

/** The summary's words for each close: true of a canceled job and one out of time alike. */
export const OUTCOME_WORDS = {
  succeeded: 'succeeded',
  failed: 'failed',
  canceled: 'canceled or out of time',
};

/** `imports`' one line: how many snapshot imports dev lists in progress. */
const IMPORTS_LINE = /^imports in progress: ([0-9]+)$/;

/**
 * What `imports` answered: `0` for none, the number when it listed some, or `null` when it couldn't
 * tell (it stopped, or said nothing this reads).
 *
 * @param {number} code its exit code (pnpm turns any failure into 1, so the line decides)
 * @param {string[]} lines what it printed
 * @returns {number | null}
 */
export function importsRunning(code, lines) {
  const said = lines.map((l) => IMPORTS_LINE.exec(l.trim())).find((m) => m !== null);
  const n = said ? Number(said[1]) : null;
  if (n !== null && n > 0) return n;
  return code === 0 && n === 0 ? 0 : null;
}

/**
 * The stop when dev may be running an import already, before this run starts one: `running` imports
 * listed, or `null` when that couldn't be told. `left` says what this run has done to dev so far.
 *
 * @param {number | null} running
 * @param {string} left
 * @param {string} dashboard where the dashboard lists imports (the import rule's words)
 */
export function importRunningStop(running, left, dashboard) {
  if (running === null) {
    return {
      title: 'Stopped: whether an import is running on dev couldn’t be told',
      lines: [
        `Dev's list of imports couldn't be read, so this refresh doesn't start one. ${left} Before pressing Refresh again, check that none is in progress on dev (${dashboard}).`,
      ],
    };
  }
  return {
    title: 'Stopped: an import is still running on dev',
    lines: [
      `Dev lists ${running === 1 ? 'a snapshot import' : `${running} snapshot imports`} still in progress, from an earlier refresh or one run by hand, so this refresh doesn't start another. ${left} Wait for it to finish on dev (${dashboard}), and don't press Refresh again until it has.`,
    ],
  };
}

/**
 * The stop after `convex import` failed, by how it ended (the seed tools' rule, `importOutcome`):
 * dev's refreshed tables are "as they were" only once the import is known to have ended.
 *
 * @param {'running' | 'another' | 'ended' | 'unknown'} outcome
 * @param {number} code
 * @param {string} dashboard where the dashboard lists imports (the import rule's words)
 */
export function importFailedStop(outcome, code, dashboard) {
  const exited = `\`convex import\` exited ${code}.`;
  const wait = `Wait for it to finish on dev (${dashboard}), and don't press Refresh again until it has.`;
  const said = {
    ended: {
      title: 'Stopped: the import failed',
      line: "It ended without writing anything: Convex applies an import whole or not at all, so dev's refreshed tables are as they were.",
    },
    running: {
      title: 'Stopped: the import is still running on dev',
      line: `The command stopped waiting, but the import goes on, and dev's refreshed tables change when it ends. ${wait}`,
    },
    another: {
      title: 'Stopped: another import is running on dev',
      line: `This refresh's import wasn't started: another one was already running on dev, and may still be. ${wait}`,
    },
    unknown: {
      title: 'Stopped: the import may still be running on dev',
      line: `Its output doesn't say whether the import ended, so it may still be running on dev, and dev's refreshed tables may change when it does. ${wait}`,
    },
  }[outcome];
  return { title: said.title, lines: [`${exited} ${said.line} ${PRIVATE_NOTE}`] };
}

// ---------------------------------------------------------------------------------------------
// The steps
// ---------------------------------------------------------------------------------------------

/** Append markdown to the run summary and the same text to the log. */
function summaryWriter(env) {
  return (...lines) => {
    console.log(lines.join('\n'));
    if (env.GITHUB_STEP_SUMMARY)
      appendFileSync(env.GITHUB_STEP_SUMMARY, `${lines.join('\n\n')}\n\n`);
  };
}

function setOutputs(env, outputs) {
  const text = Object.entries(outputs)
    .map(([k, v]) => `${k}=${v}\n`)
    .join('');
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, text);
}

/** A step stopped: the summary's heading and lines, and exit 1. */
class Stopped extends Error {
  constructor(title, lines) {
    super(title);
    this.title = title;
    this.lines = lines;
  }
}

/** The folder of this run's files, on the runner only. */
export function workDir(env) {
  const base = env.RUNNER_TEMP || tmpdir();
  const inside = resolve(base) === REPO_ROOT || resolve(base).startsWith(`${REPO_ROOT}/`);
  if (!isAbsolute(base) || inside) {
    throw new Stopped('Refused: no temporary folder outside the repository', [
      "The runner's temporary folder must be an absolute path outside the checkout; the ZIP goes there and nowhere else.",
    ]);
  }
  const dir = join(base, 'refresh');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

/** The deployment that answered a step is dev, by its own address; else the step stops. */
export function confirmDev(answer) {
  const host = typeof answer?.host === 'string' ? answer.host : '';
  if (host !== DEV.host) {
    throw new Stopped('Refused: the deployment that answered isn’t dev', [
      `It answered from ${host === '' ? 'no address' : `\`${host}\``}, not \`${DEV.host}\`. Nothing more was written.`,
    ]);
  }
}

const PRIVATE_NOTE =
  'Its output is kept off this public log; to see it, run that command by hand against dev (docs/deployment-and-release.md, *Refreshing dev from production*).';

/**
 * The steps' shared tools: running a command with the right key, a `convex run` on dev, and the
 * row's step.
 */
function tools(env, deps) {
  const exec = deps.exec ?? runCommand;
  const dir = workDir(env);
  const privateLog = join(dir, 'private.log');
  const devEnv = devChildEnv(env);

  /** Nothing but the key picks the deployment: the deploy's own rule, refused here before any call. */
  const requireNoChooser = () => {
    const why = chooserRefusal(env, (deps.envFiles ?? envFilesFound)());
    if (why !== null) {
      throw new Stopped('Refused: something else could pick the deployment', [
        `${why}. Nothing ran.`,
      ]);
    }
  };

  const requireDevKey = () => {
    const check = checkKey('CONVEX_DEPLOY_KEY', env.CONVEX_DEPLOY_KEY, DEV.key);
    if (!check.ok) {
      throw new Stopped('Refused: not dev’s key', [`${check.why}. Nothing on dev changed here.`]);
    }
    if (env.REFRESH_SOURCE_KEY) {
      throw new Stopped('Refused: two keys in one step', [
        "This step holds production's read key beside dev's; only the read step may hold it.",
      ]);
    }
    requireNoChooser();
  };

  /** `convex run` on dev; answers the function's return value. */
  const convexRun = async (fn, args) => {
    const { code, stdout } = await exec('pnpm', CONVEX.run(fn, args), {
      cwd: CONVEX_ROOT,
      env: devEnv,
      privateLog,
    });
    if (code !== 0) {
      throw new Stopped(`Stopped: \`${fn}\` failed on dev`, [`It exited ${code}. ${PRIVATE_NOTE}`]);
    }
    const text = stdout.trim();
    try {
      return text === '' ? null : JSON.parse(text);
    } catch {
      throw new Stopped(`Stopped: \`${fn}\` answered something unreadable`, [PRIVATE_NOTE]);
    }
  };

  /**
   * Values no `data` line may carry to the public log, and so to the summary: the staff ids, once
   * the read step has them (`withhold`).
   */
  const withheld = [];
  /**
   * Keeps each id off the public log twice over: GitHub masks it from here on, in every line of the
   * step (it masks a secret only as stored, so `a, b` stored leaves `a,b` and each id bare), and the
   * redactor blanks it in every `data` line, the summary's source, which no mask reaches.
   */
  const withhold = (ids) => {
    for (const id of ids) {
      console.log(`::add-mask::${id}`);
      withheld.push(id);
    }
  };
  /** The refresh report's closing lines, as the last `data` call printed them (`refreshReportLine`). */
  const reported = [];
  /** Every line the last `data` call printed, as it printed them (kept in memory only). */
  const printed = [];
  /** A deployment-data command, its count lines shown. */
  const data = async (childEnv, secret, command, ...args) => {
    const redactor = makeRedactor(secret, withheld);
    const shown = shownThrough(redactor);
    reported.length = 0;
    printed.length = 0;
    const { code } = await exec('pnpm', dataCommand(command, ...args), {
      cwd: REPO_ROOT,
      env: childEnv,
      privateLog,
      show: (line) => {
        printed.push(line);
        const out = shown(line);
        const said = out === null ? null : refreshReportLine(out);
        if (said !== null) reported.push(said);
        return out;
      },
    });
    const notice = redactor.end();
    if (notice) console.log(notice);
    return code;
  };

  const readJson = (file) => JSON.parse(readFileSync(join(dir, file), 'utf8'));

  /**
   * Stops the step unless dev answers that no snapshot import is running there (`imports`, with dev's
   * key under the reader's name). `left` says what this run has done to dev so far.
   */
  const requireNoImport = async (left) => {
    const code = await data(
      readerChildEnv(env, env.CONVEX_DEPLOY_KEY ?? ''),
      env.CONVEX_DEPLOY_KEY,
      'imports',
      '--url',
      DEV.url,
    );
    const running = importsRunning(code, printed);
    if (running !== 0) {
      const { IMPORTS_ON_THE_DASHBOARD } = await importRule();
      const stop = importRunningStop(running, left, IMPORTS_ON_THE_DASHBOARD);
      throw new Stopped(stop.title, stop.lines);
    }
  };

  /**
   * The key is dev's, nothing else picks the deployment, and the deployment that answers is dev by
   * its own address: every dev step starts here, before it writes anything.
   */
  const requireDev = async () => {
    requireDevKey();
    confirmDev(await convexRun('devRefresh:answering', {}));
  };

  /** Moves the row to `step`, and confirms the deployment that took it is dev before going on. */
  const stepTo = async (step) => {
    confirmDev(await convexRun('devRefresh:step', { run: env.RUN ?? '', step }));
  };

  return {
    exec,
    dir,
    privateLog,
    devEnv,
    requireDev,
    requireNoChooser,
    convexRun,
    stepTo,
    data,
    withhold,
    reported,
    readJson,
    requireNoImport,
  };
}

/**
 * Run a step with the process's environment; answers the exit code. Exported for the test, which
 * drives it with a fake `exec`.
 *
 * @param {string[]} argv
 * @param {Record<string, string | undefined>} env
 * @param {{ exec?: typeof runCommand }} [deps]
 */
export async function main(argv, env, deps = {}) {
  const [command] = argv;
  const summary = summaryWriter(env);
  const run = env.RUN ?? '';
  try {
    if (command === 'gate') {
      const decision = decideRefresh({
        switchValue: env.SWITCH,
        hold: env.HOLD,
        ref: env.REF ?? '',
        run,
      });
      summary(`## ${decision.title}`, ...decision.lines);
      setOutputs(env, { go: String(decision.go), sha: decision.go ? (env.SHA ?? '') : '' });
      return decision.fail ? 1 : 0;
    }
    const t = tools(env, deps);
    switch (command) {
      case 'begin': {
        await t.requireDev();
        const runUrl = env.GITHUB_RUN_ID
          ? `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}`
          : '';
        const answer = await t.convexRun('devRefresh:begin', { run, githubRunUrl: runUrl });
        confirmDev(answer);
        const go = answer?.go === true;
        setOutputs(env, { go: String(go) });
        if (go) summary('## Picked up', 'The console shows this run from here.');
        else {
          summary(
            '## Nothing to do',
            'Dev answered that this refresh is no longer waiting: a newer press replaced it, or it was closed. Nothing on dev changed.',
          );
        }
        return 0;
      }
      case 'count': {
        await t.requireDev();
        // Before anything else: an import an earlier run left going would overlap this one's.
        await t.requireNoImport('Nothing was started, and nothing on dev changed.');
        const reader = readerChildEnv(env, env.CONVEX_DEPLOY_KEY ?? '');
        const key = env.CONVEX_DEPLOY_KEY;
        const tables = join(t.dir, 'dev-tables.json');
        const before = join(t.dir, 'before.json');
        for (const [cmd, args] of [
          ['tables', ['--url', DEV.url, '--out', tables]],
          ['counts', ['--url', DEV.url, '--out', before]],
        ]) {
          const code = await t.data(reader, key, cmd, ...args);
          if (code !== 0) {
            throw new Stopped('Stopped: dev couldn’t be counted', [
              `\`${cmd}\` exited ${code}. Nothing on dev changed.`,
            ]);
          }
        }
        await t.convexRun('devRefresh:counts', {
          run,
          phase: 'before',
          counts: t.readJson('before.json'),
        });
        await t.stepTo('reading');
        summary('## Dev counted', 'Its table numbers and each refreshed table’s rows, before.');
        return 0;
      }
      case 'read': {
        const check = checkKey('REFRESH_SOURCE_KEY', env.REFRESH_SOURCE_KEY, SOURCE.key);
        if (!check.ok) {
          throw new Stopped('Refused: not production’s read key', [
            `${check.why}. Nothing was read, and nothing on dev changed.`,
          ]);
        }
        if (env.CONVEX_DEPLOY_KEY) {
          throw new Stopped('Refused: a deploy key beside the read key', [
            'The read step holds production’s read key alone; nothing was read.',
          ]);
        }
        t.requireNoChooser();
        const staff = staffArg(env[STAFF_NAME]);
        if (staff === null) {
          throw new Stopped(`Refused: \`${STAFF_NAME}\` isn't a list of profile ids`, [
            `It must be \`none\`, or production staff profile ids separated by commas (its value isn't shown here). Nothing was read, and nothing on dev changed.`,
          ]);
        }
        // Before the child starts: pnpm repeats its arguments, `--staff` and the ids among them.
        t.withhold(staff === 'none' ? [] : staff.split(','));
        const code = await t.data(
          readerChildEnv(env, env.REFRESH_SOURCE_KEY ?? ''),
          env.REFRESH_SOURCE_KEY,
          'refresh',
          '--url',
          SOURCE.url,
          '--target-tables',
          join(t.dir, 'dev-tables.json'),
          '--out',
          join(t.dir, 'refresh.zip'),
          '--counts',
          join(t.dir, 'refresh-counts.json'),
          '--staff',
          staff,
        );
        if (code !== 0) {
          throw new Stopped('Stopped: production couldn’t be read whole', [
            `The read exited ${code}; the lines above say where it stopped. Nothing on dev changed.`,
          ]);
        }
        summary(
          '## Production read',
          'Its refresh set is in the ZIP, on this runner only.',
          staff === 'none'
            ? `No production staff's drawings come to dev (\`${STAFF_NAME}\` is unset or \`none\`).`
            : `Drawings by ${staff.split(',').length} production staff come to dev (\`${STAFF_NAME}\`).`,
          ...(t.reported.length > 0
            ? [
                'What the copy left on production, or cleaned, by count:',
                ...t.reported.map((l) => `- ${l}`),
              ]
            : []),
        );
        return 0;
      }
      case 'clear': {
        await t.requireDev();
        await t.stepTo('clearing');
        let code = 1;
        for (let attempt = 1; attempt <= CLEAR_ATTEMPTS && code !== 0; attempt++) {
          ({ code } = await t.exec(
            'pnpm',
            ['--filter', '@skating/seed-inbox', 'seed', '--clear', '--apply'],
            { cwd: REPO_ROOT, env: t.devEnv, privateLog: t.privateLog, show: seedCountLine },
          ));
        }
        if (code !== 0) {
          throw new Stopped('Stopped: the Inbox seed didn’t clear', [
            `The clear was run ${CLEAR_ATTEMPTS} times and isn't done. Dev's tables are as they were, less what the clear removed. ${PRIVATE_NOTE}`,
          ]);
        }
        summary('## Inbox seed cleared');
        return 0;
      }
      case 'import': {
        await t.requireDev();
        if (!existsSync(join(t.dir, 'refresh.zip'))) {
          throw new Stopped('Stopped: no ZIP to import', ['The read step left none.']);
        }
        await t.stepTo('importing');
        // Again, right before it: with `-y` the CLI would start a second import beside a running one.
        await t.requireNoImport(
          "This refresh's import wasn't started; the Inbox's sample work was cleared and isn't back.",
        );
        const { code, stderr } = await t.exec(
          'pnpm',
          CONVEX.importZip(join(t.dir, 'refresh.zip')),
          {
            cwd: CONVEX_ROOT,
            env: t.devEnv,
            privateLog: t.privateLog,
            show: importedCount,
          },
        );
        if (code !== 0) {
          const { importOutcome, IMPORTS_ON_THE_DASHBOARD } = await importRule();
          const stop = importFailedStop(
            importOutcome(stderr ?? ''),
            code,
            IMPORTS_ON_THE_DASHBOARD,
          );
          throw new Stopped(stop.title, stop.lines);
        }
        const after = join(t.dir, 'after.json');
        const counted = await t.data(
          readerChildEnv(env, env.CONVEX_DEPLOY_KEY ?? ''),
          env.CONVEX_DEPLOY_KEY,
          'counts',
          '--url',
          DEV.url,
          '--out',
          after,
        );
        if (counted !== 0) {
          throw new Stopped('Stopped: dev couldn’t be counted after the import', [
            `\`counts\` exited ${counted}. The import went through.`,
          ]);
        }
        const afterCounts = t.readJson('after.json');
        const wrote = t.readJson('refresh-counts.json');
        await t.convexRun('devRefresh:counts', { run, phase: 'imported', counts: wrote });
        const review = readReview(
          await t.convexRun('devRefresh:counts', { run, phase: 'after', counts: afterCounts }),
        );
        if (review === null) {
          throw new Stopped('Stopped: dev didn’t read the counts', [
            `\`devRefresh:counts\` answered something that isn't its reading. The import went through. ${PRIVATE_NOTE}`,
          ]);
        }
        const differences = new Map(
          countMismatches(afterCounts, wrote).map(([table, after, rows]) => [
            table,
            `${table}: production's copy wrote ${rows}, dev held ${after ?? 'no count'} right after.`,
          ]),
        );
        const said = (tables) =>
          tables.map((table) => differences.get(table) ?? `${table}: not counted.`);
        if (review.emptied.length > 0) {
          throw new Stopped('Stopped: a table production’s copy filled is empty on dev', [
            ...said(review.emptied),
            'No job of dev’s writes these tables, so the import didn’t land as it should. The Inbox seed and the rebuilds didn’t run; another refresh runs the whole of it again.',
          ]);
        }
        const lines = [];
        if (review.devJobs.length > 0) {
          lines.push(
            'Moved since by dev’s own jobs (a queue draining, a cache expiring, a pass writing): each is a table they write.',
            ...said(review.devJobs),
          );
        }
        if (review.unexplained.length > 0) {
          lines.push(
            'Needs a look: no job of dev’s explains these. The refresh goes on, and the run will close as finished but needing a look at them.',
            ...said(review.unexplained),
          );
        }
        summary(
          '## Imported',
          ...(lines.length === 0
            ? ['Every refreshed table holds what production’s copy wrote.']
            : ['Recorded on the run.', ...lines]),
        );
        return 0;
      }
      case 'seed': {
        // Said first, so a step that dies before its end never reads as filed.
        setOutputs(env, { seed: 'failed' });
        await t.requireDev();
        await t.stepTo('seeding');
        const operator = await t.convexRun('devRefresh:seedOperator', { run });
        if (typeof operator?.clerkUserId !== 'string' || operator.clerkUserId === '') {
          setOutputs(env, { seed: 'notRefiled' });
          summary(
            '## Inbox seed not filed again',
            "Whoever started this refresh isn't an active admin on dev, and the seed's moderator acts need one. An admin's refresh files it again, or an admin can run the seed (scripts/seed-inbox).",
          );
          return 0;
        }
        // Masked before it reaches any line: it names a person.
        console.log(`::add-mask::${operator.clerkUserId}`);
        const { code } = await t.exec(
          'pnpm',
          ['--filter', '@skating/seed-inbox', 'seed', '--apply'],
          {
            cwd: REPO_ROOT,
            env: { ...t.devEnv, CONVEX_RUN_AS: operator.clerkUserId },
            privateLog: t.privateLog,
            show: seedCountLine,
          },
        );
        setOutputs(env, { seed: code === 0 ? 'refiled' : 'failed' });
        if (code !== 0) {
          throw new Stopped('Inbox seed not filed whole', [
            `The seed exited ${code}; what it filed stays, and running it again files the rest. ${PRIVATE_NOTE}`,
          ]);
        }
        summary('## Inbox seed filed again');
        return 0;
      }
      case 'rebuild': {
        await t.requireDev();
        await t.stepTo('rebuilding');
        for (const r of REBUILDS) {
          const { code } = await t.exec('pnpm', r.cmd, {
            cwd: r.cwd === 'root' ? REPO_ROOT : CONVEX_ROOT,
            env: t.devEnv,
            privateLog: t.privateLog,
          });
          if (code !== 0) {
            throw new Stopped(`Stopped: rebuilding ${r.what} failed`, [
              `It exited ${code}. Each rebuild is safe to run again. ${PRIVATE_NOTE}`,
            ]);
          }
          console.log(`Rebuilt ${r.what}.`);
        }
        summary(
          '## Rebuilt',
          'The Bodies library keeps rebuilding on its own for about half an hour.',
        );
        return 0;
      }
      case 'finish': {
        // The ZIP and every file of the run go, whatever else happens here.
        try {
          await t.requireDev();
          const outcome = closingOutcome(env.GO, env.JOB_STATUS);
          const seed = ['refiled', 'notRefiled', 'failed'].includes(env.SEED ?? '')
            ? env.SEED
            : undefined;
          const answer = await t.convexRun('devRefresh:finish', {
            run,
            outcome,
            ...(seed !== undefined && { seed }),
          });
          confirmDev(answer);
          if (answer?.closed !== true) {
            summary(
              '## Nothing to close',
              'Dev answered that this refresh isn’t running: it was never picked up here, or it was already closed.',
            );
            return 0;
          }
          const look = readReview({ devJobs: [], emptied: [], unexplained: answer.unexplained });
          if (outcome === 'succeeded' && look !== null && look.unexplained.length > 0) {
            summary(
              '## Closed: finished, needs a look',
              `Dev holds production's copy, but no job of dev's explains how these tables moved after the import: ${look.unexplained.join(', ')}.`,
              'The console’s Refresh page shows each one’s counts before, copied and after.',
            );
            return 0;
          }
          summary(
            `## Closed: ${OUTCOME_WORDS[outcome]}`,
            'The console’s Refresh page shows each table’s count before and after.',
          );
          return 0;
        } finally {
          rmSync(t.dir, { recursive: true, force: true });
        }
      }
      default:
        summary('## Unknown step', `\`${command}\` isn't a step of this script.`);
        return 1;
    }
  } catch (err) {
    if (err instanceof Stopped) summary(`## ${err.title}`, ...err.lines);
    else summary('## Stopped', 'An unexpected error; its text is withheld, as this log is public.');
    return 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2), process.env);
}
