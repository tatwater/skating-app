import { describe, expect, test } from 'vitest';

import {
  type EmailImageWords,
  imageFactsWords,
  pendingWords,
  takenWords,
} from '../../blocks/emailImages/imageModel';
import { TICKET_WORDS } from './ticketWords';

/**
 * **Support's words for its images** — the Ticket handler's, which it passes to the image block
 * whole (the block has none of its own): an image's facts, and how many are still being brought in.
 */

/** Support's words, as the block takes them (a word the block asks for and support lacks fails here). */
const W: EmailImageWords = TICKET_WORDS;

describe('support’s words beside an image', () => {
  test('its type as a person says it, then its size', () => {
    expect(imageFactsWords({ type: 'jpeg', bytes: 2_202_010 }, W)).toBe('JPEG · 2.1 MB');
    expect(imageFactsWords({ type: 'png', bytes: 412 }, W)).toBe('PNG · 412 B');
    expect(imageFactsWords({ type: 'webp', bytes: 88_000 }, W)).toBe('WebP · 85.9 KB');
    expect(imageFactsWords({ type: 'heic', bytes: 1024 }, W)).toBe('HEIC · 1.0 KB');
  });

  test('when the photo was taken, on the camera’s own clock, and its offset when known', () => {
    expect(takenWords({ takenAt: { local: '2026-12-03T14:14:00', offsetMinutes: -300 } }, W)).toBe(
      'Taken 3 Dec 2026, 14:14 (camera’s clock, UTC\u22125)',
    );
    expect(takenWords({ takenAt: { local: '2026-12-03T14:14:00' } }, W)).toBe(
      'Taken 3 Dec 2026, 14:14 (camera’s clock)',
    );
    expect(takenWords({}, W)).toBeNull();
  });

  test('how many are still being brought in, or nothing', () => {
    expect(pendingWords(0, W)).toBeNull();
    expect(pendingWords(1, W)).toBe('1 image is still being brought in.');
    expect(pendingWords(3, W)).toBe('3 images are still being brought in.');
    expect(pendingWords(1200, W)).toBe('1,200 images are still being brought in.');
  });

  test('the toasts and the confirm say what happened, in support’s words', () => {
    expect(W.imageGone).toBe('This image isn’t available anymore.');
    expect(W.imageFailed).toBe('Couldn’t load this image. Try again.');
    expect(W.deleteImageTitle).toBe('Delete this image?');
  });

  test('an image past what may be drawn says why on its tile, in support’s words', () => {
    expect(W.imageTooLarge).toBe('Too large to show here.');
    expect(W.imageTooMany).toBe('Too many images open. Hide one to show this.');
  });
});
