import type { api } from '@skating/convex/api';
import { aboutLength, type LatLng } from '@skating/core';
import type { FunctionReturnType } from 'convex/server';

import { clock, dayMonth } from '../shell/timeWords';

/** One time the author moved the spot where someone went through, as the server tells staff. */
export type SpotMove = NonNullable<
  FunctionReturnType<typeof api.accidents.forStaff>
>['spotMoves'][number];

const at = ({ lat, lng }: LatLng): string => `${lat.toFixed(5)}, ${lng.toFixed(5)}`;

/** Each move, oldest first: when, how far, and from where to where. The console's own clock and units. */
export function SpotMoves({ moves }: { moves: readonly SpotMove[] }) {
  return (
    <span data-slot="accident-spot-moves" className="flex flex-col gap-(--space-1_5)">
      {moves.map((move) => (
        <span key={move.at} className="flex flex-col gap-(--space-0_5)">
          <span>
            {dayMonth(move.at)}, {clock(move.at)} · about {aboutLength(move.meters)}
          </span>
          <span className="text-assist text-fg3">
            From {at(move.from)} to {at(move.to)}
          </span>
        </span>
      ))}
    </span>
  );
}
