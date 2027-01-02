import {
  ACCESS_REASON_LABELS,
  type AccessReason,
  DEFAULT_PUTIN_MERGE_METERS,
  describePostedAccess,
  describePublicAccess,
  haversineMeters,
  type PostedAccess,
  type PublicAccess,
  type PublicAccessVerdict,
} from '@skating/core';
import { isFailed, type Loadable } from '@/components/admin/reads/consoleReads';
import { dayMonthYear } from '@/components/admin/shell/timeWords';
import { listWords } from '@/lib/words';
import type { BodyMapScene, MapItem } from '../../map/mapDescriptors';

type LatLng = { lat: number; lng: number };

/**
 * The Access tab's data: the public-access ruling with what stood before it, the put-ins by who
 * vouches for them, the posted rules and any live alerts. Pure. An access ruling is about whether
 * the public may lawfully get there — never about the ice (D3). `null` means not recorded; a part
 * read on its own is in its read's state ({@link Loaded}).
 */

export type Person = { name: string; handle: string; src?: string | undefined };

export type Ruling = {
  verdict: PublicAccessVerdict | null;
  /** The skater-facing line, as the app says it; `null` with no ruling. */
  statement: string | null;
  decidedAt: number | null;
  /** Who ruled, when the audit row says. */
  decidedBy: Person | null;
  /** What stood before this ruling; `undefined` when the history isn't known. */
  before: PublicAccessVerdict | null | undefined;
  /**
   * The ruling's history read (`bodyConsole.history`, `set_public_access`): how many rulings came
   * before this one, and whether the read stopped short (`capped`: more may exist, so the number is
   * a floor). `hidden` for a viewer who can't read the audit trail; loading or failed as a read.
   */
  history: Loadable<{ earlier: number; capped: boolean }> | 'hidden';
};

export type PutInRow = {
  id: string;
  name: string;
  /** No source named it: `name` is the placeholder, words to read — never a name to store. */
  unnamed?: boolean;
  source: 'official' | 'osm' | 'derived';
  at: LatLng;
  /**
   * The walk from its lot, whole meters; `null` with no lot linked. `atLeast`: a straight line from
   * the lot (`approachRouted: false` — what a moderator's link stores until the ETL routes it).
   * Trails weave, so the real walk is at least this and can be much longer; it is never drawn as a
   * measured route.
   */
  walk: { meters: number; atLeast: boolean } | null;
  /** The routed walk, to draw. */
  approach: LatLng[] | null;
  /** The lot linked to it, by id; `null` with none (what a link task starts from). */
  lotId: string | null;
  /** Its approach is asserted a hike-in (D144) — what a long link needs. */
  hikeIn: boolean;
  /** Where it is, by the nearest landmark's name; `null` when none is close. */
  where: Loadable<string | null>;
};

/** What skaters' reports say of a spot: how many got on there, and when the last of them did. */
type FromReports = { reports: number; lastAt: number | null };

/** A launch only skaters' reports tell of. It has no row of its own on the server, so it can only be hidden. */
export type ReportedRow = FromReports & { id: string; name: string; at: LatLng };

/** A spot a moderator has hidden, listed for staff for as long as it is. */
export type HiddenRow = FromReports & {
  id: string;
  name: string;
  hiddenAt: number;
  /** The other launches it keeps off the map, by name. */
  covers: readonly string[];
  /** Another hide reaches it too: putting this one back doesn't show it. */
  hiddenTwice: boolean;
};

export type StaffSpots = {
  reported: readonly ReportedRow[];
  hidden: readonly HiddenRow[];
  /** What a hide would take along, by the id of the row it's pressed on; nothing where there's no entry. */
  covers: ReadonlyMap<string, readonly string[]>;
};

export type LotRow = { id: string; name: string | null; at: LatLng };

export type AlertRow = {
  id: string;
  label: string;
  /** The put-in or lot it is on, by name. */
  on: string | null;
  /** Pinned by a moderator, not filed by a skater. */
  official: boolean;
};

/**
 * The Access tab's data. **What its reads return and the tab doesn't keep, and why** (nothing is
 * dropped by accident):
 * - `accessPoints.accessForBody`: a lot's `amenities`, `capacity` and `fee`, and a put-in's
 *   `approachAscentM`, its `approachKindOverride` past whether it asserts a hike-in, and `postedAccess`: the skater's
 *   sheet says these; the console's tab is about who rules and who vouches, and the board draws
 *   none of them. `blockedIds` is drawn through the alerts that block.
 * - `putIns.forStaff`: where each hidden spot is: its name says it, and the map draws none of them.
 * - `landmarks.listForBody`: only the name and point, for where each launch is.
 * - `bodyConsole.history`: each row's `id`, `action` (the read asks for rulings only), `reason`,
 *   `via`, `undoesActionId` and `undo`: the ruling's statement is the record's own, and the full
 *   rows — what made each write, its undo — are History's, on the left.
 * - `waterBodies.get`: everything but `publicAccess` is the frame's or another tab's.
 */
export type AccessData = {
  ruling: Ruling;
  putIns: PutInRow[];
  /** The launches from reports, and the hidden ones; `null` for a viewer who can't read them. */
  spots: Loadable<StaffSpots> | null;
  lots: LotRow[];
  /** The body's posted rule, in words; `null` when none is set. */
  postedRule: string | null;
  alerts: AlertRow[];
  /** What couldn't be read, in words ("who ruled", "where each launch is"). */
  failures: string[];
};

/** "Accessible to the public": a one-clause status carries no period (Review 14 #9). */
export function rulingStatement(access: PublicAccess | undefined): string | null {
  const line = describePublicAccess(access);
  if (line === null) return null;
  return access?.verdict === 'open' ? line.replace(/\.$/, '') : line;
}

/** An audit row of `set_public_access`, as `moderation.listActions` returns it. */
export type RulingAction = {
  createdAt: number;
  actor: { displayName: string; username: string; profileImageUrl?: string } | null;
  metadata?: unknown;
};

/** What a ruling's audit row says stood before it. */
function priorVerdict(action: RulingAction): PublicAccessVerdict | null {
  const prev = (action.metadata as { prev?: { publicAccess?: { verdict?: unknown } | null } })?.prev
    ?.publicAccess;
  const v = prev?.verdict;
  return v === 'open' || v === 'none' ? v : null;
}

/**
 * The ruling from the body's record and the newest `set_public_access` row. The row speaks for the
 * ruling only when it is the one that made it (its time is the ruling's): otherwise who ruled and
 * what stood before are not known, and drawn as absent.
 */
export function rulingOf(
  access: PublicAccess | undefined,
  latest: RulingAction | null | undefined,
): Omit<Ruling, 'history'> {
  const matches =
    latest != null &&
    (access === undefined ? true : Math.abs(latest.createdAt - access.decidedAt) < 60_000);
  return {
    verdict: access?.verdict ?? null,
    statement: rulingStatement(access),
    decidedAt: access?.decidedAt ?? null,
    decidedBy:
      matches && access !== undefined && latest.actor !== null
        ? {
            name: latest.actor.displayName.trim() || latest.actor.username,
            handle: latest.actor.username,
            src: latest.actor.profileImageUrl,
          }
        : null,
    before: matches ? priorVerdict(latest) : undefined,
  };
}

/**
 * **The ruling with the latest press shown** (`useLatestPick`), before the server answers: the
 * verdict pressed, its statement as the server will date it (`at`), and nothing of who ruled or
 * what stood before — those are the answer's, drawn once it lands. A verdict the record already
 * holds changes nothing, and the ruling keeps its identity.
 */
export function rulingWithPick(
  ruling: Ruling,
  verdict: PublicAccessVerdict | null,
  at: number,
): Ruling {
  if (verdict === ruling.verdict) return ruling;
  return {
    verdict,
    statement: rulingStatement(
      verdict === null ? undefined : { verdict, decidedAt: at, decidedByUserId: '' },
    ),
    decidedAt: null,
    decidedBy: null,
    before: undefined,
    history: ruling.history,
  };
}

/** A row of `bodyConsole.history`, trimmed to what the ruling reads. */
export type HistoryRow = {
  targetType: string;
  targetId: string;
  createdAt: number;
  actor: { displayName: string; username: string; profileImageUrl?: string } | null;
  metadata?: unknown;
};

/** How many rulings a history read asks for: the newest, and enough before it to count. */
export const RULING_HISTORY_LIMIT = 20;

/**
 * The ruling from the body's record and its history read (`bodyConsole.history`, filtered to
 * `set_public_access`). History covers the body's whole family; only the body's own rows are its
 * rulings — the newest says who ruled and what stood before, the rest count as earlier. A read that
 * stopped short (`capped`) makes that count a floor.
 */
export function rulingFrom(
  access: PublicAccess | undefined,
  bodyId: string,
  history: Loadable<{ entries: readonly HistoryRow[]; capped: boolean }> | 'hidden',
): Ruling {
  if (history === 'hidden' || history === undefined || isFailed(history)) {
    return { ...rulingOf(access, undefined), history };
  }
  const own = history.entries.filter((e) => e.targetType === 'waterbody' && e.targetId === bodyId);
  const ruling = rulingOf(access, own[0] ?? null);
  // The newest row counts as this ruling's only when it made it; otherwise every row came earlier.
  const made = ruling.before !== undefined ? 1 : 0;
  return { ...ruling, history: { earlier: own.length - made, capped: history.capped } };
}

/** The earlier rulings, in words: "1 earlier ruling", "19+ earlier rulings"; nothing when none. */
export function earlierWords(history: Ruling['history']): string | null {
  if (typeof history !== 'object' || isFailed(history)) return null;
  const { earlier, capped } = history;
  if (capped) {
    return earlier === 0
      ? 'Earlier rulings may exist past what this read shows'
      : `${earlier.toLocaleString('en-US')}+ earlier rulings`;
  }
  if (earlier === 0) return null;
  return `${earlier.toLocaleString('en-US')} earlier ${earlier === 1 ? 'ruling' : 'rulings'}`;
}

/** A state's words on the strip. */
export function verdictWords(v: PublicAccessVerdict | null): string {
  if (v === 'open') return 'Ruled accessible';
  if (v === 'none') return 'Ruled no public access';
  return 'No ruling';
}

/** Whole calendar days from `from` to `now`, in the viewer's zone. */
export function daysSince(from: number, now: number): number {
  const day = (t: number) => {
    const d = new Date(t);
    return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  };
  return Math.max(0, Math.round((day(now) - day(from)) / 86_400_000));
}

/** "1 day", "23 days": units written out (Review 9 #10). */
export const dayCount = (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? 'day' : 'days'}`;

/** How near a landmark must be to name where a put-in is. */
export const WHERE_RADIUS_M = 1_000;

/** The nearest landmark within reach of a point, by name; loading and failed pass through. */
export function whereOf(
  at: LatLng,
  landmarks: Loadable<ReadonlyArray<{ name: string; point: LatLng }>>,
): Loadable<string | null> {
  if (landmarks === undefined || isFailed(landmarks)) return landmarks;
  let best: { name: string; d: number } | null = null;
  for (const l of landmarks) {
    const d = haversineMeters(at, l.point);
    if (d <= WHERE_RADIUS_M && (best === null || d < best.d)) best = { name: l.name, d };
  }
  return best?.name ?? null;
}

/** `accessPoints.accessForBody`'s answer, trimmed to what the tab reads. */
export type AccessInput = {
  putIns: ReadonlyArray<{
    id: string;
    coord: LatLng;
    name?: string | undefined;
    source: string;
    /** The lot and the walk are those of a dock beside it, which the skater's page goes by: none is on this row. */
    lotFromBeside?: true | undefined;
    parkingAreaId?: string | undefined;
    approachMeters?: number | undefined;
    /** `false`: `approachMeters` is a straight line, a floor. */
    approachRouted?: boolean | undefined;
    approachPath?: LatLng[] | undefined;
    approachKindOverride?: string | undefined;
  }>;
  parking: ReadonlyArray<{ id: string; coord: LatLng; name?: string | undefined }>;
  alerts: ReadonlyArray<{
    id: string;
    reason: string;
    putInId?: string | undefined;
    parkingAreaId?: string | undefined;
    official: boolean;
    /** Its launch or lot is hidden: its author and staff alone are told of it. */
    hidden?: true | undefined;
  }>;
};

/** `putIns.forStaff`'s answer, trimmed to what the tab reads. */
export type SpotsInput = {
  reported: ReadonlyArray<{
    mark: number;
    coord: LatLng;
    name?: string | undefined;
    reportCount: number;
    lastUsedAt?: number | undefined;
    covers: readonly string[];
  }>;
  covering: ReadonlyArray<{ id: string; covers: readonly string[] }>;
  hidden: ReadonlyArray<{
    id: string;
    name?: string | undefined;
    hiddenAt: number;
    reportCount: number;
    lastUsedAt?: number | undefined;
    covers: readonly string[];
    hiddenTwice: boolean;
  }>;
};

/** The server names every launch on a lake with a point to name it by. */
const UNNAMED = 'Unnamed put-in';

export function spotsFrom(input: SpotsInput): StaffSpots {
  // The frame draws a launch with no row by its place among the map's marks (`useBodyConsole`).
  const markId = (mark: number) => `derived-${mark}`;
  return {
    reported: input.reported.map((r) => ({
      id: markId(r.mark),
      name: r.name ?? UNNAMED,
      at: r.coord,
      reports: r.reportCount,
      lastAt: r.lastUsedAt ?? null,
    })),
    hidden: input.hidden.map((h) => ({
      id: h.id,
      name: h.name ?? UNNAMED,
      hiddenAt: h.hiddenAt,
      reports: h.reportCount,
      lastAt: h.lastUsedAt ?? null,
      covers: h.covers,
      hiddenTwice: h.hiddenTwice,
    })),
    covers: new Map([
      ...input.covering.map((c) => [c.id, c.covers] as const),
      ...input.reported.map((r) => [markId(r.mark), r.covers] as const),
    ]),
  };
}

/** "State Ramp", "State Ramp and 2 more called Alton Bay launch": the others, those with the spot's own name counted. */
function othersWords(name: string, covers: readonly string[]): string {
  const same = covers.filter((c) => c === name).length;
  const others = [...new Set(covers.filter((c) => c !== name))];
  return listWords([...others, ...(same > 0 ? [`${same} more called ${name}`] : [])]);
}

/** "3 reports, the last 28 Dec 2026"; nothing where no report says it. */
export function reportsWords({ reports, lastAt }: FromReports, timeZone?: string): string | null {
  if (reports === 0) return null;
  const day = lastAt === null ? '' : dayMonthYear(lastAt, timeZone);
  if (reports === 1) return day === '' ? '1 report' : `1 report, ${day}`;
  return `${reports.toLocaleString('en-US')} reports${day === '' ? '' : `, the last ${day}`}`;
}

/** A hidden spot's second line: since when, what reports say of it, and what else it keeps off the map. */
export function hiddenWords(row: HiddenRow, timeZone?: string): string {
  return [
    `Hidden ${dayMonthYear(row.hiddenAt, timeZone)}`,
    reportsWords(row, timeZone),
    row.covers.length > 0 ? `hides ${othersWords(row.name, row.covers)} too` : null,
    row.hiddenTwice ? 'another hide covers it, so it takes both to put it back' : null,
  ]
    .filter((part) => part !== null)
    .join(' · ');
}

/** What the hide dialog says before it's confirmed: what comes off, and what goes with it. */
export function hideWords(name: string, covers: Loadable<readonly string[]>): string {
  const reach = `${DEFAULT_PUTIN_MERGE_METERS} m`;
  if (covers === undefined) return `Checking what else is within ${reach} of it.`;
  if (isFailed(covers)) {
    return `What else is within ${reach} of it couldn’t be read, so it can’t be hidden yet.`;
  }
  const off =
    'It comes off the map and the lake’s page, and more reports from there don’t bring it back.';
  return covers.length === 0
    ? `${off} Nothing else is within ${reach} of it.`
    : `${off} So does everything within ${reach} of it: ${othersWords(name, covers)}.`;
}

/** What a hide of this row would take along, in the state of the read that says. */
export const coversOf = (spots: AccessData['spots'], id: string): Loadable<readonly string[]> =>
  spots === null || spots === undefined || isFailed(spots)
    ? (spots ?? undefined)
    : (spots.covers.get(id) ?? []);

const SOURCE_ORDER = { official: 0, osm: 1, derived: 2 } as const;

export function accessFrom(
  input: AccessInput,
  ruling: Ruling,
  postedAccess: PostedAccess | undefined,
  landmarks: Loadable<ReadonlyArray<{ name: string; point: LatLng }>>,
  spots: Loadable<SpotsInput> | null,
): AccessData {
  const putIns: PutInRow[] = input.putIns
    .map((p) =>
      p.lotFromBeside === true
        ? { ...p, parkingAreaId: undefined, approachMeters: undefined, approachPath: undefined }
        : p,
    )
    .map((p): PutInRow => {
      const source: PutInRow['source'] =
        p.source === 'official' || p.source === 'osm' ? p.source : 'derived';
      return {
        id: p.id,
        // The server resolves a compass name for any launch on a body with an interior point.
        name: p.name ?? UNNAMED,
        ...(p.name === undefined ? { unnamed: true } : {}),
        source,
        at: p.coord,
        walk:
          p.parkingAreaId !== undefined && p.approachMeters !== undefined
            ? // Only `false` is a straight line: a row from before the flag held a routed walk, as
              // core's `describeApproach` reads it.
              { meters: Math.round(p.approachMeters), atLeast: p.approachRouted === false }
            : null,
        approach: p.approachPath && p.approachPath.length > 1 ? p.approachPath : null,
        lotId: p.parkingAreaId ?? null,
        hikeIn: p.lotFromBeside !== true && p.approachKindOverride === 'hike_in',
        where: source === 'official' ? null : whereOf(p.coord, landmarks),
      };
    })
    .sort(
      (a, b) => SOURCE_ORDER[a.source] - SOURCE_ORDER[b.source] || a.name.localeCompare(b.name),
    );
  const names = new Map<string, string>([
    ...putIns.map((p) => [p.id, p.name] as const),
    ...input.parking.flatMap((l) => (l.name ? [[l.id, l.name] as const] : [])),
  ]);
  return {
    ruling,
    putIns,
    spots: spots === null || spots === undefined || isFailed(spots) ? spots : spotsFrom(spots),
    lots: input.parking.map((l) => ({ id: l.id, name: l.name ?? null, at: l.coord })),
    postedRule: postedAccess ? describePostedAccess(postedAccess) : null,
    alerts: input.alerts.map((a) => ({
      id: a.id,
      label: ACCESS_REASON_LABELS[a.reason as AccessReason] ?? a.reason,
      on:
        names.get(a.putInId ?? a.parkingAreaId ?? '') ??
        (a.hidden ? 'A hidden spot: only its author and staff see this' : null),
      official: a.official,
    })),
    failures: [
      ...(isFailed(ruling.history) ? ['who ruled'] : []),
      ...(isFailed(landmarks) ? ['where each launch is'] : []),
      ...(isFailed(spots) ? ['the launches from reports and the hidden ones'] : []),
    ],
  };
}

/**
 * The lit-item ids Access answers to, in `?lit=`'s grammar and the frame's words: a put-in and a
 * lot as the frame's map addresses them, and the ruling.
 */
export const litId = {
  putIn: (id: string) => `putIn:${id}`,
  lot: (id: string) => `lot:${id}`,
  ruling: 'publicAccess:ruling',
};

/** The launches from reports, once they're read. */
export const reportedOf = ({ spots }: Pick<AccessData, 'spots'>): readonly ReportedRow[] =>
  spots === null || spots === undefined || isFailed(spots) ? [] : spots.reported;

/**
 * What Access asks the map to draw beyond the frame's own (which draws the put-ins and lots as
 * `putIn:<id>` and `lot:<id>`): each routed walk from a lot to its put-in. The lit item is kept when
 * it is on the map — a put-in or lot the frame draws.
 */
export function accessMapScene(data: AccessData, lit: string | null): BodyMapScene {
  const items: MapItem[] = data.putIns.flatMap((p): MapItem[] =>
    p.approach
      ? [
          {
            kind: 'line',
            id: `approach:${p.id}`,
            layer: 'putIns',
            style: 'approach',
            path: p.approach.map((c) => [c.lng, c.lat] as const),
          },
        ]
      : [],
  );
  const onMap =
    lit !== null &&
    (data.putIns.some((p) => litId.putIn(p.id) === lit) ||
      reportedOf(data).some((p) => litId.putIn(p.id) === lit) ||
      data.lots.some((l) => litId.lot(l.id) === lit));
  return { items, lit: onMap ? lit : null };
}
