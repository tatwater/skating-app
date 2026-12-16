import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  MAX_EMAIL_REFERENCES,
  MAX_INBOUND_BODY_LENGTH,
  MAX_STORED_MESSAGE_ID_LENGTH,
  MAX_SUPPORT_BODY_LENGTH,
} from '../textCaps';
import { emailText } from './emailText';
import { threadHeaders } from './headers';
import {
  holdWaitMs,
  INBOUND_ACCEPTED_PER_DAY,
  INBOUND_DAY_MS,
  INBOUND_FETCH_ATTEMPTS,
  INBOUND_FIRST_HOLD_MS,
  INBOUND_HOUR_MS,
  INBOUND_HTML_TEXT_LIMIT,
  INBOUND_LEDGER_KEEP_DAYS,
  INBOUND_LEDGER_KEEP_MS,
  INBOUND_PENDING_MAX_MS,
  INBOUND_PER_TICKET_DAY,
  INBOUND_PER_TICKET_TOTAL,
  INBOUND_RATE_LIMIT_DEADLINE_MS,
  INBOUND_RATE_LIMIT_FLOOR_MS,
  INBOUND_RATE_LIMIT_MAX_WAIT_MS,
  INBOUND_RATE_LIMIT_RESCHEDULES,
  INBOUND_RETRY_JITTER_MS,
  INBOUND_RETRY_MS,
  INBOUND_TICKETS_PER_DAY,
  INBOUND_TOO_LARGE_BODY,
  inboundBody,
  inboundJitterMs,
  mergeReferences,
  openingExcerpt,
  rateLimitDeferral,
  rateLimitWaitMs,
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

describe('the fetch’s patience', () => {
  it('the work bound is four days’ tickets; the ledger keeps the provider’s 30 days, in words too', () => {
    expect(INBOUND_ACCEPTED_PER_DAY).toBe(4 * INBOUND_TICKETS_PER_DAY);
    expect(INBOUND_LEDGER_KEEP_DAYS).toBe(30);
    expect(INBOUND_TOO_LARGE_BODY).toContain(`${INBOUND_LEDGER_KEEP_DAYS} days`);
    // A few hours of patience, far inside what the provider keeps.
    expect(INBOUND_RATE_LIMIT_DEADLINE_MS).toBe(6 * INBOUND_HOUR_MS);
    expect(INBOUND_RATE_LIMIT_DEADLINE_MS).toBeLessThan(INBOUND_LEDGER_KEEP_MS);
  });

  it('a put-off is the wait and the email’s jitter, until the deadline or the most put-offs', () => {
    const base = { emailId: 'em_1', receivedAt: 0, deferrals: 2, retryAfterMs: null, now: 1 };
    expect(rateLimitDeferral(base)).toBe(
      rateLimitWaitMs(2, null) + inboundJitterMs('em_1', 'defer:2'),
    );
    expect(rateLimitDeferral({ ...base, retryAfterMs: 20 * 60_000 })).toBe(
      20 * 60_000 + inboundJitterMs('em_1', 'defer:2'),
    );
    expect(rateLimitDeferral({ ...base, now: INBOUND_RATE_LIMIT_DEADLINE_MS })).toBeNull();
    expect(rateLimitDeferral({ ...base, deferrals: INBOUND_RATE_LIMIT_RESCHEDULES })).toBeNull();
  });

  it('a wait doubles from the floor to the ceiling, honoring a longer Retry-After up to it', () => {
    expect(rateLimitWaitMs(0, null)).toBe(INBOUND_RATE_LIMIT_FLOOR_MS);
    expect(rateLimitWaitMs(1, null)).toBe(2 * INBOUND_RATE_LIMIT_FLOOR_MS);
    expect(rateLimitWaitMs(3, null)).toBe(8 * INBOUND_RATE_LIMIT_FLOOR_MS);
    expect(rateLimitWaitMs(99, null)).toBe(INBOUND_RATE_LIMIT_MAX_WAIT_MS);
    expect(rateLimitWaitMs(0, 5 * INBOUND_RATE_LIMIT_FLOOR_MS)).toBe(
      5 * INBOUND_RATE_LIMIT_FLOOR_MS,
    );
    expect(rateLimitWaitMs(0, 1_000)).toBe(INBOUND_RATE_LIMIT_FLOOR_MS);
    expect(rateLimitWaitMs(0, 10 * INBOUND_DAY_MS)).toBe(INBOUND_RATE_LIMIT_MAX_WAIT_MS);
    for (const odd of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(rateLimitWaitMs(odd, odd)).toBe(INBOUND_RATE_LIMIT_FLOOR_MS);
    }
  });

  it('a row’s longest pending life: the deadline, the longest put-off, then a watch per try — 6 h 49 min', () => {
    expect(INBOUND_PENDING_MAX_MS).toBe(
      INBOUND_RATE_LIMIT_DEADLINE_MS +
        INBOUND_RATE_LIMIT_MAX_WAIT_MS +
        INBOUND_RETRY_JITTER_MS +
        INBOUND_FETCH_ATTEMPTS * (INBOUND_RETRY_MS + INBOUND_RETRY_JITTER_MS),
    );
    expect(INBOUND_PENDING_MAX_MS).toBe(6 * INBOUND_HOUR_MS + 49 * 60_000);
    // Far inside a day and the ledger's keep: the sender-order read's window is narrower than both.
    expect(INBOUND_PENDING_MAX_MS).toBeLessThan(INBOUND_DAY_MS);
  });

  it('a hold waits about thirty seconds the first time, the usual watch every time after', () => {
    const a = '0b9c1f4e-6a2d-4c1e-9f7a-000000000001';
    expect(INBOUND_FIRST_HOLD_MS).toBe(30_000);
    expect(holdWaitMs(a, 0)).toBe(
      INBOUND_FIRST_HOLD_MS + Math.floor(inboundJitterMs(a, 'hold:0') / 4),
    );
    expect(holdWaitMs(a, 1)).toBe(INBOUND_RETRY_MS + inboundJitterMs(a, 'hold:1'));
    expect(holdWaitMs(a, 7)).toBe(INBOUND_RETRY_MS + inboundJitterMs(a, 'hold:7'));
    for (const odd of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(holdWaitMs(a, odd)).toBe(holdWaitMs(a, 0));
    }
    fc.assert(
      fc.property(fc.string(), fc.integer({ min: 0, max: 200 }), (emailId, holds) => {
        const w = holdWaitMs(emailId, holds);
        if (holds === 0) {
          expect(w).toBeGreaterThanOrEqual(INBOUND_FIRST_HOLD_MS);
          expect(w).toBeLessThan(INBOUND_FIRST_HOLD_MS + INBOUND_RETRY_JITTER_MS / 4);
        } else {
          expect(w).toBeGreaterThanOrEqual(INBOUND_RETRY_MS);
          expect(w).toBeLessThan(INBOUND_RETRY_MS + INBOUND_RETRY_JITTER_MS);
        }
      }),
    );
  });

  it('the reschedule bound outlasts the deadline, so the clock is what ordinarily ends the wait', () => {
    let total = 0;
    for (let n = 0; n < INBOUND_RATE_LIMIT_RESCHEDULES; n++) total += rateLimitWaitMs(n, null);
    expect(total).toBeGreaterThan(INBOUND_RATE_LIMIT_DEADLINE_MS);
  });

  it('property: every wait is inside the floor and the ceiling', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -5, max: 1_000 }),
        fc.option(fc.double({ min: -1e12, max: 1e12 })),
        (n, after) => {
          const w = rateLimitWaitMs(n, after);
          expect(w).toBeGreaterThanOrEqual(INBOUND_RATE_LIMIT_FLOOR_MS);
          expect(w).toBeLessThanOrEqual(INBOUND_RATE_LIMIT_MAX_WAIT_MS);
        },
      ),
    );
  });

  it('jitter is deterministic, inside its span, and differs between emails that arrived together', () => {
    const a = '0b9c1f4e-6a2d-4c1e-9f7a-000000000001';
    const b = '0b9c1f4e-6a2d-4c1e-9f7a-000000000002';
    expect(inboundJitterMs(a, 'watch:1')).toBe(inboundJitterMs(a, 'watch:1'));
    expect(inboundJitterMs(a, 'watch:1')).not.toBe(inboundJitterMs(b, 'watch:1'));
    expect(inboundJitterMs(a, 'watch:1')).not.toBe(inboundJitterMs(a, 'watch:2'));
    expect(inboundJitterMs(42 as unknown as string, 'x')).toBe(inboundJitterMs('', 'x'));
    fc.assert(
      fc.property(fc.string(), fc.string(), (emailId, salt) => {
        const j = inboundJitterMs(emailId, salt);
        expect(Number.isInteger(j)).toBe(true);
        expect(j).toBeGreaterThanOrEqual(0);
        expect(j).toBeLessThan(INBOUND_RETRY_JITTER_MS);
      }),
    );
    // Spread: a burst of a hundred ids lands on many different seconds, not a handful.
    const seconds = new Set(
      Array.from({ length: 100 }, (_, i) =>
        Math.floor(inboundJitterMs(`id-${i}`, 'watch:1') / 1000),
      ),
    );
    expect(seconds.size).toBeGreaterThan(40);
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

  it('one chain order: what is stored is what a reply sends, newest last, the email’s own id last', () => {
    // Short ids, drawn from few, so repeats are common and ten always fit a header line.
    const anId = fc.constantFrom('<a@x>', '<b@x>', '<c@x>', '<d@x>', '<e@x>', 'junk');
    const ids = fc.array(anId, { maxLength: 14 });
    fc.assert(
      fc.property(ids, ids, ids, anId, (existing, references, inReplyTo, own) => {
        const stored = mergeReferences(existing, [...references, ...inReplyTo, own]);
        // The email's own id, when it is one, is the newest: last, and named once.
        if (storedMessageId(own) !== null) expect(stored.at(-1)).toBe(own);
        // A reply in answer to the newest id sends the stored chain exactly, in its order.
        const sent = threadHeaders({ inReplyTo: stored.at(-1) ?? null, references: stored });
        expect(sent.References?.split(' ') ?? []).toEqual(stored);
      }),
    );
  });
});
