/**
 * **Every word *What we track* and the *By hand* details draw** (B01-8h-1, D398, D403): each
 * writer, group, surface and state of core's tables has its words here (a test walks the tables),
 * and so does every heading, column and line the two panes set. Relaxed and plain, US spelling; no
 * decision numbers, no phase tokens, no dollars.
 *
 * **Counts and kinds only**: a metric by its label, a writer by when it writes, a surface by its
 * page. These words say whether the console's numbers were *written*, never that they are right,
 * and never anything about the ice (D3).
 */

import type { MetricFreshness, MetricGroup, MetricSurface, MetricWriter } from '@skating/core';
import { plural } from '@/lib/ages';

const n = (x: number) => x.toLocaleString('en-US');

// ── *What we track* ─────────────────────────────────────────────────────────────────────────────

export const TITLE = 'What we track';
export const TABLE_TITLE = 'Every metric';
export const TABLE_LABEL = 'Every metric we track';

export const COL_METRIC = 'Metric';
export const COL_WRITTEN_BY = 'Written by';
export const COL_LAST = 'Last written';
export const COL_NEWEST = 'Newest';
export const COL_STATE = 'State';
export const COL_DRAWN = 'Drawn on';

/** The head line when nothing needs the next rollup: written, never "right". */
export const ALL_ON_TIME = 'Everything written on time';
export const neverCount = (x: number) => `${n(x)} never written`;

/** When each writer writes (core's `METRIC_WRITERS`). */
const SIX_HOURLY = 'Every 6 hours';
export const WRITER_WORDS: Readonly<Record<MetricWriter, string>> = {
  dayActivity: SIX_HOURLY,
  dayGate: SIX_HOURLY,
  dayHazards: SIX_HOURLY,
  dayFlags: SIX_HOURLY,
  daySupport: SIX_HOURLY,
  pulse: SIX_HOURLY,
  pulsePeople: SIX_HOURLY,
  textLengths: SIX_HOURLY,
  bounties: SIX_HOURLY,
  distributions: SIX_HOURLY,
  activeContributors: SIX_HOURLY,
  bountyFunnel: SIX_HOURLY,
  operational: SIX_HOURLY,
  stripCoverage: SIX_HOURLY,
  supportQueue: SIX_HOURLY,
  photoOrphans: SIX_HOURLY,
  seasonReach: SIX_HOURLY,
  coverage: 'Weekly',
  clerk: 'Daily',
  counter: 'As it happens',
  catalog: 'Each 3DHP release',
};

/** Who writes it, in the open row: the rollup's part by name, else the writer itself. */
export const writtenByPart = (part: string) => `Every 6 hours, by the rollup’s part for ${part}`;
export const WRITER_DETAIL: Readonly<Record<'coverage' | 'clerk' | 'counter' | 'catalog', string>> =
  {
    coverage: 'Weekly, by the water-body coverage sweep',
    clerk: 'Daily, when everyone’s ways to sign in are read from Clerk',
    counter: 'As it happens: counted where the thing happens',
    catalog: 'Each 3DHP release, measured on a laptop',
  };
/** A rollup part named in the open row (lowercased from the page's part words). */
export const partName = (words: string) => words.charAt(0).toLowerCase() + words.slice(1);

/** The board's groups (core's `METRIC_GROUPS`), and the note a group's count carries. */
export const GROUP_WORDS: Readonly<Record<MetricGroup, string>> = {
  activity: 'Activity',
  bounties: 'Bounties',
  trust: 'Trust',
  disagreements: 'Disagreements',
  hazards: 'Hazards',
  map: 'The map',
  operations: 'Operations',
  catalogs: 'Catalogs',
};
export const GROUP_NOTE: Readonly<Partial<Record<MetricGroup, string>>> = {
  disagreements: 'as they happen',
  map: 'weekly',
};

/** Where else a metric is drawn (core's `METRIC_SURFACES`); none is *Only here*. */
export const SURFACE_WORDS: Readonly<Record<MetricSurface, string>> = {
  overview: 'Overview',
  oldPages: 'Old Tuning and Dashboard pages',
  enrichment: 'Enrichment',
};
export const ONLY_HERE = 'Only here';

/** Each state's word in the table, and its longer line in the open row. */
export const STATE_WORDS: Readonly<Record<MetricFreshness, string>> = {
  fresh: 'On time',
  stale: 'Stale',
  partial: 'Partial',
  notRecorded: 'Not recorded',
  failed: 'Part failed',
  never: 'Never written',
};
export const STATE_LINES: Readonly<Record<MetricFreshness, string>> = {
  fresh: 'Written when it was due.',
  stale: 'Not written when it was due. The next run that writes it should catch up.',
  partial: 'Written from a scan that stopped at its cap, so it counts less than the whole.',
  notRecorded:
    'No number was saved this time: its read hit its cap, or what it counts wasn’t all filed yet.',
  failed: 'Its part failed in the last rollup. The next rollup tries again.',
  never: 'Nothing has written this one yet.',
};

/** The newest value's one line. */
/** The table's *Newest* for a row saved with no number (its state already says *Not recorded*). */
export const NOT_RECORDED = 'No number saved';
export const atLeast = (figure: string) => `at least ${figure}`;
export const acrossBands = (total: string, parts: number) =>
  `${total} across ${plural(parts, 'band', 'bands')}`;
export const acrossKinds = (total: string, parts: number) =>
  `${total} across ${plural(parts, 'kind', 'kinds')}`;
export const NO_FIGURE = 'No one-line figure';
export const HOURS = 'h';
export const PERCENT = '%';
/** A figure a read hasn't given, or a metric never written. */
export const NONE = '—';

// ── A metric's 14 days ──────────────────────────────────────────────────────────────────────────

export const DAYS_TITLE = 'The last 14 UTC days';
export const DAYS_LABEL = (label: string) => `${label}, the last 14 UTC days`;
export const NOT_WRITTEN = 'not written';
export const dayNotRecorded = 'not recorded';
export const ABOUT = 'About';
export const WRITTEN_BY = 'Written by';
export const DRAWN_ON = 'Drawn on';
export const STATE = 'State';
export const CLOSE = 'Close';
export const OPEN_HINT = 'Open its 14 days';
export const TREND_FAILED = 'That metric’s 14 days didn’t load.';
/** The toast's key for the trend read's failure. */
export const TREND_FAILED_KEY = 'analytics-trend';

// ── *By hand* ───────────────────────────────────────────────────────────────────────────────────

export const BACKFILL_TITLE = 'Backfill the rollups';
export const BACKFILL_KICKER = 'Convex run · by hand';
export const BACKFILL_WHAT_TITLE = 'What it does';
export const BACKFILL_WHAT = [
  'Replays the day-by-day metrics one UTC day at a time, each part in its own transaction, from the rows still on disk. A day from before a table’s first row reads an honest zero.',
  'Then it writes today’s right-now metrics once, since a right-now figure has no meaning for a past day.',
] as const;
export const BACKFILL_WHEN_TITLE = 'When it’s wanted';
export const BACKFILL_WHEN = [
  'A fresh deployment with no metric rows yet.',
  'A metric whose definition changed, so its past days need counting again.',
] as const;
export const BACKFILL_COMMAND_TITLE = 'The command';
export const BACKFILL_NOT_A_BUTTON =
  'It’s a developer’s command, not a button. Nothing keeps a record of a backfill, so there’s no last-run date here.';
export const BACKFILL_COMMENT =
  'From the repo, on a laptop. It checks which deployment it reaches before it writes, then replays 30 days, one at a time.';
/**
 * The backfill on a console of `tier`: through run-log's pinned `call`, which asks the deployment it
 * reaches what it is first (D473), so it lands on this console's own deployment or nowhere —
 * `--prod` on production's console, none on dev's.
 */
export function backfillCommand(tier: 'production' | 'dev'): string {
  return `pnpm --filter @skating/run-log call${tier === 'production' ? ' --prod' : ''} analyticsRollup:backfill '{"days":30}'`;
}
/** {@link backfillCommand} on dev's console. */
export const BACKFILL_COMMAND = backfillCommand('dev');
/** A console that can't say which deployment it is on: no command, since it could write elsewhere. */
export const BY_HAND_CONSOLE_UNKNOWN =
  'This console can’t tell which deployment it’s on, so it offers no command to copy.';

export const CATALOG_TITLE = 'Measure the 3DHP catalog';
export const CATALOG_KICKER = 'Local · by hand';
export const STAT_DERIVED = 'Elevation-derived';
export const ofTotal = (total: number) => `of ${n(total)}`;
export const releaseMeasured = (release: string | null, day: string) =>
  release === null ? `Measured ${day}` : `${release} release · measured ${day}`;
export const STAT_UPSTREAM = 'Published upstream';
export const UPSTREAM_SUB = 'The live service, refreshed quarterly';
export const STAT_NHD = 'Still from NHD';
export const NHD_SUB = 'Inherited from the dataset USGS retired';
export const STAT_MEASURES = 'Measurements';
export const MEASURES_SUB = 'One a release';
export const RELEASES_TITLE = 'Releases';
/** The 3DHP releases' column: each the UTC day it was measured. */
export const COL_MEASURED = 'Measured · UTC days';
export const COL_RELEASE = 'Release';
export const COL_CORPUS = 'In our corpus';
export const COL_UPSTREAM = 'Published upstream';
export const ofShare = (derived: string, total: string, share: string) =>
  `${derived} of ${total} · ${share} %`;
export const shareOnly = (share: string) => `${share} %`;
export const CATALOG_ABOUT =
  'How much of the water we draw USGS has traced from LiDAR rather than carried over from the retired NHD. It sits near zero for years, then steps up a work unit at a time, so the zeros are kept on purpose.';
export const CATALOG_HOW_TITLE = 'How it’s measured';
export const CATALOG_HOW =
  'On a laptop, when USGS publishes a release, not on a schedule. The command asks the 3DHP service and saves one row.';
export const CATALOG_COMMENT = 'From the repo, on a laptop, when a new 3DHP release is out.';
export const CATALOG_NEVER = 'Not measured yet. Its first row lands when the command runs.';
export const CATALOG_FAILED = 'The 3DHP catalog’s releases didn’t load.';
/** The toast's key for the catalog history read's failure. */
export const CATALOG_FAILED_KEY = 'analytics-catalog-history';
