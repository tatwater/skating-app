/**
 * **How long things are kept** (B01-8g-1, board 6.9's ruler), as data: each row's thing, how long it
 * is kept (a duration, the season's end on 1 July, or for good) and what happens when its time is up
 * (it erases a user, it is deleted for good, it is marked expired with the row kept, or it is never
 * swept). The page draws it; the words on screen are the page's own.
 *
 * Every duration is the real constant: core's own here, and the Convex package's (which core can't
 * import) as {@link RETENTION_SERVER_KEEPS}, a Convex test holding each to the code that sweeps it. A
 * ruler that drifted from the sweeps would be the one place the console told an operator something
 * about deletion that wasn't true.
 */

import { ACCESS_ALERT_TTL_MS } from './accessAlert';
import { DATA_EXPORT_TTL_MS, DELETION_GRACE_MS } from './profile';
import { DEFAULT_BOUNTY_LIFETIME_MS } from './reputationConfig';
import { INBOUND_LEDGER_KEEP_MS } from './supportEmail/inbound';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/**
 * **The Convex package's keeps**, by the code that sweeps each (a Convex test holds every one):
 *
 * - `oauthStates` — `strava.ts`' `OAUTH_STATE_TTL_SECONDS` (and Google Photos' own state, the same);
 * - `pickerSessions` — a Google Photos picker session lives as long as its token, an hour
 *   (`googlePhotos.ts`, Google's `expires_in`; no constant of ours names it);
 * - `weatherCache` — `storageHygiene.ts`' weather-cache keep, for both caches;
 * - `clientSignals` — `analyticsRollup.ts`' client-signal keep;
 * - `bountyGateEvents` — `analyticsRollup.GATE_EVENT_RETENTION_DAYS`;
 * - `unattachedPhotos` — `lib/photoOrphans.PHOTO_ORPHAN_GRACE_MS`;
 * - `removedPhotos` — `lib/photoAccess.PHOTO_PURGE_DELAY_MS`.
 */
export const RETENTION_SERVER_KEEPS = {
  oauthStates: 15 * MINUTE_MS,
  pickerSessions: HOUR_MS,
  weatherCache: DAY_MS,
  clientSignals: 2 * DAY_MS,
  bountyGateEvents: 180 * DAY_MS,
  unattachedPhotos: 30 * DAY_MS,
  removedPhotos: 30 * DAY_MS,
} as const;

/** How long a thing is kept: a duration, until the season ends (1 July, D63), or for good. */
export type RetentionKept =
  | { kind: 'duration'; ms: number }
  | { kind: 'seasonEnd' }
  | { kind: 'forGood' };

/** What its time running out does (the board's legend). */
export type RetentionFate = 'erasesUser' | 'deletedForGood' | 'markedExpired' | 'neverSwept';

export interface RetentionRulerRow {
  /** A stable id (the page's words key on it). */
  id: string;
  /** The board's name for it, for a reader of this data; the page may word it its own way. */
  label: string;
  kept: RetentionKept;
  fate: RetentionFate;
}

const lasts = (ms: number): RetentionKept => ({ kind: 'duration', ms });
const SEASON_END: RetentionKept = { kind: 'seasonEnd' };
const FOR_GOOD: RetentionKept = { kind: 'forGood' };

/**
 * **The ruler's rows**, shortest keep first, then the season's end, then for good — the board's
 * order, left to right, top to bottom within a tick.
 */
export const RETENTION_RULER: readonly RetentionRulerRow[] = [
  {
    id: 'oauthStates',
    label: 'OAuth states',
    kept: lasts(RETENTION_SERVER_KEEPS.oauthStates),
    fate: 'deletedForGood',
  },
  {
    id: 'pickerSessions',
    label: 'Picker sessions',
    kept: lasts(RETENTION_SERVER_KEEPS.pickerSessions),
    fate: 'deletedForGood',
  },
  {
    id: 'weatherCache',
    label: 'Weather cache',
    kept: lasts(RETENTION_SERVER_KEEPS.weatherCache),
    fate: 'deletedForGood',
  },
  {
    id: 'forecastCache',
    label: 'Forecast cache',
    kept: lasts(RETENTION_SERVER_KEEPS.weatherCache),
    fate: 'deletedForGood',
  },
  {
    id: 'clientSignals',
    label: 'Client signals',
    kept: lasts(RETENTION_SERVER_KEEPS.clientSignals),
    fate: 'deletedForGood',
  },
  {
    id: 'accountDeletions',
    label: 'Account deletions',
    kept: lasts(DELETION_GRACE_MS),
    fate: 'erasesUser',
  },
  {
    id: 'dataExports',
    label: 'Data exports',
    kept: lasts(DATA_EXPORT_TTL_MS),
    fate: 'deletedForGood',
  },
  {
    id: 'unattachedPhotos',
    label: 'Unattached photos',
    kept: lasts(RETENTION_SERVER_KEEPS.unattachedPhotos),
    fate: 'deletedForGood',
  },
  {
    id: 'removedPhotos',
    label: 'Removed photos',
    kept: lasts(RETENTION_SERVER_KEEPS.removedPhotos),
    fate: 'deletedForGood',
  },
  {
    id: 'supportEmailLedger',
    label: 'Support email ledger',
    // Core's own keep, which `supportInbound.purgeLedger` sweeps by: the provider's 30 days.
    kept: lasts(INBOUND_LEDGER_KEEP_MS),
    fate: 'deletedForGood',
  },
  {
    id: 'bounties',
    label: 'Bounties',
    kept: lasts(DEFAULT_BOUNTY_LIFETIME_MS),
    fate: 'markedExpired',
  },
  {
    id: 'accessAlerts',
    label: 'Access alerts',
    kept: lasts(ACCESS_ALERT_TTL_MS),
    fate: 'markedExpired',
  },
  {
    id: 'bountyGateEvents',
    label: 'Bounty-ask log',
    kept: lasts(RETENTION_SERVER_KEEPS.bountyGateEvents),
    fate: 'deletedForGood',
  },
  { id: 'notifications', label: 'Notifications', kept: SEASON_END, fate: 'deletedForGood' },
  {
    id: 'departedPhotos',
    label: 'Departed skaters’ photos',
    kept: SEASON_END,
    fate: 'deletedForGood',
  },
  // B06 (D434): only resolved conversations go at the switchover, those resolved before 1 June;
  // an open one, or an appeal still standing, stays (`supportClear`).
  {
    id: 'supportConversations',
    label: 'Resolved support tickets',
    kept: SEASON_END,
    fate: 'deletedForGood',
  },
  {
    id: 'accessAlertsSeason',
    label: 'Access alerts, if sooner',
    kept: SEASON_END,
    fate: 'markedExpired',
  },
  { id: 'weatherArchive', label: 'Weather archive', kept: FOR_GOOD, fate: 'neverSwept' },
  { id: 'hazardPhotos', label: 'Hazard photos', kept: FOR_GOOD, fate: 'neverSwept' },
  { id: 'anonymizedReports', label: 'Anonymized reports', kept: FOR_GOOD, fate: 'neverSwept' },
];
