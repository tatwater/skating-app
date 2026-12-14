import { createContext, Script } from 'node:vm';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { emailText, MAX_QUOTE_DEPTH } from './emailText';
import { splitQuoted } from './quoted';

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

/**
 * A run of words: single-spaced, and none of the characters a quote marker is made of (`>`, `:`,
 * `-`, `_`, a capital `O`), so a run can never itself read as a marker, and any `>` in the text
 * is one `emailText` added.
 */
const run = fc
  .array(fc.string({ unit: fc.constantFrom(...'abcxyz.,!?'), minLength: 1, maxLength: 6 }), {
    minLength: 1,
    maxLength: 4,
  })
  .map((words) => words.join(' '));

type Node =
  | { kind: 'text'; text: string }
  | { kind: 'br' }
  | { kind: 'quote' | 'wrapper' | 'div' | 'p' | 'li' | 'span'; attrs: string; children: Node[] };

const CONTAINERS = ['quote', 'wrapper', 'div', 'p', 'li', 'span'] as const;

/**
 * Attributes HTML reads as written, in every form the class reading branches on — quoted either
 * way, unquoted, spaced around `=`, valueless, capitalized, after a `/` — whose values hold what a
 * looser reading trips on (`>`, `=`, `/`, the other quote, `class=yahoo_quoted` itself). None is
 * named `class`, so a container is a wrapper exactly when the tree says so.
 */
const wellFormedAttrs = fc
  .array(
    fc.constantFrom(
      ' title="a > b"',
      ' title=\'x="y" class=yahoo_quoted\'',
      ' data-x=1',
      ' ID = "q"',
      ' hidden',
      ' /',
      ' dir=ltr',
      ' style="a:b;c=d/"',
      " alt='>'",
    ),
    { maxLength: 3 },
  )
  .map((parts) => parts.join(''));

/**
 * Attributes as anyone may write them: the fragments a quote-pairing reading and HTML's own
 * disagree on (`a=b="`, `="x>"`, a stray quote, a `>` in quotes or out), runs of `=` and `/`, NUL
 * and other controls, and `class` with and without the Yahoo value — so a tag may end early, late,
 * or take the rest of the email, and any container may become a wrapper.
 */
const attributeSoup = fc
  .array(
    fc.constantFrom(
      ' ',
      '\t',
      '\n',
      'a',
      'class',
      'class=yahoo_quoted',
      'yahoo_quoted',
      '=',
      '==',
      '"',
      "'",
      '>',
      '<',
      '/',
      '\0',
      '\x01',
      'a=b="',
      "a=b='",
      '" > "',
      '="x>"',
    ),
    { maxLength: 10 },
  )
  .map((parts) => ` ${parts.join('')}`);

/** Text runs, line breaks, quotes, known wrappers and ordinary blocks, nested, with `attrs` on each. */
const treeOf = (attrs: fc.Arbitrary<string>) =>
  fc.letrec<{ tree: Node[]; node: Node }>((tie) => ({
    tree: fc.array(tie('node'), { maxLength: 6 }),
    node: fc.oneof(
      { depthSize: 'small', withCrossShrink: true },
      run.map((text): Node => ({ kind: 'text', text })),
      fc.constant<Node>({ kind: 'br' }),
      fc
        .tuple(fc.constantFrom(...CONTAINERS), attrs, tie('tree'))
        .map(([kind, a, children]): Node => ({ kind, attrs: a, children: children as Node[] })),
    ),
  })).tree;

/** The HTML for a tree; `quote` as `blockquoteAs`, and `wrapper` as `wrapperAs` with `wrapperClass`. */
function serialize(
  nodes: Node[],
  blockquoteAs = 'blockquote',
  wrapperClass = 'yahoo_quoted',
  wrapperAs = 'div',
): string {
  return nodes
    .map((n) => {
      if (n.kind === 'text') return n.text;
      if (n.kind === 'br') return '<br>';
      const inner = serialize(n.children, blockquoteAs, wrapperClass, wrapperAs);
      const a = n.attrs;
      if (n.kind === 'quote') return `<${blockquoteAs}${a}>${inner}</${blockquoteAs}>`;
      if (n.kind === 'wrapper') {
        return `<${wrapperAs}${a} class="${wrapperClass}">${inner}</${wrapperAs}>`;
      }
      return `<${n.kind}${a}>${inner}</${n.kind}>`;
    })
    .join('');
}

/** Every text run, and whether a quote or a wrapper holds it. */
function runs(nodes: Node[], inQuote = false): { text: string; inQuote: boolean }[] {
  return nodes.flatMap((n) => {
    if (n.kind === 'text') return [{ text: n.text, inQuote }];
    if (n.kind === 'br') return [];
    return runs(n.children, inQuote || n.kind === 'quote' || n.kind === 'wrapper');
  });
}

/** A tree's HTML, sometimes with its closing tags at the end left off (an unclosed quote). */
const emailOf = (attrs: fc.Arbitrary<string>) =>
  fc.tuple(treeOf(attrs), fc.boolean()).map(([nodes, unclosed]) => {
    const html = serialize(nodes);
    return { nodes, html: unclosed ? html.replace(/(<\/[a-z]+>)+$/, '') : html };
  });

/** An email whose every tag reads as written: its text runs are all shown. */
const email = emailOf(wellFormedAttrs);

/** An email with attribute soup in its tags (or none), so runs may be swallowed or newly quoted. */
const soupEmail = emailOf(fc.oneof(wellFormedAttrs, attributeSoup));

/**
 * The same email with every quote a `<figure>`, and every wrapper a plain div — or, `sameText`, a
 * `<section>` of the same class, which reads as a wrapper does but is no div, for when soup may show
 * a tag's attributes as text.
 */
const unquotedOf = (nodes: Node[], html: string, sameText = false) => {
  const plain = sameText
    ? serialize(nodes, 'figure', 'yahoo_quoted', 'section')
    : serialize(nodes, 'figure', 'plain');
  return html === serialize(nodes) ? plain : plain.replace(/(<\/[a-z]+>)+$/, '');
};

/** A line with its quote marks taken off. */
const unmarked = (text: string) =>
  text
    .split('\n')
    .map((line) => line.replace(/^(?:> ?)+/, ''))
    .join('\n');

describe('emailText marks quotes and only marks them', () => {
  it('is, without its marks, the text of the same HTML with no quote in it', () => {
    fc.assert(
      fc.property(email, ({ nodes, html }) => {
        // `<figure>` breaks lines as `<blockquote>` does, and a plain div as a wrapper does.
        expect(unmarked(boundedText(html))).toBe(boundedText(unquotedOf(nodes, html)));
      }),
      { numRuns: 3_000, ...TIME_LIMIT },
    );
  });

  it('and so, with soup in its tags, wherever the soup ends them', () => {
    fc.assert(
      fc.property(soupEmail, ({ nodes, html }) => {
        // Soup is the same in both, so it may make the same div a wrapper in both: unmark both.
        const unquoted = unquotedOf(nodes, html, true);
        expect(unmarked(boundedText(html))).toBe(unmarked(boundedText(unquoted)));
      }),
      { numRuns: 3_000, ...TIME_LIMIT },
    );
  });

  /** Holds no line more than the cap of marks, and no more text than the HTML. */
  const capped = (out: string, html: string) => {
    for (const line of out.split('\n')) {
      const marks = /^(?:> ?)*/.exec(line)?.[0] ?? '';
      expect(marks.replaceAll(' ', '').length).toBeLessThanOrEqual(MAX_QUOTE_DEPTH);
    }
    expect(unmarked(out).length).toBeLessThanOrEqual(html.length);
  };

  it('drops no text run, gives no line more than the cap, and is linear in size', () => {
    fc.assert(
      fc.property(email, ({ nodes, html }) => {
        const out = boundedText(html);
        for (const r of runs(nodes)) expect(out).toContain(r.text);
        capped(out, html);
      }),
      { numRuns: 3_000, ...TIME_LIMIT },
    );
  });

  it('ends, within the cap and the size, with soup in its tags', () => {
    fc.assert(
      fc.property(soupEmail, ({ html }) => {
        // A `>` in soup may be shown at a line's start, where it reads as a mark, so only the
        // size is held here; the cap on marks is held above, where every tag reads as written.
        const out = boundedText(html);
        expect(unmarked(out).length).toBeLessThanOrEqual(html.length);
      }),
      { numRuns: 3_000, ...TIME_LIMIT },
    );
  });
});

describe('the quote split on an HTML body', () => {
  it('loses nothing, and never folds a word no quote holds', () => {
    fc.assert(
      fc.property(email, ({ nodes, html }) => {
        const body = boundedText(html);
        const { fresh, quoted } = splitQuoted(body);
        expect(fresh + quoted).toBe(body);
        if (quoted !== '') expect(fresh.trim()).not.toBe('');
        for (const r of runs(nodes)) if (!r.inQuote) expect(fresh).toContain(r.text);
      }),
      { numRuns: 3_000, ...TIME_LIMIT },
    );
  });

  it('folds a quote of three lines or more under new words', () => {
    fc.assert(
      fc.property(
        fc.array(run, { minLength: 1, maxLength: 3 }),
        fc.array(run, { minLength: 3, maxLength: 6 }),
        fc.constantFrom('blockquote', 'wrapper'),
        (mine, old, how) => {
          const inner = old.join('<br>');
          const quote =
            how === 'blockquote'
              ? `<blockquote>${inner}</blockquote>`
              : `<div class="yahoo_quoted">${inner}</div>`;
          const body = boundedText(`${mine.map((m) => `<div>${m}</div>`).join('')}${quote}`);
          const { fresh, quoted } = splitQuoted(body);
          expect(fresh.trim()).toBe(mine.join('\n'));
          expect(quoted).toBe(old.map((o) => `> ${o}`).join('\n'));
        },
      ),
      { numRuns: 1_000, ...TIME_LIMIT },
    );
  });
});

describe('emailText stays linear on hostile quotes', () => {
  const MB = 1_000_000;
  const cases: Record<string, string> = {
    'nested quotes, words at every level': '<blockquote>a<br>'.repeat(MB / 17),
    'a million blockquote tags': '<blockquote>'.repeat(MB),
    'a million closing blockquote tags': '</blockquote>'.repeat(MB),
    'quoted lines in a pre at the deepest prefix': `${'<blockquote>'.repeat(MAX_QUOTE_DEPTH)}<pre>${'a\n'.repeat(MB / 2)}`,
    'quoted blank lines': `<blockquote>a${'<br>'.repeat(MB / 4)}b`,
    'wrapper divs, nested': '<div class="yahoo_quoted">a'.repeat(MB / 27),
    'closing divs': '</div>'.repeat(MB / 6),
    'a long class attribute': `<div class="${'x '.repeat(MB / 2)}">a`,
    'many attributes': `<div ${'a=b '.repeat(MB / 4)}>a`,
    'many quoted attributes': `<div ${'a="b" '.repeat(MB / 6)}>a`,
  };

  for (const [what, input] of Object.entries(cases)) {
    it(what, () => {
      const started = performance.now();
      const out = boundedText(input, 5_000);
      expect(unmarked(out).length).toBeLessThanOrEqual(input.length);
      expect(performance.now() - started).toBeLessThan(5_000);
    });
  }
});
