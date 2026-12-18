/**
 * Table numbers: a Convex id carries its table's number, so a row keeps its id only if its table has
 * the same number on both sides. The import stops ("New table … has IDs that conflict with existing
 * table …") when an incoming table's number belongs to another table on the target, so both the seed
 * and the refresh compare their output's names and numbers with the target's first, and stop naming
 * the pair.
 *
 * The target's list is a file: `{ "<table>": <number>, … }` as the `tables` command writes it (from
 * the deployment's own table mapping), or a snapshot ZIP's `_tables` list.
 */

import { readFile } from 'node:fs/promises';
import { type ListedTable, parseTablesList, TABLES_ENTRY } from './snapshot';
import { Stop } from './stop';
import { entryChunks, readZipDirectory } from './zip';

/** A deployment's tables: name → number. */
export type TableNumbers = ReadonlyMap<string, number>;

/** Stops if an output table's number is taken on the target by another table, or given twice. */
export function checkNumbers(output: readonly ListedTable[], target: TableNumbers): void {
  const byNumber = new Map<number, string>();
  for (const [name, number] of target) byNumber.set(number, name);
  const seen = new Map<number, string>();
  for (const { name, number } of output) {
    const twice = seen.get(number);
    if (twice !== undefined)
      throw new Stop(`${name} and ${twice} would both take number ${number}`);
    seen.set(number, name);
    const other = byNumber.get(number);
    if (other !== undefined && other !== name) {
      throw new Stop(
        `${name} would take number ${number}, which the target uses for ${other}; delete ${other} on the target first`,
      );
    }
  }
}

/** Parses the `tables` command's JSON: an object of table name to a positive integer. */
export function parseTableNumbers(text: string, where: string): TableNumbers {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Stop(`${where} isn't JSON`);
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Stop(`${where} isn't an object of table numbers`);
  }
  const list: ListedTable[] = Object.entries(value).map(([name, number]) => {
    if (
      !/^_?[A-Za-z][A-Za-z0-9_]*$/.test(name) ||
      !Number.isInteger(number) ||
      (number as number) <= 0
    ) {
      throw new Stop(`${where} isn't an object of table numbers`);
    }
    return { name, number: number as number };
  });
  checkNumbers(list, new Map());
  return new Map(list.map((t) => [t.name, t.number]));
}

/** Reads a target's table numbers from a `tables` JSON file or a snapshot ZIP. */
export async function loadTableNumbers(path: string): Promise<TableNumbers> {
  if (!path.endsWith('.zip')) return parseTableNumbers(await readFile(path, 'utf8'), path);
  const entry = (await readZipDirectory(path)).find((e) => e.name === TABLES_ENTRY);
  if (!entry) throw new Stop(`layout: ${path} has no ${TABLES_ENTRY}`);
  const parts: Buffer[] = [];
  for await (const chunk of entryChunks(path, entry)) parts.push(chunk);
  return new Map(
    parseTablesList(Buffer.concat(parts).toString('utf8'), TABLES_ENTRY).map((t) => [
      t.name,
      t.number,
    ]),
  );
}

/** A table-number file's text: sorted, one table a line. */
export function formatTableNumbers(numbers: TableNumbers): string {
  const sorted = [...numbers].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{\n${sorted.map(([n, v]) => `  ${JSON.stringify(n)}: ${v}`).join(',\n')}\n}\n`;
}
