import { type ClaimSource, waterBodyClassLabel, waterBodyDisplayName } from '@skating/core';

import type { CompareRow } from '@/components/kit/compare-table';
import { sharePercent } from '@/components/kit/overlap-gauge';

import { CATALOG_TAGS } from '../../../body/tabs/names/namesModel';
import type { CorpusItemOf } from '../../corpusTypes';
import { acresText, attachedWords, queuedWords, raisedAgainWords, TASK_WORDS } from '../taskFacts';
import { DRAWN_TAG, PAIR_FIELD_WORDS, DUPLICATE_WORDS as W } from './duplicateWords';

/**
 * **Board 4.1's facts, from the item alone** — pure, so every rule is tested without a page. The
 * item is `corpusTasks.item`'s Duplicates view (`DuplicatesItemFacts` over the frame's base): a
 * **pair** (A, the task's body; B, its paired body), a **solo** flagged body with no partner on file,
 * or a **Catalog twice** body (one catalog's feature the merge folded in twice). Every verb is read
 * from `can` (absent: not this lane's; a sentence: refused, never a button; `null`: allowed), and
 * every fact the item holds as not recorded is said so, never guessed.
 */

export type DuplicatesItem = CorpusItemOf<'duplicates'>;
export type PairSideView = DuplicatesItem['a'];
export type DuplicateVerb = 'keepA' | 'keepB' | 'notDuplicates' | 'looksRight';
export type Side = 'a' | 'b';

/** A lever the bar draws: the verb, its words, its key and its tooltip. */
export type DuplicateLever = {
  verb: DuplicateVerb;
  label: string;
  hotkey: 'A' | 'B' | 'N' | 'L';
  what: string;
};

/** The lane's verbs in the bar's order (the board's *Keep A · Keep B · Not duplicates*). */
export const DUPLICATE_VERBS: readonly DuplicateVerb[] = [
  'keepA',
  'keepB',
  'notDuplicates',
  'looksRight',
];

/** The verbs that need both sides on file: a solo or *Catalog twice* task never draws them. */
const PAIR_VERBS: ReadonlySet<DuplicateVerb> = new Set(['keepA', 'keepB', 'notDuplicates']);

const VERB_LABEL: Record<DuplicateVerb, string> = {
  keepA: W.keepA,
  keepB: W.keepB,
  notDuplicates: W.notDuplicates,
  looksRight: W.looksRight,
};

/** A side's name as the page says it ("Unnamed water" for a body with none). */
export const sideName = (side: Pick<PairSideView, 'name'>): string =>
  waterBodyDisplayName(side.name);

/**
 * The tag a side's source wears: the catalog's caps (`OSM`), or *Drawn* for a skater's drawing;
 * `null` where the side doesn't carry it (a row's B is read from its library row, which holds no
 * catalog, GR5) — drawn blank, never a guessed tag.
 */
export function sourceTag(source: ClaimSource | 'user' | null): string | null {
  if (source === null) return null;
  return source === 'user' ? DRAWN_TAG.toUpperCase() : CATALOG_TAGS[source];
}

/** A side's letter with its catalog ("A (OSM)"), or the letter alone where the tag isn't carried. */
const sideWithTag = (letter: Side, side: Pick<PairSideView, 'source'>): string => {
  const tag = sourceTag(side.source);
  return tag === null ? letter.toUpperCase() : `${letter.toUpperCase()} (${tag})`;
};

const isOpen = (item: Pick<DuplicatesItem, 'decided'>) => item.decided === null;
const hasPair = (item: Pick<DuplicatesItem, 'b'>) => item.b !== null;

/** Whether the verb may be drawn on this task: the lane's, allowed, and (a pair's) with both sides. */
export function offered(
  item: Pick<DuplicatesItem, 'can' | 'decided' | 'b'>,
  verb: DuplicateVerb,
): boolean {
  if (!isOpen(item) || item.can[verb] !== null) return false;
  return !PAIR_VERBS.has(verb) || hasPair(item);
}

/** The bar's levers, in its order: every verb `can` allows on this task, nothing refused. */
export function leversOf(item: DuplicatesItem): DuplicateLever[] {
  // Each side by its letter and catalog: the two often share a name.
  const a = sideWithTag('a', item.a);
  const b = item.b === null ? 'B' : sideWithTag('b', item.b);
  const what: Record<DuplicateVerb, string> = {
    keepA: W.whatKeep(a, b),
    keepB: W.whatKeep(b, a),
    notDuplicates: W.whatNotDuplicates,
    looksRight: W.whatLooksRight,
  };
  const hotkey: Record<DuplicateVerb, DuplicateLever['hotkey']> = {
    keepA: 'A',
    keepB: 'B',
    notDuplicates: 'N',
    looksRight: 'L',
  };
  return DUPLICATE_VERBS.filter((v) => offered(item, v)).map((verb) => ({
    verb,
    label: VERB_LABEL[verb],
    hotkey: hotkey[verb],
    what: what[verb],
  }));
}

/**
 * What the item refuses, said once in the body so an absent button is never a mystery: every
 * lane verb with a sentence, grouped by its sentence (one line when they share one). Nothing once
 * decided, and nothing for a verb a solo task can't take anyway.
 */
export function refusalsSaid(item: Pick<DuplicatesItem, 'can' | 'decided' | 'b'>): string[] {
  if (!isOpen(item)) return [];
  const byWhy = new Map<string, string[]>();
  for (const verb of DUPLICATE_VERBS) {
    const answer = item.can[verb];
    if (typeof answer !== 'string') continue;
    if (PAIR_VERBS.has(verb) && !hasPair(item)) continue;
    byWhy.set(answer, [...(byWhy.get(answer) ?? []), VERB_LABEL[verb]]);
  }
  if (byWhy.size === 1) return [...byWhy.keys()];
  return [...byWhy].map(([why, verbs]) => W.refused(verbs.join(', '), why));
}

/** The overlap as the board writes it ("91 %"), floored so it never claims more; `null` unmeasured. */
export function overlapWords(overlap: number | null): string | null {
  return overlap === null ? null : `${sharePercent(overlap)} %`;
}

/** A side's acres as the board writes them ("3,052 ac"), or `null` with none on file. */
const sideAcres = (side: Pick<PairSideView, 'acres'>): string | null =>
  side.acres === null ? null : `${acresText(side.acres)} ac`;

/** The legend's rows: each side, its catalog and its acres ("A · OSM · 3,052 ac"). */
export function legendLabels(item: Pick<DuplicatesItem, 'a' | 'b'>): { a: string; b: string } {
  return {
    a: W.legendSide('A', sourceTag(item.a.source), sideAcres(item.a)),
    b: item.b === null ? '' : W.legendSide('B', sourceTag(item.b.source), sideAcres(item.b)),
  };
}

/** The map's caption: the overlap as flagged, or that none was measured. */
export const overlapCaption = (item: Pick<DuplicatesItem, 'overlap'>): string => {
  const pct = overlapWords(item.overlap);
  return pct === null ? W.overlapNotMeasured : W.overlap(pct);
};

/** The fields the server compared, the mono ones written as figures. */
const MONO = new Set(['source', 'externalId', 'acres']);

/**
 * *Side by side*: each compared field as the server sent it (both sides' words, and whether they
 * differ — a field that agrees is lit), then what hangs on each side.
 */
export function compareRows(item: DuplicatesItem): CompareRow[] {
  const rows: CompareRow[] = item.sideBySide.map((r) => ({
    label: PAIR_FIELD_WORDS[r.field],
    cells: [
      { value: r.a, same: !r.differs, mono: MONO.has(r.field) },
      { value: r.b, same: !r.differs, mono: MONO.has(r.field) },
    ],
  }));
  const attachedA = attachedWords(item.attached);
  const attachedB = item.attachedB === null ? W.nothing : attachedWords(item.attachedB);
  rows.push({
    label: W.attached,
    cells: [{ value: attachedA }, { value: attachedB }],
  });
  return rows;
}

/** "2 of 14 fields differ": over the fields the server compared. */
export function differWords(item: Pick<DuplicatesItem, 'sideBySide'>): string {
  const n = item.sideBySide.filter((r) => r.differs).length;
  return W.fieldsDiffer(n, item.sideBySide.length);
}

/** *Kept either way*, from the merge's own rule: one line, its parts as the server words them. */
export function keptLine(item: Pick<DuplicatesItem, 'keptEitherWay'>): string | null {
  if (item.keptEitherWay.length === 0) return null;
  return `${W.keptEitherWay}: ${item.keptEitherWay.join('; ')}.`;
}

/** *Why they are one body*: the server's words, or not recorded where no reason is stored. */
export function whyWords(item: Pick<DuplicatesItem, 'why'>): {
  kicker: string | null;
  words: string;
} {
  const reason = item.why.reason;
  if (reason === null && item.why.words.trim() === '') {
    return { kicker: null, words: W.whyNotRecorded };
  }
  return { kicker: reason === null ? null : W.reason[reason], words: item.why.words };
}

/**
 * *Also on this body*: its open asks and the campaign that queued it — and, for a lone body (no B
 * to compare against), what hangs on it, which a pair's *Side by side* says instead.
 */
export function alsoRows(
  item: Pick<DuplicatesItem, 'attached' | 'raisedBy' | 'b'>,
  timeZone?: string,
): { label: string; value: string }[] {
  const asks = item.attached.asks;
  return [
    ...(item.b === null ? [{ label: W.attached, value: attachedWords(item.attached) }] : []),
    {
      label: W.asks,
      value:
        asks === 0
          ? TASK_WORDS.noneOnFile
          : `${asks.toLocaleString('en-US')}${item.attached.capped ? '+' : ''}`,
    },
    { label: W.queued, value: queuedWords(item.raisedBy, timeZone) },
  ];
}

/** *Catalog twice*: what the merge folded in, a row a feature; `null`: not recorded. */
export function foldedRows(
  item: Pick<DuplicatesItem, 'absorbed'>,
): { label: string; value: string }[] | null {
  if (item.absorbed === null) return null;
  return item.absorbed.map((f) => ({
    label: CATALOG_TAGS[f.source],
    value: [f.externalId, f.acres === null ? null : `${acresText(f.acres)} ac`]
      .filter((p): p is string => p !== null)
      .join(' · '),
  }));
}

/** The kicker over a lone body (solo, *Catalog twice*): "Littleton, NH · Lake or pond · 3,052 ac". */
export function bodyLine(body: DuplicatesItem['body']): string {
  return [
    body.place,
    waterBodyClassLabel(body.cls),
    body.acres === null ? null : `${acresText(body.acres)} ac`,
  ]
    .filter((p): p is string => p !== null && p !== '')
    .join(' · ');
}

/** A side's line in the pane: its name, where, its catalog. */
export function sideLine(side: PairSideView): { name: string; place: string; tag: string | null } {
  return { name: sideName(side), place: side.place, tag: sourceTag(side.source) };
}

/** The *asked again* note (D306): what the pair's evidence holds changed since it was settled. */
export const raisedAgainNote = (item: Pick<DuplicatesItem, 'raisedAgain'>, timeZone?: string) =>
  raisedAgainWords(item.raisedAgain, 'the catalogs’ pairing', timeZone);

/** The body a decision lands on: a merge's loser (the row it writes), else A. */
export function landingBody(item: Pick<DuplicatesItem, 'a' | 'b'>, verb: DuplicateVerb): string {
  if (verb === 'keepA' && item.b !== null) return item.b.id;
  if (verb === 'keepB') return item.a.id;
  return item.a.id;
}

/** The receipt a landed decision raises (present tense), and the audit verb a merge's Undo reads. */
export function receiptOf(
  item: Pick<DuplicatesItem, 'a' | 'b'>,
  verb: DuplicateVerb,
): { title: string; description?: string; action?: string } {
  switch (verb) {
    case 'keepA':
      return {
        title: W.receiptKeeps('A', 'B'),
        description: W.receiptMergeDetail,
        action: 'merge_waterbody',
      };
    case 'keepB':
      return {
        title: W.receiptKeeps('B', 'A'),
        description: W.receiptMergeDetail,
        action: 'merge_waterbody',
      };
    case 'notDuplicates':
      return { title: W.receiptDistinct('A', 'B'), description: W.receiptDistinctDetail };
    case 'looksRight':
      return { title: W.receiptLooksRight(sideName(item.a)), description: W.receiptSettled };
  }
}
