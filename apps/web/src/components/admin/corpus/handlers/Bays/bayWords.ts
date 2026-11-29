import { BAY_FLOOR_SHARE } from '@skating/core';

import { sharePercent } from '@/components/kit/overlap-gauge';

/**
 * Board 4.5's words, and every word the board did not supply (marked *invented*, for the copy
 * pass). Nothing here says anything about the ice (D3): an orphan bay is a question about the record
 * — which body holds a named piece of water — never about what its ice is like.
 */
export const BAY_WORDS = {
  // ── From the board ──────────────────────────────────────────────────────────────────────────────────
  title: 'Orphan bay',
  openInBody: 'Open in Body',
  nothingWeCarry: 'Nothing we carry',
  whoCouldHoldIt: 'Who could hold it',
  body: 'Body',
  /** The tick's words over the holder bars: the Make-a-bay floor (founder, 2026-11-28). */
  floor: `${sharePercent(BAY_FLOOR_SHARE)} %`,
  /** …and what the tick is, for a reader and the pointer's tooltip. */
  floorOverlap: `${sharePercent(BAY_FLOOR_SHARE)} % overlap`,
  holds: 'Holds',
  keepsClipped: 'Keeps, clipped',
  suggested: 'Suggested',
  touching: 'touching',
  smallerThanBay: 'Smaller than the bay, so it can’t hold it',
  asABayOf: (lake: string) => `As a bay of ${lake}`,
  keeps: 'Keeps',
  drops: 'Drops',
  reads: 'Reads',
  reports: 'Reports',
  keepsWords: (acres: string) => `${acres}: the water inside the shore`,
  dropsWords: (acres: string) => `${acres} beyond the shore`,
  readsWords: (lake: string, bay: string) => `${lake} › ${bay}`,
  otherWaysOut: 'The other ways out',
  landmark: 'Landmark',
  landmarkWords: 'A named point; the outline goes',
  notABay: 'Not a bay',
  notABayWords: 'Stays its own body; pick a class',
  makeABayOf: (lake: string) => `Make a bay of ${lake}`,
  demote: 'Demote to landmark',
  keptOf: (kept: string, of: string) => `${kept} of ${of}`,
  /** "0 % · 40 m off": a holder that holds none of it, and how far off it lies. */
  off: (distance: string) => `${distance} off`,

  // ── Invented ──────────────────────────────────────────────────────────────────────────────────────
  /** A bay whose holders aren't measured yet (`notRecorded`): the job is on its way. */
  beingMeasured: 'Being measured',
  notTouching: 'not touching',
  isABay: 'A bay itself, so it can’t hold one',
  /** *Reports* under *As a bay of …*: how many move with the bay ("2, both move with it"). */
  reportsMove: (n: number, capped: boolean) =>
    capped
      ? `At least ${n}, all move with it`
      : n === 0
        ? 'None to move'
        : n === 1
          ? '1, which moves with it'
          : n === 2
            ? '2, both move with it'
            : `${n.toLocaleString('en-US')}, all move with it`,
  /** The fold into a bay the lake already holds (D323). */
  foldInto: (lake: string, bay: string) => `Fold into ${lake}’s ${bay}`,
  foldWords: (bay: string) =>
    `${bay} is already there: no second bay, the reports re-filed under it`,
  fold: 'Fold',
  /** Who could hold it, before a parent is picked or where none can be. */
  noCandidates: 'Nothing we carry lies near enough to hold it.',
  candidatesFailed: 'Who could hold it couldn’t be read',
  candidatesLoading: 'Looking for bodies that could hold it',
  /** More candidates than the read names (it names at most twelve, by prominence). */
  moreCandidates: 'More lie nearby: these are the most prominent.',
  /** Who held it, once decided: the holders the measure found. */
  heldBy: 'Held by',
  noneHeld: 'Nothing we carry held any of it',
  /** The legend's rows: the bay, the holder picked, the other candidates. */
  legendBay: (name: string, acres: string) => `${name} · ${acres}`,
  legendPicked: (name: string) => `${name} · the shore`,
  /** The class menu under *Not a bay*. */
  notABayMenu: 'Not a bay: pick its class',
  pickAParent: 'Pick a body to hold the bay',
  /** The bar's name, and each lever's tooltip. */
  bar: 'Orphan bay',
  whatMake: (lake: string) =>
    `Makes the bay part of ${lake}, clipped to its shore; the bay’s reports move with it.`,
  whatDemote: (lake: string) =>
    `Makes it a named point on ${lake}; the bay’s own outline goes, its reports move to the lake.`,
  whatNotABay: 'Keeps it a body of its own under the class you pick.',
  whatFold: (bay: string) => `Folds it into ${bay}, which the lake already holds; no new bay.`,
  /** The receipts (what the decision does, present tense) and the refusal's subject. */
  receiptMade: (lake: string) => `Is a bay of ${lake} now`,
  receiptDemoted: (lake: string) => `Is a landmark on ${lake} now`,
  receiptReclassed: (cls: string) => `Stays its own body, as ${cls}`,
  receiptFolded: (bay: string) => `Folded into ${bay}`,
  receiptMergeDetail: 'Undo puts the bay back as it was.',
  receiptSettled: 'Settled until its outline changes',
  theDecision: 'The decision',
  /** A refusal said once in the body: the verb, then the server's sentence. */
  refused: (verb: string, why: string) => `${verb}: ${why}`,
} as const;
