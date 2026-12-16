/**
 * **How much of a stranger's images the console will draw: the limits, in one place.** Tune them
 * here and nowhere else. Every count is pixels by an image's **stored** size (the server's, which the
 * cleaner proved when it kept the file), never a number read from the bytes fetched. A file's bytes
 * say little about the memory drawing it takes: the fetch cap bounds the bytes, and the cleaner keeps
 * a PNG whose image data inflates to 256 MiB, so a file of a few KB can be hundreds of megapixels.
 */

/**
 * The most pixels one image is drawn at: 64 megapixels, 256 MB drawn as RGBA (4 bytes a pixel). An
 * iPhone panorama (16,382 × 3,856, 63.2 MP) and a Pixel's 50-megapixel photo (8,160 × 6,144,
 * 50.1 MP) both fit. Past it, an image is never fetched to be shown, decoded or turned; it can still
 * be downloaded, as bytes.
 */
export const MAX_SHOWN_PIXELS = 64_000_000;

/**
 * The most pixels one message's images may hold shown, or being shown, at once: 256 megapixels, five
 * 50-megapixel photos or twenty 12-megapixel ones. An image counts from the moment its Show is
 * accepted, and gives its pixels back when it is hidden, deleted, fails or can't be drawn.
 */
export const MAX_SHOWN_PIXELS_TOGETHER = 256_000_000;

/**
 * The most pixels a HEIC's conversion decodes, checked in its worker (`heic/decodeHeic`) against the
 * size the file itself declares: a 48-megapixel phone photo fits.
 */
export const MAX_HEIC_PIXELS = 50_000_000;
