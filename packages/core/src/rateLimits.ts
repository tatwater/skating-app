/**
 * **Per-person limits and the shared ceilings** (B07-2): every knob in one settings block, the window
 * math, and the words a refusal says.
 *
 * ## The rule
 *
 * A limit is *at most `max` in any `windowMs`*, counted per person and action: a rolling window, not
 * a calendar day, so "20 a day" never lets 20 at 11:59 PM and 20 more at midnight through. The state
 * is the times of the counted acts still inside the window (a list no longer than `max`), and a
 * refusal knows exactly when the oldest one ages out, which is when it says to try again.
 *
 * Staff (moderators and admins) are exempt from these (`limitExempt`), never from the ceilings.
 *
 * ## The ceilings
 *
 * {@link CEILINGS} are a UTC day's calls to a shared outside service, every caller counted, crons
 * included (the meter, `externalApiCalls`). A ceiling refuses only what a person asked for and can
 * live without for the rest of the day; safety work (the hazard weather refresh, the weather alerts)
 * keeps running past it.
 *
 * ## Tuning
 *
 * A number changes here and nowhere else: the server's limiter, its guard and the words all read
 * this block.
 */

import { OPEN_METEO_PAID_TRIGGER_PER_DAY } from './openMeteoQuota';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** One limit: at most `max` counted acts in any `windowMs`. */
export interface LimitRule {
  max: number;
  windowMs: number;
}

/**
 * **The settings block.** The first eight are the founder's (2026-12-17, "generous and sufficient");
 * the rest are proposed for paths that had no bound of their own and wait on a ruling (B07-2's report).
 */
export const LIMITS = {
  /** Setting a home or a travel base: each one asks OpenRouteService for drive-time bands. */
  baseChange: { max: 10, windowMs: DAY_MS },
  /** Address suggestions while typing a home (Geoapify). */
  addressSuggest: { max: 100, windowMs: DAY_MS },
  /** Weather fetched from Open-Meteo because nothing cached had it; a cache hit costs nothing. */
  weatherMiss: { max: 200, windowMs: DAY_MS },
  /** Reports, counted as reports: a post of three costs three, through either create. */
  report: { max: 20, windowMs: DAY_MS },
  /** Upload addresses: 60 photos an hour, each a full image and a thumbnail. */
  photoUpload: { max: 120, windowMs: HOUR_MS },
  comment: { max: 30, windowMs: HOUR_MS },
  /** New flags; flagging the same thing again while it is open costs nothing. */
  flag: { max: 20, windowMs: DAY_MS },
  /** A whole-account export, and the email that says it is ready. */
  dataExport: { max: 1, windowMs: DAY_MS },

  // ── Proposed, for a ruling ────────────────────────────────────────────────────────────────────
  /**
   * A hazard's photos, counted apart from every other photo so a skater who has posted a lot of
   * photos can still put a picture on a hazard (D3: nothing stands in front of a hazard). The same
   * sixty an hour; an old phone build that doesn't say "hazard" counts under `photoUpload`.
   */
  hazardPhotoUpload: { max: 120, windowMs: HOUR_MS },
  /** Asks for a lake or a bay: each admit asks the national catalog, and each is an Inbox item. */
  corpusRequest: { max: 20, windowMs: DAY_MS },
  /** Starting a Google Photos pick (one consent and one picker session at Google). */
  googlePhotosPick: { max: 20, windowMs: DAY_MS },
  /** Photos fetched from a pick, each up to 8 MB through the server (a pick holds at most 50). */
  googlePhotosFetch: { max: 300, windowMs: HOUR_MS },
  /** Confirming a group-reply address: each asks Clerk, whose API limit the whole app shares. */
  groupReplyConfirm: { max: 20, windowMs: DAY_MS },
  /** Starting a group-reply address change: each sets off a code email (B07-7, D475). */
  groupReplyBegin: { max: 20, windowMs: DAY_MS },
  /** Sending a skate to Strava: the app's Strava quota is one for everyone. */
  stravaPush: { max: 10, windowMs: DAY_MS },
  /**
   * Telling a person's other tabs that *Sign out everywhere else* ended some sessions (B08): each
   * has every tab they have open ask Clerk once. Past it the sign-outs still happen, only slower to
   * show.
   */
  sessionNudge: { max: 20, windowMs: DAY_MS },
  /** Moving or redrawing a hazard already posted: each save keeps the drawing it replaced. */
  hazardReshape: { max: 60, windowMs: DAY_MS },
  /**
   * Opens of lake cams, **all of them together**: a limit for each camera would be a record of who
   * opened which. Past it an open isn't counted, and the camera plays all the same. `lakeCams.countOpen`
   * counts it by the clock's ten minutes instead of rolling, to keep no moment of an open.
   */
  cameraOpen: { max: 60, windowMs: 10 * MINUTE_MS },
  /** Asking YouTube about a link somebody is sending in: one unit of our daily 10,000 each. */
  cameraLinkCheck: { max: 40, windowMs: DAY_MS },
  /**
   * Earlier pictures of lake cams looked at, all cameras together and counted by the clock as `cameraOpen`
   * is: five cameras' whole days in ten minutes, far past anyone planning a skate.
   */
  cameraEarlier: { max: 240, windowMs: 10 * MINUTE_MS },
} as const satisfies Record<string, LimitRule>;

export type LimitAction = keyof typeof LIMITS;
/** The block's keys, as a tuple a validator takes (a test holds it to `LIMITS`). */
export const LIMIT_ACTIONS = [
  'baseChange',
  'addressSuggest',
  'weatherMiss',
  'report',
  'photoUpload',
  'comment',
  'flag',
  'dataExport',
  'hazardPhotoUpload',
  'corpusRequest',
  'googlePhotosPick',
  'googlePhotosFetch',
  'groupReplyConfirm',
  'groupReplyBegin',
  'stravaPush',
  'sessionNudge',
  'hazardReshape',
  'cameraOpen',
  'cameraLinkCheck',
  'cameraEarlier',
] as const satisfies readonly LimitAction[];

export function isLimitAction(value: string): value is LimitAction {
  return Object.hasOwn(LIMITS, value);
}

/** The shared services a ceiling guards, by their meter's provider key (`externalApiCalls.provider`). */
export const CEILING_PROVIDERS = ['ors', 'geoapify', 'open-meteo'] as const;
export type CeilingProvider = (typeof CEILING_PROVIDERS)[number];

/**
 * **Drive-time zones: every number of what we ask OpenRouteService for, and when** (D514). Isochrones
 * have a quota of their own there, smaller than walking directions' (which this doesn't cover).
 *
 * `perDay` is 450 because HeiGIT's free plan publishes **500 isochrones a day, 20 a minute**; the rest
 * is headroom. The founder is confirming the 500 on the provider's dashboard: if it is another number,
 * change `perDay` here. One deployment counts only its own requests, and dev shares production's key.
 *
 * Everything that asks draws on `perDay` ({@link isochroneRefusal}, checked and counted in one
 * transaction before each request), so together they never pass it:
 *
 * | Who asks | How much of the day |
 * |---|---|
 * | a person's own change of home or travel base | all but what's still kept for the daily retry |
 * | the two quick retries, and the by-hand recovery run | the same, less `keptForPeople` |
 * | the daily retry | its own `keptForDailyRetry` whatever else happened, then as the quick retries |
 */
export const ISOCHRONES = {
  /** The day's ceiling, everyone together. */
  perDay: 450,
  /** Of it, what only the daily retry may use, so the longest waiting are asked for every day. */
  keptForDailyRetry: 50,
  /** Of it, what no retry and no recovery run may touch. */
  keptForPeople: 100,
  /** How many people a run of the daily retry asks for at most. */
  dailyRetries: 200,
  /** The daily retry's pace: 5 a minute. With the recovery's 10, that leaves people 5 of the 20. */
  dailyRetryGapMs: 12_000,
  /** The recovery run's pace: 10 a minute. */
  recoveryGapMs: 6_000,
  /** Failures in a row that say it's the service and not the person: the recovery run stops. */
  recoveryStopsAfter: 10,
  /**
   * How long after the first and second failure in a row the next try comes; the third parks it for the
   * daily retry. The first outlasts the per-minute quota (a 429), the second a short outage.
   */
  retryWaitsMs: [5 * 60_000, 60 * 60_000],
  /** Up to this share is added to each wait, so those that failed together don't come back together. */
  retryJitter: 0.2,
  /** A failure whose quick retry hasn't come by now has lost it, so the daily retry takes it. */
  lostAfterMs: 6 * HOUR_MS,
  /**
   * How long after the service says its own quota is spent (a 403) no retry and no recovery run asks.
   * Not the rest of our day: its day doesn't turn over when ours does.
   */
  refusedForMs: 3 * HOUR_MS,
  /** How long after a change its zones are checked for a recompute that never finished. */
  checkAfterMs: 10 * 60_000,
  /** How long one request may take. */
  timeoutMs: 15_000,
} as const;

/** The day's counts for {@link ISOCHRONES}, by their meter's provider key. */
export const ISOCHRONE_METERS = {
  /** Every isochrone asked for: the one the ceiling and the Cost Ledger read. */
  asked: 'ors',
  /** Those of them the daily retry asked for. */
  byDailyRetry: 'ors-daily-retry',
  /** Those the service refused for its day's quota (a 403); the row's `updatedAt` is the last. */
  refused: 'ors-refused',
} as const;

export interface IsochronesSpent {
  asked: number;
  byDailyRetry: number;
  /** Whether the service said its own quota was spent within `refusedForMs`. */
  refused: boolean;
}

/** Who an isochrone is for: a person's own change, a quick retry or the recovery run, or the daily one. */
export type IsochroneAsker = 'person' | 'retry' | 'dailyRetry';

/** What is still kept for the daily retry today. */
export function keptForDailyRetry(byDailyRetry: number): number {
  return Math.max(0, ISOCHRONES.keptForDailyRetry - byDailyRetry);
}

/**
 * **Whether one more isochrone may be asked for today**: `null`, or why not. `quotaSpent` is the
 * service's own word (a 403 lately), which holds what we ask on our own account; a person's change
 * still tries. `dayLine` is ours.
 */
export function isochroneRefusal(
  asker: IsochroneAsker,
  spent: IsochronesSpent,
): 'quotaSpent' | 'dayLine' | null {
  if (asker !== 'person' && spent.refused) return 'quotaSpent';
  if (spent.asked >= ISOCHRONES.perDay) return 'dayLine';
  const kept = keptForDailyRetry(spent.byDailyRetry);
  if (asker === 'dailyRetry' && kept > 0) return null;
  const line = ISOCHRONES.perDay - kept - (asker === 'person' ? 0 : ISOCHRONES.keptForPeople);
  return spent.asked < line ? null : 'dayLine';
}

/**
 * **The ceilings**, a UTC day each: OpenRouteService (isochrones only, {@link ISOCHRONES}) and
 * Geoapify in requests, Open-Meteo in the weighted calls it bills (the meter's `weightedCalls`; D158's
 * line, so the weather page's guard and this one are one number).
 */
export const CEILINGS: Readonly<Record<CeilingProvider, number>> = {
  ors: ISOCHRONES.perDay,
  geoapify: 2_500,
  'open-meteo': OPEN_METEO_PAID_TRIGGER_PER_DAY,
};

/**
 * **Room the cron's weather repair leaves for people**, in weighted Open-Meteo calls (B07-2): the
 * partial-day repair stops this far short of the Open-Meteo ceiling, so a catch-up day can't spend
 * the line skaters' own weather is refused at. Days it leaves partial wait for the next run.
 */
export const OPEN_METEO_REPAIR_HEADROOM = 1_000;

/** The day's weighted calls the partial-day repair never spends past: the ceiling less its headroom. */
export const OPEN_METEO_REPAIR_LINE = CEILINGS['open-meteo'] - OPEN_METEO_REPAIR_HEADROOM;

/** What a ceiling counts on the meter's row: requests, or Open-Meteo's weighted calls. */
export const CEILING_UNIT: Readonly<Record<CeilingProvider, 'calls' | 'weightedCalls'>> = {
  ors: 'calls',
  geoapify: 'calls',
  'open-meteo': 'weightedCalls',
};

/** The UTC midnight after `nowMs`, when a ceiling's day ends. */
export function nextUtcDayMs(nowMs: number): number {
  return (Math.floor(nowMs / DAY_MS) + 1) * DAY_MS;
}

/** Whether a day's metered count has reached its ceiling. */
export function ceilingReached(provider: CeilingProvider, counted: number): boolean {
  return counted >= CEILINGS[provider];
}

// ── The window ──────────────────────────────────────────────────────────────────────────────────

export type TakeDecision =
  | {
      ok: true;
      /** The counted times to store: the window's, plus `cost` at `at`, oldest first. */
      stamps: number[];
      /** The time the take was counted at (see {@link decideTake}). */
      at: number;
      /** When the newest stamp leaves the window: past this the row holds nothing. */
      expiresAt: number;
    }
  | {
      ok: false;
      /** When enough of the window ages out for this take to fit; `null` when it never can. */
      retryAt: number | null;
      /** The window's stamps, pruned; a refusal writes nothing, so this is for the caller to read. */
      stamps: number[];
    };

/**
 * **Decide one take** of `cost` against the stored `stamps` at `now`.
 *
 * - **The clock never runs backwards.** The take counts at `max(now, newest stamp)`: a server whose
 *   clock is a few milliseconds behind the last one's can't prune by an earlier time and reopen what
 *   the later clock had counted. A stamp is never later than the newest real time by more than that
 *   skew.
 * - A stamp leaves the window once `at - stamp >= windowMs`: a window of a day is exactly a day.
 * - A refusal writes nothing, so a refused try never pushes the retry time later.
 * - A cost above `max` can never fit: refused with `retryAt: null`.
 */
export function decideTake(
  stored: readonly number[],
  now: number,
  cost: number,
  rule: LimitRule,
): TakeDecision {
  if (!Number.isInteger(cost) || cost < 0) throw new Error('A limit cost is a whole number');
  const newest = stored.length > 0 ? Math.max(...stored) : Number.NEGATIVE_INFINITY;
  const at = Math.max(now, newest);
  // Nothing to count changes nothing: pruning here, with no stamp of its own left behind, would
  // lose the floor the newest stamp keeps for the next take's clock.
  if (cost === 0) {
    const kept = [...stored].sort((a, b) => a - b);
    return { ok: true, stamps: kept, at, expiresAt: Math.max(at, newest) + rule.windowMs };
  }
  const stamps = stored.filter((t) => at - t < rule.windowMs).sort((a, b) => a - b);
  if (cost > rule.max) return { ok: false, retryAt: null, stamps };
  const over = stamps.length + cost - rule.max;
  if (over <= 0) {
    const next = [...stamps, ...Array.from({ length: cost }, () => at)];
    return { ok: true, stamps: next, at, expiresAt: at + rule.windowMs };
  }
  // The `over` oldest must age out: the last of them leaves at its time plus the window.
  const leaving = stamps[over - 1] as number;
  return { ok: false, retryAt: leaving + rule.windowMs, stamps };
}

/**
 * **Count a take that is never refused** (B07-2, D3): a report that files a hazard is counted toward
 * the day's reports like any other, but nothing may hold it back. The window's stamps plus `cost` at
 * `at`, keeping only the newest `max`, so the stored list stays as short as {@link decideTake}'s (and
 * the next refusal's retry time is the one the newest acts imply).
 */
export function countTake(
  stored: readonly number[],
  now: number,
  cost: number,
  rule: LimitRule,
): { stamps: number[]; at: number; expiresAt: number } {
  const decision = decideTake(stored, now, cost, rule);
  if (decision.ok) return decision;
  const at = Math.max(now, ...stored);
  const stamps = [...decision.stamps, ...Array.from({ length: cost }, () => at)].slice(-rule.max);
  return { stamps, at, expiresAt: at + rule.windowMs };
}

// ── The words ──────────────────────────────────────────────────────────────────────────────────

/** The refusal's code: the clients read it (`isLimitRefusal`), every one shows its `message`. */
export const LIMIT_REFUSAL_CODE = 'rate_limited';

/** What a refusal carries in its `ConvexError`'s data. */
export type LimitRefusal = {
  code: typeof LIMIT_REFUSAL_CODE;
  message: string;
  /** The action (a person's limit) or the provider (a ceiling). */
  limit: LimitAction | CeilingProvider;
  /** When it can be tried again; `null` when it never can as asked. */
  retryAt: number | null;
};

/** Whether a `ConvexError`'s data is a limit's refusal. */
export function isLimitRefusal(data: unknown): data is LimitRefusal {
  return (
    typeof data === 'object' &&
    data !== null &&
    (data as { code?: unknown }).code === LIMIT_REFUSAL_CODE &&
    typeof (data as { message?: unknown }).message === 'string'
  );
}

/**
 * A limit's refusal inside a thrown error — a `ConvexError` (matched by name, as core's
 * `flushErrorMessage` does, so core needs no Convex) whose data is one — else `null`. For a client
 * whose own catch says something generic: the refusal's words go in a toast instead.
 */
export function limitRefusalIn(error: unknown): LimitRefusal | null {
  if (!(error instanceof Error) || error.name !== 'ConvexError' || !('data' in error)) return null;
  const data = (error as { data?: unknown }).data;
  return isLimitRefusal(data) ? data : null;
}

/**
 * "in a minute", "in about 20 minutes", "in about an hour", "in about 5 hours": how long until
 * `retryAt`, in words that need no time zone. Rounded up, so it is never sooner than true.
 */
export function waitWords(retryAt: number, now: number): string {
  const ms = Math.max(0, retryAt - now);
  if (ms <= MINUTE_MS) return 'in a minute';
  if (ms < HOUR_MS) {
    const minutes = Math.ceil(ms / MINUTE_MS);
    const rounded = minutes <= 10 ? minutes : Math.ceil(minutes / 5) * 5;
    return rounded >= 60 ? 'in about an hour' : `in about ${rounded} minutes`;
  }
  const hours = Math.ceil(ms / HOUR_MS);
  return hours === 1 ? 'in about an hour' : `in about ${hours} hours`;
}

const PERSON_WORDS: Readonly<Record<LimitAction, (when: string) => string>> = {
  baseChange: (when) =>
    `You've changed your home or travel base a lot today. You can change it again ${when}.`,
  addressSuggest: (when) => `Address search needs a rest. Try it again ${when}.`,
  weatherMiss: (when) => `You've looked up a lot of weather today. More will load ${when}.`,
  report: (when) =>
    `You've posted a lot of reports today. Your post is kept, and you can send it ${when}.`,
  photoUpload: (when) => `You've added a lot of photos this hour. You can add more ${when}.`,
  // The apps post the hazard without the photos and say so (`photosLeftOutWords`); these words are
  // for any other caller of the limit.
  hazardPhotoUpload: (when) =>
    `You've added a lot of hazard photos this hour. Hazards still post, and photos can go with them again ${when}.`,
  comment: (when) => `You've commented a lot this hour. You can comment again ${when}.`,
  flag: (when) => `You've flagged a lot today. You can flag again ${when}.`,
  dataExport: (when) => `You can ask for one export a day. The next one can start ${when}.`,
  corpusRequest: (when) => `You've sent in a lot of requests today. You can send more ${when}.`,
  googlePhotosPick: (when) =>
    `You've opened Google Photos a lot today. You can open it again ${when}.`,
  googlePhotosFetch: (when) =>
    `That's a lot of photos from Google Photos this hour. You can add more ${when}.`,
  groupReplyConfirm: (when) =>
    `That's a lot of tries to confirm an address today. You can try again ${when}.`,
  // Each code sent counts, a resend included, so the line is about codes, not address changes.
  groupReplyBegin: (when) => `That's a lot of codes for one day. You can send another ${when}.`,
  stravaPush: (when) => `You've sent a lot to Strava today. You can send more ${when}.`,
  // The sign-outs have happened by the time this is said, so it says so first.
  sessionNudge: (when) =>
    `Your other devices are signed out, but may take a few minutes to show it. They'll show it right away again ${when}.`,
  hazardReshape: (when) =>
    `You've redrawn a lot of hazards today. They're on the map as they were, and you can change them again ${when}.`,
  // Nobody is told: the count is ours, and the camera has opened.
  cameraOpen: (when) => `You've opened a lot of cameras. We'll count more ${when}.`,
  // Nobody is told: the link can be sent without the look.
  cameraLinkCheck: (when) => `You’ve checked a lot of links today. We can look again ${when}.`,
  cameraEarlier: (when) => `You've looked back through a lot of pictures. You can go on ${when}.`,
};

/**
 * What a person hears when a hazard, or a post that files one, went up without the photos a limit
 * held back (B07-2, D3): the hazard never waits for its pictures. A hazard can't take photos after
 * it is posted, so those are gone; a report's can be added by editing it. The app's own copies are
 * freed with the sent draft, so the words point at the person's own photos: every photo either app
 * takes comes from them (the phone's library picker, its share sheet and the library scan; the
 * web's file picker and Google Photos), never from a camera of the app's own.
 */
export function photosLeftOutWords(what: 'hazard' | 'post', count: number): string {
  const which = count === 1 ? 'One photo' : `${count} photos`;
  return what === 'hazard'
    ? `Your hazard is up. ${which} didn't go with it, since you've added a lot of hazard photos this hour.`
    : `Your post is up. ${which} didn't go with it, since you've added a lot of photos this hour. You can add ${count === 1 ? 'it' : 'them'} from your photos later by editing your report.`;
}

/** What a person hears when the cost can never fit (a post holding more reports than a day allows). */
const TOO_BIG: Readonly<Partial<Record<LimitAction, string>>> = {
  report: 'That post has more reports than a day allows. Split it into smaller posts.',
};

/** The refusal for a person's limit: the words, with when to try again. */
export function limitRefusal(
  action: LimitAction,
  retryAt: number | null,
  now: number,
): LimitRefusal {
  const message =
    retryAt === null
      ? (TOO_BIG[action] ?? 'That is more than a day allows in one go.')
      : PERSON_WORDS[action](waitWords(retryAt, now));
  return { code: LIMIT_REFUSAL_CODE, message, limit: action, retryAt };
}

const CEILING_WORDS: Readonly<Record<CeilingProvider, (when: string) => string>> = {
  ors: (when) =>
    `Drive times are taking a break for today. You can change your home or travel base again ${when}.`,
  geoapify: (when) => `Address search is taking a break for today. Try it again ${when}.`,
  'open-meteo': (when) => `Weather lookups are taking a break for today. They'll be back ${when}.`,
};

/** The refusal for a reached ceiling: back at the next UTC midnight. */
export function ceilingRefusal(provider: CeilingProvider, now: number): LimitRefusal {
  const retryAt = nextUtcDayMs(now);
  return {
    code: LIMIT_REFUSAL_CODE,
    message: CEILING_WORDS[provider](waitWords(retryAt, now)),
    limit: provider,
    retryAt,
  };
}
