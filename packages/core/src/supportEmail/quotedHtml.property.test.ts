import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { emailText, MAX_QUOTE_DEPTH } from './emailText';
import { splitQuoted } from './quoted';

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
  | { kind: 'quote' | 'wrapper' | 'div' | 'p' | 'li' | 'span'; children: Node[] };

const CONTAINERS = ['quote', 'wrapper', 'div', 'p', 'li', 'span'] as const;

/** Text runs, line breaks, quotes, known wrappers and ordinary blocks, nested. */
const { tree } = fc.letrec<{ tree: Node[]; node: Node }>((tie) => ({
  tree: fc.array(tie('node'), { maxLength: 6 }),
  node: fc.oneof(
    { depthSize: 'small', withCrossShrink: true },
    run.map((text): Node => ({ kind: 'text', text })),
    fc.constant<Node>({ kind: 'br' }),
    fc
      .tuple(fc.constantFrom(...CONTAINERS), tie('tree'))
      .map(([kind, children]): Node => ({ kind, children: children as Node[] })),
  ),
}));

/** The HTML for a tree; `quote` as `blockquoteAs` and `wrapper` with `wrapperClass`. */
function serialize(
  nodes: Node[],
  blockquoteAs = 'blockquote',
  wrapperClass = 'yahoo_quoted',
): string {
  return nodes
    .map((n) => {
      if (n.kind === 'text') return n.text;
      if (n.kind === 'br') return '<br>';
      const inner = serialize(n.children, blockquoteAs, wrapperClass);
      if (n.kind === 'quote') return `<${blockquoteAs}>${inner}</${blockquoteAs}>`;
      if (n.kind === 'wrapper') return `<div class="${wrapperClass}">${inner}</div>`;
      return `<${n.kind}>${inner}</${n.kind}>`;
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
const email = fc.tuple(tree, fc.boolean()).map(([nodes, unclosed]) => {
  const html = serialize(nodes);
  return { nodes, html: unclosed ? html.replace(/(<\/[a-z]+>)+$/, '') : html };
});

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
        const plain = serialize(nodes, 'figure', 'plain');
        const unquoted = html === serialize(nodes) ? plain : plain.replace(/(<\/[a-z]+>)+$/, '');
        expect(unmarked(emailText(html))).toBe(emailText(unquoted));
      }),
      { numRuns: 3_000 },
    );
  });

  it('drops no text run, gives no line more than the cap, and is linear in size', () => {
    fc.assert(
      fc.property(email, ({ nodes, html }) => {
        const out = emailText(html);
        for (const r of runs(nodes)) expect(out).toContain(r.text);
        for (const line of out.split('\n')) {
          const marks = /^(?:> ?)*/.exec(line)?.[0] ?? '';
          expect(marks.replaceAll(' ', '').length).toBeLessThanOrEqual(MAX_QUOTE_DEPTH);
        }
        expect(unmarked(out).length).toBeLessThanOrEqual(html.length);
      }),
      { numRuns: 3_000 },
    );
  });
});

describe('the quote split on an HTML body', () => {
  it('loses nothing, and never folds a word no quote holds', () => {
    fc.assert(
      fc.property(email, ({ nodes, html }) => {
        const body = emailText(html);
        const { fresh, quoted } = splitQuoted(body);
        expect(fresh + quoted).toBe(body);
        if (quoted !== '') expect(fresh.trim()).not.toBe('');
        for (const r of runs(nodes)) if (!r.inQuote) expect(fresh).toContain(r.text);
      }),
      { numRuns: 3_000 },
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
          const body = emailText(`${mine.map((m) => `<div>${m}</div>`).join('')}${quote}`);
          const { fresh, quoted } = splitQuoted(body);
          expect(fresh.trim()).toBe(mine.join('\n'));
          expect(quoted).toBe(old.map((o) => `> ${o}`).join('\n'));
        },
      ),
      { numRuns: 1_000 },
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
      const out = emailText(input);
      expect(unmarked(out).length).toBeLessThanOrEqual(input.length);
      expect(performance.now() - started).toBeLessThan(5_000);
    });
  }
});
