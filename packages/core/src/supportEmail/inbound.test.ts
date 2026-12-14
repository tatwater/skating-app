import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  MAX_EMAIL_REFERENCES,
  MAX_INBOUND_BODY_LENGTH,
  MAX_STORED_MESSAGE_ID_LENGTH,
  MAX_SUPPORT_BODY_LENGTH,
} from '../textCaps';
import { emailText } from './emailText';
import {
  INBOUND_DAY_MS,
  INBOUND_HOUR_MS,
  INBOUND_HTML_TEXT_LIMIT,
  INBOUND_LEDGER_KEEP_MS,
  INBOUND_PER_TICKET_DAY,
  INBOUND_PER_TICKET_TOTAL,
  inboundBody,
  mergeReferences,
  openingExcerpt,
  storedMessageId,
} from './inbound';
import { cutEmailBody, splitQuoted } from './quoted';

const id = (n: number, fill = 'a') => `<${fill.repeat(n - 2)}>`;

describe('the caps', () => {
  it('are a day and an hour, the ledger keeps 30 days, and a ticket takes its day’s worth more than once', () => {
    expect(INBOUND_HOUR_MS).toBe(3_600_000);
    expect(INBOUND_DAY_MS).toBe(24 * INBOUND_HOUR_MS);
    expect(INBOUND_LEDGER_KEEP_MS).toBe(30 * INBOUND_DAY_MS);
    expect(INBOUND_PER_TICKET_TOTAL).toBeGreaterThan(INBOUND_PER_TICKET_DAY);
    // A ticket at its total leaves the thread's newest 100 room for a reply to every email.
    expect(INBOUND_PER_TICKET_TOTAL * 2).toBeLessThanOrEqual(100);
  });
});

describe('storedMessageId', () => {
  it('keeps a clean id up to 255 characters and nothing longer', () => {
    expect(storedMessageId(' <a@b> ')).toBe('<a@b>');
    expect(storedMessageId(id(MAX_STORED_MESSAGE_ID_LENGTH))).toBe(
      id(MAX_STORED_MESSAGE_ID_LENGTH),
    );
    expect(storedMessageId(id(MAX_STORED_MESSAGE_ID_LENGTH + 1))).toBeNull();
    expect(storedMessageId('a@b')).toBeNull();
    expect(storedMessageId('<a b>')).toBeNull();
    expect(storedMessageId(null)).toBeNull();
    expect(storedMessageId(undefined)).toBeNull();
    expect(storedMessageId(5 as unknown as string)).toBeNull();
  });
});

describe('inboundBody', () => {
  it('prefers plain text, trimmed', () => {
    expect(inboundBody({ text: '  Hi there \n', html: '<p>Other</p>' })).toEqual({
      body: 'Hi there',
      cut: false,
    });
  });

  it('derives the text from HTML when the text part is missing or blank, never keeping a tag', () => {
    expect(
      inboundBody({ text: '  \n ', html: '<p>Hello <b>you</b></p><script>x()</script>' }),
    ).toEqual({ body: 'Hello you', cut: false });
    expect(inboundBody({ text: null, html: '<div>One</div><div>Two</div>' }).body).toBe('One\nTwo');
  });

  it('is empty with neither part, or parts of the wrong type', () => {
    expect(inboundBody({})).toEqual({ body: '', cut: false });
    expect(inboundBody({ text: 3, html: {} })).toEqual({ body: '', cut: false });
    expect(inboundBody(null as unknown as { text: string })).toEqual({ body: '', cut: false });
  });

  it('cuts past the cap, the quoted tail first, and says so', () => {
    const fresh = 'New words here.\n';
    const quoted = `On Tue, Sam wrote:\n${'> old line\n'.repeat(3_000)}`;
    const { body, cut } = inboundBody({ text: fresh + quoted });
    expect(cut).toBe(true);
    expect(body.length).toBeLessThanOrEqual(MAX_INBOUND_BODY_LENGTH);
    expect(body.startsWith(fresh)).toBe(true);
  });

  it('says it cut when an HTML body’s conversion stopped early, even if what it read is short', () => {
    // A hundred thousand blank lines collapse to nothing, but the words after them were never read.
    const html = `<pre>${'\n'.repeat(INBOUND_HTML_TEXT_LIMIT + 1)}</pre><p>late words</p>`;
    expect(inboundBody({ html })).toEqual({ body: '', cut: true });
    const long = `<p>${'word '.repeat(INBOUND_HTML_TEXT_LIMIT / 5 + 10)}</p>`;
    const kept = inboundBody({ html: long });
    expect(kept.cut).toBe(true);
    expect(kept.body.length).toBeLessThanOrEqual(MAX_INBOUND_BODY_LENGTH);
    expect(inboundBody({ html: `<p>${'word '.repeat(1_000)}</p>` }).cut).toBe(false);
  });

  it('keeps the same body from a bounded conversion as from a whole one, for a person’s mail', () => {
    const html = `<div>Hi,</div>${'<p>The north end is open water by the launch.</p>'.repeat(5_000)}`;
    const whole = cutEmailBody(emailText(html), MAX_INBOUND_BODY_LENGTH).body.trimEnd();
    expect(inboundBody({ html }).body).toBe(whole);
  });
});

describe('openingExcerpt', () => {
  it('keeps the new words above the quote', () => {
    expect(openingExcerpt('Thanks!\n\nOn Tue, Sam wrote:\n> old')).toBe('Thanks!');
  });

  it('keeps the whole text when there are no new words', () => {
    expect(openingExcerpt('> only a quote\n> more')).toBe('> only a quote\n> more');
  });

  it('is cut to the app form’s cap without splitting a pair', () => {
    const long = `${'a'.repeat(MAX_SUPPORT_BODY_LENGTH - 1)}\u{1f6fc}tail`;
    const out = openingExcerpt(long);
    expect(out).toBe('a'.repeat(MAX_SUPPORT_BODY_LENGTH - 1));
    expect(openingExcerpt(7 as unknown as string)).toBe('');
  });
});

describe('mergeReferences', () => {
  it('appends new ids newest last, once each, dropping what is not stored', () => {
    expect(mergeReferences(['<a@x>', '<b@x>'], ['<a@x>', null, 'junk', '<c@x>'])).toEqual([
      '<b@x>',
      '<a@x>',
      '<c@x>',
    ]);
    expect(mergeReferences(undefined, [id(MAX_STORED_MESSAGE_ID_LENGTH + 1)])).toEqual([]);
    expect(mergeReferences('x' as unknown as string[], 'y' as unknown as string[])).toEqual([]);
  });

  it('keeps the newest ten', () => {
    const ids = Array.from({ length: 14 }, (_, i) => `<m${i}@x>`);
    expect(mergeReferences(ids.slice(0, 7), ids.slice(7))).toEqual(
      ids.slice(-MAX_EMAIL_REFERENCES),
    );
  });
});

describe('properties', () => {
  const anyText = fc.string({ unit: 'binary', maxLength: 300 });

  it('a body is never past its cap, the excerpt never past the form’s, and neither throws', () => {
    fc.assert(
      fc.property(
        fc.oneof(anyText, fc.constant(undefined)),
        fc.oneof(anyText, fc.constant(null)),
        (text, html) => {
          const { body, cut } = inboundBody({ text, html });
          expect(body.length).toBeLessThanOrEqual(MAX_INBOUND_BODY_LENGTH);
          expect(cut).toBe(false);
          const excerpt = openingExcerpt(body);
          expect(excerpt.length).toBeLessThanOrEqual(MAX_SUPPORT_BODY_LENGTH);
          expect(body.includes(excerpt)).toBe(true);
        },
      ),
    );
  });

  it('the excerpt is the start of the new words whenever there are any', () => {
    fc.assert(
      fc.property(
        fc.string({ unit: fc.constantFrom(...'ab c.'), minLength: 1, maxLength: 40 }),
        fc.array(fc.string({ unit: fc.constantFrom(...'xy z'), maxLength: 10 }), {
          minLength: 1,
          maxLength: 5,
        }),
        (fresh, quoted) => {
          fc.pre(fresh.trim() !== '');
          const body = `${fresh}\n${quoted.map((q) => `> ${q}`).join('\n')}`;
          const { fresh: split } = splitQuoted(body);
          expect(openingExcerpt(body)).toBe(split.trim());
        },
      ),
    );
  });

  it('a merged chain is at most ten stored ids, each once', () => {
    const anId = fc.oneof(
      fc
        .string({ unit: fc.constantFrom(...'ab@.'), minLength: 1, maxLength: 6 })
        .map((s) => `<${s}>`),
      fc.string({ maxLength: 8 }),
      fc.constant(null),
    );
    fc.assert(
      fc.property(fc.array(anId, { maxLength: 15 }), fc.array(anId, { maxLength: 15 }), (a, b) => {
        const out = mergeReferences(
          a.filter((x): x is string => typeof x === 'string'),
          b,
        );
        expect(out.length).toBeLessThanOrEqual(MAX_EMAIL_REFERENCES);
        expect(new Set(out).size).toBe(out.length);
        for (const x of out) expect(storedMessageId(x)).toBe(x);
      }),
    );
  });
});
