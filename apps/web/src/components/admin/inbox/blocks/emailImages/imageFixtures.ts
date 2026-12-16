import type { Id } from '@skating/convex/dataModel';

import type { EmailImage, EmailImageWords } from './imageModel';

/**
 * **A message's images for the stories and tests**, any inbox's: kept images as the server serves
 * them, and a set of words in the shape an inbox supplies ({@link IMAGE_WORDS}; support's own are the
 * Ticket handler's, which its stories pass). Only stories and tests import this.
 */

/** A kept image as the server serves it: its width and height as shown (its orientation applied). */
export const keptImage = (
  name: string,
  type: EmailImage['type'],
  bytes: number,
  width: number,
  height: number,
  orientation = 1,
): EmailImage => ({
  imageId: `img_${name.replace(/[^a-z0-9]/giu, '_').slice(0, 40)}` as Id<'emailImages'>,
  type,
  bytes,
  name,
  width,
  height,
  orientation,
});

/** One photo of the shore, landscape. */
export const SHORE_JPEG = keptImage('shore.jpg', 'jpeg', 2_202_010, 1600, 1200);

/**
 * Five of every shape: a portrait, a landscape, a panorama, a tiny logo, and a phone photo stored
 * sideways (orientation 6), served upright — 960 wide, 1280 high.
 */
export const FIVE_IMAGES: EmailImage[] = [
  keptImage('IMG_2041.jpg', 'jpeg', 3_100_000, 1200, 1600),
  keptImage('dock-from-the-north.png', 'png', 1_840_000, 1600, 900),
  keptImage('whole-lake-panorama.webp', 'webp', 4_400_000, 12_000, 1000),
  keptImage('logo.png', 'png', 1204, 32, 32),
  {
    ...keptImage('from-my-phone.jpg', 'jpeg', 2_600_000, 960, 1280, 6),
    takenAt: { local: '2026-12-03T14:14:00', offsetMinutes: -300 },
  },
];

/** A WebP stored sideways (orientation 6): a browser that ignores its orientation draws it stored. */
export const TURNED_WEBP = keptImage('sideways.webp', 'webp', 12_000, 96, 128, 6);

/** An iPhone photo, whose file names when it was taken but not its clock's offset. */
export const HEIC_PHOTO: EmailImage = {
  ...keptImage('IMG_0001.HEIC', 'heic', 2_900_000, 4032, 3024),
  takenAt: { local: '2026-12-02T07:41:09' },
};

/**
 * The longest line a capture time can make: two-digit day, a quarter-hour offset (UTC+5:45). Its
 * tile is the narrowest a tile gets (`TILE`), so the line must wrap inside it.
 */
export const LONGEST_TAKEN: EmailImage = {
  ...keptImage('IMG_9999.jpg', 'jpeg', 3_100_000, 4032, 3024),
  takenAt: { local: '2026-12-31T23:59:00', offsetMinutes: 345 },
};

/**
 * 200 characters, a second extension at its end, and a right-to-left override inside: isolated, it
 * reorders nothing around it, and it wraps, never cut.
 */
export const LONG_IMAGE_NAME = (() => {
  const tail = '-\u202Egpj.\u202C.png.exe';
  const head = 'pressure-ridge-by-the-north-dock-'.repeat(7);
  return `${head.slice(0, 200 - tail.length)}${tail}`;
})();

/**
 * **Words in the shape an inbox supplies**, for the block's own tests: an inbox's, not support's
 * (support's are `TICKET_WORDS`, asserted where they live), so a test reads what the block does with
 * whatever it is given.
 */
export const IMAGE_WORDS: EmailImageWords = {
  images: 'Images on this note',
  imagesPending: (count) =>
    count === 1
      ? '1 image is still on its way.'
      : `${count.toLocaleString('en-US')} images are still on their way.`,
  imageKind: { jpeg: 'JPEG', png: 'PNG', webp: 'WebP', heic: 'HEIC' },
  imageFacts: (kind, size) => `${kind}, ${size}`,
  imageTaken: (when, offset) => `Shot ${when}${offset === null ? '' : ` ${offset}`}, by its camera`,
  showImage: 'Show',
  hideImage: 'Hide',
  showAllImages: 'Show all',
  downloadImage: 'Download',
  deleteImage: 'Delete',
  imageLoading: 'Loading',
  imageAlt: (n, of) => `Image ${n} of ${of}`,
  openImage: (n, of) => `Open image ${n} of ${of}`,
  closeImage: 'Close',
  imageGone: 'Gone.',
  imageFailed: 'Didn’t load.',
  heicCantShow: 'No HEIC here.',
  imageCantShow: 'Can’t show it.',
  imageTooLarge: 'Too big to draw.',
  imageTooMany: 'Hide one first.',
  deleteImageTitle: 'Delete it?',
  deleteImageBody: 'For good.',
  deleteImageConfirm: 'Delete for good',
};
