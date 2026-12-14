/**
 * **An emailed body made safe to draw** (B06, plan §3.4). A stranger's email is shown to staff as
 * text, and some characters in text change what a reader sees rather than add to it: a bidi override
 * (U+202E) makes a line read reversed, a NUL or an ESC is drawn as nothing or as noise, and a lone
 * surrogate is half a character. This is the one cleaning step every emailed body takes, the plain
 * `text` part and the text read out of the HTML alike, **after** character references are decoded —
 * so `&#x202E;` is removed the same as a raw U+202E.
 */

/**
 * Removed: every C0 and C1 control (Cc) but LF and tab, the bidi embedding, override and isolate
 * controls (U+202A–U+202E, U+2066–U+2069), the byte-order mark U+FEFF, and every lone surrogate (Cs,
 * which in `u` mode matches only an unpaired half). Other format characters stay: U+200D joins an
 * emoji, and U+200B–U+200C are harmless and common.
 */
const NOT_DRAWN = /(?![\n\t])[\p{Cc}\p{Cs}‪-‮⁦-⁩﻿]/gu;

/**
 * `s` with CRLF and a lone CR read as LF, then everything {@link NOT_DRAWN} removed. Never longer
 * than its input, idempotent, and total: a non-string is the empty string.
 */
export function cleanBodyText(s: string): string {
  if (typeof s !== 'string') return '';
  return s.replace(/\r\n?/g, '\n').replace(NOT_DRAWN, '');
}
