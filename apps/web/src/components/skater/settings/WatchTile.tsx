import type { WatchMakerId } from '@skating/core';
import garminConnectTile from '@/assets/brands/gc-app-tile_@480.png';
import logoWhite from '@/assets/gli-white-duotone.svg';
import { WATCH_SCREEN_COPY } from '@/lib/watchWords';
import { StravaMark } from './brandMarks';

/**
 * The marks a connected-account row and the explainer draw at the size of a maker's app tile
 * (88 px, the boards' size for Garmin Connect's tile). They are the only marks either service has
 * here, the same in every state, for everyone: a row that is still coming dims its words, never its
 * tile (the founder's ruling):
 *
 * - **A maker's own tile**, its file from `assets/brands/` whole and unaltered, the rounded corners
 *   drawn into it.
 * - **Strava's square**, square-cornered and ruled like every account mark, with Strava's own mark
 *   scaled whole in its middle: the founder's ruling that Strava matches the maker's tile.
 * - **Gli's own**, for the explainer's pair: the white logo on the app icon's ground.
 */

const MAKER_TILES: Record<WatchMakerId, string> = {
  garmin: garminConnectTile,
};

/** The tile size, in rem (88 px). */
const TILE = 'size-[5.5rem]';

export function WatchMakerTile({ provider }: { provider: WatchMakerId }) {
  return (
    <img
      src={MAKER_TILES[provider]}
      alt={WATCH_SCREEN_COPY[provider].appPlain}
      data-slot="watch-tile"
      className={`${TILE} block flex-none`}
    />
  );
}

export function StravaTile() {
  return (
    <span
      data-slot="strava-tile"
      className={`${TILE} flex flex-none items-center justify-center border border-solid border-line2`}
    >
      <StravaMark width={26} height={37} />
    </span>
  );
}

/** Gli's app icon, for the explainer: the logo on the icon's own dark ground, rounded as an icon is. */
export function GliTile() {
  return (
    <span
      data-slot="gli-tile"
      className={`${TILE} flex flex-none items-center justify-center rounded-[1.25rem] bg-[#0B1016]`}
    >
      <img src={logoWhite} alt="Gli" className="h-[1.6rem] w-auto" />
    </span>
  );
}
