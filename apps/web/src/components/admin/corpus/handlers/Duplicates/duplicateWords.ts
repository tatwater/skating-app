import type { DedupReason, PairField } from '@skating/core';

/**
 * Board 4.1's words, and every word the board did not supply (marked *invented*, for the copy
 * pass). Nothing here says anything about the ice (D3): a duplicate is a question about the record
 * — whether two entries are one body — never about what its ice is like.
 */
export const DUPLICATE_WORDS = {
  // ── From the board ──────────────────────────────────────────────────────────────────────────────────
  openInBody: (side: 'A' | 'B') => `Open ${side} in Body`,
  openBody: 'Open in Body',
  why: 'Why they are one body',
  sideBySide: 'Side by side',
  fieldsDiffer: (n: number, of: number) => `${n} of ${of} fields differ`,
  keptEitherWay: 'Kept either way',
  alsoOnThisBody: 'Also on this body',
  keepA: 'Keep A',
  keepB: 'Keep B',
  notDuplicates: 'Not duplicates',
  overlap: (pct: string) => `Overlap ${pct}`,
  attached: 'Attached',
  nothing: 'Nothing',

  // ── Invented ──────────────────────────────────────────────────────────────────────────────────────
  /** The pane head's kicker for each shape: a pair, one flagged body, one catalog's feature twice. */
  title: { pair: 'Pair', solo: 'Flagged body', sameSource: 'Catalog twice' },
  /** *Looks right*: a solo or a *Catalog twice* task settled with nothing changed (7a's *Keep*). */
  looksRight: 'Looks right',
  /** A pair the flag measured no overlap for (a catalog id or a reconciliation flagged it). */
  overlapNotMeasured: 'Overlap not measured',
  /** The legend's row for a side: "A · OSM · 3,052 ac". */
  legendSide: (side: 'A' | 'B', tag: string | null, acres: string | null) =>
    [side, tag, acres].filter((p): p is string => p !== null).join(' · '),
  /** *Why* before the flag's reason is recorded (a pair flagged before 7b stored it). */
  whyNotRecorded: 'Not recorded: this pair was flagged before the reason was kept.',
  /** The flag's reason, as *Why*'s kicker says it. */
  reason: {
    'create-overlap': 'A skater’s drawing over a body we carry',
    'catalog-id': 'Two records with one catalog id',
    reconciliation: 'Found by the catalogs’ reconciliation',
    'import-overlap': 'The merge found the outlines overlap',
  } satisfies Record<DedupReason, string>,
  /** *Catalog twice*: what the merge folded into this body. */
  foldedIn: 'Folded in by the merge',
  foldedInNotRecorded: 'Not recorded until the next campaign',
  /** The solo shape: one body flagged with no partner on file. */
  soloLine:
    'Flagged as a possible duplicate, but no partner is on file any more. Looks right settles it.',
  sameSourceLine:
    'One catalog lists this water more than once, and the merge kept one entry. Looks right settles it.',
  /** *Also on this body*. */
  asks: 'Open asks',
  queued: 'Queued',
  /** The bar's name, and each button's tooltip. */
  bar: 'Duplicate',
  whatKeep: (kept: string, gone: string) =>
    `Keeps ${kept}; ${gone} is merged into it, its reports and places with it.`,
  whatNotDuplicates: 'Settles both as distinct bodies; neither is flagged again for this pair.',
  whatLooksRight: 'Settles the question with nothing changed.',
  /** The receipts (what the decision does, present tense) and the refusal's subject. */
  receiptKeeps: (kept: string, gone: string) => `Keeps ${kept}; ${gone} is merged into it`,
  receiptMergeDetail: 'Undo puts both back as they were.',
  receiptDistinct: (a: string, b: string) => `${a} and ${b} stay two bodies`,
  receiptDistinctDetail: 'Settled until a catalog pairs them again.',
  receiptLooksRight: (name: string) => `${name} stays as it is`,
  receiptSettled: 'Settled until a campaign flags it again',
  theDecision: 'The decision',
  /** A refusal said once in the body: the verb, then the server's sentence. */
  refused: (verb: string, why: string) => `${verb}: ${why}`,
  /** The rows' *Attached* line: each side's reports. */
  reportsOn: (n: number, side: 'A' | 'B') => `${n} on ${side}`,
  reportsLine: (parts: string) => `Reports ${parts}`,
  /** A row without a partner: what stands in B's line. */
  rowSolo: 'No partner on file',
  rowSameSource: 'One catalog, twice',
} as const;

/** The pill each tab's rows wear (the board's *near · susp · twice*). */
export const PILL_WORDS = {
  nearCertain: 'Near',
  suspected: 'Susp',
  catalogTwice: 'Twice',
} as const;

/**
 * Each compared field's label (*Side by side*, the rows' *What differs*), keyed by core's
 * `PAIR_FIELDS` through its type, so a field S4 adds or drops fails here until it has its words.
 */
export const PAIR_FIELD_WORDS: Record<PairField, string> = {
  name: 'Name',
  source: 'Source',
  externalId: 'External id',
  place: 'Place',
  states: 'States',
  cls: 'Class',
  acres: 'Acres',
  outline: 'Outline',
};

/** The tag a side's source wears: the catalog's caps, or *Drawn* for a skater's drawing. */
export const DRAWN_TAG = 'Drawn';
