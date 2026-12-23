/**
 * The strip above Latest (D503): which of the server's cards this phone still shows, and what the
 * list below leaves out because it is up there. Pure; `accidentStripStore.ts` keeps the hidden ones.
 */

import type { FeedCardData } from '@skating/core';

/** Two show at a time and each for days at most, so this is years of them. */
const MAX_HIDDEN = 50;

/** The hidden reports as stored. Anything unreadable is nothing hidden: a card back is no harm. */
export function parseHidden(stored: string | undefined): string[] {
  if (stored === undefined) return [];
  try {
    const parsed: unknown = JSON.parse(stored);
    return Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

export function withHidden(hidden: readonly string[], reportId: string): string[] {
  return [...hidden.filter((id) => id !== reportId), reportId].slice(-MAX_HIDDEN);
}

export function stripCards(
  cards: readonly FeedCardData[] | undefined,
  hidden: readonly string[],
): FeedCardData[] {
  return (cards ?? []).filter((c) => !hidden.includes(c.reportId));
}

/**
 * *Recommended* without the strip's lakes: a lake isn't praised while it has one of these (D503),
 * hidden on this phone or not.
 */
export function recommendedBesideStrip<T extends { waterBodyId: string }>(
  recommended: readonly T[] | undefined,
  strip: readonly FeedCardData[] | undefined,
): T[] {
  const lakes = new Set((strip ?? []).map((c) => c.waterBodyId));
  return (recommended ?? []).filter((rec) => !lakes.has(rec.waterBodyId));
}
