import fc from 'fast-check';
import { type DefaultTreeAdapterTypes, parse, type Token, Tokenizer } from 'parse5';
import { describe, expect, it } from 'vitest';
import { emailText, type ScannedTag, scanTag } from './emailText';

/**
 * **`emailText` against a real parser** (parse5, the WHATWG parser jsdom uses). Two
 * comparisons, and a looser third:
 *
 * - a tag's end and its first `class`, `type` and `style` against parse5's tokenizer, over
 *   attribute soup (without `&`, as references in values are not decoded here);
 * - the words shown against the words of a parse5 tree, skipping the subtrees no reader sees
 *   (`head`, `script`, `style`, `title`, `template`, `noscript`, and SVG and MathML), over small
 *   documents of text with the references `decodeEntities` knows, inline and block elements,
 *   comments, hidden elements, a `<head>`, and `<svg>`/`<math>` with foreign children (a self-closed
 *   `title`, `style` or `script` among them), integration points (`desc`, `foreignObject`, `mi`,
 *   `mtext`), integration points' end tags that are not the open one's, and breakouts. With every element closed and
 *   well-formed attributes, the words must be the same; with elements left open, `<h1>` in `<h1>`
 *   or `<li>` in `<li>`, and attribute soup, their characters must (a stray end tag is a line
 *   break here and nothing in a browser, so it can split a word in two). Where soup swallows an
 *   `<svg` and leaves an HTML element of a foreign name (`<mi>`), this may show a later drawing's
 *   own text too (see `openTags.ts`), so there it only must not lose any;
 * - that no word a browser shows is lost, over tags opened and closed in any order, tables among
 *   them.
 *
 * What it leaves out, and why:
 *
 * - tables, but for the last (a browser moves stray text out of a table, "foster parenting"),
 *   `select`, and the elements a browser reads as raw text that this does not (`textarea`, `xmp`, `iframe`,
 *   `noembed`, `noframes`, `plaintext`);
 * - quote depth: only the words are compared, never their `> ` marks (depth follows quote tags,
 *   not the open-element stack, so malformed nesting can differ);
 * - an `<svg>`/`<math>` closed by `/` after an unquoted value (`width=16/`), which this reads as
 *   closed and a browser as open, on purpose, toward showing words; `<font>` as a breakout;
 *   `annotation-xml` without an HTML `encoding`;
 * - inside foreign content: `<svg><style>`, `<svg><script>` and `<svg><title>`, which a browser
 *   reads as foreign and a breakout in them ends, and which are raw text here;
 * - an `</svg>` or `</math>`, or an integration point's own end tag (`</desc>`), while HTML inside
 *   that integration point is still open, which a browser ignores (so it hides what follows) and
 *   this does not; and an HTML element of a foreign name inside one (`<math><mi><desc/></mi><p>`,
 *   where a browser's `<desc/>` is an open HTML element, so the `</mi>` is ignored too);
 * - a `<script>` holding `<!--` (a browser's escaped script states), and a `<noscript>` holding
 *   tags (a browser with scripting on reads it as raw text);
 * - character references inside attribute values, and named references outside the set
 *   `decodeEntities` knows.
 */

const lower = (s: string) => s.replace(/[A-Z]+/g, (r) => r.toLowerCase());

/** What parse5's tokenizer reads of the first start tag in `html`, in `scanTag`'s terms. */
function browserTag(html: string): ScannedTag {
  let first: Token.TagToken | null = null;
  const ignore = () => undefined;
  const tokenizer = new Tokenizer(
    { sourceCodeLocationInfo: true },
    {
      onComment: ignore,
      onDoctype: ignore,
      onEndTag: ignore,
      onEof: ignore,
      onCharacter: ignore,
      onNullCharacter: ignore,
      onWhitespaceCharacter: ignore,
      onStartTag: (tag) => {
        first ??= tag;
      },
    },
  );
  tokenizer.write(html, true);
  const tag = first as Token.TagToken | null;
  const value = (name: string) => {
    const attr = tag?.attrs.find((a) => a.name === name);
    return attr === undefined ? null : lower(attr.value);
  };
  return {
    end: tag?.location ? tag.location.endOffset - 1 : -1,
    classValue: value('class'),
    typeValue: value('type'),
    styleValue: value('style'),
  };
}

/** Attribute soup with no `&` (references in values are a known difference) and no CR or FF. */
const soup = fc
  .array(
    fc.constantFrom(
      ' ',
      '\t',
      '\n',
      '=',
      '"',
      "'",
      '/',
      '>',
      '<',
      '\0',
      '\x0b',
      ' ',
      'a',
      'cl',
      'ass',
      'class',
      'CLASS',
      'type',
      'Style',
      'yahoo_quoted',
      'cite',
      'border:none',
      'a=b="',
    ),
    { maxLength: 16 },
  )
  .map((parts) => parts.join(''));

describe('scanTag reads a tag as parse5’s tokenizer does', () => {
  it('its end, and its first class, type and style, over attribute soup', () => {
    fc.assert(
      fc.property(soup, fc.constantFrom('', 'Z', '>after'), (attrs, tail) => {
        const html = `<div ${attrs}${tail}`;
        const mine = scanTag(lower(html), 4);
        const browser = browserTag(html);
        // A tag the input ends inside is no tag at all to a browser: only where it ends is compared.
        if (browser.end < 0) {
          expect(mine.end).toBe(-1);
          return;
        }
        const nul = (v: string | null) => v?.replaceAll('\0', '�') ?? null;
        expect({
          end: mine.end,
          classValue: nul(mine.classValue),
          typeValue: nul(mine.typeValue),
          styleValue: nul(mine.styleValue),
        }).toEqual(browser);
      }),
      { numRuns: 5_000 },
    );
  });
});

const HTML_NS = 'http://www.w3.org/1999/xhtml';

/** The elements whose content a reader never sees. */
const UNSEEN = new Set(['head', 'script', 'style', 'title', 'template', 'noscript']);

/** The elements that start a line, so their words never run into their neighbors'. */
const BLOCKS = new Set([
  'p',
  'div',
  'blockquote',
  'pre',
  'li',
  'ul',
  'h1',
  'h2',
  'section',
  'body',
  'br',
]);

/** The words a browser would show for `html`: parse5's tree, unseen and foreign subtrees left out. */
function browserWords(html: string): string[] {
  const out: string[] = [];
  const walk = (node: DefaultTreeAdapterTypes.Node) => {
    if (node.nodeName === '#text') {
      out.push((node as DefaultTreeAdapterTypes.TextNode).value);
      return;
    }
    if (!('childNodes' in node)) return;
    if ('tagName' in node) {
      const element = node as DefaultTreeAdapterTypes.Element;
      if (element.namespaceURI !== HTML_NS || UNSEEN.has(element.tagName)) return;
    }
    const block = 'tagName' in node && BLOCKS.has(node.tagName);
    if (block) out.push(' ');
    for (const child of node.childNodes) walk(child);
    if (block) out.push(' ');
  };
  walk(parse(html));
  return words(out.join(''));
}

/**
 * A text's words, with what the two never agree on by design taken out: `>` (a quote mark here, a
 * character there), and control characters other than tab and LF (removed here, kept there).
 */
const words = (text: string) =>
  text
    .replace(/[^\P{Cc}\t\n]/gu, '')
    .replaceAll('>', ' ')
    .split(/[\s ]+/u)
    .filter((w) => w !== '');

const word = fc.string({ unit: fc.constantFrom(...'abcxyz'), minLength: 1, maxLength: 5 });
const text = fc
  .array(fc.oneof(word, fc.constantFrom(' ', ' ', '&amp;', '&lt;', '&quot;', '&#60;', '&nbsp;')), {
    minLength: 1,
    maxLength: 6,
  })
  .map((parts) => parts.join(''));

const wellFormed = fc.constantFrom(
  '',
  ' class="x"',
  ' style="border:none"',
  ' type=cite',
  ' title="a > b"',
  ' id=q',
);
/**
 * Attributes, well formed or soup: both parsers end a tag at the same place (tested above), but
 * soup can swallow a start tag into a value and leave its end tag stray.
 */
const anyAttrs = fc.oneof(
  wellFormed,
  soup.map((s) => ` ${s}`),
);

const inline = fc.constantFrom('span', 'b', 'i', 'a', 'u', 'em');
/** Blocks that a browser never closes on its own when they nest in each other. */
const nesting = fc.constantFrom('p', 'div', 'blockquote', 'pre', 'section');
/** And blocks that it does: an `<h1>` in an `<h1>`, an `<li>` in an `<li>`. */
const block = fc.oneof(nesting, fc.constantFrom('li', 'h1', 'h2'));

/** Content no browser shows, and that this hides too. */
const unseen = fc.oneof(
  fc
    .tuple(fc.constantFrom('script', 'style', 'title'), text)
    .map(([name, t]) => `<${name}>${t.replaceAll('<', '')}</${name}>`),
  text.map((t) => `<noscript>${t.replaceAll('<', '')}</noscript>`),
  text.map((t) => `<template>${t}<b>${t}</b></template>`),
  text.map((t) => `<!--${t.replaceAll('-', '')}-->`),
);

/**
 * An `<svg>` or `<math>` holding foreign elements (a self-closed `title`, `style` or `script`
 * among them), maybe an integration point, maybe an integration point's end tag that is not its
 * own, maybe a breakout. In an integration point the HTML inside is closed before it is (see the
 * file's top).
 */
const foreign = fc
  .tuple(
    fc.constantFrom('svg', 'math'),
    fc.constantFrom('', ' width="16"', ' viewBox="0 0 1 1" /'),
    text,
    fc.constantFrom(
      '',
      'g',
      'text',
      'desc',
      'mi',
      'mtext',
      'foreignObject',
      'path/',
      'title/',
      'style/',
      'script/',
    ),
    fc.constantFrom('', '</desc>', '</foreignObject>', '</mi>', '</mo>', '</mtext>', '</ms>'),
    fc.constantFrom('', 'div', 'p', 'b', 'br', 'span', 'blockquote', 'ul'),
    fc.boolean(),
  )
  .map(([name, a, t, picked, strayEnd, breakout, close]) => {
    // After `<svg/>` a `<title/>` is HTML's, raw text that would swallow the nodes after it.
    const inner = a.endsWith('/') && /^(title|style|script)\//.test(picked) ? '' : picked;
    // Only an end tag that is not the open element's own (that one closes it, tested on its own),
    // and only in an svg or math still open: after `<svg/>` the inner element is HTML, where a stray
    // end tag is a line break here and nothing in a browser.
    const own = strayEnd.toLowerCase() === `</${inner.toLowerCase()}>`;
    const stray = own || a.endsWith('/') ? '' : strayEnd;
    const open = inner === '' ? '' : `<${inner}>${stray}`;
    const tag = breakout === '' ? '' : `<${breakout}>`;
    // After `<svg/>` the inner element is HTML, and closed with what it holds, so no later end tag
    // can name it.
    const htmlInner = a.endsWith('/') && inner !== '' && !inner.endsWith('/');
    const integration = !htmlInner && ['desc', 'foreignObject', 'mi', 'mtext'].includes(inner);
    const closeBreakout =
      (integration || htmlInner) && breakout !== '' && breakout !== 'br' ? `</${breakout}>` : '';
    const closeInner = htmlInner || (integration && closeBreakout !== '') ? `</${inner}>` : '';
    const content = `${tag}${t}${closeBreakout}${closeInner}`;
    // Left open only once a breakout has ended it.
    const ended = breakout !== '' && !integration;
    return `<${name}${a}>${open}${t}${content}${close || !ended ? `</${name}>` : ''}`;
  });

/**
 * A small document of the kinds the rules claim to read as a browser does (see the file's top):
 * with any of `blocks`, each element closed when `closed` (and its attributes well formed), or
 * else at random.
 */
const documents = (blocks: fc.Arbitrary<string>, closed: boolean) =>
  fc.letrec<{ doc: string; node: string }>((tie) => ({
    doc: fc
      .tuple(
        fc.constantFrom('', '<head><title>t</title><style>s</style><meta charset="utf-8"></head>'),
        fc.array(tie('node'), { maxLength: 6 }),
      )
      .map(([head, nodes]) => `${head}${nodes.join('')}`),
    node: fc.oneof(
      { depthSize: 'small', withCrossShrink: true },
      text,
      unseen,
      foreign,
      fc.constant('<br>'),
      fc
        .tuple(
          fc.oneof(inline, blocks),
          closed ? wellFormed : anyAttrs,
          fc.array(tie('node'), { maxLength: 3 }),
          closed ? fc.constant(true) : fc.boolean(),
        )
        .map(
          ([name, a, children, close]) =>
            `<${name}${a}>${children.join('')}${close ? `</${name}>` : ''}`,
        ),
    ),
  })).doc;

const POINT_TAG = /^<(desc|foreignObject|mi|mtext)>$/;

/**
 * Tags opened and closed in any order at all, tables included, with a drawing in most: numbered
 * words, so a lost one can be named. Tables or integration points, not both: a table straight in
 * another's drawing is a known limit, and the rest of those have their own cases below.
 */
const misnested = fc
  .array(
    fc.oneof(
      ...['<', '</'].map((open) =>
        fc
          .constantFrom(
            ...'a b nobr div p span h1 h2 ul li dd section button form dialog'.split(' '),
            ...'table tr td svg math g desc foreignObject mi mtext template'.split(' '),
          )
          .map((name) => `${open}${name}>`),
      ),
      fc.constantFrom(
        ...['<svg>', '<svg>', '<svg/>', '<path/>', '<title/>', '<style/>', '<br>', '</body>'],
      ),
      fc.constant('word'),
    ),
    { maxLength: 14 },
  )
  .filter((parts) => !parts.includes('<table>') || !parts.some((part) => POINT_TAG.test(part)))
  // In HTML a `<title/>` or `<style/>` takes in the rest, as it does in a browser.
  .map((parts) => parts.map((part, k) => (part === 'word' ? `,${k},` : part)).join(''));

/** Whether a browser's tree for `html` holds an HTML element named as an integration point is. */
function hasHtmlOfForeignName(html: string): boolean {
  const names = ['desc', 'foreignobject', 'mi', 'mtext'];
  const found = (node: DefaultTreeAdapterTypes.Node): boolean =>
    ('tagName' in node && node.namespaceURI === HTML_NS && names.includes(node.tagName)) ||
    ('childNodes' in node && node.childNodes.some(found));
  return found(parse(html));
}

/** Whether `part`'s characters are all in `whole`, in order. */
function holdsInOrder(whole: string, part: string): boolean {
  let at = 0;
  for (const c of whole) if (c === part[at]) at++;
  return at === part.length;
}

describe('emailText shows the words a browser shows', () => {
  it('on small documents of text, blocks, hidden content, svg and math, and attribute soup', () => {
    fc.assert(
      fc.property(documents(nesting, true), (html) => {
        expect(words(emailText(html))).toEqual(browserWords(html));
      }),
      { numRuns: 2_000 },
    );
  });

  it('every character of them, when tags are left open or nest as a browser won’t keep them', () => {
    // A stray end tag (`</h1>` with none open) is a line break here and nothing in a browser, so
    // only the words' characters are compared, not where one word ends.
    const joined = (w: string[]) => w.join('');
    fc.assert(
      fc.property(documents(block, false), (html) => {
        const mine = joined(words(emailText(html)));
        const browsers = joined(browserWords(html));
        if (hasHtmlOfForeignName(html)) expect(holdsInOrder(mine, browsers)).toBe(true);
        else expect(mine).toBe(browsers);
      }),
      { numRuns: 2_000 },
    );
  });

  it('none of them lost, however tags are misnested around an open svg or math', () => {
    const numbers = (w: string[]) => w.join('').match(/\d+/g) ?? [];
    fc.assert(
      fc.property(misnested, (html) => {
        const mine = new Set(numbers(words(emailText(html))));
        expect(numbers(browserWords(html)).filter((n) => !mine.has(n))).toEqual([]);
      }),
      { numRuns: 5_000 },
    );
  });

  it('on an svg or math left open when an element around it closes', () => {
    for (const html of [
      // Seed -686756369, path 191:0:4:2:3:2:6:3:13:11:10:13:12:12:13:13:14:17:16:18:18: the quote
      // takes in the `<svg`, so the `<mtext>` is an HTML element, and its end tag ends the `<math>`.
      '<span ><span class="><svg width="16"><mtext>aa</svg><math><foreignObject></mtext>aa</math>',
      '<mtext><math><g></mtext>after</math>',
      '<div><svg><path></div>after',
      '<table><tr><td><svg></td><td>after</td></tr></table>',
      '<table><td><svg></tr></table>after',
      '<a><svg></a>after',
      '<h1><svg></h2>after',
      '<p><b></p><svg></b>after',
      '<b><p><svg></b>after',
      '<svg><math></svg>after',
      '<li =="><svg width="16"><mtext>  </svg><svg><script/></mtext>aa</svg>after',
      '<a><table><tr><td><svg></a><title/><path/></svg>after</td></tr></table>',
      '<form><svg></form><title/></svg>after',
      '<div><table><tr><td><svg></div><noscript><p>after',
      '<div><table><tr><td><svg></div><template></svg>after',
      '<div><table><tr><td><svg></div><template><mi><div>after',
      '<form><svg></form><math></svg>after',
      '<svg><g><foreignObject>hidden</g><p>after',
      '<math><mrow><mi>x</mrow><div>after',
      '<svg><foreignObject><table><tr><td><svg><foreignObject></table></foreignObject></svg>after',
      '<math><mi><div></math><svg></div></math>after',
      '<table><tr><td></table><svg><desc><td><math></svg>after',
      '<table><tr><td><svg><desc>hidden<col>after',
      '<noscript><svg><desc></noscript>after',
      '<table><svg><desc><b></table><svg></b>after',
      '<tr><math></tr><svg></math>after',
      '<div><table><td><math></div><svg></math>after',
      '<svg><template></svg>after',
      '<template><svg></template>after',
      '<template><td><svg></template>after',
      '<h1><td><svg></h1>after',
      '<math><mi><math><br></math></mi></math>after',
      // And those that do not end it: the drawing's own, and ones with no element to reach.
      '<a><svg><a>x</a>hidden</svg></a>after',
      '<div><svg><desc></div>hidden</desc></svg>after',
      '<body><svg></body>hidden</svg>after',
      '<svg></div>hidden</svg>after',
      '<table><tr><td><svg><desc>hidden</td><td>after</td></tr></table>',
      '<table><tr><td><svg><desc>hidden<td>after</table>',
      '<table><tr><td><svg><desc><table><td>hidden</table></desc></svg></table>after',
      '<svg><g><foreignObject><svg><g></g></svg>hidden</foreignObject></g></svg>after',
      '<svg><a><foreignObject><a>x</a><div>hidden</div></foreignObject></a></svg>after',
      '<template><svg><template></template></svg>hidden</template>after',
      '<svg><foreignObject><svg><title/><path/></svg></foreignObject></svg>after',
      '<table><tr><td><svg><style>.a{}</td></tr></table>after',
      '<svg><style>.a{}<style>.b{}<div>after',
      '<noscript><table><tr><td><svg></noscript>after',
      '<p>Hi <button><div>Go<svg><path></button> after</p>',
      '<form><div>Hi</form><svg><path></div>after',
      '<b>x<table><tr><td>y</b></td></tr></table><svg><path></b>after',
      '<li><ul></li><svg></ul>after',
      '<dialog><div><svg></dialog>after',
      '<span><li>a<li>b</li><svg></span>after',
      '<a>x<a>y</a><span></a><svg></span>after',
    ]) {
      // A cell breaks a line here, and the tree's words run on, so only characters are compared.
      const mine = words(emailText(html)).join('');
      expect(mine, html).toBe(browserWords(html).join(''));
      expect(mine, html).toMatch(/(after|aaaa)$/);
    }
  });

  it('and the drawing’s own too, where an end tag names a misnested element around it', () => {
    // A browser ignores this `</div>`, stopped at the cell. Showing more is the way to be wrong.
    const html = '<div><table><tr><td><svg></div>label</svg>after';
    expect(browserWords(html)).toEqual(['after']);
    expect(words(emailText(html)).join('')).toBe('labelafter');
  });

  it('and never a script, a style or a template left open after a drawing ended by a guess', () => {
    for (const html of [
      '<div><span><svg></div>before<script>alert(1)',
      '<div><span><svg></div>before<style>.a{}',
      '<div><span><svg></div>before<template>t',
      '<div><span><svg></div>before<noscript>n',
      '<div><span><svg></div>before<template>t</template>',
    ]) {
      const mine = words(emailText(html)).join('');
      expect(mine.startsWith('before'), html).toBe(true);
      expect(mine, html).not.toMatch(/alert|\.a|t|n/);
    }
  });

  it('on the review’s cases', () => {
    for (const html of [
      '<div a=b=" > " class=yahoo_quoted>hello</div>',
      '<div>Hi</div><svg width="16" height="16"/><div>The ice by the launch is cracked.</div>',
      '<svg><div>words</div>',
      '<math><mi><div>hidden</div></mi></math>after',
      '<blockquote style="margin:0 0 0 40px;border:none;padding:0px">mine</blockquote>',
    ]) {
      expect(words(emailText(html))).toEqual(browserWords(html));
    }
  });
});
