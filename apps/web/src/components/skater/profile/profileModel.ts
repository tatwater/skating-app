import {
  cardHazardLabels,
  type HazardType,
  SKATE_QUALITY_LABELS,
  type SkateQuality,
  type ThinIce,
  TRUST_CLASS_LABELS,
  type TrustClass,
  thinIceLabel,
  type Units,
  yearIfOld,
} from '@skating/core';
import { accidentMarkOf } from '@/lib/accidentWords';
import { expiresLabel } from '../panels/panelTime';

/**
 * The profile page's words, worked out once (row 6). Pure, so every date and plural is tested
 * without a screen.
 */

const DAY_MS = 86_400_000;

function dayKey(ms: number, timeZone?: string): string {
  return new Date(ms).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    ...(timeZone ? { timeZone } : {}),
  });
}

/**
 * A post's day, as its kicker reads: "Today", "Yesterday", the weekday within the week, then
 * "January 9" ("January 9, 2026" once it's old).
 */
export function dayKicker(ms: number, now: number, timeZone?: string): string {
  if (dayKey(ms, timeZone) === dayKey(now, timeZone)) return 'Today';
  if (dayKey(ms, timeZone) === dayKey(now - DAY_MS, timeZone)) return 'Yesterday';
  const zone = timeZone ? { timeZone } : {};
  if (now - ms < 6 * DAY_MS && ms <= now) {
    return new Date(ms).toLocaleDateString('en-US', { weekday: 'long', ...zone });
  }
  return new Date(ms).toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    ...yearIfOld(ms, now, timeZone),
    ...zone,
  });
}

/** "Dec 28", or "Dec 28, 2025" once it's old. */
export function shortDay(ms: number, now: number, timeZone?: string): string {
  return new Date(ms).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...yearIfOld(ms, now, timeZone),
    ...(timeZone ? { timeZone } : {}),
  });
}

/** The line under the name: the handle, the town, and — on your own — who can see it. */
export function profileSubLine(p: {
  username: string;
  town?: string | undefined;
  isSelf: boolean;
  isPublic?: boolean | undefined;
}): string[] {
  const out = [`@${p.username}`];
  if (p.town) out.push(p.town);
  if (p.isSelf && p.isPublic !== undefined)
    out.push(p.isPublic ? 'Public profile' : 'Private profile');
  return out;
}

/** The trust mark: the class's name, and the raw score only a moderator is sent (D50). */
export function trustMark(
  trustClass: TrustClass | null | undefined,
  points: number | undefined,
): { label: string; points?: number } | null {
  if (!trustClass) return null;
  return points === undefined
    ? { label: TRUST_CLASS_LABELS[trustClass] }
    : { label: TRUST_CLASS_LABELS[trustClass], points };
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * One of your bounties as `bounties.getDetail` (and `myBounties`' `fulfilledAt` and `fulfilledBy`)
 * describe it.
 */
export interface BountyDetail {
  _id: string;
  status: 'open' | 'fulfilled' | 'expired' | 'canceled';
  createdAt: number;
  expiresAt: number;
  fulfilledAt?: number;
  /**
   * The skater whose report you accepted. Not `fulfillingReports[0]`: that list is every
   * candidate, in the order they came in.
   */
  fulfilledBy?: { displayName: string; profileImageUrl?: string };
  waterBody: { name: string } | null;
  subArea: { name: string } | null;
  fulfillingReports: {
    _id: string;
    authorName: string;
    author?: { profileImageUrl?: string };
    skateEndTime: number;
    skateQuality?: SkateQuality;
    /** The thin-ice warning, as a card carries it (D502). */
    thinIce?: ThinIce;
    /** What its author marked there that day (D655, D657). */
    thinIceMarked?: true;
    hazardTypes?: HazardType[];
    hazardsUnread?: true;
    /** Someone went through (D503). */
    wentThrough?: true;
  }[];
}

export interface OpenBountyCard {
  id: string;
  place: string;
  posted: string;
  meta: string;
  candidates: { id: string; name: string; imageUrl?: string | undefined; line: string }[];
}

export interface PastBountyCard {
  id: string;
  place: string;
  status: string;
  /** The person who answered it (fulfilled), or what became of it. */
  answeredBy?: { name: string; imageUrl?: string | undefined };
  note?: string;
}

/** A lake gone from the corpus still had a bounty; the card says so rather than nothing. */
const UNLISTED = 'A lake no longer listed';

/**
 * Your bounties, split as the board draws them: the open ones with what's come in, then the past
 * ones, each saying how it ended. Newest first in each.
 */
export function bountyCards(
  details: readonly BountyDetail[],
  now: number,
  timeZone?: string,
  units: Units = 'us',
): { open: OpenBountyCard[]; past: PastBountyCard[] } {
  const sorted = [...details].sort((a, b) => b.createdAt - a.createdAt);
  const place = (b: BountyDetail) => b.subArea?.name ?? b.waterBody?.name ?? UNLISTED;
  const open = sorted
    .filter((b) => b.status === 'open')
    .map<OpenBountyCard>((b) => ({
      id: b._id,
      place: place(b),
      posted: `Posted ${dayKicker(b.createdAt, now, timeZone).replace(/^(Today|Yesterday)$/, (d) => d.toLowerCase())}`,
      meta: `${expiresLabel(b.expiresAt, now)} · ${plural(b.fulfillingReports.length, 'candidate report')}`,
      candidates: b.fulfillingReports.map((r) => ({
        id: r._id,
        name: r.authorName,
        imageUrl: r.author?.profileImageUrl,
        line: [
          dayKicker(r.skateEndTime, now, timeZone),
          accidentMarkOf(r),
          r.skateQuality ? SKATE_QUALITY_LABELS[r.skateQuality] : null,
          thinIceLabel(r, units),
          ...cardHazardLabels(r.hazardTypes, r.hazardsUnread),
        ]
          .filter(Boolean)
          .join(' · '),
      })),
    }));
  const past = sorted
    .filter((b) => b.status !== 'open')
    .map<PastBountyCard>((b) => {
      if (b.status === 'fulfilled') {
        // Only the server's record of whose report was accepted credits a person; without it, the
        // card says a report answered it rather than guess among the candidates.
        const by = b.fulfilledBy;
        return {
          id: b._id,
          place: place(b),
          status: b.fulfilledAt
            ? `Fulfilled · ${shortDay(b.fulfilledAt, now, timeZone)}`
            : 'Fulfilled',
          ...(by
            ? { answeredBy: { name: by.displayName, imageUrl: by.profileImageUrl } }
            : { note: 'A report answered it' }),
        };
      }
      if (b.status === 'expired') {
        return {
          id: b._id,
          place: place(b),
          status: `Expired · ${shortDay(b.expiresAt, now, timeZone)}`,
          note: 'No reports came in before it ran out',
        };
      }
      return { id: b._id, place: place(b), status: 'Canceled', note: 'You canceled it' };
    });
  return { open, past };
}
