/**
 * **Any watch maker's calls** (B09 §10): the route by itself, with a made-up maker behind it. What a
 * real one sends, end to end, is tested in that maker's own directory (`garmin/notify.test.ts`), and
 * this stays when a maker goes.
 */

import { type DeliveredActivity, WATCH_MAKERS } from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import schema from '../schema';
import { WATCH_ADAPTERS, type WatchAdapter, type WatchNotice } from './watchAdapters';
import { WORK_MS, watchNotifyPrefix } from './watchNotifyRoute';

const modules = import.meta.glob('../**/*.*s');
const T0 = Date.UTC(2026, 0, 15, 14, 0, 0);
const SECRET = 's'.repeat(64);
const AT = watchNotifyPrefix('garmin');
const registered = WATCH_ADAPTERS.garmin;

let secret: string | null;
let read: ReturnType<typeof vi.fn<(headers: Headers, body: string) => WatchNotice | null>>;

/** An activity of nobody Gli knows: received, and dropped at the first question. */
const activity = (id: string): DeliveredActivity => ({
  provider: 'garmin',
  externalUserId: 'stranger',
  providerActivityId: id,
  startTime: T0 - 60_000,
  endTime: T0 - 1000,
  points: [
    { lat: 0.5, lng: 0.5, t: T0 - 60_000 },
    { lat: 0.5, lng: 0.6, t: T0 - 1000 },
  ],
});
const notice = (activities: WatchNotice['activities'], letGo: string[] = []): WatchNotice => ({
  seen: activities.length + letGo.length,
  activities,
  letGo,
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  vi.spyOn(Math, 'random').mockReturnValue(0);
  for (const level of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation(() => {});
  }
  secret = SECRET;
  read = vi.fn(() => notice([]));
  WATCH_ADAPTERS.garmin = {
    configured: () => true,
    usesPkce: false,
    authorizeUrl: () => 'https://maker.test/',
    completeConnect: async () => ({ refused: 'failed' }),
    letGo: async () => null,
    notices: { secret: () => secret, read, sharing: async () => 'gone' },
  };
});
afterEach(() => {
  if (registered === undefined) delete WATCH_ADAPTERS.garmin;
  else WATCH_ADAPTERS.garmin = registered;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const send = (address = `${AT}?key=${SECRET}`, body = '{}') =>
  convexTest(schema, modules).fetch(address, { method: 'POST', body });
const logged = () =>
  [console.log, console.warn, console.error].flatMap((f) =>
    vi.mocked(f).mock.calls.map((c) => c.join(' ')),
  );

describe('the address', () => {
  const same = async (address: string) => {
    const res = await send(address);
    expect(res.status, address).toBe(404);
    expect(await res.text()).toBe(`No HttpAction routed for ${address.split('?')[0]}`);
  };

  test('a wrong secret, or none, is answered as a path nothing routes', async () => {
    await same('/no/such/route');
    await same(`${AT}?key=${'c'.repeat(64)}`);
    await same(`${AT}${'c'.repeat(64)}`);
    await same(`${AT}?key=`);
    await same(AT);
    await same(`${AT}${SECRET}/more`);
    await same(`${AT}elsewhere?key=${SECRET}`);
    expect(read).not.toHaveBeenCalled();
  });

  test('so is any address while there is no secret, no reader of calls, or no maker', async () => {
    const hook = `${AT}?key=${SECRET}`;
    secret = null;
    await same(hook);
    secret = SECRET;
    const { notices: _, ...deaf } = WATCH_ADAPTERS.garmin as WatchAdapter;
    WATCH_ADAPTERS.garmin = deaf;
    await same(hook);
    delete WATCH_ADAPTERS.garmin;
    await same(hook);
  });

  test('the secret goes in the query, or in the path for a form that takes none', async () => {
    expect((await send()).status).toBe(200);
    expect((await send(`${AT}${SECRET}`)).status).toBe(200);
  });

  test('every maker has its own', () => {
    const makers = Object.keys(WATCH_MAKERS) as (keyof typeof WATCH_MAKERS)[];
    expect(makers.map(watchNotifyPrefix)).toEqual(makers.map((m) => `/${m}/notify/`));
  });
});

describe('a call', () => {
  test('that names another app reads as no route; one that can’t be read says so', async () => {
    read.mockReturnValueOnce(null);
    expect((await send()).status).toBe(404);
    read.mockImplementationOnce(() => {
      throw new SyntaxError('at person-1');
    });
    expect((await send()).status).toBe(400);
    expect(logged()).toEqual([
      'watch notify: garmin named another app',
      'watch notify: garmin unreadable',
    ]);
  });

  test('leaves one line of counts, whatever came of it', async () => {
    read.mockReturnValueOnce(notice([() => activity('1'), () => null], ['a', 'b']));
    expect((await send()).status).toBe(200);
    expect(logged()).toEqual([
      'deliveries: garmin unknownPerson',
      'watch notify: garmin read 4, took 1, 2 let go',
    ]);
  });

  test('with one that fails here is asked for again, the rest taken, its kind of error said', async () => {
    const broken = () => {
      throw new RangeError('person-1 at 0.5');
    };
    read.mockReturnValueOnce(notice([broken, () => activity('2')]));
    expect((await send()).status).toBe(500);
    expect(logged()).toEqual([
      'deliveries: garmin unknownPerson',
      'watch notify: garmin RangeError',
      'watch notify: garmin read 2, took 1, 0 let go, 1 failed',
    ]);
  });

  test('too long for one go is answered in time, and its resends start elsewhere in it', async () => {
    const reached: number[] = [];
    // Each takes the whole of a call's time and is dropped, so no resend gets past the first it tries.
    const slow = [0, 1, 2, 3].map((i) => () => {
      reached.push(i);
      vi.setSystemTime(Date.now() + WORK_MS + 1);
      return null;
    });
    read.mockReturnValue(notice(slow));
    expect((await send()).status).toBe(503);
    vi.mocked(Math.random).mockReturnValue(0.75);
    expect((await send()).status).toBe(503);
    expect(reached).toEqual([0, 3]);
    expect(logged()).toEqual([
      'watch notify: garmin out of time after 1 of 4',
      'watch notify: garmin out of time after 1 of 4',
    ]);
  });
});
