/**
 * **The Bodies library's counts without some bodies** (B07 §2.1): the seed and the refresh drop a
 * person's drawing with its library rows, and `bodyLibraryCounts` holds a tally of those rows that no
 * job recounts from scratch (each write moves the counts by its own delta). So the filter takes each
 * dropped body's footprint out as it writes the counts, by the library's own footprint and addresses.
 *
 * Lives outside `convex/`, like the rulings: nothing deployed reads it.
 */

import { countAddress, countDeltas } from '@skating/core';
import type { Doc } from '../convex/_generated/dataModel';
import { footprintOf } from '../convex/lib/bodyLibrary';

type LibraryRow = Omit<Doc<'bodyLibraryRows'>, '_id' | '_creationTime'>;

/**
 * What taking these bodies' rows away moves, keyed by the library's own count address. Each body's
 * rows are one footprint.
 */
export function removedCountDeltas(
  rowsByBody: Iterable<readonly LibraryRow[]>,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const rows of rowsByBody) {
    for (const [address, d] of countDeltas(footprintOf(rows), null)) {
      out.set(address, (out.get(address) ?? 0) + d);
    }
  }
  return out;
}

/** A count row's address, as `removedCountDeltas` keys it. */
export function countAddressOf(row: { lane: string; scope: string; key: string }): string {
  return countAddress(row.lane, row.scope, row.key);
}
