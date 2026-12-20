/**
 * **A support reply's frame** (B08): the person's words as the reply quotes them (trimmed, cut on a
 * word past {@link REPLY_QUOTE_MAX}), the staffer's first name it is signed with, and the content the
 * send renders — the letter, the quote, the note that says whether a reply is read. Pure.
 */

import { REPLY_NOTE_ANSWERABLE, REPLY_NOTE_OFF } from '@skating/email';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  REPLY_QUOTE_MAX,
  replyQuote,
  SUPPORT_REPLY_FOOTER,
  SUPPORT_REPLY_FOOTER_ANSWERABLE,
  SUPPORT_REPLY_SUBJECT,
  staffFirstName,
  supportReplyContent,
  supportReplyMessage,
} from './supportThread';

describe('replyQuote', () => {
  it('a short message is quoted whole, trimmed', () => {
    expect(replyQuote('  The map is blank.\n')).toBe('The map is blank.');
    expect(replyQuote('x'.repeat(REPLY_QUOTE_MAX))).toBe('x'.repeat(REPLY_QUOTE_MAX));
  });

  it('a long one is cut at the last word before the bound, with an ellipsis', () => {
    const words = Array.from({ length: 200 }, (_, i) => `word${i}`).join(' ');
    const quote = replyQuote(words);
    expect(quote.endsWith('…')).toBe(true);
    const kept = quote.slice(0, -1);
    expect(kept.length).toBeLessThanOrEqual(REPLY_QUOTE_MAX);
    // Cut between words: what is kept is whole words of the original, in order.
    expect(words.startsWith(kept)).toBe(true);
    expect(words[kept.length]).toBe(' ');
  });

  it('with no space in its second half, it is cut at the bound itself', () => {
    const quote = replyQuote(`short ${'x'.repeat(1000)}`);
    expect(quote).toBe(`${`short ${'x'.repeat(1000)}`.slice(0, REPLY_QUOTE_MAX)}…`);
  });

  it('a cut that would split an emoji keeps it whole or leaves it out, never half', () => {
    // 599 units, then an emoji (2 units) across the bound, then more: no space, so cut at the bound.
    const quote = replyQuote(`${'x'.repeat(REPLY_QUOTE_MAX - 1)}🧊${'y'.repeat(50)}`);
    expect(quote).toBe(`${'x'.repeat(REPLY_QUOTE_MAX - 1)}…`);
  });

  it('never longer than the bound and its ellipsis, and the start is always the message’s', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 2000 }), (s) => {
        const quote = replyQuote(s);
        expect(quote.length).toBeLessThanOrEqual(REPLY_QUOTE_MAX + 1);
        const body =
          quote.endsWith('…') && s.trim().length > REPLY_QUOTE_MAX ? quote.slice(0, -1) : quote;
        expect(s.trim().startsWith(body)).toBe(true);
      }),
    );
  });
});

describe('staffFirstName', () => {
  it.each([
    ['Teagan Atwater', 'Teagan'],
    ['  Sam   Rivera ', 'Sam'],
    ['Ada', 'Ada'],
    ['', undefined],
    ['   ', undefined],
  ])('%j, with no given name stored, signs as %j', (displayName, first) => {
    expect(staffFirstName({ displayName })).toBe(first);
  });

  it('signs as the given name where one is stored, and as nobody without a staffer', () => {
    expect(staffFirstName({ displayName: 'Mary Ann Smith', givenName: 'Mary Ann' })).toBe(
      'Mary Ann',
    );
    expect(staffFirstName(null)).toBeUndefined();
    expect(staffFirstName(undefined)).toBeUndefined();
  });
});

describe('supportReplyContent', () => {
  const frame = {
    stamp: '14 DEC 2026 · 10:00 EST',
    staffName: 'Teagan',
    theirs: { text: 'The map is blank', stamp: 'Mon, Dec 14, 9:00 am', inApp: true },
  };

  it('the letter, their words under it, then the note; no heading over the staffer’s words', () => {
    const content = supportReplyContent('Hi Sam,\n\nTry a refresh.', frame, { answerable: true });
    expect(content).toMatchObject({
      subject: SUPPORT_REPLY_SUBJECT,
      channel: 'SUPPORT / REPLY',
      meta: ['14 DEC 2026 · 10:00 EST'],
    });
    expect(content.title).toBeUndefined();
    expect(content.blocks).toEqual([
      { kind: 'letter', paragraphs: ['Hi Sam,', 'Try a refresh.'] },
      {
        kind: 'quote',
        label: 'YOU WROTE IN THE APP · Mon, Dec 14, 9:00 am',
        text: 'The map is blank',
      },
      { kind: 'caution', text: REPLY_NOTE_ANSWERABLE },
    ]);
    expect(SUPPORT_REPLY_FOOTER_ANSWERABLE).toBe(REPLY_NOTE_ANSWERABLE);
  });

  it('unanswerable by default; no name, no quote: only the note follows the letter', () => {
    const content = supportReplyContent('Thanks.', { stamp: 'S' });
    expect(content.title).toBeUndefined();
    expect(content.blocks).toEqual([
      { kind: 'letter', paragraphs: ['Thanks.'] },
      { kind: 'caution', text: REPLY_NOTE_OFF },
    ]);
    expect(SUPPORT_REPLY_FOOTER).toBe(REPLY_NOTE_OFF);
  });

  it('an emailed message is quoted as "you wrote", and the threading’s subject is kept', () => {
    const content = supportReplyContent(
      'Hello',
      { ...frame, theirs: { ...frame.theirs, inApp: false } },
      { subject: 'Re: Lost my password', answerable: true },
    );
    expect(content.subject).toBe('Re: Lost my password');
    expect(content.blocks[1]).toMatchObject({ label: 'YOU WROTE · Mon, Dec 14, 9:00 am' });
  });

  it('the staffer’s words are never formatted: marks and markup stay as typed', () => {
    const content = supportReplyContent('Use **bold** <b>here</b>', { stamp: 'S' });
    expect(content.blocks[0]).toEqual({
      kind: 'letter',
      paragraphs: ['Use **bold** <b>here</b>'],
    });
  });
});

describe('supportReplyMessage', () => {
  const frame = { stamp: 'S', staffName: 'Teagan' };

  it('without threading: the fixed subject, the plain reply-to when one is set, the off note', () => {
    const mail = supportReplyMessage({
      to: 'sam@example.test',
      body: 'Hi',
      frame,
      threading: null,
      plainReplyTo: 'help@example.test',
    });
    expect(mail).toMatchObject({ to: 'sam@example.test', replyTo: 'help@example.test' });
    expect(mail.headers).toBeUndefined();
    expect(mail.content.subject).toBe(SUPPORT_REPLY_SUBJECT);
    expect(mail.content.blocks.at(-1)).toEqual({ kind: 'caution', text: REPLY_NOTE_OFF });
    expect(
      supportReplyMessage({
        to: 'a@example.test',
        body: 'x',
        frame,
        threading: null,
        plainReplyTo: undefined,
      }),
    ).not.toHaveProperty('replyTo');
  });

  it('with threading: its subject, reply address and headers, and the answerable note', () => {
    const mail = supportReplyMessage({
      to: 'pat@example.test',
      body: 'Hi',
      frame,
      threading: {
        subject: 'Re: Help',
        replyTo: 'support+t-abc@skate.report',
        headers: { 'In-Reply-To': '<a@x>', References: '<a@x>' },
      },
      plainReplyTo: 'ignored@example.test',
    });
    expect(mail).toMatchObject({
      replyTo: 'support+t-abc@skate.report',
      headers: { 'In-Reply-To': '<a@x>', References: '<a@x>' },
    });
    expect(mail.content.subject).toBe('Re: Help');
    expect(mail.content.blocks.at(-1)).toEqual({ kind: 'caution', text: REPLY_NOTE_ANSWERABLE });
    // An app ticket that has seen no email: no headers to carry.
    const bare = supportReplyMessage({
      to: 'pat@example.test',
      body: 'Hi',
      frame,
      threading: { subject: 'S', replyTo: 'support+t-abc@skate.report', headers: {} },
      plainReplyTo: undefined,
    });
    expect(bare.headers).toBeUndefined();
  });
});
