import { createContext, Script } from 'node:vm';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { emailText, emailTextWithin, scanTag } from './emailText';

/**
 * `job()`, stopped from outside once it has run `ms`: node's `vm` watchdog thread ends a script
 * that runs past its timeout, functions it calls included, so an input that would never end fails
 * its test ("Script execution timed out") instead of freezing the test worker. A backstop, not a
 * proof (see `scanTag.test.ts`). The properties about ending run whole under one watchdog, not one
 * per run (a watchdog per call made them several times slower under a full suite), and each run
 * goes through {@link tracked}, so a stopped one names the input it was on; the other properties
 * call `emailText` directly.
 */
const slot: { job: () => unknown; result: unknown } = { job: () => undefined, result: undefined };
const context = createContext({ run: () => (slot.result = slot.job()) });
const runSlot = new Script('run()');
let current = '';
function tracked(input: string): string {
  current = input;
  return emailText(input);
}
function bounded<T>(job: () => T, ms: number): T {
  slot.job = job;
  try {
    runSlot.runInContext(context, { timeout: ms });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes('timed out')) throw new Error(`${message}, on ${JSON.stringify(current)}`);
    throw error;
  }
  return slot.result as T;
}

/**
 * A property's runs end after this long, inside the watchdog that bounds the ones about ending: a
 * run that is merely slow passes with the runs it made.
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
      'type=cite',
      'style="border:none"',
      'b/',
    ),
    { maxLength: 12 },
  )
  .map((parts) => ` ${parts.join('')}`);

/**
 * Soup, a fair share of it led by a class a mail program quotes with, so that a div holding it is
 * often a wrapper and the soup after it decides where the wrapper's tag ends.
 */
const quotingSoup = fc.oneof(
  { weight: 3, arbitrary: attributeSoup },
  {
    weight: 1,
    arbitrary: fc
      .tuple(
        fc.constantFrom(' class=yahoo_quoted', ' class="yahoo_quoted"', " class='a yahoo_quoted'"),
        attributeSoup,
      )
      .map(([wrapper, soup]) => `${wrapper}${soup}`),
  },
);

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
  'svg',
  'math',
  'desc',
  'foreignobject',
  'g',
);
const tag = fc
  .tuple(fc.boolean(), tagName, fc.option(attribute, { nil: '' }), fc.boolean())
  .map(([closing, name, attr, upper]) => {
    const n = upper ? name.toUpperCase() : name;
    return closing ? `</${n}>` : `<${n}${attr}>`;
  });

/**
 * A tag with soup for attributes, its own `>` after them (the soup may end it sooner, or never);
 * half of them divs, so the wrapper-led share of the soup makes wrappers.
 */
const soupTag = fc
  .tuple(fc.boolean(), fc.oneof(tagName, fc.constant('div')), quotingSoup)
  .map(([closing, name, soup]) => `<${closing ? '/' : ''}${name}${soup}>`);

/**
 * An `<svg>` or `<math>` as mail writes them: closed by `/>` after an unquoted value (`width=16/`,
 * which a browser leaves open), by a quoted one, or left open; with a breakout tag after it, or not.
 */
const foreign = fc
  .tuple(
    fc.constantFrom('svg', 'math', 'SVG'),
    fc.constantFrom(' width=16 height=16/', ' display=block/', ' viewBox="0 0 1 1" /', '', ' a=b'),
    fc.constantFrom('', '<g>shape</g>', '<desc>d</desc>', '<text>t</text>'),
    fc.constantFrom('', '<div>', '<p>', '<b>', '<br>', '<span>', '<blockquote>'),
  )
  .map(([name, attrs, inside, breakout]) => `<${name}${attrs}>${inside}${breakout}`);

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

/** Whether a part opens an `<svg>` or a `<math>`, as `foreign` and some `tag`s do. */
const opensForeign = (part: string) => /^<(?:svg|math)\b/i.test(part);

/**
 * Whether a part is a removed block whose opening tag ends `/>`: in an `<svg>` or `<math>` that is
 * an empty element, not a block, so what the generator put "inside" it is the svg's to show or hide
 * (a breakout in it shows it, as in a browser).
 */
function selfClosedBlock(part: string): boolean {
  const name = /^<(script|style|title)/i.exec(part)?.[1];
  if (name === undefined) return false;
  const lower = part.toLowerCase();
  const end = scanTag(lower, name.length + 1).end;
  return end > 0 && lower.charCodeAt(end - 1) === 0x2f;
}

/**
 * A well-formed-enough HTML email: text, entities, tags, comments, and removed blocks, a removed
 * block's own opening tag carrying soup (so nothing ahead of a `<script>` keeps it from being one).
 * A removed block that self-closes is kept only where no `<svg>` or `<math>` opened before it: in
 * HTML `<style/>` is still raw text to its close, in foreign content it is no block.
 */
const html = fc
  .array(fc.oneof(plainText, entity, tag, foreign, comment, removedBlock), { maxLength: 25 })
  .filter((parts) => {
    let foreignOpened = false;
    for (const part of parts) {
      if (opensForeign(part)) foreignOpened = true;
      else if (foreignOpened && selfClosedBlock(part)) return false;
    }
    return true;
  })
  .map((parts) => parts.join(''));

/** Any of that with soup in any tag, so a tag may end early, late, or take the rest. */
const soupHtml = fc
  .array(fc.oneof(plainText, entity, tag, soupTag, foreign, comment, removedBlock), {
    maxLength: 25,
  })
  .map((parts) => parts.join(''));

/** Text with each line's quote marks (`> `, one per level) taken off. */
const unmarked = (text: string) =>
  text
    .split('\n')
    .map((line) => line.replace(/^(?:> ?)+/, ''))
    .join('\n');

describe('emailText, for any input', () => {
  it('never throws, and without its quote marks is never longer than its input', () => {
    bounded(
      () =>
        fc.assert(
          fc.property(fc.string({ unit: 'binary', maxLength: 500, size: 'max' }), (s) => {
            expect(unmarked(tracked(s)).length).toBeLessThanOrEqual(s.length);
          }),
          { numRuns: 5_000, ...TIME_LIMIT },
        ),
      15_000,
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
    bounded(
      () =>
        fc.assert(
          fc.property(soup, (s) => {
            expect(unmarked(tracked(s)).length).toBeLessThanOrEqual(s.length);
          }),
          { numRuns: 5_000, ...TIME_LIMIT },
        ),
      15_000,
    );
  });

  it('ends, and is no longer than its input, on documents whose tags hold attribute soup', () => {
    bounded(
      () =>
        fc.assert(
          fc.property(soupHtml, (h) => {
            expect(unmarked(tracked(h)).length).toBeLessThanOrEqual(h.length);
          }),
          { numRuns: 5_000, ...TIME_LIMIT },
        ),
      15_000,
    );
  });
});

describe('the soup generator', () => {
  it('makes a tenth or more of a div’s soup a quote wrapper, so wrappers meet soup in every run', () => {
    const soups = fc.sample(quotingSoup, { numRuns: 4_000, seed: 249 });
    const wrapper = (soup: string) =>
      scanTag(`<div${soup}>`.toLowerCase(), 4)
        .classValue?.split(/[\t\n ]+/)
        .includes('yahoo_quoted') ?? false;
    const share = soups.filter(wrapper).length / soups.length;
    expect(share).toBeGreaterThanOrEqual(0.1);
  });
});

describe('emailText removes what a reader never sees', () => {
  it('never shows a script, style or title block’s content', () => {
    fc.assert(
      fc.property(html, (h) => {
        expect(emailText(h)).not.toContain(SECRET);
      }),
      { numRuns: 5_000, ...TIME_LIMIT },
    );
  });

  it('not even after arbitrary junk that follows the blocks', () => {
    fc.assert(
      fc.property(html, fc.string({ unit: 'binary', maxLength: 50, size: 'max' }), (h, tail) => {
        fc.pre(!tail.toUpperCase().includes(SECRET));
        expect(emailText(h + tail)).not.toContain(SECRET);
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
        expect(emailText(escaped(s))).toBe(s);
        expect(emailText(`<p>${escaped(s)}</p>`)).toBe(s);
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
          const once = emailText(s);
          expect(emailText(once)).toBe(once);
        },
      ),
      { numRuns: 5_000, ...TIME_LIMIT },
    );
  });
});

describe('emailTextWithin reads the start of what emailText reads', () => {
  /** Its lines, quote marks off. */
  const linesOf = (text: string) => unmarked(text).split('\n');

  it('is emailText with no limit', () => {
    fc.assert(
      fc.property(soupHtml, (h) => {
        expect(emailTextWithin(h, Number.POSITIVE_INFINITY)).toEqual({
          text: emailText(h),
          stopped: false,
        });
      }),
      { numRuns: 1_000, ...TIME_LIMIT },
    );
  });

  it('within any limit: all of it when it read to the end, else every line but its last, the limit at most', () => {
    fc.assert(
      fc.property(fc.oneof(html, soupHtml), fc.nat({ max: 120 }), (h, limit) => {
        const whole = emailText(h);
        const { text, stopped } = emailTextWithin(h, limit);
        if (!stopped) {
          expect(text).toBe(whole);
          return;
        }
        const lines = linesOf(text);
        expect(lines.length).toBeLessThanOrEqual(limit + 1);
        expect(unmarked(text).length).toBeLessThanOrEqual(limit);
        expect(linesOf(whole).slice(0, lines.length - 1)).toEqual(lines.slice(0, -1));
      }),
      { numRuns: 3_000, ...TIME_LIMIT },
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
    'svgs in open elements': '<x><div><svg>'.repeat(MB / 13),
    'end tags that reach nothing': `${'<x>'.repeat(MB / 6)}<div><svg>${'</x>'.repeat(MB / 8)}`,
    'formatting left open around blocks': '<b><div><i></b>'.repeat(MB / 15),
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
      bounded(() => tracked(input), 5_000);
      expect(performance.now() - started).toBeLessThan(5_000);
    });
  }
});
