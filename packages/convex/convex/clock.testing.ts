import { onTestFinished, vi } from 'vitest';

/** Holds the clock at `now` for the rest of a test. Only `Date`: `convex-test` schedules with real timers. */
function holdAt(now: number): void {
  vi.useFakeTimers({ toFake: ['Date'], now });
  onTestFinished(() => {
    vi.useRealTimers();
  });
}

/**
 * An afternoon in January, for a test whose rows are some days old. Counted from today, they fall in last
 * season in the first days of July, and the staff record and a history fill have nothing to show until
 * autumn. Each is right, and the test failed for days or weeks of every year.
 *
 * And for a whole file whose tests seed from the clock and then count by the day or the hour
 * (`beforeEach(inMidwinter)`): on the real clock, a run that crosses midnight seeds one day and reads the
 * next. 15:00 UTC is mid-morning at the lakes, on the same date.
 */
export function inMidwinter(): void {
  holdAt(Date.UTC(2027, 0, 20, 15));
}

/**
 * A minute on, for a test that goes by what came before what. `convex-test` stamps a write made in the same
 * millisecond as the last commit 1 ms ahead, so on a fast machine a row just written is later than the
 * test's own `Date.now()`, and the test failed at random.
 */
export function aMinuteLater(): void {
  holdAt(Date.now() + 60_000);
}
