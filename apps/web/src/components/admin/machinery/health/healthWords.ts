import type { HealthWord } from '@skating/core';

import { healthWordCounted } from '../words/machineryWords';

/**
 * **Health's words** (board 6.0), as this design keeps them: the head, the five sections, the rows'
 * sub-lines, the bars' tooltips, the cells and the toasts. The states themselves are the shared
 * tables' (`HEALTH_WORD_TITLE`, `HEALTH_WORD_TAIL` in `words/machineryWords`, `HEALTH_LINES` in
 * `crons/cronWords`), so a cron reads the same here as on its card, its lane and the Overview.
 *
 * Relaxed and plain; sub-lines start with a capital; no decision number, section or phase token.
 * Dollars appear only on *Quotas & spend*, from the Cost ledger, for a viewer who sees them. Nothing here says or implies anything about the ice (D3): every reading is about a job —
 * a cron on time says only that the machinery ran.
 */

export const HEALTH = 'Health';

/** The five sections, in the page's order (the board's titles; *Quotas* without the spend). */
export const HEALTH_SECTIONS = {
  needsALook: 'Needs a look',
  failures: 'Failures · 7 UTC days',
  heartbeats: 'Heartbeats',
  quotas: 'Quotas',
  everyJob: 'Every job',
} as const;
export type HealthSectionId = keyof typeof HEALTH_SECTIONS;

const n = (x: number) => x.toLocaleString('en-US');

// ── The head ───────────────────────────────────────────────────────────────────────────────────

/** The kicker: *57 crons on Convex · 2 by hand · live*. */
export const headKicker = (crons: number, byHand: number) =>
  `${n(crons)} crons on Convex · ${n(byHand)} by hand · live`;

/** The red callout's kicker: what won't come right without a person. */
export const NEEDS_A_HAND = 'Needs a hand';
/** The amber callout's kicker: what is late or trying again by itself. */
export const RETRYING_ON_ITS_OWN = 'Retrying on its own';
/** *Needs a look*'s row for a deployment that states no tier (B07 §2.3). */
export const NO_TIER_TITLE = 'This deployment’s tier';
export const NO_TIER_DETAIL =
  'DEPLOYMENT_TIER isn’t set right here · weather, imagery and corpus upkeep are stopped until it is';

/** A callout with nothing in it. */
export const NONE = 'None';

/**
 * **Which deployment writes the shared data** (the weather archive, imagery and the corpus's
 * upkeep), said under the head: production, dev until production takes over, somewhere else —
 * where this deployment's production-only jobs read *not run here* — or nowhere, because this
 * deployment states no tier (the one red note: it won't fix itself).
 */
export const SHARED_DATA = {
  production:
    'This deployment writes the shared data: weather, imagery and the corpus’s upkeep run here.',
  devUntilCutover:
    'This deployment writes the shared data until production takes over: weather, imagery and the corpus’s upkeep run here for now.',
  elsewhere:
    'This deployment doesn’t write the shared data: weather, imagery and the corpus’s upkeep run on production, so those jobs read not run here.',
  noTier:
    'This deployment doesn’t say which one it is: DEPLOYMENT_TIER is missing, misspelled or doesn’t match it. Until it’s set, weather, imagery and the corpus’s upkeep don’t run here.',
} as const;
/** One word's share of a callout: *1 stalled*, *2 failed*, *1 failed its checks*. */
export const calloutPart = (count: number, word: HealthWord) => healthWordCounted(count, word);

// ── Needs a look ───────────────────────────────────────────────────────────────────────────────

export const OLDEST_FIRST = 'Oldest first';
/** Nothing red or amber. About the jobs only: never a word about the ice. */
export const NOTHING_NEEDS_A_LOOK = 'Nothing needs a look';
export const NOTHING_NEEDS_A_LOOK_SUB = 'Nothing is late, failing or parked, as of the last read.';
/** A row's button when its family has no page yet: its runs, in the drawer here. */
export const RUNS = 'Runs';
/** A late cron's line: when it last ticked. */
export const lateLine = (when: string) => `Last tick ${when} · later than its schedule`;
/** A laptop run's lines (a laptop never retries itself). */
export const laptopFailed = (when: string) => `Failed ${when} · a laptop run doesn’t retry itself`;
/** A summer aerial build that refused: it stopped itself, and its page says why. */
export const laptopRefused = (when: string) => `Refused ${when} · its reason is on the build page`;
/** A summer aerial build whose verify's checks found problems: the report says which. */
export const laptopChecksFailed = (when: string) =>
  `Checks failed ${when} · the report is on the build page`;
export const laptopStalled = (when: string) => `No word since ${when} · check on your machine`;
export const laptopLate = (when: string) => `Last word ${when} · slower than usual`;
/** Ma25: the pump's stopped Machines. */
export const stoppedMachines = (count: number) =>
  `${n(count)} stopped Machine${count === 1 ? '' : 's'} waiting`;
/** Sub-lines start with a capital. */
export const capitalized = (line: string) => line.charAt(0).toUpperCase() + line.slice(1);

// ── Failures · last 7 days ─────────────────────────────────────────────────────────────────────

export const FAILED_OR_STALLED = 'Failed or stalled';
export const LATE_OR_RETRIED = 'Late or retried';
export const TODAY = 'Today';
/** A day the rollup kept no record of: drawn as no record, never as a quiet day. */
export const NO_RECORD = 'No record';
export const noRecordTip = (day: string) => `${day} · no record kept for this day`;
export const quietDayTip = (day: string) => `${day} · nothing failed or ran late`;
/** The bars' tooltip: *Sat · Depth load failed · Repair weather archive gaps late*. */
export const dayTip = (day: string, parts: readonly string[]) => [day, ...parts].join(' · ');
export const tipPart = (title: string, word: string) => `${title} ${word}`;
/** The laptop's share of a day. */
export const laptopPart = (failed: number, stalled: number) =>
  [
    failed > 0 && `${n(failed)} laptop run${failed === 1 ? '' : 's'} failed`,
    stalled > 0 && `${n(stalled)} laptop run${stalled === 1 ? '' : 's'} stalled`,
  ]
    .filter(Boolean)
    .join(' · ');
/** A rolled-up cron's word for its day. */
export const DAY_WORDS = {
  failed: 'failed',
  cutOff: 'cut off',
  stalled: 'stalled',
  late: 'late',
  retried: 'retried',
} as const;
export type DayWord = keyof typeof DAY_WORDS;
export const barLabel = (day: string, red: number, amber: number) =>
  `${day}: ${n(red)} failed or stalled, ${n(amber)} late or retried`;

// ── Heartbeats ─────────────────────────────────────────────────────────────────────────────────

export const HEARTBEATS_SUB = 'Time since each pipeline last reported';
export const ON_YOUR_MACHINE = 'On your machine';
/** An all-sparse family: its quiet ticks are written once an hour. */
export const WITHIN_THE_HOUR = 'Within the hour';
export const NO_TICK_YET = 'Not recorded yet';
export const NO_RUN_LISTED = 'No run listed yet';
/** A family's trouble ahead of its schedule: *1 late*, *1 failed its checks*. */
export const cellTrouble = (count: number, word: HealthWord) => healthWordCounted(count, word);

// ── Quotas ─────────────────────────────────────────────────────────────────────────────────────

export const ORS = 'OpenRouteService · today, UTC';
export const REQUESTS = 'requests';
export const ORS_SUB = 'Drive times in the app';
export const orsBusiest = (count: number) => `Busiest of the last 14: ${n(count)}`;
export const FLY = 'Fly · this season';
export const MACHINE_MIN = 'machine-min';
export const flySub = (season: string) => `Imagery cutters · ${season}`;
export const FLY_NONE_SUB = 'Nothing cut this season yet';
export const FLY_SUB = 'Imagery cutters';

// ── Spend (B01-8f-2: from the Cost ledger, for a viewer who sees dollars) ────────────────────────

/** The section's title with its spend (the board's), for a viewer who sees dollars. */
export const QUOTAS_AND_SPEND = 'Quotas & spend';
/** The section head's link to the ledger. */
export const COST_LEDGER = 'Cost ledger';
/** A priced cell's label: *Fly · October* (the ledger's month, UTC). */
export const monthCell = (provider: string, month: string) => `${provider} · ${month}`;
export const FLY_PROVIDER = 'Fly';
export const RESEND = 'Resend';
export const ORS_PROVIDER = 'OpenRouteService';
/**
 * The R2 cell's label: it reads Cloudflare's whole column of the ledger, so a Cloudflare bill for
 * anything beyond R2 counts there too. The stored bytes under it, and its limit meter, stay R2's.
 */
export const CLOUDFLARE = 'Cloudflare';
/** The R2 meter's name: its stored bytes and its free-tier limit. */
export const R2 = 'R2';
export const EMAILS = 'emails';
/** Whether a month's dollars are an invoice or the meter priced at the typed rate. */
export const COUNTED = { invoice: 'Invoiced', estimate: 'Estimated' } as const;
/** A cell's month of dollars under its count: *$1.20 this month · estimated*. */
export const monthDollars = (dollars: string, counted: keyof typeof COUNTED) =>
  `${dollars} this month · ${COUNTED[counted].toLowerCase()}`;
/** Fly's priced sub-line: *Estimated · 38 machine-min this month · 112 this season*. */
export const flyDollarsSub = (
  counted: keyof typeof COUNTED,
  monthMinutes: number | null,
  seasonMinutes: number | null,
) =>
  [
    COUNTED[counted],
    ...(monthMinutes === null ? [] : [`${n(monthMinutes)} ${MACHINE_MIN} this month`]),
    ...(seasonMinutes === null ? [] : [`${n(seasonMinutes)} this season`]),
  ].join(' · ');
/** Resend's priced sub-line: *Estimated · 14 emails this month*. */
export const resendSub = (counted: keyof typeof COUNTED, emails: number | null) =>
  [COUNTED[counted], ...(emails === null ? [] : [`${n(emails)} ${EMAILS} this month`])].join(' · ');
/** R2's priced sub-line: *Estimated · 2.4 GB stored*. */
export const r2Sub = (counted: keyof typeof COUNTED, gb: number | null) =>
  [
    COUNTED[counted],
    ...(gb === null
      ? []
      : [`${gb.toLocaleString('en-US', { maximumFractionDigits: 1 })} GB stored`]),
  ].join(' · ');
/** When the rollup last changed a month (≤ 6 h behind the meters): never live dollars. */
export const lastChanged = (clock: string) =>
  `Dollars from the six-hourly rollup · last changed ${clock}`;

// ── Every job ──────────────────────────────────────────────────────────────────────────────────

export const JOB = 'Job';
export const SCHEDULE = 'Schedule';
export const STATE = 'State';
export const LAST_RUN = 'Last run';
export const BY_HAND = 'By hand';
/** The legend, as the board's. */
export const LEGEND = {
  red: 'Failed or stalled',
  amber: 'Late or retried',
  live: 'Running',
  ok: 'Ok',
  quiet: 'Waiting on you',
} as const;
export const ENRICHMENT_RUN = 'Enrichment';
export const CORPUS = 'Corpus';
export const corpusRun = (label: string) => `Corpus · ${label}`;
export const enrichmentRun = (label: string) => `Enrichment · ${label}`;
/** Summer aerial (B05-3): the newest build's lead row, by its label (`tiles naip-20261201`). */
export const SUMMER_AERIAL = 'Summer aerial';
export const aerialRun = (label: string) => `Summer aerial · ${label}`;
/**
 * A by-hand pass the newest corpus campaign still owes (`summary.owed`), by its plan name. A name
 * this map doesn't know (a newer tool's) reads as itself, its dashes spaced.
 */
export const OWED_PASS: Readonly<Record<string, string>> = {
  'prune-floor': 'Prune floor',
  'seed-standing': 'Seed standing',
  'retire-absorbed': 'Retire absorbed',
};
export const owedPass = (pass: string) => {
  const known = OWED_PASS[pass];
  if (known !== undefined) return known;
  const words = pass.replace(/-/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
};
/** An owed pass's schedule: run by hand once a campaign has finished. */
export const AFTER_A_CAMPAIGN = 'After a campaign';
/** An age under an hour: *41 min*. */
export const minutesAgo = (m: number) => `${n(m)} min`;

// ── Run now ────────────────────────────────────────────────────────────────────────────────────

export const RUN_NOW = 'Run now';
/** The tooltip on a press that would run: which cron it starts. */
export const runNowWhat = (title: string) =>
  `Starts ${title.charAt(0).toLowerCase()}${title.slice(1)} now, by hand.`;
/** What the summary already knows the server would refuse: nothing parked for the retry. */
export const NOTHING_PARKED = 'Nothing is parked right now, so there’s nothing for it to retry.';
export const startedToast = (title: string) => `Started · ${title}`;
export const STARTED_LINE = 'It runs in the background — you’ll see it in its runs once it starts.';
export const notStartedToast = (title: string) => `Didn’t start · ${title}`;

// ── The reads ──────────────────────────────────────────────────────────────────────────────────

/** The page's reads, failed: each a toast with *Try again*. */
export const WEEK_FAILED = 'Couldn’t load the last seven days';
export const METERS_FAILED = 'Couldn’t load the quotas';
export const OPEN_METEO_FAILED = 'Couldn’t load Open-Meteo’s count for today';
export const OPEN_METEO_HISTORY_FAILED = 'Couldn’t load Open-Meteo’s recent days';
