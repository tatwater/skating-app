/**
 * **Every word Machinery › Retention draws** (B01-8g-1) — its head, its groups, each sweep's sub-line
 * and why it runs on schedule only, its stats, *Account deletions*, the seven steps, *What stays*, the
 * ruler, the reads' toasts. Relaxed and plain, US spelling; no decision numbers, no phase tokens, no
 * dollars. This page is about stored rows and files, never the ice (D3): nothing here says or implies
 * that ice is safe.
 */

import {
  type DeletionStage,
  INBOUND_LEDGER_KEEP_DAYS,
  type RetentionFate,
  type RetentionJob,
} from '@skating/core';

import { plural } from '@/lib/ages';

// ── The head and the list ───────────────────────────────────────────────────────────────────────

export const TITLE = 'Retention';
export const kicker = (n: number) => `${plural(n, 'cron', 'crons')} · on Convex`;
export const LIST_TITLE = 'Sweeps';
export const BAR_LABEL = 'Removed';
/** The action bar's kicker. */
export const BAR_NOUN = 'This sweep';

export const GROUP_TITLE = {
  erasesUser: 'Erases a user',
  deletesForGood: 'Deletes for good',
  markedExpired: 'Marks expired, keeps the row',
} as const;

// ── A row's sub-line ────────────────────────────────────────────────────────────────────────────

/** *1 this week*, or *at least 4 this week* when a day of the week wasn't counted. */
export const thisWeek = (n: string) => `${n} this week`;
export const NONE_THIS_WEEK = 'none this week';
/** A sweep whose backlog a read can count, with nothing in it. */
export const NONE_DUE = 'none due';
/** What a sweep has waiting (*2 waiting*, *100+ waiting*). */
export const waiting = (n: string) => `${n} waiting`;
/** The notifications purge and the group archive's clear outside July: they only have work the month the season turns over. */
export const IDLE_UNTIL_JULY = 'idle until July';
/** What the OAuth prune clears, since its name doesn't say. */
export const OAUTH_WHAT = 'Strava and Google Photos sign-in handshakes';

// ── Why each sweep runs on schedule only (R1) ──────────────────────────────────────────────────

export const SCHEDULE_ONLY_REASON: Readonly<Record<RetentionJob, string>> = {
  'finalize account deletions':
    'Every step erases someone for good, and it only takes accounts whose 30 days are up. The next run is never more than an hour away.',
  'sweep expired exports':
    'It deletes download bundles for good once they expire, and it runs again within the hour.',
  'prune person limits':
    'It forgets how often someone acted once the limit’s window has passed, and it runs again within the hour.',
  'prune photo picker sessions':
    'It throws away finished Google Photos picker sessions for good, and it runs again within the hour.',
  'prune oauth states':
    'It throws away sign-ins nobody finished. They’re useless after 15 minutes anyway, and it runs again within six hours.',
  'prune weather cache':
    'Everything it lets go of is gone for good, and it runs again within six hours. Weather is fetched fresh when someone needs it.',
  'prune forecast cache':
    'Everything it lets go of is gone for good, and it runs again within six hours. A forecast is fetched fresh when someone needs it.',
  'sweep orphan photos':
    'It deletes photos nobody attached, for good. It runs every night, so nothing waits more than a day.',
  'expire departed skaters photos':
    'It deletes a departed skater’s photos for good once their season ends. It runs every night.',
  'purge last season notifications':
    'It deletes last season’s notifications for good, and there’s nothing for it to do until July.',
  'purge removed photos':
    'It deletes removed photos for good once their 30 days are up. It runs every night, and anything it couldn’t finish it tries again the next night.',
  'sweep photo files':
    'It deletes stored files whose photo is gone, for good. It runs every night, after the photo sweeps.',
  // The provider's keep, which the sweep keeps too (core's).
  'purge support email ledger': `It deletes the record of emails received more than ${INBOUND_LEDGER_KEEP_DAYS} days ago, for good. The tickets they became stay. It runs every night.`,
  // What no image watch finished: a dead run's stored file let go and its image listed not kept, an
  // image still pending a day after filing listed not kept, a file whose delete failed tried again;
  // and a kept image whose message is gone (a deleter that skipped its images) let go, file and row.
  'sweep email images':
    'It deletes, for good, any file an emailed image’s run stored before it died, and lists that image as not kept, along with any still waiting a day after its email. It also deletes any kept image whose email is already gone. It runs every night, and tries again on any file it couldn’t delete.',
  'clear group archive':
    'It deletes last season’s archived group mail and its daily counts for good, and there’s nothing for it to do until July.',
  // Resolved conversations past the July cutoff, erased whole; a standing appeal held.
  'clear old support conversations':
    'It erases, for good, support conversations resolved before 1 June, with their messages and kept images, each July. An appeal from someone still suspended or banned is kept until that lifts, and the next night takes it. Open conversations are never touched. A conversation an admin is keeping for a legal reason is never touched. It also finishes any erase that stopped part-way.',
  'expire bounties':
    'It closes bounties nobody answered in time, and a closed bounty stays closed. It runs again within six hours.',
  'expire access alerts':
    'It closes access alerts that have run their course, and that can’t be undone. It runs again within six hours.',
};

// ── The runs table's columns, and the totals' units ────────────────────────────────────────────

export const COUNT_LABEL: Readonly<Record<string, string>> = {
  due: 'Due',
  started: 'Started',
  overdue: 'Overdue',
  redacting: 'Redacting',
  deleted: 'Deleted',
  kept: 'Kept',
  examined: 'Checked',
  owed: 'Owed',
  retained: 'Kept for a report',
  purged: 'Purged',
  deferred: 'Put off',
  cleared: 'Cleared',
  failed: 'Failed',
  parked: 'Parked',
  accounts: 'Accounts',
  escalated: 'Escalated',
  reconciled: 'Reconciled',
  // Emailed images still waiting a day after their email, listed as not kept.
  gaveUp: 'Given up',
  // Kept emailed images whose email was already gone, deleted with their files.
  leftBehind: 'Left behind',
  expired: 'Expired',
  seasonExpired: 'Season ended',
  // Sealed deletion records past their 30 days, deleted by finalize's own tick.
  pruned: 'Records',
  // The group archive's days counted, cleared with its mail each July.
  counters: 'Day counts',
  // Support conversations erased whole by the July clear.
  erased: 'Erased',
  // Appeals still standing, kept out of the July clear.
  held: 'Held (appeals)',
  // Conversations an admin is keeping for a legal reason, passed by (D458).
  legalHolds: 'Kept (legal hold)',
  // Lifted holds' records past their keep, cleared.
  holdRecords: 'Hold records cleared',
  // Conversations an admin's Erase left part-way, finished by the support clear's daily run.
  finished: 'Finished erases',
  passes: 'Passes',
};

// ── The detail's own stats ──────────────────────────────────────────────────────────────────────

export const STAT_WAITING = 'Waiting';
export const STAT_WAITING_PEOPLE = 'Waiting out 30 days';
export const STAT_FAILING = 'Failing';
export const WAITING_UNIT: Partial<Record<RetentionJob, string>> = {
  'sweep expired exports': 'exports',
  'purge removed photos': 'photos',
  'expire departed skaters photos': 'accounts',
};
export const WAITING_SUB: Partial<Record<RetentionJob, string>> = {
  'sweep expired exports': 'Past their expiry',
  'purge removed photos': 'Their 30 days are up',
  'expire departed skaters photos': 'Not swept this season',
};
export const PEOPLE = 'people';
export const PERSON = 'person';
export const firstDue = (day: string) => `Read-only · first due ${day}`;
export const NOBODY_WAITING = 'Nobody has asked';
/** Work its own walk retries: the failing pieces and the oldest one's day. */
export const failingUnit = (n: number) => (n === 1 ? 'piece' : 'pieces');
export const failingSinceSub = (day: string, nightly: boolean) =>
  `Since ${day} · ${nightly ? 'retried every night' : 'retried on each run'}`;
export const failingRetried = (nightly: boolean) =>
  nightly ? 'Retried every night by its own sweep' : 'Retried on each run by its own sweep';

// ── Account deletions ──────────────────────────────────────────────────────────────────────────

/** The irreversible job's note (the board's white rule), with the seventh step. */
export const DELETION_NOTE =
  'Asking to leave wipes the profile at once (name, photo, email, bio, home town, home location and drive-time bands) and makes the account read-only. Every hour after that, their words come off anything older than 30 days. Only the login waits out the 30 days, so canceling gives back the login, not what was wiped. Then this job runs seven steps, each its own transaction, and nothing it does comes back.';

export const DELETIONS = 'Account deletions';
export const LEAVING_LINK = 'Leaving';
export const COUNT_WAITING = 'Waiting';
export const COUNT_RUNNING = 'In progress';
export const COUNT_OVERDUE = 'Overdue';
export const COUNT_FINALIZED = 'Finalized';
export const LAST_30 = 'Last 30 days';
export const firstDueOn = (day: string) => `First due ${day}`;
export const NONE_WAITING = 'Nobody waiting';
export const NOT_STARTED = 'None running';
export const MID_CHAIN = 'Steps running now';
export const OVERDUE_SUB = 'A day past due';
export const NONE_OVERDUE = 'None past due';

export const WAITING_HEAD = 'Waiting out 30 days';
export const RUNNING_HEAD = 'In progress';
export const FINALIZED_HEAD = 'Finalized in the last 30 days';
/** A person the viewer may not see by handle. */
export const AN_ACCOUNT = 'An account';
/** A finalized chain: no person, ever. */
export const DELETED_ACCOUNT = 'Deleted account';
export const asked = (when: string) => `Asked ${when}`;
export const due = (when: string) => `due ${when}`;
export const started = (when: string) => `started ${when}`;
export const finished = (when: string) => `finished ${when}`;
/** A chain begun before its record existed: when it started isn't known. */
export const STARTED_UNKNOWN = 'started before records were kept';
export const atStage = (stage: string, n: number, of: number) => `at ${stage}, step ${n} of ${of}`;
export const NO_STAGE_YET = 'no step recorded yet';
/** More than the read lists. */
export const andMore = (n: number) => `and ${plural(n, 'more', 'more')} not listed`;
export const MORE_UNCOUNTED = 'and more not listed';

/** A finalized chain's counts, summed over its stages. */
export const ERASED = 'Erased';
export const REDACTED = 'Redacted';
export const KEPT_FOR_REPORT = 'Kept for a report';
export const NOTHING_TOUCHED = 'Nothing to clear';

// ── The seven steps ────────────────────────────────────────────────────────────────────────────

export const STEPS_HEAD = 'Seven steps, in order';
export const STEP_COLUMNS = { step: 'Step', what: 'What it does', leaves: 'Leaves' } as const;

export const STAGE_NAME: Readonly<Record<DeletionStage, string>> = {
  lock: 'Lock',
  redact: 'Redact',
  erase: 'Erase',
  tracks: 'Tracks',
  photos: 'Photos',
  consent: 'Consent',
  tombstone: 'Tombstone',
};

export const STAGE_WHAT: Readonly<Record<DeletionStage, string>> = {
  lock: 'Locks the account, even the few things it could still do while read-only (a block, a support message, an export), so nothing new lands behind the steps. From here it can’t be canceled',
  redact:
    'Clears what they wrote on anything that stays: post titles and text, report and thickness notes, hazard descriptions, access alert notes, photo captions, comments and flag notes. Deletes their edit history, their bounties, recordings they never published and uploads nothing uses',
  erase:
    'Deletes the private rows: their Strava connection and any Google Photos picker in progress, notifications, push tokens, saved lakes, blocks either way, support tickets, client signals, the days they opened the app, and any data export not emailed to them. One emailed and not yet expired stays for them to download',
  tracks:
    'Deletes every recording that isn’t on a visible report. A track on a visible report stays on the map, cut from its Strava activity and its photo links',
  photos:
    'Deletes uploads no report or hazard uses. Photos on a report or hazard stay, and so does one held for a moderation decision, with its caption, time and location taken off',
  consent:
    'Cuts each terms acceptance and Know Before You Go record from the account, to be deleted six years on',
  tombstone:
    'Replaces the name, username, birth date and sign-in, clears what’s left of the profile and deletes the login. Their reports now read Deleted skater',
};

export const STAGE_LEAVES: Readonly<Record<DeletionStage, string>> = {
  lock: 'Locked',
  redact: 'Redacted',
  erase: 'Erased',
  tracks: 'Erased or kept',
  photos: 'Erased or kept',
  consent: 'Cut from the account',
  tombstone: 'Deleted skater',
};

// ── What stays ─────────────────────────────────────────────────────────────────────────────────

export const STAYS_HEAD = 'What stays';
export const WHAT_STAYS: readonly { label: string; body: string }[] = [
  {
    label: 'Observations',
    body: 'Reports, thickness readings and hazards stay on the record, with no author and none of their words.',
  },
  {
    label: 'Hazard photos',
    body: 'Kept whole. A picture of a hazard is what the next skater on that shore needs to see.',
  },
  {
    label: 'Other photos',
    body: 'Expire with the season they were taken in, by the departed skaters’ sweep.',
  },
  {
    label: 'Audit trail',
    body: 'Moderation actions about them stay, with each moderator’s reason.',
  },
  {
    label: 'Consent records',
    body: 'Cut from the account, kept six years, then deleted. The Privacy page will say more once it’s built.',
  },
];

// ── The ruler ──────────────────────────────────────────────────────────────────────────────────

export const RULER_HEAD = 'How long things are kept';
export const RULER_LABEL =
  'How long each kind of thing is kept, and what happens when its time is up';
export const FATE_WORDS: Readonly<Record<RetentionFate, string>> = {
  erasesUser: 'Erases a user',
  deletedForGood: 'Deleted for good',
  markedExpired: 'Marked expired, row kept',
  neverSwept: 'Never swept',
};
export const SEASON_END = '1 July';
export const FOR_GOOD = 'For good';
/** The ruler's things, in this page's words (core's ids). */
export const RULER_THING: Readonly<Record<string, string>> = {
  oauthStates: 'OAuth states',
  pickerSessions: 'Picker sessions',
  weatherCache: 'Weather cache',
  forecastCache: 'Forecast cache',
  clientSignals: 'Client signals',
  accountDeletions: 'Account deletions',
  dataExports: 'Data exports',
  unattachedPhotos: 'Unattached photos',
  removedPhotos: 'Removed photos',
  supportEmailLedger: 'Support email ledger',
  bounties: 'Bounties',
  accessAlerts: 'Access alerts',
  bountyGateEvents: 'Bounty-ask log',
  notifications: 'Notifications',
  departedPhotos: 'Departed skaters’ photos',
  supportConversations: 'Resolved support tickets',
  accessAlertsSeason: 'Access alerts, if sooner',
  weatherArchive: 'Weather archive',
  hazardPhotos: 'Hazard photos',
  anonymizedReports: 'Reports, without their author',
};

// ── Legal holds, under the support clear-out (an admin's; drafts for the copy pass) ─────────────

export const LEGAL_HOLDS = 'Legal holds';
export const LEGAL_HOLDS_NONE = 'No conversation is being kept for a legal reason.';
/** The lifted ones whose records aren't cleared yet, most recently lifted first. */
export const LIFTED_HOLDS = 'Lifted holds';
/** Who placed a hold and when: "Kept by Sam Lee · 16 Dec 09:12". */
export const holdPlaced = (by: string | null, at: string) =>
  `Kept by ${by ?? 'a former staffer'} · ${at}`;
/** When the account it came from was deleted while it was kept. */
export const holdAccountGone = (at: string) => `Its account was deleted ${at}`;
/** Who lifted it and when, and whether that erased it. */
export const holdLifted = (by: string | null, at: string, erased: boolean) =>
  `Lifted by ${by ?? 'a former staffer'} · ${at}${erased ? ' · the conversation was erased' : ''}`;
/** *Open →* the conversation, while it still exists. */
export const HOLD_OPEN = 'Open';
export const HOLDS_FAILED = 'Legal holds didn’t load.';

// ── The reads' toasts (never inline) ───────────────────────────────────────────────────────────

export const WAITING_FAILED = 'What each sweep has waiting didn’t load.';
export const DELETIONS_FAILED = 'Account deletions didn’t load.';
