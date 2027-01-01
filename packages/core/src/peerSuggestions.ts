/**
 * Suggestions from other skaters' recent reports on the body (A10 §4.4 / D188): one collapsed line
 * per section — *"2 people said glass earlier today — same?"* — that expands to ghost chips. Ghosts
 * only: nothing here is ever pre-selected, and nothing here is stored until the author taps it,
 * because another skater's observation is a guess about this author's (D188, D56's independence).
 *
 * Pure over the cards the body page already loads (`listByWaterBody`, or the offline report cache),
 * so the sheet asks no new query. The window is the last day: a report from last week is history,
 * not a suggestion about today's ice.
 */

import type { FeedCardData } from './feed';
import { shownQuality } from './howItWas';
import { humanizeEnum, SKATE_QUALITY_LABELS, SUITABILITY_LABELS } from './reportView';
import { shownAudience } from './thinIce';
import type { IceType, SkateQuality, Suitability, SurfaceTag } from './types';
import { dayKeyIn, zonedParts } from './zonedTime';

const DAY_MS = 24 * 60 * 60 * 1000;

/** How far back a peer report counts as "recent" for the sheet. */
export const PEER_WINDOW_MS = DAY_MS;

export interface PeerValue<K extends string> {
  key: K;
  /** Distinct reporters who said it, in the window. */
  count: number;
  /** When the latest report saying it was about. */
  lastAt: number;
}

export interface PeerSuggestions {
  /** Reports in the window by someone other than the author, after dedup per author. */
  reporters: number;
  /** What each reporter's latest report was about, the earliest of them and the latest; absent with none. */
  span?: { from: number; to: number };
  iceTypes: PeerValue<IceType>[];
  surfaceTags: PeerValue<SurfaceTag>[];
  quality: PeerValue<SkateQuality>[];
  suitability: PeerValue<Suitability>[];
}

/** What the sheet needs of a card: enough to attribute and to count. */
export type PeerCard = Pick<
  FeedCardData,
  'skateEndTime' | 'iceTypes' | 'surfaceTags' | 'skateQuality' | 'suitability' | 'observedFrom'
> & { author: Pick<FeedCardData['author'], 'username'> };

/**
 * Tally the body's recent reports, one vote per reporter per value (a skater who posted twice
 * today says *glass* once), the author's own excluded by username. Values sort by count, then by
 * first mention.
 */
export function peerSuggestions(
  cards: readonly PeerCard[],
  opts: { now: number; authorUsername?: string; windowMs?: number },
): PeerSuggestions {
  const from = opts.now - (opts.windowMs ?? PEER_WINDOW_MS);
  const recent = cards.filter(
    (c) =>
      c.skateEndTime >= from &&
      c.skateEndTime <= opts.now &&
      c.author.username !== opts.authorUsername,
  );
  const reporters = new Map<string, number>();
  for (const { author, skateEndTime } of recent)
    reporters.set(author.username, Math.max(reporters.get(author.username) ?? 0, skateEndTime));
  const lasts = [...reporters.values()];
  const tally = <K extends string>(pick: (c: PeerCard) => readonly K[]): PeerValue<K>[] => {
    const byKey = new Map<K, { who: Set<string>; lastAt: number }>();
    for (const c of recent) {
      for (const key of pick(c)) {
        const said = byKey.get(key) ?? { who: new Set<string>(), lastAt: 0 };
        said.who.add(c.author.username);
        said.lastAt = Math.max(said.lastAt, c.skateEndTime);
        byKey.set(key, said);
      }
    }
    return [...byKey.entries()]
      .map(([key, { who, lastAt }]) => ({ key, count: who.size, lastAt }))
      .sort((a, b) => b.count - a.count);
  };
  return {
    reporters: reporters.size,
    ...(lasts.length > 0 ? { span: { from: Math.min(...lasts), to: Math.max(...lasts) } } : {}),
    iceTypes: tally((c) => c.iceTypes),
    surfaceTags: tally((c) => c.surfaceTags),
    quality: tally((c) => {
      const said = shownQuality(c);
      return said === undefined ? [] : [said];
    }),
    suitability: tally((c) => {
      const said = shownAudience(c);
      return said === undefined ? [] : [said];
    }),
  };
}

const PART_OF_DAY = (hour: number): string | null =>
  hour < 5 ? null : hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening';

/**
 * When the reports behind a line were about, by the reader's own calendar: *earlier today*, *yesterday
 * evening*, *yesterday*, or *in the last day* where they are on both. The window is the last 24 hours, so
 * just after midnight all of it was yesterday, and *earlier today* would pass old ice off as today's (D3).
 */
function peerWhen(times: readonly number[], now: number, timeZone: string): string {
  const keyOf = dayKeyIn(timeZone);
  const daysAgo = new Set(times.map((at) => Math.round((keyOf(now) - keyOf(at)) / DAY_MS)));
  const [only] = daysAgo;
  if (daysAgo.size !== 1 || only === undefined || only > 1) return 'in the last day';
  if (only <= 0) return 'earlier today';
  const parts = new Set(times.map((at) => PART_OF_DAY(zonedParts(at, timeZone).hour)));
  const [part] = parts;
  return parts.size === 1 && part ? `yesterday ${part}` : 'yesterday';
}

/**
 * The collapsed line for a section — *"Someone said glass earlier today — same?"*, *"2 people
 * reported yesterday: black ice, glass — same?"* — or `null` when nobody said anything the section
 * could offer. Names up to three values; the chips carry the rest. When is said as the reader's clock
 * has it now, so a line on a sheet left open past midnight has to be asked for again.
 *
 * `reporters` is everyone who reported, not everyone who said each value, so the plural is worded
 * as *reported: …* rather than *said …* — "5 people said don't go" when one of five did would be a
 * claim nobody made (D3).
 */
export function peerLine(
  peers: PeerSuggestions,
  field: 'iceTypes' | 'surfaceTags' | 'quality' | 'suitability',
  { now, timeZone }: { now: number; timeZone: string },
): string | null {
  const values: readonly PeerValue<string>[] = peers[field].slice(0, 3);
  if (values.length === 0 || peers.span === undefined) return null;
  const wordsOf: Readonly<Record<string, string>> = {
    ...SKATE_QUALITY_LABELS,
    ...SUITABILITY_LABELS,
  };
  const said = values.map((v) => (wordsOf[v.key] ?? humanizeEnum(v.key)).toLowerCase()).join(', ');
  const at = values.map((v) => v.lastAt);
  return peers.reporters === 1
    ? `Someone said ${said} ${peerWhen(at, now, timeZone)} — same?`
    : `${peers.reporters} people reported ${peerWhen([...at, peers.span.from, peers.span.to], now, timeZone)}: ${said} — same?`;
}
