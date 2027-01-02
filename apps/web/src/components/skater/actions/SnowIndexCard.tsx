import { type SnowIndexReading, snowIndexOf, statsLookup } from '@skating/core';

import { env } from '@/lib/env';
import { useRole } from '@/lib/useRole';

import { ModeratorFrame } from '../lake/ModeratorCard';

/**
 * The snow index (NDSI) of the pass on the map, for staff only (D751): a dashed card under the imagery
 * timeline. ⚠ **It is a snow index, never an ice one** (D3, D147): open water and clear ice both throw
 * the average anywhere, so the card points at the snow share and says neither number is about ice. Cloud
 * is counted with the lake, mostly as not snow, so the card says it can throw the share off. Staff-only is
 * what this page draws, not a secret: the number sits in the archive's public file for the pass.
 */
export function SnowIndexCardView({ reading }: { reading: SnowIndexReading }) {
  // Both numbers are of what the pass saw, so a pass over part of the lake says how much that was.
  const partly = reading.kind === 'measured' && reading.seenPct < 0.995;
  const seen =
    reading.kind === 'measured' ? Math.floor(Math.round(reading.seenPct * 1000) / 10) : 0;
  return (
    <ModeratorFrame title="Snow index (NDSI)">
      {reading.kind === 'measured' ? (
        <>
          <p className="m-0 flex flex-wrap items-baseline gap-x-(--space-2_5) text-assist text-fg2">
            <span className="font-(family-name:--family-mono) text-fg">{signed(reading.mean)}</span>
            <span>
              on average (the scale is −1 to 1).
              {partly &&
                ` This pass saw ${seen > 0 ? `only ${seen}` : 'less than 1'}% of the lake.`}
              {` ${Math.round(reading.snowPct * 100)}% of ${partly ? 'that part' : 'the lake'} reads as snow.`}
            </span>
          </p>
          <p className="m-0 text-assist text-fg2 [text-wrap:pretty]">
            Go by the snow share, though cloud can throw it off. Dark water and clear ice throw the
            average anywhere, high or low, so neither number says anything about ice.
          </p>
        </>
      ) : (
        <p className="m-0 text-assist text-fg2 [text-wrap:pretty]">
          {reading.kind === 'stale'
            ? 'This pass was measured before a mistake in the index was fixed. Its number shows here once the pass is processed again.'
            : 'No reading of this lake from this pass.'}
        </p>
      )}
    </ModeratorFrame>
  );
}

/** Two decimals with a true minus, and no "−0.00". */
function signed(value: number): string {
  const text = Math.abs(value).toFixed(2);
  return value < 0 && text !== '0.00' ? `−${text}` : text;
}

/** Nothing for a skater, and nothing until the pass's own file has landed. */
export function SnowIndexCard({
  waterBodyId,
  season,
  granuleId,
}: {
  waterBodyId: string;
  season: string;
  granuleId: string;
}) {
  const { isModerator } = useRole();
  if (!isModerator || !env.imageryArchiveUrl) return null;
  const frame = statsLookup(env.imageryArchiveUrl, season)(granuleId);
  return frame ? <SnowIndexCardView reading={snowIndexOf(frame, waterBodyId)} /> : null;
}
