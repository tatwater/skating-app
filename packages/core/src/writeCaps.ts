/**
 * How long a person's free text may be, decided at the write (B01, the read-budget inventory).
 *
 * Each of these fields was uncapped, so every read of its rows had to be charged as a whole document.
 * The caps are the founder-approved defaults. Most boxes don't stop at them (the web's flag notes do,
 * D646; the phone's don't yet), so a write past one is refused with a message a person can act on; rows
 * already longer stay as they are.
 */

/**
 * An access alert's note: a sentence about a gate, not an essay. Unlike the caps below, the alert
 * writer has always cut a longer note to this rather than refused it, and still does.
 */
export const ACCESS_ALERT_NOTE_MAX_CHARS = 500;
/**
 * The one line a report leaves for the next skater about the launch or the lot. It's shown whole, never
 * cut: on the report, and under Getting there on the lake's page, once for each thing they found there. So
 * it is held to what still reads as a line in both: about six lines of a phone's card. Anything longer is
 * the report's own words.
 */
export const ACCESS_LINE_MAX_CHARS = 280;
/** How near its limit a line is before the room left is said. */
const ROOM_SAID_WITHIN = 40;
/** A photo's caption. */
export const PHOTO_CAPTION_MAX_CHARS = 500;

/**
 * A photo's caption as it is stored: one line, with nothing around it and no line breaks or runs of
 * spaces in it. `undefined` when nothing was said, so an emptied box stores no caption at all. The
 * apps and the server both clean by this, so what the box holds and what a reader sees agree.
 */
export function cleanCaption(text: string | null | undefined): string | undefined {
  const line = text?.replace(/\s+/g, ' ').trim() ?? '';
  return line === '' ? undefined : line;
}
/** The note a person adds to a flag. */
export const FLAG_NOTE_MAX_CHARS = 1_000;
/** An offline write's retry key: the apps send a UUID, about 36 characters. */
export const IDEMPOTENCY_KEY_MAX_CHARS = 128;

/**
 * What a person writing in one short box is told as it fills: the characters left, once there are few,
 * and how many too many past the end. `null` while there's plenty. Nothing is ever cut for them.
 */
export function roomLeft(
  text: string | undefined,
  max: number,
): { over: boolean; words: string } | null {
  const left = max - (text?.trim().length ?? 0);
  if (left > ROOM_SAID_WITHIN) return null;
  const n = Math.abs(left);
  const chars = n === 1 ? '1 character' : `${n} characters`;
  return left < 0
    ? { over: true, words: `${chars} too long` }
    : { over: false, words: `${chars} left` };
}

/**
 * What a person is told when their text is past its cap, or `null` when it fits. `what` names the
 * field the way the person knows it ("The caption", "The note"). Counted in characters as
 * JavaScript counts them, as every other cap in the app is.
 */
export function tooLongMessage(what: string, text: string | undefined, max: number): string | null {
  if (text === undefined || text.length <= max) return null;
  return `${what} is ${text.length.toLocaleString('en-US')} characters. Shorten it to ${max.toLocaleString('en-US')} or fewer.`;
}

/** What goes between a flag's note and words added to it later. */
const NOTE_BREAK = '\n\n';

/** What a flag sent again, for the same reason, does to the note it has (D645). */
export type AddedNote =
  | { kind: 'same' }
  | { kind: 'added'; note: string }
  | { kind: 'full'; message: string };

/** How many characters can still be added to a flag's note, past the blank line that goes between. */
export function flagNoteRoom(held: string | undefined): number {
  const note = held?.trim() ?? '';
  return note === ''
    ? FLAG_NOTE_MAX_CHARS
    : Math.max(0, FLAG_NOTE_MAX_CHARS - note.length - NOTE_BREAK.length);
}

/**
 * A flag's note with what its person says when they flag the same thing for the same reason again:
 * under what it says, so a moderator reads both. Words it already has add nothing (a second press,
 * or a phone trying again). The whole note keeps to one note's cap, and words that don't fit are
 * refused rather than cut, with how much room there is, and where the rest can go.
 */
export function addToFlagNote(held: string | undefined, more: string | undefined): AddedNote {
  const words = more?.trim() ?? '';
  const note = held?.trim() ?? '';
  // Whole paragraphs, so a short answer isn't lost for being part of a word they wrote before.
  const has = `${NOTE_BREAK}${note}${NOTE_BREAK}`.includes(`${NOTE_BREAK}${words}${NOTE_BREAK}`);
  if (words === '' || has) return { kind: 'same' };
  const whole = note === '' ? words : `${note}${NOTE_BREAK}${words}`;
  if (whole.length <= FLAG_NOTE_MAX_CHARS) return { kind: 'added', note: whole };
  const room = flagNoteRoom(held);
  const left =
    room === 0
      ? 'there’s no room for more. You can say the rest under another reason'
      : `there’s room for ${room.toLocaleString('en-US')} more ${room === 1 ? 'character' : 'characters'}`;
  return {
    kind: 'full',
    message: `You’ve already flagged this, and a moderator will read what you wrote. In that note ${left}.`,
  };
}
