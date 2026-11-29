/**
 * Board 4.6's words, and every word the board did not supply (marked *invented*, for the copy pass).
 * Nothing here says anything about the ice (D3): a re-fit is a question about a bay's outline — which
 * drawing the record keeps after its lake's shore moved — never about conditions on the water. A
 * machine's act never reads as a decision (Review 11 rule 7): the open list says what the campaign
 * did; only the decided rows say who decided.
 */
export const REFIT_WORDS = {
  // ── From the board ──────────────────────────────────────────────────────────────────────────────────
  heldBack: 'Re-fit held back',
  appliedUnseen: 'Re-fit applied unseen',
  asDrawn: 'As drawn',
  refit: 'Re-fit',
  both: 'Both',
  area: 'Area',
  overlap: 'Overlap',
  ofTheTwo: 'Of the two outlines',
  mouthMoved: 'Mouth moved',
  whatTheCampaignDid: 'What the campaign did',
  drawn: 'Drawn',
  user: 'User',
  theTwoOutlines: 'The two outlines',
  reports: 'Reports',
  landmarks: 'Landmarks',
  hazards: 'Hazards',
  takeTheRefit: 'Take the re-fit',
  /** The map's key. */
  shoreBefore: (day: string) => `Shore before ${day}`,
  shoreNow: 'Shore now',
  /** The row's sub-line, the board's. */
  wouldBeTimes: (ratio: string) => `The re-fit would be ${ratio}× the bay`,
  wouldBeSmaller: (pct: number) => `The re-fit would be ${pct} % smaller`,
  afterCampaign: (day: string) => `after the ${day} campaign`,
  afterMerge: (day: string) => `after a merge ${day}`,
  afterRestore: (day: string) => `after a restore ${day}`,
  /** The area stat's sub-line: where the campaign stops and asks. */
  waitsPast: (bound: string) => `Waits past ×${bound}`,
  drewIt: (day: string) => `Drew it ${day}`,
  close: 'Close',
  redrawInBody: 'Redraw in Body',

  // ── Invented ──────────────────────────────────────────────────────────────────────────────────────
  openInBody: 'Open in Body',
  /** The area stat's sub-line for a re-fit smaller than the bay. */
  waitsUnder: (bound: string) => `Waits under ×${bound}`,
  /** A re-fit the campaign applied: its area over the drawing's, no bound to wait at. */
  ofTheDrawing: 'Of the drawing',
  noLongerFit: 'The drawn outline no longer fit',
  mouthGone: 'The mouth no longer meets the shore',
  notRecorded: 'Not recorded',
  /** The viewer's mouth line: "West end moved 130 m north". */
  mouth: 'Mouth',
  endMovedWay: (end: string, moved: string, way: string) => `${end} moved ${moved} ${way}`,
  movedWay: (moved: string, way: string) => `Moved ${moved} ${way}`,
  /** The mouth stat's sub-line: which end moved and which way. */
  endMoved: (end: string, way: string) => `${end} end, ${way}`,
  /** The prose under *What the campaign did*: the act, then what it means for the moderator. */
  actor: {
    campaign: 'The campaign',
    merge: 'A merge into the lake',
    restore: 'Restoring the lake',
  },
  heldBackProse: (actor: string, would: string) =>
    `${actor} held the re-fit back and kept the outline as drawn: re-snapped to the shore, ${would}. It waits for a moderator.`,
  appliedProse: (actor: string) =>
    `${actor} found the outline as drawn no longer fit the lake, so it applied the re-fit unseen. It waits for a moderator to keep it.`,
  staleProse: (actor: string) =>
    `${actor} left the mouth where it no longer meets the shore, so the bay was re-clipped to the lake as it is now, unseen.`,
  notRecordedProse:
    'Not recorded: this bay was asked about before the campaign kept what it changed. Keep it as it is, or redraw it in the Body console.',
  /** The prose's would-be clauses (the board's row words, lowercased). */
  wouldBeTimesLower: (ratio: string) => `the re-fit would be ${ratio}× the bay`,
  wouldBeSmallerLower: (pct: number) => `the re-fit would be ${pct} % smaller`,
  wouldBeLower: 'the re-fit would change the bay a lot',
  /** The outline the bay has now, where no re-fit is on file (a stale mouth, a review with no record). */
  asItIs: 'As it is',
  reclipped: 'Re-clipped',
  /** *Now* and *Suggested* (Review 11 rule 3). */
  now: 'Now',
  suggested: 'Suggested',
  /** The bar's other buttons (GR22), each naming what it keeps. */
  keepAsDrawn: 'Keep as drawn',
  keepTheRefit: 'Keep the re-fit',
  keepReclipped: 'Keep the re-clipped outline',
  keepAsItIs: 'Keep as it is',
  /** The bar's name, the choice's name, each button's tooltip. */
  bar: 'Chord re-fit',
  pickAnOutline: 'Pick the outline to keep',
  whatTake: 'Takes the re-fit: the outline and its mouth follow the shore now.',
  whatKeepDrawn: 'Keeps the outline as drawn until the lake’s shore moves again.',
  whatKeepRefit: 'Keeps the re-fit the campaign applied.',
  whatKeepReclip:
    'Keeps the re-clipped outline and drops the mouth: later campaigns re-clip it plainly.',
  whatKeepAsIs: 'Keeps the bay as it is and clears the question.',
  /** The receipts (what the decision does, present tense). */
  receiptTakes: (bay: string) => `${bay} takes the re-fit`,
  receiptTakesDetail: 'Its outline and mouth follow the shore now. Undo puts the drawing back.',
  receiptKeepsDrawn: (bay: string) => `${bay} keeps its outline as drawn`,
  receiptKeepsDrawnDetail: 'Held until the lake’s shore moves again.',
  receiptKeepsRefit: (bay: string) => `${bay} keeps the re-fit`,
  receiptKeepsReclip: (bay: string) => `${bay} keeps the re-clipped outline`,
  receiptKeepsReclipDetail: 'Its mouth is dropped; later campaigns re-clip it plainly.',
  receiptAsIs: (bay: string) => `${bay} stays as it is`,
  receiptSettled: 'Settled until the lake’s shore moves again.',
  theDecision: 'The decision',
  /** A refusal said once in the body: the verb, then the server's sentence. */
  refused: (verb: string, why: string) => `${verb}: ${why}`,
  /** The map. */
  whichOutline: 'Which outline the map shows',
  expand: 'Expand the map',
  mapLoading: 'Loading the map',
  mapFailed: 'The map didn’t load',
  noOutline: 'No outline of this bay is on file to draw.',
  thumb: (bay: string) => `${bay}: the outline as drawn and the re-fit`,
  /** Who drew it, where the profile is gone. */
  someone: 'Someone no longer on staff',
  /** A count that stopped at its cap. */
  atLeast: (n: number) => `${n.toLocaleString('en-US')}+`,
} as const;

/** The compass's eight ways, clockwise from north, as the mouth stat says them. */
export const WAYS = [
  'north',
  'northeast',
  'east',
  'southeast',
  'south',
  'southwest',
  'west',
  'northwest',
] as const;
