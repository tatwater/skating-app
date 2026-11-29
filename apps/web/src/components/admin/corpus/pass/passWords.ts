import { PASS_NAME, winterWords } from '@skating/core';

/**
 * **The Pre-Season Pass's seasonal words, as the console says them** (B01-7d, GR38, GR43; FQ5 (c)):
 * the dressed group's line under its meter, the collapsed line's short summary beside the kicker,
 * the long forms (the Overview's row, the expanded group, the line's accessible name) and the status
 * bar's. `passVisibility` hands the states and facts; every word is drawn here, for the copy pass
 * (invented, the boards' *Not yet done for 2026–27* and *0 of 10 decided* aside).
 *
 * **D3 above all.** The pass counts decisions about the record, never conditions: *Nothing to
 * decide* says nothing about any lake, *Done* says every task was decided, never that anything is
 * clear, and a red line is a run that didn't finish, never a warning about the ice.
 */
export const PASS_WORDS = {
  name: PASS_NAME,
  /** The meter's accessible name. */
  meter: 'Decided',
  // ── The dressed card's line (under the meter) and the Overview row's value ────────────────────
  startsThisWeek: 'Starts this week',
  notStarted: 'Not started — see Machinery',
  computing: 'Being computed',
  notComputed: 'Not computed — see Machinery',
  decided: (decided: number, total: number) =>
    `${decided.toLocaleString('en-US')} of ${total.toLocaleString('en-US')} decided`,
  // ── The collapsed line: short beside the kicker (FQ5 (c)), long elsewhere ──────────────────────
  /** A pass done by decisions: the date alone beside the kicker (*14 Sep*). */
  doneShort: (date: string) => date,
  doneLong: (date: string) => `Done ${date}`,
  /** A pass that opened with nothing filed (GR43). */
  nothingShort: 'None',
  nothingLong: 'Nothing to decide',
  /** A pass the next July ended unfinished (D328). */
  endedShort: 'Ended',
  endedLong: (open: number) => `Ended with ${open.toLocaleString('en-US')} undecided`,
  /** The collapsed line's accessible name: the kicker and the long form. */
  lineLabel: (long: string) => `${PASS_NAME}: ${long}`,
  // ── The Overview ──────────────────────────────────────────────────────────────────────────────
  /** The status bar's group, from 1 October while the pass waits on a person. */
  notDone: `${PASS_NAME} not done`,
  // ── The lanes' kickers (boards 4.8, 4.9) ──────────────────────────────────────────────────────
  /** Recurrence's: the window it counts over and when the run computed it (a machine's act). */
  recurrenceKicker: (window: number, computed: string | null) =>
    `The last ${window} winters${computed === null ? '' : ` · Computed ${computed}`}`,
  /** Promotion candidates': the winter its pins were reported in. */
  promotionKicker: (season: number) => `From winter ${winterWords(season - 1)}`,
} as const;
