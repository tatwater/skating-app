/**
 * **The email mention counts' keys and rules** (B01-7c, D325) — counts only, never text (L5a): the
 * loader (`scripts/etl load-mentions`) aggregates the inventory by spelling, parent, state and winter
 * with these, and the server reads the stored rows back by them, so a spelling is keyed one way on
 * both sides.
 *
 * A count is never `reviewEvidence`: only a new load changes a count or a suggestion, and no load
 * re-asks a settled name (D306). Nothing here says or implies anything about the ice (D3).
 *
 * PLACEHOLDER (S7, B01-7c): the seams' stub. The shapes are the contract's; the functions throw until
 * S7 writes them — no load or read calls them before then.
 */

/**
 * One stored row's counts, as the loader sends it (`mentionCounts`, GR27): never a message's text, a
 * sender, an id or a date finer than the winter.
 */
export type MentionRow = {
  /** `mentionKey(spelling)`. */
  spellingKey: string;
  /** The spelling as most often written. */
  spelling: string;
  /** `mentionKey(parent body's name)`; `''` for none, or the body itself. */
  parentKey: string;
  state: string;
  /** The July the winter starts in: `2025` is 2025–26. */
  winter: number;
  messages: number;
};

/**
 * **The key a spelling is counted and read under** — case, spacing and punctuation folded, so *the
 * Narrows* and *The  Narrows* are one. PLACEHOLDER (S7, B01-7c): throws until S7 writes it.
 */
export function mentionKey(_spelling: string): string {
  throw new Error('PLACEHOLDER (S7, B01-7c): mentionKey is not written yet');
}

/**
 * **The winter an instant falls in**: the July it starts in (July to June), so a January 2026 message
 * is in winter `2025`. PLACEHOLDER (S7, B01-7c): throws until S7 writes it.
 */
export function winterOf(_atMs: number): number {
  throw new Error('PLACEHOLDER (S7, B01-7c): winterOf is not written yet');
}

/**
 * **The spelling the emails suggest**: the one with strictly the most messages, or `null` on a tie or
 * with none (GR27: *Suggested* only on a strict lead). PLACEHOLDER (S7, B01-7c): throws until S7
 * writes it.
 */
export function suggestedSpelling(
  _counts: readonly { spelling: string; messages: number }[],
): string | null {
  throw new Error('PLACEHOLDER (S7, B01-7c): suggestedSpelling is not written yet');
}
