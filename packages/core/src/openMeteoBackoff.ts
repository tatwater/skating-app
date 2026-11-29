/**
 * **How a job backs off after Open-Meteo says "too many"** (D355): the rule a run's pacer follows
 * between one request and the next. Pure — the clock, the sleep and the dice are the caller's.
 *
 * After each answer the pacer either **goes on** (after a wait, maybe zero) or **stops**: a stopped
 * pacer sends nothing more for the rest of its run, and the run ends promptly instead of spending
 * its whole list on refusals. The rule:
 *
 * 1. **The proxy turned the request away** (its key, its path) → stop. Nothing later can succeed.
 * 2. **Any answer but a 429** → the streak resets, no wait. A success never waits and never stops,
 *    so a run that is never refused fetches and writes exactly what it did before the pacer.
 * 3. **A 429 naming the hourly, daily or monthly limit**, or whose `Retry-After` is past
 *    {@link RETRY_AFTER_MAX_MS} → stop: no wait inside one run would get an answer.
 * 4. **Any other 429** (the minutely limit, or no reason) → the streak grows; at
 *    {@link RATE_LIMIT_STREAK_STOP} in a row, stop. Otherwise wait `Retry-After` when the answer gave
 *    one, else a jittered backoff — {@link BACKOFF_BASE_MS} doubling, capped at {@link BACKOFF_MAX_MS},
 *    drawn from its upper half — unless the run's waits would pass {@link WAIT_BUDGET_MS} in all,
 *    which stops it instead.
 *
 * A request the pacer stops is not sent and not metered: the meter counts what was asked.
 */

/** 429s in a row that stop a run. */
export const RATE_LIMIT_STREAK_STOP = 3;
/** The longest `Retry-After` a run waits out; past it the run stops. */
export const RETRY_AFTER_MAX_MS = 30_000;
/** The first backoff with no `Retry-After`, before jitter. */
export const BACKOFF_BASE_MS = 2_000;
/** The longest backoff with no `Retry-After`, before jitter. */
export const BACKOFF_MAX_MS = 16_000;
/** The most a run waits, over all its waits; one more would stop it instead. */
export const WAIT_BUDGET_MS = 60_000;

/** A pacer's state between answers. */
export interface PacerState {
  /** 429s in a row. */
  streak: number;
  /** Milliseconds waited so far this run. */
  waitedMs: number;
}

export const PACER_START: PacerState = { streak: 0, waitedMs: 0 };

/** What an answer told the pacer. */
export interface PacerSignal {
  status: number | null;
  /** The answer's `Retry-After`, in milliseconds; `null` when it gave none. */
  retryAfterMs: number | null;
  /** The limit its reason named, if any. */
  scope: 'minutely' | 'hourly' | 'daily' | 'monthly' | null;
  /** The proxy itself turned the request away. */
  proxyRefused: boolean;
}

export type PacerStep =
  | { stop: false; waitMs: number; state: PacerState }
  | { stop: true; state: PacerState };

/** The jittered backoff for the `streak`th 429 in a row, `random` in [0, 1). */
export function backoffMs(streak: number, random: number): number {
  const exp = Math.max(0, Math.min(30, streak - 1));
  const base = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** exp);
  const r = Number.isFinite(random) ? Math.min(Math.max(random, 0), 1) : 0;
  return Math.round(base / 2 + (base / 2) * r);
}

/** **The pacer's next step** after one answer — see the module docblock for the rule. */
export function pacerStep(state: PacerState, signal: PacerSignal, random: number): PacerStep {
  if (signal.proxyRefused) return { stop: true, state };
  if (signal.status !== 429) return { stop: false, waitMs: 0, state: { ...state, streak: 0 } };
  const streak = state.streak + 1;
  const next: PacerState = { ...state, streak };
  if (signal.scope === 'hourly' || signal.scope === 'daily' || signal.scope === 'monthly') {
    return { stop: true, state: next };
  }
  const retryAfter =
    signal.retryAfterMs !== null && Number.isFinite(signal.retryAfterMs)
      ? Math.max(0, signal.retryAfterMs)
      : null;
  if (retryAfter !== null && retryAfter > RETRY_AFTER_MAX_MS) return { stop: true, state: next };
  if (streak >= RATE_LIMIT_STREAK_STOP) return { stop: true, state: next };
  const waitMs = retryAfter ?? backoffMs(streak, random);
  if (state.waitedMs + waitMs > WAIT_BUDGET_MS) return { stop: true, state: next };
  return { stop: false, waitMs, state: { streak, waitedMs: state.waitedMs + waitMs } };
}
