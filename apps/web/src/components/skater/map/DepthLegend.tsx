import { DEPTH_BAND_EDGES_FT, HEIGHT_UNIT, type Units } from '@skating/core';
import type { ComponentProps } from 'react';
import { MapKeyEntry } from '@/components/kit/map-key';
import { bandRangeLabel, edgeFigure, type LegendBand } from '@/lib/depthBands';
import { useUnits } from '@/lib/units';
import { cn } from '@/lib/utils';

/**
 * The depth legend (mock `chrome.js` `depthLegend`): the seven bands' swatches, each with its contour
 * color as an inset rim, over their lower edges — the unit sits with the last figure
 * (Review 3). A depth band is data about the water, never a reading of the ice (D3, D82): the
 * legend says "Depth" and the numbers, and nothing else.
 *
 * Over a lake with filled bands it shows that lake's bands and their real depths — the contours that
 * bound each band there, not the ramp's nominal edges (founder, 2026-11-07). A lake contoured every
 * 10 ft has no 5–10 ft band, so its swatches skip one and its shore band reads 0–10 ft. Each swatch
 * keeps its `bandIndex` color: the band is never colored deeper than its shallowest water.
 */

/** The token class per band — spelled out so Tailwind sees every one. */
const BAND_CLASS = [
  'bg-depth-0 shadow-[inset_0_0_0_1px_var(--depth-0-line)]',
  'bg-depth-1 shadow-[inset_0_0_0_1px_var(--depth-1-line)]',
  'bg-depth-2 shadow-[inset_0_0_0_1px_var(--depth-2-line)]',
  'bg-depth-3 shadow-[inset_0_0_0_1px_var(--depth-3-line)]',
  'bg-depth-4 shadow-[inset_0_0_0_1px_var(--depth-4-line)]',
  'bg-depth-5 shadow-[inset_0_0_0_1px_var(--depth-5-line)]',
  'bg-depth-6 shadow-[inset_0_0_0_1px_var(--depth-6-line)]',
] as const;

/** One swatch: its band's color, the depth printed under it, and its range in words. */
interface Swatch {
  band: number;
  figure: string;
  title?: string;
}

/** The ramp itself: the seven bands over their nominal lower edges (what the lines are colored by). */
const ramp = (units: Units): Swatch[] =>
  DEPTH_BAND_EDGES_FT.map((edge, band) => ({ band, figure: edgeFigure(edge, units) }));
const rampLabel = (units: Units) =>
  `Depth bands from 0 to ${edgeFigure(DEPTH_BAND_EDGES_FT.at(-1) as number, units)} ${units === 'metric' ? 'meters' : 'feet'} and deeper`;

function lakeSwatches(bands: readonly LegendBand[], units: Units): Swatch[] {
  return bands.map((b) => ({
    band: Math.min(Math.max(b.bandIndex, 0), BAND_CLASS.length - 1),
    figure: `${edgeFigure(b.minDepthFt, units)}${b.maxDepthFt === undefined ? '+' : ''}`,
    title: bandRangeLabel(b, units),
  }));
}

function DepthLegend({
  bands = [],
  heading = true,
  className,
  ...props
}: Omit<ComponentProps<'div'>, 'children'> & {
  bands?: readonly LegendBand[];
  /** Off where what's beside it says *Depth* already. */
  heading?: boolean;
}) {
  const units = useUnits();
  const swatches = bands.length > 0 ? lakeSwatches(bands, units) : ramp(units);
  const last = swatches.length - 1;
  const label =
    bands.length > 0
      ? `Depth bands: ${bands.map((b) => bandRangeLabel(b, units)).join(', ')}`
      : rampLabel(units);
  return (
    <div
      role="img"
      aria-label={label}
      data-slot="depth-legend"
      className={cn(
        'flex w-max flex-col gap-[7px] border border-solid border-line bg-plate px-3 py-2.5',
        className,
      )}
      {...props}
    >
      {heading && (
        <span className="text-[0.625rem] leading-none font-medium tracking-kick text-fg3 uppercase">
          Depth
        </span>
      )}
      <div aria-hidden="true" className="flex gap-x-0.5 gap-y-[inherit]">
        {swatches.map((s, i) => (
          // A swatch is as wide as its figure where that's wider, as in large text: two figures never meet.
          <span
            key={s.band}
            className={cn('flex flex-col gap-y-[inherit]', i !== last && 'min-w-[26px]')}
          >
            <b
              data-band={s.band}
              title={s.title}
              className={cn('h-[9px]', i === last ? 'w-[26px]' : 'w-full', BAND_CLASS[s.band])}
            />
            <span className="pe-px font-(family-name:--family-mono) text-[0.59375rem] leading-none font-medium text-fg2">
              {s.figure}
              {i === last && <span className="ml-[3px] text-fg3">{HEIGHT_UNIT[units]}</span>}
            </span>
          </span>
        ))}
      </div>
    </div>
  );
}

/**
 * The depths in a phone's map key, in the row along the map's foot with what the marks are. There it has room of
 * its own: a card over a map that small lay on the hazards, and took their presses.
 */
function DepthKeyEntry({ bands }: { bands?: readonly LegendBand[] }) {
  return (
    <MapKeyEntry name="depth">
      Depth
      <DepthLegend
        {...(bands ? { bands } : {})}
        heading={false}
        className="gap-[3px] border-0 bg-transparent p-0 tracking-normal normal-case"
      />
    </MapKeyEntry>
  );
}

export { DepthKeyEntry, DepthLegend };
