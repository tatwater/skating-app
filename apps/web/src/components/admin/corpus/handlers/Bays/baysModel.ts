import {
  BAY_FLOOR_SHARE,
  type WaterBodyClass,
  waterBodyClassLabel,
  waterBodyDisplayName,
} from '@skating/core';

import { sharePercent } from '@/components/kit/overlap-gauge';

import type { BayParentView, CorpusItemOf } from '../../corpusTypes';
import { distanceWords } from '../../list/taskRows';
import { acresText, raisedAgainWords } from '../taskFacts';
import { BAY_WORDS as W } from './bayWords';
import type { HolderRow } from './HolderRows';

/**
 * **Board 4.5's facts, from the item and `bayParents` alone** — pure, so every rule is tested
 * without a page. The item is `corpusTasks.item`'s Orphan bays view (`BaysItemFacts` over the
 * frame's base); the candidates are `corpusBays.bayParents`' live answer, each with each verb's
 * refusal for it by the write's own rule. Every verb is read from those answers (absent: not drawn;
 * a sentence: refused, never a button; `null`: allowed), and nothing not recorded is guessed.
 *
 * - *Make a bay of …* and *Demote to landmark* take a parent: drawn for the candidate picked when the
 *   lane offers the verb (`can` holds it) and the candidate's own answer allows it.
 * - *Fold into <lake>'s <bay>* (D323) is drawn for a picked candidate that already holds a bay over
 *   the clip, where its own answer allows it — the server's per-candidate `existingBay`.
 * - *Not a bay* takes a class, never a parent: drawn where `can.notABay` allows it.
 */

export type BaysItem = CorpusItemOf<'orphanBays'>;
export type BayVerb = 'makeBay' | 'bayToLandmark' | 'notABay' | 'foldIntoBay';
export type Candidate = BayParentView;

/** A parent lever: the verb, its button's words, its key, and the parent (or bay) it is asked with. */
export type BayLever =
  | {
      verb: 'makeBay' | 'bayToLandmark';
      label: string;
      hotkey: 'M' | 'D';
      what: string;
      parent: Candidate;
    }
  | {
      verb: 'foldIntoBay';
      label: string;
      hotkey: 'F';
      what: string;
      parent: Candidate;
      subAreaId: NonNullable<Candidate['existingBay']>['id'];
    };

/**
 * The tick on every holder bar: the share *Make a bay* needs (`BAY_FLOOR_SHARE`, a quarter) — the
 * founder's ruling, 2026-11-28 (it read *Half*, at 0.5, a bar no verb asks). One constant to move.
 */
export const BAR_TICK = BAY_FLOOR_SHARE;

/** The classes *Not a bay* offers: every class a body of its own may take (never a bay). */
export const NOT_A_BAY_CLASSES: readonly WaterBodyClass[] = [
  'lakePond',
  'reservoir',
  'wetland',
  'river',
];

const isOpen = (item: Pick<BaysItem, 'decided'>) => item.decided === null;

/** A bay's name as the page says it ("Unnamed water" for none). */
export const bayName = (item: Pick<BaysItem, 'body'>): string =>
  waterBodyDisplayName(item.body.name);

/** "43 %", floored so a row never claims a share it doesn't have. */
export const shareWords = (share: number): string => `${sharePercent(share)} %`;

/** Acres as the board writes them ("48 ac"). */
const ac = (acres: number): string => `${acresText(acres)} ac`;

/** The fold a candidate offers: its existing bay, where its own answer allows the fold. */
function foldOf(c: Candidate): NonNullable<Candidate['existingBay']> | null {
  return c.existingBay !== null && c.foldIntoBay === null ? c.existingBay : null;
}

/** Whether a candidate can be picked: some parent verb is drawn for it on this open task. */
export function pickable(item: Pick<BaysItem, 'can' | 'decided'>, c: Candidate): boolean {
  if (!isOpen(item)) return false;
  return (
    ('makeBay' in item.can && c.makeBay === null) ||
    ('bayToLandmark' in item.can && c.bayToLandmark === null) ||
    foldOf(c) !== null
  );
}

/** The parent a task opens on (Review 11 rule 3): the suggested one, else the first pickable. */
export function defaultParent(
  item: Pick<BaysItem, 'can' | 'decided'>,
  candidates: readonly Candidate[],
): Candidate | null {
  return (
    candidates.find((c) => c.suggested && pickable(item, c)) ??
    candidates.find((c) => pickable(item, c)) ??
    null
  );
}

/** Why a candidate is no choice, across its figures: its size, its kind, else the write's words. */
export function candidateNote(
  item: Pick<BaysItem, 'can' | 'decided'>,
  c: Candidate,
): string | null {
  if (c.smallerThanBay) return W.smallerThanBay;
  if (c.isBay) return W.isABay;
  if (!isOpen(item) || pickable(item, c)) return null;
  return c.makeBay ?? c.bayToLandmark ?? null;
}

/** A candidate's sub-line: its acres and whether it touches the bay ("4,468 ac · touching"). */
export function candidateSub(c: Candidate): string {
  return [c.acres === null ? null : ac(c.acres), c.touching ? W.touching : W.notTouching]
    .filter((p): p is string => p !== null)
    .join(' · ');
}

/** *Who could hold it*, as `HolderRows` draws it: every candidate, the ones no choice quiet. */
export function candidateRows(
  item: Pick<BaysItem, 'can' | 'decided' | 'outlineAcres'>,
  candidates: readonly Candidate[],
): HolderRow[] {
  return candidates.map((c) => {
    const note = candidateNote(item, c);
    const choice = pickable(item, c);
    return {
      value: c.id,
      name: waterBodyDisplayName(c.name),
      sub: candidateSub(c),
      suggested: c.suggested,
      disabled: isOpen(item) && !choice,
      ...(note !== null ? { note } : {}),
      share: c.share,
      figure: shareWords(c.share),
      kept: W.keptOf(acresText(c.keepsAcres), ac(item.outlineAcres)),
    };
  });
}

/** Once decided (or before any read): the holders the measure found, read only. */
export function holderRows(item: Pick<BaysItem, 'holders'>): HolderRow[] {
  return (item.holders ?? []).map((h) => ({
    value: h.id,
    name: waterBodyDisplayName(h.name),
    ...(h.offMeters !== null ? { sub: W.off(distanceWords(h.offMeters)) } : {}),
    share: h.share,
    figure: shareWords(h.share),
  }));
}

/**
 * The bar's parent levers for the candidate picked, in its order: the fold first where the lake
 * already holds the bay (D323: making a bay there would draw it twice, so the fold leads, and stays
 * in sight when a narrow bar folds the rest into *More*), then make, then demote.
 */
export function leversOf(item: BaysItem, parent: Candidate | null): BayLever[] {
  if (!isOpen(item) || parent === null) return [];
  const lake = waterBodyDisplayName(parent.name);
  const out: BayLever[] = [];
  const fold = foldOf(parent);
  if (fold !== null) {
    out.push({
      verb: 'foldIntoBay',
      label: W.foldInto(lake, fold.name),
      hotkey: 'F',
      what: W.whatFold(fold.name),
      parent,
      subAreaId: fold.id,
    });
  }
  if ('makeBay' in item.can && parent.makeBay === null) {
    out.push({
      verb: 'makeBay',
      label: W.makeABayOf(lake),
      hotkey: 'M',
      what: W.whatMake(lake),
      parent,
    });
  }
  if ('bayToLandmark' in item.can && parent.bayToLandmark === null) {
    out.push({
      verb: 'bayToLandmark',
      label: W.demote,
      hotkey: 'D',
      what: W.whatDemote(lake),
      parent,
    });
  }
  return out;
}

/** *Not a bay*'s classes: every class a body of its own may take but the one it has (no change). */
export const notABayClasses = (item: Pick<BaysItem, 'body'>): WaterBodyClass[] =>
  NOT_A_BAY_CLASSES.filter((cls) => cls !== item.body.cls);

/** *Not a bay* is drawn: the lane offers it and `can` allows it (it takes a class, not a parent). */
export const notABayOffered = (item: Pick<BaysItem, 'can' | 'decided'>): boolean =>
  isOpen(item) && item.can.notABay === null;

/**
 * What the item refuses, said once in the body when the bar would hold nothing for a parent:
 * `can`'s sentences (the suggested parent's), grouped by sentence. Nothing once decided, nothing
 * while a parent lever is drawn.
 */
export function refusalsSaid(
  item: Pick<BaysItem, 'can' | 'decided'>,
  parentLevers: number,
): string[] {
  if (!isOpen(item) || parentLevers > 0) return [];
  const words: Record<BayVerb, string> = {
    makeBay: 'Make a bay',
    bayToLandmark: W.demote,
    notABay: W.notABay,
    foldIntoBay: W.fold,
  };
  const byWhy = new Map<string, string[]>();
  for (const verb of ['makeBay', 'bayToLandmark', 'foldIntoBay', 'notABay'] as const) {
    const answer = item.can[verb];
    if (typeof answer !== 'string') continue;
    byWhy.set(answer, [...(byWhy.get(answer) ?? []), words[verb]]);
  }
  if (byWhy.size === 1) return [...byWhy.keys()];
  return [...byWhy].map(([why, verbs]) => W.refused(verbs.join(', '), why));
}

/**
 * What the picked parent refuses while the bar holds another of its levers, said once in the body —
 * a lake the orphan only touches draws *Demote to landmark* and says here why it can't take the bay
 * (D329), never as a disabled button. Nothing once decided, without a parent, or with no lever drawn
 * ({@link refusalsSaid} speaks then).
 */
export function parentRefusalsSaid(
  item: Pick<BaysItem, 'can' | 'decided'>,
  parent: Candidate | null,
  parentLevers: number,
): string[] {
  if (!isOpen(item) || parent === null || parentLevers === 0) return [];
  const words = { makeBay: 'Make a bay', bayToLandmark: W.demote } as const;
  return (['makeBay', 'bayToLandmark'] as const).flatMap((verb) => {
    const why = parent[verb];
    return verb in item.can && typeof why === 'string' ? [W.refused(words[verb], why)] : [];
  });
}

/** *As a bay of …*: what the clip keeps and drops, how it reads, the reports that move. */
export function asABayRows(
  item: Pick<BaysItem, 'body'>,
  parent: Candidate,
): { label: string; value: string }[] {
  return [
    { label: W.keeps, value: W.keepsWords(ac(parent.keepsAcres)) },
    { label: W.drops, value: W.dropsWords(ac(parent.dropsAcres)) },
    {
      label: W.reads,
      value: W.readsWords(waterBodyDisplayName(parent.name), bayName(item)),
    },
    {
      label: W.reports,
      value: W.reportsMove(parent.reportsMoving.count, parent.reportsMoving.capped),
    },
  ];
}

/** *The other ways out*: a landmark, not a bay — and the fold, where the picked lake offers one. */
export function otherWaysRows(parent: Candidate | null): { label: string; value: string }[] {
  const fold = parent === null ? null : foldOf(parent);
  return [
    ...(fold !== null ? [{ label: W.fold, value: W.foldWords(fold.name) }] : []),
    { label: W.landmark, value: W.landmarkWords },
    { label: W.notABay, value: W.notABayWords },
  ];
}

/** The pane head's line: "Hebron Bay · Hebron, NH · 112 ac". */
export function headLine(item: Pick<BaysItem, 'body' | 'outlineAcres'>): string {
  return [bayName(item), item.body.place, ac(item.body.acres ?? item.outlineAcres)]
    .filter((p) => p !== '')
    .join(' · ');
}

/** The map's legend: the bay, the holder picked (the others go by their names). */
export function mapLabels(
  item: Pick<BaysItem, 'body' | 'outlineAcres'>,
  parent: Pick<Candidate, 'name'> | null,
): { bay: string; picked?: string } {
  return {
    bay: W.legendBay(bayName(item), ac(item.outlineAcres)),
    ...(parent !== null ? { picked: W.legendPicked(waterBodyDisplayName(parent.name)) } : {}),
  };
}

/** The bodies the map draws (at most three): the picked parent first, then the item's holders. */
export function mapHolderIds(
  item: Pick<BaysItem, 'holders'>,
  parent: Pick<Candidate, 'id'> | null,
): BaysItem['body']['id'][] {
  const ids = [...(parent !== null ? [parent.id] : []), ...(item.holders ?? []).map((h) => h.id)];
  return [...new Set(ids)].slice(0, 3);
}

/** The *asked again* note (D306): the bay's outline changed since it was settled. */
export const raisedAgainNote = (item: Pick<BaysItem, 'raisedAgain'>, timeZone?: string) =>
  raisedAgainWords(item.raisedAgain, 'its outline', timeZone);

/** The receipt a landed decision raises (present tense), and the audit verb a merge's Undo reads. */
export function receiptOf(lever: BayLever | { verb: 'notABay'; bodyClass: WaterBodyClass }): {
  title: string;
  description?: string;
  action?: string;
} {
  switch (lever.verb) {
    case 'makeBay':
      return {
        title: W.receiptMade(waterBodyDisplayName(lever.parent.name)),
        description: W.receiptMergeDetail,
        action: 'merge_waterbody',
      };
    case 'bayToLandmark':
      return {
        title: W.receiptDemoted(waterBodyDisplayName(lever.parent.name)),
        description: W.receiptMergeDetail,
        action: 'merge_waterbody',
      };
    case 'foldIntoBay':
      return {
        title: W.receiptFolded(
          `${waterBodyDisplayName(lever.parent.name)}’s ${lever.parent.existingBay?.name ?? ''}`,
        ),
        description: W.receiptMergeDetail,
        action: 'merge_waterbody',
      };
    case 'notABay':
      return {
        title: W.receiptReclassed(waterBodyClassLabel(lever.bodyClass)),
        description: W.receiptSettled,
      };
  }
}
