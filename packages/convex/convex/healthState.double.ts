/**
 * **A stand-in for core's `healthState`, for tests only** (B01-8e-1; its name has two dots, so Convex
 * never deploys it). The seams left core's rule a stub that throws until R1 builds it, so the server
 * slice's tests mock `@skating/core` with {@link withHealthStateDouble}: the real rule answers when it
 * is built, and only the stub's *not built* throw falls back to this double. Once R1 lands the double
 * is never reached, and it can go.
 *
 * It follows the design's table (*The state rule*), first match wins: never → not recorded yet;
 * running (or an open chain running) → running; stalled (or a chain stopped) → stalled; a streak of
 * three → failed; parked → parked; late (or a chain quiet) → late; a streak of one or two, or failing
 * work → retrying; a failure within a day after a good tick, or a refused last run → retried; else ok.
 */

import type { HealthInput, HealthVerdict, HealthWord } from '@skating/core';

const DAY = 86_400_000;

const TONE: Record<HealthWord, HealthVerdict['tone']> = {
  stalled: 'red',
  cutOff: 'red',
  failed: 'red',
  parked: 'red',
  late: 'amber',
  retrying: 'amber',
  retried: 'amber',
  running: 'live',
  ok: 'ok',
  waitingOnYou: 'quiet',
  notRecorded: 'quiet',
};

const verdict = (word: HealthWord): HealthVerdict => ({ word, tone: TONE[word] });

export function healthStateDouble(input: HealthInput, now: number): HealthVerdict {
  const l = input.liveness;
  const o = input.open ?? null;
  const f = input.facts;
  if (l.state === 'never' && o === null) return verdict('notRecorded');
  if (l.state === 'running' || o?.liveness === 'running') return verdict('running');
  if (l.state === 'killed') return verdict('cutOff');
  if (l.state === 'stalled' || o?.liveness === 'stopped') return verdict('stalled');
  if (f.failStreak >= 3) return verdict('failed');
  if (f.parked > 0) return verdict('parked');
  if (l.state === 'late' || o?.liveness === 'quiet') return verdict('late');
  if (f.failStreak >= 1 || f.failing > 0) return verdict('retrying');
  if (
    (f.lastFailedAt !== null && l.state === 'ok' && now - f.lastFailedAt <= DAY) ||
    input.lastRun?.outcome === 'refused'
  ) {
    return verdict('retried');
  }
  return verdict('ok');
}

/**
 * Core with `healthState` falling back to {@link healthStateDouble} while the real one throws *not
 * built*: `vi.mock('@skating/core', withHealthStateDouble)`.
 */
export async function withHealthStateDouble(
  importOriginal: <T>() => Promise<T>,
): Promise<typeof import('@skating/core')> {
  const core = await importOriginal<typeof import('@skating/core')>();
  return {
    ...core,
    healthState: (input: HealthInput, now: number) => {
      try {
        return core.healthState(input, now);
      } catch (err) {
        if (err instanceof Error && /not built/.test(err.message)) {
          return healthStateDouble(input, now);
        }
        throw err;
      }
    },
  };
}
