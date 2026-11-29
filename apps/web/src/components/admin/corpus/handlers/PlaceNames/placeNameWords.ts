import type { CorpusNameDismissReason } from '@skating/core';

/**
 * Board 4.7's words, and every word the board did not supply (marked *invented*, for the copy pass).
 * Nothing here says anything about the ice (D3): a place name is a question about the record — which
 * lake the community's emails mean, how they spell it — never about conditions on the water. The
 * emails are counted, never quoted (L5a).
 */
export const PLACE_NAME_WORDS = {
  // ── From the board ──────────────────────────────────────────────────────────────────────────────────
  emails: 'Emails',
  allOnSkatingDays: 'All on skating days',
  onSkatingDays: (n: number) => `${n.toLocaleString('en-US')} on skating days`,
  seenIn: 'Seen in',
  states: (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? 'state' : 'states'}`,
  spellings: 'Spellings',
  addASpelling: 'Add a spelling',
  spellingsAssist: 'The chosen spelling names the landmark; any others become its aliases.',
  whichLake: 'Which lake',
  theLakesItMet: 'The lakes it met',
  anotherLake: 'Another lake',
  searchAnyBody: 'Search any body',
  set: (lake: string) => `Set ${lake}`,
  dismiss: 'Dismiss',
  dismissAs: 'Dismiss as',
  suggested: 'Suggested',
  fromTheEmails: 'From the emails',
  pickALake: 'Pick a lake',
  met: (n: number) => `Met ${n.toLocaleString('en-US')} ${n === 1 ? 'lake' : 'lakes'}`,
  alreadyNamed: 'Already named',
  onLakes: (n: number) => `On ${n.toLocaleString('en-US')} ${n === 1 ? 'lake' : 'lakes'}`,
  otherSpellings: (n: number) =>
    `${n.toLocaleString('en-US')} other ${n === 1 ? 'spelling' : 'spellings'}`,
  skated: (n: number) => `${n.toLocaleString('en-US')} skated`,
  placeItInBody: 'Place it in Body',
  /** The board's short reasons, the menu's words. */
  reasons: {
    not_a_place: 'Not a place',
    a_water_body: 'A water body',
    outside_region: 'Outside the region',
    too_vague: 'Too vague',
    other: 'Other',
  } satisfies Record<CorpusNameDismissReason, string>,

  // ── Invented ──────────────────────────────────────────────────────────────────────────────────────
  noneOnSkatingDays: 'None on skating days',
  noStates: 'No state on file',
  /** A name the emails met on no lake: the moderator finds it one. */
  noLakeMet: 'No lake met',
  setBy: (name: string) => `Set by ${name}`,
  placedBy: (name: string) => `Placed by ${name}`,
  dismissedBy: (name: string) => `Dismissed by ${name}`,
  someone: 'someone no longer here',
  placed: 'Placed',
  dismissed: 'Dismissed',
  /** The chips. */
  theName: 'The landmark’s name',
  makeTheName: (spelling: string) => `Make “${spelling}” the name`,
  removeSpelling: (spelling: string) => `Not this place: remove “${spelling}”`,
  emailCount: (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? 'email' : 'emails'}`,
  newSpelling: 'A new spelling',
  /** The lake cards. */
  pickTheLake: 'Pick the lake it is on',
  now: 'Now',
  searchFailed: 'The search didn’t load',
  searchNone: 'No body by that name',
  searching: 'Searching',
  /** The dismissed name's reason, said in the body. */
  dismissedAs: (reason: string) => `Dismissed as ${reason.toLowerCase()}`,
  reopen: 'Reopen',
  /** The bar's name, and each button's tooltip. */
  bar: 'Place name',
  whatSet: 'Puts the name on this lake: it waits there to be placed in the Body console.',
  whatDismiss: 'Takes the name out of the open list, with the reason picked.',
  whatReopen: 'Puts the name back in the open list.',
  /** The receipts (what the decision does, present tense). */
  receiptSet: (name: string, lake: string) => `“${name}” is on ${lake}`,
  receiptSetDetail: 'It waits there to be placed in the Body console.',
  receiptDismissed: (name: string) => `“${name}” is dismissed`,
  receiptReopened: (name: string) => `“${name}” is open again`,
  receiptNamed: (name: string) => `“${name}” is the name now`,
  receiptRemoved: (spelling: string) => `“${spelling}” is no longer a spelling`,
  receiptAdded: (spelling: string) => `“${spelling}” is a spelling now`,
  receiptSpellingsDetail: 'The other spellings stay aliases.',
  theDecision: 'The decision',
  theSpellings: 'The spellings',
  /** A refusal said once in the body: the verb, then the server's sentence. */
  refused: (verb: string, why: string) => `${verb}: ${why}`,
  /** The list's mentions, for a reader. */
  mentionsLabel: (n: number, skated: number) =>
    `${n.toLocaleString('en-US')} ${n === 1 ? 'email' : 'emails'}, ${skated.toLocaleString('en-US')} skated`,
  /** A lake card's outline, for a reader. */
  lakeThumb: (name: string) => `The outline of ${name}`,
} as const;
