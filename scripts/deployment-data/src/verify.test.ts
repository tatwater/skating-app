import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { formatVerify } from './report';
import { float, idOf, NUMBERS, row, tempDir, writeSnapshot } from './testing';
import { verifyZips } from './verify';

let dir: string;
let cleanup: () => Promise<void>;
let n = 0;
beforeAll(async () => ({ dir, cleanup } = await tempDir()));
afterAll(() => cleanup());
const path = () => join(dir, `v${n++}.zip`);
const tables = ['regionStats', 'importRuns', 'putIns'];

describe('verify', () => {
  test('two equal exports are equal, key order aside', async () => {
    const r = row('regionStats', 1, { a: 1, b: float('2.0') });
    const a = await writeSnapshot(path(), { tables, rows: { regionStats: [r] } });
    const b = await writeSnapshot(path(), {
      tables,
      rows: {
        regionStats: [`{"b":2.0,"_id":"${r._id}","a":1,"_creationTime":${r._creationTime}}`],
      },
    });
    const result = await verifyZips(a, b);
    const { lines, ok } = formatVerify([...result].map(([table, c]) => ({ table, ...c })));
    expect(ok).toBe(true);
    expect(lines).toEqual(['3 tables equal (1 rows)']);
  });

  test('counts every kind of difference, and prints counts only', async () => {
    const r1 = row('regionStats', 1, { a: 1, name: 'Jane' });
    const r2 = row('regionStats', 2, { a: 1 });
    const r3 = row('regionStats', 3, { a: 1 });
    const a = await writeSnapshot(path(), { tables, rows: { regionStats: [r1, r2, r3] } });
    const b = await writeSnapshot(path(), {
      tables,
      numbers: new Map([...NUMBERS, ['putIns', 1]]),
      rows: {
        regionStats: [
          { ...r1, name: 'Jane Doe' },
          { ...r2, _creationTime: 5 },
          `{"_creationTime":${r3._creationTime},"_id":"${r3._id}","a":1.0}`,
          row('regionStats', 4),
        ],
      },
    });
    const result = await verifyZips(a, b);
    expect(result.get('regionStats')).toMatchObject({
      rowsA: 3,
      rowsB: 4,
      onlyA: 0,
      onlyB: 1,
      creationDiffers: 1,
      contentDiffers: 3,
      equal: false,
    });
    expect(result.get('putIns')).toMatchObject({
      numberA: NUMBERS.get('putIns'),
      numberB: 1,
      equal: false,
    });
    const { lines, ok } = formatVerify([...result].map(([table, c]) => ({ table, ...c })));
    expect(ok).toBe(false);
    expect(lines.join('\n')).not.toContain('Jane');
    expect(lines.join('\n')).not.toContain(r1._id as string);
    expect(lines).toContain(
      'regionStats: rows 3 vs 4; 1 only in the second; 1 creation time(s) differ; 3 row(s) differ',
    );
    expect(lines.at(-1)).toBe('2 of 3 tables differ');
  });

  test('after a refresh, the refresh’s own ZIP against dev, by its tables and dev’s numbers; never a full export', async () => {
    const stat = row('regionStats', 1);
    const refreshed = { regionStats: [stat], putIns: [] };
    // The refresh ZIP: the refresh set only, under dev's numbers.
    const refreshZip = await writeSnapshot(path(), {
      tables: ['regionStats', 'putIns'],
      rows: refreshed,
    });
    // Dev after its import: every table, the refresh set's as the ZIP put them.
    const all = [...tables, 'profiles', 'cronTicks'];
    const dev = await writeSnapshot(path(), {
      tables: all,
      rows: { ...refreshed, profiles: [row('profiles', 1)], cronTicks: [row('cronTicks', 1)] },
    });
    const ok = await verifyZips(refreshZip, dev, { set: 'refresh' });
    expect([...ok.keys()]).toEqual(['putIns', 'regionStats']);
    expect([...ok.values()].every((c) => c.equal)).toBe(true);
    // A dev job that wrote between the import and the export shows, as a difference.
    const drifted = await writeSnapshot(path(), {
      tables: all,
      rows: { ...refreshed, regionStats: [{ ...stat, a: 2 }] },
    });
    expect(
      (await verifyZips(refreshZip, drifted, { set: 'refresh' })).get('regionStats'),
    ).toMatchObject({ contentDiffers: 1, equal: false });
    // An empty table's number is compared too: the refresh lists it under dev's own.
    const renumbered = await writeSnapshot(path(), {
      tables: all,
      numbers: new Map([...NUMBERS, ['putIns', 1]]),
      rows: refreshed,
    });
    expect(
      (await verifyZips(refreshZip, renumbered, { set: 'refresh' })).get('putIns')?.equal,
    ).toBe(false);
    // A full export (production's, or dev's) as the expected side is refused, saying what to give.
    await expect(verifyZips(dev, refreshZip, { set: 'refresh' })).rejects.toThrow(
      /holds 2 table\(s\) a refresh never writes \(cronTicks, profiles\): it isn't one\. After a refresh, give --expected the refresh's ZIP and --actual an export of dev taken right after its import\. No production export is needed\./,
    );
    const unlisted = await writeSnapshot(path(), {
      tables: ['regionStats'],
      omit: ['_tables/documents.jsonl'],
      rows: { regionStats: [stat] },
    });
    await expect(verifyZips(unlisted, dev, { set: 'refresh' })).rejects.toThrow(
      'has no tables list: it isn',
    );
    // A table neither side holds is a typo, never a pass.
    await expect(verifyZips(refreshZip, dev, { tables: ['importRun', 'nope'] })).rejects.toThrow(
      'neither export holds: importRun, nope',
    );
  });

  test('the seed set skips what the seed leaves', async () => {
    const full = await writeSnapshot(path(), { rows: { cronTicks: [row('cronTicks', 1)] } });
    const seedSet = await verifyZips(full, full, { set: 'seed' });
    expect(seedSet.has('cronTicks')).toBe(false);
    expect(seedSet.has('regionStats')).toBe(true);
  });

  test('an id twice in one table is refused, on either side', async () => {
    const x = row('regionStats', 1, { a: 1 });
    const y = row('regionStats', 2, { a: 1 });
    const once = await writeSnapshot(path(), { tables, rows: { regionStats: [x, y] } });
    const twice = await writeSnapshot(path(), { tables, rows: { regionStats: [x, x, y] } });
    const message = `regionStats: 1 row(s) repeat an id already in ${twice}`;
    await expect(verifyZips(twice, once)).rejects.toThrow(message);
    await expect(verifyZips(once, twice)).rejects.toThrow(message);
    // Counted, never named.
    await expect(verifyZips(twice, once)).rejects.not.toThrow(idOf('regionStats', 1));
    // An id only the actual side holds, repeated, is refused too.
    const extra = await writeSnapshot(path(), {
      tables,
      rows: { regionStats: [x, y, row('regionStats', 3), row('regionStats', 3)] },
    });
    await expect(verifyZips(once, extra)).rejects.toThrow(
      `regionStats: 1 row(s) repeat an id already in ${extra}`,
    );
  });

  test('a ZIP without a tables list compares rows alone', async () => {
    const a = await writeSnapshot(path(), {
      tables,
      omit: ['_tables/documents.jsonl'],
      rows: { putIns: [row('putIns', 1)] },
    });
    const result = await verifyZips(a, a);
    expect(result.get('putIns')).toMatchObject({ rowsA: 1, equal: true, numberA: null });
    expect(idOf('putIns', 1)).toBeTruthy();
  });
});
