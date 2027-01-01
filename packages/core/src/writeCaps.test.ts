import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  ACCESS_ALERT_NOTE_MAX_CHARS,
  ACCESS_LINE_MAX_CHARS,
  addToFlagNote,
  cleanCaption,
  FLAG_NOTE_MAX_CHARS,
  flagNoteRoom,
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

describe('addToFlagNote — flagging the same thing for the same reason again (D645)', () => {
  it('adds nothing for no words, or for words the note has', () => {
    expect(addToFlagNote('Thin by the dam.', undefined)).toEqual({ kind: 'same' });
    expect(addToFlagNote('Thin by the dam.', '   ')).toEqual({ kind: 'same' });
    expect(addToFlagNote('Thin by the dam.', ' Thin by the dam. ')).toEqual({ kind: 'same' });
    expect(addToFlagNote(undefined, undefined)).toEqual({ kind: 'same' });
  });

  it('puts new words under the old, and the same ones sent again still add nothing', () => {
    const added = addToFlagNote('Thin by the dam.', 'I went through there.');
    expect(added).toEqual({ kind: 'added', note: 'Thin by the dam.\n\nI went through there.' });
    const note = added.kind === 'added' ? added.note : '';
    expect(addToFlagNote(note, 'I went through there.')).toEqual({ kind: 'same' });
    expect(addToFlagNote(note, note)).toEqual({ kind: 'same' });
    expect(addToFlagNote(undefined, 'First words.')).toEqual({
      kind: 'added',
      note: 'First words.',
    });
  });

  it('keeps a short answer that is only part of a word already there', () => {
    expect(addToFlagNote('Not true.', 'No')).toEqual({ kind: 'added', note: 'Not true.\n\nNo' });
  });

  it('refuses words that don’t fit, and says how much room there is', () => {
    const held = 'n'.repeat(FLAG_NOTE_MAX_CHARS - 12);
    expect(addToFlagNote(held, 'x'.repeat(10))).toMatchObject({ kind: 'added' });
    expect(addToFlagNote(held, 'x'.repeat(11))).toEqual({
      kind: 'full',
      message:
        'You’ve already flagged this, and a moderator will read what you wrote. In that note there’s room for 10 more characters.',
    });
    expect(addToFlagNote('n'.repeat(FLAG_NOTE_MAX_CHARS - 3), 'no')).toMatchObject({
      message: expect.stringContaining('there’s room for 1 more character.'),
    });
    expect(addToFlagNote('n'.repeat(FLAG_NOTE_MAX_CHARS), 'x')).toMatchObject({
      message: expect.stringContaining(
        'there’s no room for more. You can say the rest under another reason.',
      ),
    });
  });

  it('counts the room that’s left as the write does', () => {
    expect(flagNoteRoom(undefined)).toBe(FLAG_NOTE_MAX_CHARS);
    expect(flagNoteRoom('  ')).toBe(FLAG_NOTE_MAX_CHARS);
    expect(flagNoteRoom('n'.repeat(FLAG_NOTE_MAX_CHARS - 1))).toBe(0);
    for (const length of [1, 500, FLAG_NOTE_MAX_CHARS - 3]) {
      const held = 'n'.repeat(length);
      const room = flagNoteRoom(held);
      expect(addToFlagNote(held, 'x'.repeat(room)).kind).toBe('added');
      expect(addToFlagNote(held, 'x'.repeat(room + 1)).kind).toBe('full');
    }
  });
});

describe('a photo’s caption', () => {
  it('is one line, with nothing around it', () => {
    expect(cleanCaption('  The crack,\n\n by   the inlet\t')).toBe('The crack, by the inlet');
    for (const nothing of ['', '  \n ', null, undefined]) {
      expect(cleanCaption(nothing)).toBeUndefined();
    }
  });
  it('once clean stays as it is, and is never longer than what was typed', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'grapheme' }), (typed) => {
        const clean = cleanCaption(typed);
        expect(cleanCaption(clean)).toBe(clean);
        expect((clean ?? '').length).toBeLessThanOrEqual(typed.length);
        expect(clean ?? '').not.toMatch(/\n|^\s|\s$/);
      }),
    );
  });
});
