/**
 * Board 4.2's words, and every word the board did not supply (marked *invented*, for the copy pass).
 * Nothing here says anything about the ice (D3): a name conflict is about what a body is called,
 * never about what its ice is like. The emails' facts (B01-7c, D325) count mentions of a spelling,
 * never what anyone wrote.
 */
export const NAME_WORDS = {
  // ── From the board ──────────────────────────────────────────────────────────────────────────────────
  title: 'Name conflict',
  kind: 'Kind',
  split: { different: 'Different', oneLetter: 'One letter', qualifier: 'Qualifier' },
  openInBody: 'Open in Body',
  search: 'Search',
  searchFinds: 'Finds it by either name already',
  attached: 'Attached',
  catalogs: 'Catalogs',
  /** Every catalog behind every spelling is recorded, and these many drew the body. */
  allAgree: (n: number) =>
    n === 2 ? 'Both agree it is one body' : `All ${COUNT_WORDS[n] ?? n} agree it is one body`,
  neighbors: 'Neighbors',
  queued: 'Queued',
  theNames: 'The names',
  shownNow: 'Shown now',
  suggested: 'Suggested',
  from: 'From',
  rank: 'Rank',
  elsewhere: 'Elsewhere',
  onlyOne: 'The only body named this',
  othersCarry: (n: string) =>
    n === '1' ? '1 other body carries it' : `${n} other bodies carry it`,
  onceShows: (name: string) => `Once ${name} shows`,
  displays: 'Displays',
  alias: 'Alias',
  stillFound: (names: string) => `${names}, still found by search`,
  campaigns: 'Campaigns',
  undo: 'Undo',
  inHistory: 'In the body’s history',
  inTheApp: 'In the app',
  displayInstead: (name: string) => `Display “${name}” instead`,
  emails: 'Emails',

  // ── B01-7c, the emails (the board's, amended by D325: winters, not months; no strip) ─────────────
  /** A spelling the emails use for this body: "9 mentions, the last in 2025–26". */
  mentions: (total: number, winter: string) =>
    `${total.toLocaleString('en-US')} ${total === 1 ? 'mention' : 'mentions'}, the last in ${winter}`,
  /** A spelling the emails never use: "Never, in the 3 winters the emails cover". */
  never: (winters: number) =>
    winters === 1
      ? 'Never, in the one winter the emails cover'
      : `Never, in the ${winters.toLocaleString('en-US')} winters the emails cover`,
  /** Never, before the span is read back (a load with no run row on file): invented. */
  neverAtAll: 'Never, in the emails on file',
  /** Another body in the state carries the spelling, so its mentions can't be tied to this one. */
  cantTell: (name: string) => `The emails can’t tell which ${name} they mean`,

  // ── Invented ──────────────────────────────────────────────────────────────────────────────────────
  /** *From* for a spelling more than one catalog publishes: the first written out, the rest tagged. */
  via: (first: string, rest: string) => `${first}, via ${rest}`,
  and: ' and ',
  /** Keeping the shown name: the bar's button, and its section's title. */
  keep: (name: string) => `Keep “${name}”`,
  /** A pick made before the body was renamed: no lever until a new pick. */
  movedUnderPick: (name: string) =>
    name.trim()
      ? `This body’s name changed to “${name}”. Pick again.`
      : 'This body’s name was cleared. Pick again.',
  onceKept: (name: string) => `Once ${name} is kept`,
  asNow: (name: string) => `${name}, as now`,
  /** D306: a settled name holds until a catalog's spellings change, then it is asked again. */
  holds: 'Holds until a catalog renames it',
  /** What changed when a settled name is asked again (D306). */
  spellingChanged: 'a catalog’s spelling',
  /** The bar's name, and its button's tooltip. */
  bar: 'Name conflict',
  whatDisplay: 'Displays the picked name; the shown one stays an alias, found by search.',
  whatKeep: 'Keeps the shown name; the other stays a claim, found by search.',
  /** The choice group's name for a reader. */
  pickAName: 'Pick the name to display',
  /** The receipts (what the decision does, present tense) and the refusal's subject. */
  receiptDisplays: (name: string) => `Displays “${name}”`,
  receiptKeeps: (name: string) => `Keeps “${name}”`,
  receiptAlias: (name: string) => `“${name}” stays an alias, found by search`,
  receiptSettled: 'Settled until a catalog’s spelling changes',
  theDecision: 'The decision',
  /** The pictures of the skater app (alt text). */
  appTitle: (name: string) => `The skater app’s title for the body: ${name}`,
  appSearch: (typed: string, name: string) => `The skater app’s search: “${typed}” finds ${name}`,
  also: 'Also',
} as const;

const COUNT_WORDS: Readonly<Record<number, string>> = {
  3: 'three',
  4: 'four',
  5: 'five',
  6: 'six',
};
