/**
 * **`/privacy` is `PRIVACY.md`, every word of it** (B07 §7.1).
 *
 * The website's privacy page bundles the repository's own `PRIVACY.md` and draws it with core's
 * reader (`parseMarkdown`), so the page and the file can't say different things — and the hash a
 * terms record pins (`termsDocument.test.ts`) is the hash of what the page shows. This holds the
 * three links of that chain: the page imports the file at the repo root and nothing else, the reader
 * reads the whole file (a construct it doesn't know throws, and none may be dropped quietly), and
 * every anchor and address the notice links is one the page can draw.
 *
 * In `@skating/guards`: it reads files at the repo root and another package's source, which no Turbo
 * input glob of a cached package would hash (D236).
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isSafeHref, type MarkdownInline, markdownPlainText, parseMarkdown } from '@skating/core';
import { describe, expect, it } from 'vitest';

const REPO = resolve(__dirname, '../../..');
const read = (file: string) => readFileSync(resolve(REPO, file), 'utf8');

const PAGE_MODULE = 'apps/web/src/components/public/privacyNotice.ts';

/** The words of `source` with Markdown's marks taken out: what a reader of the file reads. */
function sourceWords(source: string): string[] {
  return source
    .split('\n')
    .map((line) => line.replace(/^#{1,6} /, '').replace(/^\s*[-*] /, ''))
    .join(' ')
    .replace(/\[([^\]]+)\]\([^)\s]+\)/g, '$1')
    .replace(/\*\*|[*`]/g, '')
    .split(/\s+/)
    .filter(Boolean);
}

/** Every link in a run of inline marks, however deep. */
function links(inline: readonly MarkdownInline[]): string[] {
  return inline.flatMap((part) =>
    part.kind === 'link'
      ? [part.href, ...links(part.children)]
      : 'children' in part
        ? links(part.children)
        : [],
  );
}

describe('/privacy', () => {
  const source = read('PRIVACY.md');
  const blocks = parseMarkdown(source);

  it('bundles PRIVACY.md from the repo root and reads it with core’s reader', () => {
    const page = read(PAGE_MODULE);
    const imports = [...page.matchAll(/from '([^']+\.md)\?raw'/g)].map((m) => m[1] ?? '');
    expect(imports).toHaveLength(1);
    expect(resolve(REPO, 'apps/web/src/components/public', imports[0] ?? '')).toBe(
      resolve(REPO, 'PRIVACY.md'),
    );
    expect(page).toMatch(/import \{ parseMarkdown \} from '@skating\/core'/);
    expect(page).toMatch(/parseMarkdown\(privacyMarkdown\)/);
  });

  it('draws every word of the file, in order', () => {
    expect(markdownPlainText(blocks).split(/\s+/).filter(Boolean)).toEqual(sourceWords(source));
  });

  it('starts with the notice’s title, then its date', () => {
    expect(blocks[0]).toMatchObject({ kind: 'heading', level: 1 });
    expect(markdownPlainText(blocks.slice(0, 2))).toMatch(
      /^Privacy notice\nLast updated: \d{4}-\d{2}-\d{2}$/,
    );
  });

  it('links only anchors it has and addresses the page may draw', () => {
    const ids = new Set(blocks.flatMap((b) => (b.kind === 'heading' ? [b.id] : [])));
    const hrefs = blocks.flatMap((b) =>
      b.kind === 'list' ? b.items.flatMap(links) : links(b.inline),
    );
    expect(hrefs.length).toBeGreaterThan(0);
    for (const href of hrefs) {
      expect(isSafeHref(href), href).toBe(true);
      if (href.startsWith('#')) expect(ids.has(href.slice(1)), href).toBe(true);
    }
  });

  it('has the section the delete-account page sends people to', () => {
    const deletePage = read('apps/web/src/components/public/PublicPages.tsx');
    const anchors = [...deletePage.matchAll(/\/privacy#([a-z0-9-]+)/g)].map((m) => m[1]);
    expect(anchors.length).toBeGreaterThan(0);
    const ids = new Set(blocks.flatMap((b) => (b.kind === 'heading' ? [b.id] : [])));
    for (const anchor of anchors) expect(ids.has(anchor ?? ''), anchor).toBe(true);
  });
});
