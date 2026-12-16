import type { Id } from '@skating/convex/dataModel';
import { type KeptImageType, keptImageName } from '@skating/core';

import { formatBytes } from '../../../shell/byteWords';
import { utcOffsetWords, wallClockWords } from '../../../shell/timeWords';
import { MAX_SHOWN_PIXELS, MAX_SHOWN_PIXELS_TOGETHER } from './imageLimits';

/**
 * **An emailed message's kept images, as data** — the pure rules the console draws them by: which
 * images a message has (read nullish, so a page that deploys before its backend draws none), the
 * words beside each, the box each is drawn in, and whether a drawn image still needs turning
 * upright.
 *
 * Nothing here vouches for an image: a sender's address is a hint, and a stranger's file is a
 * stranger's file. Its name is the cleaned one the server keeps, drawn isolated and never cut.
 *
 * **Any inbox's**: nothing here knows support. The words are the inbox's own
 * ({@link EmailImageWords}, passed in), and a message's images arrive as the server's view gives them
 * (`lib/emailImages.imageFactsOf`, whatever the lane's fields are called).
 */

/** One kept image as the server serves it (`lib/emailImages.imageFactsOf`), in any lane. */
export type EmailImage = {
  imageId: Id<'emailImages'>;
  type: KeptImageType;
  bytes: number;
  name: string;
  /** The size it is shown at, its orientation applied. */
  width: number;
  height: number;
  /** The file's own EXIF orientation (1–8), for a browser that draws it without applying it. */
  orientation: number;
  /**
   * When the photo's file says it was taken, if its inbox keeps that: the camera's clock as written
   * (`YYYY-MM-DDTHH:MM:SS`) and that clock's UTC offset in minutes when known. The file's claim; a
   * server one deploy older serves none.
   */
  takenAt?: { local: string; offsetMinutes?: number };
};

/**
 * A message's images and how many are still being brought in, as an inbox's view serves them. A
 * server one deploy older serves neither field: no images and nothing pending, never a crash.
 */
export function imagesOf(facts: {
  images?: readonly EmailImage[] | undefined;
  imagesPending?: number | undefined;
}): {
  images: readonly EmailImage[];
  pending: number;
} {
  const pending = facts.imagesPending ?? 0;
  return {
    images: facts.images ?? [],
    pending: Number.isInteger(pending) && pending > 0 ? pending : 0,
  };
}

/** The image types this build knows how to draw (a newer server may serve one it doesn't). */
export const KNOWN_IMAGE_TYPES = ['jpeg', 'png', 'webp', 'heic'] as const;
export type KnownImageType = (typeof KNOWN_IMAGE_TYPES)[number];

export const isKnownImageType = (type: string): type is KnownImageType =>
  (KNOWN_IMAGE_TYPES as readonly string[]).includes(type);

/**
 * **The name a download is saved under**: the stored name with its extension forced from the stored
 * type, here as on the server (core's `keptImageName`, the same rule), so a name the server got wrong
 * still never saves as something that opens as anything but an image. An image of a type this build
 * doesn't know is saved as plain bytes, `.bin`.
 */
export function downloadNameOf(image: Pick<EmailImage, 'name' | 'type'>): string {
  if (isKnownImageType(image.type)) return keptImageName(image.name, image.type);
  const base = keptImageName(image.name, 'jpeg').replace(/\.jpg$/, '');
  return `${base}.bin`;
}

/** "JPEG · 2.1 MB", in the inbox's words; an image of a type this build doesn't know, its size alone. */
export const imageFactsWords = (
  image: Pick<EmailImage, 'type' | 'bytes'>,
  words: Pick<EmailImageWords, 'imageFacts' | 'imageKind'>,
): string =>
  isKnownImageType(image.type)
    ? words.imageFacts(words.imageKind[image.type], formatBytes(image.bytes))
    : formatBytes(image.bytes);

/**
 * "Taken 3 Dec 2026, 14:14 (camera's clock)", in the inbox's words: the camera's own clock, never
 * converted to the viewer's zone, with its offset when the file gave one. `null` when the image
 * carries no capture time.
 */
export const takenWords = (
  image: Pick<EmailImage, 'takenAt'>,
  words: Pick<EmailImageWords, 'imageTaken'>,
): string | null =>
  image.takenAt === undefined
    ? null
    : words.imageTaken(
        wallClockWords(image.takenAt.local),
        utcOffsetWords(image.takenAt.offsetMinutes),
      );

/** "2 images are still being brought in.", in the inbox's words; `null` when none is. */
export const pendingWords = (
  pending: number,
  words: Pick<EmailImageWords, 'imagesPending'>,
): string | null => (pending > 0 ? words.imagesPending(pending) : null);

/**
 * The box every image is drawn in, at rest and shown: a tile 128 × 96, so three sit across the
 * thread's column (430 px beside the side panel) and two across a phone's (282 px), and five fit in
 * two rows of the column.
 */
export const TILE = { width: 128, height: 96 } as const;

/**
 * The widest (and, turned, the tallest) shape a tile draws: a panorama is drawn at 3 : 1 inside its
 * tile, the image contained in that box, so it never takes over the row or thins to a line.
 */
export const MAX_RATIO = 3;

/**
 * The box an image of `width` × `height` (as it is shown) is drawn in, inside the tile: its shape,
 * the ratio held between 1 : 3 and 3 : 1, as large as the tile allows. A shape the server couldn't
 * read (a zero side) is drawn square.
 */
export function tileBox(width: number, height: number): { width: number; height: number } {
  const raw = width > 0 && height > 0 ? width / height : 1;
  const ratio = Math.min(MAX_RATIO, Math.max(1 / MAX_RATIO, raw));
  const tileRatio = TILE.width / TILE.height;
  return ratio >= tileRatio
    ? { width: TILE.width, height: Math.round(TILE.width / ratio) }
    : { width: Math.round(TILE.height * ratio), height: TILE.height };
}

/**
 * An image's pixels by its stored size (the server's, as the view serves it: shown, which has the
 * same area), or `null` when that size isn't two positive integers, which reads as past every
 * budget.
 */
export function pixelsOf(image: Pick<EmailImage, 'width' | 'height'>): number | null {
  const { width, height } = image;
  return Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0
    ? width * height
    : null;
}

/**
 * **Whether an image may be shown**, with `open` pixels already shown or being shown in its message:
 * `null` when it may; `tooLarge` past {@link MAX_SHOWN_PIXELS} alone (or with no size to count, so
 * it fails closed); `tooMany` when it fits alone but not beside what is open
 * ({@link MAX_SHOWN_PIXELS_TOGETHER}). Checked before anything of the image is fetched or decoded.
 */
export function showRefusal(
  image: Pick<EmailImage, 'width' | 'height'>,
  open: number,
): 'tooLarge' | 'tooMany' | null {
  const pixels = pixelsOf(image);
  if (pixels === null || pixels > MAX_SHOWN_PIXELS) return 'tooLarge';
  return open + pixels > MAX_SHOWN_PIXELS_TOGETHER ? 'tooMany' : null;
}

/**
 * Whether an image the browser drew must be turned upright on a canvas: its stored `orientation` is
 * anything but upright (2 to 8, squares too), and its format's probe found this browser draws that
 * format without its orientation (`drawsIt` is `false`). A browser that applies it (`true`), or one
 * whose probe couldn't tell (`null`), is shown the image as drawn — never turned on a guess.
 */
export function mustTurn(orientation: number | undefined, drawsIt: boolean | null): boolean {
  const o = orientation ?? 1;
  return Number.isInteger(o) && o >= 2 && o <= 8 && drawsIt === false;
}

/**
 * How a stored image is drawn upright on a canvas, for an EXIF `orientation`: the canvas's size and
 * the transform (`ctx.setTransform(a, b, c, d, e, f)`) its `drawImage(img, 0, 0)` is drawn under.
 * `width` × `height` is the image as stored. An orientation outside 1 to 8 is upright (1).
 */
export function uprightTransform(
  orientation: number,
  width: number,
  height: number,
): { width: number; height: number; transform: [number, number, number, number, number, number] } {
  const w = width;
  const h = height;
  switch (orientation) {
    case 2:
      return { width: w, height: h, transform: [-1, 0, 0, 1, w, 0] };
    case 3:
      return { width: w, height: h, transform: [-1, 0, 0, -1, w, h] };
    case 4:
      return { width: w, height: h, transform: [1, 0, 0, -1, 0, h] };
    case 5:
      return { width: h, height: w, transform: [0, 1, 1, 0, 0, 0] };
    case 6:
      return { width: h, height: w, transform: [0, 1, -1, 0, h, 0] };
    case 7:
      return { width: h, height: w, transform: [0, -1, -1, 0, h, w] };
    case 8:
      return { width: h, height: w, transform: [0, -1, 1, 0, 0, w] };
    default:
      return { width: w, height: h, transform: [1, 0, 0, 1, 0, 0] };
  }
}

/**
 * **The words a message's images are drawn with**, as the inbox that shows them supplies them — the
 * block has none of its own, so a second inbox's images read in that inbox's words. Support's are
 * the Ticket handler's (`TICKET_WORDS`, which `TicketEmail` passes whole).
 */
export type EmailImageWords = {
  /** The list's name for a reader. */
  readonly images: string;
  /** How many of a message's images are still being brought in (1 and up). */
  readonly imagesPending: (count: number) => string;
  /** An image's type as a person says it. */
  readonly imageKind: Readonly<Record<KnownImageType, string>>;
  /** An image's type beside its size: "JPEG · 2.1 MB". */
  readonly imageFacts: (kind: string, size: string) => string;
  /**
   * When the photo's file says it was taken: `when` is the camera's clock ("3 Dec 2026, 14:14"),
   * `offset` that clock's UTC offset ("UTC−5") or `null`. The words say whose clock it is.
   */
  readonly imageTaken: (when: string, offset: string | null) => string;
  readonly showImage: string;
  readonly hideImage: string;
  readonly showAllImages: string;
  readonly downloadImage: string;
  readonly deleteImage: string;
  /** A Show still fetching, for a reader. */
  readonly imageLoading: string;
  /** An image's text alternative, by its place among the message's: never its name. */
  readonly imageAlt: (n: number, of: number) => string;
  /** A shown image's press, opening it larger, by its place. */
  readonly openImage: (n: number, of: number) => string;
  /** The viewer's own close. */
  readonly closeImage: string;
  /** The toast when the route answers its 404: deleted, or its file gone. */
  readonly imageGone: string;
  /** The toast when a fetch failed. */
  readonly imageFailed: string;
  /** A HEIC this browser can't draw and couldn't convert. */
  readonly heicCantShow: string;
  /** Any other image the browser couldn't draw. */
  readonly imageCantShow: string;
  /** An image too large to draw here ({@link showRefusal}'s `tooLarge`): it can still be downloaded. */
  readonly imageTooLarge: string;
  /** An image that would pass what the message may hold shown at once (`tooMany`): hide one first. */
  readonly imageTooMany: string;
  /** The delete's confirm: its title, what it does, and its action. */
  readonly deleteImageTitle: string;
  readonly deleteImageBody: string;
  readonly deleteImageConfirm: string;
};

/** The words the fetch and draw toast or show (`useEmailImages`). */
export type EmailImageFetchWords = Pick<
  EmailImageWords,
  'imageGone' | 'imageFailed' | 'heicCantShow' | 'imageCantShow' | 'imageTooLarge' | 'imageTooMany'
>;
