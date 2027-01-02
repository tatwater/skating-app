/**
 * **Every number the lake cams are tuned by, in one place.** The ages are the founder's (D733); the
 * rest are ours to move. Each rule's own file says what it does with them.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// --- What a skater is told (age.ts, shows.ts)
/** From here a picture is the *last picture*, in amber. */
export const PICTURE_LAST_MS = 6 * HOUR;
/** From here it's red, and the lake may have changed. */
export const PICTURE_OLD_MS = 24 * HOUR;
/** From here the picture comes off. */
export const PICTURE_GONE_MS = 72 * HOUR;
/** How far two clocks may differ before a time ahead of ours is no time at all. */
export const CAMERA_CLOCK_SLACK_MS = 5 * MINUTE;
/**
 * How long a stream we saw live is taken to be live without another look. Past it we can't say it is,
 * and a stream that ended replays old footage in the same player.
 */
export const VIDEO_TRUST_MS = 3 * HOUR;
/**
 * How long a camera counts as just added while its first picture hasn't changed: a night, since many
 * stop at dusk. Past it we can only say that we haven't seen it working.
 */
export const NEW_CAMERA_MS = DAY;

// --- A day back (day.ts)
/** How long an earlier picture is kept, and served. The founder's: it always holds the last afternoon. */
export const DAY_KEEP_MS = DAY;
/** One picture is kept from each half hour, and from each hour where it's a heavy one. */
export const DAY_EVERY_MS = 30 * MINUTE;
export const DAY_EVERY_HEAVY_MS = HOUR;
/** A picture file over this is heavy: somebody going back through a day of them is on a phone. */
export const DAY_HEAVY_BYTES = 400_000;
/** The most earlier pictures one camera has: any 24 hours touch this many half hours of the clock. */
export const MAX_DAY_PICTURES = DAY_KEEP_MS / DAY_EVERY_MS + 1;
/** Dusk, and dawn: how long after the sun has set we say it's dark there, and before it rises we stop. */
export const DARK_AFTER_SUNSET_MS = 30 * MINUTE;

// --- How the checker behaves (visits.ts, pace.ts, trouble.ts)
/** How often we visit an owner's server, unless the camera's row says otherwise, and its bounds. */
export const DEFAULT_CHECK_EVERY_MS = 10 * MINUTE;
/** The same for a road feed, which sends a whole state (15.7 MB for Vermont) for any of its cameras. */
export const ROAD_FEED_EVERY_MS = 30 * MINUTE;
export const MIN_CHECK_EVERY_MS = 5 * MINUTE;
export const MAX_CHECK_EVERY_MS = DAY;
/**
 * A camera's usual wait doubles each time its server turns us away, up to this, until it sends a picture.
 * What may pass by itself, a timeout or an error, never starts this, and doesn't end it.
 */
export const MAX_TURNED_AWAY_WAIT_MS = DAY;
/**
 * A picture file smaller than this is taken for blank or black, since nothing here decodes one
 * (D449). A guess from the file alone: a large black picture can pass it.
 */
export const TINY_PICTURE_BYTES = 5_000;
/** YouTube's rule is 30 days. Two are kept in hand, so a missed sweep doesn't break it. */
export const YOUTUBE_KEEP_MS = 28 * DAY;
/**
 * Once this many of the day's YouTube units (UTC, everybody's) are spent, a link a skater pastes isn't
 * asked about. Half of `YOUTUBE_LIST_UNITS_A_DAY`, so links alone never leave the checker too few to
 * look for a stream that has moved.
 */
export const YOUTUBE_UNITS_BEFORE_LINKS_STOP = 2_000;
/**
 * The most `search.list` calls in any 24 hours, all channels together: the schedule's, and with a staff
 * member's press. YouTube allows 100 a day, and counting back 24 hours keeps any day of theirs to it.
 */
export const YOUTUBE_SEARCHES_A_DAY = 80;
export const YOUTUBE_SEARCHES_WITH_STAFF = 100;
/**
 * The wait after a channel's first search that didn't settle it, doubled for each more, and its most.
 * No channel is ever searched again sooner than the first.
 */
export const SEARCH_WAIT_MS = HOUR;
export const MAX_SEARCH_WAIT_MS = 12 * HOUR;
/**
 * How soon a channel's list of videos is read again while one of its cameras is missing: at the next look
 * when others there are live, since a search leaves some out, and each half hour when nothing is. Each is
 * a little under the time it means, or a run a second early would wait for the one after.
 */
export const RELIST_ALIVE_MS = 9 * MINUTE;
export const RELIST_QUIET_MS = 25 * MINUTE;
/** And never sooner than this for the same cameras, whoever asks. */
export const RELIST_ASKED_MS = MINUTE;
/** The most pages of 50 read of one channel's videos, newest first, each page for two units. */
export const MAX_LIST_PAGES = 10;
/**
 * No list is begun once this many of the day's units (UTC) are spent. Any day of YouTube's, which starts at
 * midnight Pacific, holds parts of two of ours, so both together leave the 10,000 room for the streams
 * we hold.
 */
export const YOUTUBE_LIST_UNITS_A_DAY = 4_000;
/** The most pages of one search. Each costs one of the day's searches. */
export const MAX_SEARCH_PAGES = 3;
/** The change times kept to learn a pace from, newest last. */
export const MAX_KEPT_CHANGES = 20;
/** Changes needed before a pace is a pace. */
export const MIN_PACE_CHANGES = 4;
/** Late is this many usual intervals… */
export const LATE_INTERVALS = 3;
/** …and never sooner than this: we only look every ten minutes or so. */
export const LATE_FLOOR_MS = 30 * MINUTE;
/** The newest looks kept for staff. */
export const MAX_KEPT_CHECKS = 50;
/** How often a stream still live is written down as live: each write re-runs every open page's query. */
export const CONFIRM_LIVE_EVERY_MS = HOUR;
/** The least time between two requests to one owner's server (Lake Morey's `robots.txt` asks for it). */
export const SAME_HOST_GAP_MS = 10_000;
/** The longest a look should take. One with no answer after this was cut off. */
export const LOOK_TAKES_MS = 3 * MINUTE;
/** How long one run goes on starting visits. What it didn't reach is still due at the next. */
export const PICTURE_RUN_MS = 5 * MINUTE;
/** Looks in a row without a picture before a camera is dark: one failure is a passing one. */
export const DARK_AFTER_FAILURES = 3;
/** And this long since its last picture: one that answers now and then isn't dark. */
export const DARK_AFTER_MS = 2 * HOUR;
/** How long after a look that failed the one retry waits, so it meets its server at another moment. */
export const RETRY_LOOK_MS = 35_000;
/** The most kept of what came in place of a picture. */
export const MAX_ANSWER_HINT_CHARS = 120;
/** A certificate with less than this left is trouble. */
export const CERTIFICATE_WARN_MS = 14 * DAY;
/** How long a sudden change in a picture's size stays in front of staff. */
export const SIZE_CHANGED_FOR_MS = DAY;
/** Dark this long, a camera is listed for staff, in case it has moved. Sooner, it may be a storm. */
export const DARK_FOR_STAFF_MS = 7 * DAY;
/** What a picture camera's uptime is measured over. */
export const UPTIME_WINDOW_MS = 30 * DAY;

// --- The map (view.ts)
export const MIN_VIEW_WIDTH_DEG = 10;
export const MAX_VIEW_WIDTH_DEG = 360;
export const DEFAULT_VIEW_WIDTH_DEG = 60;
/** How far the wedge reaches. It says which way, never how far the camera sees. */
export const VIEW_WEDGE_METERS = 400;
/** Cameras this close share one mark. */
export const SAME_SPOT_METERS = 30;

// --- Which cameras keep a lake active (holds.ts)
/**
 * A camera not seen working for this long no longer keeps its lake active through July. A day over a
 * year: one working on 1 July still counts at the next, leap years too.
 */
export const CAMERA_HOLDS_LAKE_MS = 366 * DAY;

// --- How many, and how long
/** The most cameras staff may add to one water body. A merge may leave a lake with more. */
export const MAX_LAKE_CAMS_PER_BODY = 24;
/** The most cameras in all, staff-only rows included: what lets a read take every row. */
export const MAX_LAKE_CAMS = 500;
export const MAX_CAMERA_NAME_CHARS = 80;
export const MAX_CAMERA_PLACE_CHARS = 120;
export const MAX_CAMERA_OWNER_CHARS = 120;
export const MAX_CAMERA_CREDIT_CHARS = 200;
export const MAX_CAMERA_NOTE_CHARS = 500;
export const MAX_CAMERA_ADDRESS_CHARS = 2_000;
/** What an owner may write when they ask about their camera. With our own words it still fits a ticket. */
export const MAX_CAMERA_ASK_CHARS = 2_000;
