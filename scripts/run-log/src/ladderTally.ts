/**
 * **A depth load's moves on the ladder** (B01-8d-2, fork 3 (b), D352). The two depth mutations
 * (`waterBodies:matchAndImportDepths`, `waterBodies:importDepths`) return `ladder`: per source, `+1`
 * for each body a batch moved onto that rung and `-1` for each it moved off (`@skating/core`'s
 * `LadderMoves`). The loaders sum them over their batches into the run's counts, one
 * `ladder.<source>` each (`ladderCountName`), which Enrichment's *Depth on file* reads as *This run*.
 *
 * Recorded only when **every** applied batch answered with a ladder. A deployment from before the
 * change answers none, and the run records no ladder count at all — the page reads *not recorded*,
 * which is the truth — rather than a column of zeros that would claim nothing moved. A run that
 * straddled a deploy (its first batches without, later ones with) records none either: a partial
 * sum would read as the whole run's. When recorded, every source is written, zeros included, so
 * "nothing moved onto this rung" reads 0 rather than *not recorded*.
 *
 * ⚠ The loaders record after every batch, so an open run's page shows its moves so far, and a count
 * once sent can't be taken back (the server replaces counts by name, never drops one): a run whose
 * later batches stop answering (a rollback, mid-run, to a deployment from before the change) keeps
 * the sum it recorded up to then. Only the forward direction is guarded.
 *
 * Reporting only: nothing here touches what a loader sends or writes.
 */

import type { DepthSource } from '@skating/core';

import { DEPTH_SOURCES, ladderCountName } from '@skating/core';

const SOURCES: ReadonlySet<string> = new Set(DEPTH_SOURCES);

/** The `ladder` a mutation's answer carries, or `null` when it carries none (an old deployment). */
export function ladderOf(result: unknown): Partial<Record<DepthSource, number>> | null {
  if (typeof result !== 'object' || result === null) return null;
  const ladder = (result as { ladder?: unknown }).ladder;
  if (typeof ladder !== 'object' || ladder === null || Array.isArray(ladder)) return null;
  const out: Partial<Record<DepthSource, number>> = {};
  for (const [source, moved] of Object.entries(ladder)) {
    // A source this laptop doesn't know, or a value that isn't a count, is left out, not guessed.
    if (SOURCES.has(source) && typeof moved === 'number' && Number.isFinite(moved)) {
      out[source as DepthSource] = moved;
    }
  }
  return out;
}

export class LadderTally {
  private readonly sums = new Map<DepthSource, number>();
  private answered = 0;
  private unanswered = 0;

  /** Add one applied batch's answer. */
  add(result: unknown): void {
    const ladder = ladderOf(result);
    if (ladder === null) {
      this.unanswered++;
      return;
    }
    this.answered++;
    for (const [source, moved] of Object.entries(ladder) as [DepthSource, number][]) {
      this.sums.set(source, (this.sums.get(source) ?? 0) + moved);
    }
  }

  /** Whether the ladder is recorded: at least one applied batch, and every one answered. */
  get recorded(): boolean {
    return this.answered > 0 && this.unanswered === 0;
  }

  /** The counts to record, `ladder.<source>` for every source; none when not {@link recorded}. */
  counts(): { name: string; value: number }[] {
    if (!this.recorded) return [];
    return DEPTH_SOURCES.map((source) => ({
      name: ladderCountName(source),
      value: this.sums.get(source) ?? 0,
    }));
  }

  /** Set the counts on a run logger (the same replace-not-add tally as every other count). */
  record(logger: { count(name: string, value: number): void }): void {
    for (const { name, value } of this.counts()) logger.count(name, value);
  }
}
