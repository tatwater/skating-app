/**
 * **A failed property is reported soon after it fails.** fast-check answers a failure by trying smaller and
 * smaller inputs, hundreds of them, and says nothing until it's done. Where one try takes ten seconds on CI's
 * runner that was 75 minutes of silence with the failure already found, which looked like a hang and was
 * cancelled as one, five times (2026-12-31).
 *
 * Vitest's own `testTimeout` can't help: a property that never awaits holds its thread, and the timer behind
 * the timeout only fires once it lets go.
 *
 * Only the shrinking is limited, never the runs that look for a failure, so nothing that passes is cut short.
 * What's reported is the smallest input found by then, with the seed and path that carry on from it.
 */

import fc from 'fast-check';

/** How long to look for a smaller input once a property has failed. */
export const SHRINK_LIMIT_MS = 30_000;

/** A fast-check plugin that stops a property's shrinking `limitMs` after it first failed. */
export const shrinkLimit =
  (limitMs = SHRINK_LIMIT_MS, now: () => number = Date.now): fc.Plugin<unknown> =>
  () => {
    let failedAt: number | null = null;
    const noted = <T extends fc.PreconditionFailure | fc.PropertyFailure | null>(result: T): T => {
      const failed = result !== null && !fc.PreconditionFailure.isFailure(result);
      if (failed) failedAt ??= now();
      return result;
    };
    return {
      decorateRun: (run) => (value) => {
        if (failedAt !== null && now() - failedAt >= limitMs)
          return new fc.PreconditionFailure(true);
        const result = run(value);
        return result !== null && 'then' in result ? result.then(noted) : noted(result);
      },
    };
  };
