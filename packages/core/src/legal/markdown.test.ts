import { describe, expect, it } from 'vitest';

import {
  inlineText,
  isSafeHref,
  markdownPlainText,
  markdownSlug,
  parseInline,
  parseMarkdown,
} from './markdown';

describe('parseMarkdown', () => {
  it('reads headings, paragraphs with soft breaks, and lists with continuation lines', () => {
    const blocks = parseMarkdown(
      [
        '# Privacy notice',
        '',
        '**Last updated: 2026-12-16**',
        '',
        'One line',
        'and its second.',
        '## Who this is',
        'Gli is run by a person.',
        '',
        '- **Account info** — your email',
        '  and the rest of it.',
        '- A second item',
        'lazily continued.',
        '* A star item',
        '',
        '#### Deep enough',
      ].join('\n'),
    );
    expect(blocks.map((b) => b.kind)).toEqual([
      'heading',
      'paragraph',
      'paragraph',
      'heading',
      'paragraph',
      'list',
      'heading',
    ]);
    expect(blocks[0]).toMatchObject({ level: 1, id: 'privacy-notice' });
    expect(blocks[3]).toMatchObject({ level: 2, id: 'who-this-is' });
    expect(blocks[6]).toMatchObject({ level: 4, id: 'deep-enough' });
    expect(inlineText((blocks[2] as { inline: ReturnType<typeof parseInline> }).inline)).toBe(
      'One line and its second.',
    );
    const list = blocks[5] as { items: ReturnType<typeof parseInline>[] };
    expect(list.items.map(inlineText)).toEqual([
      'Account info — your email and the rest of it.',
      'A second item lazily continued.',
      'A star item',
    ]);
  });

  it('starts a list right after a paragraph line, and a paragraph only after a blank line', () => {
    const blocks = parseMarkdown('Intro:\n- one\n- two\n\nAfter.');
    expect(blocks.map((b) => b.kind)).toEqual(['paragraph', 'list', 'paragraph']);
  });

  it('reads CRLF files the same', () => {
    expect(parseMarkdown('# A\r\n\r\nB\r\nC')).toEqual(parseMarkdown('# A\n\nB\nC'));
  });

  it.each([
    ['| a | b |', 'a table'],
    ['1. first', 'a numbered list'],
    ['> quoted', 'a quote'],
    ['---', 'a rule'],
    ['<div>hi</div>', 'raw HTML'],
    ['##### five', 'a heading deeper than ####'],
    ['- item\n  - nested', 'a nested list'],
    ['```\ncode\n```', 'a code block'],
  ])('refuses %j as %s, naming the line', (source, what) => {
    expect(() => parseMarkdown(`Fine.\n\n${source}`)).toThrow(
      new RegExp(`line \\d+ is ${what.replace(/[#]/g, '\\$&')}`),
    );
  });
});

describe('parseInline', () => {
  it('reads strong, emphasis, code and links, nested where the notice nests them', () => {
    expect(parseInline('a **b [c](#d)** *e **f*** `g` [h](https://x.org/i?j=1) k')).toEqual([
      { kind: 'text', text: 'a ' },
      {
        kind: 'strong',
        children: [
          { kind: 'text', text: 'b ' },
          { kind: 'link', href: '#d', children: [{ kind: 'text', text: 'c' }] },
        ],
      },
      { kind: 'text', text: ' ' },
      {
        kind: 'em',
        children: [
          { kind: 'text', text: 'e ' },
          { kind: 'strong', children: [{ kind: 'text', text: 'f' }] },
        ],
      },
      { kind: 'text', text: ' ' },
      { kind: 'code', text: 'g' },
      { kind: 'text', text: ' ' },
      { kind: 'link', href: 'https://x.org/i?j=1', children: [{ kind: 'text', text: 'h' }] },
      { kind: 'text', text: ' k' },
    ]);
  });

  it('leaves an unclosed mark as its characters', () => {
    for (const text of ['a ** b', 'a * b', 'a ` b', 'a [b] (c)', '[a](b c)', '****', '**']) {
      expect(inlineText(parseInline(text))).toBe(text);
    }
  });
});

describe('isSafeHref', () => {
  it.each([
    '#retention',
    '/support',
    'https://skate.report/privacy',
    'mailto:support@skate.report',
  ])('lets %s through', (href) => expect(isSafeHref(href)).toBe(true));

  it.each([
    'javascript:alert(1)',
    'JAVASCRIPT:alert(1)',
    'data:text/html,hi',
    'http://skate.report',
    '//evil.example',
    '/\\evil.example',
    'https:///x',
    'mailto:nobody',
    'support',
  ])('refuses %s', (href) => expect(isSafeHref(href)).toBe(false));

  it('makes the reader refuse a link it wouldn’t draw', () => {
    expect(() => parseInline('[click](javascript:alert(1))')).toThrow(/only #anchors/);
  });
});

describe('markdownSlug', () => {
  it('names a heading as GitHub does', () => {
    expect(markdownSlug('The record of what you agreed to')).toBe(
      'the-record-of-what-you-agreed-to',
    );
    expect(markdownSlug('Sharing with third parties (processors)')).toBe(
      'sharing-with-third-parties-processors',
    );
    expect(markdownSlug('Retention, deletion, and export')).toBe('retention-deletion-and-export');
    expect(markdownSlug('The `snake_case` field')).toBe('the-snake_case-field');
  });

  it('refuses a repeated heading, loudly, rather than land an anchor on the wrong one', () => {
    expect(() => parseMarkdown('## Your rights\n\ntext\n\n### Your rights!')).toThrow(
      /line 5 repeats the heading anchor #your-rights/,
    );
    expect(parseMarkdown('## Rights\n\n## Your rights').map((b) => b.kind)).toEqual([
      'heading',
      'heading',
    ]);
  });
});

describe('markdownPlainText', () => {
  it('is every word, one block to a line, list items each on their own', () => {
    expect(markdownPlainText(parseMarkdown('# A **b**\n\nc *d*\n\n- e\n- `f`'))).toBe(
      'A b\nc d\ne\nf',
    );
  });
});
