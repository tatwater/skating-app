/**
 * **The foliage review** (B05 §2.1.4, D319, D354): score every candidate flown from 1 September,
 * strike the turned ones by the founder's rule, frame by frame, and lay out what the strikes do.
 * `cli/foliage.ts` hands in the real world; everything here takes it injected.
 *
 * **The rule (the founder, 2026-11-28).** He approved the rule rather than individual frames, so
 * the list it makes is the reviewed list once committed (core's `NAIP_FOLIAGE_STRIKES`). A frame
 * reading turned (under 0.6) that is a cell's pick is struck only when its score is under 0.4, or the
 * cell's replacement — the frame the selection picks with every turned frame of the cell struck — is
 * no lower in resolution **and** less than two years older. Otherwise it is kept, and named in the
 * review file and on the sheet with the replacement it would have had and why it stayed. Every
 * decision is per frame; no flight day is struck whole.
 *
 * **The evaluation order** (`applyFoliageRule`), per cell, in the selection's own order: the pick is
 * weighed; struck, the next pick is weighed against the same replacement; and so on, until a pick is
 * kept or the pick is the replacement. A cell is independent of every other — a frame is a candidate
 * only in its own quarter-quad — and the walk follows the selection's order, so the answer never
 * depends on the order cells or frames are visited. The replacement is fixed per cell: weighing a
 * later frame against "the next turned frame down" would let a chain of cheap one-year steps end
 * five years back, a cost the rule was written to refuse. A cell whose pick is kept strikes only the
 * frames walked past, so its pick stays exactly the frame the rule kept; every other cell strikes all
 * its turned frames — a pick nowhere is demoted below the green frames of its cell's fill stack, so
 * it shows only where nothing green has pixels.
 *
 * Never struck: a frame the cloud review kept on purpose (`NAIP_CLOUD_KEPT`), a frame a ruling
 * decides (`rulings`: a whole-day entry, which only a person writes), a frame not leaf-on by the
 * calendar (striking an October frame changes nothing). Where a cell has nothing green left at 0.6 m
 * or better, its turned frames are struck and it keeps its newest sharpest through the off-season
 * step (`allTurned`), named on every run.
 */

import {
  isCoarseNaipFrame,
  isLeafOnNaipFrame,
  isNaipFlightStrike,
  isSharpNaipFrame,
  NAIP_CLOUD_KEPT,
  NAIP_EXCLUSIONS,
  NAIP_FOLIAGE_STRIKES,
  NAIP_FOLIAGE_STRIKES_WALK,
  type NaipCandidate,
  type NaipCellPick,
  type NaipExclusion,
  type NaipFoliageStrike,
  type NaipFoliageWalk,
  type NaipFrameStrike,
  type NaipOffSeasonWhy,
  type NaipSelection,
  type NaipState,
  naipCatalogHash,
  naipExclusionsHash,
  naipFoliageStruck,
  quarterQuadCell,
  quarterQuadInState,
  selectNaipPicks,
} from '@skating/core';
import type { CatalogSnapshot } from './catalog';
import {
  FOLIAGE_MEASURE_VERSION,
  FOLIAGE_TURNED_BELOW,
  type FoliageScore,
  type FoliageVerdict,
  foliageVerdict,
  greenShare,
  isFoliageScored,
} from './foliage';
import { StageRefusal } from './refusals';
import type { ScoreTarget } from './score';
import { checkSelection } from './selectChecks';

// ── The frames the screen judges ─────────────────────────────────────────────────────────────────

const midLat = (key: string) => quarterQuadCell(key).minLat + 1 / 32;

/** Is a frame leaf-on by the calendar, in its own cell? */
const leafOn = (f: NaipCandidate) => isLeafOnNaipFrame(f.acquired, midLat(f.key));

/** A frame's flight day: its labeled state and its acquisition day. */
export const flightDayOf = (f: Pick<NaipCandidate, 'state' | 'acquired'>) =>
  `${f.state} ${f.acquired}`;

/**
 * Every candidate the screen scores: in its labeled state, 0.6 m or better, not struck by the cloud
 * review, flown from 1 September — leaf-on or not, so the report can say what an October pick reads
 * as too. Once each, sorted by item id.
 */
export function foliageTargets(
  candidates: readonly NaipCandidate[],
  exclusions: readonly NaipExclusion[],
): NaipCandidate[] {
  const struck = new Set(exclusions.map((e) => e.itemId));
  const out = new Map<string, NaipCandidate>();
  for (const c of candidates) {
    if (out.has(c.itemId) || struck.has(c.itemId) || isCoarseNaipFrame(c.gsd)) continue;
    if (!quarterQuadInState(c.key, c.state) || !isFoliageScored(c.acquired)) continue;
    out.set(c.itemId, c);
  }
  return [...out.values()].sort((a, b) => (a.itemId < b.itemId ? -1 : 1));
}

// ── The rule ─────────────────────────────────────────────────────────────────────────────────────

/** A turned pick scoring under this is struck whatever its replacement costs (the founder, 2026-11-28). */
export const FOLIAGE_STRIKE_FLOOR = 0.4;

/** A replacement this many calendar years older than the pick, or more, keeps a pick at the floor or over. */
export const FOLIAGE_REPLACEMENT_YEARS = 2;

/** The day the founder approved the rule: every entry it makes is reviewed as of this day. */
export const FOLIAGE_RULE_APPROVED_ON = '2026-11-28';

/** The rule, in words, as the review file and the sheet state it. */
export const FOLIAGE_RULE_WORDS = [
  `A frame flown from 1 September is scored from its catalog thumbnail: the share of its vegetation that is not autumn-colored (orange, red, brown, pinkish bare, or a strong yellow-gold). Under ${FOLIAGE_TURNED_BELOW} it reads as turned.`,
  `A turned frame that is a cell's pick is struck only if its score is under ${FOLIAGE_STRIKE_FLOOR}, or if the cell's replacement (what the selection picks with every turned frame of the cell struck) is no lower in resolution and less than ${FOLIAGE_REPLACEMENT_YEARS} calendar years older by flight date. Otherwise it is kept, and listed here with the replacement it would have had and why it stayed.`,
  'Struck, the next pick is weighed the same way against the same replacement. A turned frame that is a pick nowhere is struck too, so it sits below the green frames of its cell; a cell that keeps its pick strikes only the frames above it.',
  'Decided frame by frame: no flight day is struck whole. Never struck: a frame the cloud review kept on purpose, or one flown after 30 September.',
];

/** Why the rule struck a frame. */
export type RuleStruckWhy =
  /** A pick scoring under the floor. */
  | 'underFloor'
  /** A pick whose replacement is as sharp and less than two years older. */
  | 'cheapReplacement'
  /** A pick in a cell with nothing green left at 0.6 m or better: struck, it stays the pick (`allTurned`). */
  | 'noGreenReplacement'
  /** A frame the rule never weighed as a pick: demoted in its cell's fill stack. */
  | 'notAPick';

/** Why the rule kept a turned pick: its replacement is coarser, two or more years older, or both. */
export type RuleKeptWhy = 'coarser' | 'older' | 'coarserAndOlder';

/** One frame the rule weighed or struck, with the cell's replacement. */
export interface RuleDecision {
  key: string;
  frame: NaipCandidate;
  /** The cell's frame with every turned frame of it struck (for `noGreenReplacement`, its off-season pick). */
  replacement: NaipCandidate;
  struck: boolean;
  why: RuleStruckWhy | RuleKeptWhy;
}

export interface FoliageRuleOptions {
  threshold?: number;
  exclusions?: readonly NaipExclusion[];
  /** Whole-day entries a person wrote: what they name is decided, and the rule leaves it alone. */
  rulings?: readonly NaipFoliageStrike[];
  /** Frames never to strike (the cloud review's kept ones). */
  kept?: readonly string[];
}

export interface FoliageRuleResult {
  /** The rule's entries, one per frame, sorted by state, day and item id. */
  strikes: NaipFrameStrike[];
  /** Every frame the rule struck or kept, by cell key, then in the order weighed. */
  decisions: RuleDecision[];
}

/** Is `older` (`YYYY-MM-DD`) at least `years` calendar years before `newer`? */
export function isYearsBefore(newer: string, older: string, years: number): boolean {
  return older <= `${Number(newer.slice(0, 4)) - years}${newer.slice(4)}`;
}

/**
 * How much older `older` is than `newer` (`YYYY-MM-DD` each) in the rule's own measure: whole
 * calendar years (`isYearsBefore`), then days — so a close call reads as the rule decided it. Days
 * over 365.25 would show a replacement 729 days older, struck as less than two years, as "2.0 yr".
 */
export function olderByLabel(newer: string, older: string): string {
  if (older > newer) return `newer by ${olderByLabel(older, newer)}`;
  let years = 0;
  while (isYearsBefore(newer, older, years + 1)) years++;
  const [y, m, d] = newer.split('-').map(Number) as [number, number, number];
  const days = Math.round((Date.UTC(y - years, m - 1, d) - Date.parse(older)) / 86_400_000);
  return `${years} yr ${days} d`;
}

/** The catalog's gsd carries float noise; a frame is coarser only by a centimeter or more. */
const isCoarser = (than: NaipCandidate, f: NaipCandidate) => f.gsd > than.gsd + 0.005;

/**
 * The founder's strike rule over a catalog: which turned frames are struck, and every decision with
 * its replacement and why. Pure, and independent of the order of `candidates`.
 */
export function applyFoliageRule(
  candidates: readonly NaipCandidate[],
  scores: ReadonlyMap<string, FoliageScore | null>,
  options: FoliageRuleOptions = {},
): FoliageRuleResult {
  const threshold = options.threshold ?? FOLIAGE_TURNED_BELOW;
  const exclusions = options.exclusions ?? NAIP_EXCLUSIONS;
  const rulings = options.rulings ?? [];
  const kept = new Set(options.kept ?? NAIP_CLOUD_KEPT);
  const ruled = naipFoliageStruck(rulings);
  const ruledDays = new Set(rulings.filter(isNaipFlightStrike).map((s) => flightDayOf(s.flight)));

  const turnedByCell = new Map<string, Set<string>>();
  for (const f of foliageTargets(candidates, exclusions)) {
    if (!leafOn(f) || ruled(f) || ruledDays.has(flightDayOf(f)) || kept.has(f.itemId)) continue;
    if (foliageVerdict(scores.get(f.itemId), threshold) !== 'turned') continue;
    turnedByCell.set(f.key, (turnedByCell.get(f.key) ?? new Set()).add(f.itemId));
  }
  const byCell = new Map<string, NaipCandidate[]>();
  for (const c of candidates) {
    if (turnedByCell.has(c.key)) byCell.set(c.key, [...(byCell.get(c.key) ?? []), c]);
  }

  // The founder approved the rule at 0.6: at another threshold its list is a proposal (D354).
  const entry = (itemId: string): NaipFrameStrike => ({
    itemId,
    reason: 'turned',
    reviewedBy: threshold === FOLIAGE_TURNED_BELOW ? 'founder' : 'proposed',
    reviewedOn: FOLIAGE_RULE_APPROVED_ON,
  });
  const struck: NaipCandidate[] = [];
  const decisions: RuleDecision[] = [];
  for (const key of [...turnedByCell.keys()].sort()) {
    const turned = turnedByCell.get(key) as Set<string>;
    const cands = byCell.get(key) as NaipCandidate[];
    // The selection over this cell alone is the selection's answer for it: cells never interact.
    const under = (ids: Iterable<string>): NaipSelection =>
      selectNaipPicks(cands, exclusions, [...rulings, ...[...ids].map(entry)]);
    const all = under(turned);
    const replacement = (all.picks[0] as NaipCellPick).pick;
    const noGreen = all.offSeason.length > 0;
    const frameOf = (id: string) => cands.find((c) => c.itemId === id) as NaipCandidate;

    const walked: string[] = [];
    let keptPick: NaipCandidate | null = null;
    for (;;) {
      const pick = (under(walked).picks[0] as NaipCellPick).pick;
      // A walked frame is never the pick again: with nothing green left the cell is `noGreen`, above.
      if (!turned.has(pick.itemId)) break;
      const decide = (why: RuleDecision['why'], isStruck: boolean) =>
        decisions.push({ key, frame: pick, replacement, struck: isStruck, why });
      if (noGreen) {
        decide('noGreenReplacement', true);
        walked.push(pick.itemId);
        break;
      }
      if ((greenShare(scores.get(pick.itemId) as FoliageScore) as number) < FOLIAGE_STRIKE_FLOOR) {
        decide('underFloor', true);
        walked.push(pick.itemId);
        continue;
      }
      const coarser = isCoarser(pick, replacement);
      const older = isYearsBefore(pick.acquired, replacement.acquired, FOLIAGE_REPLACEMENT_YEARS);
      if (!coarser && !older) {
        decide('cheapReplacement', true);
        walked.push(pick.itemId);
        continue;
      }
      decide(coarser && older ? 'coarserAndOlder' : coarser ? 'coarser' : 'older', false);
      keptPick = pick;
      break;
    }
    const strike = keptPick === null ? [...turned].sort() : walked;
    for (const id of strike) {
      struck.push(frameOf(id));
      if (!walked.includes(id)) {
        decisions.push({ key, frame: frameOf(id), replacement, struck: true, why: 'notAPick' });
      }
    }
  }
  const order = (a: NaipCandidate, b: NaipCandidate) =>
    a.state !== b.state
      ? a.state < b.state
        ? -1
        : 1
      : a.acquired !== b.acquired
        ? a.acquired < b.acquired
          ? -1
          : 1
        : a.itemId < b.itemId
          ? -1
          : 1;
  return { strikes: struck.sort(order).map((f) => entry(f.itemId)), decisions };
}

// ── The review file ──────────────────────────────────────────────────────────────────────────────

/** A frame as the review file records it. */
export interface ReviewFileFrame {
  itemId: string;
  acquired: string;
  gsd: number;
  /** Its score, or `null` (unscored, not judged, too little vegetation). */
  score: number | null;
}

/**
 * **The committed review file** (`scripts/aerial/review/<campaign>-foliage.json`): the rule's list,
 * the turned picks it kept and why, and the known off-season cells. Core's `NAIP_FOLIAGE_STRIKES`
 * holds exactly its strikes (`foliageReview.test.ts` holds them equal).
 */
export interface FoliageReviewFile {
  status: string;
  rule: string[];
  campaign: string;
  walkedOn: string;
  /** The walk's item count: with `walkedOn`, the walk the strikes are confirmed for (core's `NAIP_FOLIAGE_STRIKES_WALK`). */
  items: number;
  /** The walk's frames (`naipCatalogHash`). */
  catalogHash: string;
  /** The cloud review's exclusions the rule ran under (`naipExclusionsHash`). */
  exclusionsHash: string;
  measureVersion: number;
  threshold: number;
  floor: number;
  replacementYears: number;
  /** `proposed` for a review run at another threshold than the founder's (`PROPOSED_STATUS`). */
  reviewedBy: 'founder' | 'proposed';
  reviewedOn: string;
  strikes: NaipFoliageStrike[];
  /** Turned picks the rule kept: each with its cell, score, the replacement it would have had, and why. */
  kept: (ReviewFileFrame & { key: string; replacement: ReviewFileFrame; why: RuleKeptWhy })[];
  /** Every known off-season cell: the off-season step's, and those the founder's ruling names. */
  knownOffSeason: { key: string; why: KnownOffSeasonWhy; pick: ReviewFileFrame }[];
}

/** A review run at another threshold: the founder approved the rule at 0.6, so this is a proposal. */
export const proposedStatus = (threshold: number) =>
  `PROPOSED, not reviewed: run at threshold ${threshold}, not the founder's ${FOLIAGE_TURNED_BELOW}, so every strike is reviewedBy 'proposed' and the select stage builds it only as a dry run.`;

export const REVIEW_STATUS = `REVIEWED by the founder on ${FOLIAGE_RULE_APPROVED_ON}, by rule: he approved the strike rule below rather than individual frames. The strikes are core's NAIP_FOLIAGE_STRIKES, reviewedBy 'founder'; the kept turned picks and the known off-season cells are recorded here and on the review sheet only, not in the manifest.`;

/**
 * A review file as text: its fields as JSON, each entry of a list on one line, so the committed file
 * reads as a list of frames (and diffs as one) rather than six lines an entry.
 */
export function reviewFileText(file: FoliageReviewFile): string {
  const field = ([k, v]: [string, unknown]) =>
    Array.isArray(v) && k !== 'rule' && v.length > 0
      ? `  ${JSON.stringify(k)}: [\n${v.map((x) => `    ${JSON.stringify(x)}`).join(',\n')}\n  ]`
      : `  ${JSON.stringify(k)}: ${JSON.stringify(v, null, 2).replaceAll('\n', '\n  ')}`;
  return `{\n${Object.entries(file).map(field).join(',\n')}\n}\n`;
}

/** Reads a review file back, checking its shape; throws, saying what is wrong. */
export function readFoliageReviewFile(text: string): FoliageReviewFile {
  const file = JSON.parse(text) as FoliageReviewFile;
  if (!Array.isArray(file?.strikes) || !Array.isArray(file.kept)) {
    throw new Error('a foliage review file holds a strikes array and a kept array');
  }
  for (const s of file.strikes) {
    const named = isNaipFlightStrike(s)
      ? typeof s.flight?.state === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(s.flight.acquired ?? '') &&
        Array.isArray(s.keep)
      : typeof (s as { itemId?: unknown }).itemId === 'string';
    if (!named || s.reason !== 'turned' || s.reviewedBy !== 'founder') {
      throw new Error(`not a reviewed foliage strike: ${JSON.stringify(s)}`);
    }
  }
  return file;
}

// ── The impact ───────────────────────────────────────────────────────────────────────────────────

/** A frame as the review shows it. */
export interface ReviewFrame {
  itemId: string;
  key: string;
  state: NaipState;
  acquired: string;
  gsd: number;
  /** The score, or `null`: unscored, not judged, or too little vegetation. */
  green: number | null;
  verdict: FoliageVerdict | 'notJudged';
}

/** One cell the strikes change, or keep on a turned frame. */
export interface ReviewCell {
  key: string;
  from: ReviewFrame;
  to: ReviewFrame;
  /** Set when the cell keeps a turned frame through the off-season step. */
  offSeason: NaipOffSeasonWhy | null;
}

/** A rule decision as the review shows it. */
export interface ReviewDecision {
  key: string;
  frame: ReviewFrame;
  replacement: ReviewFrame;
  struck: boolean;
  why: RuleDecision['why'];
  /** Years the replacement is older than the frame (negative: newer). */
  yearsOlder: number;
}

/** Days between two `YYYY-MM-DD`, `a − b`. */
const daysBetween = (a: string, b: string) => (Date.parse(a) - Date.parse(b)) / 86_400_000;
const YEAR_DAYS = 365.25;

/** The cost of a set of changed cells: sharpness lost, age added. */
export interface ReviewCost {
  cells: number;
  /** Cells whose pick goes from 0.3 m to coarser. */
  sharpToCoarse: number;
  /** Mean years older over the changed cells (0 for none). */
  yearsOlder: number;
}

export function costOf(cells: readonly ReviewCell[]): ReviewCost {
  const changed = cells.filter((c) => c.from.itemId !== c.to.itemId);
  const days = changed.reduce((n, c) => n + daysBetween(c.from.acquired, c.to.acquired), 0);
  return {
    cells: changed.length,
    sharpToCoarse: changed.filter(
      (c) => isSharpNaipFrame(c.from.gsd) && !isSharpNaipFrame(c.to.gsd),
    ).length,
    yearsOlder: changed.length === 0 ? 0 : days / changed.length / YEAR_DAYS,
  };
}

/** One flight day on the sheet. */
export interface ReviewDay {
  state: NaipState;
  acquired: string;
  gsd: number;
  /** Its scored frames, by verdict. */
  counts: Record<FoliageVerdict, number>;
  /** Its frames the strikes strike; `whole` when a ruling strikes the day. */
  struck: { whole: boolean; frames: string[] };
  /** A handful of its frames, from most turned to greenest. */
  samples: ReviewFrame[];
  /** Cells whose pick was this day's and changes. */
  changed: ReviewCell[];
  /** Cells whose pick is this day's and stays, turned, for want of a green frame. */
  keptOffSeason: ReviewCell[];
  /** Where the changed cells go: a flight (`ST YYYY-MM-DD gsd`) and how many. */
  fallsTo: { flight: string; cells: number }[];
  cost: ReviewCost;
}

/** A state's line in the summary. */
export interface ReviewStateRow {
  state: NaipState;
  cells: number;
  changed: number;
  sharpToCoarse: number;
  /** Mean years older over the changed cells. */
  yearsOlder: number;
  /** Mean pick age change over all the state's cells, years. */
  yearsOlderAll: number;
  /** After the strikes: picks by `YYYY · gsd m`, newest first. */
  mix: { flight: string; cells: number }[];
}

/** A pick that still reads turned after the strikes, and why. */
export interface StillTurned {
  key: string;
  pick: ReviewFrame;
  why: NaipOffSeasonWhy | 'cloudKept' | 'keptByRule' | 'notStruck';
}

/**
 * Why a cell is a known off-season cell: the off-season step's two, or `ruled` — named by the
 * founder's ruling of 2026-11-27 (western Maine, no green frame at 0.6 m or better under the first
 * measure) though its pick no longer reads turned. Kept on the list so the July check revisits it.
 */
export type KnownOffSeasonWhy = NaipOffSeasonWhy | 'ruled';

/**
 * **The ~80 western Maine cells the founder's ruling of 2026-11-27 named** (D319 ruling 3): every
 * leaf-on frame at 0.6 m or better read turned under the first measure, so each keeps its newest
 * sharpest frame (76 on ME 27 September 2023 at 0.3 m, two on 30 September 2023, two on ME
 * 19 September 2021 at 0.6 m). Under the second measure (D354) 43 of them read summer and are ordinary
 * picks of **the same frame**; the founder kept all of them named as known off-season cells. The
 * off-season step names only the cells it reaches, so this list carries the rest into the review
 * file and the sheet (never the manifest). Sorted.
 */
export const FOLIAGE_RULED_OFF_SEASON: readonly string[] = [
  '4407001ne',
  '4407001se',
  '4407002ne',
  '4407002nw',
  '4407002se',
  '4407002sw',
  '4407003ne',
  '4407003nw',
  '4407003se',
  '4407003sw',
  '4407004nw',
  '4407004sw',
  '4407009ne',
  '4407009se',
  '4407010ne',
  '4407010nw',
  '4407010se',
  '4407010sw',
  '4407011ne',
  '4407011nw',
  '4407011se',
  '4407011sw',
  '4407012nw',
  '4407012sw',
  '4407017ne',
  '4407017se',
  '4407018ne',
  '4407018nw',
  '4407018sw',
  '4407019nw',
  '4407019sw',
  '4407020nw',
  '4407025ne',
  '4407026ne',
  '4407026nw',
  '4407026se',
  '4407027sw',
  '4407028nw',
  '4407036ne',
  '4407036se',
  '4407036sw',
  '4407043nw',
  '4407044ne',
  '4407044nw',
  '4407047ne',
  '4407047nw',
  '4507034se',
  '4507034sw',
  '4507035nw',
  '4507035sw',
  '4507041ne',
  '4507041nw',
  '4507041se',
  '4507041sw',
  '4507042ne',
  '4507042nw',
  '4507042se',
  '4507042sw',
  '4507043nw',
  '4507043sw',
  '4507049ne',
  '4507049nw',
  '4507049se',
  '4507049sw',
  '4507050ne',
  '4507050nw',
  '4507050se',
  '4507050sw',
  '4507051nw',
  '4507051sw',
  '4507057ne',
  '4507057nw',
  '4507057se',
  '4507058ne',
  '4507058nw',
  '4507058se',
  '4507058sw',
  '4507059nw',
  '4507059se',
  '4507059sw',
];

export interface FoliageReview {
  campaign: string;
  walkedOn: string;
  /** The walk's item count. */
  items: number;
  /** The walk's frames (`naipCatalogHash`). */
  catalogHash: string;
  /** The cloud review's exclusions the rule ran under (`naipExclusionsHash`). */
  exclusionsHash: string;
  threshold: number;
  /** Frames judged, and how they read (unscored: no thumbnail). */
  scored: number;
  unscored: number;
  verdicts: Record<FoliageVerdict, number>;
  /** The rulings a person wrote (whole days), then the rule's frame entries. */
  strikes: NaipFoliageStrike[];
  decisions: ReviewDecision[];
  /**
   * Does the committed list (core's `NAIP_FOLIAGE_STRIKES`) say exactly this, for this walk and
   * cloud review (`NAIP_FOLIAGE_STRIKES_WALK`, which the select stage holds every build to)?
   */
  committed: { matches: boolean; missing: string[]; extra: string[]; sameWalk: boolean };
  cellsTotal: number;
  states: ReviewStateRow[];
  total: ReviewCost;
  /** Days whose strikes change a pick or keep one turned, most cells first. */
  days: ReviewDay[];
  /** Days with struck frames that change no pick (fallbacks only). */
  quietDays: ReviewDay[];
  /** Picks after the strikes scoring borderline, by day, with what striking them too would do. */
  borderline: { day: ReviewDay; picks: ReviewFrame[]; ifStruck: ReviewCost }[];
  /** The rule's closest calls: decisions within 0.05 of the floor, and within 90 days of two years. */
  closest: { floor: ReviewDecision[]; years: ReviewDecision[] };
  /** Every cell the off-season step reaches after the strikes. */
  offSeason: { key: string; why: NaipOffSeasonWhy; pick: ReviewFrame }[];
  /** The off-season step's cells and the ruling's, each once, sorted by key. */
  knownOffSeason: { key: string; why: KnownOffSeasonWhy; pick: ReviewFrame }[];
  stillTurned: StillTurned[];
  /** The selections, for the caller's own checks. */
  before: NaipSelection;
  after: NaipSelection;
}

const VERDICTS: readonly FoliageVerdict[] = ['turned', 'borderline', 'green', 'noVerdict'];
const zeroCounts = () =>
  Object.fromEntries(VERDICTS.map((v) => [v, 0])) as Record<FoliageVerdict, number>;
const gsdLabel = (gsd: number) => `${Math.round(gsd * 10) / 10}`;
export const flightLabel = (f: Pick<ReviewFrame, 'state' | 'acquired' | 'gsd'>) =>
  `${f.state} ${f.acquired} ${gsdLabel(f.gsd)} m`;

/** `n` items spread evenly over `items` (all of them when there are fewer), in order. */
export function spread<T>(items: readonly T[], n: number): T[] {
  if (items.length <= n) return [...items];
  if (n <= 1) return items.slice(0, n);
  return Array.from(
    { length: n },
    (_, i) => items[Math.round((i * (items.length - 1)) / (n - 1))] as T,
  );
}

/** A strike's name, for comparing two lists: its item id, or its flight day. */
const strikeName = (s: NaipFoliageStrike) =>
  isNaipFlightStrike(s) ? `day ${flightDayOf(s.flight)}` : s.itemId;

export interface FoliageReviewDeps {
  walk: () => Promise<CatalogSnapshot>;
  /** Scores frames (`foliagePixels` over their thumbnails); `null` for one that couldn't be. */
  score: (targets: readonly ScoreTarget[]) => Promise<Map<string, FoliageScore | null>>;
  log: (line: string) => void;
  exclusions?: readonly NaipExclusion[];
  /** The committed list, to compare against (core's `NAIP_FOLIAGE_STRIKES`). */
  committed?: readonly NaipFoliageStrike[];
  /** What the committed list was made from; by default core's, for core's list (else none). */
  committedWalk?: NaipFoliageWalk | null;
  /** A person's whole-day rulings; by default the committed list's whole-day entries. */
  rulings?: readonly NaipFoliageStrike[];
  kept?: readonly string[];
  /** The cells the founder's ruling names (`FOLIAGE_RULED_OFF_SEASON`). */
  ruledOffSeason?: readonly string[];
  /** The whole-catalog proof; injectable only so a test can make it fail. */
  check?: typeof checkSelection;
}

/** A review the stage won't hand over: the strikes broke the rule's invariants. */
export class FoliageRefusal extends StageRefusal {
  override name = 'FoliageRefusal';
}

/**
 * The whole review: walk, score, apply the rule, and measure. Refuses (`FoliageRefusal`) when the
 * selection run with the strikes leaves a hole, breaks an invariant, or moves a frame the cloud
 * review settled.
 */
export async function runFoliageReview(
  args: { campaign: string; threshold?: number },
  deps: FoliageReviewDeps,
): Promise<FoliageReview> {
  const threshold = args.threshold ?? FOLIAGE_TURNED_BELOW;
  const exclusions = deps.exclusions ?? NAIP_EXCLUSIONS;
  const committed = deps.committed ?? NAIP_FOLIAGE_STRIKES;
  const rulings = deps.rulings ?? committed.filter(isNaipFlightStrike);
  const kept = deps.kept ?? NAIP_CLOUD_KEPT;
  const ruledOffSeason = deps.ruledOffSeason ?? FOLIAGE_RULED_OFF_SEASON;

  const snapshot = await deps.walk();
  const candidates = snapshot.items;
  const targets = foliageTargets(candidates, exclusions);
  deps.log(`[foliage] scoring ${targets.length} frames flown from 1 September`);
  const scores = await deps.score(
    targets.map((t) => ({
      itemId: t.itemId,
      thumbnail: (t as { thumbnail?: string | null }).thumbnail ?? null,
    })),
  );
  const rule = applyFoliageRule(candidates, scores, { threshold, exclusions, rulings, kept });
  const strikes: NaipFoliageStrike[] = [...rulings, ...rule.strikes];
  // Measured against no foliage strike at all: what the whole list does, rulings and rule alike.
  const before = selectNaipPicks(candidates, exclusions);
  const after = selectNaipPicks(candidates, exclusions, strikes);

  const check = (deps.check ?? checkSelection)(candidates, exclusions, after, strikes);
  if (check.holes.length > 0 || check.violations.length > 0) {
    throw new FoliageRefusal(
      'foliage.breaksRule',
      `the strikes break the rule: ${[...check.holes.map((h) => `hole ${h}`), ...check.violations].slice(0, 10).join('; ')}`,
    );
  }
  // A frame the cloud review kept stays its cell's pick, whatever the foliage lists say: measured
  // against the rule with no foliage strike at all, so a ruling can't move one either.
  const keptPicks = new Set(kept);
  const beforeByKey = new Map(before.picks.map((p) => [p.key, p]));
  const afterByKey = new Map(after.picks.map((p) => [p.key, p]));
  for (const p of before.picks) {
    if (keptPicks.has(p.pick.itemId) && afterByKey.get(p.key)?.pick.itemId !== p.pick.itemId) {
      throw new FoliageRefusal(
        'foliage.movesKept',
        `the foliage strikes move ${p.key}, whose pick the cloud review kept`,
      );
    }
  }

  const frame = (c: NaipCandidate): ReviewFrame => {
    const judged = isFoliageScored(c.acquired);
    const s = scores.get(c.itemId);
    return {
      itemId: c.itemId,
      key: c.key,
      state: c.state,
      acquired: c.acquired,
      gsd: c.gsd,
      green: judged && s != null ? greenShare(s) : null,
      verdict: judged ? foliageVerdict(s, threshold) : 'notJudged',
    };
  };
  const whyOf = new Map(after.offSeason.map((c) => [c.key, c.why]));
  const cells: ReviewCell[] = after.picks.map((p) => ({
    key: p.key,
    from: frame((beforeByKey.get(p.key) as NaipCellPick).pick),
    to: frame(p.pick),
    offSeason: whyOf.get(p.key) ?? null,
  }));

  // Per state, by the labeled state of the pick before.
  const states: ReviewStateRow[] = [];
  for (const state of [...new Set(cells.map((c) => c.from.state))].sort()) {
    const mine = cells.filter((c) => c.from.state === state);
    const cost = costOf(mine);
    const mix = new Map<string, number>();
    for (const c of cells.filter((c) => c.to.state === state)) {
      const label = `${c.to.acquired.slice(0, 4)} · ${gsdLabel(c.to.gsd)} m`;
      mix.set(label, (mix.get(label) ?? 0) + 1);
    }
    const allDays = mine.reduce((n, c) => n + daysBetween(c.from.acquired, c.to.acquired), 0);
    states.push({
      state,
      cells: mine.length,
      changed: cost.cells,
      sharpToCoarse: cost.sharpToCoarse,
      yearsOlder: cost.yearsOlder,
      yearsOlderAll: allDays / mine.length / YEAR_DAYS,
      mix: [...mix]
        .sort(([a], [b]) => (a < b ? 1 : -1))
        .map(([flight, n]) => ({ flight, cells: n })),
    });
  }

  // Per flight day: every day with a scored leaf-on frame the strikes touch.
  const struckNow = naipFoliageStruck(strikes);
  const dayFrames = new Map<string, NaipCandidate[]>();
  for (const t of targets.filter(leafOn)) {
    dayFrames.set(flightDayOf(t), [...(dayFrames.get(flightDayOf(t)) ?? []), t]);
  }
  const ruledDays = new Set(rulings.filter(isNaipFlightStrike).map((s) => flightDayOf(s.flight)));
  const dayOf = (day: string): ReviewDay => {
    const own = dayFrames.get(day) as NaipCandidate[];
    const frames = own.map(frame);
    const counts = zeroCounts();
    for (const f of frames) counts[f.verdict as FoliageVerdict]++;
    const changed = cells.filter(
      (c) => flightDayOf(c.from) === day && c.from.itemId !== c.to.itemId,
    );
    const keptOffSeason = cells.filter(
      (c) => flightDayOf(c.to) === day && c.offSeason === 'allTurned',
    );
    const fallsTo = new Map<string, number>();
    for (const c of changed)
      fallsTo.set(flightLabel(c.to), (fallsTo.get(flightLabel(c.to)) ?? 0) + 1);
    const byGreen = [...frames].sort(
      (a, b) => (a.green ?? 2) - (b.green ?? 2) || (a.itemId < b.itemId ? -1 : 1),
    );
    const turned = byGreen.filter((f) => f.verdict === 'turned');
    const rest = byGreen.filter((f) => f.verdict !== 'turned' && f.green !== null);
    const [state, acquired] = day.split(' ') as [NaipState, string];
    return {
      state,
      acquired,
      gsd: (frames[0] as ReviewFrame).gsd,
      counts,
      struck: {
        whole: ruledDays.has(day),
        frames: own.filter((f) => struckNow(f)).map((f) => f.itemId),
      },
      samples: [...spread(turned, 4), ...spread(rest, 2)],
      changed,
      keptOffSeason,
      fallsTo: [...fallsTo]
        .sort(([a, x], [b, y]) => y - x || (a < b ? -1 : 1))
        .map(([flight, n]) => ({ flight, cells: n })),
      cost: costOf(changed),
    };
  };
  const touched = [...dayFrames.entries()]
    .filter(([, fs]) => fs.some((f) => struckNow(f)))
    .map(([day]) => dayOf(day));
  const order = (a: ReviewDay, b: ReviewDay) =>
    b.changed.length + b.keptOffSeason.length - (a.changed.length + a.keptOffSeason.length) ||
    (flightDayOf(a) < flightDayOf(b) ? -1 : 1);
  const days = touched.filter((d) => d.changed.length + d.keptOffSeason.length > 0).sort(order);
  const quietDays = touched
    .filter((d) => d.changed.length + d.keptOffSeason.length === 0)
    .sort(order);

  // Borderline picks: what striking them too would do, day by day.
  const borderlinePicks = cells.filter(
    (c) => c.to.verdict === 'borderline' && c.offSeason === null,
  );
  const borderline: FoliageReview['borderline'] = [];
  for (const day of [...new Set(borderlinePicks.map((c) => flightDayOf(c.to)))].sort()) {
    const picks = borderlinePicks.filter((c) => flightDayOf(c.to) === day).map((c) => c.to);
    const more: NaipFoliageStrike[] = picks.map((p) => ({
      itemId: p.itemId,
      reason: 'turned',
      reviewedBy: 'proposed',
      reviewedOn: FOLIAGE_RULE_APPROVED_ON,
    }));
    const further = selectNaipPicks(candidates, exclusions, [...strikes, ...more]);
    const furtherBy = new Map(further.picks.map((p) => [p.key, p]));
    const ifStruck = costOf(
      picks.map((p) => ({
        key: p.key,
        from: p,
        to: frame((furtherBy.get(p.key) as NaipCellPick).pick),
        offSeason: null,
      })),
    );
    borderline.push({ day: dayOf(day), picks, ifStruck });
  }
  borderline.sort(
    (a, b) => b.picks.length - a.picks.length || (flightDayOf(a.day) < flightDayOf(b.day) ? -1 : 1),
  );

  const decisions: ReviewDecision[] = rule.decisions.map((d) => ({
    key: d.key,
    frame: frame(d.frame),
    replacement: frame(d.replacement),
    struck: d.struck,
    why: d.why,
    yearsOlder: daysBetween(d.frame.acquired, d.replacement.acquired) / YEAR_DAYS,
  }));
  const weighed = decisions.filter((d) => d.why !== 'notAPick' && d.why !== 'noGreenReplacement');
  const closest = {
    floor: weighed
      .filter((d) => Math.abs((d.frame.green as number) - FOLIAGE_STRIKE_FLOOR) < 0.05)
      .sort((a, b) => (a.frame.green as number) - (b.frame.green as number)),
    years: weighed
      .filter((d) => Math.abs(d.yearsOlder - FOLIAGE_REPLACEMENT_YEARS) < 90 / YEAR_DAYS)
      .sort((a, b) => a.yearsOlder - b.yearsOlder),
  };

  const pickFrame = new Map(cells.map((c) => [c.key, c.to]));
  const offSeason = after.offSeason.map((c) => ({
    ...c,
    pick: pickFrame.get(c.key) as ReviewFrame,
  }));
  const known = new Map<string, FoliageReview['knownOffSeason'][number]>(
    offSeason.map((c) => [c.key, c]),
  );
  for (const key of ruledOffSeason) {
    const pick = pickFrame.get(key);
    if (pick !== undefined && !known.has(key)) known.set(key, { key, why: 'ruled', pick });
  }
  const keptByRule = new Set(rule.decisions.filter((d) => !d.struck).map((d) => d.frame.itemId));
  const stillTurned: StillTurned[] = cells
    .filter((c) => c.to.verdict === 'turned')
    .map((c) => ({
      key: c.key,
      pick: c.to,
      why:
        c.offSeason ??
        (keptPicks.has(c.to.itemId)
          ? 'cloudKept'
          : keptByRule.has(c.to.itemId)
            ? 'keptByRule'
            : 'notStruck'),
    }));

  const exclusionsHash = naipExclusionsHash(exclusions);
  const catalogHash = naipCatalogHash(candidates);
  const committedWalk =
    deps.committedWalk !== undefined
      ? deps.committedWalk
      : deps.committed === undefined
        ? NAIP_FOLIAGE_STRIKES_WALK
        : null;
  const sameWalk =
    committedWalk === null ||
    (committedWalk.walkedOn === snapshot.walkedOn &&
      committedWalk.items === candidates.length &&
      committedWalk.catalogHash === catalogHash &&
      committedWalk.exclusionsHash === exclusionsHash);
  const have = new Set(committed.map(strikeName));
  const want = new Set(strikes.map(strikeName));
  const missing = [...want].filter((n) => !have.has(n)).sort();
  const extra = [...have].filter((n) => !want.has(n)).sort();

  const verdicts = zeroCounts();
  let unscored = 0;
  for (const t of targets) {
    if (scores.get(t.itemId) == null) unscored++;
    verdicts[foliageVerdict(scores.get(t.itemId), threshold)]++;
  }
  return {
    campaign: args.campaign,
    walkedOn: snapshot.walkedOn,
    items: candidates.length,
    catalogHash,
    exclusionsHash,
    threshold,
    scored: targets.length - unscored,
    unscored,
    verdicts,
    strikes,
    decisions,
    committed: {
      matches: missing.length + extra.length === 0 && sameWalk,
      missing,
      extra,
      sameWalk,
    },
    cellsTotal: cells.length,
    states,
    total: costOf(cells),
    days,
    quietDays,
    borderline,
    closest,
    offSeason,
    knownOffSeason: [...known.values()].sort((a, b) => (a.key < b.key ? -1 : 1)),
    stillTurned,
    before,
    after,
  };
}

const fileFrame = (f: ReviewFrame): ReviewFileFrame => ({
  itemId: f.itemId,
  acquired: f.acquired,
  gsd: Math.round(f.gsd * 100) / 100,
  score: f.green === null ? null : Math.round(f.green * 1000) / 1000,
});

/** The review file for a review: what is committed as `scripts/aerial/review/<campaign>-foliage.json`. */
export function reviewFile(review: FoliageReview): FoliageReviewFile {
  return {
    status:
      review.threshold === FOLIAGE_TURNED_BELOW ? REVIEW_STATUS : proposedStatus(review.threshold),
    rule: FOLIAGE_RULE_WORDS,
    campaign: review.campaign,
    walkedOn: review.walkedOn,
    items: review.items,
    catalogHash: review.catalogHash,
    exclusionsHash: review.exclusionsHash,
    measureVersion: FOLIAGE_MEASURE_VERSION,
    threshold: review.threshold,
    floor: FOLIAGE_STRIKE_FLOOR,
    replacementYears: FOLIAGE_REPLACEMENT_YEARS,
    reviewedBy: review.threshold === FOLIAGE_TURNED_BELOW ? 'founder' : 'proposed',
    reviewedOn: FOLIAGE_RULE_APPROVED_ON,
    strikes: review.strikes,
    kept: review.decisions
      .filter((d) => !d.struck)
      .map((d) => ({
        key: d.key,
        ...fileFrame(d.frame),
        replacement: fileFrame(d.replacement),
        why: d.why as RuleKeptWhy,
      })),
    knownOffSeason: review.knownOffSeason.map((c) => ({
      key: c.key,
      why: c.why,
      pick: fileFrame(c.pick),
    })),
  };
}
