import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { Stop } from './stop';
import {
  checkNumbers,
  formatTableNumbers,
  loadTableNumbers,
  parseTableNumbers,
} from './tableNumbers';
import { NUMBERS, tempDir, writeSnapshot } from './testing';

let dir: string;
let cleanup: () => Promise<void>;
beforeAll(async () => ({ dir, cleanup } = await tempDir()));
afterAll(() => cleanup());

describe('table numbers', () => {
  test('a file written by the tables command reads back', async () => {
    const numbers = new Map([
      ['b', 10_002],
      ['a', 10_001],
    ]);
    const text = formatTableNumbers(numbers);
    expect(text).toBe('{\n  "a": 10001,\n  "b": 10002\n}\n');
    const file = join(dir, 't.json');
    await writeFile(file, text);
    expect([...(await loadTableNumbers(file))]).toEqual([
      ['a', 10_001],
      ['b', 10_002],
    ]);
    expect(
      formatTableNumbers(
        new Map([
          ['a', 1],
          ['a2', 2],
          ['A', 3],
        ]),
      ),
    ).toContain('"A": 3,\n  "a": 1');
  });

  test('a snapshot’s own list reads as a target', async () => {
    const zip = await writeSnapshot(join(dir, 's.zip'));
    expect((await loadTableNumbers(zip)).get('profiles')).toBe(NUMBERS.get('profiles'));
    const bare = await writeSnapshot(join(dir, 'bare.zip'), { omit: ['_tables/documents.jsonl'] });
    await expect(loadTableNumbers(bare)).rejects.toThrow('has no _tables');
  });

  test('a malformed file stops', () => {
    for (const bad of [
      'nope',
      '[1]',
      'null',
      '{"a b":1}',
      '{"a":0}',
      '{"a":1.5}',
      '{"a":"1"}',
      '{"a":1,"b":1}',
    ]) {
      expect(() => parseTableNumbers(bad, 'f')).toThrow(Stop);
    }
  });

  test('a collision names both tables; a number given twice stops', () => {
    expect(() => checkNumbers([{ name: 'a', number: 5 }], new Map([['b', 5]]))).toThrow(
      'a would take number 5, which the target uses for b; delete b on the target first',
    );
    expect(() =>
      checkNumbers(
        [
          { name: 'a', number: 5 },
          { name: 'c', number: 5 },
        ],
        new Map(),
      ),
    ).toThrow('c and a would both take number 5');
    expect(() => checkNumbers([{ name: 'a', number: 5 }], new Map([['a', 5]]))).not.toThrow();
    // The same table at a different number on the target is the import's to replace.
    expect(() => checkNumbers([{ name: 'a', number: 6 }], new Map([['a', 5]]))).not.toThrow();
  });
});
