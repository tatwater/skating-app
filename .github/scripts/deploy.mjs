/**
 * **The deploy workflows' steps** (B07 §4, D466): `deploy-production.yml` and `deploy-dev.yml` run
 * this file and nothing else, one subcommand a step:
 *
 * - `gate-production` / `gate-dev` decide whether a run deploys, and which commit. They read only
 *   repository variables, GitHub's API and the target's public `deployment:current`, hold no key,
 *   and write the run summary that says what happened — off, held, superseded or refused — so a run
 *   that deploys nothing still says why.
 * - `backend <target>` refuses while the target's hold is set (it may have been set while the run
 *   waited for approval) and a re-run of itself without its gate (it would keep the gate's old
 *   answer), checks that the deploy key is the target's own, that nothing else could pick the deployment (a chooser
 *   variable, a `.env` or `.env.local`), and that the external packages are linked, measures the
 *   commit again against what the backend runs now, then runs `convex deploy`, passing its output
 *   through a filter: the repository is public, and so are its logs.
 * - `confirm-answered <target> <sha>` is run by `convex deploy --cmd` after the CLI has asked the
 *   deployment for its own address and before it bundles and pushes: it stops the deploy unless
 *   that address is the target's, then records the commit in `convex/lib/deployedCommit.ts` (on
 *   the runner only), so the code that lands carries the commit it came from and
 *   `deployment:current` answers it.
 * - `move-branch <target>` moves the branch Vercel builds the website from (`production`, or dev's
 *   `dev`) to the commit the backend took — forward only, never back — so GitHub holds no Vercel
 *   token.
 *
 * Every function the workflows lean on is exported and tested in `packages/guards`
 * (`deployScript.test.ts`); `deployWorkflows.test.ts` holds the workflows' shape. Plain Node, no
 * dependencies: the gate runs before any install.
 */

import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/**
 * The two targets. `key` is the prefix a deploy key for the target must carry — its type and its
 * deployment, as Convex writes them (`prod:<name>|…`, `dev:<name>|…`) — so a key pasted into the
 * wrong GitHub environment is refused before anything is pushed. The names are public (they are in
 * every Convex URL); the secret is the part after the `|`.
 */
export const TARGETS = {
  production: {
    key: 'prod:diligent-guanaco-965',
    branch: 'production',
    // GitHub's environment, named apart from Vercel's own Production and Preview (names ignore case).
    environment: 'convex-production',
    switchName: 'DEPLOY_PRODUCTION',
    holdName: 'PRODUCTION_DEPLOY_HOLD',
    workflow: 'Deploy production',
  },
  dev: {
    key: 'dev:agile-bee-397',
    branch: 'dev',
    environment: 'convex-dev',
    switchName: 'DEPLOY_DEV',
    websiteSwitchName: 'DEPLOY_DEV_WEBSITE',
    holdName: 'DEV_DEPLOY_HOLD',
    workflow: 'Deploy dev',
  },
};

/** The one check a production commit must have passed: `ci.yml`'s final job. */
export const CI_CHECK = 'CI';
const MAIN = 'refs/heads/main';
const FULL_SHA = /^[0-9a-f]{40}$/;
const short = (sha) => sha.slice(0, 7);

// ---------------------------------------------------------------------------------------------
// GitHub
// ---------------------------------------------------------------------------------------------

/**
 * A caller of GitHub's REST API for one repository, by the run's own token. It answers
 * `{ status, json }`, so a 404 is an answer, not an error; it never puts the token in a message.
 *
 * @param {{ token: string, repo: string, base?: string, fetchImpl?: typeof fetch }} options
 * @returns {(method: string, path: string, body?: unknown) => Promise<{ status: number, json: any }>}
 */
export function githubApi({ token, repo, base = 'https://api.github.com', fetchImpl = fetch }) {
  return async (method, path, body) => {
    const res = await fetchImpl(`${base}/repos/${repo}${path}`, {
      method,
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${token}`,
        'x-github-api-version': '2022-11-28',
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: res.status, json };
  };
}

/** `fail` for an answer that isn't one of `ok`: the method, path and status, nothing else. */
function expectStatus(answer, ok, what) {
  if (!ok.includes(answer.status)) {
    throw new Error(`GitHub answered ${answer.status} to ${what}`);
  }
  return answer.json;
}

/** The commit a branch points at, or `null` when the branch doesn't exist. */
export async function branchTip(api, branch) {
  const answer = await api('GET', `/git/ref/heads/${branch}`);
  if (answer.status === 404) return null;
  return expectStatus(answer, [200], `reading the ${branch} branch`).object.sha;
}

/**
 * Where `head` stands against `base`: `identical`, `ahead` (head contains base and more),
 * `behind` (base contains head and more) or `diverged`.
 */
export async function compare(api, base, head) {
  const answer = await api('GET', `/compare/${base}...${head}`);
  return expectStatus(answer, [200], `comparing ${short(base)} with ${short(head)}`).status;
}

/**
 * Whether `sha` passed CI: the newest finished `CI` check run that GitHub Actions wrote on it
 * succeeded. A run still going is ignored (the nightly may be running on the same commit); a check
 * of that name from any other app is ignored too.
 *
 * @returns {Promise<{ passed: boolean, why: string }>}
 */
export async function ciPassed(api, sha) {
  const answer = await api(
    'GET',
    `/commits/${sha}/check-runs?check_name=${CI_CHECK}&filter=all&per_page=100`,
  );
  const runs = (expectStatus(answer, [200], `reading ${short(sha)}'s checks`).check_runs ?? [])
    .filter((r) => r.name === CI_CHECK && r.app?.slug === 'github-actions')
    .filter((r) => r.status === 'completed' && r.completed_at);
  if (runs.length === 0) return { passed: false, why: `no finished ${CI_CHECK} check` };
  runs.sort((a, b) => Date.parse(b.completed_at) - Date.parse(a.completed_at));
  const newest = runs[0];
  return newest.conclusion === 'success'
    ? { passed: true, why: `${CI_CHECK} passed` }
    : { passed: false, why: `its newest ${CI_CHECK} check ended ${newest.conclusion}` };
}

// ---------------------------------------------------------------------------------------------
// What the backend runs
// ---------------------------------------------------------------------------------------------

/** How long the backend is given to say which commit it runs. */
const READ_TIMEOUT_MS = 20_000;

/**
 * **The commit a deployment's code came from**, as the deployment itself says: its public
 * `deployment:current`, over Convex's HTTP query API (no key; the answer is no secret). The deploy
 * records the commit in the bundle before it pushes (`confirm-answered`), so the record lands with
 * the code. Three ways it can go short of a commit, which the measure treats apart:
 *
 * - `reached: false` — **unreachable**: no answer in time, a network error, a server error (5xx,
 *   or 408/429: try later), or a body that isn't Convex's. Nothing is known about what it runs.
 * - `reached: true, answered: false` — it answered with an error of the function's own (a 4xx: no
 *   `deployment:current` yet, or it failed).
 * - `answered: true, commit: null` — it answered without a commit (pushed by hand, or before it
 *   recorded one).
 *
 * `why` says which, in words a summary can carry (never more than a status and the host's name).
 *
 * @param {string} target
 * @param {typeof fetch} [fetchImpl]
 * @returns {Promise<{ reached: boolean, answered: boolean, commit: string | null, why: string }>}
 */
export async function readDeployedCommit(target, fetchImpl = fetch) {
  const host = targetHost(target);
  const unreachable = (why) => ({ reached: false, answered: false, commit: null, why });
  if (host === '') return unreachable('no deployment by that name');
  let res;
  try {
    res = await fetchImpl(`https://${host}/api/query`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: 'deployment:current', args: {}, format: 'json' }),
      signal: AbortSignal.timeout(READ_TIMEOUT_MS),
    });
  } catch (err) {
    return unreachable(
      err?.name === 'TimeoutError' || err?.name === 'AbortError'
        ? `no answer within ${READ_TIMEOUT_MS / 1000} s`
        : 'a network error',
    );
  }
  if (res.status >= 500 || res.status === 408 || res.status === 429) {
    return unreachable(`it answered ${res.status}`);
  }
  let json;
  try {
    json = await res.json();
  } catch {
    // A 4xx from Convex is JSON too; a page that isn't is something in between, not the backend.
    return unreachable(`it answered ${res.status} with something that isn't Convex's`);
  }
  if (!res.ok || json?.status !== 'success') {
    return {
      reached: true,
      answered: false,
      commit: null,
      why: `its \`deployment:current\` answered with an error (${res.status})`,
    };
  }
  const commit = json.value?.commit;
  return {
    reached: true,
    answered: true,
    commit: typeof commit === 'string' && FULL_SHA.test(commit) ? commit : null,
    why: '',
  };
}

/**
 * **The way out of an emergency**, said wherever a deploy is refused as older: the backend only goes
 * forward, so the fix goes forward too.
 */
export const EMERGENCY = [
  'In an emergency, go forward: revert the bad change on main by a pull request, wait for its CI, then deploy that new commit (it is newer, so this workflow takes it).',
  "A revert of a schema change can fail in its turn: rows written under the new schema since it went out may not fit the old one, and Convex refuses a push whose schema its data doesn't match. Revert to a schema that still accepts them (keep the new field, optional), not to the old one.",
  "The website alone can be rolled back in Vercel (the project's Deployments page, Instant Rollback) without touching the backend.",
  'A `convex deploy` by hand is never the answer: it skips CI, the approval and the commit record, and leaves the next run measuring against code no workflow sent.',
];

/**
 * **Forward only, against what the backend really runs.** The commit the target's backend says it
 * runs; when it answers without one (an error of its own, or no commit recorded), the branch its
 * website is built from, and the summary says which was used. A commit older than that, or off its
 * line, is refused: the backend has no rollback. The same commit again is allowed (a run whose
 * website step failed is finished that way).
 *
 * A backend that can't be reached at all is another matter: the branch can lag behind it (a website
 * step that failed leaves it behind), so measuring against the branch could put older code over
 * newer. While the branch exists that is refused (`unreachable`), to be tried again; with no branch
 * yet, nothing has been deployed from here, and the first deploy goes through.
 *
 * @param {{ target: string, sha: string, api: ReturnType<typeof githubApi>, readCommit: typeof readDeployedCommit }} input
 * @returns {Promise<{ ok: boolean, unreachable?: true, lines: string[] }>}
 */
export async function measureAgainst({ target, sha, api, readCommit }) {
  const t = TARGETS[target];
  const noRollback =
    'The backend has no rollback, so this workflow never deploys an older commit over a newer one.';
  const older = (status) => (status === 'behind' ? 'older' : 'not a descendant of it');
  const held = await readCommit(target);
  if (held.commit) {
    if (held.commit === sha) {
      return {
        ok: true,
        lines: [
          `${target}'s backend already runs \`${short(sha)}\`: it is deployed again (the same code, so nothing changes).`,
        ],
      };
    }
    const against = await compare(api, held.commit, sha);
    if (against === 'behind' || against === 'diverged') {
      return {
        ok: false,
        lines: [
          `${target}'s backend runs \`${short(held.commit)}\`, and \`${short(sha)}\` is ${older(against)}.`,
          noRollback,
          ...EMERGENCY,
        ],
      };
    }
    return {
      ok: true,
      lines: [`${target}'s backend runs \`${short(held.commit)}\`; \`${short(sha)}\` is newer.`],
    };
  }
  const tip = await branchTip(api, t.branch);
  if (!held.reached && tip !== null) {
    return {
      ok: false,
      unreachable: true,
      lines: [
        `${target}'s backend couldn't be reached (${held.why}), so this run can't tell which commit it runs.`,
        `The \`${t.branch}\` branch can lag behind the backend (a website step that failed leaves it behind), so measuring against it instead could put older code over newer. Nothing was deployed.`,
        `Try again in a few minutes: start a new run (Actions → ${t.workflow} → Run workflow).`,
      ],
    };
  }
  const why = !held.reached
    ? `${target}'s backend couldn't be reached (${held.why})`
    : held.answered
      ? `${target}'s backend didn't say which commit it runs (it was pushed by hand, or before it recorded one)`
      : `${target}'s backend answered, but not with a commit: ${held.why}`;
  if (tip === null) {
    return {
      ok: true,
      lines: [
        `${why}, and the \`${t.branch}\` branch doesn't exist yet: nothing to measure against, so this is the first deploy from here.`,
      ],
    };
  }
  if (tip === sha) {
    return {
      ok: true,
      lines: [
        `${why}; measured against the \`${t.branch}\` branch instead, which is already at this commit.`,
      ],
    };
  }
  const against = await compare(api, tip, sha);
  if (against === 'behind' || against === 'diverged') {
    return {
      ok: false,
      lines: [
        `${why}; measured against the \`${t.branch}\` branch instead, which is at \`${short(tip)}\`, and \`${short(sha)}\` is ${older(against)}.`,
        noRollback,
        ...EMERGENCY,
      ],
    };
  }
  return {
    ok: true,
    lines: [
      `${why}; measured against the \`${t.branch}\` branch instead: \`${short(sha)}\` is newer than its \`${short(tip)}\`.`,
    ],
  };
}

/** The committed module a deploy records its commit in; it holds `null` in the repository. */
export const COMMIT_MODULE = 'packages/convex/convex/lib/deployedCommit.ts';
/** The one line the module holds in the repository, and the line a deploy writes in its place. */
export const COMMIT_LINE_NULL = 'export const DEPLOYED_COMMIT: string | null = null;';
export const commitLine = (sha) => `export const DEPLOYED_COMMIT: string | null = '${sha}';`;

/**
 * Records `sha` in the checkout's copy of {@link COMMIT_MODULE}, before the CLI bundles: the one
 * null line becomes the commit, and the file is read back. Refused unless `sha` is a full commit and
 * the module holds its null line exactly once, so a changed module stops the deploy rather than
 * deploying without the record.
 *
 * @returns {{ ok: true } | { ok: false, why: string }}
 */
export function writeDeployedCommit(sha, root = REPO_ROOT) {
  if (!FULL_SHA.test(sha ?? '')) return { ok: false, why: 'no commit to record' };
  const file = join(root, COMMIT_MODULE);
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return { ok: false, why: `${COMMIT_MODULE} is missing` };
  }
  if (text.split(COMMIT_LINE_NULL).length !== 2) {
    return {
      ok: false,
      why: `${COMMIT_MODULE} doesn't hold its one null line, so the commit can't be recorded`,
    };
  }
  writeFileSync(file, text.replace(COMMIT_LINE_NULL, commitLine(sha)));
  return readFileSync(file, 'utf8').includes(commitLine(sha))
    ? { ok: true }
    : { ok: false, why: `${COMMIT_MODULE} didn't read back with the commit` };
}

/**
 * What a re-run of the backend without its gate is told: it keeps the gate's answer from an earlier
 * attempt, which may be out of date, so it never deploys.
 */
export const RERUN_REFUSAL =
  "this attempt runs the backend again without its gate, so it carries the gate's answer from an earlier attempt, which may be out of date. Use **Re-run all jobs**, which runs the gate again, or start a new run (Actions, then the workflow, then **Run workflow**)";

// ---------------------------------------------------------------------------------------------
// The gates
// ---------------------------------------------------------------------------------------------

/**
 * A gate's answer: whether to deploy and which commit, the summary's lines, and whether the run
 * should fail (a person asked for something it won't do) or end green (nothing was asked of it).
 *
 * @typedef {{ go: boolean, sha?: string, website?: boolean, fail: boolean, title: string, lines: string[] }} Decision
 */

/**
 * Dev's gate. A merge to main deploys main's newest commit; a run whose commit main has already
 * moved past deploys nothing (the newer commit's run does it). Off, held and superseded end green,
 * so a merge never leaves a red run on main.
 *
 * @param {{ switchValue?: string, hold?: string, websiteValue?: string, event: string, ref: string, sha: string, mainTip: string | null }} input
 * @returns {Decision}
 */
export function decideDev({ switchValue, hold, websiteValue, event, ref, sha, mainTip }) {
  const t = TARGETS.dev;
  const catchUp = `To catch up, run **${t.workflow}** by hand from main (Actions → ${t.workflow} → Run workflow): it deploys main's newest commit.`;
  if (switchValue !== 'on') {
    return {
      go: false,
      fail: false,
      title: 'Off: nothing deployed',
      lines: [
        `Dev deploys from this workflow are off: the repository variable \`${t.switchName}\` isn't \`on\`.`,
        "Dev's backend changes only when someone deploys it by hand, and Vercel builds the website from main by itself, as before.",
      ],
    };
  }
  if ((hold ?? '').trim() !== '') {
    return {
      go: false,
      fail: false,
      title: 'Held: nothing deployed',
      lines: [
        `Dev deploys are held: the repository variable \`${t.holdName}\` is set, which means a corpus or aerial campaign is running and a deploy now could fail its load batches.`,
        "Dev's backend stays at its last deploy.",
        `When the campaign ends, delete \`${t.holdName}\`. ${catchUp}`,
      ],
    };
  }
  if (ref !== MAIN) {
    return {
      go: false,
      fail: true,
      title: 'Refused: not main',
      lines: [`Dev deploys only from main; this run is on \`${ref}\`.`],
    };
  }
  if (mainTip === null) {
    return {
      go: false,
      fail: true,
      title: 'Refused: main not found',
      lines: ['GitHub answered that main has no commit.'],
    };
  }
  if (event === 'push' && sha !== mainTip) {
    return {
      go: false,
      fail: false,
      title: 'Superseded: nothing deployed',
      lines: [
        `Main has moved on from \`${short(sha)}\` to \`${short(mainTip)}\`; that commit's own run deploys it.`,
      ],
    };
  }
  const website = websiteValue === 'on';
  return {
    go: true,
    sha: mainTip,
    website,
    fail: false,
    title: `Deploying \`${short(mainTip)}\` to dev`,
    lines: [
      `The backend first, then ${website ? `the website, by moving the \`${t.branch}\` branch to this commit once the backend is deployed.` : 'nothing more from here:'}`,
      ...(website
        ? []
        : [
            `the repository variable \`${t.websiteSwitchName}\` isn't \`on\`, so Vercel builds the website from main by itself and it can go live before the backend.`,
          ]),
    ],
  };
}

/**
 * Production's gate. The commit is the one asked for (a full sha) or main's newest; it must be on
 * main, have passed CI, and be no older than what production's backend runs ({@link measureAgainst}:
 * the backend's own word, or the `production` branch when it gives none) — the backend has no
 * rollback, so a rerun of an old run never takes it back. The same commit again is allowed: that
 * is how a run whose website step failed is finished. Held, green, while `PRODUCTION_DEPLOY_HOLD`
 * is set (a campaign running against production, or the cutover).
 *
 * @param {{ switchValue?: string, hold?: string, ref: string, commit?: string, api: ReturnType<typeof githubApi>, readCommit?: typeof readDeployedCommit }} input
 * @returns {Promise<Decision>}
 */
export async function decideProduction({
  switchValue,
  hold,
  ref,
  commit,
  api,
  readCommit = readDeployedCommit,
}) {
  const t = TARGETS.production;
  const refuse = (title, ...lines) => ({ go: false, fail: true, title, lines });
  if (switchValue !== 'on') {
    return {
      go: false,
      fail: false,
      title: 'Off: nothing deployed',
      lines: [
        `Production deploys are off: the repository variable \`${t.switchName}\` isn't \`on\`. Nothing was deployed.`,
      ],
    };
  }
  if ((hold ?? '').trim() !== '') {
    return {
      go: false,
      fail: false,
      title: 'Held: nothing deployed',
      lines: [
        `Production deploys are held: the repository variable \`${t.holdName}\` is set, which means a campaign is running against production (or the cutover is under way) and a deploy now could fail its load batches. Nothing was deployed.`,
        `When it ends, delete \`${t.holdName}\` and start **${t.workflow}** again.`,
      ],
    };
  }
  if (ref !== MAIN)
    return refuse('Refused: not main', `Run this workflow from main, not \`${ref}\`.`);
  const asked = (commit ?? '').trim().toLowerCase();
  if (asked !== '' && !FULL_SHA.test(asked)) {
    return refuse(
      'Refused: not a commit',
      "Give the commit as its full 40-character sha, or leave it empty for main's newest.",
    );
  }
  const mainTip = await branchTip(api, 'main');
  if (mainTip === null)
    return refuse('Refused: main not found', 'GitHub answered that main has no commit.');
  const sha = asked === '' ? mainTip : asked;

  const onMain = await compare(api, sha, mainTip);
  if (onMain !== 'identical' && onMain !== 'ahead') {
    return refuse('Refused: not on main', `\`${short(sha)}\` isn't a commit on main.`);
  }
  const ci = await ciPassed(api, sha);
  if (!ci.passed) {
    return refuse('Refused: CI', `\`${short(sha)}\` hasn't passed CI: ${ci.why}.`);
  }
  const measured = await measureAgainst({ target: 'production', sha, api, readCommit });
  if (!measured.ok) {
    return refuse(
      measured.unreachable ? 'Refused: production unreachable' : 'Refused: older than production',
      ...measured.lines,
    );
  }
  return {
    go: true,
    sha,
    fail: false,
    title: `Deploying \`${short(sha)}\` to production`,
    lines: [
      `\`${short(sha)}\` is on main and ${ci.why}.`,
      ...measured.lines,
      `The backend waits for approval in the \`${t.environment}\` environment, then deploys; the website follows only if it succeeded, by moving the \`${t.branch}\` branch forward.`,
    ],
  };
}

/**
 * Dev's gate, its last word: a decision to deploy is measured against what dev's backend runs
 * ({@link measureAgainst}), and refused, red, if main's newest is behind it or off its line (main
 * rewritten). Any other decision passes through unread.
 *
 * @param {Decision} decision
 * @param {{ api: ReturnType<typeof githubApi>, readCommit: typeof readDeployedCommit }} deps
 * @returns {Promise<Decision>}
 */
export async function measureDev(decision, { api, readCommit }) {
  if (!decision.go || !decision.sha) return decision;
  const measured = await measureAgainst({ target: 'dev', sha: decision.sha, api, readCommit });
  if (!measured.ok) {
    return {
      go: false,
      fail: true,
      title: measured.unreachable
        ? "Refused: dev's backend unreachable"
        : "Refused: older than dev's backend",
      lines: measured.lines,
    };
  }
  return { ...decision, lines: [...decision.lines, ...measured.lines] };
}

// ---------------------------------------------------------------------------------------------
// The backend
// ---------------------------------------------------------------------------------------------

/**
 * Whether `key` is a deploy key for `expected` (`<type>:<deployment>`). The answer's `why` names
 * the key's own prefix only when it has the shape of one, never any of the secret.
 *
 * @returns {{ ok: boolean, why: string }}
 */
export function checkDeployKey(key, expected) {
  if (!key) return { ok: false, why: 'CONVEX_DEPLOY_KEY is empty: the environment has no key' };
  const bar = key.indexOf('|');
  const prefix = bar === -1 ? '' : key.slice(0, bar);
  if (prefix === expected && key.length > bar + 1) {
    return { ok: true, why: `the key is ${expected}'s` };
  }
  const shown = /^[a-z]+(?::[a-z0-9-]+){1,2}$/.test(prefix)
    ? `a key for ${prefix}`
    : 'not a deploy key';
  return { ok: false, why: `CONVEX_DEPLOY_KEY is ${shown}, not ${expected}'s` };
}

const DOCUMENT_LINE = /^\s*(?:Object|Document|Value|Validator)\s*:/;
const SCHEMA_FAILURE = /schema validation failed|does not match the schema|failed to validate/i;
const TABLE = /in table "([A-Za-z0-9_]+)"/;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const ANY_KEY = /\b((?:prod|dev|preview|project)(?::[A-Za-z0-9_-]+){1,2})\|[A-Za-z0-9+/=_.-]+/g;

/**
 * A filter for `convex deploy`'s output, a line at a time. The CLI prints no data on success, but
 * a schema validation failure quotes the offending document — a person's row, in a public log. From
 * the first sign of one, every line is withheld except the tables named; a line that opens a
 * document dump is withheld anywhere; an email address or anything shaped like a deploy key is
 * blanked on every line. `end()` says how much was withheld and where to look instead.
 *
 * @param {string | undefined} secret the deploy key itself, blanked if it ever appears
 * @param {readonly string[]} [others] other values blanked the same way on every line (a refresh's
 *   staff profile ids): GitHub masks a secret only as it is stored, never a value cut from it
 */
export function makeRedactor(secret, others = []) {
  let withholding = false;
  let withheld = 0;
  const tables = new Set();
  // Longest first, so a value inside another never leaves the longer one's rest behind.
  const blanked = [secret, ...others]
    .filter((v) => typeof v === 'string' && v !== '')
    .sort((a, b) => b.length - a.length);
  const scrub = (text) => {
    let out = text;
    for (const value of blanked) out = out.split(value).join('***');
    return out.replace(ANY_KEY, '$1|***').replace(EMAIL, '[email withheld]');
  };
  return {
    /** @param {string} text @returns {string | null} */
    line(text) {
      if (!withholding && SCHEMA_FAILURE.test(text)) withholding = true;
      if (withholding) {
        withheld++;
        const table = TABLE.exec(text)?.[1];
        if (table && !tables.has(table)) {
          tables.add(table);
          return `A document in table "${table}" doesn't match the schema (its values are withheld).`;
        }
        return null;
      }
      if (DOCUMENT_LINE.test(text)) {
        withheld++;
        return null;
      }
      return scrub(text);
    },
    /** @returns {string | null} */
    end() {
      if (withheld === 0) return null;
      return `${withheld} line${withheld === 1 ? '' : 's'} of the CLI's output withheld: they can quote stored documents, and this log is public. Find the document on the deployment's dashboard (Data, then the table named above).`;
    },
  };
}

/** Feed a stream's chunks to `onLine` a whole line at a time; `flush()` hands over the rest. */
export function lineSplitter(onLine) {
  let partial = '';
  return {
    push(chunk) {
      const text = partial + chunk;
      const parts = text.split(/\r?\n/);
      partial = parts.pop() ?? '';
      for (const part of parts) onLine(part);
    },
    flush() {
      if (partial !== '') onLine(partial);
      partial = '';
    },
  };
}

/**
 * **What else picks a deployment.** Besides its key, the Convex CLI takes its deployment from
 * `CONVEX_DEPLOYMENT`, `CONVEX_DEPLOYMENT_TOKEN`, the self-hosted pair, and a `.env` or `.env.local`
 * in the folder it runs from. A deploy or refresh job holds none of them; each is refused before
 * anything is written.
 */
export const DEPLOYMENT_CHOOSERS = [
  'CONVEX_DEPLOYMENT',
  'CONVEX_DEPLOYMENT_TOKEN',
  'CONVEX_SELF_HOSTED_URL',
  'CONVEX_SELF_HOSTED_ADMIN_KEY',
];

/** The `.env` and `.env.local` present in the repository's root and `packages/convex`, by path. */
export function envFilesFound(root = REPO_ROOT) {
  return ['packages/convex', '.']
    .flatMap((dir) => ['.env', '.env.local'].map((f) => (dir === '.' ? f : `${dir}/${f}`)))
    .filter((f) => existsSync(join(root, f)));
}

/**
 * Why the CLI could pick a deployment other than its key's, or `null`: a chooser variable set, or
 * an env file present. Names only, never a value.
 *
 * @param {Record<string, string | undefined>} env
 * @param {string[]} files
 */
export function chooserRefusal(env, files) {
  const set = DEPLOYMENT_CHOOSERS.filter((name) => env[name]);
  if (set.length > 0) {
    return `${set.join(', ')} ${set.length === 1 ? 'is' : 'are'} set, so the CLI could pick a deployment other than the key's`;
  }
  if (files.length > 0) {
    return `${files.join(', ')} ${files.length === 1 ? 'is' : 'are'} in the checkout, so the CLI could pick a deployment other than the key's`;
  }
  return null;
}

/** The host a target's deployment answers from: its name on Convex's cloud. */
export function targetHost(target) {
  const t = TARGETS[target];
  return t ? `${t.key.split(':')[1]}.convex.cloud` : '';
}

/** The variable `convex deploy --cmd` fills with the address of the deployment that answered. */
export const ANSWERED_URL = 'DEPLOY_ANSWERED_URL';

/**
 * **Which deployment answered**, run by `convex deploy --cmd` after the CLI has asked the deployment
 * for its own address and before it pushes anything: the deploy stops unless that is the target's.
 *
 * @returns {{ ok: true } | { ok: false, why: string }}
 */
export function confirmAnswered(target, url) {
  const expected = targetHost(target);
  let host = '';
  try {
    host = new URL(url ?? '').host;
  } catch {}
  if (expected !== '' && host === expected) return { ok: true };
  return {
    ok: false,
    why: `the deployment that answered is ${host === '' ? 'unnamed' : `\`${host}\``}, not ${target}'s \`${expected}\``,
  };
}

/**
 * The checks before a push, in order, and the CLI's arguments. Pure, so the test can hold the
 * order: nothing reaches `convex deploy` while the target's hold is set, on a re-run of the backend
 * without its gate, or until the key is the target's and the links are there.
 *
 * The hold is read again here because the gate's reading can be old: production's backend waits
 * for an approval, and a campaign can start in between. It's the second line, not the first:
 * GitHub doesn't document whether a job reads a variable's value when it starts or when its run
 * was queued, so `docs/deploy-settings.md` 2.4 has a hold set mid-run stopped by hand as well. The attempt is the run's, set beside the
 * gate's (`gateAttempt`, its output): **Re-run all jobs** runs the gate again, so the two agree and
 * the deploy goes on; **Re-run failed jobs** keeps a gate that passed, so they don't, and it's
 * refused.
 *
 * @returns {{ ok: true, args: string[] } | { ok: false, why: string }}
 */
export function planBackend({
  target,
  hold,
  attempt,
  gateAttempt,
  key,
  missing,
  env,
  envFiles,
  sha,
  runUrl,
  largeIndexOk,
}) {
  const t = TARGETS[target];
  if (!t) return { ok: false, why: `no target "${target}"` };
  if ((hold ?? '').trim() !== '') {
    return {
      ok: false,
      why: `the repository variable \`${t.holdName}\` is set, so ${target} deploys are held (a campaign is running${target === 'production' ? ' against production, or the cutover is under way' : ''}); it was set after this run's gate passed, so the website won't move either. When it ends, delete \`${t.holdName}\` and start a new run (Actions → ${t.workflow} → Run workflow)`,
    };
  }
  // A backend run again without its gate carries the gate's answer from an earlier attempt.
  if ((attempt || '1') !== (gateAttempt || '1')) {
    return { ok: false, why: RERUN_REFUSAL };
  }
  const keyCheck = checkDeployKey(key, t.key);
  if (!keyCheck.ok) return { ok: false, why: keyCheck.why };
  const chooser = chooserRefusal(env, envFiles);
  if (chooser !== null) return { ok: false, why: chooser };
  if (missing.length > 0) {
    return {
      ok: false,
      why: `not linked where the Convex CLI looks, so it would bundle them without their files: ${missing.join(', ')} (packages/convex's postinstall didn't run or failed)`,
    };
  }
  if (!sha || !FULL_SHA.test(sha)) return { ok: false, why: 'no commit to name in the deploy' };
  const args = [
    'exec',
    'convex',
    'deploy',
    '--message',
    `${sha} from GitHub Actions${runUrl ? ` (${runUrl})` : ''}`,
    // Before the bundle and the push: the CLI asks the deployment its address, and this stops it
    // unless it's the target's, then records the commit in the code about to be bundled.
    '--cmd',
    `node ${JSON.stringify(join(REPO_ROOT, '.github/scripts/deploy.mjs'))} confirm-answered ${target} ${sha}`,
    '--cmd-url-env-var-name',
    ANSWERED_URL,
  ];
  if (largeIndexOk) args.push('--skip-large-indexes-check');
  return { ok: true, args };
}

async function runBackend(target, env, summary, deps) {
  const envFiles = deps.envFiles ?? envFilesFound;
  const t = TARGETS[target];
  const convexRoot = join(REPO_ROOT, 'packages/convex');
  const { missingExternalPackages } = await import(
    pathToFileURL(join(convexRoot, 'scripts/link-external-packages.mjs')).href
  );
  const runUrl = env.GITHUB_RUN_ID
    ? `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}`
    : '';
  const plan = planBackend({
    target,
    hold: env.HOLD,
    attempt: env.GITHUB_RUN_ATTEMPT,
    gateAttempt: env.GATE_ATTEMPT,
    key: env.CONVEX_DEPLOY_KEY,
    missing: missingExternalPackages(convexRoot),
    env,
    envFiles: envFiles(),
    sha: env.SHA,
    runUrl,
    largeIndexOk: env.LARGE_INDEX_OK === 'true',
  });
  if (!plan.ok) {
    summary(`## Backend not deployed`, `Refused before anything was pushed: ${plan.why}.`);
    return 1;
  }
  // Measured again here: the gate's answer may be old (production waits for an approval), and a
  // deploy may have landed since.
  const measured = await measureAgainst({
    target,
    sha: env.SHA ?? '',
    api: deps.api,
    readCommit: deps.readCommit ?? readDeployedCommit,
  });
  if (!measured.ok) {
    summary(`## Backend not deployed`, 'Refused before anything was pushed.', ...measured.lines);
    return 1;
  }
  console.log(measured.lines.join('\n'));
  console.log(`Deploying ${short(env.SHA)} to ${t.key.split(':')[1]} (${target}).`);
  const redactor = makeRedactor(env.CONVEX_DEPLOY_KEY);
  const code = await new Promise((done) => {
    // The CLI gets the key, never the run's GitHub token.
    const { GH_TOKEN: _token, ...childEnv } = env;
    const child = spawn('pnpm', plan.args, {
      cwd: convexRoot,
      env: { ...childEnv, CI: 'true' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const pipe = (stream, write) => {
      const split = lineSplitter((text) => {
        const out = redactor.line(text);
        if (out !== null) write(`${out}\n`);
      });
      stream.setEncoding('utf8');
      stream.on('data', (chunk) => split.push(chunk));
      stream.on('end', () => split.flush());
    };
    pipe(child.stdout, (s) => process.stdout.write(s));
    pipe(child.stderr, (s) => process.stderr.write(s));
    child.on('error', () => done(1));
    child.on('close', (status) => done(status ?? 1));
  });
  const notice = redactor.end();
  if (notice) console.log(notice);
  if (code === 0) {
    summary(
      `## Backend deployed`,
      `\`${short(env.SHA)}\` is live on ${target}'s Convex deployment.`,
    );
  } else {
    summary(
      `## Backend deploy failed`,
      `\`convex deploy\` exited ${code}. Convex applies a push only when it completes, so the backend should still be on its previous code; the website wasn't moved. The log above says why${notice ? ' (part of it withheld)' : ''}.`,
      `Once the cause is fixed, use **Re-run all jobs** on this run, which checks the commit again, or start a new run (Actions → ${t.workflow} → Run workflow). **Re-run failed jobs** is refused here: it would keep the gate's old answer.`,
    );
  }
  return code;
}

// ---------------------------------------------------------------------------------------------
// The website
// ---------------------------------------------------------------------------------------------

/** The answers to a branch write that mean GitHub refused this token, not that it failed. */
const REFUSED_WRITE = [403, 422];

/**
 * Move `branch` to `sha`, forward only: create it if it doesn't exist, leave it if it's there, and
 * refuse if it is at a newer or unrelated commit (someone moved it; a person decides). A write
 * GitHub refuses this run's token (403, 422) answers `byHand`, the form of the command a person runs
 * instead; any other failure is GitHub's own, and running the job again is the way on.
 *
 * @returns {Promise<{ ok: boolean, lines: string[], byHand?: 'create' | 'move' }>}
 */
export async function moveBranch(api, branch, sha) {
  const tip = await branchTip(api, branch);
  if (tip === null) {
    const created = await api('POST', '/git/refs', { ref: `refs/heads/${branch}`, sha });
    if (created.status !== 201) {
      return {
        ok: false,
        ...(REFUSED_WRITE.includes(created.status) && { byHand: 'create' }),
        lines: [`GitHub answered ${created.status} to creating the ${branch} branch.`],
      };
    }
    return { ok: true, lines: [`Created the \`${branch}\` branch at \`${short(sha)}\`.`] };
  }
  if (tip === sha) {
    return {
      ok: true,
      lines: [`The \`${branch}\` branch is already at \`${short(sha)}\`; nothing to move.`],
    };
  }
  const status = await compare(api, tip, sha);
  if (status !== 'ahead') {
    return {
      ok: false,
      lines: [
        `Not moved: the \`${branch}\` branch is at \`${short(tip)}\`, and \`${short(sha)}\` is ${status === 'behind' ? 'older' : 'not a descendant of it'}.`,
        'Someone moved the branch since this run checked it; decide which commit should serve, then run the workflow again.',
      ],
    };
  }
  const patched = await api('PATCH', `/git/refs/heads/${branch}`, { sha, force: false });
  if (patched.status !== 200) {
    return {
      ok: false,
      ...(REFUSED_WRITE.includes(patched.status) && { byHand: 'move' }),
      lines: [`GitHub answered ${patched.status} to moving the ${branch} branch.`],
    };
  }
  return {
    ok: true,
    lines: [
      `Moved the \`${branch}\` branch from \`${short(tip)}\` to \`${short(sha)}\`; Vercel builds the website from it now.`,
    ],
  };
}

/**
 * The command a person runs to do the move GitHub refused this run's token: `gh`, signed in as
 * them, forward only (never forced). The repository and commit are public.
 */
export function handMoveCommand(repo, branch, sha, byHand) {
  const r = /^[\w.-]+\/[\w.-]+$/.test(repo ?? '') ? repo : 'OWNER/REPO';
  return byHand === 'create'
    ? `gh api --method POST repos/${r}/git/refs -f ref=refs/heads/${branch} -f sha=${sha}`
    : `gh api --method PATCH repos/${r}/git/refs/heads/${branch} -f sha=${sha} -F force=false`;
}

// ---------------------------------------------------------------------------------------------
// The command line
// ---------------------------------------------------------------------------------------------

/** Append markdown to the run summary and the same text to the log. */
function summaryWriter(env) {
  return (...lines) => {
    const text = `${lines.join('\n\n')}\n\n`;
    console.log(lines.join('\n'));
    if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, text);
  };
}

function setOutputs(env, outputs) {
  const text = Object.entries(outputs)
    .map(([k, v]) => `${k}=${v}\n`)
    .join('');
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, text);
}

/**
 * Run a subcommand with the process's environment; answers the exit code. Exported for the test,
 * which drives it with a fake API and a temporary summary file.
 *
 * @param {string[]} argv
 * @param {Record<string, string | undefined>} env
 * @param {{ api?: ReturnType<typeof githubApi>, envFiles?: () => string[], readCommit?: typeof readDeployedCommit, root?: string }} [deps]
 */
export async function main(argv, env, deps = {}) {
  const [command, target, commitArg] = argv;
  const readCommit = deps.readCommit ?? readDeployedCommit;
  const summary = summaryWriter(env);
  const api =
    deps.api ?? githubApi({ token: env.GH_TOKEN ?? '', repo: env.REPO ?? '', fetchImpl: fetch });
  const report = (decision) => {
    summary(`## ${decision.title}`, ...decision.lines);
    setOutputs(env, {
      go: String(decision.go),
      sha: decision.sha ?? '',
      website: String(decision.website ?? false),
      // The backend compares its own attempt with this: a gate kept from an earlier attempt is old.
      attempt: env.GITHUB_RUN_ATTEMPT ?? '',
    });
    return decision.fail ? 1 : 0;
  };
  try {
    switch (command) {
      case 'gate-dev': {
        const mainTip =
          env.SWITCH === 'on' && !(env.HOLD ?? '').trim() ? await branchTip(api, 'main') : '';
        return report(
          await measureDev(
            decideDev({
              switchValue: env.SWITCH,
              hold: env.HOLD,
              websiteValue: env.WEBSITE,
              event: env.EVENT ?? '',
              ref: env.REF ?? '',
              sha: env.SHA ?? '',
              mainTip,
            }),
            { api, readCommit },
          ),
        );
      }
      case 'gate-production':
        return report(
          await decideProduction({
            switchValue: env.SWITCH,
            hold: env.HOLD,
            ref: env.REF ?? '',
            commit: env.COMMIT,
            api,
            readCommit,
          }),
        );
      case 'backend':
        return await runBackend(target ?? '', env, summary, { ...deps, api, readCommit });
      case 'confirm-answered': {
        const answered = confirmAnswered(target ?? '', env[ANSWERED_URL]);
        if (!answered.ok) {
          summary(
            '## Backend not deployed',
            `Refused before anything was pushed: ${answered.why}.`,
          );
          return 1;
        }
        const recorded = writeDeployedCommit(commitArg ?? '', deps.root);
        if (!recorded.ok) {
          summary(
            '## Backend not deployed',
            `Refused before anything was pushed: ${recorded.why}.`,
          );
          return 1;
        }
        console.log(
          `The deployment that answered is ${target}'s; \`${short(commitArg ?? '')}\` is recorded in the code it takes; pushing.`,
        );
        return 0;
      }
      case 'move-branch': {
        const t = TARGETS[target ?? ''];
        if (!t || !FULL_SHA.test(env.SHA ?? '')) {
          summary('## Website not moved', 'No target or no commit was given.');
          return 1;
        }
        let moved;
        try {
          moved = await moveBranch(api, t.branch, env.SHA ?? '');
        } catch (err) {
          moved = { ok: false, lines: [`${err instanceof Error ? err.message : String(err)}.`] };
        }
        if (moved.ok) {
          summary(
            '## Website',
            ...moved.lines,
            "Vercel's build of it shows on the project's Deployments page; until it finishes, the previous build serves.",
          );
          return 0;
        }
        const where = `The backend is deployed: \`${short(env.SHA ?? '')}\` is live on ${target}'s Convex deployment. The website isn't: it still serves the previous commit.`;
        if (moved.byHand) {
          summary(
            '## Website not moved',
            ...moved.lines,
            where,
            `GitHub refused this run's token the write. (It has moved a branch past commits that change \`.github/workflows\` before, on 2026-12-19, so that alone isn't the cause.) Move the branch by hand, from a machine where \`gh\` is signed in as you (forward only, never forced):`,
            `\`\`\`sh\n${handMoveCommand(env.REPO, t.branch, env.SHA ?? '', moved.byHand)}\n\`\`\``,
            "If `gh` is refused too, its sign-in may lack the `workflow` scope, which a branch move past a change to `.github/workflows` needs. `gh auth status` lists the sign-in's scopes (it never prints the token); `gh auth refresh -s workflow` adds the scope.",
            'Then check that Vercel builds it. If GitHub keeps refusing, `docs/deploy-settings.md` step 3.1 names the fallback.',
          );
          return 1;
        }
        summary(
          '## Website not moved',
          ...moved.lines,
          where,
          'Once the cause is fixed, use **Re-run failed jobs** on this run: the backend step is not repeated, and the branch moves.',
        );
        return 1;
      }
      default:
        summary(`## Unknown step`, `\`${command}\` isn't a step of this script.`);
        return 1;
    }
  } catch (err) {
    summary('## Stopped', `${err instanceof Error ? err.message : String(err)}.`);
    return 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2), process.env);
}
