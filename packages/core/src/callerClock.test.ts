import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  callerNow,
  MACHINERY_READ_AHEAD_MS,
  MACHINERY_READ_SLACK_MS,
  machineryReadClock,
} from './callerClock';

const SLACK = 5 * 60_000;
const SERVER = Date.UTC(2026, 10, 13, 12);

describe('callerNow — the page’s clock, held near the server’s', () => {
  it('reads the server’s clock when the caller sends none, or nonsense', () => {
    expect(callerNow(undefined, SERVER, SLACK)).toBe(SERVER);
    expect(callerNow(Number.NaN, SERVER, SLACK)).toBe(SERVER);
    expect(callerNow(Number.POSITIVE_INFINITY, SERVER, SLACK)).toBe(SERVER);
  });

  it('takes a clock within the slack as it is, and pulls one past it back to the edge', () => {
    expect(callerNow(SERVER - 60_000, SERVER, SLACK)).toBe(SERVER - 60_000);
    expect(callerNow(SERVER - 12 * 3_600_000, SERVER, SLACK)).toBe(SERVER - SLACK);
    expect(callerNow(SERVER + 3 * 86_400_000, SERVER, SLACK)).toBe(SERVER + SLACK);
  });

  it('never strays past the slack, whatever the caller sends', () => {
    fc.assert(
      fc.property(fc.double(), fc.integer({ min: 0, max: 2e12 }), (asked, server) => {
        const now = callerNow(asked, server, SLACK);
        expect(Math.abs(now - server)).toBeLessThanOrEqual(SLACK);
        if (Number.isFinite(asked) && Math.abs(asked - server) <= SLACK) expect(now).toBe(asked);
      }),
    );
  });
});

describe('machineryReadClock', () => {
  it('floors to ten minutes, and the slack admits a floored clock a minute off the server', () => {
    const t = Date.parse('2026-12-10T07:19:59.999Z');
    expect(machineryReadClock(t)).toBe(Date.parse('2026-12-10T07:10:00Z'));
    expect(machineryReadClock(Date.parse('2026-12-10T07:20:00Z'))).toBe(
      Date.parse('2026-12-10T07:20:00Z'),
    );
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 4_000_000_000_000 }),
        fc.integer({ min: -60_000, max: 60_000 }),
        (server, skew) => {
          const asked = machineryReadClock(server + skew);
          return (
            callerNow(asked, server, MACHINERY_READ_SLACK_MS, MACHINERY_READ_AHEAD_MS) === asked
          );
        },
      ),
    );
    // A clock claimed ahead is held to a minute's skew, though one behind may lag eleven.
    const server = Date.parse('2026-12-10T07:15:00Z');
    expect(
      callerNow(server + 3_600_000, server, MACHINERY_READ_SLACK_MS, MACHINERY_READ_AHEAD_MS),
    ).toBe(server + MACHINERY_READ_AHEAD_MS);
    expect(
      callerNow(server - 3_600_000, server, MACHINERY_READ_SLACK_MS, MACHINERY_READ_AHEAD_MS),
    ).toBe(server - MACHINERY_READ_SLACK_MS);
  });
});
