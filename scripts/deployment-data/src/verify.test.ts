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

  test('with the refresh transforms, production’s rows match dev’s after a refresh', async () => {
    const run = row('importRuns', 1, { stages: [{ command: 'x /Users/me/y' }] });
    const backfill = row('importRuns', 2, {
      campaignId: 'body-summary-refresh-backfill',
      stages: [],
    });
    const prod = await writeSnapshot(path(), { tables, rows: { importRuns: [run, backfill] } });
    const dev = await writeSnapshot(path(), {
      tables,
      rows: { importRuns: [{ ...run, stages: [{ command: 'x ~/y' }] }] },
    });
    expect((await verifyZips(prod, dev, { tables: ['importRuns'] })).get('importRuns')?.equal).toBe(
      false,
    );
    const withT = await verifyZips(prod, dev, { tables: ['importRuns'], set: 'refresh' });
    expect(withT.get('importRuns')).toMatchObject({ rowsA: 1, rowsB: 1, equal: true });
    // A table neither side holds is a typo, never a pass.
    await expect(verifyZips(prod, dev, { tables: ['importRun', 'nope'] })).rejects.toThrow(
      'neither export holds: importRun, nope',
    );
  });

  test('the refresh set ignores an empty table’s number; the seed set skips what the seed leaves', async () => {
    const all = [...tables, 'reports', 'cronTicks'];
    const stat = row('regionStats', 1);
    const prod = await writeSnapshot(path(), {
      tables: all,
      rows: { regionStats: [stat], cronTicks: [row('cronTicks', 1)] },
    });
    const dev = await writeSnapshot(path(), {
      tables: all,
      numbers: new Map([...NUMBERS, ['putIns', 1]]),
      rows: { regionStats: [stat] },
    });
    const refresh = await verifyZips(prod, dev, {
      tables: ['putIns', 'regionStats'],
      set: 'refresh',
    });
    expect([...refresh.values()].every((c) => c.equal)).toBe(true);
    const strict = await verifyZips(prod, dev, { tables: ['putIns'] });
    expect(strict.get('putIns')?.equal).toBe(false);
    const full = await writeSnapshot(path(), { rows: { cronTicks: [row('cronTicks', 1)] } });
    const seedSet = await verifyZips(full, full, { set: 'seed' });
    expect(seedSet.has('cronTicks')).toBe(false);
    expect(seedSet.has('regionStats')).toBe(true);
    const refreshSet = await verifyZips(full, full, { set: 'refresh' });
    expect(refreshSet.has('profiles')).toBe(false);
    expect(refreshSet.size).toBe(63);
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
