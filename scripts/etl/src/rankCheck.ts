/**
 * **How the prominence pass ends on the queues' rank** (B01-7b, D332) — the verdict `backfillCells.ts`
 * closes its run row with, kept pure so it is tested.
 *
 * The pass re-derives every body's score and keeps each open Corpus task's rank true as it writes;
 * it then reads `corpusTaskJobs:rankDrift` and repairs what it finds (`repairOne`), body by body.
 * What is still drifting after that is never a data problem: a repair call that failed on the wire, a
 * moderator's decision landing between the two reads, or the check unreadable for a moment — and the
 * drift repair cron reaches every one of them on its own. So it **warns** and the pass succeeds: a
 * campaign must not fail at its very last step, after its merge and its load have landed, for a
 * reason a re-run would not change (`run-corpus.sh`: a cheap step must not be able to fail an
 * expensive campaign at its last step). The count is on the row either way.
 */

/** What the two reads of `rankDrift` found: `null` where the read itself failed. */
export interface RankCheck {
  /** Bodies whose open tasks ranked by an old score before the repair. */
  before: number | null;
  /** Bodies still drifting after it (`0` when nothing needed repair). */
  left: number | null;
}

export interface RankVerdict {
  /** The line for stderr. */
  line: string;
  /** The run row's closing note. */
  note: string;
  /** Whether something is left for the drift repair cron (a warning, never a failure). */
  warn: boolean;
}

const n = (value: number) => value.toLocaleString('en-US');

export function rankVerdict({ before, left }: RankCheck): RankVerdict {
  if (before === null) {
    return {
      line:
        '[cells] warning: the rank check could not be read; the drift repair will put any task ' +
        'ranked by an old score right on its own',
      note: 'Corpus queues not checked (the rank check could not be read); left to the drift repair',
      warn: true,
    };
  }
  if (left === null) {
    return {
      line:
        `[cells] warning: ${n(before)} task bodies ranked by an old score were sent for repair, and ` +
        'the check after could not be read; the drift repair will finish any left',
      note: `Corpus queues: ${n(before)} bodies' tasks sent for re-ranking; the check after unread`,
      warn: true,
    };
  }
  if (left > 0) {
    return {
      line:
        `[cells] warning: ${n(left)} of ${n(before)} task bodies still rank by an old score after ` +
        'the repair; the drift repair will put them right (corpusTaskJobs:repairOne by hand, or wait)',
      note: `Corpus queues: ${n(before - left)} of ${n(before)} bodies' tasks re-ranked; ${n(left)} left to the drift repair`,
      warn: true,
    };
  }
  return {
    line: `[cells] the Corpus queues are in order: ${n(before)} task bodies ranked by an old score, repaired`,
    note: `Corpus queues in order (${n(before)} bodies' tasks re-ranked)`,
    warn: false,
  };
}
