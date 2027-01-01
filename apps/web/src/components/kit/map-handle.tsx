import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faArrowsUpDownLeftRight } from '@fortawesome/sharp-regular-svg-icons';
import type { ComponentProps, CSSProperties, ReactNode } from 'react';

import { cn } from '@/lib/utils';

/**
 * What a person takes hold of to change something drawn on a map: a button standing on its point, for a
 * mouse, a finger and the arrow keys alike. No map library and no geometry: the drawing it belongs to
 * says where it stands and what moving it does.
 *
 * - **`point`** — one of the drawing's own points, a solid square on a halo in the map's ground.
 * - **`target`** — a point that finishes the drawing when it's pressed: larger, and ringed.
 * - **`add`** — the middle of a side, where a new point can go: small and hollow, so the points still
 *   read as the drawing.
 * - **`size`** — an edge to pull: a hollow square, turned on its corner.
 * - **`move`** — the whole drawing, on a small plate of its own beside it.
 *
 * What's seen is small and what's pressed isn't: 24 px for a mouse, 44 for a finger.
 */
type MapHandleKind = 'point' | 'target' | 'add' | 'size' | 'move';

type MapHandleProps = Omit<ComponentProps<'button'>, 'children'> & {
  kind: MapHandleKind;
  /** Where its middle stands, px from the map's top left. */
  x: number;
  y: number;
  /** The one being changed. */
  selected?: boolean;
  /** The drawing's color: a warning's by default, ice for a crossing. */
  tone?: 'danger' | 'passage';
  /** A map mark to take hold of, in place of the kind's own face. */
  face?: ReactNode;
};

const FACE: Readonly<Record<Exclude<MapHandleKind, 'move'>, string>> = {
  point: 'size-3 bg-(--handle)',
  target:
    'size-4 bg-(--handle) ring-2 ring-(--handle) ring-offset-3 ring-offset-(--map-ground,var(--bg))',
  add: 'size-2 border-2 border-solid border-(--handle) bg-(--map-ground,var(--bg))',
  size: 'size-2.5 rotate-45 border-2 border-solid border-(--handle) bg-(--map-ground,var(--bg))',
};

function MapHandle({
  kind,
  x,
  y,
  selected = false,
  tone = 'danger',
  face,
  className,
  style,
  ...props
}: MapHandleProps) {
  return (
    <button
      type="button"
      data-slot="map-handle"
      data-kind={kind}
      data-selected={selected ? '' : undefined}
      className={cn(
        'group/handle absolute top-0 left-0 grid size-6 cursor-grab touch-none place-items-center border-0 bg-transparent p-0 outline-none select-none',
        'active:cursor-grabbing pointer-coarse:size-11',
        className,
      )}
      style={
        {
          '--handle': tone === 'passage' ? 'var(--acc)' : 'var(--bad)',
          transform: `translate(${x}px, ${y}px) translate(-50%, -50%)`,
          ...style,
        } as CSSProperties
      }
      {...props}
    >
      {face !== undefined ? (
        <span className="grid place-items-center group-focus-visible/handle:shadow-focus">
          {face}
        </span>
      ) : kind === 'move' ? (
        <span className="grid size-6 place-items-center rounded-control bg-map-plate text-fg1 inset-ring inset-ring-line2 group-hover/handle:text-fg group-focus-visible/handle:shadow-focus pointer-coarse:size-9">
          <FontAwesomeIcon icon={faArrowsUpDownLeftRight} aria-hidden="true" className="h-3" />
        </span>
      ) : (
        <span
          aria-hidden="true"
          className={cn(
            'block outline-2 outline-(--map-ground,var(--bg)) outline-solid group-focus-visible/handle:shadow-focus',
            FACE[kind],
            // The one in hand is ringed in the text's ink, which is on no hazard and no map.
            selected && 'outline-fg',
          )}
        />
      )}
    </button>
  );
}

export type { MapHandleKind, MapHandleProps };
export { MapHandle };
