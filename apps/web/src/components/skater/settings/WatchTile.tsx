import type { WatchMakerId } from '@skating/core';
import garminConnectTile from '@/assets/brands/gc-app-tile_@480.png';
import logoWhite from '@/assets/gli-white-duotone.svg';
import { WATCH_SCREEN_COPY } from '@/lib/watchWords';
import { StravaMark } from './brandMarks';

/**
 * The tiles Strava and a watch maker are drawn as, a pair wherever they meet. They are the only mark
 * either has here, the same in every state, for everyone: a row that is still coming dims its words,
 * never its tile (the founder's ruling).
 *
 * - **A maker's own tile**, its file from `assets/brands/` whole and unaltered, the rounded corners
 *   drawn into it.
 * - **Strava's**, its white mark whole on its own orange, with the maker's tile's corners.
 * - **Gli's own**, for the explainer's pair: the white logo on the app icon's ground.
 */

const MAKER_TILES: Record<WatchMakerId, string> = {
  garmin: garminConnectTile,
};

/** A tile's size (44 px), in Settings' rows and on the report sheet. */
const TILE = 'size-11';
/** The explainer's pair, which stands alone over its words (88 px). */
const TILE_LARGE = 'size-22';

export function WatchMakerTile({
  provider,
  large = false,
}: {
  provider: WatchMakerId;
  /** The explainer's size. */
  large?: boolean;
}) {
  return (
    <img
      src={MAKER_TILES[provider]}
      alt={WATCH_SCREEN_COPY[provider].appPlain}
      data-slot="watch-tile"
      className={`${large ? TILE_LARGE : TILE} block flex-none`}
    />
  );
}

/** Its corners are the maker's tile's own, by proportion: 75 of that file's 480 px. */
export function StravaTile() {
  return (
    <span
      data-slot="strava-tile"
      className={`${TILE} flex flex-none items-center justify-center rounded-[15.625%] bg-[#FC5200]`}
    >
      <StravaMark height={26} />
    </span>
  );
}

/** Gli's app icon, for the explainer: the logo on the icon's own dark ground, rounded as an icon is. */
export function GliTile() {
  return (
    <span
      data-slot="gli-tile"
      className={`${TILE_LARGE} flex flex-none items-center justify-center rounded-[1.25rem] bg-[#0B1016]`}
    >
      <img src={logoWhite} alt="Gli" className="h-[1.6rem] w-auto" />
    </span>
  );
}
