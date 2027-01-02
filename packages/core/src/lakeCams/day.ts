/**
 * **A day back**: which of a camera's pictures stay once a newer one is up, how long, and which one
 * shows the lake before dark. By the clock alone: nothing here reads a picture (D3).
 */

import { sunTimes } from '../solar';
import { agoMs } from './age';
import {
  DARK_AFTER_SUNSET_MS,
  DAY_EVERY_HEAVY_MS,
  DAY_EVERY_MS,
  DAY_HEAVY_BYTES,
  DAY_KEEP_MS,
} from './settings';

/** Whether a picture that changed then may still be kept and shown. An unsure time is too old. */
export function inTheDay(changedAt: number, now: number): boolean {
  const ago = agoMs(changedAt, now);
  return ago !== null && ago < DAY_KEEP_MS;
}

/**
 * Whether the picture a newer one has just replaced joins the day, or is deleted: one from each half
 * hour of the clock, and from each hour for a heavy one. The first we get of each, so what is kept
 * never has to be changed for a later one.
 */
export function joinsTheDay(
  old: { changedAt: number; bytes: number },
  day: { newestAt: number; held: readonly number[] },
  now: number,
): boolean {
  // Never one that would sit after the newest: a source's own clock can go back.
  if (!inTheDay(old.changedAt, now) || !(old.changedAt < day.newestAt)) return false;
  const every = old.bytes > DAY_HEAVY_BYTES ? DAY_EVERY_HEAVY_MS : DAY_EVERY_MS;
  const slot = (at: number) => Math.floor(at / every);
  return !day.held.some((at) => slot(at) === slot(old.changedAt));
}

/** The earlier pictures there are to go back to from the newest one, oldest first. */
export function earlierPictures<P extends { changedAt: number }>(
  held: readonly P[],
  newestAt: number,
  now: number,
): P[] {
  return held
    .filter(({ changedAt }) => changedAt < newestAt && inTheDay(changedAt, now))
    .sort((a, b) => a.changedAt - b.changedAt);
}

export interface Daylight {
  sunriseMs: number;
  sunsetMs: number;
}

const DAY_MS = 86_400_000;

/** The sun's days at the lake that touch this stretch of time, oldest first. The lake's own, whoever looks. */
export function daylightBetween(
  lake: { lat: number; lng: number },
  from: number,
  to: number,
): Daylight[] {
  // The zone the lake's longitude gives: near enough to its noon to name the right day.
  const east = Math.round(lake.lng / 15);
  const zone = east === 0 ? 'Etc/GMT' : `Etc/GMT${east < 0 ? '+' : '-'}${Math.abs(east)}`;
  const days: Daylight[] = [];
  for (let at = from - DAY_MS; at < to + DAY_MS; at += DAY_MS) {
    const sun = sunTimes(at, lake.lat, lake.lng, zone);
    if (sun !== null && sun.sunsetMs > from && sun.sunriseMs < to) days.push(sun);
  }
  return days;
}

/**
 * The last picture from before the sun went down, for somebody looking once it's dark there
 * (`DARK_AFTER_SUNSET_MS`): `null` while it isn't, when the newest is itself from before sunset, or when that day left us none.
 *
 * We had to have it by sunset (`gotAt`). After looks that failed, a picture's `changedAt` is the last look
 * that didn't, so one taken in the dark can carry a time from the afternoon.
 */
export function beforeSunset<P extends { changedAt: number; gotAt: number }>(
  earlier: readonly P[],
  newest: { changedAt: number; gotAt: number },
  lake: { lat: number; lng: number },
  now: number,
): P | null {
  // As long before the sun's up as after it's down, it's light: that day is then the last one.
  const last = daylightBetween(lake, now - DAY_MS, now + DARK_AFTER_SUNSET_MS).at(-1);
  if (last === undefined || now < last.sunsetMs + DARK_AFTER_SUNSET_MS) return null;
  // One that came while it was still dusk, and not hours later with an old time.
  if (newest.changedAt <= last.sunsetMs && newest.gotAt < last.sunsetMs + DARK_AFTER_SUNSET_MS)
    return null;
  const lit = earlier.filter(
    ({ changedAt, gotAt }) => changedAt >= last.sunriseMs && gotAt <= last.sunsetMs,
  );
  return lit.reduce<P | null>(
    (best, p) => (best === null || p.changedAt > best.changedAt ? p : best),
    null,
  );
}
