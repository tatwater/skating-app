/**
 * The runtime checks every continuing job leans on: `ReadBudget.row` holds a row to the worst case
 * its page was sized for, `measured` and `takeWeighed` charge a read as it really weighs, `sizePage`
 * sizes that page, and `traced` never lets a failed pass go quiet.
 */
import { ConvexError, getDocumentSize } from 'convex/values';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  CannotAdvance,
  DOC_MAX,
  errorClassOf,
  inTurn,
  OverBudget,
  RangeWalk,
  ReadBudget,
  ROW_MAX,
  readAfterTie,
  sizePage,
  TX_BUDGET,
  TX_CALLS,
  TX_DOCS,
  traced,
} from './readBudget';

afterEach(() => vi.restoreAllMocks());

describe('errorClassOf', () => {
  test('Convex refusing a value’s size has a class of its own, without the sizes', () => {
    const tooLong =
      'Invalid arguments for isochrones.js:storeBands: Array length is too long (8207 > maximum length 8192)';
    expect(errorClassOf(new Error(tooLong))).toBe('ArrayTooLong');
    expect(errorClassOf(new Error('Value is too large (1.2 MiB > maximum size 1 MiB)'))).toBe(
      'ValueTooLarge',
    );
  });

  test('any other error is its class, whatever it says', () => {
    expect(errorClassOf(new Error('Array length is too long'))).toBe('Error');
    expect(errorClassOf(new RangeError('Value is too large (x)'))).toBe('RangeError');
    expect(errorClassOf(new ConvexError({ failed: 'Http503' }))).toBe('Http503');
  });
});

describe('ReadBudget.row', () => {
  test('a row that charges what it declared returns its result', async () => {
    const reads = new ReadBudget();
    const result = await reads.row(2 * DOC_MAX, async () => {
      reads.charge('report', 2);
      return 'done';
    });
    expect(result).toBe('done');
    expect(reads.bytes).toBe(TX_BUDGET - 2 * DOC_MAX);
  });

  test('what a read returns to the budget counts against the row only as spent', async () => {
    const reads = new ReadBudget();
    await reads.row(DOC_MAX, () => reads.take('report', 3, async () => [1]));
    expect(reads.bytes).toBe(TX_BUDGET - DOC_MAX);
  });

  test('a branch that charges past the declared work throws, though the budget had room', async () => {
    const reads = new ReadBudget();
    await expect(reads.row(DOC_MAX, async () => reads.charge('report', 2))).rejects.toThrow(
      OverBudget,
    );
  });

  test('a row whose allowance is no longer left throws before its work runs', async () => {
    const reads = new ReadBudget(DOC_MAX - 1);
    const work = vi.fn(async () => undefined);
    await expect(reads.row(DOC_MAX, work)).rejects.toThrow(OverBudget);
    expect(work).not.toHaveBeenCalled();
  });
});

describe('ReadBudget.measured', () => {
  /** A row that weighs about `bytes`. */
  const rowOf = (bytes: number) => ({ text: 'x'.repeat(bytes) });

  test('a serial read is charged its real weight, a missing row nothing', async () => {
    const reads = new ReadBudget();
    const row = rowOf(10_000);
    expect(await reads.measured('waterBody', async () => row)).toBe(row);
    expect(reads.bytes).toBe(TX_BUDGET - getDocumentSize(row));
    expect(await reads.measured('waterBody', async () => null)).toBeNull();
    expect(reads.bytes).toBe(TX_BUDGET - getDocumentSize(row));
  });

  test('a row past its kind’s worst case (written before its caps) is charged what it weighs, never thrown', async () => {
    const reads = new ReadBudget();
    const row = rowOf(ROW_MAX.verdict * 2);
    await expect(reads.measured('verdict', async () => row)).resolves.toBe(row);
    expect(reads.bytes).toBe(TX_BUDGET - getDocumentSize(row as never));
  });

  test('a row past its worst case near the end of the budget is charged exactly; what follows stops', async () => {
    const reads = new ReadBudget(ROW_MAX.verdict);
    const row = rowOf(ROW_MAX.verdict * 2);
    await expect(reads.measured('verdict', async () => row)).resolves.toBe(row);
    expect(reads.bytes).toBe(ROW_MAX.verdict - getDocumentSize(row as never));
    // What follows sees nothing left and stops.
    expect(await reads.measured('verdict', async () => row)).toBeUndefined();
  });

  test('when the worst case doesn’t fit it reads nothing and says so', async () => {
    const reads = new ReadBudget(DOC_MAX - 1);
    const read = vi.fn(async () => rowOf(10));
    expect(await reads.measured('waterBody', read)).toBeUndefined();
    expect(read).not.toHaveBeenCalled();
    expect(reads.bytes).toBe(DOC_MAX - 1);
  });

  test('a read that throws is charged nothing, and the failure is the caller’s', async () => {
    const reads = new ReadBudget();
    await expect(
      reads.measured('waterBody', async () => {
        throw new Error('gone');
      }),
    ).rejects.toThrow('gone');
    expect(reads.bytes).toBe(TX_BUDGET);
  });

  test('reads in flight together each hold their worst case until they settle', async () => {
    const reads = new ReadBudget(DOC_MAX + 1);
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const row = rowOf(10);
    const first = reads.measured('waterBody', async () => {
      await held;
      return row;
    });
    // The first's worst case is out of the budget while it reads: a second can't start beside it.
    expect(await reads.measured('waterBody', async () => row)).toBeUndefined();
    release();
    expect(await first).toBe(row);
    expect(reads.bytes).toBe(DOC_MAX + 1 - getDocumentSize(row));
  });
});

describe('ReadBudget.takeWeighed', () => {
  /** A row that weighs about `bytes`. */
  const rowOf = (bytes: number) => ({ text: 'x'.repeat(bytes) });

  test('reserves every worst case before the read, then is charged what the rows weigh', async () => {
    const reads = new ReadBudget(3 * ROW_MAX.supportMessage);
    const rows = [rowOf(100), rowOf(2_000)];
    const seen: number[] = [];
    const got = await reads.takeWeighed('supportMessage', 3, async (n) => {
      // While it reads, all three worst cases are held.
      seen.push(n, reads.bytes);
      return rows;
    });
    expect(got).toBe(rows);
    expect(seen).toEqual([3, 0]);
    const weight = rows.reduce((sum, r) => sum + getDocumentSize(r), 0);
    expect(reads.bytes).toBe(3 * ROW_MAX.supportMessage - weight);
  });

  test('a read the worst cases do not fit throws before it runs, and asks nothing for none', async () => {
    const reads = new ReadBudget(2 * ROW_MAX.supportMessage - 1);
    const read = vi.fn(async () => [rowOf(10)]);
    await expect(reads.takeWeighed('supportMessage', 2, read)).rejects.toThrow(OverBudget);
    expect(read).not.toHaveBeenCalled();
    expect(await reads.takeWeighed('supportMessage', 0, read)).toEqual([]);
    expect(read).not.toHaveBeenCalled();
    expect(reads.bytes).toBe(2 * ROW_MAX.supportMessage - 1);
  });

  test('a row past its bound is charged what it weighs; what follows sees nothing left', async () => {
    const reads = new ReadBudget(ROW_MAX.verdict);
    const row = rowOf(ROW_MAX.verdict * 2);
    await expect(reads.takeWeighed('verdict', 1, async () => [row])).resolves.toEqual([row]);
    expect(reads.bytes).toBe(ROW_MAX.verdict - getDocumentSize(row as never));
    expect(reads.rows('verdict')).toBe(0);
  });

  test('a read that throws is charged nothing, and counts its call', async () => {
    const reads = new ReadBudget();
    await expect(
      reads.takeWeighed('supportMessage', 4, async () => {
        throw new Error('gone');
      }),
    ).rejects.toThrow('gone');
    expect(reads.bytes).toBe(TX_BUDGET);
    expect(reads.affordsCalls(TX_CALLS, TX_DOCS)).toBe(false);
    expect(reads.affordsCalls(TX_CALLS - 1, TX_DOCS - 4)).toBe(true);
  });
});

describe('sizePage', () => {
  test('each row costs its read plus its work, with the reserve kept back', () => {
    // 12 MiB less 2 MiB kept back, 2 MiB a row: five.
    expect(
      sizePage(new ReadBudget(), 'report', { cap: 200, work: DOC_MAX, reserve: 2 * DOC_MAX }),
    ).toBe(5);
  });

  test('the cap bounds it', () => {
    expect(sizePage(new ReadBudget(), 'comment', { cap: 7 })).toBe(7);
  });

  test('a cap below one still asks for one row', () => {
    expect(sizePage(new ReadBudget(), 'report', { cap: 0 })).toBe(1);
    expect(sizePage(new ReadBudget(), 'report', { cap: -3 })).toBe(1);
  });

  test('a page where not one row and its work fit is a plan error', () => {
    expect(() =>
      sizePage(new ReadBudget(), 'report', { cap: 10, work: TX_BUDGET - ROW_MAX.report + 1 }),
    ).toThrow(OverBudget);
  });
});

describe('traced', () => {
  test('a pass that succeeds returns its result and logs nothing', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(traced('job.ok', { cursor: 'c' }, async () => 42)).resolves.toBe(42);
    expect(error).not.toHaveBeenCalled();
  });

  test('a pass that fails is logged with its job and position, and rethrown as is', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failure = new OverBudget('read budget: too much');
    await expect(
      traced('job.failing', { cursor: 'c1', skip: 2 }, async () => {
        throw failure;
      }),
    ).rejects.toBe(failure);
    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0]?.[0]).toContain('job.failing');
    expect(error.mock.calls[0]?.[0]).toContain('{"cursor":"c1","skip":2}');
    expect(error.mock.calls[0]?.[1]).toBe(failure);
  });

  test('a position that cannot be written out never replaces the failure', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failure = new Error('the real one');
    await expect(
      traced('job.bigint', { at: 1n }, async () => {
        throw failure;
      }),
    ).rejects.toBe(failure);
    expect(error.mock.calls[0]?.[1]).toBe(failure);
  });
});

describe('ReadBudget.reserveFirst (B01-3q)', () => {
  test('holds the first unit back from every axis, so later spending cannot take it', () => {
    const reads = new ReadBudget(1_000);
    reads.reserveFirst({ bytes: 400, reads: 2, docs: 300 });
    expect(reads.bytes).toBe(600);
    expect(reads.affordsCalls(TX_CALLS - 2, TX_DOCS - 300)).toBe(true);
    expect(reads.affordsCalls(TX_CALLS - 1, 0)).toBe(false);
    expect(reads.affordsCalls(0, TX_DOCS - 299)).toBe(false);
  });

  test('a budget that cannot hold it, on any axis, is CannotAdvance — an OverBudget — and holds nothing', () => {
    for (const cost of [
      { bytes: 1_001, reads: 1, docs: 1 },
      { bytes: 1, reads: TX_CALLS + 1, docs: 1 },
      { bytes: 1, reads: 1, docs: TX_DOCS + 1 },
    ]) {
      const reads = new ReadBudget(1_000);
      expect(() => reads.reserveFirst(cost)).toThrow(CannotAdvance);
      expect(() => reads.reserveFirst(cost)).toThrow(OverBudget);
      expect(reads.bytes).toBe(1_000);
      expect(reads.affordsCalls(TX_CALLS, TX_DOCS)).toBe(true);
    }
  });

  test('a unit with no documents named counts one a read, as waves do', () => {
    const reads = new ReadBudget();
    reads.reserveFirst({ bytes: 0, reads: 3 });
    expect(reads.affordsCalls(TX_CALLS - 3, TX_DOCS - 3)).toBe(true);
    expect(reads.affordsCalls(TX_CALLS - 3, TX_DOCS - 2)).toBe(false);
  });
});

// ── RangeWalk, inTurn and readAfterTie (B01-8i) ─────────────────────────────────────────────────

type Row = { i: number; body: string };
/** `count` rows of about `bytes` each, in order. */
const rowsOf = (count: number, bytes: number): Row[] =>
  Array.from({ length: count }, (_, i) => ({ i, body: 'x'.repeat(bytes) }));
/** A reader over `rows` in order: up to `n` after `last`, counting its calls. */
function readerOf(rows: readonly Row[]) {
  const calls: number[] = [];
  const read = async (last: Row | undefined, n: number): Promise<Row[]> => {
    calls.push(n);
    const from = last === undefined ? 0 : last.i + 1;
    return rows.slice(from, from + n);
  };
  return { read, calls };
}
const weight = (rows: readonly Row[]) => rows.reduce((sum, r) => sum + getDocumentSize(r), 0);

describe('RangeWalk', () => {
  test('small rows: one chunk to its want, a cap and one past it, counted as a cap', async () => {
    const reader = readerOf(rowsOf(30, 100));
    const walk = new RangeWalk<Row>('report', 11, reader.read);
    const budget = new ReadBudget();
    await walk.first(budget);
    await walk.drain(budget);
    expect(walk.rows.map((r) => r.i)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(walk.short).toBe(false);
    expect(walk.counted(10)).toEqual({ n: 10, capped: true });
    // The first row alone, then as many as the budget's worst cases allowed: here the other ten.
    expect(reader.calls).toEqual([1, 10]);
    // Charged what the rows weigh, not their worst.
    expect(budget.bytes).toBe(TX_BUDGET - weight(walk.rows));
  });

  test('a range that runs out is counted exactly, and an empty one as zero, never capped', async () => {
    const budget = new ReadBudget();
    const some = new RangeWalk<Row>('comment', 11, readerOf(rowsOf(4, 50)).read);
    await some.first(budget);
    await some.drain(budget);
    expect(some.ended).toBe(true);
    expect(some.counted(10)).toEqual({ n: 4, capped: false });
    const none = new RangeWalk<Row>('comment', 11, readerOf([]).read);
    await none.first(budget);
    await none.drain(budget);
    expect(none.counted(10)).toEqual({ n: 0, capped: false });
  });

  test('rows near the document limit: it stops before the budget would pass, a floor of what it read', async () => {
    const big = rowsOf(26, 900 * 1024);
    const walk = new RangeWalk<Row>('waterBodyRequest', 26, readerOf(big).read);
    const budget = new ReadBudget(4 * DOC_MAX);
    await walk.first(budget);
    await walk.drain(budget);
    expect(walk.rows.length).toBeGreaterThan(0);
    expect(walk.rows.length).toBeLessThan(25);
    expect(walk.short).toBe(true);
    expect(walk.counted(25)).toEqual({ n: walk.rows.length, capped: true });
    // Never past the budget: each chunk's worst case was reserved before it was read.
    expect(weight(walk.rows)).toBeLessThanOrEqual(4 * DOC_MAX);
    expect(budget.bytes).toBeGreaterThanOrEqual(0);
    expect(await walk.step(budget)).toBe(false);
  });

  test('its first row is planned for: a budget that can’t hold it throws, never reads as empty', async () => {
    const walk = new RangeWalk<Row>('report', 26, readerOf(rowsOf(3, 10)).read);
    await expect(walk.first(new ReadBudget(DOC_MAX - 1))).rejects.toThrow(OverBudget);
    expect(walk.rows).toEqual([]);
  });

  test('a walk with its first row read already, or wanting none, reads nothing more for `first`', async () => {
    const reader = readerOf(rowsOf(3, 10));
    const walk = new RangeWalk<Row>('report', 3, reader.read);
    const budget = new ReadBudget();
    await walk.first(budget);
    await walk.first(budget);
    const nothing = new RangeWalk<Row>('report', 0, reader.read);
    await nothing.first(budget);
    expect(reader.calls).toEqual([1]);
    expect(nothing.rows).toEqual([]);
  });
});

describe('inTurn', () => {
  test('heavy ranges share what is left a row at a time: neither takes it all', async () => {
    const budget = new ReadBudget(8 * DOC_MAX);
    const a = new RangeWalk<Row>('report', 26, readerOf(rowsOf(26, 900 * 1024)).read);
    const b = new RangeWalk<Row>('post', 26, readerOf(rowsOf(26, 900 * 1024)).read);
    await inTurn(budget, [a, b]);
    expect(a.short && b.short).toBe(true);
    expect(Math.abs(a.rows.length - b.rows.length)).toBeLessThanOrEqual(1);
    expect(a.rows.length + b.rows.length).toBeGreaterThanOrEqual(7);
    expect(weight([...a.rows, ...b.rows])).toBeLessThanOrEqual(8 * DOC_MAX);
  });

  test('a range that runs out leaves the rest to the others', async () => {
    const budget = new ReadBudget();
    const short = new RangeWalk<Row>('report', 26, readerOf(rowsOf(2, 10)).read);
    const long = new RangeWalk<Row>('report', 26, readerOf(rowsOf(40, 10)).read);
    await inTurn(budget, [short, long]);
    expect(short.counted(25)).toEqual({ n: 2, capped: false });
    expect(long.counted(25)).toEqual({ n: 25, capped: true });
    expect(long.short).toBe(false);
  });
});

describe('readAfterTie', () => {
  const takes = (rows: number[]) => ({ take: async (n: number) => rows.slice(0, n) });

  test('from the start with no last row', async () => {
    const out = await readAfterTie(
      2,
      undefined,
      () => takes([1, 2, 3]),
      () => takes([9]),
      () => takes([9]),
    );
    expect(out).toEqual([1, 2]);
  });

  test('the rows tied with the last first, then those past it, to n', async () => {
    const out = await readAfterTie(
      3,
      0,
      () => takes([9]),
      () => takes([1]),
      () => takes([2, 3, 4]),
    );
    expect(out).toEqual([1, 2, 3]);
  });

  test('enough ties: nothing read past them', async () => {
    let pastRead = false;
    const out = await readAfterTie(
      2,
      0,
      () => takes([9]),
      () => takes([1, 2, 3]),
      () => {
        pastRead = true;
        return takes([4]);
      },
    );
    expect(out).toEqual([1, 2]);
    expect(pastRead).toBe(false);
  });
});
