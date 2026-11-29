/**
 * **The email mention counts' keys and rules** (B01-7c, D325) — counts only, never text (L5a): the
 * loader (`scripts/etl load-mentions`) aggregates the inventory by spelling, parent, state and winter
 * with these, and the server reads the stored rows back by them, so a spelling is keyed one way on
 * both sides.
 *
 * A count is never `reviewEvidence`: only a new load changes a count or a suggestion, and no load
 * re-asks a settled name (D306). Nothing here says or implies anything about the ice (D3).
 */

import { landmarkNameKey } from './corpusRequests';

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
 * **Every field a row may carry, and no other** — the loader's payload is built from this list alone
 * and the server's validator names exactly these, so nothing beyond the counts can ride along.
 */
export const MENTION_ROW_FIELDS = [
  'spellingKey',
  'spelling',
  'parentKey',
  'state',
  'winter',
  'messages',
] as const satisfies readonly (keyof MentionRow)[];

/** The longest spelling a row keeps: a landmark's name cap, with room for a long place name. */
export const MAX_MENTION_SPELLING_LENGTH = 120;

/**
 * The most rows one mention load may hold: what publishing it reads back in one go (B01-7c). The
 * loader refuses a larger inventory before it sends anything, dry or applied, so a preview never
 * passes a load the apply couldn't publish; the server refuses it too.
 */
export const MAX_MENTION_LOAD_ROWS = 3_000;
/** The longest state token a row keeps (`VT`, `QC`, `unknown`). */
export const MAX_MENTION_STATE_LENGTH = 16;
/** The earliest and latest winter a row may name: anything outside is a loader's mistake. */
export const MENTION_WINTER_RANGE = { min: 2000, max: 2100 } as const;

/**
 * **The key a spelling is counted and read under** — the landmark rule's fold (`landmarkNameKey`:
 * case, apostrophes, punctuation and spacing folded, *Saint* as *St*, a leading *the* dropped), so
 * *the Narrows* and *Narrows* are one, as a landmark and its emailed name already are.
 */
export function mentionKey(spelling: string): string {
  return landmarkNameKey(spelling);
}

/**
 * **A body's folded name keys, in each of its states** (B01-7c, D325 amended): every name it goes by
 * — the shown one, each claim, each alias — through {@link mentionKey}, the key the counts are stored
 * under, once each, crossed with its states. What a namesake read asks: does another listed body in
 * this state go by this key? Sorted, so two sets compare by value.
 */
export function nameKeyRows(
  names: readonly string[],
  states: readonly string[],
): { key: string; state: string }[] {
  const keys = [...new Set(names.map(mentionKey).filter((k) => k !== ''))].sort();
  const inStates = [...new Set(states.filter((s) => s !== ''))].sort();
  return keys.flatMap((key) => inStates.map((state) => ({ key, state })));
}

/** The month (0-based, UTC) a winter starts in: July. */
const WINTER_START_MONTH = 6;

/**
 * **The winter an instant falls in**: the July it starts in (July to June, by the UTC calendar), so a
 * January 2026 message is in winter `2025`. July is high summer, so no day near the turn is a day
 * anyone writes about skating; the zone it is read in moves nothing that matters.
 */
export function winterOf(atMs: number): number {
  const at = new Date(atMs);
  const year = at.getUTCFullYear();
  return at.getUTCMonth() >= WINTER_START_MONTH ? year : year - 1;
}

/** A winter as it is written: `2025` is *2025–26*. */
export function winterWords(winter: number): string {
  return `${winter}–${String((winter + 1) % 100).padStart(2, '0')}`;
}

/**
 * **The spelling the emails suggest**: the one with strictly the most messages, or `null` on a tie
 * for the most or with none above zero (GR27: *Suggested* only on a strict lead).
 */
export function suggestedSpelling(
  counts: readonly { spelling: string; messages: number }[],
): string | null {
  let best: { spelling: string; messages: number } | null = null;
  let tied = false;
  for (const c of counts) {
    if (best === null || c.messages > best.messages) {
      best = c;
      tied = false;
    } else if (c.messages === best.messages) {
      tied = true;
    }
  }
  return best === null || best.messages <= 0 || tied ? null : best.spelling;
}

/**
 * Why a row can't be stored, or `null` — the server's check on every row a load sends: its key is
 * its spelling's (`mentionKey`), its parent key already folded, its state a short token, its winter a
 * real one and its count a positive whole number. Nothing but these six fields is accepted.
 */
export function mentionRowRefusal(row: MentionRow): string | null {
  const extra = Object.keys(row).filter(
    (k) => !(MENTION_ROW_FIELDS as readonly string[]).includes(k),
  );
  if (extra.length > 0) return 'A row carries a field beyond the counts.';
  if (row.spelling.trim() === '' || row.spelling.length > MAX_MENTION_SPELLING_LENGTH) {
    return 'A row’s spelling is empty or too long.';
  }
  if (row.spellingKey === '' || mentionKey(row.spelling) !== row.spellingKey) {
    return 'A row’s key isn’t its spelling’s.';
  }
  if (mentionKey(row.parentKey) !== row.parentKey || row.parentKey === row.spellingKey) {
    return 'A row’s parent key isn’t folded, or names the spelling itself.';
  }
  if (row.state.trim() === '' || row.state.length > MAX_MENTION_STATE_LENGTH) {
    return 'A row’s state is empty or too long.';
  }
  if (
    !Number.isInteger(row.winter) ||
    row.winter < MENTION_WINTER_RANGE.min ||
    row.winter > MENTION_WINTER_RANGE.max
  ) {
    return 'A row’s winter isn’t a real one.';
  }
  if (!Number.isInteger(row.messages) || row.messages <= 0) {
    return 'A row’s count isn’t a positive whole number.';
  }
  return null;
}

/** The identity a row is stored under: its spelling key, parent key, state and winter. */
export function mentionRowKey(
  row: Pick<MentionRow, 'spellingKey' | 'parentKey' | 'state' | 'winter'>,
) {
  return `${row.spellingKey}\u0001${row.parentKey}\u0001${row.state}\u0001${row.winter}`;
}
