/**
 * A camera's own pace, for staff: one that changes every two minutes and one that changes hourly are
 * each late by their own clock. What skaters are told keeps to `pictureAge`, whatever this says.
 */

import { agoMs } from './age';
import {
  LATE_FLOOR_MS,
  LATE_INTERVALS,
  MAX_KEPT_CHANGES,
  MIN_PACE_CHANGES,
  UPTIME_WINDOW_MS,
} from './settings';
import type { CameraKind } from './vocabulary';

/** `changes` with one more, the newest {@link MAX_KEPT_CHANGES} kept. A time no newer is dropped. */
export function withChange(changes: readonly number[], at: number): number[] {
  const last = changes.at(-1);
  if (!Number.isFinite(at) || (last !== undefined && at <= last)) return [...changes];
  return [...changes, at].slice(-MAX_KEPT_CHANGES);
}

/** The usual time between changes: the median gap, so a night off or an outage doesn't move it. */
export function usualIntervalMs(changes: readonly number[]): number | null {
  const at = changes.filter(Number.isFinite).sort((a, b) => a - b);
  if (at.length < MIN_PACE_CHANGES) return null;
  const gaps = at.slice(1).map((t, i) => t - (at[i] as number));
  gaps.sort((a, b) => a - b);
  const mid = gaps.length >> 1;
  return gaps.length % 2 === 1
    ? (gaps[mid] as number)
    : ((gaps[mid - 1] as number) + (gaps[mid] as number)) / 2;
}

export type CameraPace = 'on_pace' | 'late' | 'unknown';

/** Whether a picture is late by its camera's own pace. `unknown` until the pace is learned. */
export function cameraPace(
  changedAt: number | null | undefined,
  usualMs: number | null | undefined,
  now: number,
): CameraPace {
  const ago = agoMs(changedAt, now);
  if (ago === null || usualMs === null || usualMs === undefined || !(usualMs > 0)) return 'unknown';
  return ago > Math.max(LATE_INTERVALS * usualMs, LATE_FLOOR_MS) ? 'late' : 'on_pace';
}

/**
 * How much of the last 30 days a **picture** camera was up, from 0 to 1, by its dark spells: `null`
 * when that can't be told. **Always `null` for YouTube,** whose policies forbid figures made from its
 * data, and for a link, which we never check: for those staff see only when it was last seen.
 */
export function cameraUptime(
  camera: { kind: CameraKind; createdAt: number },
  darkSpells: readonly { startedAt: number; endedAt?: number }[],
  now: number,
): number | null {
  if (camera.kind !== 'still') return null;
  const from = Math.max(camera.createdAt, now - UPTIME_WINDOW_MS);
  if (!(now > from)) return null;
  let dark = 0;
  let counted = from;
  // In order, and each from where the last left off, so two that overlap aren't counted twice.
  for (const spell of [...darkSpells].sort((a, b) => a.startedAt - b.startedAt)) {
    const start = Math.max(spell.startedAt, counted);
    const end = Math.min(spell.endedAt ?? now, now);
    if (end <= start) continue;
    dark += end - start;
    counted = end;
  }
  return 1 - dark / (now - from);
}
