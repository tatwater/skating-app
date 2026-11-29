/**
 * **Every word the Promotion candidates handler says** (board 4.9; B01-7d), in one module for the copy
 * pass — the board's own (*Becomes*, *Last winter*, *Promote*, *Leave hidden*, *Recurrence →*) and the
 * invented.
 *
 * **D3 above all** (GR50). A candidate is one pin someone reported last winter, nothing more: its
 * line counts confirmations and votes, never the state of the ice — *Nobody said gone* reads *No one
 * voted it gone* (a count of votes), and a pin archived by its votes says so, never *healed*.
 * *Left hidden* is a decision about the record, never that the spot is clear. A known feature is
 * drawn every winter until someone demotes it, never a promise. `passWords.test.ts`' banned list holds
 * every string here.
 */
export const PROMOTION_WORDS = {
  // ── The list's cards ──────────────────────────────────────────────────────────────────────────
  becomes: 'Becomes',
  /** The pattern holding the pin (GR37): "Also a pattern · 2 of 4 winters". */
  alsoPattern: (seen: number, window: number) => `Also a pattern · ${seen} of ${window} winters`,
  /** The pin's shape: "Point, 8 m radius", "Line, 15 m buffer", "Outline". */
  shapeWords: (kind: 'point_radius' | 'line' | 'polygon', meters: number | null) => {
    const what = { point_radius: 'Point', line: 'Line', polygon: 'Outline' }[kind];
    if (meters === null) return what;
    return `${what}, ${Math.round(meters)} m ${kind === 'point_radius' ? 'radius' : 'buffer'}`;
  },
  reportedBy: (date: string, by: string) => `Reported ${date} by ${by}`,
  reportedOn: (date: string) => `Reported ${date}`,
  confirmed: (n: number) => `${n.toLocaleString('en-US')} confirmed`,
  /** GR50: a count of votes, never a state of the ice. */
  noGoneVotes: 'No one voted it gone',
  goneVotes: (n: number) => `${n.toLocaleString('en-US')} voted it gone`,
  thumb: (lake: string) => `The pin’s shape, on ${lake}`,
  /** A decided tab's card: who decided and how. */
  someoneGone: 'Someone no longer here',
  // ── The season line ───────────────────────────────────────────────────────────────────────────
  months: ['Nov', 'Dec', 'Jan', 'Feb', 'Mar'] as const,
  legendReported: 'Reported',
  legendConfirmed: 'Confirmed',
  legendUnconfirmed: 'Not confirmed since',
  /** The pin left the map by its votes (`healedAt`): archived, never *healed* (D3). */
  archivedByVotes: (date: string) => `Archived by votes · ${date}`,
  lineLabel: (reported: string, confirms: number, archived: string | null) =>
    `Reported ${reported}; ${confirms} ${confirms === 1 ? 'confirmation' : 'confirmations'}${archived === null ? '' : `; archived by votes ${archived}`}`,
  lineCapped: 'The newest 30 confirmations are drawn',
  // ── The inspector ─────────────────────────────────────────────────────────────────────────────
  openInBody: 'Open in Body →',
  lastWinter: 'Last winter',
  user: 'User',
  reported: 'Reported',
  confirmedFact: 'Confirmed',
  confirmedTimes: (n: number, last: string | null) =>
    n === 0
      ? 'Not yet'
      : `${n.toLocaleString('en-US')} ${n === 1 ? 'time' : 'times'}${last === null ? '' : ` · last ${last}`}`,
  where: 'Where',
  near: (landmark: string) => `Near ${landmark}`,
  /** The pattern holding it (GR37), and the way to it. */
  steer: (seen: number, window: number) =>
    `Reported here in ${seen} of the last ${window} winters. Promote the pattern to carry every pin.`,
  toRecurrence: 'Recurrence →',
  mapLoading: 'Loading the map',
  mapFailed: 'The map couldn’t be read',
  noShape: 'No shape on file for this pin',
  /** The map's legend: the pin, its type and size. */
  mapLegend: (type: string, meters: number | null) =>
    meters === null ? type : `${type} · ${Math.round(meters)} m`,
  // *Becomes*.
  type: 'Type',
  suggested: 'Suggested',
  shape: 'Shape',
  asDrawnBy: (shape: string, by: string | null) =>
    by === null ? shape : `${shape} · as ${by} drew it`,
  noteLabel: 'Note · Shown with it',
  notePlaceholder: 'e.g. Gas hole in the north cove',
  becomesAssist: (by: string | null) =>
    `Drawn every winter until someone demotes it. ${by === null ? 'The' : `${by}’s`} pin stays as it was.`,
  // The reason.
  reasonLabel: 'Reason · Kept with either choice',
  reasonPlaceholder: 'Why this belongs on the lake’s map, or not',
  reasonNeeded: 'Say why: a reason is kept with a promotion.',
  // The bar.
  bar: 'Candidate actions',
  promote: 'Promote',
  whatPromote: 'Makes this pin a known feature, drawn every winter until someone demotes it',
  leaveHidden: 'Leave hidden',
  whatLeaveHidden: 'Leaves the pin off the skater map, as it is since the season turned',
  theDecision: 'The decision',
  /** On a pin left hidden (its tab): asked again in the pass. */
  reopen: 'Reopen',
  whatReopen: 'Puts the pin back among the candidates to decide',
  // Receipts, in the present tense.
  promotedReceipt: (lake: string, type: string) => `${lake}’s pin becomes a known feature: ${type}`,
  leftHiddenReceipt: (lake: string) => `${lake}’s pin stays off the skater map`,
  reopenedReceipt: (lake: string) => `${lake}’s pin is a candidate again`,
} as const;
