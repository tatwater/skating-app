import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { inboundClass } from './inboundClass';

/** `s` with each letter's case flipped at random, and padding around it. */
const casedName = (name: string) =>
  fc
    .tuple(
      fc.array(fc.boolean(), { minLength: name.length, maxLength: name.length }),
      fc.constantFrom('', ' ', '  '),
      fc.constantFrom('', ' '),
    )
    .map(
      ([flips, pre, post]) =>
        pre + [...name].map((c, i) => (flips[i] ? c.toUpperCase() : c)).join('') + post,
    );

const pad = fc.constantFrom('', ' ', '\t', ' \r\n ');
const anyValue = fc.string({ unit: 'binary', maxLength: 40, size: 'max' });

/** One header that marks a machine on its own, with the class it marks. */
const headerMarker: fc.Arbitrary<{ name: string; value: string; class: string }> = fc.oneof(
  fc
    .tuple(casedName('content-type'), pad, fc.constantFrom('', '; report-type=delivery-status'))
    .map(([name, p, params]) => ({
      name,
      value: `${p}multipart/report${params}${p}`,
      class: 'bounce',
    })),
  fc
    .tuple(casedName('return-path'), fc.constantFrom('<>', '', ' < > ', ' '))
    .map(([name, value]) => ({ name, value, class: 'bounce' })),
  fc
    .tuple(casedName('precedence'), fc.constantFrom('bulk', 'junk', 'list', 'BULK'), pad)
    .map(([name, v, p]) => ({ name, value: `${p}${v}${p}`, class: 'bulk' })),
  fc
    .tuple(fc.oneof(casedName('list-id'), casedName('list-unsubscribe')), anyValue)
    .map(([name, value]) => ({ name, value, class: 'bulk' })),
  fc
    .tuple(
      casedName('auto-submitted'),
      anyValue.filter((v) => !/^\s*no\s*(;|$)/i.test(v)),
    )
    .map(([name, value]) => ({ name, value, class: 'autoReply' })),
  fc
    .tuple(
      fc.oneof(
        casedName('x-auto-response-suppress'),
        casedName('x-autoreply'),
        casedName('x-autorespond'),
      ),
      anyValue,
    )
    .map(([name, value]) => ({ name, value, class: 'autoReply' })),
);

/** What may follow an automated name in a local part: nothing, or a tag or VERP address. */
const nameTail = fc.oneof(
  fc.constant(''),
  fc
    .tuple(
      fc.constantFrom('+', '-', '=', '.'),
      fc.string({ unit: fc.constantFrom(...'abcxyz0189.=+-_'), maxLength: 8 }),
    )
    .map(([sep, rest]) => sep + rest),
);

const BOUNCE_NAMES = ['mailer-daemon', 'postmaster', 'bounce', 'bounces'];
const NO_REPLY_NAMES = ['no-reply', 'noreply', 'donotreply', 'do-not-reply'];

/** A sender that marks a machine on its own: an automated name, exactly or with a tail. */
const senderMarker: fc.Arbitrary<{ from: string; class: string }> = fc.oneof(
  fc
    .tuple(fc.oneof(...BOUNCE_NAMES.map(casedName)), nameTail)
    .map(([local, tail]) => ({ from: `${local.trim()}${tail}@mx.example`, class: 'bounce' })),
  fc
    .tuple(fc.oneof(...NO_REPLY_NAMES.map(casedName)), nameTail, fc.constantFrom('', 'Shop '))
    .map(([local, tail, name]) => {
      const address = `${local.trim()}${tail}@shop.example`;
      return { from: name ? `${name}<${address}>` : address, class: 'autoReply' };
    }),
);

/** Any other headers at all. */
const otherHeaders = fc.dictionary(
  fc.string({ unit: 'binary', maxLength: 20, size: 'max' }),
  anyValue,
  {
    maxKeys: 8,
  },
);

/** What each marker may end up as, whatever else is there. */
const MAY_BE: Record<string, string[]> = {
  bounce: ['bounce'],
  bulk: ['bounce', 'bulk', 'bulkAuto', 'autoReply'],
  autoReply: ['bounce', 'bulkAuto', 'autoReply'],
};

describe('inboundClass: a marker is never a person', () => {
  it('a marker header, however its name is cased, whatever else is there', () => {
    fc.assert(
      fc.property(otherHeaders, headerMarker, anyValue, (others, marker, from) => {
        const headers = { ...others, [marker.name]: marker.value };
        const got = inboundClass(headers, from);
        // Never a person, and never less than the marker says.
        expect(MAY_BE[marker.class]).toContain(got);
      }),
      { numRuns: 5_000 },
    );
  });

  it('a marker sender, whatever the headers hold', () => {
    fc.assert(
      fc.property(otherHeaders, senderMarker, (headers, sender) => {
        const got = inboundClass(headers, sender.from);
        expect(MAY_BE[sender.class]).toContain(got);
      }),
      { numRuns: 5_000 },
    );
  });

  it('a person whose local part only starts with an automated name stays a person', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...BOUNCE_NAMES, ...NO_REPLY_NAMES),
        fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789_'),
        fc.string({ unit: fc.constantFrom(...'abcxyz.-+=_19'), maxLength: 8 }),
        (name, next, rest) => {
          fc.pre(!(name === 'bounce' && next === 's')); // `bounces` is a name of its own
          expect(inboundClass({}, `${name}${next}${rest}@example.com`)).toBe('person');
        },
      ),
      { numRuns: 2_000 },
    );
  });

  it('a bounce outranks everything', () => {
    fc.assert(
      fc.property(
        otherHeaders,
        headerMarker.filter((m) => m.class === 'bounce'),
        headerMarker,
        (others, bounce, other) => {
          const headers = { ...others, [other.name]: other.value, [bounce.name]: bounce.value };
          expect(inboundClass(headers, 'sam@example.com')).toBe('bounce');
        },
      ),
      { numRuns: 2_000 },
    );
  });
});

describe('inboundClass never throws', () => {
  it('on arbitrary junk for headers and sender', () => {
    fc.assert(
      fc.property(fc.anything(), fc.anything(), (headers, from) => {
        const got = inboundClass(headers as Record<string, string>, from as string);
        expect(['person', 'bounce', 'autoReply', 'bulk', 'bulkAuto']).toContain(got);
      }),
      { numRuns: 3_000 },
    );
  });
});
