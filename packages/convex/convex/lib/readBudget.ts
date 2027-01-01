/**
 * What a read can weigh — the one place the D248 erasure and record code keeps its bound.
 *
 * A Convex transaction may read 16 MiB; one document may weigh 1 MiB. A job that continues across
 * transactions (the erasure sweep, the photo settlement, the backfills) charges **every** read it makes
 * — the rows of a page, a `get`, a `first()` existence check, and a second touch of a row it patches or
 * deletes — at the worst its table allows ({@link ROW_MAX}) against one {@link ReadBudget} per
 * transaction. A read the plan did not leave room for throws instead of running past the limit, so a
 * planning mistake fails a test rather than a deployment. A row's worst case is its capped fields in
 * UTF-8 (four bytes a character) plus room for the rest; **any uncapped string or array makes it the
 * 1 MiB document limit** — a request's polygon, a hazard's `idempotencyKey`, a put-in's name, a
 * moderator's reason. A Report's notes are capped now, but a Report stays at the limit for its other
 * fields.
 *
 * Every read in the files D248 touched, its bound, its worst case and what rests on its answer, is the
 * table in `plans/phases/B01-admin-console.md` §12.8 ("B01-1b: every read, weighed").
 */
import {
  ACCESS_ALERT_NOTE_MAX_CHARS,
  COMMENT_BODY_MAX_LENGTH,
  FLAG_NOTE_MAX_CHARS,
  IDEMPOTENCY_KEY_MAX_CHARS,
  IMAGE_CLEAN_DETAILS,
  MAX_ATTACHMENT_FILENAME_LENGTH,
  MAX_ATTACHMENT_TYPE_LENGTH,
  MAX_CAMERA_ADDRESS_CHARS,
  MAX_CAMERA_CREDIT_CHARS,
  MAX_CAMERA_NAME_CHARS,
  MAX_CAMERA_NOTE_CHARS,
  MAX_CAMERA_OWNER_CHARS,
  MAX_CAMERA_PLACE_CHARS,
  MAX_DROPPED_ATTACHMENTS,
  MAX_EMAIL_ADDRESS_LENGTH,
  MAX_EMAIL_NAME_LENGTH,
  MAX_EMAIL_REFERENCES,
  MAX_EMAIL_SUBJECT_LENGTH,
  MAX_INBOUND_BODY_LENGTH,
  MAX_KEPT_IMAGES,
  MAX_LEGAL_HOLD_NOTE_LENGTH,
  MAX_STORED_MESSAGE_ID_LENGTH,
  MAX_SUPPORT_BODY_LENGTH,
  MAX_SUPPORT_CONTEXT_LABEL_LENGTH,
  MAX_SUPPORT_NOTE_LENGTH,
  MAX_SUPPORT_REPLY_LENGTH,
  MAX_SUPPORT_ROUTE_LENGTH,
  MAX_SUPPORT_SENTRY_EVENT_ID_LENGTH,
  MAX_SUPPORT_VIEWPORT_LENGTH,
  PHOTO_CAPTION_MAX_CHARS,
  POST_BODY_MAX_CHARS,
  POST_TITLE_MAX_CHARS,
  THREAD_TOKEN_LENGTH,
} from '@skating/core';
import { ConvexError, getDocumentSize } from 'convex/values';

/** Convex's per-document size limit — the worst any row can weigh. */
export const DOC_MAX = 1 << 20;
/** Convex's per-transaction read limit. */
export const TX_READ_LIMIT = 16 * DOC_MAX;
/**
 * What one transaction charges itself: the limit less headroom for what no helper charges — index
 * entries, the scheduler's own rows, the audit rows it inserts.
 */
export const TX_BUDGET = 12 * DOC_MAX;
/**
 * Calls and documents one transaction lets itself make — Convex's limits (4,096 database calls,
 * 32,000 documents scanned) less headroom for what no helper charges: the caller's own profile, an
 * index's own entries, a writer's reads.
 */
export const TX_CALLS = 3_500;
export const TX_DOCS = 28_000;
/** A row's fields other than its capped text, generously. */
const SLACK = 8 * 1024;

/**
 * **The support rows' worst cases, counted exactly** (B06). A cap counts UTF-16 units (`length`), and
 * one unit is at most three bytes of UTF-8 (a four-byte character is two units), so free text costs
 * three bytes a unit, not the four the older rows reserve. An id that is visible ASCII by its writer's
 * rule (`cleanMessageId`, `mintThreadToken`) costs one. The rest of a row is ids, literals, numbers
 * and field names: {@link SLACK}.
 */
const TEXT_BYTES = 3;
/** An app ticket's own text: its body and every context string `support.create` holds to its cap. */
const APP_TICKET_TEXT =
  MAX_SUPPORT_BODY_LENGTH +
  MAX_SUPPORT_ROUTE_LENGTH +
  MAX_SUPPORT_VIEWPORT_LENGTH +
  MAX_SUPPORT_CONTEXT_LABEL_LENGTH * 3 +
  MAX_SUPPORT_SENTRY_EVENT_ID_LENGTH;
/**
 * What an inbound message says of its attachments: at most `MAX_DROPPED_ATTACHMENTS` in all — each
 * listed as not kept (a name and a type) or, since B06-6, kept as an image (a name under the same cap,
 * {@link IMAGE_FIELDS} of ids, a literal and five numbers with their names, and {@link IMAGE_FACTS}).
 * Filing leaves a slot for each image candidate (core's `sortAttachments`), so the two together never
 * pass ten, and at most `MAX_KEPT_IMAGES` of the ten are kept: those slots are counted at the larger
 * of the two shapes, the rest at a listing's.
 */
export const IMAGE_FIELDS = 256;
/**
 * The facts a kept image may carry (`lib/emailImageLanes`' `EmailImageFact`): a capture time (a
 * 19-character clock and an offset) and a position (three numbers), with their names — 121 bytes
 * measured with both at their widest. Counted for both whichever a lane keeps, so a lane turning one
 * on moves no bound.
 */
export const IMAGE_FACTS = 128;
const LISTED_SLOT = (MAX_ATTACHMENT_FILENAME_LENGTH + MAX_ATTACHMENT_TYPE_LENGTH) * TEXT_BYTES;
const KEPT_SLOT = MAX_ATTACHMENT_FILENAME_LENGTH * TEXT_BYTES + IMAGE_FIELDS + IMAGE_FACTS;
const ATTACHMENTS_BYTES =
  MAX_KEPT_IMAGES * Math.max(KEPT_SLOT, LISTED_SLOT) +
  (MAX_DROPPED_ATTACHMENTS - MAX_KEPT_IMAGES) * LISTED_SLOT;
/**
 * A cleaning's refusal's rule on an image's row (`detail`): the longest code of core's closed list
 * (`IMAGE_CLEAN_DETAILS`, every one ASCII), with its field name and type. Computed from the list, so a
 * longer code the cleaner adds is counted without an edit here.
 */
export const CLEAN_DETAIL_BYTES = Math.max(...IMAGE_CLEAN_DETAILS.map((d) => d.length)) + 16;
/**
 * A ticket's ASCII ids: its reply token, the opening email's id, and the chain of ids seen on it —
 * each id at most the stored cap (`MAX_STORED_MESSAGE_ID_LENGTH`; a longer one is never stored).
 */
const TICKET_IDS = THREAD_TOKEN_LENGTH + MAX_STORED_MESSAGE_ID_LENGTH * (1 + MAX_EMAIL_REFERENCES);

/** The worst case of one row, by what it is. */
export const ROW_MAX = {
  comment: COMMENT_BODY_MAX_LENGTH * 4 + SLACK,
  report: DOC_MAX,
  post: DOC_MAX,
  hazard: DOC_MAX,
  // A flag's one free text is its note, capped at every writer (a person's and the automatic one);
  // its target id resolves to a real row and its error class is a class name.
  contentFlag: FLAG_NOTE_MAX_CHARS * 4 + SLACK,
  waterBodyRequest: DOC_MAX,
  // An alert's note is cut at the write and its retry key capped; the rest are ids and literals.
  accessAlert: (ACCESS_ALERT_NOTE_MAX_CHARS + IDEMPOTENCY_KEY_MAX_CHARS) * 4 + SLACK,
  // A Post's snapshot is its title and prose (both capped); a Report's carries its uncapped notes.
  postRevision: (POST_TITLE_MAX_CHARS + POST_BODY_MAX_CHARS) * 4 + SLACK,
  reportRevision: DOC_MAX,
  // The approach path is capped, the name and external id are not.
  putIn: DOC_MAX,
  // A lot's name and amenities, as OSM gave them, no writer caps.
  parkingArea: DOC_MAX,
  // Its caption is capped at the write; the rest are storage ids, a coordinate and numbers.
  photo: PHOTO_CAPTION_MAX_CHARS * 4 + SLACK,
  // The recorded path and the provider's payload are uncapped.
  activity: DOC_MAX,
  profile: DOC_MAX,
  // A post's share to the skating groups (B08-3b): ids, numbers, one reply address and at most a
  // map per report (`POST_MAX_REPORTS`).
  groupShare: 8 * 1024,
  // The reason a moderator types and the metadata are uncapped.
  moderationAction: DOC_MAX,
  // Geometry and a suppression reason are uncapped.
  hazardRecurrence: DOC_MAX,
  // A body's outline is uncapped (D258: the rollover's page is sized by it).
  waterBody: DOC_MAX,
  // A photo settlement owed: at most `SETTLE_CHUNK_IDS` photo ids (an erased item's list is written in
  // chunks of that many), about 40 bytes each.
  photoSettlement: 64 * 1024,
  // An uploader's place in the settlement queue: its position, and at most `SETTLE_CHUNK_IDS` photo ids
  // and a handful of debt ids taken on.
  settleQueue: 64 * 1024,
  // **Any support ticket** (B06) — one kind since B06-2, app or emailed: an emailed ticket's `body` is
  // only an opening excerpt at the app form's cap (core's `openingExcerpt`; the full text is on its
  // opening message), so the two differ only by an emailed ticket's address, name and subject, about
  // 2 KiB. An app ticket holds at most one address too (`replyToEmail`, B10), and never `fromEmail`. Every string capped in core's `textCaps` by its writer: the body and an app ticket's
  // context (`support.create`), an emailed one's address, name and subject, and the ASCII ids either
  // may carry, all counted as if one row held them all. 29,668 bytes, about 29 KiB.
  supportTicket:
    (APP_TICKET_TEXT +
      MAX_EMAIL_ADDRESS_LENGTH +
      MAX_EMAIL_NAME_LENGTH +
      MAX_EMAIL_SUBJECT_LENGTH) *
      TEXT_BYTES +
    TICKET_IDS +
    SLACK,
  // A lake cam (B10): every string capped by `lib/lakeCams/fields`. Two addresses and the keys made from
  // them, its four short names, and its nine notes (three of them on its permission, its owner's "no"
  // and its hiding, the words its stream is known by among them).
  lakeCam:
    (4 * MAX_CAMERA_ADDRESS_CHARS +
      MAX_CAMERA_NAME_CHARS +
      MAX_CAMERA_PLACE_CHARS +
      MAX_CAMERA_OWNER_CHARS +
      MAX_CAMERA_CREDIT_CHARS +
      9 * MAX_CAMERA_NOTE_CHARS) *
      TEXT_BYTES +
    SLACK,
  // A message on a ticket: a staffer's note or reply (B01-5f), or an email (B06) — an answer, or an
  // emailed ticket's opening message — with its longer body, sender, dropped attachments, its own
  // ASCII message id, its sender check (a short literal) and when it arrived (a number), both inside
  // the slack, and since B06-6 its kept images' facts in the same ten slots (never their bytes, which
  // are in file storage; at most five of them, each with what its lane keeps of the photo) and the
  // count still being cleaned (a number, inside the slack). 78,827 bytes, about 77 KiB.
  supportMessage:
    Math.max(
      Math.max(MAX_SUPPORT_NOTE_LENGTH, MAX_SUPPORT_REPLY_LENGTH) * TEXT_BYTES,
      (MAX_INBOUND_BODY_LENGTH + MAX_EMAIL_ADDRESS_LENGTH) * TEXT_BYTES +
        ATTACHMENTS_BYTES +
        MAX_STORED_MESSAGE_ID_LENGTH,
    ) + SLACK,
  // A legal hold's record (`supportLegalHolds`, B06, D458): its note, capped at its one writer
  // (`supportHold.place`), and ids, an origin literal and numbers inside the slack. About 9.5 KiB.
  supportLegalHold: MAX_LEGAL_HOLD_NOTE_LENGTH * TEXT_BYTES + SLACK,
  // A file storage entry (`_storage`: an id, a creation time, a sha256, a size and a content type of
  // at most a type and a row's tag) — what a file's delete reads (`deleteStoredBlob`'s `getUrl`) and
  // deletes. Well under 1 KiB.
  storageEntry: 1024,
  // An emailed image's row (B06-6, `emailImages`): its listed name and type, its sender's address
  // (each capped by its writer, three bytes a unit), the provider's two ASCII ids (at most 128 each)
  // and, in the last 1 KiB, its literals (its lane among them), its numbers and its four Convex ids
  // (its message and parent typed since the lane-neutral pass's review, each a few dozen bytes, as
  // its storage id and its own are), and a not-kept row's cleaning rule ({@link CLEAN_DETAIL_BYTES}):
  // 3,199 bytes.
  emailImage:
    (MAX_ATTACHMENT_FILENAME_LENGTH + MAX_ATTACHMENT_TYPE_LENGTH + MAX_EMAIL_ADDRESS_LENGTH) *
      TEXT_BYTES +
    2 * 128 +
    1024 +
    CLEAN_DETAIL_BYTES,
  // A lane's one total of kept images (`emailImageTotals`): its lane and two numbers. Well under 1 KiB.
  imageTotals: 1024,
  // A People row: names, a handle, an avatar URL, a reason line cut to 280 characters.
  personRow: 4 * 1024,
  // A body's previous weather grid as its snapshot stores it: at most `MAX_SUGGESTED_SAMPLE_POINTS`
  // (25) points, each a latitude and a longitude — well inside this, with the row's own fields.
  pointsSnapshot: 16 * 1024,
  // A feature's previous shape as its snapshot stores it: at most `MAX_FEATURE_POSITIONS` (500)
  // positions (an array of two numbers each, about 30 bytes stored), a kind and two numbers.
  shapeSnapshot: 64 * 1024,
  // A launch, every field bounded at its writers (B01-3h): a name of at most 200 characters, a catalog
  // id of 128, a posted note of 160 (each up to four bytes a character), a walk of at most 256 points,
  // and ids, numbers and literals — 8,852 bytes measured at those bounds in two-byte characters, so
  // 12 KiB holds four-byte ones. (`putIn` stays at the document limit for the reads whose plans
  // predate the caps, until the old rows are counted.)
  launch: 12 * 1024,
  // A landmark's name and spellings, and a known feature's other fields, no writer caps.
  landmark: DOC_MAX,
  // A body's short list of its place names (B01-3u): bounded at its one writer by an estimate that
  // never undercounts (`lib/bodyNames`, 256 KiB), with room for the row's own fields.
  bodyNames: 256 * 1024 + SLACK,
  bodyFeature: DOC_MAX,
  // A Bodies library row carries the body's name, which no writer caps.
  bodyLibraryRow: DOC_MAX,
  // Ids, literals, numbers and a coordinate — no free text.
  verdict: SLACK,
  // A withdrawal row (B01-4m): two ids, a literal, four numbers and a boolean — about 250 bytes.
  withdrawal: 1024,
  // A held-back row (Ma284, `erasureHolds`): a literal and an id — under 100 bytes.
  erasureHold: 1024,
  small: SLACK,
  // An Inbox member: its one writer (`lib/inboxItems`) stores three ids, a source id it copies from a
  // row's `_id`, two literals and a number — about 250 bytes, so 1 KiB.
  inboxMember: 1024,
  // A support ticket's Inbox item (`lib/supportItems`, B06): its key (`ticket:` and an id), five
  // literals (its kind, lane, status, category and decision), nine numbers (its reopen's two among
  // them) and at most three ids —
  // under 1 KiB with every field set (a test measures one). What the support queue's counts read in
  // place of the tickets.
  supportItem: 1024,
  // A bounty-create attempt: ids, a decision, a few numbers and a trust class — no free text.
  gateEvent: 2 * 1024,
  // A console presence row: a staffer's id and an instant.
  presence: 1024,
  // A boundary's cell row (`adminAreaCells`): an id, three numbers and its level, which its one writer
  // (`syncAdminAreaCells`) copies from the boundary's literal — about 120 bytes, so 1 KiB (B01-3p).
  areaCell: 1024,
  // A boundary (`adminAreas`): its polygon is uncapped, so the document limit (Co43, `townAtPoint`).
  adminArea: DOC_MAX,
  // The season watch (A06i): a season's record (its email queue and the names it copies, uncapped), a
  // settings version (roster names and a note, uncapped) and a site's stored lows (its name, uncapped).
  seasonRecord: DOC_MAX,
  watchSettings: DOC_MAX,
  seasonSeries: DOC_MAX,
  // A consent record (B03 §9.2): its attested name and email are the profile's and Clerk's as they
  // stood, neither capped at the validator, so the document limit (B01-8i, Machinery › Privacy).
  consentRecord: DOC_MAX,
  // A terms reading: a Clerk id, this build's terms version (`openTerms` refuses any other), a literal
  // and numbers.
  termsReading: SLACK,
  // A body's geometry facts (B01-3b): its neighbors' simplified rings and its towns, uncapped in count.
  bodyGeoFacts: DOC_MAX,
} as const;
export type RowKind = keyof typeof ROW_MAX;

/** What one item of {@link ReadBudget.waves} may read at worst: bytes, and how many reads. */
export interface WaveCost {
  bytes: number;
  reads: number;
  /** Documents those reads scan at worst (a `take` scans up to its `n`); absent: one a read. */
  docs?: number;
}

/** One item's reservation in {@link ReadBudget.waves}: each read is charged against it. */
export interface Share {
  read<D>(kind: RowKind, get: () => Promise<D>): Promise<D>;
  /** Up to `n` rows of `kind` in one read: `n` worst cases reserved, the difference handed back. */
  take<D>(kind: RowKind, n: number, read: () => Promise<D[]>): Promise<D[]>;
}

/** Thrown when a transaction reads past what it planned: a bug in the plan, never a data condition. */
export class OverBudget extends Error {}

/**
 * Thrown when a paged read's budget cannot hold even the first unit of its work
 * ({@link ReadBudget.reserveFirst}): such a page could never move its cursor on, so it says so on the
 * first call rather than hand back where it started (B01-3q).
 */
export class CannotAdvance extends OverBudget {}

/** What a row read is charged: its real size; 0 if gone. */
function weighed(row: unknown): number {
  // The real size, even past the kind's bound: a row written before its writers' caps (B01-3h) is
  // charged what it weighs and the read carries on — the bound is the plan, never a reason to throw.
  // So a plan check counts each read at most its bound, and what a row weighs past it is charged to
  // the budget as a whole, exactly — the balance may go below zero, and then nothing more is read.
  // Never floored: a floor would make the balance depend on the order reads settle in.
  return row === null || row === undefined ? 0 : getDocumentSize(row as never);
}

/**
 * One transaction's read budget. `charge` before a read; a read it cannot afford throws. `rows` asks
 * how many of a kind are affordable while keeping `reserve` bytes back for what must follow.
 */
export class ReadBudget {
  /** Database calls (each `get`, `first`, `take`, `paginate`) and documents this budget still allows. */
  private callsLeft = TX_CALLS;
  private docsLeft = TX_DOCS;

  constructor(private left: number = TX_BUDGET) {}

  get bytes(): number {
    return this.left;
  }

  affords(bytes: number): boolean {
    return this.left >= bytes;
  }

  /**
   * Whether `rows` more of `kind`, in one call, fit every axis the transaction is limited on: bytes
   * at their worst, the number of calls, the number of documents. A read loop asks this before each
   * read and stops — returning what it has, marked capped — rather than throw.
   */
  affordsRead(kind: RowKind, rows = 1): boolean {
    return this.left >= ROW_MAX[kind] * rows && this.callsLeft >= 1 && this.docsLeft >= rows;
  }

  /** One call reading up to `rows` documents: counted, and refused past either limit. */
  private call(rows: number): void {
    if (this.callsLeft < 1 || this.docsLeft < rows) {
      throw new OverBudget(
        'read budget: a call past the calls or documents this transaction planned',
      );
    }
    this.callsLeft -= 1;
    this.docsLeft -= rows;
  }

  /**
   * Rows of `kind` affordable in one call after keeping `reserve` back, each costing `perRow` (default:
   * its weight) — and no more than the documents left, and none once the calls are spent, so a `take`
   * sized by it never trips the calls or documents limit.
   */
  rows(kind: RowKind, cap = Number.POSITIVE_INFINITY, reserve = 0, perRow = ROW_MAX[kind]): number {
    if (this.callsLeft < 1) return 0;
    return Math.max(0, Math.min(cap, this.docsLeft, Math.floor((this.left - reserve) / perRow)));
  }

  charge(kind: RowKind, rows = 1): void {
    const cost = ROW_MAX[kind] * rows;
    if (cost > this.left) {
      throw new OverBudget(
        `read budget: ${rows} ${kind} row(s) past what this transaction planned`,
      );
    }
    this.left -= cost;
  }

  /** One row by id or a `first()` / `unique()`: charged whether or not it exists. */
  async one<T>(kind: RowKind, read: () => Promise<T>): Promise<T> {
    this.charge(kind);
    this.call(1);
    return read();
  }

  /** Up to `n` rows: `n` are charged, and what did not come back is returned to the budget. */
  async take<T>(kind: RowKind, n: number, read: (n: number) => Promise<T[]>): Promise<T[]> {
    if (n <= 0) return [];
    this.charge(kind, n);
    this.call(n);
    const rows = await read(n);
    this.left += (n - rows.length) * ROW_MAX[kind];
    return rows;
  }

  /**
   * **Up to `n` rows, settled at what they really weigh** (B06). Started only when `n` worst cases of
   * `kind` fit every axis — reserved before the read, so the read can never pass the budget — and
   * once it answers, charged each row's real size instead, the measure the backend and the test
   * harness count a read by ({@link weighed}: `getDocumentSize`, which matches the backend's own
   * calculation); the difference is handed back. For a read sized by a worst case few rows approach
   * (a ticket's messages are sized for an emailed one's 20,000 characters and are mostly short
   * notes), so a loop of pages sized by `rows` pages on while real bytes remain, and the bytes it
   * really read never pass what the budget started with. A row past its kind's bound (written before
   * its caps) is charged what it weighs, exactly, as {@link ReadBudget.measured} charges one; the
   * balance may then go below zero, and nothing more is read. A read that throws is charged nothing,
   * as there.
   */
  async takeWeighed<T>(kind: RowKind, n: number, read: (n: number) => Promise<T[]>): Promise<T[]> {
    if (n <= 0) return [];
    this.charge(kind, n);
    this.call(n);
    let charged = 0;
    try {
      const rows = await read(n);
      for (const row of rows) charged += weighed(row);
      return rows;
    } finally {
      this.left += n * ROW_MAX[kind] - charged;
    }
  }

  /** A `paginate` of up to `n` rows, charged as `take` is. `n` must be at least one. */
  async page<P extends { page: unknown[] }>(
    kind: RowKind,
    n: number,
    read: (n: number) => Promise<P>,
  ): Promise<P> {
    const size = Math.max(1, n);
    this.charge(kind, size);
    this.call(size);
    const result = await read(size);
    this.left += (size - result.page.length) * ROW_MAX[kind];
    return result;
  }

  /** Bytes another transaction spent on this one's behalf (a nested call's reads fold into ours). */
  spend(bytes: number): void {
    if (bytes > this.left) {
      throw new OverBudget(`read budget: ${bytes} bytes spent past what this transaction planned`);
    }
    this.left -= bytes;
  }

  /**
   * One row read **as it really weighs**: started only when its worst case fits every axis (so the
   * read can never pass the limit), then charged its actual size — for a row whose table has no worst
   * case below the document limit (an audit row's reason is uncapped) but which really weighs little,
   * read once per item in a loop. Returns `undefined`, reading nothing, when the worst case doesn't
   * fit: the caller stops there and says its answer is capped.
   *
   * The worst case is reserved before the read starts and the difference handed back after it, in a
   * `finally` (B01-3h): a serial caller sees exactly what it always did — a read that throws is
   * charged nothing, as before — and reads in flight together never pass the limit between them.
   * Which of several concurrent reads are refused would depend on the order they reach here, though —
   * a page that reads per row concurrently takes its rows in {@link ReadBudget.waves} instead, whose
   * answer is the same whatever the order promises resolve in.
   */
  async measured<T>(kind: RowKind, read: () => Promise<T>): Promise<T | undefined> {
    if (!this.affordsRead(kind)) return undefined;
    this.call(1);
    this.left -= ROW_MAX[kind];
    let charged = 0;
    try {
      const row = await read();
      charged = weighed(row);
      return row;
    } finally {
      // A row past its bound (written before its caps) is charged exactly what it weighs, even past
      // an empty budget: a sum, so the balance is the same whatever order reads settle in (Greptile
      // on #131), and what follows sees no room and stops — every check asks `left >= bytes`.
      this.left += ROW_MAX[kind] - charged;
    }
  }

  /**
   * **A page's per-row reads, concurrent and deterministic** (B01-3h). Items are admitted **in their
   * order**, a wave at a time: the longest run from the next item whose declared worst cases
   * (`costOf`: bytes and reads) the budget can reserve now. A wave's items run concurrently, each
   * reading through its own {@link Share} of what was reserved for it; when the whole wave is done,
   * what each didn't use — bytes, and the calls it didn't make (a read another item already had in
   * hand) — is handed back (in a `finally`, so a throw hands it back too) and the next wave is
   * admitted. When not even the next item fits, it and every item after it get `overflow` — the
   * page's "check elsewhere". A share reads only while its item runs.
   *
   * So which items are read and which overflow depends only on the items' order and what the earlier
   * waves really weighed — never on the order their promises resolve in: the same data gives the same
   * page, as a query must. Nothing is read that wasn't reserved (a read past its item's share is a
   * plan error, thrown); with every row within its bound the budget never goes below zero. A wave costs one round per read in its
   * longest item; the page, one wave per budget's worth of worst cases.
   */
  async waves<T, R>(
    items: readonly T[],
    costOf: (item: T) => WaveCost,
    run: (item: T, share: Share) => Promise<R>,
    overflow: (item: T) => R,
  ): Promise<R[]> {
    const out = new Array<R>(items.length);
    let next = 0;
    while (next < items.length) {
      const wave: { index: number; cost: WaveCost; docs: number }[] = [];
      for (; next < items.length; next++) {
        const cost = costOf(items[next] as T);
        const docs = cost.docs ?? cost.reads;
        if (!this.hold(cost, docs)) break;
        wave.push({ index: next, cost, docs });
      }
      if (wave.length === 0) {
        for (; next < items.length; next++) out[next] = overflow(items[next] as T);
        break;
      }
      // Settled, not raced: every item's hand-back lands before the next wave, or the throw.
      const settled = await Promise.allSettled(
        wave.map(async ({ index, cost, docs }) => {
          // Against the plan, each read at most its kind's worst case; what a row weighs past that
          // (written before its writers' caps) is `excess`, charged to the budget as a whole — so a
          // heavy old row never makes the item's next read look like a plan error.
          let spent = 0;
          let excess = 0;
          let reads = 0;
          let scanned = 0;
          let answered = false;
          const charge = (kind: RowKind, rows: readonly unknown[]) => {
            let plan = 0;
            for (const row of rows) {
              const weight = weighed(row);
              plan += Math.min(weight, ROW_MAX[kind]);
              excess += Math.max(0, weight - ROW_MAX[kind]);
            }
            return plan;
          };
          const admit = (bytes: number, n: number) => {
            // Its reservation is already handed back: a read now would be charged to nothing.
            if (answered) throw new OverBudget('read budget: an item read after its answer');
            if (spent + bytes > cost.bytes || reads + 1 > cost.reads || scanned + n > docs) {
              throw new OverBudget(`read budget: an item read past the ${cost.bytes} it declared`);
            }
            reads++;
            scanned += n;
            spent += bytes;
          };
          const share: Share = {
            read: async <D>(kind: RowKind, get: () => Promise<D>): Promise<D> => {
              admit(ROW_MAX[kind], 1);
              let charged = 0;
              try {
                const row = await get();
                charged = charge(kind, [row]);
                return row;
              } finally {
                spent -= ROW_MAX[kind] - charged;
              }
            },
            take: async <D>(kind: RowKind, n: number, read: () => Promise<D[]>): Promise<D[]> => {
              const reserve = n * ROW_MAX[kind];
              admit(reserve, n);
              let charged = 0;
              let got = n;
              try {
                const rows = await read();
                charged = charge(kind, rows);
                got = rows.length;
                return rows;
              } finally {
                spent -= reserve - charged;
                scanned -= n - got;
              }
            },
          };
          try {
            out[index] = await run(items[index] as T, share);
          } finally {
            answered = true;
            // Exact, never floored: a sum, so the same whatever order the wave's items finish in.
            this.left += cost.bytes - spent - excess;
            this.callsLeft += cost.reads - reads;
            this.docsLeft += docs - scanned;
          }
        }),
      );
      const failed = settled.find((s) => s.status === 'rejected');
      if (failed) throw (failed as PromiseRejectedResult).reason;
    }
    return out;
  }

  /**
   * A read under its own real-weight cap (a `paginate` with `maximumBytesRead: bytes`, at most `rows`
   * documents): charged its cap, so it fits by construction whatever its rows weigh.
   */
  async capped<T>(bytes: number, rows: number, read: () => Promise<T>): Promise<T> {
    // Convex stops a page once the cap is reached, so it may read one document past it: charged too.
    const charge = bytes + DOC_MAX;
    if (charge > this.left) throw new OverBudget('read budget: a capped read past the plan');
    this.call(rows);
    this.left -= charge;
    return read();
  }

  /**
   * A helper's read this module doesn't make itself (a shared lib's `take`): charged ahead, as one
   * call of up to `rows` of `kind`, so the helper fits by construction.
   */
  reserve(kind: RowKind, rows: number): void {
    this.charge(kind, rows);
    this.call(rows);
  }

  /** Whether `calls` more calls reading `docs` documents fit (for reads a helper on main makes). */
  affordsCalls(calls: number, docs: number): boolean {
    return this.callsLeft >= calls && this.docsLeft >= docs;
  }

  /** Calls and documents a helper on main will make, counted ahead (its bytes are its own). */
  reserveCalls(calls: number, docs: number): void {
    if (!this.affordsCalls(calls, docs)) {
      throw new OverBudget('read budget: calls or documents past the plan');
    }
    this.callsLeft -= calls;
    this.docsLeft -= docs;
  }

  /**
   * **Hold back the first unit of a paged read's work** (B01-3q) — the worst case of settling its
   * first item, every read that item can need — before anything else spends, so the page always
   * settles that item and its cursor always moves on: every page advances or is done. What is held
   * is the caller's to spend on that item alone (its reads are not charged again). A budget that
   * cannot hold it throws {@link CannotAdvance}: the page could never advance.
   */
  reserveFirst(cost: WaveCost): void {
    const docs = cost.docs ?? cost.reads;
    if (!this.hold(cost, docs)) {
      throw new CannotAdvance(
        `read budget: the first unit (${cost.reads} reads, ${docs} documents, ${cost.bytes} bytes) does not fit, so the page could never advance`,
      );
    }
  }

  /** Take `cost` (scanning `docs` documents) from every axis if it all fits now; whether it did. */
  private hold(cost: WaveCost, docs: number): boolean {
    if (cost.bytes > this.left || !this.affordsCalls(cost.reads, docs)) return false;
    this.left -= cost.bytes;
    this.callsLeft -= cost.reads;
    this.docsLeft -= docs;
    return true;
  }

  /**
   * Bytes kept back now for a step still to come — a page's first row, read after its range — so the
   * reads in between can't spend them; {@link ReadBudget.release} hands them back for that step.
   */
  setAside(bytes: number): void {
    this.spend(bytes);
  }

  /** Bytes {@link ReadBudget.setAside} kept back, handed back. */
  release(bytes: number): void {
    this.left += bytes;
  }

  /** A patch or delete of a row already read: charged as a second touch of it. */
  touch(kind: RowKind): void {
    this.charge(kind);
  }

  /**
   * One row's work in a continuing job's loop, held to the worst case the job declared for it — the
   * same number its page was sized by. A row that charges more than `allowance`, on whatever branch,
   * is a plan that understated a branch: it throws here, on the first row that takes that branch, in
   * any test that reaches it, rather than only when a full page of such rows overruns the budget.
   */
  async row<T>(allowance: number, work: () => Promise<T>): Promise<T> {
    if (!this.affords(allowance)) {
      throw new OverBudget(`read budget: a row's ${allowance} bytes were not left for it`);
    }
    const before = this.left;
    const result = await work();
    const spent = before - this.left;
    if (spent > allowance) {
      throw new OverBudget(
        `read budget: a row charged ${spent} bytes, past the ${allowance} its page was sized for`,
      );
    }
    return result;
  }
}

/**
 * **A page always moves on.** Its first row is read whole — every stage, by itself — before any other
 * row is admitted (its worst case fits what the page's rows leave of the budget — the record's
 * `recordRounds.test.ts` and History's `historyWeight.test.ts` hold that), so a page that says it
 * isn't done has returned a row or moved its cursor, whatever its other rows weigh; the rest follow
 * with what is left. `shape` answers the leading run of `some` it read whole; `head` says `some` is
 * the page's first row alone (a page may answer it where it would cut a later row: History's undo
 * says "check elsewhere" for its head rather than end before it).
 */
export async function headFirst<R, S>(
  rows: readonly R[],
  shape: (some: readonly R[], head: boolean) => Promise<S[]>,
): Promise<S[]> {
  if (rows.length === 0) return [];
  const head = await shape(rows.slice(0, 1), true);
  if (head.length === 0) {
    // A plan error, never a data condition.
    throw new OverBudget('a page’s first row did not fit what its rows left of the budget');
  }
  return rows.length === 1 ? head : [...head, ...(await shape(rows.slice(1), false))];
}

/**
 * Size a continuing job's page so a full page fits at worst: each row costs its own read plus
 * `work` (everything any branch of the loop may charge for it), with `reserve` kept back for what
 * follows the loop. At least one row — a `cap` below one (a test seam's 0) still asks for one, as
 * `page` always did — and if not even one fits the budget, that is a plan error, thrown now.
 */
export function sizePage(
  reads: ReadBudget,
  kind: RowKind,
  { cap, work = 0, reserve = 0 }: { cap: number; work?: number; reserve?: number },
): number {
  const n = reads.rows(kind, Math.max(cap, 1), reserve, ROW_MAX[kind] + work);
  if (n < 1) throw new OverBudget(`read budget: not one ${kind} row and its work fit a pass`);
  return n;
}

/**
 * Run one pass of a continuing job so that a failure is never silent: whatever it throws is logged
 * with the job's name and the position it was started at — the position a re-run resumes from, since
 * every job here is idempotent from its saved position — and rethrown, so Convex records the
 * scheduled function as failed. Positions are ids, cursors and times: no content.
 */
export async function traced<T>(
  job: string,
  position: unknown,
  pass: () => Promise<T>,
): Promise<T> {
  try {
    return await pass();
  } catch (error) {
    let at: string;
    try {
      at = JSON.stringify(position);
    } catch {
      // A position that can't be written out must not replace the failure it is reporting.
      at = String(position);
    }
    console.error(`${job}: a pass failed and its chain stopped; re-run it from ${at}`, error);
    throw error;
  }
}

/**
 * **One budget per request** (keyed on its context): a People query's own reads and every helper it
 * calls — the undo state's facts for someone without a row, a target's name — charge the same object,
 * so a helper that starts loading profiles once a row runs the request's budget out and stops (or
 * throws in a test) instead of passing the transaction's read limit in production.
 *
 * The first call opens it. A query that charges every read it makes opens it with
 * {@link CHARGED_QUERY_BUDGET} before any helper runs; any other request — the audit feed, a body's
 * History, the undo toast, a mutation — charges none of its own reads here, so its helpers get only
 * {@link REQUEST_PROFILE_BUDGET}, never the whole transaction's allowance on top of reads it didn't count.
 */
const REQUEST_BUDGETS = new WeakMap<object, ReadBudget>();
/** Four profiles at their worst: the unplanned reads of a request that doesn't charge its own. */
export const REQUEST_PROFILE_BUDGET = 4 * DOC_MAX;
/** A query that charges every read: the transaction's budget less the caller's own profile. */
export const CHARGED_QUERY_BUDGET = TX_BUDGET - ROW_MAX.profile;
export function requestBudget(ctx: object, opening: number = REQUEST_PROFILE_BUDGET): ReadBudget {
  let budget = REQUEST_BUDGETS.get(ctx);
  if (budget === undefined) {
    budget = new ReadBudget(opening);
    REQUEST_BUDGETS.set(ctx, budget);
  }
  return budget;
}

/**
 * **One index range, read in order against a budget, resumable after its last row** (B01-8i). For a
 * paced console read that counts a range to a cap when its rows can weigh up to the document limit:
 * a capped `take` of such rows can pass the transaction's 16 MiB read on its own (26 withdrawn
 * requests each carrying a catalog polygon near 1 MiB), so the walk reads a chunk at a time through
 * {@link ReadBudget.takeWeighed} — a chunk's worst cases reserved before it starts, so no read can pass
 * the budget, then charged what the rows really weigh, so small rows count on — and stops when the
 * budget can't afford the next row. Stopped short of its range and its `want`, it is {@link
 * RangeWalk.short}: the count it holds is a floor, never the range's size.
 *
 * `readAfter(last, n)` reads up to `n` rows after `last` (from the range's start when `undefined`), in
 * the range's order; {@link readAfterTie} is the usual shape. Each chunk is one call to the budget,
 * though a resumed one makes two queries (the tie and the rest): a walk's calls are few beside the
 * transaction's headroom.
 */
export class RangeWalk<D> {
  readonly rows: D[] = [];
  /** The range ran out: every row in it is in `rows`. */
  ended = false;

  constructor(
    readonly kind: RowKind,
    /** The rows wanted at most (a cap and one past it, to say *N+*). */
    readonly want: number,
    private readonly readAfter: (last: D | undefined, n: number) => Promise<D[]>,
  ) {}

  /** Neither ended nor full: more may be read. */
  get open(): boolean {
    return !this.ended && this.rows.length < this.want;
  }

  /** Stopped (by the budget) before its range or its `want` did: what it holds is a floor. */
  get short(): boolean {
    return this.open;
  }

  /**
   * Read one chunk of up to `most` rows, as many as the budget affords at their worst. False, reading
   * nothing, when the walk is done or the budget can't afford one more row.
   */
  async step(budget: ReadBudget, most = Number.POSITIVE_INFINITY): Promise<boolean> {
    if (!this.open) return false;
    const n = budget.rows(this.kind, Math.min(most, this.want - this.rows.length));
    if (n < 1) return false;
    const got = await budget.takeWeighed(this.kind, n, (k) => this.readAfter(this.rows.at(-1), k));
    this.rows.push(...got);
    if (got.length < n) this.ended = true;
    return true;
  }

  /**
   * Its first row, which the plan has room for: a budget that can't hold it is a plan error, thrown
   * ({@link ReadBudget.takeWeighed} charges before it reads), never a range read as empty.
   */
  async first(budget: ReadBudget): Promise<void> {
    if (this.rows.length > 0 || this.ended || this.want < 1) return;
    const got = await budget.takeWeighed(this.kind, 1, (k) => this.readAfter(undefined, k));
    this.rows.push(...got);
    if (got.length < 1) this.ended = true;
  }

  /** As far as the budget allows, a chunk at a time. */
  async drain(budget: ReadBudget): Promise<void> {
    let more = true;
    while (more) more = await this.step(budget);
  }

  /** `{ n, capped }` of a walk that wanted a cap and one past it: capped past the cap, or short. */
  counted(cap: number): { n: number; capped: boolean } {
    return { n: Math.min(this.rows.length, cap), capped: this.rows.length > cap || this.short };
  }
}

/**
 * Walks read a row at a time in turn, until each is done or the budget can't afford another (B01-8i):
 * so ranges of heavy rows share what is left, and one whose rows weigh the most can't take it all.
 */
export async function inTurn(
  budget: ReadBudget,
  walks: readonly Pick<RangeWalk<unknown>, 'step'>[],
): Promise<void> {
  for (;;) {
    let moved = false;
    for (const walk of walks) if (await walk.step(budget, 1)) moved = true;
    if (!moved) return;
  }
}

/** A query's `take`, as {@link readAfterTie} uses it. */
type Takes<D> = { take(n: number): Promise<D[]> };

/**
 * Up to `n` rows after `last` on an index ordered by a key and then `_creationTime` (B01-8i): the rows
 * tied with `last` on the key and created after it (`tied`), then the rows past the key (`past`); from
 * the range's start (`start`) with no `last`. Ties are real — one withdrawal stamps a person's items
 * with one `eraseAt` — so resuming on the key alone would skip them.
 */
export async function readAfterTie<D>(
  n: number,
  last: D | undefined,
  start: () => Takes<D>,
  tied: (last: D) => Takes<D>,
  past: (last: D) => Takes<D>,
): Promise<D[]> {
  if (last === undefined) return start().take(n);
  const rows = await tied(last).take(n);
  return rows.length < n ? [...rows, ...(await past(last).take(n - rows.length))] : rows;
}

/** What {@link readInWaves} asks of a function's context: the transaction's own read meter. */
type Metered = {
  meta: { getTransactionMetrics(): Promise<{ bytesRead: { remaining: number } }> };
};

/** Items {@link readInWaves} reads at once at most. */
export const READ_WAVE = 25;

/**
 * **Reads of rows that can weigh up to a document, one per item, bounded in bytes** (B01): `read` for
 * each of `items`, concurrently a wave at a time, each wave only as wide as the transaction's real
 * bytes left past `reserve` afford at `worst` an item — so no read starts that could pass the
 * transaction's read limit, and rows that really weigh little read on. For a read that is one row an
 * item (a person, a body's library row) but too many items to price at the document limit together.
 * The items from the first one no wave can afford come back `undefined`, unread: the caller says its
 * answer is short. Every row a wave reads is charged as Convex counts it, so the next wave sees it.
 */
export async function readInWaves<T, R>(
  ctx: Metered,
  items: readonly T[],
  read: (item: T) => Promise<R>,
  { worst = DOC_MAX, reserve = 0 }: { worst?: number; reserve?: number } = {},
): Promise<(R | undefined)[]> {
  const out: (R | undefined)[] = items.map(() => undefined);
  for (let at = 0; at < items.length; ) {
    const left = (await ctx.meta.getTransactionMetrics()).bytesRead.remaining - reserve;
    const size = Math.min(READ_WAVE, items.length - at, Math.floor(left / worst));
    if (size < 1) break;
    const got = await Promise.all(items.slice(at, at + size).map(read));
    got.forEach((r, k) => {
      out[at + k] = r;
    });
    at += size;
  }
  return out;
}

/**
 * Whether the transaction's real bytes left, past `reserve`, still afford `bytes` more (B01): asked
 * before a read sized by its rows' worst case, which then can't pass the read limit.
 */
export async function bytesAfford(ctx: Metered, bytes: number, reserve = 0): Promise<boolean> {
  return (await ctx.meta.getTransactionMetrics()).bytesRead.remaining - reserve >= bytes;
}

/** Photo ids per debt row, and so per settlement the queue carries: an erased item's list is chunked. */
export const SETTLE_CHUNK_IDS = 500;

/**
 * Convex's own refusals of a value too big to keep, which it throws as a plain `Error`: the class
 * alone would say nothing. Told apart by the words Convex fixes (the sizes in them are left behind).
 */
const TOO_BIG = [
  ['ArrayTooLong', /Array length is too long \(\d+ > maximum length \d+\)/],
  ['ValueTooLarge', /Value is too large \(/],
] as const;

/**
 * What kind of failure this was — its class, never its message (a message can carry content). A
 * failure that crossed a nested call arrives as a `ConvexError` carrying the class as data
 * ({@link asFailure}), since an error leaves a nested call with its class lost. A plain `Error` that
 * is Convex refusing a value's size gets a class of its own ({@link TOO_BIG}).
 */
export function errorClassOf(err: unknown): string {
  if (err && typeof err === 'object' && 'data' in err) {
    const data = (err as { data: unknown }).data;
    if (data && typeof data === 'object' && 'failed' in data) {
      return String((data as { failed: unknown }).failed);
    }
  }
  if (err instanceof Error) {
    const name = err.constructor.name || 'Error';
    return (name === 'Error' && TOO_BIG.find(([, words]) => words.test(err.message))?.[0]) || name;
  }
  return 'unknown';
}

/** Rethrow a nested call's failure with its class as data, so the caller can record it. */
export function asFailure(err: unknown): Error {
  return new ConvexError({ failed: errorClassOf(err) });
}
