import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faLayerGroup,
  faLocationCrosshairs,
  faLock,
  faSatellite,
  faVideo,
} from '@fortawesome/sharp-light-svg-icons';
import { tracksLayerLine } from '@skating/core';
import type { ReactNode } from 'react';
import { Button } from '@/components/kit/button';
import { MapZoom } from '@/components/kit/map-controls';
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/kit/popover';
import { Sentences } from '@/components/kit/sentences';
import { SwitchRow } from '@/components/kit/switch';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/kit/tooltip';
import { type MapLayerName, useAnalytics } from '@/lib/analytics';
import type { LegendBand } from '@/lib/depthBands';
import { useIsPhone } from '@/lib/usePhoneLayout';
import { cn } from '@/lib/utils';
import { type MapLayerToggles, useSkaterMapStore } from '@/stores/skaterMapStore';
import { DepthLegend } from './DepthLegend';
import type { DockControls, MapTrackKey } from './mapSpec';
import { TrackKey } from './TrackKey';

/**
 * The map's controls (boards 1.1, 1.2, 3.16, 3.25): the zoom pair, the layers menu and locate down
 * the right edge; the imagery entry and, over it, the depth legend, an open report's track key and what
 * the map says with no hazard on it in one card at the bottom left; and "Back to the Northeast" centered
 * at the foot once the region has left the screen. Which of them show is the view's spec (`dock`,
 * `trackKey`, `hazardWords`); the layer switches are the viewer's own, in
 * `useSkaterMapStore`.
 */

/** A square icon control on the map plate, with the one tooltip style. */
export function DockIconButton({
  label,
  icon,
  onClick,
  pressed,
  busy,
}: {
  label: string;
  icon: typeof faLayerGroup;
  onClick?: () => void;
  pressed?: boolean;
  busy?: boolean;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="outline"
            size="icon"
            aria-label={label}
            aria-pressed={pressed}
            aria-busy={busy || undefined}
            onClick={onClick}
            className="bg-map-plate text-fg1"
          />
        }
      >
        <FontAwesomeIcon icon={icon} />
      </TooltipTrigger>
      <TooltipContent side="left">{label}</TooltipContent>
    </Tooltip>
  );
}

/** One row of the layers menu: what it is, a line on what it draws, its switch at the end. */
interface LayerRowSpec {
  layer: keyof Omit<MapLayerToggles, 'imagery'>;
  title: string;
  line?: string;
}

/** The analytics name per switch. */
const LAYER_EVENT_NAME: Record<LayerRowSpec['layer'], MapLayerName> = {
  depth: 'depth',
  places: 'places',
  putIns: 'put_ins',
  tracks: 'tracks',
  favorites: 'favorites',
  labels: 'labels',
};

const LAKE_ROWS: readonly LayerRowSpec[] = [
  { layer: 'depth', title: 'Depth', line: 'Contours where a survey exists' },
  { layer: 'places', title: 'Bays and places', line: 'Names skaters steer by' },
  { layer: 'putIns', title: 'Put-ins and parking' },
  // The window's length comes from the setting the server reads by, so the two can't drift (D488).
  { layer: 'tracks', title: 'Tracks', line: tracksLayerLine() },
];

const EVERYWHERE_ROWS: readonly LayerRowSpec[] = [
  { layer: 'labels', title: 'Lake labels', line: 'Recent reports and open bounties' },
  { layer: 'favorites', title: 'Favorites', line: 'A star on lakes you follow' },
];

/** The row's two lines, set in row type rather than the switch row's caps. */
function RowText({ title, line }: { title: string; line?: string }) {
  return (
    <span className="flex flex-col gap-0.5 text-left">
      <span className="text-row leading-snug text-fg1">{title}</span>
      {line && <span className="text-assist leading-snug text-fg3">{line}</span>}
    </span>
  );
}

/** Layout for a described switch row: text first, the switch at the row's end (board 3.16). */
const ROW = cn(
  'w-full flex-row-reverse justify-between whitespace-normal',
  // A full-width row, not a bled label: its own padding, no negative margin pulling it into the kicker.
  'm-0! min-h-[46px] px-4! py-1.5! normal-case tracking-normal font-normal',
);

function GroupKicker({ children, ruled }: { children: ReactNode; ruled?: boolean }) {
  return (
    <div
      className={cn(
        'px-4 pt-3.5 pb-1 text-[0.625rem] leading-none font-medium tracking-kick text-fg3 uppercase',
        ruled && 'mt-1.5 border-t border-solid border-line',
      )}
    >
      {children}
    </div>
  );
}

/** The layers menu (board 3.16): a popover of switch rows to the left of its button. */
function MapLayersMenu({
  lakeName,
  contourCredit,
}: {
  lakeName: string | null;
  contourCredit: string | null;
}) {
  const layers = useSkaterMapStore((s) => s.layers);
  const toggleLayer = useSkaterMapStore((s) => s.toggleLayer);
  const { capture } = useAnalytics();

  const row = ({ layer, title, line }: LayerRowSpec) => (
    <SwitchRow
      key={layer}
      variant="bare"
      className={ROW}
      checked={layers[layer]}
      onCheckedChange={(on) => {
        toggleLayer(layer);
        capture('map_layer_toggled', { layer: LAYER_EVENT_NAME[layer], on });
      }}
      label={<RowText title={title} line={line} />}
    />
  );

  return (
    <Popover>
      <Tooltip>
        <TooltipTrigger
          render={
            <PopoverTrigger
              render={
                <Button
                  variant="outline"
                  size="icon"
                  aria-label="Map layers"
                  className="bg-map-plate text-fg1 data-popup-open:bg-raise data-popup-open:text-fg"
                />
              }
            />
          }
        >
          <FontAwesomeIcon icon={faLayerGroup} />
        </TooltipTrigger>
        <TooltipContent side="left">Map layers</TooltipContent>
      </Tooltip>
      <PopoverContent side="left" align="start" sideOffset={8} className="w-[300px] pb-1">
        <PopoverHeader>
          <PopoverTitle>Map layers</PopoverTitle>
        </PopoverHeader>
        <GroupKicker>{lakeName ? `On ${lakeName}` : 'On an open lake'}</GroupKicker>
        {LAKE_ROWS.map(row)}
        <GroupKicker ruled>Everywhere</GroupKicker>
        {/* Hazards are always drawn: the row is locked on, never a switch anyone can turn off (D3). */}
        <SwitchRow
          variant="bare"
          className={ROW}
          checked
          readOnly
          aria-describedby="map-layers-hazards-locked"
          label={
            <span className="flex items-center gap-3">
              <RowText title="Hazards" line="Always shown" />
              <FontAwesomeIcon icon={faLock} className="size-3.5 text-fg3" />
              <span id="map-layers-hazards-locked" className="sr-only">
                Hazards can't be hidden.
              </span>
            </span>
          }
        />
        {EVERYWHERE_ROWS.map(row)}
        <p className="m-0 mt-1.5 border-t border-solid border-line px-4 pt-2.5 pb-2 text-assist leading-snug text-fg3">
          Basemap and water © OpenStreetMap contributors.
          {/* The tile's credit ends with its own period (`formatContourCredit`); ours closes the
            line, so the shared store string never prints "..". */}
          {contourCredit ? ` Contours: ${contourCredit.replace(/\.$/, '')}.` : ''}
        </p>
      </PopoverContent>
    </Popover>
  );
}

/** The `data-panel-trigger` of the button that opens a lake's cameras, where focus goes back to. */
export const LAKE_CAMS_KEY = 'lake-cams';

/** The key lies under every mark (`map-marks` is `z-[1]`): none is hidden by it, or has its press taken (D3). */
const UNDER_THE_MARKS = 'relative z-0';

/** Between two sections of the one card. */
const RULED = 'border-0 border-b border-solid border-line';

export interface MapDockControlsProps {
  controls: DockControls;
  onZoomIn: () => void;
  onZoomOut: () => void;
  atMaxZoom?: boolean;
  atMinZoom?: boolean;
  onLocate: () => void;
  locating?: boolean;
  /** Absent: the view has no imagery flow to open, so the button doesn't show. */
  onOpenImagery?: () => void;
  /** How many cameras the open lake has: with none, or nothing to open them, no button. */
  camCount?: number;
  onOpenCams?: () => void;
  /** Whether the depth legend has anything to explain: contours are on screen. */
  depthShown: boolean;
  /**
   * The open lake's filled bands, as its tiles bound them. Given, the legend shows those bands at
   * their real depths; empty or absent, it shows the ramp the contour lines are colored by.
   */
  depthBands?: readonly LegendBand[];
  /** Whose track the open report draws, and its device: the card's top section. */
  trackKey?: MapTrackKey | null;
  /** What's said of hazards over an open report with none on its map. */
  hazardWords?: string | null;
  onReturnToRegion: () => void;
  lakeName: string | null;
  contourCredit: string | null;
}

function MapDockControls({
  controls,
  onZoomIn,
  onZoomOut,
  atMaxZoom = false,
  atMinZoom = false,
  onLocate,
  locating = false,
  onOpenImagery,
  camCount = 0,
  onOpenCams,
  depthShown,
  depthBands,
  trackKey = null,
  hazardWords = null,
  onReturnToRegion,
  lakeName,
  contourCredit,
}: MapDockControlsProps) {
  const away = useSkaterMapStore((s) => s.awayFromRegion);
  const { capture } = useAnalytics();
  const imagery = controls.imagery && onOpenImagery !== undefined;
  // On a phone the depths are in the key along the map's foot (`DepthKeyEntry`), and nothing says whose track it
  // is: the report's card does. What's said of hazards is said there too, since the map looks as empty.
  const phone = useIsPhone();
  const cams = controls.cams && onOpenCams !== undefined && camCount > 0;
  const camsButton = cams && (
    <Button
      variant="outline"
      size="sm"
      data-attr="lake-cams-open"
      data-panel-trigger={LAKE_CAMS_KEY}
      // Nobody's opening of a lake's only camera is analytics' business (`CamsPane`).
      className="ph-no-capture relative z-(--z-map-control) bg-map-plate text-fg1 max-md:min-h-btn"
      onClick={() => onOpenCams()}
    >
      <FontAwesomeIcon icon={faVideo} />
      Lake cams
      <span className="font-(family-name:--family-mono) text-mono-sm tracking-normal text-fg2">
        {camCount}
      </span>
    </Button>
  );
  const legend = controls.legend && depthShown && !phone;
  const track = phone ? null : trackKey;

  return (
    <>
      <div
        data-slot="map-dock"
        className="pointer-events-none absolute top-4 right-4 z-(--z-map-control) flex flex-col items-end gap-2.5 *:pointer-events-auto"
      >
        {controls.zoom && (
          <MapZoom
            onZoomIn={onZoomIn}
            onZoomOut={onZoomOut}
            atMax={atMaxZoom}
            atMin={atMinZoom}
            className="[&_button]:size-btn [&_button]:bg-map-plate"
          />
        )}
        {controls.layers && <MapLayersMenu lakeName={lakeName} contourCredit={contourCredit} />}
        {controls.locate && (
          <DockIconButton
            label="Your location"
            icon={faLocationCrosshairs}
            onClick={onLocate}
            busy={locating}
          />
        )}
      </div>
      {phone && camsButton && (
        // The map's foot is under the lake's sheet, which has the imagery; the cameras go at the top.
        <div data-slot="map-cams" className="absolute top-4 left-4 z-(--z-map-control)">
          {camsButton}
        </div>
      )}
      {(imagery || (cams && !phone) || legend || track !== null || hazardWords !== null) && (
        <div
          data-slot="map-foot-controls"
          className={cn(
            // No `z` of its own, for the key and the button to have one each.
            'absolute bottom-[calc(var(--space-4)+var(--map-foot-room,0px))] left-4 flex flex-col items-start gap-3',
            'pointer-events-none *:pointer-events-auto',
            // Away from the region, the lake these explain is off the screen too: on a map too narrow
            // for both, they make way for the button back.
            away && 'max-xl:hidden',
          )}
        >
          {track !== null || hazardWords !== null ? (
            // One card: whose track it is and the words on hazards over the depth, or whichever of them there
            // is. Capped so a long device name wraps inside it, and the card stays whole on the narrowest map
            // beside a report (296 px).
            <div
              data-slot="map-legend"
              className={cn(
                UNDER_THE_MARKS,
                'flex w-max max-w-[16rem] flex-col border border-solid border-line bg-plate',
                // On a phone it's the words alone, as wide as the credits' button beside them leaves, and so no
                // more than two lines over what the map was framed on.
                'max-md:max-w-[calc(100vw-1rem-60px)]',
              )}
            >
              {track !== null && (
                <TrackKey
                  {...track}
                  className={legend || hazardWords !== null ? RULED : undefined}
                />
              )}
              {hazardWords !== null && (
                <p
                  data-slot="map-hazard-words"
                  className={cn(
                    'm-0 px-3 py-2.5 text-assist leading-snug text-fg1 max-md:px-2.5 max-md:py-1.5',
                    // No bigger than keeps a "not … safe" on one line of that, with text at twice its size.
                    'max-md:text-[length:min(var(--type-assist),calc((100vw-2.25rem-60px)/11.3))]',
                    legend && RULED,
                  )}
                >
                  <Sentences>{hazardWords}</Sentences>
                </p>
              )}
              {legend && <DepthLegend bands={depthBands} className="border-0 bg-transparent" />}
            </div>
          ) : (
            legend && <DepthLegend bands={depthBands} className={UNDER_THE_MARKS} />
          )}
          {(imagery || (cams && !phone)) && (
            <div className="flex flex-wrap items-center gap-2">
              {imagery && (
                <Button
                  variant="outline"
                  size="sm"
                  // On a phone the lake's drawer has this, and the map keeps its foot for the lake.
                  className="relative z-(--z-map-control) bg-map-plate text-fg1 max-md:hidden"
                  onClick={() => {
                    capture('imagery_opened', { band: 'tc' });
                    onOpenImagery?.();
                  }}
                >
                  <FontAwesomeIcon icon={faSatellite} />
                  Latest imagery
                </Button>
              )}
              {!phone && camsButton}
            </div>
          )}
        </div>
      )}
      {/* Announced as it appears: the one control a lost skater needs to find (board 3.25). */}
      <div
        role="status"
        aria-live="polite"
        className="pointer-events-none absolute inset-x-0 bottom-[calc(var(--space-7)+var(--map-foot-room,0px))] z-(--z-map-control) flex justify-center"
      >
        {away && (
          <Button
            variant="primary"
            className="pointer-events-auto shadow-plate"
            onClick={() => {
              capture('return_to_region_used');
              onReturnToRegion();
            }}
          >
            <FontAwesomeIcon icon={faLocationCrosshairs} />
            Back to the Northeast
          </Button>
        )}
      </div>
    </>
  );
}

export { MapDockControls, MapLayersMenu };
