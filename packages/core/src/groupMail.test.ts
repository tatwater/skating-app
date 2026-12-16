import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  archivedEmail,
  GROUP_MAIL_HEADER_MAX,
  GROUP_MAIL_REFERENCES_MAX,
  GROUP_MAIL_ROW_MAX_BYTES,
  GROUP_MAIL_SUBJECT_MAX,
  GROUP_MAIL_TEXT_MAX_BYTES,
  type GroupMailSource,
  groupMailHeaders,
} from './groupMail';
import { MAX_EMAIL_NAME_LENGTH } from './textCaps';

const bytes = (s: string) => new TextEncoder().encode(s).length;

const source = (over: Partial<GroupMailSource> = {}): GroupMailSource => ({
  text: 'Black ice on the east bay this morning.',
  html: null,
  headers: { from: "'Pat Skater' via VTNordicskating <vtnordicskating@googlegroups.com>" },
  subject: 'Caspian, Saturday',
  from: 'vtnordicskating@googlegroups.com',
  ...over,
});

describe('archivedEmail', () => {
  it('keeps the From line, the real sender, the subject and the text', () => {
    const a = archivedEmail(
      source({
        headers: {
          from: "'Pat Skater' via VTNordicskating <vtnordicskating@googlegroups.com>",
          'x-original-sender': 'Pat@Example.test',
          'list-id': '<vtnordicskating.googlegroups.com>',
        },
      }),
    );
    expect(a).toEqual({
      fromEmail: 'vtnordicskating@googlegroups.com',
      // Google's own quoting, kept as it wrote it: single quotes aren't a display name's quotes.
      fromName: "'Pat Skater' via VTNordicskating",
      senderEmail: 'pat@example.test',
      subject: 'Caspian, Saturday',
      text: 'Black ice on the east bay this morning.',
      textCut: false,
      headers: {
        listId: '<vtnordicskating.googlegroups.com>',
        originalSender: 'Pat@Example.test',
      },
    });
  });

  it('takes the sender from From when there is no X-Original-Sender, or it holds no address', () => {
    const plain = archivedEmail(
      source({ headers: { from: 'Sam <sam@x.test>' }, from: 'sam@x.test' }),
    );
    expect(plain).toMatchObject({
      fromEmail: 'sam@x.test',
      fromName: 'Sam',
      senderEmail: 'sam@x.test',
    });
    const junk = archivedEmail(
      source({ headers: { from: 'Sam <sam@x.test>', 'x-original-sender': 'nobody' } }),
    );
    expect(junk.senderEmail).toBe('sam@x.test');
  });

  it('falls back to the provider’s bare from, and to nothing', () => {
    expect(archivedEmail(source({ headers: {}, from: 'Lee@X.test' }))).toMatchObject({
      fromEmail: 'lee@x.test',
      fromName: null,
      senderEmail: 'lee@x.test',
    });
    expect(archivedEmail(source({ headers: { from: 'garbage' }, from: null }))).toMatchObject({
      fromEmail: null,
      senderEmail: null,
    });
  });

  it('reads the subject header when the answer has none, decoding its words', () => {
    expect(
      archivedEmail(source({ subject: null, headers: { subject: '=?UTF-8?Q?Caf=C3=A9_ice?=' } }))
        .subject,
    ).toBe('Café ice');
    expect(archivedEmail(source({ subject: null, headers: {} })).subject).toBeNull();
    expect(archivedEmail(source({ subject: '  \n ' })).subject).toBeNull();
  });

  it('turns an HTML-only body to text, and never keeps the HTML', () => {
    const a = archivedEmail(
      source({ text: null, html: '<p>Good <b>ice</b></p><script>x</script>' }),
    );
    expect(a.text).toBe('Good ice');
    expect(JSON.stringify(a)).not.toContain('<');
  });

  it('cuts a long body at its byte cap and says so', () => {
    const a = archivedEmail(source({ text: 'é'.repeat(GROUP_MAIL_TEXT_MAX_BYTES) }));
    expect(bytes(a.text)).toBeLessThanOrEqual(GROUP_MAIL_TEXT_MAX_BYTES);
    expect(a.text.length).toBe(GROUP_MAIL_TEXT_MAX_BYTES / 2);
    expect(a.textCut).toBe(true);
  });

  it('takes a missing answer calmly', () => {
    expect(archivedEmail(undefined as never)).toMatchObject({
      fromEmail: null,
      text: '',
      textCut: false,
      headers: {},
    });
  });
});

describe('groupMailHeaders', () => {
  it('keeps only the allowlist, each on one clean line', () => {
    expect(
      groupMailHeaders({
        'list-id': 'VT <vt.googlegroups.com>',
        'message-id': '<a@x>',
        'in-reply-to': ['<b@x>', '<c@x>'],
        references: '<b@x>\r\n <c@x>',
        date: 'Tue, 15 Dec 2026 09:00:00 -0500',
        sender: 'vt@googlegroups.com',
        'x-original-sender': 'pat@x.test',
        received: 'from somewhere',
        'dkim-signature': 'v=1',
        cookie: 'never',
      }),
    ).toEqual({
      listId: 'VT <vt.googlegroups.com>',
      messageId: '<a@x>',
      inReplyTo: '<b@x> <c@x>',
      references: '<b@x> <c@x>',
      date: 'Tue, 15 Dec 2026 09:00:00 -0500',
      sender: 'vt@googlegroups.com',
      originalSender: 'pat@x.test',
    });
  });

  it('keeps a repeated header’s first value, and drops one with nothing left', () => {
    expect(groupMailHeaders({ date: ['one', 'two'], sender: ' \u0000 ' })).toEqual({ date: 'one' });
  });

  it('keeps References’ newest ids, from the start of one', () => {
    const ids = Array.from({ length: 400 }, (_, i) => `<id${i}@mail.example.test>`).join(' ');
    const { references } = groupMailHeaders({ references: ids });
    expect(references?.length).toBeLessThanOrEqual(GROUP_MAIL_REFERENCES_MAX);
    expect(references?.endsWith('<id399@mail.example.test>')).toBe(true);
    expect(references?.startsWith('<id')).toBe(true);
    expect(groupMailHeaders({ references: 'x'.repeat(GROUP_MAIL_REFERENCES_MAX + 1) })).toEqual({});
  });

  it('keeps the tail whole when the cut lands exactly at an id’s start', () => {
    const MAX = GROUP_MAIL_REFERENCES_MAX;
    const id = (fill: string, length: number) => `<${fill.repeat(length - 2)}>`;
    // One id exactly the cap long, after a space: the cut's first character is its `<`.
    const one = id('a', MAX);
    expect(groupMailHeaders({ references: `<old@x> ${one}` }).references).toBe(one);
    // Two ids that fill the cap together: both kept, the first included.
    const two = `${id('b', MAX / 2)} ${id('c', MAX / 2 - 1)}`;
    expect(two.length).toBe(MAX);
    expect(groupMailHeaders({ references: `<old@x> ${two}` }).references).toBe(two);
    // The cut one character later falls inside an id, which is dropped.
    const inside = `${id('d', MAX / 2)} ${id('e', MAX / 2)}`;
    expect(groupMailHeaders({ references: `<old@x> ${inside}` }).references).toBe(id('e', MAX / 2));
  });
});

describe('every stored field stays within its cap, whatever arrives (the row can never near 1 MiB)', () => {
  const anyText = fc.oneof(fc.string({ unit: 'binary', maxLength: 400 }), fc.constant(null));
  const big = (n: number) => fc.integer({ min: 1, max: 3 }).map((k) => '€😀x'.repeat(n * k));
  const header = fc.oneof(fc.string({ unit: 'binary', maxLength: 200 }), big(1_500));

  it('holds for any answer', () => {
    fc.assert(
      fc.property(
        fc.record({
          text: fc.oneof(anyText, big(40_000)),
          html: fc.oneof(
            anyText,
            big(2_000).map((s) => `<p>${s}</p>`),
          ),
          subject: fc.oneof(anyText, big(800)),
          from: anyText,
          headers: fc.dictionary(
            fc.constantFrom(
              'from',
              'subject',
              'list-id',
              'message-id',
              'in-reply-to',
              'references',
              'date',
              'sender',
              'x-original-sender',
              'received',
            ),
            fc.oneof(header, fc.array(header, { maxLength: 3 })),
          ),
        }),
        (raw) => {
          const a = archivedEmail(raw as GroupMailSource);
          expect(bytes(a.text)).toBeLessThanOrEqual(GROUP_MAIL_TEXT_MAX_BYTES);
          expect((a.subject ?? '').length).toBeLessThanOrEqual(GROUP_MAIL_SUBJECT_MAX);
          expect((a.fromName ?? '').length).toBeLessThanOrEqual(MAX_EMAIL_NAME_LENGTH);
          for (const [field, value] of Object.entries(a.headers)) {
            expect(value.length).toBeLessThanOrEqual(
              field === 'references' ? GROUP_MAIL_REFERENCES_MAX : GROUP_MAIL_HEADER_MAX,
            );
            expect(value).not.toMatch(/[\r\n]/);
          }
          expect(bytes(JSON.stringify(a))).toBeLessThan(GROUP_MAIL_ROW_MAX_BYTES + 4_096);
        },
      ),
      { numRuns: 60 },
    );
  });

  it('puts the heaviest row far inside a Convex document', () => {
    expect(GROUP_MAIL_ROW_MAX_BYTES).toBeLessThan(128 * 1024);
  });
});
