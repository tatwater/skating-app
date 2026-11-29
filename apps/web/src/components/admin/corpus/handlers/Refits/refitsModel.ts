import { CHORD_REDERIVE_MAX_AREA_RATIO, sharePercent } from '@skating/core';

import { shortAge } from '@/lib/ages';

import { dayMonth } from '../../../shell/consoleTime';
import type { CorpusItemOf, CorpusRowOf } from '../../corpusTypes';
import { DECIDER_GONE, DECISION_WORDS } from '../../words/corpusWords';
import { acresText } from '../taskFacts';
import { REFIT_WORDS as W, WAYS } from './refitWords';

/**
 * **Board 4.6's facts, from the row or the item alone** — pure, so every rule is tested without a
 * page. The item is `corpusTasks.item`'s Chord re-fits view (`RefitsItemFacts` over the frame's base):
 * a chord bay whose lake's moved shore re-derived it — the re-fit **held back** (`kept`), **applied
 * unseen** (`refitted`), or the mouth gone **stale** — with the figures the campaign recorded beside
 * it (GR20). What each review offers is GR22's: a kept review *Take the re-fit* or *Keep as drawn*,
 * a refitted one *Keep the re-fit* (its drawing is never offered back, D10), a stale mouth *Keep the
 * re-clipped outline*, a review with no record *Keep as it is* — each drawn only where the item's
 * `can` allows it (absent: not this review's; a sentence: refused, said once, never a button). A
 * figure not recorded is left out, never guessed.
 */

export type RefitsItem = CorpusItemOf<'chordRefits'>;
export type RefitsRow = CorpusRowOf<'chordRefits'>;
export type RefitVerb = 'takeRefit' | 'keepAsDrawn' | 'keepRefit' | 'keepReclip' | 'keepAsIs';
/** What `settleRefit` takes for each verb (GR22). */
export type RefitTake = 'refit' | 'drawn' | 'reclip' | 'asIs';
/** The two outlines a kept review weighs. */
export type OutlinePick = 'drawn' | 'refit';

export const REFIT_VERBS: readonly RefitVerb[] = [
  'takeRefit',
  'keepAsDrawn',
  'keepRefit',
  'keepReclip',
  'keepAsIs',
];

/** Each verb's take (`keepRefit` confirms the re-fit the campaign applied: also `refit`). */
export const TAKE_OF: Record<RefitVerb, RefitTake> = {
  takeRefit: 'refit',
  keepAsDrawn: 'drawn',
  keepRefit: 'refit',
  keepReclip: 'reclip',
  keepAsIs: 'asIs',
};

const VERB_LABEL: Record<RefitVerb, string> = {
  takeRefit: W.takeTheRefit,
  keepAsDrawn: W.keepAsDrawn,
  keepRefit: W.keepTheRefit,
  keepReclip: W.keepReclipped,
  keepAsIs: W.keepAsItIs,
};

const VERB_WHAT: Record<RefitVerb, string> = {
  takeRefit: W.whatTake,
  keepAsDrawn: W.whatKeepDrawn,
  keepRefit: W.whatKeepRefit,
  keepReclip: W.whatKeepReclip,
  keepAsIs: W.whatKeepAsIs,
};

/** A lever the bar draws: the verb, its take, its words and its tooltip. */
export type RefitLever = { verb: RefitVerb; take: RefitTake; label: string; what: string };

/** A review the campaign recorded nothing beside (none exists anywhere today, GR22). */
export const unrecorded = (item: Pick<RefitsRow, 'cause'>): boolean => item.cause === null;

/**
 * The verbs this review offers (GR22), in the bar's order — before `can` is asked: a kept review
 * weighs the two outlines, a refitted one keeps the re-fit, a stale mouth keeps the re-clip, a review
 * with no record keeps the bay as it is.
 */
export function reviewVerbs(item: Pick<RefitsRow, 'outcome' | 'cause'>): readonly RefitVerb[] {
  if (unrecorded(item)) return ['keepAsIs'];
  switch (item.outcome) {
    case 'kept':
      return ['takeRefit', 'keepAsDrawn'];
    case 'refitted':
      return ['keepRefit'];
    case 'stale':
      return ['keepReclip'];
  }
}

const isOpen = (item: Pick<RefitsItem, 'decided'>) => item.decided === null;

/** Whether `verb` may be drawn: this review's, the task open, and `can` allows it. */
export function offered(
  item: Pick<RefitsItem, 'outcome' | 'cause' | 'can' | 'decided'>,
  verb: RefitVerb,
): boolean {
  return isOpen(item) && reviewVerbs(item).includes(verb) && item.can[verb] === null;
}

export function leverFor(verb: RefitVerb): RefitLever {
  return { verb, take: TAKE_OF[verb], label: VERB_LABEL[verb], what: VERB_WHAT[verb] };
}

/** A kept review's pick, as the verb that applies it. */
export const verbOfPick = (pick: OutlinePick): RefitVerb =>
  pick === 'refit' ? 'takeRefit' : 'keepAsDrawn';

/**
 * The pick a kept review opens on (Review 11 rule 3): the re-fit (*Suggested*), else the drawing
 * (*Now*) — each only if its verb is allowed. `null` on any other review: it has one lever, no pick.
 */
export function defaultPick(
  item: Pick<RefitsItem, 'outcome' | 'cause' | 'can' | 'decided'>,
): OutlinePick | null {
  if (unrecorded(item) || item.outcome !== 'kept') return null;
  if (offered(item, 'takeRefit')) return 'refit';
  if (offered(item, 'keepAsDrawn')) return 'drawn';
  return null;
}

/**
 * The bar's lever: on a kept review the pick's (named by it: *Take the re-fit*, *Keep as drawn*),
 * on any other the review's one — `null` where nothing may be drawn.
 */
export function leverOf(
  item: Pick<RefitsItem, 'outcome' | 'cause' | 'can' | 'decided'>,
  pick: OutlinePick | null,
): RefitLever | null {
  if (!isOpen(item)) return null;
  if (!unrecorded(item) && item.outcome === 'kept') {
    if (pick === null) return null;
    const verb = verbOfPick(pick);
    return offered(item, verb) ? leverFor(verb) : null;
  }
  const verb = reviewVerbs(item)[0];
  return verb !== undefined && offered(item, verb) ? leverFor(verb) : null;
}

/**
 * What the review refuses, said once in the body so an absent button is never a mystery: each of
 * this review's verbs with a sentence, grouped by it (one line when they share one). Nothing once
 * decided.
 */
export function refusalsSaid(
  item: Pick<RefitsItem, 'outcome' | 'cause' | 'can' | 'decided'>,
): string[] {
  if (!isOpen(item)) return [];
  const byWhy = new Map<string, string[]>();
  for (const verb of reviewVerbs(item)) {
    const answer = item.can[verb];
    if (typeof answer !== 'string') continue;
    byWhy.set(answer, [...(byWhy.get(answer) ?? []), VERB_LABEL[verb]]);
  }
  if (byWhy.size === 1) return [...byWhy.keys()];
  return [...byWhy].map(([why, verbs]) => W.refused(verbs.join(', '), why));
}

// ── Figures ──────────────────────────────────────────────────────────────────────────────────────────

/** A ratio as the board writes it: a tenth at or past 1 (*1.7*), two places under it (*0.64*). */
export function ratioFigure(ratio: number): string {
  const places = ratio >= 1 ? 1 : 2;
  return String(Number(ratio.toFixed(places)));
}

/** The bound the campaign asks at, either way: half again bigger (×1.5), or a third smaller. */
const UPPER = CHORD_REDERIVE_MAX_AREA_RATIO;
const LOWER = 1 / CHORD_REDERIVE_MAX_AREA_RATIO;

/** Past the bound either way: a change big enough that the campaign stops and asks. */
export const pastBound = (ratio: number): boolean => ratio >= UPPER || ratio <= LOWER;

/** "The re-fit would be 1.7× the bay", "…36 % smaller" — the board's words for a kept review. */
function wouldBe(ratio: number | null, lower: boolean): string {
  if (ratio === null) return lower ? W.wouldBeLower : capitalize(W.wouldBeLower);
  if (ratio >= 1) {
    return lower ? W.wouldBeTimesLower(ratioFigure(ratio)) : W.wouldBeTimes(ratioFigure(ratio));
  }
  const pct = Math.round((1 - ratio) * 100);
  return lower ? W.wouldBeSmallerLower(pct) : W.wouldBeSmaller(pct);
}

/** What re-derived the bay, and when, as the row's tail says it ("after the 12 Oct campaign"). */
export function causeWords(cause: NonNullable<RefitsRow['cause']>, timeZone?: string): string {
  const day = dayMonth(cause.at, timeZone);
  switch (cause.kind) {
    case 'campaign':
      return W.afterCampaign(day);
    case 'merge':
      return W.afterMerge(day);
    case 'restore':
      return W.afterRestore(day);
  }
}

/**
 * **The row's sub-line** — what the campaign did, never a decision (Review 11 rule 7): *The re-fit
 * would be 1.7× the bay · after the 12 Oct campaign*, *The drawn outline no longer fit · after a
 * merge 9 Oct*, *The mouth no longer meets the shore · …*; *Not recorded* for a review with no record.
 * (Core's `refitWords` is the contract's home for the first half, S6's: the two must agree.)
 */
export function refitLine(
  row: Pick<RefitsRow, 'outcome' | 'areaRatio' | 'cause'>,
  timeZone?: string,
): string {
  if (row.cause === null) return W.notRecorded;
  const what =
    row.outcome === 'kept'
      ? wouldBe(row.areaRatio, false)
      : row.outcome === 'refitted'
        ? W.noLongerFit
        : W.mouthGone;
  return `${what} · ${causeWords(row.cause, timeZone)}`;
}

/** The prose under *What the campaign did*: the act, as the campaign's, and that it waits. */
export function campaignProse(item: Pick<RefitsItem, 'outcome' | 'areaRatio' | 'cause'>): string {
  if (item.cause === null) return W.notRecordedProse;
  const actor = W.actor[item.cause.kind];
  switch (item.outcome) {
    case 'kept':
      return W.heldBackProse(actor, wouldBe(item.areaRatio, true));
    case 'refitted':
      return W.appliedProse(actor);
    case 'stale':
      return W.staleProse(actor);
  }
}

/** A stat the inspector draws: its kicker, value, unit, tone and sub-line. */
export type RefitStat = {
  key: 'area' | 'overlap' | 'mouth';
  label: string;
  value: string;
  unit?: string;
  tone: 'default' | 'warn';
  sub: string;
};

/** "130 m", "1.2 km": a distance as the stat writes it, value and unit apart. */
export function distanceParts(meters: number): { value: string; unit: string } {
  if (meters < 1000) return { value: Math.round(meters).toLocaleString('en-US'), unit: 'm' };
  return { value: (Math.round(meters / 100) / 10).toLocaleString('en-US'), unit: 'km' };
}

/** The way a bearing points, in eight: 0° north, clockwise. */
export function wayOf(bearingDeg: number): (typeof WAYS)[number] {
  const deg = ((bearingDeg % 360) + 360) % 360;
  return WAYS[Math.round(deg / 45) % 8] as (typeof WAYS)[number];
}

/**
 * Which end of the drawn mouth moved, by where it lies against the other end: *West*, *East*,
 * *North* or *South* — along the chord's longer run. `null` where the drawn chord isn't on file.
 */
export function endSide(
  chord: RefitsItem['chords']['drawn'],
  end: 'a' | 'b',
): 'West' | 'East' | 'North' | 'South' | null {
  if (chord === null) return null;
  const [one, two] = end === 'a' ? chord : [chord[1], chord[0]];
  const k = Math.cos((((one.lat + two.lat) / 2) * Math.PI) / 180);
  const dx = (one.lng - two.lng) * k;
  const dy = one.lat - two.lat;
  if (Math.abs(dx) >= Math.abs(dy)) return dx < 0 ? 'West' : 'East';
  return dy > 0 ? 'North' : 'South';
}

/**
 * **The three stats** under the map (the board's *Area*, *Overlap*, *Mouth moved*), each only where
 * the campaign recorded its figure — a stat without its fact isn't drawn. The area is amber where it
 * passed the bound the campaign asks at (a change that waits on a person).
 */
export function statsOf(
  item: Pick<RefitsItem, 'outcome' | 'areaRatio' | 'overlap' | 'mouthMoved' | 'chords'>,
): RefitStat[] {
  const out: RefitStat[] = [];
  if (item.areaRatio !== null) {
    const r = item.areaRatio;
    out.push({
      key: 'area',
      label: W.area,
      value: `×${ratioFigure(r)}`,
      tone: item.outcome === 'kept' && pastBound(r) ? 'warn' : 'default',
      sub:
        item.outcome !== 'kept'
          ? W.ofTheDrawing
          : r >= 1
            ? W.waitsPast(ratioFigure(UPPER))
            : W.waitsUnder(ratioFigure(LOWER)),
    });
  }
  if (item.overlap !== null) {
    out.push({
      key: 'overlap',
      label: W.overlap,
      value: String(sharePercent(item.overlap)),
      unit: '%',
      tone: 'default',
      sub: W.ofTheTwo,
    });
  }
  if (item.mouthMoved !== null) {
    const { value, unit } = distanceParts(item.mouthMoved.meters);
    const way = wayOf(item.mouthMoved.bearingDeg);
    const side = endSide(item.chords.drawn, item.mouthMoved.end);
    out.push({
      key: 'mouth',
      label: W.mouthMoved,
      value,
      unit,
      tone: 'default',
      sub: side === null ? capitalize(way) : W.endMoved(side, way),
    });
  }
  return out;
}

// ── The two outlines ─────────────────────────────────────────────────────────────────────────────────

/** One card of *The two outlines*: which outline, its words, and its marks. */
export type OutlineChoice = {
  value: OutlinePick;
  label: string;
  /** The outline the bay has now: wears *Now*. */
  now: boolean;
  /** The outline the queue suggests (a kept review's re-fit): wears *Suggested*. */
  suggested: boolean;
  /** Drawn, but not to be picked (a refitted review's drawing, D10; a refused verb). */
  disabled: boolean;
  holds: NonNullable<RefitsItem['holds']['refit']>;
};

/**
 * *The two outlines*, in the board's order — the drawing, then the re-fit. A kept review: the drawing
 * *Now*, the re-fit *Suggested*, each pickable where its verb is allowed. A refitted review: the re-fit
 * *Now*, the drawing for comparison only (never offered back, D10). A stale mouth, or a review with no
 * record: one card, the bay as it is now.
 */
export function outlineChoices(
  item: Pick<RefitsItem, 'outcome' | 'cause' | 'can' | 'decided' | 'holds'>,
): OutlineChoice[] {
  const { drawn, refit } = item.holds;
  if (unrecorded(item) || item.outcome === 'stale' || refit === null) {
    return [
      {
        value: 'drawn',
        label: unrecorded(item) ? W.asItIs : item.outcome === 'stale' ? W.reclipped : W.asDrawn,
        now: true,
        suggested: false,
        disabled: true,
        holds: drawn,
      },
    ];
  }
  const kept = item.outcome === 'kept';
  return [
    {
      value: 'drawn',
      label: W.asDrawn,
      now: kept,
      suggested: false,
      disabled: !kept || !offered(item, 'keepAsDrawn'),
      holds: drawn,
    },
    {
      value: 'refit',
      label: W.refit,
      now: !kept,
      suggested: kept,
      disabled: !kept || !offered(item, 'takeRefit'),
      holds: refit,
    },
  ];
}

const counted = (c: { count: number; capped: boolean }) =>
  c.capped ? W.atLeast(c.count) : c.count.toLocaleString('en-US');

/** What an outline holds, a row each: its acres, and the reports, landmarks and hazards inside it. */
export function holdsRows(
  holds: OutlineChoice['holds'],
): { label: string; value: string; key: string }[] {
  return [
    { key: 'area', label: W.area, value: `${acresText(holds.acres)} ac` },
    { key: 'reports', label: W.reports, value: counted(holds.reports) },
    { key: 'landmarks', label: W.landmarks, value: counted(holds.landmarks) },
    { key: 'hazards', label: W.hazards, value: counted(holds.hazards) },
  ];
}

// ── The row ──────────────────────────────────────────────────────────────────────────────────────────

/** A row as the list draws it: the chip, the bay over its lake, the line, who decided. */
export type RefitRowView = {
  chip: { word: string; tone: 'warn' | 'default' };
  bay: string;
  lake: string;
  /** What the campaign did (open), or `null` on a decided row (the person stands there). */
  line: string | null;
  /** Who decided (a decided row), by name. */
  by: string | null;
};

/** The first letter up: a decision's word as a chip says it ("Re-fit taken"). */
export const capitalize = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * A row's view: an open row's chip says what the campaign did (*Re-fit held back*, amber: it waits
 * on a person; *Re-fit applied unseen*), its line the figures and the cause; a decided row's chip the
 * decision's own words, then who made it.
 */
export function refitRowView(row: RefitsRow, timeZone?: string): RefitRowView {
  const decided = row.decided;
  if (decided !== null) {
    return {
      chip: { word: capitalize(DECISION_WORDS.chordRefits[decided.decision]), tone: 'default' },
      bay: row.bay.name,
      lake: row.lake,
      line: null,
      by: decided.by?.displayName ?? DECIDER_GONE,
    };
  }
  return {
    chip:
      row.facet === 'heldBack'
        ? { word: W.heldBack, tone: 'warn' }
        : { word: W.appliedUnseen, tone: 'default' },
    bay: row.bay.name,
    lake: row.lake,
    line: refitLine(row, timeZone),
    by: null,
  };
}

/** A row's age, short ("2 d"): the review's while open, the decision's once decided. */
export function refitAge(row: Pick<RefitsRow, 'since' | 'decided'>, now: number): string {
  return shortAge(now - (row.decided?.at ?? row.since));
}

// ── Who drew it, and the receipt ─────────────────────────────────────────────────────────────────────

/** Who drew the bay, by name — someone no longer on staff where the profile is gone. */
export const drewBy = (item: Pick<RefitsItem, 'drew'>): string =>
  item.drew.by?.displayName ?? W.someone;

/** The receipt a landed decision raises, in the present tense. */
export function receiptOf(bay: string, verb: RefitVerb): { title: string; description?: string } {
  switch (verb) {
    case 'takeRefit':
      return { title: W.receiptTakes(bay), description: W.receiptTakesDetail };
    case 'keepAsDrawn':
      return { title: W.receiptKeepsDrawn(bay), description: W.receiptKeepsDrawnDetail };
    case 'keepRefit':
      return { title: W.receiptKeepsRefit(bay), description: W.receiptSettled };
    case 'keepReclip':
      return { title: W.receiptKeepsReclip(bay), description: W.receiptKeepsReclipDetail };
    case 'keepAsIs':
      return { title: W.receiptAsIs(bay), description: W.receiptSettled };
  }
}

/**
 * The viewer's facts (board 4.6's `?map=1`): the same three figures as lines — *×1.7 · 653 → 1,125 ac
 * · waits past ×1.5*, *58 % of the two outlines*, *West end moved 130 m north* — each only where
 * recorded.
 */
export function viewerRows(
  item: Pick<RefitsItem, 'outcome' | 'areaRatio' | 'overlap' | 'mouthMoved' | 'chords' | 'holds'>,
): { label: string; value: string; key: string }[] {
  const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
  return statsOf(item).map((s) => {
    switch (s.key) {
      case 'area': {
        const refit = item.holds.refit;
        const acres =
          refit === null
            ? null
            : `${acresText(item.holds.drawn.acres)} → ${acresText(refit.acres)} ac`;
        return {
          key: s.key,
          label: s.label,
          value: [s.value, acres, lower(s.sub)].filter((p) => p !== null).join(' · '),
        };
      }
      case 'overlap':
        return { key: s.key, label: s.label, value: `${s.value} % ${lower(s.sub)}` };
      default: {
        const moved = `${s.value} ${s.unit ?? ''}`.trim();
        const [end, way] = s.sub.includes(', ') ? s.sub.split(', ') : [null, lower(s.sub)];
        return {
          key: s.key,
          label: W.mouth,
          value: end === null ? W.movedWay(moved, way ?? '') : W.endMovedWay(end, moved, way ?? ''),
        };
      }
    }
  });
}

/**
 * Where *Redraw in Body →* goes (B01-7c, D326): the bay's lake on the Body console's Shape tab, the
 * bay lit (`?lit=bay:<id>`) and its mouth tool armed (`?mouth=<id>`, taken once as `?task=` is) —
 * a stale mouth's only real fix, and any bay's beyond GR22's offers.
 */
export function refitBodyPath(item: Pick<RefitsItem, 'body' | 'bay'>): string {
  const params = new URLSearchParams({ lit: `bay:${item.bay.id}`, mouth: item.bay.id });
  return `/admin/body/${encodeURIComponent(item.body.id)}?${params.toString()}`;
}
