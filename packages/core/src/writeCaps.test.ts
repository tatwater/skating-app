import { describe, expect, it } from 'vitest';
import {
  ACCESS_ALERT_NOTE_MAX_CHARS,
  ACCESS_LINE_MAX_CHARS,
  FLAG_NOTE_MAX_CHARS,
  IDEMPOTENCY_KEY_MAX_CHARS,
  PHOTO_CAPTION_MAX_CHARS,
  roomLeft,
  tooLongMessage,
} from './writeCaps';

describe('tooLongMessage — a cap at the write, said so a person can act on it', () => {
  it('lets text up to the cap through, and nothing at all', () => {
    expect(tooLongMessage('The caption', undefined, 10)).toBeNull();
    expect(tooLongMessage('The caption', '', 10)).toBeNull();
    expect(tooLongMessage('The caption', 'x'.repeat(10), 10)).toBeNull();
  });

  it('refuses one character past, with how long it is and what to cut it to', () => {
    expect(tooLongMessage('The note', 'x'.repeat(1_001), 1_000)).toBe(
      'The note is 1,001 characters. Shorten it to 1,000 or fewer.',
    );
  });

  it('holds the founder-approved defaults', () => {
    expect([PHOTO_CAPTION_MAX_CHARS, FLAG_NOTE_MAX_CHARS, IDEMPOTENCY_KEY_MAX_CHARS]).toEqual([
      500, 1_000, 128,
    ]);
  });
});

describe('roomLeft — a short box that says how full it is, and cuts nothing', () => {
  it('says nothing while there is plenty, then what is left, then how far past', () => {
    expect(roomLeft(undefined, 100)).toBeNull();
    expect(roomLeft('x'.repeat(59), 100)).toBeNull();
    expect(roomLeft('x'.repeat(60), 100)).toEqual({ over: false, words: '40 characters left' });
    expect(roomLeft('x'.repeat(99), 100)).toEqual({ over: false, words: '1 character left' });
    expect(roomLeft('x'.repeat(100), 100)).toEqual({ over: false, words: '0 characters left' });
    expect(roomLeft('x'.repeat(101), 100)).toEqual({ over: true, words: '1 character too long' });
  });

  it('counts what is sent, so spaces at the ends take no room', () => {
    expect(roomLeft(`  ${'x'.repeat(100)}  `, 100)?.over).toBe(false);
  });

  it('holds the line for the next skater inside what the server keeps', () => {
    expect(ACCESS_LINE_MAX_CHARS).toBeLessThan(ACCESS_ALERT_NOTE_MAX_CHARS);
  });
});
