/**
 * **The caller's clock, held near the server's** — for a read that takes the page's clock as an
 * argument.
 *
 * A Convex query is cached on the rows it reads, and an answer that turns on the time (a job falling
 * late, a new day's window, a scan ranged through today) is a change in the clock, not in any row:
 * without the clock as an argument, a read cached earlier keeps its old answer until some row it read
 * moves. So the page sends its clock, rounded to what the answer turns on (the minute, the day), and
 * the server reads at that clock — held within `slackMs` of its own, so a skewed client can't move the
 * answer by more than the slack. A missing or non-finite clock reads the server's.
 */
export function callerNow(asked: number | undefined, serverNow: number, slackMs: number): number {
  if (asked === undefined || !Number.isFinite(asked)) return serverNow;
  return Math.min(Math.max(asked, serverNow - slackMs), serverNow + slackMs);
}

/**
 * **Machinery's read clock** (B01-8c-2, the free plan): the `now` the Machinery pages send their
 * reads, floored to ten minutes. Every Machinery page re-reads its verdicts every second on the
 * browser's clock from the inputs its reads carry (core's `cronLiveness`, `chainLiveness`,
 * `runLiveness`), so the read's own clock only decides what the server must judge itself (a press's
 * refusal, which rows a scan ranges over); a minute's clock re-ran each read sixty times an hour per
 * open tab for nothing. The server's slack is {@link MACHINERY_READ_SLACK_MS}: the clock's floor plus
 * the minute the browser may sit off the server's.
 */
export const MACHINERY_READ_CLOCK_MS = 10 * 60_000;
export const MACHINERY_READ_SLACK_MS = MACHINERY_READ_CLOCK_MS + 60_000;

/** `now` floored to {@link MACHINERY_READ_CLOCK_MS}: what a Machinery read is sent. */
export const machineryReadClock = (now: number): number =>
  Math.floor(now / MACHINERY_READ_CLOCK_MS) * MACHINERY_READ_CLOCK_MS;
