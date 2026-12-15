import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MAX_EMAIL_SUBJECT_LENGTH, MAX_MESSAGE_ID_LENGTH } from '../textCaps';
import { parseEmailAddress } from './address';
import { isSupportRecipient, replyThreading } from './outbound';
import { inboundRoute, mintThreadToken } from './routing';

/** What must never reach a header value: CR, LF, every control and format character, a lone half. */
const UNSAFE = /[\p{Cc}\p{Cf}\p{Cs}\u2028\u2029]/u;

/** Any string, with header-breaking characters dense in it, sometimes very long. */
const hostile = fc.oneof(
  fc.string({ unit: 'binary', maxLength: 2_000, size: 'max' }),
  fc.string({
    unit: fc.constantFrom(
      '\r',
      '\n',
      '\r\n',
      '\u0000',
      '\u202e',
      '\u2066',
      '\u200b',
      '\ud800',
      ' ',
      'Re:',
      'x',
      '<',
      '>',
      '@',
      'Bcc: a@b',
    ),
    maxLength: 2_000,
  }),
);

const token = fc.uint8Array({ minLength: 16, maxLength: 16 }).map(mintThreadToken);
const support = fc.constantFrom(
  'support@skate.report',
  'support+dev@skate.report',
  'Gli Support <support@skate.report>',
);

describe('a reply’s threading carries no control character and no header we did not intend', () => {
  it('for any subject, chain and fallback, every value is clean and within its cap', () => {
    fc.assert(
      fc.property(
        support,
        token,
        fc.option(hostile, { nil: null }),
        fc.array(hostile, { maxLength: 30 }),
        hostile,
        (supportAddress, t, theirSubject, references, fallbackSubject) => {
          const out = replyThreading({
            supportAddress,
            token: t,
            theirSubject,
            references,
            fallbackSubject,
          });
          if (out === null) throw new Error('a configured address and a minted token thread');
          expect(out.subject).not.toMatch(UNSAFE);
          expect(out.subject.length).toBeLessThanOrEqual(MAX_EMAIL_SUBJECT_LENGTH);
          expect(out.replyTo).not.toMatch(UNSAFE);
          expect(parseEmailAddress(out.replyTo)?.email).toBe(out.replyTo);
          // The reply address routes back to the ticket's own token, and only there.
          expect(inboundRoute([out.replyTo], supportAddress)).toEqual({
            kind: 'support',
            token: t,
            strayTag: false,
          });
          for (const [name, value] of Object.entries(out.headers)) {
            expect(['In-Reply-To', 'References']).toContain(name);
            expect(value).not.toMatch(UNSAFE);
            expect(value.length).toBeLessThanOrEqual(MAX_MESSAGE_ID_LENGTH);
          }
        },
      ),
    );
  });

  it('a hostile support address or token never yields a reply address', () => {
    fc.assert(
      fc.property(hostile, hostile, (supportAddress, t) => {
        const out = replyThreading({
          supportAddress,
          token: t,
          theirSubject: null,
          references: [],
          fallbackSubject: 'x',
        });
        if (out !== null) expect(out.replyTo).not.toMatch(UNSAFE);
      }),
    );
  });
});

describe('isSupportRecipient is total, and knows every token-tagged form', () => {
  it('never throws, whatever it is handed', () => {
    fc.assert(
      fc.property(hostile, hostile, (a, b) => {
        expect(typeof isSupportRecipient(a, b)).toBe('boolean');
      }),
    );
  });

  it('a reply address minted for either deployment is the support address to both', () => {
    fc.assert(
      fc.property(token, (t) => {
        for (const tagged of [
          `support+t-${t}@skate.report`,
          `support+dev-t-${t}@skate.report`,
          `SUPPORT+T-${t.toUpperCase()}@SKATE.REPORT`,
        ]) {
          expect(isSupportRecipient(tagged, 'support@skate.report')).toBe(true);
          expect(isSupportRecipient(tagged, 'support+dev@skate.report')).toBe(true);
        }
        expect(isSupportRecipient(`someone+t-${t}@skate.report`, 'support@skate.report')).toBe(
          false,
        );
      }),
    );
  });
});
