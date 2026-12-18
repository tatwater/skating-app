/**
 * **The small markdown the legal documents are written in, read into blocks** (B07 §7.1). The web
 * draws `/privacy` from `PRIVACY.md` itself, so the page and the file can never say different
 * things and the hash a terms record pins stays the hash of what people read. This is the reader:
 * pure, with no HTML in or out, so a screen draws the blocks with its own elements and nothing in
 * the file can reach the page as markup.
 *
 * It reads exactly what the notice uses and **refuses everything else, loudly**: headings `#` to
 * `####`, paragraphs (a single line break is a space, as on GitHub), one level of `-` or `*` list
 * with continuation lines, and inline `**strong**`, `*emphasis*`, `` `code` `` and `[links](…)`. A
 * table, a numbered or nested list, a quote, a rule or raw HTML throws with its line number, so an
 * edit to the notice that reaches for one fails `packages/guards` instead of drawing wrong.
 */

export type MarkdownInline =
  | { kind: 'text'; text: string }
  | { kind: 'strong'; children: MarkdownInline[] }
  | { kind: 'em'; children: MarkdownInline[] }
  | { kind: 'code'; text: string }
  | { kind: 'link'; href: string; children: MarkdownInline[] };

export type MarkdownBlock =
  | { kind: 'heading'; level: 1 | 2 | 3 | 4; id: string; inline: MarkdownInline[] }
  | { kind: 'paragraph'; inline: MarkdownInline[] }
  | { kind: 'list'; items: MarkdownInline[][] };

const HEADING = /^(#{1,4}) (.+)$/;
const LIST_ITEM = /^[-*] (.*)$/;
/** Lines this reader will not guess at: tables, numbered lists, quotes, rules, HTML, deep headings. */
const REFUSED: ReadonlyArray<[RegExp, string]> = [
  [/^\s*\|/, 'a table'],
  [/^\s*\d+[.)] /, 'a numbered list'],
  [/^\s*>/, 'a quote'],
  [/^\s*(?:---+|\*\*\*+|___+)\s*$/, 'a rule'],
  [/^\s*</, 'raw HTML'],
  [/^#{5,} /, 'a heading deeper than ####'],
  [/^\s+[-*] /, 'a nested list'],
  [/^```/, 'a code block'],
];

/**
 * GitHub's anchor for a heading: lowercased, everything but letters, digits, underscores, spaces and
 * hyphens dropped, spaces to hyphens. `## The record of what you agreed to` →
 * `the-record-of-what-you-agreed-to`, which is what the notice's own `(#…)` links name. GitHub
 * numbers a repeated heading's anchor (`-1`, `-2`); this reader refuses a repeat instead
 * ({@link parseMarkdown}), so an anchor never lands on a different heading here than on GitHub.
 */
export function markdownSlug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_ -]/gu, '')
    .replace(/ /g, '-');
}

/** The words of a run of inline marks, without the marks. */
export function inlineText(inline: readonly MarkdownInline[]): string {
  return inline
    .map((part) => ('children' in part ? inlineText(part.children) : part.text))
    .join('');
}

/** Every word a reader sees, block by block, one block to a line. */
export function markdownPlainText(blocks: readonly MarkdownBlock[]): string {
  return blocks
    .map((block) =>
      block.kind === 'list' ? block.items.map(inlineText).join('\n') : inlineText(block.inline),
    )
    .join('\n');
}

/** Reads `source` into blocks; throws on anything it doesn't read (see the file's note). */
export function parseMarkdown(source: string): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = [];
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  let paragraph: string[] | null = null;
  let items: string[][] | null = null;
  const anchors = new Set<string>();

  const flush = () => {
    if (paragraph) blocks.push({ kind: 'paragraph', inline: parseInline(paragraph.join(' ')) });
    if (items) {
      blocks.push({ kind: 'list', items: items.map((lines) => parseInline(lines.join(' '))) });
    }
    paragraph = null;
    items = null;
  };

  lines.forEach((raw, index) => {
    const line = raw.trimEnd();
    if (line.trim() === '') {
      flush();
      return;
    }
    for (const [pattern, what] of REFUSED) {
      if (pattern.test(line)) {
        throw new Error(`markdown: line ${index + 1} is ${what}, which this reader doesn't draw`);
      }
    }
    const heading = HEADING.exec(line);
    if (heading) {
      flush();
      const inline = parseInline((heading[2] as string).trim());
      const id = markdownSlug(inlineText(inline));
      if (anchors.has(id)) {
        throw new Error(
          `markdown: line ${index + 1} repeats the heading anchor #${id}, which this reader refuses`,
        );
      }
      anchors.add(id);
      blocks.push({
        kind: 'heading',
        level: (heading[1] as string).length as 1 | 2 | 3 | 4,
        id,
        inline,
      });
      return;
    }
    const item = LIST_ITEM.exec(line);
    if (item) {
      if (paragraph) flush();
      items ??= [];
      items.push([(item[1] as string).trim()]);
      return;
    }
    // A continuation: of the list item above it (indented or not, as GitHub reads a lazy line),
    // or of the paragraph.
    if (items) {
      (items[items.length - 1] as string[]).push(line.trim());
      return;
    }
    paragraph ??= [];
    paragraph.push(line.trim());
  });
  flush();
  return blocks;
}

/**
 * A link a legal page may draw: an anchor on the page, a path on this site, an `https` address or a
 * `mailto`. Anything else (`javascript:`, `data:`, a protocol-relative `//host`) is refused, so a
 * typo in the file can't become a live script link on the page.
 */
export function isSafeHref(href: string): boolean {
  return (
    href.startsWith('#') ||
    (href.startsWith('/') && !href.startsWith('//') && !href.startsWith('/\\')) ||
    /^https:\/\/[^/\s]/.test(href) ||
    /^mailto:[^\s@]+@[^\s@]+$/.test(href)
  );
}

/** Reads one run of inline marks. An opener with no closer is only its characters. */
export function parseInline(text: string): MarkdownInline[] {
  const out: MarkdownInline[] = [];
  let plain = '';
  const push = (part: MarkdownInline) => {
    if (plain) out.push({ kind: 'text', text: plain });
    plain = '';
    out.push(part);
  };

  let i = 0;
  while (i < text.length) {
    const rest = text.slice(i);
    if (rest.startsWith('**')) {
      const end = text.indexOf('**', i + 2);
      if (end > i + 2) {
        push({ kind: 'strong', children: parseInline(text.slice(i + 2, end)) });
        i = end + 2;
        continue;
      }
    } else if (rest.startsWith('*')) {
      const end = closingStar(text, i + 1);
      if (end > i + 1) {
        push({ kind: 'em', children: parseInline(text.slice(i + 1, end)) });
        i = end + 1;
        continue;
      }
    } else if (rest.startsWith('`')) {
      const end = text.indexOf('`', i + 1);
      if (end > i + 1) {
        push({ kind: 'code', text: text.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    } else if (rest.startsWith('[')) {
      const link = /^\[([^\]]+)\]\(([^)\s]+)\)/.exec(rest);
      if (link) {
        if (!isSafeHref(link[2] as string)) {
          throw new Error(
            `markdown: a link to ${link[2]} — only #anchors, /paths, https and mailto`,
          );
        }
        push({
          kind: 'link',
          href: link[2] as string,
          children: parseInline(link[1] as string),
        });
        i += link[0].length;
        continue;
      }
    }
    plain += text[i];
    i += 1;
  }
  if (plain) out.push({ kind: 'text', text: plain });
  return out;
}

/** The next single `*` from `from` that isn't half of a `**`, or -1. */
function closingStar(text: string, from: number): number {
  for (let i = from; i < text.length; i += 1) {
    if (text[i] !== '*') continue;
    if (text[i + 1] === '*') {
      i += 1;
      continue;
    }
    return i;
  }
  return -1;
}
