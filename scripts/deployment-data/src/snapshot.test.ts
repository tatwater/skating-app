import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { entryText, openSnapshot, parseTablesList, rowsOf } from './snapshot';
import { Stop } from './stop';
import { row, tempDir, writeSnapshot } from './testing';

let dir: string;
let cleanup: () => Promise<void>;
let n = 0;
beforeAll(async () => ({ dir, cleanup } = await tempDir()));
afterAll(() => cleanup());
const path = () => join(dir, `s${n++}.zip`);

describe('the snapshot layout', () => {
  test('a snapshot laid out as convex export lays one out opens, and its rows stream', async () => {
    const p = await writeSnapshot(path(), {
      rows: { regionStats: [row('regionStats', 1, { a: 1 })] },
    });
    const s = await openSnapshot(p);
    expect(s.tables.length).toBeGreaterThan(100);
    const lines: string[] = [];
    for await (const l of rowsOf(s, 'regionStats')) lines.push(l);
    expect(lines).toHaveLength(1);
    expect(await entryText(s, 'README.md')).toContain('snapshot');
    expect(() => entryText(s, 'nope')).toThrow(Stop);
    expect(() => rowsOf(s, 'nope')).toThrow(Stop);
  });

  test.each([
    [
      'component tables',
      { extra: { '_components/geospatial/x/documents.jsonl': '' } },
      'component',
    ],
    ['file storage', { extra: { '_storage/documents.jsonl': '' } }, 'file storage'],
    ['an unknown entry', { extra: { 'notATable/documents.jsonl': '' } }, "doesn't know"],
    ['a deeper entry', { extra: { 'profiles/x/documents.jsonl': '' } }, "doesn't know"],
    ['no tables list', { omit: ['_tables/documents.jsonl'] }, 'no _tables'],
    ['a table without documents', { omit: ['profiles/documents.jsonl'] }, 'has no documents'],
    [
      'a table without its schema',
      { omit: ['profiles/generated_schema.jsonl'] },
      'no generated schema',
    ],
    ['a schema that is not uniform', { schemaText: '{"x":1}\n' }, 'uniform'],
  ])('%s stops', async (_what, spec, message) => {
    const p = await writeSnapshot(path(), spec);
    await expect(openSnapshot(p)).rejects.toThrow(message);
  });

  test('a duplicate entry stops', async () => {
    const p = await writeSnapshot(path(), { extra: { 'README.md': 'twice' } });
    await expect(openSnapshot(p)).rejects.toThrow('twice');
  });

  test('the tables list is strict', () => {
    expect(parseTablesList('{"name":"a","id":10001}\n\n{"name":"b","id":10002}\n', 'x')).toEqual([
      { name: 'a', number: 10_001 },
      { name: 'b', number: 10_002 },
    ]);
    expect(() => parseTablesList('{"name":"a","id":1}\n{"name":"a","id":2}', 'x')).toThrow('twice');
    expect(() => parseTablesList('{"name":"a","id":1}\n{"name":"b","id":1}', 'x')).toThrow('twice');
    expect(() => parseTablesList('{"name":"a b","id":1}', 'x')).toThrow(Stop);
    expect(() => parseTablesList('{"name":"a","id":1.5}', 'x')).toThrow(Stop);
    expect(() => parseTablesList('{"name":"a","id":0}', 'x')).toThrow(Stop);
    expect(() => parseTablesList('nope', 'x')).toThrow(Stop);
  });
});
