import { AUTOMERGE_MIN_FOOTPRINT_IOU, winterWords } from '@skating/core';

/**
 * **Hazard merges' words** (Co2; the board *Corpus · Hazard merges*), invented for the founder's copy
 * pass and kept here so it is one file. People are named by first name in the list and in full in
 * the inspector; times are the viewer's (`shell/timeWords`). Nothing here says or implies anything
 * about the ice (D3): a merge is two drawings folded into one, the map draws what was drawn, and
 * *on the map* is where a pin is drawn, never what the ice is.
 */

/** The bar as a percentage: *50 %*. */
const BAR = Math.round(AUTOMERGE_MIN_FOOTPRINT_IOU * 100);

export const MERGES_WORDS = {
  /** The sidebar's group, and the lane. */
  group: 'All season',
  lane: 'Hazard merges',
  /** The count line under the title. */
  why: 'the app no longer folds pins by itself',
  whyAlone: 'The app no longer folds pins by itself',
  noneYet: 'No merges yet',
  merges: (n: string, one: boolean) => `${n} ${one ? 'merge' : 'merges'}`,
  /** The winter picker. */
  season: (year: number) => `Winter ${winterWords(year)}`,
  seasonPicker: 'Winter',
  /** The tabs. */
  tabs: { all: 'All', merged: 'Still merged', unmerged: 'Unmerged' },
  tabsLabel: 'State',
  /** The list's heads and cells. */
  headHazard: 'Hazard',
  headState: 'State',
  headMerged: 'Merged',
  overlap: (pct: number) => `${pct} % overlap`,
  overlapNotRecorded: 'overlap not recorded',
  merged: 'Merged',
  unmerged: 'Unmerged',
  pinErased: 'Pin erased',
  confirms: (n: number) => `${n} ${n === 1 ? 'confirm' : 'confirms'}`,
  lakeNotRecorded: 'A lake not on record',
  lakeUnlisted: 'A lake no longer listed',
  /** The list's end: every row in, or none. */
  endAll: (n: number) => `All ${n}`,
  endNone: 'None yet',
  endNoneThere: 'None that winter',
  endNoneTab: { merged: 'None still merged', unmerged: 'None unmerged' },
  loadingMore: 'Loading more',
  /** The inspector with nothing open, on an empty winter. */
  emptyTitle: 'Nothing has been folded together this season',
  emptyTitlePast: 'Nothing was folded together that season',
  emptyWhat: `The app used to fold two pins of related kinds that overlapped by half or more. It doesn’t anymore: a pin stays its own unless the person who saw it says it’s the same one. Pairs folded before that are listed here.`,
  /** The inspector. */
  kicker: 'Hazard merge',
  kept: 'Kept',
  folded: 'Folded in',
  firstSeen: 'First seen',
  seen: 'Seen',
  confirmsKey: 'Confirms',
  now: 'Now',
  theMerge: 'The merge',
  mergedKey: 'Merged',
  asDrawnBy: (name: string) => `as ${name} drew it`,
  asItWasDrawn: 'as it was drawn',
  overlapKey: 'Overlap',
  overlapValue: (pct: number) => `${pct} %`,
  foldsAt: `they folded at ${BAR} % or more`,
  stateKey: 'State',
  ifUnmerged: 'If it’s unmerged',
  mapKey: 'Map',
  warningKey: 'Warning',
  againKey: 'Again',
  recurrenceKey: 'Recurrence',
  unmergedSection: 'Unmerged',
  byKey: 'By',
  whenKey: 'When',
  reasonKey: 'Reason',
  /** The kept pin's confirms while merged, and either pin's once apart. */
  keptConfirms: (n: number) => (n === 0 ? 'None yet' : `${n}, all on this pin`),
  foldedConfirms: (n: number) => (n === 0 ? 'None of its own' : `${n} of its own`),
  /** Where a pin is drawn now. */
  nowMerged: 'On the map, both outlines as one',
  nowOwn: 'On the map, its own outline',
  nowInside: (name: string) => `Inside ${name}’s pin`,
  nowInsideUndrawn: (name: string) => `Inside ${name}’s pin, which isn’t on the map`,
  nowInsideErased: 'Inside an erased pin, so not on the map',
  nowBack: 'Back on the map as its own pin',
  nowOffSince: (day: string) => `Off the map since ${day}`,
  nowHidden: 'Hidden from skaters by a moderator',
  nowWithdrawn: 'Withdrawn by its author',
  erased: 'Erased after its author withdrew it',
  nothingLeft: 'Nothing left to unmerge',
  /** What an unmerge does, this winter and a past one. */
  // The kept pin may hold other pins folded into it: never promised back to its own drawing.
  ifMap: 'Both pins, apart',
  ifMapOne: (name: string) => `Only ${name}’s pin`,
  ifMapNone: 'Neither pin is drawn',
  ifWarning: (name: string) => `Nothing comes off: ${name}’s outline comes back as ${name}’s pin`,
  ifWarningOff: (name: string, why: string) =>
    `${name}’s outline comes off the map (their pin is ${why}): where only it reached is no longer marked`,
  ifWarningOn: (name: string) =>
    `Nothing comes off: ${name}’s outline goes on the map as ${name}’s pin`,
  ifWarningNone: 'Nothing on the map changes',
  ifConfirms: (name: string) => `Stay on ${name}’s pin`,
  ifConfirmsGone: 'Went with the erased pin',
  /** Why a pin isn't drawn on its own. */
  whyHidden: 'hidden by a moderator',
  whyWithdrawn: 'withdrawn by its author',
  whyArchived: 'archived',
  whyOffSince: (day: string) => `off the map since ${day}`,
  whyErased: 'erased',
  ifAgain: 'Won’t be folded together again',
  ifMapPast: (day: string) => `Neither comes back: last season’s pins left it on ${day}`,
  ifRecurrence: (name: string) => `Counts ${name}’s pin on its own when it’s next computed`,
  /** Someone with no profile on record; a pin whose author is unknown. */
  nobody: 'Not on record',
  /** The second pin's owner, when no name is on record. */
  theSecond: 'the second',
  theFirst: 'the first',
  unmergedByUnknown: 'Not on record',
  /** The map's legend. */
  legendKept: (name: string) => `Kept · ${name}’s pin`,
  legendFolded: (name: string) => `Folded in · ${name}’s pin`,
  legendNow: 'On the map now · as one pin',
  legendThen: 'As it was shown · one pin',
  legendOwn: (name: string) => `${name}’s pin · its own outline`,
  legendOwnAgain: (name: string) => `${name}’s pin · its own outline again`,
  legendNowTwo: 'On the map now · two pins',
  legendNowOne: 'On the map now · one pin',
  legendErased: 'Folded in · erased, not drawn',
  /** The bar: Unmerge, then the reason and the confirm. */
  unmerge: 'Unmerge',
  /** What the press does, from each pin's state; the bar says it before the reason opens and at the confirm. */
  whatBoth: 'Both pins go back on the map apart, and won’t be folded again.',
  whatKeptOnly: (kept: string, folded: string) =>
    `Only ${kept}’s pin stays on the map; ${folded}’s outline comes off. They won’t be folded again.`,
  whatFoldedOnly: (folded: string) =>
    `${folded}’s pin goes back on the map on its own, and they won’t be folded again.`,
  whatNeither:
    'Neither pin is drawn after; they stand apart on the record and won’t be folded again.',
  whatPast: 'They stand apart on the record, and won’t be folded again.',
  whatOpen: (what: string) => `Open the reason and the confirm. ${what}`,
  cancel: 'Cancel',
  reasonLabel: 'Reason · optional · kept in the history',
  reasonPlaceholder: 'Why these are two hazards',
  /** What the history keeps when no reason is typed (the audit row needs one). */
  noReason: 'No reason given',
  barLabel: 'Merge actions',
  /** The receipt. */
  receipt: (type: string, lake: string) => `Unmerged · ${type} on ${lake}`,
  receiptWhat: 'Both pins are back on the map',
  receiptKeptOnly: (kept: string, folded: string) =>
    `Only ${kept}’s pin is on the map; ${folded}’s outline came off`,
  receiptFoldedOnly: (folded: string) => `${folded}’s pin is back on the map`,
  receiptWhatPast: 'Both pins stand apart on the record',
  notSavedWhat: 'The unmerge',
  /** Reads that failed: a toast each, with Try again. */
  listFailed: 'The hazard merges didn’t load.',
  itemFailed: 'This merge didn’t load.',
  mapFailed: 'The map for this merge didn’t load.',
  countFailed: 'The season’s count didn’t load.',
  missing: 'That merge isn’t on record.',
  /** Accessible names. */
  listLabel: 'Hazard merges',
  inspectorLabel: 'Merge',
  backToList: 'Back to the list',
} as const;
