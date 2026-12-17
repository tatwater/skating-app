/**
 * **The rules of dev's refresh from production** (B07 §5), pure: the states and steps a run moves
 * through, when a run still holds the button, and the GitHub addresses it may name. The server's
 * `devRefresh.ts` applies them and the schema types its table from them; the console's Refresh page
 * reads the same clock, so the page and the server never disagree on whether a run still holds it.
 *
 * A run is pressed (`requested`), picked up by the workflow (`running`, through its steps), and
 * closed by it (`succeeded`, `failed` or `canceled`: GitHub's word for a canceled job, and perhaps
 * for one past its time limit). Two ways a run can end without the workflow
 * closing it, each with a clock so the button is never held for good:
 *
 * - **Never picked up**: the workflow is switched off, held for a campaign, or the dispatch was lost.
 *   A `requested` row older than {@link START_WAIT_MS} no longer holds the button.
 * - **Lost mid-way**: the runner died before its closing step could write. A `running` row silent
 *   past {@link RUN_SILENT_MS} (longer than the job's own timeout, `refresh-dev.yml`) no longer holds
 *   it either.
 *
 * A row left that way is closed `failed` by the next press, on the step it last reached.
 */

/** A run's state. */
export const DEV_REFRESH_STATES = [
  'requested',
  'running',
  'succeeded',
  'failed',
  'canceled',
] as const;
export type DevRefreshState = (typeof DEV_REFRESH_STATES)[number];

/**
 * The workflow's steps, in order. `starting` is the press itself, before the workflow runs: a run
 * closed there never reached GitHub, or GitHub never started it.
 */
export const DEV_REFRESH_STEPS = [
  'starting',
  'counting',
  'reading',
  'clearing',
  'importing',
  'seeding',
  'rebuilding',
] as const;
export type DevRefreshStep = (typeof DEV_REFRESH_STEPS)[number];

/** Whether the Inbox's sample work was filed again after the import. */
export const DEV_REFRESH_SEED = ['refiled', 'notRefiled', 'failed'] as const;
export type DevRefreshSeed = (typeof DEV_REFRESH_SEED)[number];

/**
 * How long a pressed run waits for GitHub to pick it up before the button is free again. A run the
 * workflow finds older than this is refused at its start too, so a page that already reads "GitHub
 * didn't start it. Nothing on dev changed." stays true.
 */
export const START_WAIT_MS = 15 * 60_000;

/**
 * How long a running run may go without a word before it is taken as lost. The job's timeout is 90
 * minutes, and no step goes longer than that between writes, so two hours is past any live run.
 */
export const RUN_SILENT_MS = 2 * 60 * 60_000;

/** The repository whose workflow refreshes dev. */
export const REFRESH_REPOSITORY = 'tatwater/skating-app';
/** The workflow file the press starts. */
export const REFRESH_WORKFLOW = 'refresh-dev.yml';
/** The branch the workflow runs from. */
export const REFRESH_REF = 'main';

/** A workflow run's address on GitHub, the only form a run row keeps. */
const RUN_URL = /^https:\/\/github\.com\/tatwater\/skating-app\/actions\/runs\/[0-9]{1,20}$/;

/** Whether `url` is one of this repository's workflow runs, exactly. */
export function isRefreshRunUrl(url: string): boolean {
  return RUN_URL.test(url);
}

/** Where every run of the workflow is listed (public, as the repository is). */
export const REFRESH_RUNS_URL = `https://github.com/${REFRESH_REPOSITORY}/actions/workflows/${REFRESH_WORKFLOW}`;

/** A run as these rules read it. */
export interface RunClock {
  state: DevRefreshState;
  requestedAt: number;
  updatedAt: number;
}

/**
 * **Whether a run still holds the button** at `now`: a `requested` one GitHub may yet pick up, or a
 * `running` one still heard from. A closed run, and one past its clock, doesn't.
 */
export function holdsTheButton(run: RunClock, now: number): boolean {
  if (run.state === 'requested') return now - run.requestedAt < START_WAIT_MS;
  if (run.state === 'running') return now - run.updatedAt < RUN_SILENT_MS;
  return false;
}

/**
 * **What the page says a run is**: its state, or, for one past its clock, `notStarted` (pressed,
 * never picked up) or `lost` (picked up, then silent).
 */
export type ShownRunState = DevRefreshState | 'notStarted' | 'lost';

export function shownState(run: RunClock, now: number): ShownRunState {
  if (run.state === 'requested' && !holdsTheButton(run, now)) return 'notStarted';
  if (run.state === 'running' && !holdsTheButton(run, now)) return 'lost';
  return run.state;
}
