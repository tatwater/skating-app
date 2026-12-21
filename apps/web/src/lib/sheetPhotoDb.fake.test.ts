import { describe, expect, it } from 'vitest';
import { createSheetPhotoDb, type SheetPhotoRow } from './sheetPhotoDb';
import { createFakeClock, createFakeIndexedDb } from './sheetPhotoDb.fake';

/**
 * The clock the sheet's persistence tests put under the fake store and the real store's deadline
 * (`createFakeClock`). What it has to hold is the reason it exists: a deadline never beats a
 * healthy answer, however long the machine stalls, and always beats a hang.
 */

/** Hold the event loop for `ms` of real time, as a loaded machine does. */
function stall(ms: number): void {
  const until = performance.now() + ms;
  while (performance.now() < until);
}

/** Resolved once the clock has had `turns` turns of the event loop. */
const turns = (count: number) =>
  new Promise<void>((resolve) => {
    const next = (left: number) => (left === 0 ? resolve() : setTimeout(() => next(left - 1), 0));
    next(count);
  });

const row = (photoId: string): SheetPhotoRow => ({
  photoId,
  owner: 'user_a',
  draftId: 'draft-1',
  full: new File(['bytes'], 'full'),
  thumb: new File(['bytes'], 'thumb'),
  storedAt: 1,
});

describe('the fake clock', () => {
  it('fires by due time, and by the order set when two are due together', async () => {
    const clock = createFakeClock();
    const fired: string[] = [];
    clock.set(() => fired.push('deadline'), 15);
    clock.set(() => fired.push('first answer'), 0);
    clock.set(() => fired.push('second answer'), 0);
    clock.set(() => fired.push('late answer'), 30);
    await turns(8);
    expect(fired).toEqual(['first answer', 'second answer', 'deadline', 'late answer']);
  });

  it('counts no real time: an answer set during a stall still comes before the deadline', async () => {
    const clock = createFakeClock();
    const fired: string[] = [];
    clock.set(() => fired.push('deadline'), 15);
    clock.set(() => {
      // Longer than the deadline, in real time, and then one more answer to wait for.
      stall(40);
      clock.set(() => fired.push('answer'), 0);
    }, 0);
    await turns(8);
    expect(fired).toEqual(['answer', 'deadline']);
  });

  it('a cleared timer never fires', async () => {
    const clock = createFakeClock();
    const fired: string[] = [];
    const cleared = clock.set(() => fired.push('cleared'), 0);
    clock.clear(cleared);
    clock.set(() => fired.push('kept'), 5);
    await turns(4);
    expect(fired).toEqual(['kept']);
  });
});

describe('the store on the fake clock', () => {
  it('keeps a healthy answer through a stall longer than its deadline', async () => {
    const clock = createFakeClock();
    const fake = createFakeIndexedDb<SheetPhotoRow>(undefined, clock);
    const db = createSheetPhotoDb(() => fake.factory, 15, clock);
    const written = db.put(row('p1'));
    stall(40);
    await expect(written).resolves.toBeUndefined();
    const read = db.read({ owner: 'user_a', draftId: 'draft-1' });
    stall(40);
    expect((await read).map((r) => r.photoId)).toEqual(['p1']);
  });

  it('gives up on a hang without taking the healthy answer beside it', async () => {
    // What load did on the machine's own timers: a hung store's deadline, nearly due, heads the
    // queue; a healthy operation starts; the machine stalls past both deadlines; and on waking the
    // deadlines fired ahead of the answer that had been due all along.
    const clock = createFakeClock();
    const hung = createFakeIndexedDb<SheetPhotoRow>(undefined, clock);
    hung.faults.open = 'hang';
    const hungDb = createSheetPhotoDb(() => hung.factory, 15, clock);
    const fake = createFakeIndexedDb<SheetPhotoRow>(undefined, clock);
    const db = createSheetPhotoDb(() => fake.factory, 15, clock);

    const never = hungDb.put(row('p0'));
    const written = new Promise<void>((resolve, reject) => {
      clock.set(() => {
        db.put(row('p1')).then(resolve, reject);
        stall(40);
      }, 14);
    });
    await expect(never).rejects.toThrow('IndexedDB open did not answer in time');
    await expect(written).resolves.toBeUndefined();
    expect([...fake.rows.keys()]).toEqual(['p1']);
  });

  it('still gives up on a store that hangs, and on one that answers late', async () => {
    const clock = createFakeClock();
    const fake = createFakeIndexedDb<SheetPhotoRow>(undefined, clock);
    const db = createSheetPhotoDb(() => fake.factory, 15, clock);
    fake.faults.open = 'late';
    await expect(db.put(row('p1'))).rejects.toThrow('IndexedDB open did not answer in time');
    fake.faults.open = undefined;
    fake.faults.transaction = 'hang';
    await expect(db.put(row('p1'))).rejects.toThrow('IndexedDB transaction did not answer in time');
    expect(fake.rows.size).toBe(0);
  });
});
