/**
 * **The reply's headers, at the call site** (B06, plan §5.1, §14): for any subject, display name and
 * chain of message ids a stranger's email could leave on a ticket — CR, LF, NUL, bidi controls, very
 * long — the email `support.sendReply` hands the provider (`replyThreadingFor`, then
 * `supportReplyMessage`, the path the send takes) carries no control character in any header value
 * and no header we did not intend. Pure: the call site's assembly, with the claim's ticket facts.
 */

import { mintThreadToken } from '@skating/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Doc } from './_generated/dataModel';
import { replyThreadingFor, supportReplyMessage } from './lib/supportThread';

const CONTROLS = ['\r', '\n', '\r\n', '\u0000', '\u0007', '\u007f', '\u0085'];
const FORMAT = [0x202e, 0x2066, 0x200b, 0xfeff, 0x2028, 0x2029, 0xd800].map((c) =>
  String.fromCharCode(c),
);
const UNSAFE = new RegExp(`[\\p{Cc}\\p{Cf}\\p{Cs}${String.fromCharCode(0x2028, 0x2029)}]`, 'u');

const hostile = fc.oneof(
  fc.string({ unit: 'binary', maxLength: 3_000, size: 'max' }),
  fc.string({
    unit: fc.constantFrom(...CONTROLS, ...FORMAT, ' ', 'Re:', 'x', '<', '>', '@', 'Bcc: a@b'),
    maxLength: 3_000,
  }),
);
const id = fc.oneof(
  hostile,
  fc.string({ unit: fc.constantFrom(...'abc019.-@'), maxLength: 300 }).map((s) => `<${s}>`),
);
const support = fc.constantFrom(
  'support@skate.report',
  'support+dev@skate.report',
  ' Gli Support <SUPPORT@skate.report> ',
);
const token = fc.uint8Array({ minLength: 16, maxLength: 16 }).map(mintThreadToken);
const origin = fc.constantFrom<'email' | 'app' | undefined>('email', 'app', undefined);

/** Marks a display name, so a test can tell it from anything else a header holds. */
const NAME_MARK = `${String.fromCodePoint(0x1f9ca)}NAME${String.fromCodePoint(0x1f9ca)}`;

/** The fields the provider turns into headers: everything but the content, and its subject. */
const HEADER_FIELDS = new Set(['to', 'replyTo', 'headers']);

/** The frame a reply's email is drawn in: fixed here, as it holds no header. */
const FRAME = { stamp: '14 DEC 2026 · 10:00 EST', staffName: 'Teagan' };
const INTENDED = new Set(['In-Reply-To', 'References']);

describe('the reply handed to the provider carries no control character and no unintended header', () => {
  it('for any subject, name and chain a ticket can hold', () => {
    fc.assert(
      fc.property(
        origin,
        fc.option(hostile, { nil: undefined }),
        fc.option(hostile, { nil: undefined }),
        fc.option(fc.array(id, { maxLength: 40 }), { nil: undefined }),
        support,
        token,
        hostile,
        (o, subject, fromName, emailReferences, supportAddress, t, body) => {
          const ticket = {
            ...(o !== undefined ? { origin: o } : {}),
            ...(subject !== undefined ? { subject } : {}),
            ...(fromName !== undefined ? { fromName: `${NAME_MARK}${fromName}` } : {}),
            ...(emailReferences !== undefined ? { emailReferences } : {}),
          } as Doc<'supportTickets'>;
          const threading = replyThreadingFor(ticket, supportAddress, t);
          expect(threading).not.toBeNull();
          const mail = supportReplyMessage({
            to: 'pat@example.test',
            body,
            frame: FRAME,
            threading,
            plainReplyTo: undefined,
          });
          for (const key of Object.keys(mail)) {
            expect(['to', 'content', 'replyTo', 'headers']).toContain(key);
          }
          expect(mail.content.subject).not.toMatch(UNSAFE);
          for (const [key, value] of Object.entries(mail)) {
            if (!HEADER_FIELDS.has(key)) continue;
            if (key === 'headers') {
              for (const [name, v] of Object.entries(value as Record<string, string>)) {
                expect(INTENDED.has(name)).toBe(true);
                expect(v).not.toMatch(UNSAFE);
              }
            } else {
              expect(value).not.toMatch(UNSAFE);
            }
          }
          // The display name a stranger typed never rides out in any header.
          expect(
            JSON.stringify({ ...mail, content: undefined, subject: mail.content.subject }),
          ).not.toContain(NAME_MARK);
          // An app ticket's reply keeps the fixed subject, whatever a row holds.
          if (o !== 'email') {
            expect(mail.content.subject).toBe('A reply to your message to Gli support');
          }
        },
      ),
      { numRuns: 300 },
    );
  });

  it('with email in off, the reply carries none of it: no reply address, no threading headers', () => {
    fc.assert(
      fc.property(hostile, (body) => {
        const mail = supportReplyMessage({
          to: 'pat@example.test',
          body,
          frame: FRAME,
          threading: null,
          plainReplyTo: undefined,
        });
        expect(mail.headers).toBeUndefined();
        expect(mail.replyTo).toBeUndefined();
        expect(mail.content.subject).toBe('A reply to your message to Gli support');
      }),
    );
  });
});
