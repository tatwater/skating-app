import { describe, expect, it } from 'vitest';
import { MAX_INBOUND_BODY_LENGTH } from '../textCaps';
import { openingExcerpt } from './inbound';
import { cutEmailBody, splitQuoted } from './quoted';

/** A Gmail reply's text part: the quote header wraps, and the quote runs to the end. */
const GMAIL_REPLY = `Thanks! The north lot it is.

Sam

On Sun, Dec 13, 2026 at 9:41 AM Gli Support <support+t-abc@skate.report>
wrote:

> Which lot did you park in?
>
> Gli Support
>
`;

/** An Outlook reply with the original-message rule. */
const OUTLOOK_ORIGINAL = `Yes, that was me.\r
\r
Pat\r
\r
-----Original Message-----\r
From: Gli Support <support@skate.report>\r
Sent: Sunday, December 13, 2026 9:41 AM\r
To: Pat <pat@example.com>\r
Subject: RE: Lake Morey\r
\r
Was that your report from this morning?\r
`;

/** An Outlook reply with the header block under a rule of underscores. */
const OUTLOOK_HEADER_BLOCK = `I'll check again tomorrow.

________________________________
From: Gli Support <support@skate.report>
Sent: Sunday, December 13, 2026 9:41 AM
To: Pat Doe <pat@example.com>
Subject: Re: Lake Morey

Could you say where on the lake?
`;

/** An Apple Mail reply. */
const APPLE_REPLY = `Near the boat launch, about 50 m out.

Sent from my iPhone

> On Dec 13, 2026, at 9:41 AM, Gli Support <support@skate.report> wrote:
>
> Where on the lake?
`;

/** A Gmail forward with a note on top. */
const GMAIL_FORWARD = `See below — is this one of yours?

---------- Forwarded message ---------
From: Someone <someone@example.com>
Date: Sat, Dec 12, 2026 at 8:00 PM
Subject: Lake report
To: <sam@example.com>

The lake looked frozen.
`;

function split(text: string) {
  const parts = splitQuoted(text);
  expect(parts.fresh + parts.quoted).toBe(text);
  return parts;
}

describe('splitQuoted: real replies', () => {
  it('splits a Gmail reply at its wrapped quote header', () => {
    const { fresh, quoted } = split(GMAIL_REPLY);
    expect(fresh).toBe('Thanks! The north lot it is.\n\nSam\n\n');
    expect(quoted.startsWith('On Sun, Dec 13')).toBe(true);
  });

  it('splits an Outlook reply at the original-message rule', () => {
    const { fresh, quoted } = split(OUTLOOK_ORIGINAL);
    expect(fresh).toBe('Yes, that was me.\r\n\r\nPat\r\n\r\n');
    expect(quoted.startsWith('-----Original Message-----')).toBe(true);
  });

  it('splits an Outlook reply at the rule above its header block', () => {
    const { fresh, quoted } = split(OUTLOOK_HEADER_BLOCK);
    expect(fresh).toBe("I'll check again tomorrow.\n\n");
    expect(quoted.startsWith('____')).toBe(true);
  });

  it('splits an Apple Mail reply at its first quoted line', () => {
    const { fresh, quoted } = split(APPLE_REPLY);
    expect(fresh).toBe('Near the boat launch, about 50 m out.\n\nSent from my iPhone\n\n');
    expect(quoted.startsWith('> On Dec 13')).toBe(true);
  });

  it('splits a forward at its rule', () => {
    const { fresh, quoted } = split(GMAIL_FORWARD);
    expect(fresh).toBe('See below — is this one of yours?\n\n');
    expect(quoted.startsWith('---------- Forwarded message')).toBe(true);
  });
});

describe('splitQuoted: each marker', () => {
  it('a one-line On … wrote: followed by a quote', () => {
    expect(split('new\nOn Monday, Sam wrote:\n> old').fresh).toBe('new\n');
    expect(split('new\nOn Monday, Sam wrote:\n\n\n> old\n\n').fresh).toBe('new\n');
  });

  it('a header block without a rule', () => {
    expect(split('new\n\nFrom: Sam\nDate: today\nTo: Gli\n\nold').fresh).toBe('new\n\n');
    expect(split('new\nFrom: Sam\nSubject: x\nSent: today\nold').fresh).toBe('new\n');
  });

  it('a rule of either kind, however long', () => {
    expect(split('new\n--Original Message--\nold').fresh).toBe('new\n');
    expect(split('new\n  ----- original message -----  \nold').fresh).toBe('new\n');
    expect(split('new\n_____ Original Message _____\nFrom: a\nSent: b\nTo: c\nold').fresh).toBe(
      'new\n',
    );
    expect(split('new\n-----\nFrom: a\nSent: b\nTo: c\nold').fresh).toBe('new\n');
  });
});

describe('splitQuoted: conservative when unsure', () => {
  it('keeps an answer written between quoted lines whole', () => {
    const inline = 'On Sun, Sam wrote:\n> Which lot?\nThe north one.\n> And when?\nAt noon.\n';
    expect(split(`Hi\n${inline}`)).toEqual({ fresh: `Hi\n${inline}`, quoted: '' });
  });

  it('keeps a person’s own last lines that begin with > as their words', () => {
    const pasted = 'The app crashed when I opened the map. It said:\n> TypeError: x is undefined\n';
    expect(split(pasted)).toEqual({ fresh: pasted, quoted: '' });
    const cracks = 'Checked the north end this morning.\n\n> 5 cm cracks everywhere\n> stay off\n';
    expect(split(cracks)).toEqual({ fresh: cracks, quoted: '' });
    // So the ticket's excerpt keeps them too.
    expect(openingExcerpt(cracks)).toBe(cracks.trim());
  });

  it('folds a bare > run of three lines or more, or one an attribution or rule introduces', () => {
    expect(split('new\n> a\n> b\n>\n').quoted).toBe('> a\n> b\n>\n');
    expect(split('new\n> a\n\n> b\n').quoted).toBe('');
    expect(split('new\nSam <sam@example.com> wrote:\n> a\n').quoted).toBe('> a\n');
    expect(split('new\nSam wrote:\n\n> a').quoted).toBe('> a');
    expect(split('new\n_____\n> a').quoted).toBe('> a');
    expect(split('new\n-- Original Message --\n> a').fresh).toBe('new\n');
  });

  it('needs a quote under an On … wrote: line', () => {
    const t = 'On Monday I wrote: the ice was gray.\nOn Tuesday it was white.\n';
    expect(split(t).quoted).toBe('');
    expect(split('new\nOn Monday, Sam wrote:\nnot a quote\n').quoted).toBe('');
    expect(split('new\nOn Monday, Sam\n\nwrote:\n> old').quoted).toBe('> old');
    expect(split('new\nOn Monday, Sam wrote:').quoted).toBe('');
    expect(split('new\nOn Monday').quoted).toBe('');
  });

  it('needs a date and a recipient under a From: line, before a blank line', () => {
    expect(split('new\nFrom: the lake\nTo: you\n').quoted).toBe('');
    expect(split('new\nFrom: Sam\nSent: today\n').quoted).toBe('');
    expect(split('new\nFrom: Sam\n\nSent: today\nTo: x\n').quoted).toBe('');
    expect(split('new\nFrom: Sam\na\nb\nc\nd\ne\nSent: today\nTo: x\n').quoted).toBe('');
  });

  it('needs a real rule', () => {
    expect(split('new\n----\nFrom: a\nSent: b\nTo: c\nold').fresh).toBe('new\n----\n');
    expect(split('new\n----- notes -----\nFrom: a\nSent: b\nTo: c\nold').fresh).toBe(
      'new\n----- notes -----\n',
    );
    expect(split('new\n-Original Message-\nold').quoted).toBe('');
    expect(split('new\n-----Original Messages-----\nold').quoted).toBe('');
    expect(split('new\n-----Original Message\nold').quoted).toBe('');
  });

  it('calls everything fresh when nothing precedes the marker', () => {
    const allQuote = '> just a quote\n> more\n';
    expect(split(allQuote)).toEqual({ fresh: allQuote, quoted: '' });
    expect(split('\n\n  \n> quote').quoted).toBe('');
    expect(split(GMAIL_FORWARD.slice(GMAIL_FORWARD.indexOf('-'))).quoted).toBe('');
  });

  it('is all fresh for text with no marker, and empty for a non-string', () => {
    expect(split('just words\n')).toEqual({ fresh: 'just words\n', quoted: '' });
    expect(split('')).toEqual({ fresh: '', quoted: '' });
    expect(splitQuoted(null as unknown as string)).toEqual({ fresh: '', quoted: '' });
  });
});

describe('cutEmailBody', () => {
  it('leaves a body inside the cap alone', () => {
    expect(cutEmailBody('short')).toEqual({ body: 'short', cut: false });
    expect(cutEmailBody('x'.repeat(MAX_INBOUND_BODY_LENGTH))).toEqual({
      body: 'x'.repeat(MAX_INBOUND_BODY_LENGTH),
      cut: false,
    });
  });

  it('cuts at the default cap', () => {
    const { body, cut } = cutEmailBody('x'.repeat(MAX_INBOUND_BODY_LENGTH + 5));
    expect(body).toHaveLength(MAX_INBOUND_BODY_LENGTH);
    expect(cut).toBe(true);
  });

  it('cuts the quoted tail first, from its end', () => {
    const text = 'new words\n> old one\n> old two\n';
    expect(cutEmailBody(text, 15)).toEqual({ body: 'new words\n> old', cut: true });
    expect(cutEmailBody(text, 10)).toEqual({ body: 'new words\n', cut: true });
  });

  it('cuts the new words only once no quoted word is left', () => {
    expect(cutEmailBody('new words\n> old\n', 5)).toEqual({ body: 'new w', cut: true });
    expect(cutEmailBody('no quote here', 4)).toEqual({ body: 'no q', cut: true });
  });

  it('never splits a surrogate pair', () => {
    expect(cutEmailBody('ab\u{1f6fc}', 3)).toEqual({ body: 'ab', cut: true });
    expect(cutEmailBody('new\n> \u{1f6fc}\u{1f6fc}', 7)).toEqual({ body: 'new\n> ', cut: true });
  });

  it('reads an odd cap and a non-string safely', () => {
    expect(cutEmailBody('abc', -1)).toEqual({ body: '', cut: true });
    expect(cutEmailBody('abc', Number.NaN)).toEqual({ body: '', cut: true });
    expect(cutEmailBody('abc', 1.5)).toEqual({ body: 'a', cut: true });
    expect(cutEmailBody('abc', Number.POSITIVE_INFINITY)).toEqual({ body: 'abc', cut: false });
    expect(cutEmailBody(undefined as unknown as string)).toEqual({ body: '', cut: false });
  });
});
