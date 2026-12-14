import { createContext, Script } from 'node:vm';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { emailText } from './emailText';

/**
 * `emailText(s)`, stopped from outside once it has run `ms`: node's `vm` watchdog thread ends a
 * script that runs past its timeout, functions it calls included, so an input that would never end
 * fails its test ("Script execution timed out") instead of freezing the test worker.
 */
const slot = { input: '', result: '' };
const context = createContext({ run: () => (slot.result = emailText(slot.input)) });
const runSlot = new Script('run()');
function boundedText(input: string, ms = 500): string {
  slot.input = input;
  runSlot.runInContext(context, { timeout: ms });
  return slot.result;
}

/**
 * A property's runs, and its shrinking, end after this long: a hang found is then reported at once
 * (its counterexample shrunk as far as time allowed), not after shrinking through hundreds of
 * half-second timeouts. A run that is merely slow passes with the runs it made.
 */
const TIME_LIMIT = { interruptAfterTimeLimit: 10_000 };

/** A marker no generated text, tag or entity can spell: only a removed block holds it. */
const SECRET = 'QZJX';

/** Text with no markup in it, and none of the marker's letters. */
const plainText = fc.string({
  unit: fc.constantFrom(...'abc xyz 123 .,!?"\'=/-\n\t>;#'),
  maxLength: 20,
});

const entity = fc.constantFrom(
  '&amp;',
  '&lt;',
  '&gt;',
  '&quot;',
  '&#60;',
  '&#x3c;',
  '&nbsp;',
  '&bogus;',
  '&#0;',
  '&',
);

/** An attribute value: anything but its own quote, `<` and `>` included. */
const attribute = fc
  .tuple(
    fc.constantFrom('"', "'"),
    fc.string({ unit: fc.constantFrom(...'ab <>/=!-\'"'), maxLength: 10 }),
  )
  .map(([q, v]) => ` title=${q}${v.replaceAll(q, '')}${q}`);

/**
 * A tag's attributes as anyone may write them: fragments that a quote-pairing reading and HTML's
 * own disagree on (`a=b="`, `="x>"`, a quote with no `=` before it, a `>` inside quotes or out),
 * runs of `=`, slashes, NUL and other controls, and `class` with and without its Yahoo value.
 */
const attributeSoup = fc
  .array(
    fc.constantFrom(
      ' ',
      '\t',
      '\n',
      'a',
      'class',
      'class=',
      'yahoo_quoted',
      'class=yahoo_quoted',
      '=',
      '==',
      '= =',
      '"',
      "'",
      '>',
      '<',
      '/',
      '/>',
      '\0',
      '\x01',
      '\x0b',
      'a=b="',
      "a=b='",
      '" > "',
      '="x>"',
      'a="b"',
      "a='b'",
    ),
    { maxLength: 12 },
  )
  .map((parts) => ` ${parts.join('')}`);

const tagName = fc.constantFrom(
  'p',
  'div',
  'br',
  'span',
  'a',
  'td',
  'tr',
  'li',
  'b',
  'pre',
  'head',
  'body',
  'table',
  'blockquote',
);
const tag = fc
  .tuple(fc.boolean(), tagName, fc.option(attribute, { nil: '' }), fc.boolean())
  .map(([closing, name, attr, upper]) => {
    const n = upper ? name.toUpperCase() : name;
    return closing ? `</${n}>` : `<${n}${attr}>`;
  });

/** A tag with soup for attributes, its own `>` after them (the soup may end it sooner, or never). */
const soupTag = fc
  .tuple(fc.boolean(), tagName, attributeSoup)
  .map(([closing, name, soup]) => `<${closing ? '/' : ''}${name}${soup}>`);

/** A comment that closes, its content free of `--`. */
const comment = fc
  .string({ unit: fc.constantFrom(...'ab <>/!'), maxLength: 10 })
  .map((c) => `<!--${c}-->`);

/** Content for a removed block: anything at all, the marker inside it, its own closing tag out. */
const blockContent = (name: string) =>
  fc
    .tuple(
      fc.string({ unit: 'binary', maxLength: 30, size: 'max' }),
      fc.string({ unit: 'binary', maxLength: 30, size: 'max' }),
    )
    .map(([a, b]) => `${a}${SECRET}${b}`)
    .filter((c) => !c.toLowerCase().includes(`</${name}`));

const removedBlock = fc.oneof(
  ...['script', 'style', 'title'].map((name) =>
    fc
      .tuple(
        blockContent(name),
        fc.option(fc.oneof(attribute, attributeSoup), { nil: '' }),
        fc.boolean(),
      )
      .map(([content, attr, upper]) => {
        const n = upper ? name.toUpperCase() : name;
        return `<${n}${attr}>${content}</${n}>`;
      }),
  ),
);

/**
 * A well-formed-enough HTML email: text, entities, tags, comments, and removed blocks, a removed
 * block's own opening tag carrying soup (so nothing ahead of a `<script>` keeps it from being one).
 */
const html = fc
  .array(fc.oneof(plainText, entity, tag, comment, removedBlock), { maxLength: 25 })
  .map((parts) => parts.join(''));

/** Any of that with soup in any tag, so a tag may end early, late, or take the rest. */
const soupHtml = fc
  .array(fc.oneof(plainText, entity, tag, soupTag, comment, removedBlock), { maxLength: 25 })
  .map((parts) => parts.join(''));

/** Text with each line's quote marks (`> `, one per level) taken off. */
const unmarked = (text: string) =>
  text
    .split('\n')
    .map((line) => line.replace(/^(?:> ?)+/, ''))
    .join('\n');

describe('emailText, for any input', () => {
  it('never throws, and without its quote marks is never longer than its input', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary', maxLength: 500, size: 'max' }), (s) => {
        expect(unmarked(boundedText(s)).length).toBeLessThanOrEqual(s.length);
      }),
      { numRuns: 5_000, ...TIME_LIMIT },
    );
  });

  it('never throws on tag soup', () => {
    const soup = fc.string({
      unit: fc.constantFrom(
        '<',
        '>',
        '/',
        '!',
        '-',
        '"',
        "'",
        '=',
        ' ',
        'a',
        'p',
        'script',
        'svg',
        'blockquote',
        'div',
        'class',
        'yahoo_quoted',
        'a=b="',
        '\0',
        '\t',
        '&',
        '#',
        ';',
        '\n',
      ),
      maxLength: 200,
    });
    fc.assert(
      fc.property(soup, (s) => {
        expect(unmarked(boundedText(s)).length).toBeLessThanOrEqual(s.length);
      }),
      { numRuns: 5_000, ...TIME_LIMIT },
    );
  });

  it('ends, and is no longer than its input, on documents whose tags hold attribute soup', () => {
    fc.assert(
      fc.property(soupHtml, (h) => {
        expect(unmarked(boundedText(h)).length).toBeLessThanOrEqual(h.length);
      }),
      { numRuns: 5_000, ...TIME_LIMIT },
    );
  });
});

describe('emailText removes what a reader never sees', () => {
  it('never shows a script, style or title block’s content', () => {
    fc.assert(
      fc.property(html, (h) => {
        expect(boundedText(h)).not.toContain(SECRET);
      }),
      { numRuns: 5_000, ...TIME_LIMIT },
    );
  });

  it('not even after arbitrary junk that follows the blocks', () => {
    fc.assert(
      fc.property(html, fc.string({ unit: 'binary', maxLength: 50, size: 'max' }), (h, tail) => {
        fc.pre(!tail.toUpperCase().includes(SECRET));
        expect(boundedText(h + tail)).not.toContain(SECRET);
      }),
      { numRuns: 3_000, ...TIME_LIMIT },
    );
  });
});

describe('emailText decodes after stripping', () => {
  /** Single-spaced visible text, markup characters dense in it. */
  const visible = fc
    .array(
      fc.string({ unit: fc.constantFrom(...'<>&;#/!-="\'abpscript'), minLength: 1, maxLength: 8 }),
      {
        minLength: 1,
        maxLength: 6,
      },
    )
    .map((words) => words.join(' '));
  const escaped = (s: string) =>
    s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

  it('an escaped `<script>` comes back as the characters typed, never as a tag', () => {
    fc.assert(
      fc.property(visible, (s) => {
        expect(boundedText(escaped(s))).toBe(s);
        expect(boundedText(`<p>${escaped(s)}</p>`)).toBe(s);
      }),
      { numRuns: 5_000, ...TIME_LIMIT },
    );
  });
});

describe('emailText is idempotent on text', () => {
  it('for any string with no `<` and no `&`', () => {
    fc.assert(
      fc.property(
        fc.string({ unit: 'binary', maxLength: 300, size: 'max' }).filter((s) => !/[<&]/.test(s)),
        (s) => {
          const once = boundedText(s);
          expect(boundedText(once)).toBe(once);
        },
      ),
      { numRuns: 5_000, ...TIME_LIMIT },
    );
  });
});

describe('emailText stays linear on hostile input', () => {
  const MB = 1_000_000;
  const cases: Record<string, string> = {
    'a megabyte of <': '<'.repeat(MB),
    'an unclosed comment': `<!--${'a'.repeat(MB)}`,
    'unclosed comment openers': '<!--'.repeat(MB / 4),
    'unclosed tags': '<a'.repeat(MB / 2),
    'unclosed quoted values': '<a b="'.repeat(MB / 6),
    'tags in a row': '<p>'.repeat(MB / 3),
    'unclosed scripts': '<script>'.repeat(MB / 8),
    'near-miss closers in a script': `<script>${'</scriptx'.repeat(MB / 9)}`,
    'unclosed hidden elements': '<svg>'.repeat(MB / 5),
    heads: '<head>'.repeat(MB / 6),
    'bogus comments': '<!x>'.repeat(MB / 4),
    ampersands: '&'.repeat(MB),
    'numeric references': '&#'.repeat(MB / 2),
    'long numbers': `&#${'9'.repeat(MB)}`,
    whitespace: ` \n\t`.repeat(MB / 3),
    'pre newlines': `<pre>${'\n'.repeat(MB)}x`,
  };

  for (const [what, input] of Object.entries(cases)) {
    it(what, () => {
      const started = performance.now();
      boundedText(input, 5_000);
      expect(performance.now() - started).toBeLessThan(5_000);
    });
  }
});
