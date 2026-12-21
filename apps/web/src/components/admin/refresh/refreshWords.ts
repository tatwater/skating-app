/**
 * The Refresh page's words (dev only): what a refresh does, the warning before it, and how each run
 * reads. Plain and specific; nothing here says anything about the ice.
 */

import type { DevRefreshSeed, DevRefreshStep } from '@skating/core';

export const PAGE_WORD = 'Refresh';

export const INTRO =
  "Dev takes production's copy of the corpus and everything derived from it, the weather, the season and imagery. People's content on dev — reports, photos, accounts, tickets — stays as it is.";

/** The warning, on the page and again in the dialog before a start. */
export const WARNING =
  "A refresh overwrites curation made on dev and deletes bodies drawn here: anything changed in those tables since the last refresh is replaced by production's copy. Dev's own reports, favorites and history that pointed at a deleted body show it as gone. It also leaves dev's Pre-Season Pass with no tasks, so any call made on them is gone, and the pass only comes back if you delete its row and start it again.";

export const START = 'Refresh from production';
export const STARTING = 'Starting…';
export const DIALOG_TITLE = 'Refresh dev from production?';
export const DIALOG_CONFIRM = 'Refresh dev';

/** Why the press is off. */
export const BUSY = 'A refresh is going; this page follows it.';
export const NOT_CONFIGURED =
  "Refreshing isn't set up on this deployment yet: it needs its GitHub token.";

/**
 * **The token's steps**, shown while dev has no token, and while the newest press was turned down
 * by GitHub for its token (it lapses every 30 days). Help, not an error: the refusal itself was a
 * toast. The same steps as the deploy checklist's, which the link opens, and
 * `packages/guards`' `refreshTokenSteps.test.ts` holds them to it.
 */
export const TOKEN_STEPS_LEAD = {
  unset: 'To set it up, make a GitHub token for this page and give it to dev:',
  refused:
    'GitHub turned down the token when Refresh was last pressed. It has most likely expired, since each one lasts 30 days. To make a new one:',
} as const;

export const TOKEN_STEPS = [
  'On GitHub, open your avatar’s menu, then Settings, Developer settings, Personal access tokens and Fine-grained tokens, and generate a new token.',
  'Give it this repository only. Under its repository permissions, set Actions to Read and write and leave everything else off. Have it expire in 30 days.',
  'Copy it. On the Convex dashboard, open the dev deployment, then Settings and Environment Variables, and paste it as the value of REFRESH_DISPATCH_TOKEN.',
  'Put the expiry date in your calendar, then come back here and press Refresh.',
] as const;

export const TOKEN_STEPS_LINK = 'The full steps, and what the token can do, on GitHub';

/** A moderator's press refreshes everything but the Inbox's sample work. */
export const MODERATOR_SEED =
  "Your refresh won't put the Inbox's sample work back afterwards: that needs an admin's refresh.";

/** The toast when the server or GitHub refuses a start. */
export const NOT_STARTED = 'Refresh not started';

/** The toast when the page's read fails. */
export const READ_FAILED = 'Couldn’t read the last refresh';

export const LAST_RUN = 'Last refresh';
export const NO_RUN = 'Dev hasn’t been refreshed from this page yet.';
export const TABLES = 'Tables';
export const STARTED = 'Started';
export const BY = 'By';
export const RESULT = 'Result';
export const FINISHED = 'Finished';
export const RUN_LINK = 'The run on GitHub';
export const RUNS_LINK = 'Refresh runs on GitHub';
/** A starter dev holds no profile for. */
export const SOMEONE = 'Someone';

/**
 * Under the table: the counts are dev's, and a refresh copies a few tables in part, so a count after
 * that sits below production's own is how it should be, not a fault.
 */
export const TABLES_NOTE =
  "These are dev's own counts, before and after. A refresh leaves out bodies people drew on production and production's pass tasks, so those tables can end up with fewer rows than production holds. That's expected.";

export const TABLE_HEAD = 'Table';
export const BEFORE = 'Before';
/** What production's copy wrote into the table. */
export const COPIED = 'Copied';
export const AFTER = 'After';

const tables = (n: number) => (n === 1 ? 'One table' : `${n.toLocaleString('en-US')} tables`);

/** Names in a sentence: "a", "a and b", "a, b and c". */
const named = (list: readonly string[]) =>
  list.length <= 1 ? (list[0] ?? '') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`;

/**
 * Under the table, when a count dev's own jobs write moved between the copy and the count after:
 * theirs, not a lost import (an import lands whole or not at all).
 */
export const MOVED_NOTE = (n: number) =>
  `${tables(n)} changed in the moments after the import, each one dev's own jobs write: a queue draining or a cache expiring, not a lost import. Copied is what production's copy wrote; After is dev's count right after.`;

/** In a finished run's result, when a count dev's own jobs write moved after the import. */
export const MOVED_RESULT = (n: number) =>
  `${tables(n)} changed right after the import, by dev's own jobs; the table shows both counts.`;

/**
 * Under the table, when a count moved in a way dev's own jobs don't explain: no job of dev's writes
 * the table, or it kept rows production's copy emptied.
 */
export const LOOK_NOTE = (n: number) =>
  `${tables(n)} changed after the import in a way dev's own jobs don't explain: none of them writes ${n === 1 ? 'it' : 'those tables'}, or ${n === 1 ? 'it' : 'they'} kept rows production's copy emptied. Compare Copied with After, and find what wrote to ${n === 1 ? 'it' : 'them'}.`;

/** A finished run's result when some table needs a look, in place of "Done." */
export const LOOK_RESULT = (list: readonly string[]) =>
  `Finished, but it needs a look: ${named(list)} changed after the import in a way dev's own jobs don't explain.`;

/** The mark on an After count that needs a look. */
export const LOOK_MARK = 'Needs a look';
/** The mark on an After count dev's own jobs moved. */
export const MOVED_MARK = "Moved by dev's own jobs";
/** A count not taken (the run stopped before it). */
export const NO_COUNT = '—';

/** What a running step is doing, as the rest of a sentence. */
export const STEP_DOING: Readonly<Record<DevRefreshStep, string>> = {
  starting: 'starting',
  counting: "counting dev's tables",
  reading: 'reading production',
  clearing: "clearing the Inbox's sample work",
  importing: 'importing into dev',
  seeding: "filing the Inbox's sample work again",
  rebuilding: 'rebuilding the map cells and the Bodies library',
};

/**
 * Where a run that stopped at a step leaves dev, and that starting another one finishes it. Each
 * matches what the workflow does (`.github/scripts/refresh.mjs`). The row doesn't keep how an import
 * ended, so a stop while importing says what is true of all of them: the import may still be
 * running, and the next refresh checks for that before it changes anything.
 */
export const STOPPED_AT: Readonly<Record<DevRefreshStep, string>> = {
  starting: 'GitHub never ran it. Nothing on dev changed.',
  counting:
    "Nothing on dev changed. A refresh stops here while an import is still running on dev, or when it can't tell; the run on GitHub says why.",
  reading: 'Production was never read whole, so nothing on dev changed.',
  clearing:
    "Dev's data is as it was, but some or all of the Inbox's sample work is gone. Another refresh puts it back.",
  importing:
    "An import lands whole or not at all, but one stopped here may still be running on dev and change its tables when it ends: dev's dashboard lists imports on its Data page. The Inbox's sample work was cleared first and isn't back, and the rebuilds didn't run. Another refresh runs the whole of it again, and starts nothing while an import is still running.",
  seeding:
    "Production's copy is in; the Inbox's sample work and the rebuilds didn't run. Another refresh finishes them.",
  rebuilding:
    "Production's copy is in, but some rebuilds didn't finish, so the map and the Bodies library may lag. Another refresh runs them again.",
};

export const RESULT_WORDS = {
  requested: 'Waiting for GitHub to start it.',
  /** A press GitHub turned down for its token: the steps are above, on the page. */
  tokenRefused:
    'GitHub turned down the refresh’s token, so it never started. Nothing on dev changed.',
  notStarted:
    "GitHub didn't start it. Refreshes may be switched off, held while a campaign runs, or waiting behind a dev deploy. Nothing on dev changed.",
  running: (step: DevRefreshStep) => `Running: ${STEP_DOING[step]}.`,
  lost: (step: DevRefreshStep) =>
    `It stopped answering while ${STEP_DOING[step]}. ${STOPPED_AT[step]}`,
  succeeded: 'Done.',
  failed: (step: DevRefreshStep) => `Stopped while ${STEP_DOING[step]}. ${STOPPED_AT[step]}`,
  /** GitHub has one word for a canceled job, and may use it for one out of time: true of both. */
  canceled: (step: DevRefreshStep) =>
    `Canceled or out of time while ${STEP_DOING[step]}. ${STOPPED_AT[step]}`,
} as const;

/** After a run that went through, what happened to the Inbox's sample work. */
export const SEED_WORDS: Readonly<Record<DevRefreshSeed, string>> = {
  refiled: "The Inbox's sample work is filed again.",
  notRefiled: "The Inbox's sample work wasn't filed again: that needs an admin's refresh.",
  failed: "The Inbox's sample work didn't file whole; another refresh files the rest.",
};

/** The Bodies library keeps going after the run closes. */
export const LIBRARY_LAG = 'The Bodies library keeps rebuilding for about half an hour.';
