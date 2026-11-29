/**
 * Board 4.10's words, and every word the board did not supply (marked *invented*, for the copy pass).
 *
 * **D3 (GR50).** A known feature is drawn every winter until someone demotes it — never a promise
 * about the ice; *on the map* and *off the map* are what the app draws, never a state of a lake. A
 * pattern is what was reported in past winters, never what will form. The board's sample note
 * (*"Thaws early here in late winter"*) is not used. `featureWords.test.ts` holds every entry here to
 * the banned stems.
 */

/** "3 of 4 winters" — what a pattern's record says (the board's). */
const winters = (seen: number, window: number) => `${seen} of ${window} winters`;

const plural = (n: number, one: string, many: string) =>
  `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

export const FEATURE_WORDS = {
  // ── From the board ──────────────────────────────────────────────────────────────────────────────────
  /** A card's source line: *From a pattern · 3 of 4 winters*. */
  fromPattern: (seen: number, window: number) => `From a pattern · ${winters(seen, window)}`,
  /** *From a pin · Jan 2026*: the month the pin was first reported. */
  fromPin: (month: string) => `From a pin · ${month}`,
  /** *Drawn by Sarah · Nov 2025*: who drew it, by first name, and the month. */
  drawnBy: (by: string | null, month: string) =>
    by === null ? `Drawn · ${month}` : `Drawn by ${by} · ${month}`,
  whereItCameFrom: 'Where it came from',
  sinceThen: 'Since then',
  shownWithIt: 'Shown with it',
  /** The chain's first link from a pattern: *5 pins from 4 people*. */
  pinsFrom: (pins: number, people: number) =>
    `${plural(pins, 'pin', 'pins')} from ${plural(people, 'person', 'people')}`,
  aPattern: 'A pattern',
  /** *Seen in 3 of 4 winters · first reported late Feb to Mar*. */
  seenIn: (seen: number, window: number, firstReported: string | null) =>
    firstReported === null
      ? `Seen in ${winters(seen, window)}`
      : `Seen in ${winters(seen, window)} · first reported ${firstReported}`,
  /** *Promoted · 28 Oct 2025*. */
  promotedOn: (day: string) => `Promoted · ${day}`,
  knownFeature: 'Known feature',
  /** The map's caption: *On the map since 28 Oct 2025*. */
  onTheMapSince: (day: string) => `On the map since ${day}`,
  /** A demoted feature's caption (invented): *Off the map since 15 Nov 2026*. */
  offTheMapSince: (day: string) => `Off the map since ${day}`,
  reasonLabel: 'Reason · kept in the history',
  reasonPlaceholder: 'Why this should come off the map',
  demote: 'Demote',
  /** The demote's line (GR49): a pattern in this season's pass goes back to Recurrence. */
  demoteToRecurrence: 'Off the map; the pattern goes back to Recurrence.',

  // ── Invented ──────────────────────────────────────────────────────────────────────────────────────
  /** A demoted card's last line: *Demoted · Dec 2026*. */
  demotedIn: (month: string) => `Demoted · ${month}`,
  /** The thumbnail's name for a reader. */
  thumb: (type: string, title: string) => `${type}, ${title}: its shape`,
  /** The chain's winters line under the pins: *2021–22 to 2024–25*, or one winter. */
  winterSpan: (first: string, last: string) => (first === last ? first : `${first} to ${last}`),
  /** The chain's first link from a pin: *A pin · Gas hole*. */
  aPin: (type: string) => `A pin · ${type}`,
  /** Under it: *Reported 9 Jan 2026 by Kim*. */
  reportedBy: (day: string, by: string | null) =>
    by === null ? `Reported ${day}` : `Reported ${day} by ${by}`,
  /** The chain's first link for a feature drawn by hand. */
  drawnByHand: 'Drawn by hand',
  /** Under it: who drew it and when. */
  drawnOn: (day: string, by: string | null) => (by === null ? day : `${day} · ${by}`),
  /** The chain's last link, on the map: drawn until someone demotes it (D3: never a promise). */
  drawnSince: 'Drawn every winter since, until someone demotes it',
  /** The chain's last link, off the map: *Demoted · 3 Dec 2026*. */
  demotedOn: (day: string) => `Demoted · ${day}`,
  offTheMap: 'Off the map',
  /** *Since then*, from the pattern's members' dates (GR41). */
  since: (pins: number, latest: string | null) =>
    pins === 0
      ? 'No pin has joined the pattern since.'
      : latest === null
        ? `${plural(pins, 'more pin', 'more pins')} joined the pattern.`
        : `${plural(pins, 'more pin', 'more pins')} joined the pattern; the newest first reported ${latest}.`,
  /** *Since then* for a pattern computed before its members' dates were kept. */
  sinceNotRecorded: 'Not recorded: this pattern was computed before its pins’ dates were kept.',
  /** *Shown with it* with no note: the map shows its kind alone. */
  noNote: 'No note: the map shows its kind alone.',
  /** The demote's line (GR49), for a pattern no pass holds this season. */
  demoteWaits: 'Off the map; the pattern waits for next July’s pass.',
  /** The demote's line for a feature from a pin. */
  demoteFromPin: 'Off the map; the pin it came from stays on record.',
  /** The demote's line for a feature drawn by hand. */
  demoteDrawn: 'Off the map; it can be put back from Demoted.',
  reactivate: 'Reactivate',
  /** *Reactivate*'s line (GR46). */
  whatReactivate: 'Back on the map, with the links it had put back wherever they are still free.',
  reactivateLabel: 'Reason · optional, kept in the history',
  reactivatePlaceholder: 'Why it goes back on the map',
  /** Why it came off, under a demoted feature's chain. */
  demotedWhy: (by: string | null, reason: string | null) =>
    [by === null ? null : `By ${by}`, reason].filter((p) => p !== null && p !== '').join(': '),
  bar: 'Known feature actions',
  theDecision: 'The decision',
  /** The receipts, in the present tense. */
  receiptDemoted: (title: string) => `${title} is off the map`,
  receiptReactivated: (title: string) => `${title} is back on the map`,
  /** The map's key for the feature's shape. */
  mapKey: (type: string) => type,
} as const;
