import type { Doc } from '@skating/convex/dataModel';
import {
  type CompletenessField,
  isMeasuredDepthSource,
  type RemovalReason,
  sqMetersToAcres,
  standingOf,
  standingReasonLabel,
  townLabel,
  waterBodyClassLabel,
  waterBodyDisplayName,
} from '@skating/core';

import { listWords } from '@/lib/words';
import { type AuditAction, type AuditTarget, actionLabel } from '../../shell/actionLabels';
import { historyWhen } from '../../shell/consoleTime';
import { dayMonth, dayMonthYear, utcDayMonthYear } from '../../shell/timeWords';
import { abandonLineOf, mergeUndoWhy, unmergeFactsOf, unmergeLine } from '../../shell/unmergeLine';
import type { BodyTabKey } from './bodySearch';

/**
 * The Body console's left column, from the records — pure, so every rule is tested without a page:
 * the lockup's figures, the boost, the identity list, the outline's trust, what is asked of the
 * body, and its history. Completeness is never decided here: the console draws the answer the
 * server stores for the body (core's `bodyCompleteness`, read through `bodies.preview`). **`null`
 * means not recorded** and is drawn as absent, never as zero (a depth nobody measured is not a
 * depth of 0 m).
 */

/** The fields of a body the console reads. */
export type BodyRecord = Pick<
  Doc<'waterBodies'>,
  | '_id'
  | 'name'
  | 'nameClaims'
  | 'type'
  | 'source'
  | 'geometrySource'
  | 'osmId'
  | 'nhdId'
  | 'threeDhpId'
  | 'gnisId'
  | 'polygon'
  | 'surfaceAreaSqM'
  | 'shorelineM'
  | 'meanDepthM'
  | 'maxDepthM'
  | 'meanDepthSource'
  | 'maxDepthSource'
  | 'elevationM'
  | 'windRose'
  | 'fetchProfileM'
  | 'curatedBoost'
  | 'publicAccess'
  | 'accessKind'
  | 'reviewStatus'
  | 'dedupStatus'
  | 'removedAt'
  | 'removalReason'
  | 'dormant'
  | 'activatedAt'
  | 'createdAt'
>;

/**
 * An audit row as `bodyConsole.history` returns it — the fields the column reads. The history is the
 * body's whole family (its bays, landmarks, put-ins, lots, absorbed bodies…), so a row says whose.
 */
export interface HistoryAction {
  id: string;
  action: AuditAction;
  targetType: AuditTarget;
  targetId: string;
  createdAt: number;
  actor: { displayName: string; username: string; profileImageUrl?: string } | null;
  /** The reason the actor gave, or the machine's own words. */
  reason?: string;
  /** The row's stored facts (an unmerge's `done` and `left`), as the read serves them. */
  metadata?: unknown;
  /** What the viewer can do about the row, as the undo engine says (a pre-v2 merge's `why`). */
  undo?: { state: string; why?: string };
  /** The row this one undid (an unmerge's merge). */
  undoesActionId?: string;
}

/** The geometry facts (towns, touching bodies) aren't computed for the body yet. */
export const NOT_COMPUTED = 'not-computed' as const;
/** How a fact not computed yet reads — never *Not recorded yet*, which says the record lacks it. */
export const NOT_COMPUTED_WORDS = 'Not computed yet';
/** How computed towns that came back empty read: the boundaries hold the body in none. */
export const IN_NO_TOWN_WORDS = 'In no town';

// ── Formats ──────────────────────────────────────────────────────────────────────────────────

const int = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

/** "1,143" — whole acres; under one, a tenth, so a small water never reads as none. */
export function acresFigure(sqm: number): string {
  const acres = sqMetersToAcres(sqm);
  return acres < 1 ? acres.toFixed(1) : int.format(acres);
}

/** "1,143 ac" — whole acres; under one, a tenth. */
export function acresText(sqm: number): string {
  return `${acresFigure(sqm)} ac`;
}

/** "9.4" under ten meters, "24" above. */
function meters(m: number): string {
  return m < 10 ? m.toFixed(1).replace(/\.0$/, '') : int.format(m);
}

/** "18.3 km", or meters under one. */
export function lengthText(m: number): string {
  return m < 1000 ? `${int.format(m)} m` : `${(m / 1000).toFixed(1)} km`;
}

/**
 * "17 Sep" — the boards' three-letter month (never ICU's "Sept"), in the viewer's zone unless a
 * story pins one: the console's one formatter (`shell/timeWords`).
 */
export { dayMonth };

/**
 * A History row's time, as the boards write it: the clock today ("14:41"), the weekday this past
 * week ("Sat"), the day and month before that ("29 Sep") — rows keep day-month, never the year
 * (Review 13 #7). The shell's `historyWhen`.
 */
export const historyTime = historyWhen;

/** A status date in the left panel carries its year: "17 Sep 2026" (Review 13 #7). */
export const statusDate = dayMonthYear;

/**
 * A calendar day stored at its UTC midnight (a record's day, a season's 1 July, a dataset's
 * capture day) as "17 Sep 2026": the day it names, never moved into the viewer's zone.
 */
export const recordDate = utcDayMonthYear;

/** Staff are named by first name on the console (the founder's cast). */
export function firstName(displayName: string): string {
  return displayName.trim().split(/\s+/)[0] ?? displayName;
}

// ── The lockup ───────────────────────────────────────────────────────────────────────────────

export interface Figure {
  label: string;
  /** The boxed value; `null` is not recorded, and the figure is left out. */
  value: string | null;
}

export function bodyFigures(b: BodyRecord): Figure[] {
  // A depth reads plainly only when a measured source vouches for it; a modeled one, or one whose
  // source isn't recorded, reads as an estimate ("~8.1") — a global model's guess must never look
  // like a sounding (D3), and core's `lakeCaption` reads an unrecorded source the same way.
  const depthOf = (m: number, source: BodyRecord['meanDepthSource']) =>
    `${source !== undefined && isMeasuredDepthSource(source) ? '' : '~'}${meters(m)}`;
  const mean = b.meanDepthM === undefined ? null : depthOf(b.meanDepthM, b.meanDepthSource);
  const max = b.maxDepthM === undefined ? null : depthOf(b.maxDepthM, b.maxDepthSource);
  const depth =
    mean !== null && max !== null
      ? { label: 'Depth avg / max', value: `${mean} / ${max} m` }
      : max !== null
        ? { label: 'Depth max', value: `${max} m` }
        : mean !== null
          ? { label: 'Depth avg', value: `${mean} m` }
          : { label: 'Depth', value: null };
  return [
    { label: 'Area', value: b.surfaceAreaSqM === undefined ? null : acresText(b.surfaceAreaSqM) },
    depth,
    {
      label: 'Elevation',
      value: b.elevationM === undefined ? null : `${int.format(b.elevationM)} m`,
    },
  ];
}

// ── Completeness ─────────────────────────────────────────────────────────────────────────────

/** The Body console tab that holds each of core's ten — where its amber square goes. */
export const COMPLETENESS_TABS: Record<
  CompletenessField,
  'shape' | 'names' | 'places' | 'access' | 'water'
> = {
  outline: 'shape',
  name: 'names',
  access: 'access',
  depth: 'water',
  elevation: 'water',
  wind: 'water',
  putIns: 'access',
  lots: 'access',
  landmarks: 'places',
  bathymetry: 'water',
};

/**
 * The tabs whose part of the record is missing something, from the stored answer's `missing`: each
 * wears the amber square.
 */
export function attentionTabs(missing: readonly CompletenessField[]): ReadonlySet<BodyTabKey> {
  return new Set(missing.map((field) => COMPLETENESS_TABS[field]));
}

// ── Identity ─────────────────────────────────────────────────────────────────────────────────

export interface Person {
  name: string;
  /** Their photo. */
  src?: string | undefined;
}

export interface BodyIdentity {
  id: string;
  name: string;
  kind: string;
  figures: Figure[];
  boost: { value: number; note: string | null };
  standing: { badge: string; tone: 'lit' | 'dim'; since: string | null; note: string | null };
  /** The public-access ruling; `null` when nobody has ruled. */
  access: { badge: string; ruled: string; by: Person | null } | null;
  shoreline: string | null;
  names: { primary: string; tag: string | null; aliases: string[] };
  ids: { tag: string; value: string }[];
  outline: { tag: string; rings: string };
}

/** The catalog a source reads as, in caps (Review 11 #2). */
const SOURCE_TAG: Record<string, string> = {
  osm: 'OSM',
  nhd: 'NHD',
  '3dhp': '3DHP',
  gnis: 'GNIS',
  user: 'User',
  name: 'Name',
};

/** "The shore and 3 islands", "The shore", "2 shores" — what a polygon's rings are. */
export function ringsText(geom: GeoJSON.Polygon | GeoJSON.MultiPolygon): string {
  const polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
  const shores = polys.length;
  const islands = polys.reduce((n, p) => n + Math.max(0, p.length - 1), 0);
  const shore = shores === 1 ? 'The shore' : `${shores} shores`;
  if (islands === 0) return shore;
  return `${shore} and ${islands} ${islands === 1 ? 'island' : 'islands'}`;
}

/**
 * The latest row of one verb **on the body itself**, newest first in `history` — which holds the
 * whole family's rows, so a bay's or an absorbed body's row of the same verb is never taken for the
 * body's own.
 */
export function latestOnBody(
  history: readonly HistoryAction[],
  bodyId: string,
  action: AuditAction,
): HistoryAction | null {
  return (
    history.find(
      (h) => h.action === action && h.targetType === 'waterbody' && h.targetId === bodyId,
    ) ?? null
  );
}

/**
 * The identity list, from the body and its history (newest first; the family's rows). Who ruled on
 * public access and who set the boost come from the body's own latest row of each verb; when no row
 * read says, nobody is named — never a guess.
 */
export function bodyIdentity(
  b: BodyRecord,
  {
    history,
    timeZone,
  }: {
    history: readonly HistoryAction[];
    timeZone?: string;
  },
): BodyIdentity {
  const standing = standingOf(b);
  const standingView: BodyIdentity['standing'] =
    standing.standing === 'active'
      ? {
          badge: 'Active',
          tone: 'lit',
          since:
            b.activatedAt === undefined ? null : `Since ${statusDate(b.activatedAt, timeZone)}`,
          note: null,
        }
      : standing.standing === 'unlisted'
        ? { badge: 'Unlisted', tone: 'dim', since: null, note: null }
        : {
            badge: standing.standing === 'removed' ? 'Removed' : 'Dormant',
            tone: 'dim',
            since: `Since ${statusDate(standing.since, timeZone)}`,
            note: standingReasonLabel(standing.reason),
          };

  const ruling = b.publicAccess;
  const ruledBy = latestOnBody(history, b._id, 'set_public_access')?.actor ?? null;
  const access: BodyIdentity['access'] =
    ruling === undefined
      ? null
      : {
          badge: ruling.verdict === 'none' ? 'No public access' : 'Accessible',
          ruled: `Ruled ${statusDate(ruling.decidedAt, timeZone)}`,
          by: ruledBy
            ? { name: firstName(ruledBy.displayName), src: ruledBy.profileImageUrl }
            : null,
        };

  const boostRow = latestOnBody(history, b._id, 'set_curated_boost');
  const boostNote = boostRow
    ? `Set ${statusDate(boostRow.createdAt, timeZone)} by ${boostRow.actor ? firstName(boostRow.actor.displayName) : 'the system'}.`
    : null;

  const claims = b.nameClaims ?? [];
  const primaryTag = claims.find((c) => c.value === b.name && c.source !== 'user')?.source;
  const aliases = [...new Set(claims.filter((c) => c.value !== b.name).map((c) => c.value))];

  const ids = (
    [
      ['OSM', b.osmId],
      ['NHD', b.nhdId],
      ['3DHP', b.threeDhpId],
      ['GNIS', b.gnisId],
    ] as const
  ).flatMap(([tag, value]) => (value === undefined ? [] : [{ tag, value }]));

  return {
    id: b._id,
    name: waterBodyDisplayName(b.name),
    kind: waterBodyClassLabel(b.type),
    figures: bodyFigures(b),
    boost: { value: b.curatedBoost ?? 0, note: boostNote },
    standing: standingView,
    access,
    shoreline: b.shorelineM === undefined ? null : lengthText(b.shorelineM),
    names: {
      primary: waterBodyDisplayName(b.name),
      tag: primaryTag === undefined ? null : (SOURCE_TAG[primaryTag] ?? primaryTag.toUpperCase()),
      aliases,
    },
    ids,
    outline: {
      tag: SOURCE_TAG[b.geometrySource ?? b.source] ?? (b.geometrySource ?? b.source).toUpperCase(),
      rings: ringsText(b.polygon as GeoJSON.Polygon | GeoJSON.MultiPolygon),
    },
  };
}

// ── Asked of this body ───────────────────────────────────────────────────────────────────────

export interface BodyAsk {
  /** The lit address: `ask:<requestId>`, `placeName:<id>`, `landmarkAsk:<requestId>`. */
  id: string;
  kicker: string;
  /** The words asked for, as asked. */
  name: string;
  sub: string | null;
  /** The tab that handles it, which a press opens with the ask lit. */
  tab: BodyTabKey;
  createdAt: number;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function bodyAsks({
  bays,
  placeNames,
  landmarks,
}: {
  bays: readonly {
    requestId: string;
    name: string;
    askers: number;
    createdAt: number;
    notes: string[];
  }[];
  placeNames: readonly { _id: string; name: string; messages: number }[];
  landmarks: readonly { requestId: string; name: string; askers: number; createdAt: number }[];
}): BodyAsk[] {
  return [
    ...bays.map((r) => ({
      id: `ask:${r.requestId}`,
      kicker: `Bay request · ${plural(r.askers, 'skater', 'skaters')}`,
      name: r.name,
      sub: r.notes[0] ?? null,
      tab: 'shape' as const,
      createdAt: r.createdAt,
    })),
    ...placeNames.map((p) => ({
      id: `placeName:${p._id}`,
      kicker: `Place name · ${plural(p.messages, 'email', 'emails')}`,
      name: p.name,
      sub: null,
      tab: 'places' as const,
      createdAt: 0,
    })),
    ...landmarks.map((r) => ({
      id: `landmarkAsk:${r.requestId}`,
      kicker: `Landmark proposal · ${plural(r.askers, 'skater', 'skaters')}`,
      name: r.name,
      sub: null,
      tab: 'places' as const,
      createdAt: r.createdAt,
    })),
  ];
}

// ── History ──────────────────────────────────────────────────────────────────────────────────

export interface HistoryEntry {
  id: string;
  at: number;
  /** Who, by first name; `null` for a row no person wrote. */
  who: string | null;
  /** What, from the operator's side ("Set the curated boost"). */
  what: string;
  /**
   * The row's second line, when it has more to say: an unmerge's outcome from its own row (still
   * moving rows back, every row back, or how many stayed), or why a merge can't be undone.
   */
  line?: string;
  /**
   * An unmerge row's merge — what its live state (`unmerge.receipt`: stalled, and *Resume*) is read
   * by where the section is wired.
   */
  unmergeOf?: string;
}

export function bodyHistory(rows: readonly HistoryAction[]): HistoryEntry[] {
  return rows.map((r) => {
    const line = historyLineOf(r);
    return {
      id: r.id,
      at: r.createdAt,
      who: r.actor ? firstName(r.actor.displayName) : null,
      what: pinWords(r) ?? actionLabel(r.action, r.targetType),
      ...(line !== null ? { line } : {}),
      ...(r.action === 'unmerge_waterbody' && r.undoesActionId !== undefined
        ? { unmergeOf: r.undoesActionId }
        : {}),
    };
  });
}

/** A pinned town as a pin write's row names it; `null` for a key that named no loaded town. */
type PinnedName = { key: string; name: string | null };

const townsWords = (towns: readonly PinnedName[]) =>
  listWords(towns.map((t) => t.name ?? 'a town no longer loaded'));

/**
 * A pin write's line (*Pinned the body in Hartford*, *Unpinned the body from Hartford*), from the
 * towns its row recorded as added and removed; `null` for any other row, or a pin row written before
 * rows recorded them (its verb's label stands).
 */
export function pinWords(r: Pick<HistoryAction, 'action' | 'metadata'>): string | null {
  if (r.action !== 'set_moderator_towns') return null;
  const m = r.metadata as { added?: PinnedName[]; removed?: PinnedName[] } | undefined;
  const added = Array.isArray(m?.added) ? m.added : null;
  const removed = Array.isArray(m?.removed) ? m.removed : null;
  if (added === null || removed === null) return null;
  if (added.length > 0 && removed.length > 0) {
    return `Pinned the body in ${townsWords(added)} and unpinned it from ${townsWords(removed)}`;
  }
  if (added.length > 0) return `Pinned the body in ${townsWords(added)}`;
  if (removed.length > 0) return `Unpinned the body from ${townsWords(removed)}`;
  return null;
}

/** A row's second line ({@link HistoryEntry.line}), from the row alone; `null` for none. */
function historyLineOf(r: HistoryAction): string | null {
  // A pin write's reason, when one was typed (an add asks none, so its default isn't shown).
  if (r.action === 'set_moderator_towns' && pinWords(r) !== null) {
    const defaulted = (r.metadata as { reasonDefaulted?: boolean } | undefined)?.reasonDefaulted;
    return defaulted === true || r.reason === undefined || r.reason === '' ? null : r.reason;
  }
  if (r.action === 'unmerge_waterbody') {
    // The row an abandon wrote says what it did and didn't move back.
    const abandoned = abandonLineOf(r.metadata);
    if (abandoned !== null) return abandoned;
    const facts = unmergeFactsOf(r.metadata);
    return facts === null ? null : unmergeLine(facts);
  }
  return mergeUndoWhy(r.action, r.undo);
}

/**
 * The History section's rows, and whether more exist than were read (`capped`: the read stopped at
 * its budget, a kind of the family ran past its bound, or more rows exist than it returned — on a
 * very large lake, always).
 */
export interface BodyHistoryView {
  entries: readonly HistoryEntry[];
  capped: boolean;
}

/**
 * The History head's words: an exact count only when the read was whole ("31 changes"); a capped
 * read says how many it shows, never a total ("Latest 50"), and nothing when it shows none.
 */
export function historyHead(view: BodyHistoryView): string | null {
  const n = view.entries.length;
  if (view.capped) return n === 0 ? null : `Latest ${int.format(n)}`;
  return `${int.format(n)} ${n === 1 ? 'change' : 'changes'}`;
}

// ── The frame's extras ───────────────────────────────────────────────────────────────────────

/** When the outline was last vouched for, and how. */
export interface OutlineTrust {
  /** "Since 12 Oct 2026". */
  since: string;
  /** "A moderator approved it", "An import re-affirmed it". */
  via: string;
}

/**
 * The outline's trust, from `bodyConsole.consoleExtras`: a person's approval of a drawn body, else
 * the import campaign that last re-affirmed it. `null` when neither is recorded — drawn as absent,
 * never as "untrusted".
 */
export function outlineTrust(
  extras: {
    outlineTrustedSince: number | null;
    outlineTrustedVia: 'approved' | 'campaign' | null;
  },
  timeZone?: string,
): OutlineTrust | null {
  if (extras.outlineTrustedSince === null || extras.outlineTrustedVia === null) return null;
  return {
    since: `Since ${statusDate(extras.outlineTrustedSince, timeZone)}`,
    via:
      extras.outlineTrustedVia === 'approved'
        ? 'A moderator approved it'
        : 'An import re-affirmed it',
  };
}

// ── A body the console can't open ────────────────────────────────────────────────────────────

/** How a body left: rejected by a moderator, or merged into another. */
export interface Removal {
  /** "Rejected", "Merged". */
  verb: string;
  /** "12 Oct 2026". */
  when: string;
  /** Who, by first name; `null` for the machine or an erased account. */
  who: string | null;
  /** Their photo. */
  whoSrc?: string | undefined;
  /**
   * The words it left with, as written: a removal's note whole when one was typed, else the row's
   * reason; `null` when there are none.
   */
  reason: string | null;
  /** Why it was removed, from the listed reasons ("Not skateable"); a removal's only. */
  because?: string;
}

/**
 * "Franklin, NH": a town with its own state, as the boundaries store it, the bare name when no state
 * is stored — never one inferred from the body's ("Franklin, VT" and "Franklin, NH" are two towns).
 * Core's `townLabel`, the one copy of the rule (B01-3p), under the name the console's readers use.
 */
export const townWithState: (t: { name: string; state: string | null }) => string = townLabel;

/** A removal's listed reason, in words — the Standing tab's choices and every page that says it. */
export const REMOVAL_REASON_WORDS: Record<RemovalReason, string> = {
  landowner_request: 'Landowner request',
  unskateable: 'Not skateable',
  junk: 'Not a real body of water',
  duplicate: 'Duplicate',
  other: 'Other',
};

/** `bodyConsole.removedFacts`' `left`: the row the body's standing names. */
export type LeftRow = {
  action: 'remove' | 'reject_waterbody';
  at: number;
  /**
   * The audit row's reason: a removal's is composed around its note and shortened to fit the cap
   * (D261); a rejection's is as typed.
   */
  reason?: string | null;
  removalReason: RemovalReason | null;
  /**
   * What the remover typed, whole (the row's `metadata.note`); `null` when nothing was typed.
   * Required, so no source of a row can leave it out and fall back to the shortened sentence.
   */
  note: string | null;
  /** `reason` is a person's own words, whole (a restore's undo), never the composed sentence. */
  reasonIsOwn?: boolean;
  by: { displayName: string; profileImageUrl?: string } | null;
};

/**
 * How a removed or rejected body left, from the row its standing names (`removedFacts.left`) —
 * the one rule the console's page and the list's preview share: when, who decided (first name),
 * the listed reason for a removal, and the words it left with — a removal's note whole, else the
 * row's reason.
 */
export function removalFromLeft(left: LeftRow, timeZone?: string): Removal {
  return {
    verb: left.action === 'remove' ? 'Removed' : 'Rejected',
    when: statusDate(left.at, timeZone),
    who: left.by === null ? null : firstName(left.by.displayName),
    whoSrc: left.by?.profileImageUrl,
    // The moderator's own words, whole. A removal's row reason is a composed sentence ("Removed
    // from map (junk)") that may be shortened under the reason cap and repeats the listed reason
    // drawn beside it, so a removal shows only what was typed — nothing when nothing was — or its
    // reason when the server says those words are a person's own (a restore's undo). A rejection's
    // reason is typed, and stands.
    reason:
      left.action === 'remove' && left.reasonIsOwn !== true
        ? left.note?.trim() || null
        : left.note?.trim() || left.reason?.trim() || null,
    ...(left.removalReason !== null && { because: REMOVAL_REASON_WORDS[left.removalReason] }),
  };
}

/**
 * How the body left, from its own latest rejection or merge row in the history read (newest
 * first). `null` when the rows read hold neither — the caller says the history shown doesn't say,
 * never that nothing happened.
 */
export function removalOf(
  history: readonly HistoryAction[],
  bodyId: string,
  timeZone?: string,
): Removal | null {
  const row = history.find(
    (h) =>
      (h.action === 'reject_waterbody' || h.action === 'merge_waterbody') &&
      h.targetType === 'waterbody' &&
      h.targetId === bodyId,
  );
  if (row === undefined) return null;
  const reason = row.reason?.trim() ?? '';
  return {
    verb: row.action === 'reject_waterbody' ? 'Rejected' : 'Merged',
    when: statusDate(row.createdAt, timeZone),
    who: row.actor ? firstName(row.actor.displayName) : null,
    whoSrc: row.actor?.profileImageUrl,
    reason: reason === '' ? null : reason,
  };
}
