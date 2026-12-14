import { describe, expect, it } from 'vitest';
import { MAX_EMAIL_REFERENCES, MAX_EMAIL_SUBJECT_LENGTH, MAX_MESSAGE_ID_LENGTH } from '../textCaps';
import {
  cleanHeaderText,
  cleanMessageId,
  cleanSubject,
  parseReferences,
  replySubject,
  threadHeaders,
} from './headers';

describe('cleanHeaderText', () => {
  it('turns line breaks and tabs into spaces, so a header can never be injected', () => {
    expect(cleanHeaderText('Ice?\r\nBcc: everyone@example.com', 100)).toBe(
      'Ice? Bcc: everyone@example.com',
    );
    expect(cleanHeaderText('a\rb', 100)).toBe('a b');
    expect(cleanHeaderText('a\tb\u000bc\u000cd\u0085e\u2028f\u2029g', 100)).toBe('a b c d e f g');
  });

  it('removes every other control and format character', () => {
    expect(cleanHeaderText('a\u0000b\u0007c\u001fd\u007fe\u009ff', 100)).toBe('abcdef');
    expect(cleanHeaderText('pay\u202epal\u200b\u200d\ufeff\u00adx', 100)).toBe('paypalx');
  });

  it('removes a lone surrogate and keeps a pair', () => {
    expect(cleanHeaderText('a\ud800b\udc00c', 100)).toBe('abc');
    expect(cleanHeaderText('skate \u{1f6fc}', 100)).toBe('skate \u{1f6fc}');
  });

  it('collapses whitespace, Unicode spaces included, and trims', () => {
    expect(cleanHeaderText('  Lake \u00a0\u2003 report  ', 100)).toBe('Lake report');
  });

  it('cuts to the cap without splitting a pair, and trims what the cut leaves', () => {
    expect(cleanHeaderText('abcdef', 3)).toBe('abc');
    expect(cleanHeaderText('ab\u{1f6fc}', 3)).toBe('ab');
    expect(cleanHeaderText('ab cd', 3)).toBe('ab');
    expect(cleanHeaderText('abc', 0)).toBe('');
    expect(cleanHeaderText('abc', -1)).toBe('');
    expect(cleanHeaderText('abc', Number.NaN)).toBe('');
    expect(cleanHeaderText('abc', 2.9)).toBe('ab');
    expect(cleanHeaderText('abc', Number.POSITIVE_INFINITY)).toBe('abc');
  });

  it('is the empty string for a non-string', () => {
    expect(cleanHeaderText(undefined as unknown as string, 10)).toBe('');
  });
});

describe('cleanSubject and replySubject', () => {
  it('caps a subject', () => {
    expect(cleanSubject('x'.repeat(500))).toHaveLength(MAX_EMAIL_SUBJECT_LENGTH);
  });

  it('prefixes Re: once, whatever Re: it already has', () => {
    expect(replySubject('Is Lake Morey open?')).toBe('Re: Is Lake Morey open?');
    expect(replySubject('Re: Is Lake Morey open?')).toBe('Re: Is Lake Morey open?');
    expect(replySubject('RE: re:Re :  Lake')).toBe('Re: Lake');
    expect(replySubject('  re:\r\n Lake')).toBe('Re: Lake');
    expect(replySubject('Fwd: Lake')).toBe('Re: Fwd: Lake');
    expect(replySubject('Report from the lake')).toBe('Re: Report from the lake');
  });

  it('stays within the cap', () => {
    expect(replySubject('x'.repeat(500))).toBe(`Re: ${'x'.repeat(MAX_EMAIL_SUBJECT_LENGTH - 4)}`);
    const long = replySubject(`Re: ${'x'.repeat(500)}`);
    expect(long).toHaveLength(MAX_EMAIL_SUBJECT_LENGTH);
    expect(long?.startsWith('Re: x')).toBe(true);
  });

  it('is null when there is no usable subject', () => {
    expect(replySubject(null)).toBeNull();
    expect(replySubject('')).toBeNull();
    expect(replySubject(' \r\n\u200b ')).toBeNull();
    expect(replySubject('Re:')).toBeNull();
    expect(replySubject('RE: re:')).toBeNull();
  });
});

describe('cleanMessageId', () => {
  it('keeps a real id, trimmed', () => {
    expect(cleanMessageId('<CAF+abc=123@mail.gmail.com>')).toBe('<CAF+abc=123@mail.gmail.com>');
    expect(cleanMessageId('  <a.b@c>\r\n')).toBe('<a.b@c>');
    expect(cleanMessageId('<x>')).toBe('<x>');
  });

  it('refuses everything else', () => {
    for (const raw of [
      '',
      '<>',
      'a@b',
      '<a@b',
      'a@b>',
      '<a b@c>',
      '<a\r\nBcc: x@y>',
      '<a\u0000b>',
      '<a<b>',
      '<a>b>',
      '<<a>>',
      '<a@b> <c@d>',
      '<café@b>',
      '<a\u200b@b>',
    ]) {
      expect(cleanMessageId(raw), JSON.stringify(raw)).toBeNull();
    }
    expect(cleanMessageId(null as unknown as string)).toBeNull();
  });

  it('holds the cap, brackets included', () => {
    const at = (n: number) => `<${'a'.repeat(n - 2)}>`;
    expect(cleanMessageId(at(MAX_MESSAGE_ID_LENGTH))).toHaveLength(MAX_MESSAGE_ID_LENGTH);
    expect(cleanMessageId(at(MAX_MESSAGE_ID_LENGTH + 1))).toBeNull();
  });
});

describe('parseReferences', () => {
  it('reads every id in order, each once', () => {
    expect(parseReferences('<a@x>\r\n <b@x> <a@x>\t<c@x>')).toEqual(['<a@x>', '<b@x>', '<c@x>']);
    expect(parseReferences('<only@x>')).toEqual(['<only@x>']);
  });

  it('skips what is not an id, and recovers after a stray bracket', () => {
    expect(parseReferences('junk <a b> <<c@x> d@x> <e@x')).toEqual(['<c@x>']);
    expect(parseReferences('<a@x>,<b@x>')).toEqual(['<a@x>', '<b@x>']);
    expect(parseReferences('>> <a@x> >')).toEqual(['<a@x>']);
  });

  it('keeps the newest ten', () => {
    const ids = Array.from({ length: 25 }, (_, i) => `<m${i}@x>`);
    expect(parseReferences(ids.join(' '))).toEqual(ids.slice(-MAX_EMAIL_REFERENCES));
  });

  it('is empty for nothing', () => {
    expect(parseReferences(undefined)).toEqual([]);
    expect(parseReferences('')).toEqual([]);
    expect(parseReferences('no ids here')).toEqual([]);
  });
});

describe('threadHeaders', () => {
  it('sets In-Reply-To and the chain, newest last', () => {
    expect(threadHeaders({ inReplyTo: '<c@x>', references: ['<a@x>', '<b@x>', '<c@x>'] })).toEqual({
      'In-Reply-To': '<c@x>',
      References: '<a@x> <b@x> <c@x>',
    });
  });

  it('appends In-Reply-To to a chain that lacks it, and drops a repeat', () => {
    expect(threadHeaders({ inReplyTo: '<c@x>', references: ['<a@x>', '<a@x>'] })).toEqual({
      'In-Reply-To': '<c@x>',
      References: '<a@x> <c@x>',
    });
  });

  it('drops invalid ids, and an invalid In-Reply-To', () => {
    expect(
      threadHeaders({ inReplyTo: '<a\r\nBcc: x@y>', references: ['<a@x>', 'junk', '<b\nc>'] }),
    ).toEqual({ References: '<a@x>' });
  });

  it('keeps the newest ten', () => {
    const ids = Array.from({ length: 25 }, (_, i) => `<m${i}@x>`);
    expect(threadHeaders({ inReplyTo: null, references: ids }).References).toBe(
      ids.slice(-MAX_EMAIL_REFERENCES).join(' '),
    );
  });

  it('keeps References to one line within the id cap, the newest first to stay', () => {
    const big = (k: number) => `<${String(k).padStart(400, 'x')}@x>`;
    const refs = [big(1), big(2), big(3)];
    const headers = threadHeaders({ inReplyTo: null, references: refs });
    expect(headers.References).toBe(`${big(2)} ${big(3)}`);
    expect(headers.References?.length).toBeLessThanOrEqual(MAX_MESSAGE_ID_LENGTH);
    const max = `<${'a'.repeat(MAX_MESSAGE_ID_LENGTH - 2)}>`;
    expect(threadHeaders({ inReplyTo: null, references: ['<b@x>', max] }).References).toBe(max);
  });

  it('is empty when nothing is valid', () => {
    expect(threadHeaders({ inReplyTo: null, references: [] })).toEqual({});
    expect(threadHeaders({ inReplyTo: 'nope', references: ['junk'] })).toEqual({});
    expect(threadHeaders({ inReplyTo: null, references: null as unknown as string[] })).toEqual({});
  });
});
