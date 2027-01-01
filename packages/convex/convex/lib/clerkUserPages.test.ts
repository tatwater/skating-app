/**
 * The walk over Clerk's users (`clerkUserPages`): whatever the ties, and whoever joins meanwhile, every
 * user there at the start is read once, and the walk ends or says why it can't.
 */
import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import { CLERK_START, type ClerkPlace, nextClerkPage } from './clerkUserPages';

type User = { id: string; createdAt: number | null };
const u = (id: string, createdAt: number | null = 1): User => ({ id, createdAt });

describe('nextClerkPage', () => {
  test('a page shorter than the limit is the last, an empty one too', () => {
    expect(nextClerkPage(CLERK_START, { users: [u('a')], listed: 1 }, 2)).toEqual({ kind: 'last' });
    expect(nextClerkPage(CLERK_START, { users: [], listed: 0 }, 2)).toEqual({ kind: 'last' });
  });

  test('it goes on from the last one’s millisecond, skipping who was read there', () => {
    const next = nextClerkPage(
      CLERK_START,
      { users: [u('a', 9), u('b', 7), u('c', 7)], listed: 3 },
      3,
    );
    expect(next).toEqual({ kind: 'next', place: { before: 8, seen: ['b', 'c'] } });
  });

  test('a second page ending in the same millisecond keeps everyone read there', () => {
    const place: ClerkPlace = { before: 8, seen: ['b', 'c'] };
    expect(
      nextClerkPage(place, { users: [u('b', 7), u('c', 7), u('d', 7)], listed: 3 }, 3),
    ).toEqual({ kind: 'next', place: { before: 8, seen: ['b', 'c', 'd'] } });
  });

  test('it stops, and says why, on a page it can’t go on from', () => {
    expect(nextClerkPage(CLERK_START, { users: [u('a', null)], listed: 1 }, 1)).toMatchObject({
      kind: 'stuck',
      failure: 'a full page whose last user has no creation time',
    });
    // Every entry unreadable: full, and nobody in it.
    expect(nextClerkPage(CLERK_START, { users: [], listed: 2 }, 2).kind).toBe('stuck');
    expect(
      nextClerkPage(
        { before: 8, seen: ['b', 'c'] },
        { users: [u('b', 7), u('c', 7)], listed: 2 },
        2,
      ),
    ).toEqual({ kind: 'stuck', failure: 'more than 2 users share one creation time' });
  });

  test('property: everyone is read once, whatever the ties, while others join', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 0, max: 12 }), { maxLength: 40 }),
        fc.integer({ min: 1, max: 6 }),
        (times, limit) => {
          const clerk = times.map((at, i) => u(`u${i}`, at));
          const there = new Set(clerk.map((x) => x.id));
          const read: string[] = [];
          let place = CLERK_START;
          for (let step = 0; ; step++) {
            expect(step).toBeLessThan(200);
            const users = [...clerk]
              .filter((x) => place.before === undefined || (x.createdAt ?? 0) < place.before)
              .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
              .slice(0, limit);
            const already = new Set(place.seen);
            read.push(...users.filter((x) => !already.has(x.id)).map((x) => x.id));
            // Somebody joins between pages: newest, so never in what is left to read.
            clerk.push(u(`late${step}`, 100 + step));
            const next = nextClerkPage(place, { users, listed: users.length }, limit);
            if (next.kind === 'stuck') {
              // Only when more people than a page holds share one time.
              const most = Math.max(...times.map((t) => times.filter((x) => x === t).length));
              expect(most).toBeGreaterThanOrEqual(limit);
              expect(new Set(read).size).toBe(read.length);
              return;
            }
            if (next.kind === 'last') break;
            place = next.place;
          }
          expect(new Set(read).size).toBe(read.length);
          expect(new Set(read)).toEqual(there);
        },
      ),
    );
  });
});
