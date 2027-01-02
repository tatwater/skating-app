import type { api } from '@skating/convex/api';
import {
  ACCESS_REASON_LABELS,
  type AccessFindingClass,
  type AccessReason,
  type AccessTarget,
  accessAlertAnswers,
  accessFindingClass,
  chooseAccessTarget,
  type DirectionsPlatform,
  dayAndPart,
  describeApproach,
  directionsUrl,
  isHikeIn,
  type LatLng,
  launchesHereWords,
  launchesToList,
  lotSaidAs,
  midSentence,
  ONE_LOT,
  orderAccessPutIns,
  type PostedAccess,
  type Units,
} from '@skating/core';
import type { FunctionReturnType } from 'convex/server';

import { reportDay, reportWhen } from '../lakeModel';

/**
 * The Getting there tab's rules (board 1.8), pure. The choosing — which way in to route a car to,
 * how far the walk is, what the sign says — is core's (`chooseAccessTarget`, `describeApproach`,
 * the posted-access functions), shared with mobile; this file only lays one card per put-in.
 *
 * **Alerts annotate and never suppress** (A06d open question 3): a launch with a locked gate stays
 * on screen, nameable and routable, carrying its warning.
 */

/** What `accessPoints.accessForBody` hands back — the function's own type, never restated. */
export type AccessData = FunctionReturnType<typeof api.accessPoints.accessForBody>;
type AccessPutInRow = AccessData['putIns'][number];
type AccessLot = AccessData['parking'][number];
type AccessAlertRow = AccessData['alerts'][number];

/** How many put-in cards draw at first (the board's six); more come as the list scrolls. */
export const PUT_INS_PAGE = 6;

const APPROXIMATE_TIP = ' — the spot is approximate';

/** Amenity words, as the old access section said them. */
export const AMENITY_LABELS: Readonly<Record<string, string>> = {
  toilets: 'Toilets',
  trail: 'Trail',
  boat_ramp: 'Boat ramp',
  // Said as the lot's, so it never reads as plowed ice (D3).
  plowed_in_winter: 'Lot plowed in winter',
};

export interface AccessAlertModel {
  id: string;
  /** "Snowed in", "Gate locked" — core's reason words. */
  reason: string;
  /** Whether it reads as a warning or a plain note, and never "blocked" of one that isn't (D609). */
  finding: AccessFindingClass;
  /** What the next skater can say of it: "Still blocked" and "It's open", or the plain pair. */
  answers: { holds: string; over: string };
  /** "reported Thu · 3:15 PM", or "reported Thu" from a report that keeps its put-in to itself. */
  when: string;
  /** When it was seen, to the moment the server gives it: one report's are all of one (`groupFindings`). */
  createdAt: number;
  note: string | null;
  /** A moderator pinned it: no votes but its author's "It's open"; it stands until released. */
  official: boolean;
  /**
   * The viewer posted it. On a pinned alert its author alone keeps "It's open": their own word that
   * it has cleared settles it, pin or no pin (D248).
   */
  isOwn: boolean;
}

export interface PostedTarget {
  rule: PostedAccess | undefined;
  coord: { lat: number; lng: number };
}

export interface PutInCardModel {
  id: string;
  name: string;
  /** "Put-in with a lot · Boat launch lot", "Shore put-in". */
  sub: string;
  /** Core's pick for directions: the card drawn first, with the accent edge. */
  recommended: boolean;
  /** "Park at the boat launch lot, then put in at the ramp." — only when there is a lot. */
  lede: string | null;
  /** The walk, apart from the drive: a hike-in carries the chip and the sentence. */
  hikeIn: boolean;
  approach: string | null;
  /** The signs: the launch's, then its lot's — never merged into one rule. */
  posted: PostedTarget[];
  /** What's at the lot: amenities, capacity, fee. `null` with no lot on file. */
  here: string | null;
  alerts: AccessAlertModel[];
  /** True when the put-in carries an id a photo or an alert can hang on (a stored row). */
  stored: boolean;
  directions: {
    href: string;
    target: 'parking' | 'put_in';
    label: string;
    tip: string;
    /** The spot is a best guess: said under the button where there's no hover to read the tip with. */
    approximate?: true;
  };
}

/** Core's reason words, falling back to the generic "Access problem". */
export function reasonLabel(reason: string): string {
  return ACCESS_REASON_LABELS[reason as AccessReason] ?? 'Access problem';
}

/** What's at a lot, in one line: "Toilets · Boat ramp · About 12 cars · Fee". */
export function lotLine(lot: AccessLot): string {
  const parts = (lot.amenities ?? []).map((a) => AMENITY_LABELS[a] ?? a);
  if (typeof lot.capacity === 'number' && lot.capacity > 0)
    parts.push(`About ${lot.capacity} cars`);
  if (lot.fee === true) parts.push('Fee');
  return parts.length > 0 ? parts.join(' · ') : LOT;
}

/** What a lot is, where there's nothing else to say of it. */
const LOT = ONE_LOT;

/** The line under a lot's own name, or `null` where a lot nobody named has nothing else to say. */
export function lotRowLine(lot: AccessLot): string | null {
  const line = lotLine(lot);
  return lot.name === undefined && line === LOT ? null : line;
}

function alertModel(
  alert: AccessAlertRow,
  now: number,
  ownAlertIds: ReadonlySet<string>,
): AccessAlertModel {
  const { createdAt, partOfDay, timeZone } = alert;
  // From a report that keeps its put-in back, the server says the day and the part of it, and no hour.
  const when =
    alert.dayOnly && partOfDay !== undefined && timeZone !== undefined
      ? dayAndPart(createdAt, partOfDay, timeZone, now)
      : alert.dayOnly
        ? reportDay(createdAt, now)
        : reportWhen(createdAt, now);
  return {
    id: alert.id,
    reason: reasonLabel(alert.reason),
    finding: accessFindingClass(alert.reason),
    answers: accessAlertAnswers(alert.reason),
    when: `reported ${when}`,
    createdAt,
    note: alert.note ?? null,
    official: alert.official,
    isOwn: ownAlertIds.has(alert.id),
  };
}

/**
 * The directions affordance for one way in: the lot when the launch has one (D72 — never route a
 * car to a launch it can't reach), else the put-in itself.
 */
export function directionsFor(
  target: AccessTarget,
  platform: DirectionsPlatform,
): PutInCardModel['directions'] {
  const toParking = target.via === 'parking';
  const app = platform === 'ios' ? 'Apple Maps' : 'Google Maps';
  const approximate = !toParking && target.putIn.source !== 'official';
  return {
    href: directionsUrl(target.coord, platform),
    target: toParking ? 'parking' : 'put_in',
    label: toParking ? 'Directions to parking' : 'Directions to the put-in',
    tip: toParking
      ? `Opens ${app} with this put-in’s parking as the destination`
      : `Opens ${app} with this put-in as the destination${approximate ? APPROXIMATE_TIP : ''}`,
    ...(approximate ? { approximate: true as const } : {}),
  };
}

/**
 * One card per stored put-in, **in core's order** (`orderAccessPutIns`) rather than the server's:
 * unblocked first, then the source ladder, then a launch with a lot over one without, then the
 * shorter walk. The list used to show core's one recommended way in on top and leave everything
 * below it in whatever order the rows arrived in, which made the second card down an accident.
 *
 * Reading the same order core routes by is what keeps the card at the top of this list and the
 * launch the header's Directions aims at the same launch.
 *
 * Each card's own trip is still resolved through `chooseAccessTarget` on that put-in alone, so a
 * card and the header can never disagree about what a launch's lot is or how far the walk is.
 */
export function putInCards(
  access: AccessData,
  platform: DirectionsPlatform,
  now: number,
  /**
   * The viewer's own live alerts here (`accessAlerts.myAlertIdsForBody`) — asked apart from the
   * shared read, which says nothing about who is looking.
   */
  ownAlertIds: ReadonlySet<string> = new Set(),
  units: Units = 'us',
): PutInCardModel[] {
  const blocked = new Set<string>(access.blockedIds);
  const lotIds = new Set(access.parking.map((lot) => lot.id));
  const ordered = orderAccessPutIns(
    launchesToList(access.putIns),
    blocked,
    lotIds,
  ) as AccessPutInRow[];
  // The recommended way in **is** the top of this list: `chooseAccessTarget` takes the same order's
  // first row, so asking it again would be the same sort run twice for the same answer.
  const bestId = ordered[0]?.id;
  return ordered.map((p) => {
    // Never null: one put-in in, one target out.
    const target = chooseAccessTarget([p], access.parking, blocked) as AccessTarget;
    const lot = target.parking as AccessLot | undefined;
    // `?? []` as the shipped access section had it: a caller may hand over a partial answer.
    const alerts = (access.alerts ?? []).filter(
      (a) =>
        (a.shownAt ?? a.putInId) === p.id ||
        (p.parkingAreaId !== undefined && a.parkingAreaId === p.parkingAreaId),
    );
    const name = p.name ?? 'Put-in';
    // One nobody named is told from the next lot along as the report's form tells it.
    const lotName = lotSaidAs(lot?.called);
    return {
      id: p.id,
      name,
      sub: [lot ? 'Put-in with a lot' : 'Shore put-in', lotName, launchesHereWords(p)]
        .filter(Boolean)
        .join(' · '),
      recommended: bestId === p.id,
      lede: lot
        ? `Park at ${lotName ? midSentence(lotName) : 'the lot'}, then put in at ${p.name ? midSentence(p.name) : 'the shore'}.`
        : null,
      hikeIn: isHikeIn(target.approachKind),
      approach: describeApproach(target, units),
      posted: [
        { rule: p.postedAccess, coord: p.coord },
        ...(lot?.postedAccess ? [{ rule: lot.postedAccess, coord: lot.coord }] : []),
      ],
      here: lot ? lotLine(lot) : null,
      alerts: alerts.map((a) => alertModel(a, now, ownAlertIds)),
      stored: true,
      directions: directionsFor(target, platform),
    };
  });
}

/** The lots no put-in card names — parking that serves the lake on its own. */
export function otherParking(access: AccessData): AccessLot[] {
  const named = new Set(
    launchesToList(access.putIns)
      .map((p) => p.parkingAreaId)
      .filter(Boolean),
  );
  return access.parking.filter((lot) => !named.has(lot.id));
}

/** The live alerts at a lot no put-in card names: the lot's row is the only place they can be read. */
export function lotAlerts(
  access: AccessData,
  lot: Pick<AccessLot, 'id'>,
  now: number,
  ownAlertIds: ReadonlySet<string> = new Set(),
): AccessAlertModel[] {
  return (access.alerts ?? [])
    .filter((alert) => alert.parkingAreaId === lot.id)
    .map((alert) => alertModel(alert, now, ownAlertIds));
}

/** A lot on its own: its directions (always to the lot) and its line. */
export function lotDirections(
  lot: AccessLot,
  platform: DirectionsPlatform,
): PutInCardModel['directions'] {
  const app = platform === 'ios' ? 'Apple Maps' : 'Google Maps';
  return {
    href: directionsUrl(lot.coord, platform),
    target: 'parking',
    label: 'Directions to parking',
    tip: `Opens ${app} with this lot as the destination`,
  };
}

/** Apple Maps on iOS, Google Maps elsewhere — the directions link's platform. */
export function detectPlatform(): DirectionsPlatform {
  if (typeof navigator === 'undefined') return 'web';
  return /iPhone|iPad|iPod/.test(navigator.userAgent) ? 'ios' : 'web';
}

type PutInMarkerRow = FunctionReturnType<typeof api.putIns.listForBody>[number];

/** A spot skaters put in, known only from their reports — no row, so no photos or alerts. */
export interface DerivedPutInModel {
  key: string;
  coord: LatLng;
  /** As the map calls it. */
  name: string;
  sub: string;
  directions: PutInCardModel['directions'];
}

/**
 * The fallback when the lake has no stored launch: the spots reports put in at (`putIns.listForBody`'s
 * derived clusters), with directions to the spot. Their age is said, never hidden (D62) — an access
 * point from three winters ago must not read like last week's.
 */
export function derivedPutIns(
  markers: readonly PutInMarkerRow[],
  platform: DirectionsPlatform,
  now: number,
): DerivedPutInModel[] {
  const app = platform === 'ios' ? 'Apple Maps' : 'Google Maps';
  return markers
    .filter((m) => m.source === 'derived')
    .map((m) => {
      const parts = ['From skaters’ reports'];
      if (typeof m.reportCount === 'number')
        parts.push(`${m.reportCount} ${m.reportCount === 1 ? 'report' : 'reports'}`);
      if (typeof m.lastUsedAt === 'number')
        parts.push(`last used ${reportWhen(m.lastUsedAt, now)}`);
      return {
        key: `${m.coord.lat},${m.coord.lng}`,
        coord: m.coord,
        name: m.called ?? 'Put-in',
        sub: parts.join(' · '),
        directions: {
          href: directionsUrl(m.coord, platform),
          target: 'put_in' as const,
          label: 'Directions to the put-in',
          tip: `Opens ${app} with this spot as the destination${APPROXIMATE_TIP}`,
          approximate: true as const,
        },
      };
    });
}
