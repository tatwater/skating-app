import { PAIR_FIELDS, WATER_BODY_CLASS_LABELS, waterBodyDisplayName } from '@skating/core';

import { sharePercent } from '@/components/kit/overlap-gauge';
import { ageInWords } from '@/lib/ages';

import { type CorpusRowOf, type CorpusRowView, isTaskView, itemRefOf } from '../corpusTypes';
import { BAY_WORDS } from '../handlers/Bays/bayWords';
import { overlapWords, sourceTag } from '../handlers/Duplicates/duplicatesModel';
import {
  DUPLICATE_WORDS,
  PAIR_FIELD_WORDS,
  PILL_WORDS,
} from '../handlers/Duplicates/duplicateWords';
import { refitAge } from '../handlers/Refits/refitsModel';
import {
  acresFigure,
  DECIDER_GONE,
  DECISION_WORDS,
  NOT_RECORDED,
  TAB_LABELS,
} from '../words/corpusWords';

/**
 * **A task row → what the list's table draws** (boards 4.2, 4.3), pure, so each lane's rule is
 * tested without a page. Every fact is the server's, resolved at read; nothing is invented, and
 * nothing says anything about the ice (D3).
 *
 * - **Name conflicts** (4.2): the shown name over the other, then where; the kind (the tab's words);
 *   the acres. On a *One letter* conflict the letter where the two names part is marked in each.
 * - **Class conflicts** (4.3): the body and where, then — where a choice has one — what choosing a
 *   catalog's other class would do (*Refused if a wetland*, the server's words from the ladder's own
 *   rule); each catalog's class on its own line (*NHD Wetland*), or *Not recorded* for a body loaded
 *   before its campaign carried the claims; the acres.
 * - **Duplicates** (4.1, B01-7b): A over B, each with where and its catalog's tag; the tab's pill
 *   and what differs under them, then each side's reports; the overlap as flagged; each side's
 *   acres. A solo or *Catalog twice* row has no B: its line says why.
 * - **Orphan bays** (4.5, B01-7b): the bay and where; the body that holds the most of it, its share
 *   against the half a parent needs (*0 % · 40 m off* where it holds none), *Nothing we carry*, or
 *   *Being measured* before the job has run; the acres.
 * - **Chord re-fits** (4.6, B01-7c): the bay's thumbnail (its two outlines and their mouths, from the
 *   row's simplified rings), what the campaign did (the chip, the bay and its lake, the figures and the
 *   cause), the review's age — or, decided, the decision's words and who made it (`refitRowView`).
 * - **Place names** (4.7, B01-7c): the name and its states, its mentions against the busiest on the
 *   page, its lake (`placeNameRowView`); it has no body (GR23).
 * - **A decided row** (the tail) adds what was decided, by whom and when, under the body.
 */

/** A name as a cell draws it: its text, and the letter to mark (where two names part), if any. */
export type MarkedName = { text: string; mark: number | null };

/** A line of the middle column: a catalog's tag before its class (*NHD* · *Wetland*), or words. */
export type MiddleLine = { tag: string | null; text: string };

export type TaskRowView = {
  id: string;
  /** What type-ahead matches: the row's first name. */
  title: string;
  /** The first cell's names: the shown and the other (names), the body alone (classes). */
  names: readonly MarkedName[];
  place: string;
  /**
   * The first cell's third line (4.3): what choosing one of the catalogs' other classes would do;
   * `null` where no choice has a consequence, or on a lane with no such line.
   */
  consequence: string | null;
  /** The middle column's lines: the kind, or each catalog's class after its tag. */
  middle: readonly MiddleLine[];
  /** The acres as the column writes them, or `null` where the body has none recorded. */
  acres: string | null;
  /** Decided (a tail row): "renamed · by Avery Lindqvist · 2 h"; `null` while open. */
  decision: string | null;
  /** The row's age, short ("2 d"), where its lane's columns draw one (Chord re-fits); else `null`. */
  age: string | null;
};

const join = (...parts: (string | null | undefined)[]): string =>
  parts.filter((p): p is string => typeof p === 'string' && p !== '').join(' · ');

/**
 * Where two names part: the index of the first letter that differs, in each — `null` in a name
 * that is all the other's start (nothing of its own to mark). Case counts: *Lake* and *lake* differ.
 */
export function partingLetter(a: string, b: string): [number | null, number | null] {
  const x = [...a];
  const y = [...b];
  let i = 0;
  while (i < x.length && i < y.length && x[i] === y[i]) i += 1;
  return [i < x.length ? i : null, i < y.length ? i : null];
}

/** What the catalogs say a body is, a line each: *NHD* · *Wetland*. */
export function claimLines(row: Extract<CorpusRowView, { lane: 'classConflicts' }>): MiddleLine[] {
  if (row.claims === null) return [{ tag: null, text: NOT_RECORDED }];
  return row.claims.map((c) => ({
    tag: c.source.toUpperCase(),
    text: WATER_BODY_CLASS_LABELS[c.cls],
  }));
}

function namesOf(row: CorpusRowView): MarkedName[] {
  // A place name's own name (B01-7c: no body, GR23); a re-fit's bay, then its lake.
  if (row.lane === 'placeNames') return [{ text: row.name, mark: null }];
  if (row.lane === 'chordRefits') {
    return [
      { text: row.bay.name, mark: null },
      { text: waterBodyDisplayName(row.lake), mark: null },
    ];
  }
  // B01-7d's: a known feature's title (no body, GR44); a pattern's or a pin's lake and its place.
  if (row.lane === 'knownFeatures') return [{ text: row.title, mark: null }];
  if (row.lane === 'recurrence' || row.lane === 'promotion') {
    return [
      { text: waterBodyDisplayName(row.lake), mark: null },
      ...(row.place === null ? [] : [{ text: row.place, mark: null }]),
    ];
  }
  // A pair's two names, A first (type-ahead finds A's).
  if (row.lane === 'duplicates') {
    return [
      { text: waterBodyDisplayName(row.a.name), mark: null },
      ...(row.b === null ? [] : [{ text: waterBodyDisplayName(row.b.name), mark: null }]),
    ];
  }
  // The body alone: a class conflict's, an orphan bay's.
  if (row.lane !== 'nameConflicts') {
    return [{ text: waterBodyDisplayName(row.body.name), mark: null }];
  }
  if (row.other === '') return [{ text: row.shown, mark: null }];
  // Only a one-letter conflict marks its letter: elsewhere the names differ whole.
  const [a, b] = row.facet === 'oneLetter' ? partingLetter(row.shown, row.other) : [null, null];
  return [
    { text: row.shown, mark: a },
    { text: row.other, mark: b },
  ];
}

function middleOf(row: CorpusRowView): MiddleLine[] {
  if (row.lane === 'classConflicts') return claimLines(row);
  // A duplicate's and a bay's middle columns are their own (`pairRowView`, `bayRowView`).
  if (row.lane !== 'nameConflicts') return [];
  const labels = TAB_LABELS.nameConflicts as Record<string, string>;
  // A facet with no tab (not recorded) has no kind to say.
  const kind = labels[row.facet];
  return kind === undefined ? [] : [{ tag: null, text: kind }];
}

export function taskRowView(row: CorpusRowView, now: number): TaskRowView {
  const names = namesOf(row);
  const decided = row.decided;
  // A row with no task has no body (B01-7c, GR23; B01-7d): a place name's states stand for where,
  // and none has acres.
  const body = isTaskView(row) ? row.body : null;
  return {
    id: itemRefOf(row),
    title: names[0]?.text ?? '',
    names,
    place: body === null ? (row.lane === 'placeNames' ? row.states.join(', ') : '') : body.place,
    consequence: row.lane === 'classConflicts' ? (row.consequence?.words ?? null) : null,
    middle: middleOf(row),
    acres: body === null || body.acres === null ? null : acresFigure(body.acres),
    decision:
      decided === null
        ? null
        : join(
            DECISION_WORDS[row.lane][decided.decision],
            `by ${decided.by?.displayName ?? DECIDER_GONE}`,
            ageInWords(decided.at, now),
          ),
    age: row.lane === 'chordRefits' ? refitAge(row, now) : null,
  };
}

// ── Duplicates (4.1) ────────────────────────────────────────────────────────────────────────────────

/** One side of a pair, a line of the row: its name, where, its catalog's tag. */
/** A side's line; `tag` is `null` where the side doesn't carry its catalog (a row's B, GR5). */
export type PairLine = { name: string; place: string; tag: string | null };

export type PairRowView = {
  a: PairLine;
  /** `null`: a solo or *Catalog twice* row — `lone` says why there is no B. */
  b: PairLine | null;
  lone: string | null;
  /** The tab's pill (*Near*, *Susp*, *Twice*), lit for a near-certain pair. */
  pill: { word: string; lit: boolean } | null;
  /** What differs, in words ("External id, place, states"); `''` where nothing does. */
  differs: string;
  /** Each side's reports ("Reports 4 on A"); `null` where neither side has any. */
  reports: string | null;
  /** The overlap as flagged ("91 %"); `null` where none was measured. */
  overlap: string | null;
  /** Each side's acres, B's `null` without a B or a figure. */
  acres: readonly [string | null, string | null];
};

const pairLine = (side: CorpusRowOf<'duplicates'>['a']): PairLine => ({
  name: waterBodyDisplayName(side.name),
  place: side.place,
  tag: sourceTag(side.source),
});

/**
 * The fields a row compares besides the name: what both library rows carry (GR5, the server's
 * `rowFacts`). Every field of the pair can't differ at once — a catalog tag differs only between a
 * drawing and a catalog, an external id only within one catalog — so *everything* is these.
 */
const ROW_COMPARED: readonly CorpusRowOf<'duplicates'>['differs'][number][] = [
  'states',
  'cls',
  'acres',
];

/**
 * What differs, as the row's line says it: the fields in order, the first capitalized; every field
 * the row compares but the name is the board's *Everything but the name*.
 */
export function differsWords(differs: CorpusRowOf<'duplicates'>['differs']): string {
  if (differs.length === 0) return '';
  if (!differs.includes('name') && ROW_COMPARED.every((f) => differs.includes(f))) {
    return 'Everything but the name';
  }
  const words = PAIR_FIELDS.filter((f) => differs.includes(f)).map((f, i) =>
    i === 0 ? PAIR_FIELD_WORDS[f] : PAIR_FIELD_WORDS[f].toLowerCase(),
  );
  return words.join(', ');
}

export function pairRowView(row: CorpusRowOf<'duplicates'>): PairRowView {
  const pill = (PILL_WORDS as Record<string, string>)[row.facet];
  const reports = [
    row.a.reports.count > 0 ? DUPLICATE_WORDS.reportsOn(row.a.reports.count, 'A') : null,
    row.b !== null && row.b.reports.count > 0
      ? DUPLICATE_WORDS.reportsOn(row.b.reports.count, 'B')
      : null,
  ].filter((p): p is string => p !== null);
  const capped = row.a.reports.capped || (row.b?.reports.capped ?? false);
  return {
    a: pairLine(row.a),
    b: row.b === null ? null : pairLine(row.b),
    lone:
      row.b !== null
        ? null
        : row.shape === 'sameSource'
          ? DUPLICATE_WORDS.rowSameSource
          : DUPLICATE_WORDS.rowSolo,
    pill: pill === undefined ? null : { word: pill, lit: row.facet === 'nearCertain' },
    differs: differsWords(row.differs),
    reports:
      reports.length === 0
        ? null
        : DUPLICATE_WORDS.reportsLine(`${reports.join(', ')}${capped ? '+' : ''}`),
    // One rule with the inspector's legend: floored, never claiming more than measured.
    overlap: overlapWords(row.overlap),
    acres: [
      row.a.acres === null ? null : acresFigure(row.a.acres),
      row.b === null || row.b.acres === null ? null : acresFigure(row.b.acres),
    ],
  };
}

// ── Orphan bays (4.5) ───────────────────────────────────────────────────────────────────────────────

export type BayRowView =
  /** The body holding the most of it: its share against the half, and the words beside the bar. */
  | { kind: 'held'; name: string; share: number; words: string }
  /**
   * None of it held, but its shore touches the bay (D329): the lake by name and *touching* — no
   * share bar, which would read as containment.
   */
  | { kind: 'touching'; name: string; words: string }
  /** Nothing we carry holds any of it, or it isn't measured yet. */
  | { kind: 'none'; words: string };

/** A distance as the board writes it: meters under a kilometer ("40 m"), else a tenth ("1.2 km"). */
export function distanceWords(meters: number): string {
  if (meters < 1000) return `${Math.round(meters).toLocaleString('en-US')} m`;
  return `${(Math.round(meters / 100) / 10).toLocaleString('en-US')} km`;
}

export function bayRowView(row: CorpusRowOf<'orphanBays'>): BayRowView {
  if (!row.measured) return { kind: 'none', words: BAY_WORDS.beingMeasured };
  const held = row.heldMostBy;
  if (held === null) return { kind: 'none', words: BAY_WORDS.nothingWeCarry };
  if (held.share === 0 && held.touching) {
    return { kind: 'touching', name: waterBodyDisplayName(held.name), words: BAY_WORDS.touching };
  }
  const pct = `${sharePercent(held.share)} %`;
  return {
    kind: 'held',
    name: waterBodyDisplayName(held.name),
    share: held.share,
    words:
      held.offMeters === null ? pct : `${pct} · ${BAY_WORDS.off(distanceWords(held.offMeters))}`,
  };
}
