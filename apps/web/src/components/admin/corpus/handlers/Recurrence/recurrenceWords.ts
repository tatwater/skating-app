import { PATTERN_NOTE_PLACEHOLDER } from '@skating/core';

/**
 * **Every word the Recurrence handler says** (board 4.8; B01-7d), in one module for the copy pass —
 * the board's own (*Becomes*, *Pins*, *Promote*, *Suppress*, *Recompute this lake*) and the invented.
 *
 * **D3 above all** (GR50). A pattern is *what was reported in the same place in these winters* —
 * never what forms, will form, is likely or is due; the strip counts pins people reported, and a
 * winter with none says *No pins*, never that the spot was clear. A known feature is *drawn every
 * winter until someone demotes it*, never a promise. *Suppressed*, *Stale* and *Promoted* are
 * decisions about the record, never about the ice. `recurrenceWords.test.ts`' banned list holds every
 * string here (and `pass/passWords.ts`).
 */
export const RECURRENCE_WORDS = {
  // ── The list's rows ───────────────────────────────────────────────────────────────────────────
  /** A row's pins and the people who reported them: "7 pins · 4 people". */
  pinsPeople: (pins: number, people: number) =>
    `${pins.toLocaleString('en-US')} ${pins === 1 ? 'pin' : 'pins'} · ${people.toLocaleString('en-US')} ${people === 1 ? 'person' : 'people'}`,
  /** "3 / 4": winters with a pin, of the window. */
  seenFigure: (seen: number, window: number) => `${seen} / ${window}`,
  /** The seen figure, for a reader. */
  seenLabel: (seen: number, window: number) => `Reported in ${seen} of the last ${window} winters`,
  /** A pin of the pattern is also last winter's candidate (GR37, the opening's snapshot). */
  alsoCandidate: 'Also a candidate',
  /** A winter of the strip with no pin of the pattern in it (never *none* of anything else). */
  noPins: 'No pins',
  /** A winter the pattern was computed in, not over then, with no pin of it yet (the July run's). */
  noPinsYet: 'No pins yet',
  /** A winter seen, its pins' dates not recorded (a pattern computed before they were). */
  seenUndated: 'Seen',
  /** A winter's cell, for a reader. */
  winterLabel: (winter: string, pins: number | null, seen: boolean, underway = false) =>
    !seen
      ? underway
        ? `${winter}: not over when computed, no pins of it reported yet`
        : `${winter}: no pins of it reported`
      : pins === null
        ? `${winter}: reported, dates not recorded`
        : `${winter}: ${pins} ${pins === 1 ? 'pin' : 'pins'} reported`,
  /** A winter's column head, the winter the run computed in and not over then (board 4.8 ends before it). */
  underway: 'Under way',
  /** The strip's months, November to March. */
  months: ['N', 'D', 'J', 'F', 'M'] as const,
  /** A read-only tab's row, decided outside this pass: which way, said plainly. */
  rowSuppressed: 'Suppressed',
  rowPromoted: 'Promoted to a known feature',
  rowStale: 'Stale: not reported in the last winters',
  rowOneWinter: 'Reported in one winter only',
  // ── The inspector ─────────────────────────────────────────────────────────────────────────────
  head: 'Pattern',
  /** The way into the lake's Hazards tab (the board's). */
  openInBody: 'Open in Body →',
  /** The run's act, never a person's (Review 11 rule 7): "Computed 2 Jul". */
  computed: (date: string) => `Computed ${date}`,
  recompute: 'Recompute this lake',
  whatRecompute: 'Reads this lake’s pins again and redraws its patterns now',
  recomputeReceipt: (lake: string) => `${lake}’s patterns are read again`,
  /** The head map's legend: the shape a promotion would keep (the representative pin's). */
  shapeItWouldKeep: 'The shape it would keep',
  mapLoading: 'Loading the map',
  mapFailed: 'The map couldn’t be read',
  noShape: 'No shape on file for this pattern',
  /** GR42: the nearest landmark to the representative pin. */
  near: (landmark: string) => `Near ${landmark}`,
  seen: 'Seen',
  winters: 'winters',
  /** The winters of the window with no pin: "None in 2024–25" became *No pins in 2024–25*. */
  noPinsIn: (winters: string) => `No pins in ${winters}`,
  everyWinter: 'A pin in every winter of the window',
  pins: 'Pins',
  fromPeople: (n: number) => `From ${n.toLocaleString('en-US')} ${n === 1 ? 'person' : 'people'}`,
  firstReported: 'First reported',
  theMiddleHalf: 'The middle half of first reports',
  notRecorded: 'Not recorded',
  // The *Pins* table.
  pinsTable: 'The pattern’s pins',
  winterHead: 'Winter',
  reportedHead: 'Reported',
  userHead: 'User',
  confirmsHead: 'Confirms',
  representative: 'The pin its shape is taken from',
  someoneGone: 'Someone no longer here',
  membersCapped: (n: number) => `The newest ${n.toLocaleString('en-US')} pins; there are more`,
  // *Becomes*.
  becomes: 'Becomes',
  type: 'Type',
  suggested: 'Suggested',
  shape: 'Shape',
  noteLabel: 'Note · Shown with it',
  /** GR50: what was reported, never what forms (core's, shared with the server). */
  notePlaceholder: PATTERN_NOTE_PLACEHOLDER,
  becomesAssist:
    'Patterns are staff-only for now. Promoted, this one is drawn every winter as a known feature until someone demotes it; the pins stay as they are.',
  /** The shape's words: whose pin, how it is drawn. */
  shapeWords: (by: string | null, kind: 'point' | 'line' | 'outline', meters: number | null) => {
    const size =
      meters === null ? '' : `, ${Math.round(meters)} m ${kind === 'point' ? 'radius' : 'buffer'}`;
    const what = { point: 'Point', line: 'Line', outline: 'Outline' }[kind];
    return `${by === null ? what : `${by}’s ${what.toLowerCase()}`}${size}`;
  },
  // The reason.
  reasonLabel: 'Reason · Kept with either choice',
  reasonPlaceholder: 'What makes this a pattern, or not one',
  reasonNeeded: 'Say why: a reason is kept with a promotion or a suppression.',
  unsuppressReasonLabel: 'Reason · Kept with the unsuppression',
  unsuppressReasonPlaceholder: 'Why this goes back to waiting',
  unsuppressReasonNeeded: 'Say why: a reason is kept with an unsuppression.',
  // The bar.
  bar: 'Pattern actions',
  promote: 'Promote',
  whatPromote: 'Makes this a known feature, drawn every winter until someone demotes it',
  suppress: 'Suppress',
  whatSuppress: 'Takes it out of the suggestions until someone unsuppresses it',
  unsuppress: 'Unsuppress',
  whatUnsuppress: 'Puts it back with the patterns that wait for a decision',
  theDecision: 'The decision',
  // Receipts, in the present tense.
  promotedReceipt: (lake: string, type: string) =>
    `${lake}’s pattern becomes a known feature: ${type}`,
  suppressedReceipt: (lake: string) => `${lake}’s pattern is suppressed`,
  unsuppressedReceipt: (lake: string) => `${lake}’s pattern waits again`,
  // A read-only tab's item.
  readOnlyNote: {
    oneWinter: 'Reported in one winter only: it waits until it is reported in another.',
    suppressed: 'Suppressed: it is out of the suggestions until someone unsuppresses it.',
    promoted: 'Promoted: it is drawn as a known feature until someone demotes it.',
    stale: 'Stale: not reported in the last winters. It stays on record.',
  },
} as const;
