import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MAX_EMAIL_REFERENCES, MAX_EMAIL_SUBJECT_LENGTH, MAX_MESSAGE_ID_LENGTH } from '../textCaps';
import {
  cleanHeaderText,
  cleanMessageId,
  cleanSubject,
  headerSubject,
  parseReferences,
  replySubject,
  threadHeaders,
} from './headers';

/** What must never reach a header value: CR, LF, every control and format character, a lone half. */
const UNSAFE = /[\p{Cc}\p{Cf}\p{Cs}\u2028\u2029]/u;

/** Any string, with header-breaking characters dense in it. */
const hostile = fc.oneof(
  fc.string({ unit: 'binary', maxLength: 600, size: 'max' }),
  fc.string({
    unit: fc.constantFrom(
      '\r',
      '\n',
      '\r\n',
      '\t',
      ' ',
      '\u0000',
      '\u2028',
      '\u200b',
      '\ud800',
      'R',
      'e',
      ':',
      'x',
      '<',
      '>',
      '@',
    ),
    maxLength: 600,
  }),
);

/** A message id that cleans to itself. */
const validId = fc
  .string({ unit: fc.constantFrom(...'abcxyz0189.-_+=@$%!~'), minLength: 1, maxLength: 60 })
  .map((s) => `<${s}>`);

function safe(value: string, cap: number) {
  expect(value).not.toMatch(UNSAFE);
  expect(value.length).toBeLessThanOrEqual(cap);
}

describe('no value built for a header carries a control character, and each is within its cap', () => {
  it('cleanHeaderText, for any cap', () => {
    fc.assert(
      fc.property(hostile, fc.integer({ min: -5, max: 700 }), (s, max) => {
        const clean = cleanHeaderText(s, max);
        safe(clean, Math.max(0, max));
        expect(clean).toBe(clean.trim());
        expect(clean).not.toMatch(/\s\s/u);
        expect(cleanHeaderText(clean, max)).toBe(clean);
      }),
      { numRuns: 5_000 },
    );
  });

  it('cleanSubject and replySubject', () => {
    fc.assert(
      fc.property(hostile, (s) => {
        safe(cleanSubject(s), MAX_EMAIL_SUBJECT_LENGTH);
        safe(headerSubject(s), MAX_EMAIL_SUBJECT_LENGTH);
        // Encoded words in, the same guarantees out: hidden controls are found after decoding.
        const b = btoa(String.fromCharCode(...new TextEncoder().encode(s.slice(0, 60))));
        safe(headerSubject(`=?UTF-8?B?${b}?=`), MAX_EMAIL_SUBJECT_LENGTH);
        const reply = replySubject(s);
        if (reply === null) return;
        safe(reply, MAX_EMAIL_SUBJECT_LENGTH);
        expect(reply.startsWith('Re: ')).toBe(true);
        expect(reply.slice(4)).not.toMatch(/^re\s*:/i);
        expect(replySubject(reply)).toBe(reply);
      }),
      { numRuns: 5_000 },
    );
  });

  it('cleanMessageId', () => {
    fc.assert(
      fc.property(hostile, (s) => {
        const id = cleanMessageId(s);
        if (id === null) return;
        safe(id, MAX_MESSAGE_ID_LENGTH);
        expect(id).toMatch(/^<[!-;=?-~]+>$/);
        expect(cleanMessageId(id)).toBe(id);
      }),
      { numRuns: 5_000 },
    );
  });

  it('threadHeaders, from hostile and valid ids alike', () => {
    const someId = fc.oneof(hostile, validId);
    fc.assert(
      fc.property(
        fc.option(someId, { nil: null }),
        fc.array(someId, { maxLength: 30 }),
        (inReplyTo, references) => {
          const headers = threadHeaders({ inReplyTo, references });
          for (const [name, value] of Object.entries(headers)) {
            expect(['In-Reply-To', 'References']).toContain(name);
            safe(value, MAX_MESSAGE_ID_LENGTH);
            // The whole line, `Name: value`, inside RFC 5322's 998 characters.
            expect(`${name}: ${value}`.length).toBeLessThanOrEqual(998);
          }
          const ids = headers.References?.split(' ') ?? [];
          expect(ids.length).toBeLessThanOrEqual(MAX_EMAIL_REFERENCES);
          expect(new Set(ids).size).toBe(ids.length);
          for (const id of ids) expect(cleanMessageId(id)).toBe(id);
          // In-Reply-To, wherever else the chain named it, is its newest link.
          const inReply = headers['In-Reply-To'];
          if (inReply !== undefined) expect(ids.at(-1)).toBe(inReply);
        },
      ),
      { numRuns: 3_000 },
    );
  });
});

describe('parseReferences', () => {
  it('reads valid ids back in order, each once, the newest ten', () => {
    fc.assert(
      fc.property(
        fc.array(validId, { maxLength: 30 }),
        fc.constantFrom(' ', '\r\n ', '\t', ','),
        (ids, sep) => {
          // Each once, at its newest mention: the reversed list deduped, reversed back.
          const newest = [...new Set([...ids].reverse())].reverse();
          expect(parseReferences(ids.join(sep))).toEqual(newest.slice(-MAX_EMAIL_REFERENCES));
        },
      ),
      { numRuns: 3_000 },
    );
  });

  it('returns only clean ids, at most ten, for any input', () => {
    fc.assert(
      fc.property(hostile, (s) => {
        const ids = parseReferences(s);
        expect(ids.length).toBeLessThanOrEqual(MAX_EMAIL_REFERENCES);
        expect(new Set(ids).size).toBe(ids.length);
        for (const id of ids) expect(cleanMessageId(id)).toBe(id);
      }),
      { numRuns: 5_000 },
    );
  });

  it('stays linear on hostile brackets', () => {
    const started = performance.now();
    for (const s of [
      '<'.repeat(1_000_000),
      '>'.repeat(1_000_000),
      '<a'.repeat(500_000),
      `${'<'.repeat(500_000)}${'>'.repeat(500_000)}`,
    ]) {
      expect(parseReferences(s).length).toBeLessThanOrEqual(1);
    }
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});
