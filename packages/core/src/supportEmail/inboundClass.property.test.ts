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

/** A sender that marks a machine on its own. */
const senderMarker: fc.Arbitrary<{ from: string; class: string }> = fc.oneof(
  fc
    .tuple(
      fc.oneof(casedName('mailer-daemon'), casedName('postmaster'), casedName('bounce')),
      fc.string({ maxLength: 8 }).filter((s) => !/[\s@<>]/.test(s)),
    )
    .map(([local, rest]) => ({
      from: `${local.trim()}${local.trim().toLowerCase() === 'bounce' ? rest : ''}@mx.example`,
      class: 'bounce',
    })),
  fc
    .tuple(
      fc.oneof(
        casedName('no-reply'),
        casedName('noreply'),
        casedName('donotreply'),
        casedName('do-not-reply'),
      ),
      fc.constantFrom('', 'Shop '),
    )
    .map(([local, name]) => ({
      from: name ? `${name}<${local.trim()}@shop.example>` : `${local.trim()}@shop.example`,
      class: 'autoReply',
    })),
);

/** Any other headers at all. */
const otherHeaders = fc.dictionary(
  fc.string({ unit: 'binary', maxLength: 20, size: 'max' }),
  anyValue,
  {
    maxKeys: 8,
  },
);

const RANK = ['bounce', 'bulk', 'autoReply'];

describe('inboundClass: a marker is never a person', () => {
  it('a marker header, however its name is cased, whatever else is there', () => {
    fc.assert(
      fc.property(otherHeaders, headerMarker, anyValue, (others, marker, from) => {
        const headers = { ...others, [marker.name]: marker.value };
        const got = inboundClass(headers, from);
        expect(got).not.toBe('person');
        // Never a lower rank than the marker's own.
        expect(RANK.indexOf(got)).toBeLessThanOrEqual(RANK.indexOf(marker.class));
      }),
      { numRuns: 5_000 },
    );
  });

  it('a marker sender, whatever the headers hold', () => {
    fc.assert(
      fc.property(otherHeaders, senderMarker, (headers, sender) => {
        const got = inboundClass(headers, sender.from);
        expect(got).not.toBe('person');
        expect(RANK.indexOf(got)).toBeLessThanOrEqual(RANK.indexOf(sender.class));
      }),
      { numRuns: 5_000 },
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
        expect(['person', 'bounce', 'autoReply', 'bulk']).toContain(got);
      }),
      { numRuns: 3_000 },
    );
  });
});
