/**
 * A `bodyLibraryCounts` row less the dropped drawings' share (B07 §2.1). The seed and the refresh drop
 * a person's drawing with its library rows, and nothing recounts the tallies from scratch, so each
 * count a dropped body's rows added is taken out as the count crosses.
 */

import { countAddressOf } from '@skating/convex/libraryCounts';
import type { Row } from './json';

/** What happens to one count row: untouched, dropped (nothing left), or its new count. */
export function adjustedCount(
  row: Row,
  deltas: ReadonlyMap<string, number>,
): 'same' | 'dropped' | number {
  if (deltas.size === 0) return 'same';
  const d = deltas.get(countAddressOf(row as { lane: string; scope: string; key: string }));
  if (d === undefined) return 'same';
  const n = Number(row.count) + d;
  return n <= 0 ? 'dropped' : n;
}

/** A count, written as the export writes a float (`2.0`). */
export function countText(n: number): unknown {
  return (JSON as unknown as { rawJSON(t: string): unknown }).rawJSON(`${n}.0`);
}
