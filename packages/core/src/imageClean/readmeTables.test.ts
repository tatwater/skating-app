/**
 * **Every table in the cleaner's test notes keeps its shape** (`testing/README.md`,
 * `testing/realFiles.md`): each row has as many cells as its header, as GitHub's Markdown splits
 * them (on every `|` not escaped as `\|`, inside code or not). A row with a cell too many renders
 * with its last cell lost, which is how seven rows of the README's JPEG, PNG and WebP table read
 * before this test. The files are this package's own, so the test runs on Turbo's cache like any.
 */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** A table row's cells, as GitHub splits them. */
function cellsOf(row: string): string[] {
  const inner = row
    .trim()
    .replace(/^\|/, '')
    .replace(/(?<!\\)\|$/, '');
  return inner.split(/(?<!\\)\|/).map((c) => c.trim());
}

/** Each table in `md`: its header's line number and cell count, and every row's. */
function tablesOf(md: string): { line: number; header: number; rows: [number, number][] }[] {
  const lines = md.split('\n');
  const tables: { line: number; header: number; rows: [number, number][] }[] = [];
  for (let i = 0; i + 1 < lines.length; i++) {
    const head = lines[i] as string;
    const rule = lines[i + 1] as string;
    if (!head.trimStart().startsWith('|') || !/^\s*\|(\s*:?-+:?\s*\|)+\s*$/.test(rule)) continue;
    const rows: [number, number][] = [];
    let j = i + 2;
    for (; j < lines.length && (lines[j] as string).trimStart().startsWith('|'); j++) {
      rows.push([j + 1, cellsOf(lines[j] as string).length]);
    }
    tables.push({ line: i + 1, header: cellsOf(head).length, rows });
    i = j - 1;
  }
  return tables;
}

describe('the tables in the test notes', () => {
  it('split as GitHub splits them', () => {
    expect(cellsOf('| a | b |')).toEqual(['a', 'b']);
    expect(cellsOf('| `a|b` | c |')).toEqual(['`a', 'b`', 'c']);
    expect(cellsOf('| a \\| b | c |')).toEqual(['a \\| b', 'c']);
    expect(tablesOf('| a | b |\n| --- | --- |\n| 1 | 2 | 3 |\n\n| x |\n| :-: |\n| y |')).toEqual([
      { line: 1, header: 2, rows: [[3, 3]] },
      { line: 5, header: 1, rows: [[7, 1]] },
    ]);
  });

  for (const file of ['README.md', 'realFiles.md']) {
    it(`${file}: every row has its header's cell count`, () => {
      const md = readFileSync(new URL(`./testing/${file}`, import.meta.url), 'utf8');
      const tables = tablesOf(md);
      expect(tables.length).toBeGreaterThan(0);
      const wrong = tables.flatMap((t) =>
        t.rows
          .filter(([, n]) => n !== t.header)
          .map(([line, n]) => `line ${line}: ${n} of ${t.header}`),
      );
      expect(wrong).toEqual([]);
    });
  }
});
