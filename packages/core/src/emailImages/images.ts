/**
 * **Which emailed attachments may be kept as images, and the words for one that wasn't** (B06-6,
 * plan §3.5; D450), for any email inbox that keeps images — support's is the first. The founder's
 * ruling: JPEG, PNG, WebP and HEIC, up to 10 MB each, kept only once their hidden details are removed
 * on the server (`../imageClean`). How many, and how much a day, is each inbox's own
 * ({@link EmailImageCaps}; support's numbers are in `../supportEmail/images`).
 *
 * This file only **chooses**: what the provider's listing says is a hint, never a fact. A candidate
 * is fetched, and what it is gets decided by its own bytes (`sniffImage`), never by the type the email
 * declared or the file's name. Pure and total: a stranger's listing never makes it throw.
 *
 * The bounds that make keeping images safe to run: {@link MAX_IMAGE_BYTES} each (the cleaner's), and a
 * lane's {@link EmailImageCaps} — so many a message, from one sender and from everyone in any rolling
 * day ({@link IMAGE_DAY_MS}), and so many bytes kept at once.
 */

import { type KeptImageType, MAX_IMAGE_BYTES } from '../imageClean';
// The email helpers below still live under `supportEmail/` (merged with support's inbox, and shared
// by any inbox's mail: an attachment's listing shape, a cut by code units, a header's cleaning).
// Moving them is not this pass's; the phase doc's second-lane checklist (B06 §3.5) carries it.
import type { DroppedAttachment, ReceivedAttachment } from '../supportEmail/attachments';
import { cutUnits } from '../supportEmail/cut';
import { cleanHeaderText } from '../supportEmail/headers';
import { MAX_ATTACHMENT_FILENAME_LENGTH, MAX_ATTACHMENT_TYPE_LENGTH } from '../textCaps';

/** The rolling day every image cap counts in. */
export const IMAGE_DAY_MS = 24 * 60 * 60 * 1000;

/**
 * **The shape of a lane's caps** — the numbers each email inbox that keeps images sets for itself
 * (support's are `SUPPORT_IMAGE_CAPS`, in `../supportEmail/images`). The mechanism holds every lane
 * to its own, and counts each lane apart: one inbox's day or room never fills another's.
 */
export type EmailImageCaps = {
  /** The most images one message keeps; past it an image is listed `tooMany`. */
  readonly perMessage: number;
  /** The most kept from one sender in any rolling day ({@link IMAGE_DAY_MS}); past it, `dayFull`. */
  readonly perSenderDay: number;
  /** The most kept from everyone in any rolling day, by count; past it, `dayFull`. */
  readonly perDay: number;
  /** The most bytes kept from everyone in any rolling day; past it, `dayFull`. */
  readonly bytesPerDay: number;
  /** The most bytes of the lane's kept images there are at once, ever; past it, `storageFull`. */
  readonly bytesMax: number;
  /**
   * The most attachments one message describes, kept and listed together: each candidate holds a
   * slot, and the listing takes the rest (support's: ten, `MAX_DROPPED_ATTACHMENTS`, which its
   * message's row bound counts).
   */
  readonly listed: number;
  /**
   * **How full a cap that is everyone's gets before the lane is told it's near**: a share of each, in
   * (0, 1] — the day's count, the day's bytes and the room ({@link nearMarksOf}). Support's is
   * three-quarters (`IMAGE_NEAR_SHARE`).
   */
  readonly nearShare: number;
};

/**
 * **The near mark of one cap**: the whole number at which a total is near it, `ceil(share × cap)` —
 * support's count of fifty is near at 38. Never past the cap, and never below one for a cap of one or
 * more, whatever the share; a share of one puts it at the cap, where the fill is told instead.
 */
export function nearMarkOf(cap: number, share: number): number {
  return Math.min(cap, Math.max(1, Math.ceil(cap * share)));
}

/** **A lane's near marks**: one for each cap that is everyone's, by {@link nearMarkOf}. */
export function nearMarksOf(
  caps: Pick<EmailImageCaps, 'perDay' | 'bytesPerDay' | 'bytesMax' | 'nearShare'>,
): { perDay: number; bytesPerDay: number; bytesMax: number } {
  return {
    perDay: nearMarkOf(caps.perDay, caps.nearShare),
    bytesPerDay: nearMarkOf(caps.bytesPerDay, caps.nearShare),
    bytesMax: nearMarkOf(caps.bytesMax, caps.nearShare),
  };
}

/**
 * **Why an image wasn't kept** — a closed set, stored on the message's listing and shown to staff:
 *
 * - `tooLarge`: over {@link MAX_IMAGE_BYTES}, by its listing or its download, or a picture too large
 *   for the cleaner to check (its pixels, a progressive JPEG's blocks, a PNG's inflated data).
 * - `notImage`: its bytes are not a still JPEG, PNG, WebP or HEIC, whatever its name or type said —
 *   none of the four, or one of a kind not kept (an animated PNG or WebP, a HEIC sequence or Live
 *   Photo, a 12-bit or lossless JPEG: the cleaner's `unsupported`).
 * - `notCleaned`: one of the four, but its hidden details couldn't be proven gone — damaged, past a
 *   count cap, hiding picture a viewer wouldn't show (the cleaner's `croppedContent`), or refused by
 *   its own verifier — so it isn't kept.
 * - `notFetched`: the mail provider never handed it over, after every try.
 * - `tooMany`: past the first of its email its lane keeps (`EmailImageCaps.perMessage`).
 * - `dayFull`: past a day's cap, its sender's or everyone's.
 * - `storageFull`: past its lane's `EmailImageCaps.bytesMax`, the most kept at once.
 * - `automated`: it came on an auto-reply or a bounce, whose attachments are never kept.
 * - `removed`: it was kept, and a staff member deleted it (support's `support.deleteImage`): its file
 *   is gone.
 */
export const IMAGE_NOT_KEPT_REASONS = [
  'tooLarge',
  'notImage',
  'notCleaned',
  'notFetched',
  'tooMany',
  'dayFull',
  'storageFull',
  'automated',
  'removed',
] as const;
export type ImageNotKeptReason = (typeof IMAGE_NOT_KEPT_REASONS)[number];

/** The numbers a lane's words may say, spelled as a person writes them (twelve and under). */
const SPELLED = [
  'no',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
];

/**
 * **What staff read beside an image that wasn't kept**, for a lane's caps: plain, true, and naming
 * nobody. Only `tooMany` depends on the lane — its `perMessage`, spelled (support's five: "Only the
 * first five images are kept"); every other reason reads the same in every lane.
 */
export function notKeptWordsOf(
  caps: Pick<EmailImageCaps, 'perMessage'>,
): Readonly<Record<ImageNotKeptReason, string>> {
  const n = caps.perMessage;
  return {
    tooLarge: 'Too large to keep',
    notImage: 'Not an image we keep',
    notCleaned: 'Couldn’t be cleaned of its hidden details',
    notFetched: 'Couldn’t be fetched',
    tooMany:
      n === 1
        ? 'Only the first image is kept'
        : `Only the first ${SPELLED[n] ?? String(n)} images are kept`,
    dayFull: 'Too many images today',
    storageFull: 'No room left to keep it',
    automated: 'Not kept from an automatic reply',
    removed: 'Deleted by staff',
  };
}

/** A provider attachment id as it may be put in a URL: letters, digits, `-` and `_` (a UUID today). */
const ATTACHMENT_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

/** Whether `id` has the shape of a provider attachment id. */
export function isAttachmentId(id: unknown): id is string {
  return typeof id === 'string' && ATTACHMENT_ID.test(id);
}

/** One attachment that may be an image we keep: to be fetched and decided by its bytes. */
export type ImageCandidate = {
  /** The provider's id for it, within this email's own listing (checked by {@link isAttachmentId}). */
  attachmentId: string;
  /** Its cleaned file name, as the listing would show it (`attachment` when it had none). */
  filename: string;
  /** Its declared type, cleaned: a hint, and what the listing shows if it's not kept. */
  contentType: string;
  /** Its listed size in bytes, or 0 when the listing gave none. */
  size: number;
};

/** The kinds of name an image may have, by its extension. */
const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'jpe', 'jfif', 'png', 'webp', 'heic', 'heif']);
/** The declared types that say "one of the four", before any `;` parameter. */
const IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/pjpeg',
  'image/png',
  'image/x-png',
  'image/webp',
  'image/heic',
  'image/heif',
]);

/** A disposition's or type's first token, before any `;` parameter, trimmed and lowercased. */
function tokenOf(value: unknown): string {
  if (typeof value !== 'string') return '';
  const semi = value.indexOf(';');
  return (semi < 0 ? value : value.slice(0, semi)).trim().toLowerCase();
}

/** Whether a listing suggests one of the four: its declared type, or its name's extension. */
function suggestsImage(contentType: unknown, filename: unknown): boolean {
  if (IMAGE_TYPES.has(tokenOf(contentType))) return true;
  if (typeof filename !== 'string') return false;
  const dot = filename.lastIndexOf('.');
  return (
    dot >= 0 &&
    IMAGE_EXTENSIONS.has(
      filename
        .slice(dot + 1)
        .trim()
        .toLowerCase(),
    )
  );
}

/** What {@link sortAttachments} makes of an email's listing. */
export type SortedAttachments = {
  /** Up to the lane's `perMessage`, in the order they arrived: each fetched, one at a time. */
  candidates: ImageCandidate[];
  /**
   * What is listed as not kept, an image's with its reason: with the candidates, at most the lane's
   * `caps.listed` in all, so a candidate that later isn't kept always has room.
   */
  dropped: DroppedAttachment[];
};

/**
 * **The size from which an inline part counts as a photo** (the founder, 2026-12-14; D450). Mail apps put a
 * photo dropped into a message's body inline, and report emails have done just that with photos that
 * mattered; a signature's logo or a social icon is inline too, and small. So an inline part is sorted
 * like any attachment from 50 KB up, or when its size is missing — the listing gives none, or 0 — so
 * an unknown leans toward keeping; below it, it is neither kept nor listed, as inline parts always
 * were. The size is the sender's word, only a hint for sorting: every cap after it — the fetch's 10 MB,
 * the bytes' own type, the cleaning, the five, the day's and the total's — holds all the same.
 */
export const INLINE_IMAGE_MIN_BYTES = 50 * 1024;

/**
 * **An email's attachments, sorted at filing**, in the email's own order — the order the sender put
 * them in, inline photos where they sit among the rest, so the five kept are the first five. An inline
 * part below {@link INLINE_IMAGE_MIN_BYTES} (a signature's logo) is neither kept nor listed; every
 * other part is sorted alike: one whose declared type or name suggests JPEG, PNG, WebP or HEIC, with
 * an id to fetch it by and a listed size within {@link MAX_IMAGE_BYTES}, a candidate while fewer than
 * the lane's `caps.perMessage` are; a suggested image past the size `tooLarge`, past those `tooMany`, and
 * one without a usable id `notFetched`; everything else listed as not kept, as it always was. **A
 * message describes at most the lane's `caps.listed` attachments in all** (support's ten): each
 * candidate holds a slot (kept, it is an image; not kept, it joins the listing), so the listing takes
 * the first of them less the candidates, in the order they arrived. Names and types are cleaned and capped as
 * `droppedAttachments` does. A listed size is a hint: the fetch holds the real one to the cap. Never
 * throws.
 */
export function sortAttachments(
  list: readonly ReceivedAttachment[],
  caps: Pick<EmailImageCaps, 'perMessage' | 'listed'>,
): SortedAttachments {
  const out: SortedAttachments = { candidates: [], dropped: [] };
  if (!Array.isArray(list)) return out;
  const listed: DroppedAttachment[] = [];
  for (const item of list) {
    if (item === null || typeof item !== 'object') continue;
    const raw = item.size;
    const size = typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : 0;
    // A small inline part is a logo, not a photo; an unknown size (0) is kept in, to be fetched.
    const inline = tokenOf(item.contentDisposition) === 'inline';
    if (inline && size > 0 && size < INLINE_IMAGE_MIN_BYTES) continue;
    const name = cleanHeaderText(item.filename ?? '', MAX_ATTACHMENT_FILENAME_LENGTH);
    const filename = name === '' ? 'attachment' : name;
    const contentType = cleanHeaderText(item.contentType ?? '', MAX_ATTACHMENT_TYPE_LENGTH);
    const entry: DroppedAttachment = { filename, contentType, size };
    if (suggestsImage(item.contentType, item.filename)) {
      let why: ImageNotKeptReason | null = null;
      if (size > MAX_IMAGE_BYTES) why = 'tooLarge';
      else if (out.candidates.length >= caps.perMessage) why = 'tooMany';
      else if (!isAttachmentId(item.id)) why = 'notFetched';
      if (why === null) {
        out.candidates.push({ attachmentId: item.id as string, ...entry });
        continue;
      }
      entry.why = why;
    }
    if (listed.length < caps.listed) listed.push(entry);
  }
  out.dropped = listed.slice(0, Math.max(0, caps.listed - out.candidates.length));
  return out;
}

/** The extension a kept image's name ends in, by what its bytes are. */
const KEPT_EXTENSIONS: Readonly<Record<KeptImageType, string>> = {
  jpeg: 'jpg',
  png: 'png',
  webp: 'webp',
  heic: 'heic',
};

/** Any extension a name ends in: a dot and up to ten letters or digits. */
const EXTENSION = /\.[A-Za-z0-9]{1,10}$/;

/**
 * **A kept image's name**: its listed name cleaned (every control and format character gone, so a
 * bidi override can't make it read reversed), its own extension replaced by the one its bytes are —
 * so `photo.html` kept as a JPEG is `photo.jpg`, and nothing saved from the console opens as anything
 * but an image — and capped at {@link MAX_ATTACHMENT_FILENAME_LENGTH}. `image.<ext>` when nothing is
 * left. Never throws.
 */
export function keptImageName(filename: unknown, type: KeptImageType): string {
  const ext = `.${KEPT_EXTENSIONS[type]}`;
  const clean = cleanHeaderText(typeof filename === 'string' ? filename : '', Infinity);
  const base = clean.replace(EXTENSION, '').replace(/[\\/]/g, '_');
  const whole = cutUnits(base, MAX_ATTACHMENT_FILENAME_LENGTH - ext.length).trim();
  return `${whole === '' || whole === 'attachment' ? 'image' : whole}${ext}`;
}

/**
 * **A name as a `Content-Disposition` carries it**: always `attachment`, so a browser saves rather
 * than shows it; the ASCII fallback keeps letters, digits, `.`, `-`, `_` and spaces (anything else an
 * `_`, never a quote or a backslash); the full name rides in RFC 5987's `filename*`, percent-encoded.
 */
export function attachmentDisposition(raw: string): string {
  // A lone surrogate can't be percent-encoded (`encodeURIComponent` throws on one): it goes first.
  const name = typeof raw === 'string' ? raw.replace(/\p{Cs}/gu, '') : '';
  const ascii = name.replace(/[^A-Za-z0-9._ -]/g, '_');
  const encoded = encodeURIComponent(name).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}
