/**
 * A small in-memory `IDBFactory` for the sheet's persistence tests — jsdom has no IndexedDB. It
 * implements only what `sheetPhotoDb`'s scoped stores call, and it can fail in each of the ways a browser does:
 * `faults` is read at the moment of the call, so a test can break the store mid-sequence.
 *
 * Rows survive a reopen, as a reload's would. Writes land when the transaction completes, so an
 * abort leaves nothing behind.
 */

export interface FakeIdbFaults {
  /** `throw`: the call itself throws (a sandboxed frame). `hang`: it never answers. */
  open?: 'error' | 'throw' | 'blocked' | 'hang' | 'late';
  /** `throw`: `transaction()` throws (a closing connection). `abort`: it starts, then aborts. */
  transaction?: 'throw' | 'abort' | 'error' | 'hang';
  /** `quota`: the write aborts on commit. `clone`: `put` throws (a Blob this browser can't store). */
  put?: 'quota' | 'clone';
}

interface FakeRow {
  owner: string;
  draftId: string;
}

type Handler = (() => void) | null;

/** The store's own `DeadlineTimers`, repeated here so the fake imports nothing. */
export interface FakeTimers {
  set: (fire: () => void, ms: number) => unknown;
  clear: (timer: unknown) => void;
}

/**
 * **One clock for the fake's answers and the store's deadline.** The fake answers a turn of the
 * event loop later, and the store gives up after a deadline; on the machine's own timers those
 * race, and under load a 15 ms deadline beat a healthy answer often enough to fail a build
 * (2026-12-20: 62 deadlines in a run that asked for 60 hangs).
 *
 * This clock counts no real time. Its timers fire in order of when they are due, one per turn of
 * the event loop so promises settle in between, and it moves forward only when nothing is due
 * sooner. An answer due now always comes before a deadline due in 15, however slow the machine: a
 * deadline wins only when the fake hangs or answers late, which is what a test of one asks for.
 *
 * Its turns ride the event loop's own `setImmediate` (no millisecond's floor under each, as a
 * zero-delay timeout has), taken when this module loads: a test that fakes timers part-way
 * (`vi.useFakeTimers`) and drops them again would otherwise take a turn with it, and every store
 * operation after that would wait forever.
 */
const nextTurn = globalThis.setImmediate;

export function createFakeClock(): FakeTimers {
  let now = 0;
  let nextId = 0;
  // In the order set, so of two timers due together the first set fires first.
  const waiting = new Map<number, { due: number; fire: () => void }>();
  let turning = false;
  const turn = () => {
    let first: number | null = null;
    for (const [id, timer] of waiting) {
      if (first === null || timer.due < (waiting.get(first)?.due ?? 0)) first = id;
    }
    const timer = first === null ? undefined : waiting.get(first);
    if (first === null || timer === undefined) {
      turning = false;
      return;
    }
    waiting.delete(first);
    now = timer.due;
    nextTurn(turn);
    timer.fire();
  };
  return {
    set: (fire, ms) => {
      const id = ++nextId;
      waiting.set(id, { due: now + ms, fire });
      if (!turning) {
        turning = true;
        nextTurn(turn);
      }
      return id;
    },
    clear: (timer) => {
      waiting.delete(timer as number);
    },
  };
}

const REAL_TIMERS: FakeTimers = {
  set: (fire, ms) => setTimeout(fire, ms),
  clear: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
};

export interface FakeIndexedDb<Row extends FakeRow> {
  factory: IDBFactory;
  rows: Map<string, Row>;
  faults: FakeIdbFaults;
  /** Connections opened, for the tests that say a connection was (or wasn't) reused. */
  opens: () => number;
  /** Connections closed. */
  closes: () => number;
  /** Fire `versionchange` / `close` at every open connection, as another tab or the browser would. */
  fire: (event: 'onversionchange' | 'onclose') => void;
}

/**
 * `keyOf` is the store's key: a photo's `photoId` unless told otherwise (a track's `activityId`).
 * `timers` is what it answers on: give it and the store under test the same {@link createFakeClock}.
 */
export function createFakeIndexedDb<Row extends FakeRow>(
  keyOf: (row: Row) => string = (row) => (row as unknown as { photoId: string }).photoId,
  timers: FakeTimers = REAL_TIMERS,
): FakeIndexedDb<Row> {
  const later = (fn: () => void) => {
    timers.set(fn, 0);
  };
  const rows = new Map<string, Row>();
  const faults: FakeIdbFaults = {};
  const connections = new Set<Record<string, unknown>>();
  let upgraded = false;
  let opens = 0;
  let closes = 0;

  const fail = (name: string) => new DOMException(`fake ${name}`, name);

  const transaction = () => {
    if (faults.transaction === 'throw') throw fail('InvalidStateError');
    const writes: (() => void)[] = [];
    let pendingFault: 'quota' | null = null;
    const tx = {
      error: null as DOMException | null,
      oncomplete: null as Handler,
      onabort: null as Handler,
      onerror: null as Handler,
      objectStore: () => store,
    };
    const inScope = (query: [string, string]) =>
      [...rows.values()].filter((r) => r.owner === query[0] && r.draftId === query[1]);
    const store = {
      put: (row: Row) => {
        if (faults.put === 'clone') throw fail('DataCloneError');
        if (faults.put === 'quota') pendingFault = 'quota';
        writes.push(() => rows.set(keyOf(row), row));
      },
      delete: (id: string) => {
        writes.push(() => rows.delete(id));
      },
      getAllKeys: () => ({
        get result() {
          return [...rows.keys()];
        },
      }),
      index: () => ({
        getAll: (query: [string, string]) => ({ result: inScope(query) }),
        getAllKeys: (query: [string, string]) => ({
          result: inScope(query).map(keyOf),
        }),
      }),
    };
    const mode = faults.transaction;
    later(() => {
      if (mode === 'hang') return;
      if (mode === 'abort' || pendingFault === 'quota') {
        tx.error = fail(pendingFault === 'quota' ? 'QuotaExceededError' : 'AbortError');
        tx.onabort?.();
        return;
      }
      if (mode === 'error') {
        tx.error = fail('UnknownError');
        tx.onerror?.();
        return;
      }
      for (const write of writes) write();
      tx.oncomplete?.();
    });
    return tx;
  };

  const connect = () => {
    const db: Record<string, unknown> = {
      onversionchange: null,
      onclose: null,
      transaction,
      createObjectStore: () => ({ createIndex: () => {} }),
      close: () => {
        closes++;
        connections.delete(db);
      },
    };
    connections.add(db);
    return db;
  };

  const factory = {
    open: () => {
      if (faults.open === 'throw') throw fail('SecurityError');
      const request = {
        result: null as Record<string, unknown> | null,
        error: null as DOMException | null,
        onupgradeneeded: null as Handler,
        onsuccess: null as Handler,
        onerror: null as Handler,
        onblocked: null as Handler,
      };
      const mode = faults.open;
      later(() => {
        if (mode === 'hang') return;
        if (mode === 'blocked') {
          request.onblocked?.();
          return;
        }
        if (mode === 'error') {
          request.error = fail('UnknownError');
          request.onerror?.();
          return;
        }
        const succeed = () => {
          opens++;
          request.result = connect();
          if (!upgraded) {
            upgraded = true;
            request.onupgradeneeded?.();
          }
          request.onsuccess?.();
        };
        // An answer that comes after anyone would still be waiting for it.
        if (mode === 'late') timers.set(succeed, 30);
        else succeed();
      });
      return request;
    },
  };

  return {
    factory: factory as unknown as IDBFactory,
    rows,
    faults,
    opens: () => opens,
    closes: () => closes,
    fire: (event) => {
      for (const db of [...connections]) (db[event] as Handler)?.();
    },
  };
}
