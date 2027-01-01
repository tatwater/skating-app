/**
 * **The caps on free text that lands in an audit row, or on a row a read must bound** (B01-3h,
 * founder-approved): a lake's or a place's name, a URL, a catalog's machine id, a launch's walk.
 * Each is enforced at its own writers — a moderator's write is refused with a plain message; an
 * import skips the row and counts it, never failing the campaign on one bad row. Where a writer
 * already holds a stricter cap (a landmark's name at 80, a launch's at 60, a request's at 80, a link's
 * label at 80, a moderator's alias at 120), the stricter one stands.
 *
 * Rows written before the caps keep working everywhere (reads, undo, merges): nothing refuses a
 * stored value, and a read that charges a row charges its real size.
 */

/** A lake's, bay's, lot's or place's name, and each alias — the most any writer stores. */
export const MAX_PLACE_NAME_CHARS = 200;

/** A link's URL — the length browsers and servers reliably carry. */
export const MAX_URL_CHARS = 2_048;

// The stricter caps a writer holds, each defined once here so a page that takes the text caps its
// field with the very number the server refuses past (B01-3o), never a copy of it.

/** A landmark's name and each of its other spellings — a place name, not a sentence. */
export const MAX_LANDMARK_NAME_LENGTH = 80;

/** A place on the lake in a skater's own words, where they can't put it on the map: a phrase. */
export const MAX_WHERE_WORDS_CHARS = 120;

/** A body's reference link's label. Long enough for an association's real name. */
export const MAX_REFERENCE_LINK_LABEL = 80;

/** One alias a moderator adds to a body. */
export const MAX_MODERATOR_ALIAS_CHARS = 120;

/**
 * A skater's note on a request, a moderator's note declining one, and a moderator's note dismissing
 * a corpus name (kept to this many characters on its row) — one sentence.
 */
export const MAX_REQUEST_NOTE_LENGTH = 280;

/** A staffer's note on a support ticket (B01-5f) — staff-only, a few paragraphs at most. */
export const MAX_SUPPORT_NOTE_LENGTH = 2_000;

/**
 * Why an admin keeps a support conversation for a legal reason (B06, D458): staff-only, who it's from
 * and what it's kept for, in a few sentences. The one prose field of a hold's record.
 */
export const MAX_LEGAL_HOLD_NOTE_LENGTH = 500;

/**
 * A support ticket's body, as the person wrote it (trimmed) — enough for a real report, capped so it
 * stays an inbox row, not an essay. A Feedback ticket holds the stricter {@link MAX_FEEDBACK_LENGTH}.
 */
export const MAX_SUPPORT_BODY_LENGTH = 5_000;

/** A Feedback ticket's body (B06) — a few paragraphs; the form counts down near the end. */
export const MAX_FEEDBACK_LENGTH = 2_000;

/** A staffer's email reply on a support ticket (B01-5f) — the ticket body's own cap. */
export const MAX_SUPPORT_REPLY_LENGTH = MAX_SUPPORT_BODY_LENGTH;

/**
 * The page a ticket was filed from (B06): a pathname only — it starts with `/` and carries no query
 * string and no hash, so nothing a URL's search or fragment holds rides along.
 */
export const MAX_SUPPORT_ROUTE_LENGTH = 200;

/** The screen a ticket was filed from (B06), `<width>x<height>` — `99999x99999` at the most. */
export const MAX_SUPPORT_VIEWPORT_LENGTH = 11;

/**
 * A ticket's app version, platform and device model, each — labels a client fills in by itself
 * (`1.4.2`, `android`, `Pixel 8`; the web sends `web` for both of the first two when the build
 * carries no version). Far past any real one, so no client is refused; capped so a ticket's row
 * stays the size its reads are budgeted for.
 */
export const MAX_SUPPORT_CONTEXT_LABEL_LENGTH = 100;

/**
 * A ticket's Sentry event id — 32 hex characters as Sentry issues it (36 with a UUID's dashes);
 * this is twice that.
 */
export const MAX_SUPPORT_SENTRY_EVENT_ID_LENGTH = 64;

/**
 * What a ticket's pathname may not hold anywhere: a backslash, whitespace, `?` or `#`, and any
 * character in Unicode's control (`Cc`: C0, DEL and C1) or format (`Cf`) categories — the bidi
 * overrides and isolates (U+202A–U+202E, U+2066–U+2069) among them, which could make the console's
 * path line read reversed, and the invisible ones (U+200B, U+FEFF) that would hide in it.
 */
const SUPPORT_ROUTE_FORBIDDEN = /[\\\s\p{Cc}\p{Cf}?#]/u;

/**
 * Whether `route` is a ticket's pathname as the server stores it: one leading `/` (never `//`, which
 * a browser reads as another host), no backslash (which some read as a slash), no whitespace,
 * control or format character, no `?` or `#`, within its cap. The console shows a route as text, never as a
 * link, but this does not lean on that.
 */
export function isSupportRoute(route: string): boolean {
  return (
    route.length <= MAX_SUPPORT_ROUTE_LENGTH &&
    route.startsWith('/') &&
    !route.startsWith('//') &&
    !SUPPORT_ROUTE_FORBIDDEN.test(route)
  );
}

/** Whether `viewport` is a ticket's screen size as the server stores it: digits `x` digits, within its cap. */
export function isSupportViewport(viewport: string): boolean {
  return viewport.length <= MAX_SUPPORT_VIEWPORT_LENGTH && /^\d+x\d+$/.test(viewport);
}

/** A launch's name — a label on a map pin, not a description. */
export const MAX_PUT_IN_NAME_LENGTH = 60;

/**
 * A moderator's note on a dormant body: it renders in the drawer, so it gets the same ceiling as an
 * access note.
 */
export const MAX_STANDING_NOTE_LENGTH = 160;

/** A moderator's note on a known feature (a spring, a gas hole): it shows on the lake, one sentence. */
export const MAX_BODY_FEATURE_NOTE_LENGTH = 280;

/**
 * A catalog's machine id for a row (`node/123`, `way/…`, a GNIS or NHD key, `osm:relation/…`) —
 * every format ingested is under 40 characters; this is three times that.
 */
export const MAX_EXTERNAL_ID_CHARS = 128;

/**
 * The total length of one landmark's catalog ids (the sum of their characters) — bounded by length,
 * never by count: a waterway the ETL stitches from many ways carries one id per way (the largest
 * measured on dev, 142 ids, is about 3,550 characters; this is over four times that). Whatever their
 * count, a landmark's ids weigh at most this many characters.
 */
export const MAX_LANDMARK_EXTERNAL_ID_CHARS = 16_384;

/**
 * The catalog ids a landmark keeps, oldest first as given: every one while their total length fits
 * {@link MAX_LANDMARK_EXTERNAL_ID_CHARS}; past it, the newest that fit — an id the catalogs still use
 * outranks one that left them — and how many were dropped. Repeats are folded first, each at its
 * *last* (newest) place: a stored id this run's catalogs repeat is this run's, not the stored list's
 * oldest — or a row past the total would drop a different slice every run, and a still-used id
 * could go while one that left the catalogs stays. One rule for every writer of a landmark's ids
 * (the load, a merge's fold).
 */
export function landmarkIdsToKeep(ids: readonly string[]): { kept: string[]; dropped: number } {
  const distinct = [...new Set([...ids].reverse())].reverse();
  let total = 0;
  let from = distinct.length;
  while (from > 0) {
    const next = total + (distinct[from - 1] as string).length;
    if (next > MAX_LANDMARK_EXTERNAL_ID_CHARS) break;
    total = next;
    from--;
  }
  return { kept: distinct.slice(from), dropped: from };
}

/**
 * Points a launch's walk keeps — a route from a lot to the shore; a longer one is thinned to this,
 * its first and last points kept (a drawing, so never skipped).
 */
export const MAX_APPROACH_PATH_POINTS = 256;

/**
 * Why `name` is too long for its `what`, or `null` — measured as given, padding included, since some
 * writers store the string as it arrived (Greptile on #131).
 */
export function nameTooLong(name: string, what: string): string | null {
  const n = name.length;
  return n > MAX_PLACE_NAME_CHARS
    ? `${what} is ${n} characters; keep it to ${MAX_PLACE_NAME_CHARS}.`
    : null;
}

/** Whether a catalog id is within its cap. */
export function externalIdFits(id: string): boolean {
  return id.length <= MAX_EXTERNAL_ID_CHARS;
}

/** A walk thinned to at most {@link MAX_APPROACH_PATH_POINTS}, its first and last points kept. */
export function thinPath<P>(path: readonly P[]): P[] {
  const max = MAX_APPROACH_PATH_POINTS;
  if (path.length <= max) return [...path];
  const out: P[] = [];
  for (let i = 0; i < max; i++) {
    out.push(path[Math.round((i * (path.length - 1)) / (max - 1))] as P);
  }
  return out;
}

// ── Email in and out (B06) ───────────────────────────────────────────────────────────────────────
//
// Every piece of a received email is a stranger's text, so each one stored or sent back out has a
// cap here; `supportEmail/` holds the functions that apply them.

/** An emailed ticket's or answer's body, after HTML is turned to text — a forwarded thread fits. */
export const MAX_INBOUND_BODY_LENGTH = 20_000;

/** An email address, trimmed and lowercased — RFC 5321's 64 + 1 + 255. */
export const MAX_EMAIL_ADDRESS_LENGTH = 320;

/** The display name in a `From` header, control characters removed. */
export const MAX_EMAIL_NAME_LENGTH = 120;

/** An email's subject, as stored and as sent back in a reply's `Re:`. */
export const MAX_EMAIL_SUBJECT_LENGTH = 200;

/** How many attachments that were not kept a ticket or message lists. */
export const MAX_DROPPED_ATTACHMENTS = 10;

/** A listed attachment's file name. */
export const MAX_ATTACHMENT_FILENAME_LENGTH = 200;

/** A listed attachment's content type. */
export const MAX_ATTACHMENT_TYPE_LENGTH = 100;

/** How many message ids a reply's `References` header carries, newest last. */
export const MAX_EMAIL_REFERENCES = 10;

/** A `Message-ID`, angle brackets included — inside RFC 5322's 998-character line. */
export const MAX_MESSAGE_ID_LENGTH = 995;

/** A ticket's reply token: 16 random bytes as lowercase base 32, unpadded. */
export const THREAD_TOKEN_LENGTH = 26;

/**
 * A `Message-ID` as **stored** (B06): on a ticket (`emailMessageId`, each of `emailReferences`), on a
 * message and in the ledger. Real ids are well under 100 characters; one longer than this is simply
 * not stored, so it can never thread by chain, and a row's worst case stays small.
 */
export const MAX_STORED_MESSAGE_ID_LENGTH = 255;
