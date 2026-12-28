import type { LatLng } from '@skating/core';
import {
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { graticuleLayout, type Rect } from '@/components/kit/graticule';
import {
  MapCoordinates,
  MapDock,
  MapHoverPlate,
  MapLayerRack,
  MapModeBar,
  MapPane,
  MapScaleBar,
  MapZoom,
  metersPerPixel,
} from '@/components/kit/map-controls';
import { MapGraticule } from '@/components/kit/map-graticule';
import { MARK_BOX } from '@/components/kit/map-marks';
import { Plate } from '@/components/kit/plate';
import { SwitchRow } from '@/components/kit/switch';
import { formatLatLng } from '@/lib/latLngText';
import type { MapSurface } from '@/lib/mapSurface';
import { cn } from '@/lib/utils';
import { formatDistance } from '../tabs/places/placesModel';
import { AerialCredit } from './AerialCredit';
import { BodyMapKey, PointFace } from './BodyMapMarks';
import { LINE_STYLES, LIT_STYLE, tokenVar } from './bodyMapPalette';
import type { DrawnScene, RackRow } from './bodyScene';
import type { AerialLoadView } from './consoleAerial';
import { fieldOpacity } from './hazardField';
import type { BodyMapLayer, MapLabel, MapLineStyle, MapPoint } from './mapDescriptors';
import { mapInkStyle } from './mapInks';

/**
 * The console map's chrome, drawn from props over whatever draws the map itself (`ground`: the
 * MapLibre canvas in the app, an SVG still in a story): the layer rack top left, the marks and
 * labels on their points, the graticule at the edges, the dock 56 px up at the right (the scale,
 * then the zoom pair), the key along the foot, and the one hover plate.
 *
 * - **A layer with nothing to draw is disabled** — dashed, no knob, inert — and keeps its place.
 * - **A plate shows for the hovered mark, else for the lit one** (Links' interior point, a chosen
 *   landmark); while one shows, every other mark fades a step (`opacity-fade`, Review 13 #2) — the
 *   lit one never steps back, and a hazard never below half (the kit marks' floor, D3).
 * - **Dimension lines are drawn in pixels** over the map, a tick across each end, so a survey's
 *   ticks keep their length at every zoom.
 * - **The foot slot** (`foot`) holds what the open tab mounts at the map's foot (Imagery's dock),
 *   over the key and marked `data-map-ui`, so the graticule keeps clear of it.
 * - **The graticule's labels keep clear of the chrome**: the rack, the dock and anything marked
 *   `data-map-ui` are measured as keep-outs, and the longitude row runs the map's full width over
 *   the key (Review 13 #5).
 * - **The pointer's latitude and longitude** (`coordinates`, the console's) stand over the scale: in
 *   the corner, never beside the pointer, where they would cover the shore being aimed at. While a
 *   put-in is placed they are the spot on the shore its dot would take.
 * - **An embed goes without the rack** (`rack={false}`, the Inbox's): no switches at all, and the
 *   `plate` slot (a legend, a caption) takes the rack's corner; beside a rack, a plate goes top right.
 * - **The summer aerial** (`consoleAerial`) is the rack's last row (`aerial`): not a scene's layer
 *   but the ground under all of them, so it is never disabled and never reset by a tab — the
 *   viewer's own switch, kept by the frame. While it is on, its credit (`credit`: "NAIP Jun 2023",
 *   or a range) is that row's sub-line, with where the photograph stands (`aerialLoad`,
 *   `AerialCredit`), and the switch is described by it (founder, 2026-11-27: the bottom-right
 *   corner back). A map with no rack (an embed) has nowhere else for it: its credit sits in the
 *   dock before the scale, one haloed line. A deployment with no archive has no row and no credit.
 * - **Over the summer aerial (`overAerial`) the map's own inks are the dark map's** in either
 *   theme (`mapInks`): the graticule and its labels, the scene's labels, dimension lines, and the
 *   scale — no plate, ringed in the dark ground (`dress="halo"`), as an embed's credit is. The
 *   chrome on its own plate — the rack (and the credit in it), the key, the zoom pair, the plate,
 *   the marks, the hover plate, the mode bar, *Try again* — keeps the page's. The scale's other
 *   form, a compact plate the zoom button's height with the label tucked in the bracket, is
 *   {@link AERIAL_SCALE}'s one-word switch.
 */

/**
 * **The scale over the summer aerial** (founder, 2026-11-27, choosing between two): `'halo'`, no
 * plate — the dark map's ink ringed in its ground, the bracket cased — or `'plate'`, a compact
 * plate no taller than the zoom pair's − button, the label tucked inside the bracket. The one line
 * to change to switch every console map.
 */
export const AERIAL_SCALE: 'halo' | 'plate' = 'halo';

/** The rack's top while a tool's mode bar is up: under the bar, by the kit rack's own measure. */
export const RACK_UNDER_TOOL = 'top-(--rack-under-mode)';

/**
 * **The console rack's two widths**, each a step past the kit rack's 8rem. `wide`: the winter pass's
 * *Winter satellite* (founder, 2026-11-29) needs about 10.05rem beside its switch at the rack's type
 * (measured in Chromium: the label runs 16.8 px past 9rem's inner edge), so 10.5rem keeps it on its
 * plate with room for Linux's rounder glyphs; and the summer aerial's date line under its switch is
 * then about 153 px, always one line (`summerAerialCreditLine`): a month (72.8–89.5 px) whole, a
 * range whole when it fits, else in short years (every one fits there), else cut by the CSS
 * ellipsis. `narrow`: the rack's old 9rem, which every other row's name fits — *Bathy* among them,
 * and its row spans the rack when it is disabled and says why (wrapped for the tooltip;
 * `BodyMapRack.stories`).
 */
export const RACK_WIDTHS = { wide: 'w-[10.5rem]', narrow: 'w-[9rem]' } as const;

/**
 * **The rack's width, from the rows it holds** (the governor, 2026-11-29): wide only while it holds
 * the *Winter satellite* row (the winter pass's layer, `aerial`) or the *Summer aerial* row
 * (`summerAerial`: the deployment has an archive); a rack with neither keeps the old 9rem. The one
 * rule for it: the pane and every story that draws a rack take their width from here.
 */
export function rackWidth(layers: readonly BodyMapLayer[], summerAerial: boolean): string {
  return summerAerial || layers.includes('aerial') ? RACK_WIDTHS.wide : RACK_WIDTHS.narrow;
}

/** The summer aerial's rack row: not the winter pass (*Winter satellite*, Imagery's), the NAIP photograph. */
export const AERIAL_SWITCH_LABEL = 'Summer aerial';

export const LAYER_LABELS: Record<BodyMapLayer, string> = {
  outline: 'Outline',
  bays: 'Bays',
  marks: 'Marks',
  putIns: 'Put-ins',
  samples: 'Samples',
  hazards: 'Hazards',
  features: 'Features',
  tracks: 'Tracks',
  aerial: 'Winter satellite',
  bathy: 'Bathy',
};

/** The key's bar: the kit map key's `h-7.5` (30 px), which the longitude row sits over. */
const KEY_HEIGHT = 30;

export interface BodyMapPaneProps {
  /** The map's camera and projections; `null` while the map is not up yet. */
  surface: MapSurface | null;
  /** What draws the map: the live canvas, or a still. */
  ground: ReactNode;
  drawn: DrawnScene;
  /**
   * The rack's rows, or `false` for a map with no rack at all (an embed: the Inbox's). Each row is
   * a layer with whether it is on and whether anything belongs to it — and, for a disabled row the
   * scene explains, why (`why`, its tooltip).
   */
  rack: readonly RackRow[] | false;
  /** A rack switch flipped; a map without a rack never calls it. */
  onLayerChange?: (layer: BodyMapLayer, on: boolean) => void;
  onZoomIn?: () => void;
  onZoomOut?: () => void;
  atMinZoom?: boolean;
  atMaxZoom?: boolean;
  /** Draw this mark's hover plate (a board's one hover state); otherwise the pointer decides. */
  hoverId?: string | null;
  /** What the open tab mounts at the map's foot (its dock), over the key. */
  foot?: ReactNode;
  /**
   * A plate over the map (a legend, a caption): in the rack's corner, top left, when there is no
   * rack; top right beside one. Marked `data-map-ui`, so the graticule's labels keep clear of it.
   */
  plate?: ReactNode;
  /**
   * The summer aerial's switch, as the rack's last row (a map with a rack only). Absent where the
   * deployment has no archive (`summerAerialAvailable`): no row at all, never a disabled one.
   */
  aerial?: { on: boolean; onChange: (on: boolean) => void };
  /**
   * The summer aerial is on under the map: the inks the browser draws on it take the dark map's
   * colors (`mapInkStyle`), as the canvas's own do (`mapInkMode`).
   */
  overAerial?: boolean;
  /**
   * The summer aerial's dates under the view (*NAIP Aug 2023*), `null` while they aren't in or none
   * apply: the rack's *Summer aerial* row's sub-line, or, on a map with no rack, in the dock before
   * the scale.
   */
  credit?: string | null;
  /**
   * Where the summer aerial stands while it is on (`null` off, or with no archive): the credit is
   * drawn exactly while this is.
   */
  aerialLoad?: AerialLoadView | null;
  /** The scale's form over the summer aerial: {@link AERIAL_SCALE}'s, unless a story says. */
  aerialScale?: 'halo' | 'plate';
  /**
   * The tool a tab holds on the map (B01-6): its mode bar across the top — the mode, what to do
   * next, where it stands — with the Esc cap that leaves it. The rack drops below it.
   */
  tool?: {
    mode: string;
    line?: string;
    step?: string;
    onExit: () => void;
    /**
     * The tool takes the map's clicks and drags (every engine but `none`): the scene's marks let
     * the pointer through to it, so a click on a lot picks it and a landmark's own mark doesn't
     * cover the drag handle the tool draws under it. Their hover plates wait until it's put away.
     */
    takesPointer?: boolean;
    /** Where a click at a point would put the tool's mark, when it isn't just there (a snap). */
    landsAt?: (p: LatLng) => LatLng;
  } | null;
  /** Show the pointer's latitude and longitude over the scale (the console's map; not an embed's). */
  coordinates?: boolean;
  /**
   * The marks the open tab opens something from (Access's lots, whose card opens from the mark):
   * those whose id starts with `prefix` are buttons named `label` and the mark's name, answering a
   * click, Enter or Space with `onPick(id)`. Absent: marks answer only the pointer's hover.
   */
  picks?: MarkPicks | undefined;
  className?: string;
}

/** Marks that open something on a click: see {@link BodyMapPaneProps.picks}. */
export type MarkPicks = { prefix: string; label: string; onPick: (id: string) => void };

export function BodyMapPane({
  surface,
  ground,
  drawn,
  rack,
  onLayerChange,
  onZoomIn,
  onZoomOut,
  atMinZoom = false,
  atMaxZoom = false,
  hoverId: forcedHover = null,
  foot,
  plate,
  aerial,
  overAerial = false,
  credit = null,
  aerialLoad = null,
  aerialScale = AERIAL_SCALE,
  tool = null,
  coordinates = false,
  picks,
  className,
}: BodyMapPaneProps) {
  const inks = mapInkStyle(overAerial);
  const creditId = useId();
  // The credit goes under the rack's switch when there is one; an embed's goes in the dock.
  const racked = rack !== false && aerial !== undefined;
  const rackCredit = racked && aerial.on && aerialLoad !== null;
  const paneRef = useRef<HTMLDivElement | null>(null);
  const [pointerHover, setPointerHover] = useState<string | null>(null);
  // A mark that leaves the scene under the pointer (its layer switched off) never hears the pointer
  // leave: forget it, or it comes back hovered with no pointer on it.
  // So does a mark a tool's pointer passes through (`takesPointer`).
  const pointerHoverShown =
    pointerHover !== null &&
    tool?.takesPointer !== true &&
    drawn.points.some((p) => p.id === pointerHover);
  useEffect(() => {
    if (pointerHover !== null && !pointerHoverShown) setPointerHover(null);
  }, [pointerHover, pointerHoverShown]);
  const hoverId = (pointerHoverShown ? pointerHover : null) ?? forcedHover;
  const rows = rack === false ? [] : rack;
  const keepouts = useKeepouts(
    paneRef,
    surface?.width ?? 0,
    surface?.height ?? 0,
    rows.length + (aerial === undefined ? 0 : 1),
    plate != null,
    tool !== null,
  );

  const footInset = drawn.keyKinds.length > 0 ? KEY_HEIGHT : 0;
  const graticule = useMemo(
    () =>
      surface === null
        ? null
        : graticuleLayout({
            width: surface.width,
            height: surface.height,
            project: surface.project,
            unproject: surface.unproject,
            // The boards' hundredths of a degree on a body: parallels at least 60 px apart.
            minSpacing: 60,
            footInset,
            keepouts,
          }),
    [surface, footInset, keepouts],
  );

  // The plate: the hovered mark's, else the lit mark's when it has a name to show.
  const hovered =
    drawn.points.find((p) => p.id === hoverId) ??
    drawn.points.find((p) => p.id === drawn.lit && p.name !== undefined) ??
    null;
  const hoverAt = hovered && surface ? surface.project(hovered.at) : null;
  const plateId = hovered?.id ?? null;

  return (
    <MapPane
      ref={paneRef}
      data-slot="body-map"
      aria-label="Map"
      className={cn('size-full', className)}
      style={{ '--map-ground': 'var(--map-earth)' } as CSSProperties}
    >
      {ground}
      {surface !== null && graticule !== null && (
        <MapGraticule
          layout={graticule}
          width={surface.width}
          height={surface.height}
          style={inks}
        />
      )}
      {surface !== null && (
        <div data-slot="body-map-overlay" className="pointer-events-none absolute inset-0">
          {drawn.dimensions.length > 0 && (
            <svg
              aria-hidden="true"
              data-slot="body-map-dimensions"
              width={surface.width}
              height={surface.height}
              className="absolute top-0 left-0 overflow-visible"
              style={inks}
            >
              {drawn.dimensions.map((d) => (
                <DimensionLine
                  key={d.id}
                  id={d.id}
                  style={d.style}
                  path={d.path.map((p) => surface.project(p))}
                  lit={d.id === drawn.lit}
                />
              ))}
            </svg>
          )}
          {drawn.labels.map((l) => (
            <SceneLabel
              key={l.id}
              label={l}
              at={surface.project(l.at)}
              lit={l.id === drawn.lit}
              inks={inks}
            />
          ))}
          {drawn.points.map((p) => (
            <ScenePoint
              key={p.id}
              point={p}
              at={surface.project(p.at)}
              lit={p.id === drawn.lit}
              dim={plateId !== null && plateId !== p.id && p.id !== drawn.lit}
              hovered={hoverId === p.id}
              onHover={(on) => setPointerHover(on ? p.id : null)}
              passThrough={tool?.takesPointer === true}
              pick={
                picks !== undefined && p.id.startsWith(picks.prefix)
                  ? { label: picks.label, run: () => picks.onPick(p.id) }
                  : undefined
              }
            />
          ))}
        </div>
      )}
      {tool !== null && (
        <MapModeBar
          data-map-ui=""
          mode={tool.mode}
          step={tool.step}
          onExit={tool.onExit}
          exitLabel={`Leave ${tool.mode.toLowerCase()}`}
        >
          {tool.line}
        </MapModeBar>
      )}
      {rack !== false && (
        // The rows' names run a step past the kit rack's 8rem, so none runs off its plate: the
        // width follows the rows it holds (`rackWidth`), wide for *Winter satellite* or *Summer
        // aerial*.
        //
        // Under a tool's mode bar the rack drops below it, and that is said here: the kit's own
        // rule finds the bar inside `[data-slot=map-pane]`, and this pane is named `body-map`
        // (its tests, its keep-outs and its stories find it by that), so the rule never matches
        // and the bar covered the rack's top row. `--rack-under-mode` is the kit rack's own.
        <MapLayerRack
          className={cn(
            rackWidth(
              rows.map((row) => row.layer),
              aerial !== undefined,
            ),
            tool !== null && RACK_UNDER_TOOL,
          )}
        >
          {rows.map((row) => (
            <SwitchRow
              key={row.layer}
              data-layer={row.layer}
              label={LAYER_LABELS[row.layer]}
              checked={row.on}
              disabled={!row.available}
              disabledHint={row.why}
              onCheckedChange={(on) => onLayerChange?.(row.layer, on)}
            />
          ))}
          {aerial !== undefined && (
            // The row and, while it is on, its credit under it: one plate, lifted as one while on.
            <div
              data-slot="body-map-aerial-row"
              className={cn(
                'flex flex-col rounded-control bg-plate',
                aerial.on && 'bg-[linear-gradient(var(--lift-08),var(--lift-08))]',
              )}
            >
              <SwitchRow
                data-layer="summerAerial"
                label={AERIAL_SWITCH_LABEL}
                checked={aerial.on}
                aria-describedby={rackCredit ? creditId : undefined}
                // The plate and its lift are the block's, so the sub-line sits on the same one.
                className="bg-transparent data-checked:bg-none"
                onCheckedChange={(on) => aerial.onChange(on)}
              />
              {rackCredit && (
                <AerialCredit place="rack" id={creditId} credit={credit} state={aerialLoad} />
              )}
            </div>
          )}
        </MapLayerRack>
      )}
      {plate != null && (
        <div
          data-slot="body-map-plate"
          data-map-ui=""
          className={cn(
            'absolute top-(--space-3) z-(--z-map-control) max-w-[calc(100%-2*var(--space-3))]',
            rack === false ? 'left-(--space-3)' : 'right-(--space-3)',
          )}
        >
          {plate}
        </div>
      )}
      <MapDock>
        {!racked && aerialLoad !== null && (
          <AerialCredit place="dock" credit={credit} state={aerialLoad} />
        )}
        {surface !== null && (
          <div className="flex shrink-0 flex-col items-end gap-(--space-2)">
            {coordinates && (
              <PointerCoordinates
                pane={paneRef}
                surface={surface}
                landsAt={tool?.landsAt}
                overAerial={overAerial}
              />
            )}
            <Scale
              mpp={metersPerPixel(surface.center.lat, surface.zoom)}
              over={overAerial ? aerialScale : null}
            />
          </div>
        )}
        <MapZoom onZoomIn={onZoomIn} onZoomOut={onZoomOut} atMin={atMinZoom} atMax={atMaxZoom} />
      </MapDock>
      {foot != null && (
        <div
          data-slot="body-map-foot"
          data-map-ui=""
          className="absolute inset-x-0 z-(--z-map-control)"
          style={{ bottom: footInset }}
        >
          {foot}
        </div>
      )}
      <BodyMapKey kinds={drawn.keyKinds} />
      {hovered !== null && hoverAt !== null && (
        <MapHoverPlate at={hoverAt} title={hovered.hoverKicker} caption={hovered.caption}>
          {hovered.name ?? ''}
        </MapHoverPlate>
      )}
    </MapPane>
  );
}

/**
 * The scale: bare, as it always was, with the aerial off; over it, haloed in the dark map's ink and
 * ground, or tucked on a compact plate in the page's theme (`AERIAL_SCALE`). Either keeps its
 * width on a narrow map: the credit beside it in an embed's dock is what wraps.
 */
function Scale({ mpp, over }: { mpp: number; over: 'halo' | 'plate' | null }) {
  if (over === null) return <MapScaleBar metersPerPixel={mpp} format={formatDistance} />;
  if (over === 'halo')
    return (
      <MapScaleBar
        dress="halo"
        className="shrink-0"
        style={mapInkStyle(true)}
        metersPerPixel={mpp}
        format={formatDistance}
      />
    );
  return (
    // Chrome on its plate, in the page's theme; padded to the plate's smallest, so with its label
    // tucked in the bracket it stands no taller than the zoom pair's − button beside it.
    <Plate
      variant="plate"
      data-map-plate="scale"
      className="shrink-0 px-(--space-1_5) py-(--space-1)"
    >
      <MapScaleBar dress="tucked" metersPerPixel={mpp} format={formatDistance} />
    </Plate>
  );
}

/**
 * The pointer's latitude and longitude, following it over the map (and its marks); nothing while it
 * is off the map or over the chrome. Its own component, so a moving pointer redraws only this line.
 */
function PointerCoordinates({
  pane,
  surface,
  landsAt,
  overAerial,
}: {
  pane: RefObject<HTMLDivElement | null>;
  surface: MapSurface;
  landsAt: ((p: LatLng) => LatLng) | undefined;
  overAerial: boolean;
}) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => {
    const el = pane.current;
    if (!el) return;
    const move = (e: PointerEvent) => {
      if (e.target instanceof Element && e.target.closest(KEEPOUT_SELECTOR)) {
        setAt(null);
        return;
      }
      const box = el.getBoundingClientRect();
      setAt({ x: e.clientX - box.left, y: e.clientY - box.top });
    };
    const leave = () => setAt(null);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerleave', leave);
    return () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerleave', leave);
    };
  }, [pane]);
  // Read from the surface as it is now, so the numbers keep up with a map moving under the pointer.
  const point = at === null ? null : surface.unproject(at);
  const said = point === null ? null : formatLatLng(landsAt ? landsAt(point) : point);
  return (
    <MapCoordinates
      dress={overAerial ? 'halo' : 'bare'}
      style={overAerial ? mapInkStyle(true) : undefined}
    >
      {said?.replace(/-/g, '−')}
    </MapCoordinates>
  );
}

const HALF = MARK_BOX / 2;

function ScenePoint({
  point,
  at,
  lit,
  dim,
  hovered,
  onHover,
  passThrough,
  pick,
}: {
  point: MapPoint;
  at: { x: number; y: number };
  lit: boolean;
  dim: boolean;
  hovered: boolean;
  onHover: (on: boolean) => void;
  /** A tool holds the map: the mark is drawn but the pointer goes through it, to the tool. */
  passThrough: boolean;
  /** The mark opens something (`picks`): a button, unless a tool holds the pointer. */
  pick?: { label: string; run: () => void } | undefined;
}) {
  const live = pick !== undefined && !passThrough ? pick : null;
  return (
    <div
      data-slot="body-map-point"
      data-id={point.id}
      data-mark={point.mark}
      data-lit={lit ? '' : undefined}
      // A mark answers a hover with its plate; the inspector's list is how a keyboard reaches it.
      className={cn(
        'absolute top-0 left-0',
        passThrough ? 'pointer-events-none' : 'pointer-events-auto',
      )}
      style={{
        transform: `translate(${at.x - HALF}px, ${at.y - HALF}px)`,
        // A hazard's pin fades as its dot field would (`fieldOpacity`): confidence, never safety.
        ...(point.field === undefined ? {} : { opacity: fieldOpacity(point.field) }),
      }}
      onPointerEnter={() => onHover(true)}
      onPointerLeave={() => onHover(false)}
      {...(live === null
        ? {}
        : {
            role: 'button',
            tabIndex: 0,
            'aria-label': [live.label, point.name].filter(Boolean).join(' '),
            onClick: live.run,
            onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                live.run();
              }
            },
          })}
    >
      {/* A pin carrying its field is already at that field's fade, and a field never steps back for
          another mark's plate: stepping it back too would draw it fainter than its field (D3). */}
      <PointFace
        mark={point.mark}
        fade={dim && point.field === undefined}
        highlight={lit || hovered}
      />
    </div>
  );
}

const LABEL_CLASS: Record<MapLabel['style'], string> = {
  // The boards' 2 px at 9 px is the head tracking at the kicker step.
  bay: 'text-kick font-medium tracking-head uppercase text-fg3',
  town: 'text-kick font-medium tracking-label uppercase text-fg3',
  place: 'text-assist text-fg2',
  // A dimension's length, set into its line on the map's own ground so the line breaks for it.
  measure:
    'text-kick font-medium tracking-head uppercase text-fg3 bg-(--map-ground) px-(--space-1)',
};

/** A tick's half length across a dimension line's end, px (the board's 8 px tick). */
const TICK = 4;

/**
 * A survey's dimension line (or the Inbox's distance rule, `gap`): the run, and a tick across each
 * end at a right angle to it. A dashed style's ticks stay solid, so each end reads as an end.
 */
function DimensionLine({
  id,
  style = 'dimension',
  path,
  lit,
}: {
  id: string;
  style?: MapLineStyle;
  path: readonly { x: number; y: number }[];
  lit: boolean;
}) {
  const a = path[0];
  const b = path[path.length - 1];
  if (a === undefined || b === undefined) return null;
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  // The unit normal: a tick runs across the line, whichever way the line runs.
  const nx = -(b.y - a.y) / len;
  const ny = (b.x - a.x) / len;
  const tick = (p: { x: number; y: number }) =>
    `M${(p.x - nx * TICK).toFixed(1)} ${(p.y - ny * TICK).toFixed(1)} L${(p.x + nx * TICK).toFixed(1)} ${(p.y + ny * TICK).toFixed(1)}`;
  const run = path.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const spec = LINE_STYLES[style];
  const stroke = tokenVar(lit ? LIT_STYLE.line : spec.line);
  if (spec.dash === null)
    return (
      <path
        data-id={id}
        data-slot="body-map-dimension"
        d={`${run} ${tick(a)} ${tick(b)}`}
        fill="none"
        strokeWidth={spec.width}
        stroke={stroke}
      />
    );
  return (
    <g data-id={id} data-slot="body-map-dimension" data-style={style}>
      <path
        data-slot="body-map-dimension-run"
        d={run}
        fill="none"
        strokeWidth={spec.width}
        stroke={stroke}
        strokeDasharray={spec.dash.map((d) => d * spec.width).join(' ')}
      />
      <path
        data-slot="body-map-dimension-ticks"
        d={`${tick(a)} ${tick(b)}`}
        fill="none"
        strokeWidth={spec.width}
        stroke={stroke}
      />
    </g>
  );
}

function SceneLabel({
  label,
  at,
  lit,
  inks,
}: {
  label: MapLabel;
  at: { x: number; y: number };
  lit: boolean;
  /** The map's inks over the summer aerial (`mapInkStyle`); the page's otherwise. */
  inks: CSSProperties | undefined;
}) {
  return (
    <span
      data-slot="body-map-label"
      data-id={label.id}
      data-style={label.style}
      className={cn(
        'absolute top-0 left-0 leading-none whitespace-nowrap',
        LABEL_CLASS[label.style],
        lit && 'text-fg',
      )}
      style={{
        ...inks,
        transform: `translate(${at.x}px, ${at.y}px) translate(-50%, -50%) rotate(${label.angle ?? 0}deg)`,
      }}
    >
      {label.text}
    </span>
  );
}

const KEEPOUT_SELECTOR =
  '[data-slot="map-layer-rack"], [data-slot="map-dock"], [data-map-ui], .maplibregl-ctrl';

/**
 * The chrome the graticule's labels keep clear of, in pane px: the rack, the dock, MapLibre's own
 * controls (the folded credits), and anything a tab marks `data-map-ui`. Measured after layout,
 * again whenever the pane changes size, and whenever one of them does — the foot's notice arriving,
 * a tab's dock mounting in it — and when a tool's mode bar goes up or comes down (`moded`): the bar
 * is a keep-out that arrives with no other box changing size, and the rack moves under it. A box
 * with no area takes no room (the foot holds its live region mounted while it says nothing), so it
 * keeps nothing out.
 */
function useKeepouts(
  pane: React.RefObject<HTMLDivElement | null>,
  width: number,
  height: number,
  rows: number,
  plated: boolean,
  moded: boolean,
): readonly Rect[] {
  const [rects, setRects] = useState<readonly Rect[]>([]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measured when the pane, the rack, the plate or the mode bar changes.
  useLayoutEffect(() => {
    const el = pane.current;
    if (!el) return;
    const measure = () => {
      const host = el.getBoundingClientRect();
      const found = [...el.querySelectorAll<HTMLElement>(KEEPOUT_SELECTOR)].flatMap((node) => {
        const r = node.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return [];
        return [
          {
            left: r.left - host.left,
            top: r.top - host.top,
            right: r.right - host.left,
            bottom: r.bottom - host.top,
          },
        ];
      });
      setRects((prev) => (JSON.stringify(prev) === JSON.stringify(found) ? prev : found));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    for (const node of el.querySelectorAll<HTMLElement>(KEEPOUT_SELECTOR)) observer.observe(node);
    return () => observer.disconnect();
  }, [width, height, rows, plated, moded]);
  return rects;
}
