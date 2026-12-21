import { type ReactNode, useId } from 'react';

import { cn } from '@/lib/utils';

import {
  HazardMark,
  KEY_GLYPH,
  LotMark,
  PhotoMark,
  PLACE_KEY_LABELS,
  PlaceMark,
  type PlaceMarkKind,
  PutInMark,
} from './map-marks';

/**
 * The map's key, on both surfaces: a slim bar along the map's bottom edge, each kind the map is
 * drawing as its own mark at 12 px (`map-marks`' glyphs) and a name. A map lists only what it
 * shows, and a name is a noun for what the mark *is* — never a word about the ice. The named
 * places on a body (each landmark kind), its sample points and a skater's proposals are kinds too,
 * in their one word each (`PLACE_KEY_LABELS`).
 */

type MapKeyKind =
  | 'putIn'
  | 'lot'
  | PlaceMarkKind
  | 'hazard'
  | 'healing'
  | 'passage'
  | 'photo'
  | 'trackHeat'
  | 'track'
  | 'yourTrack';

/**
 * The room a map's foot controls leave for the key, on the element over both: `--map-foot` is the
 * key's height while one is drawn, so the plates and the credits that sit on the bottom edge rise
 * above it instead of under it.
 */
const MAP_FOOT_ROOM = 'has-[[data-slot=map-key]]:[--map-foot:1.875rem]';

/** A line's glyph, as the GL layer draws it: the track's ice, solid or dashed. */
function LineGlyph({ dashed }: { dashed: boolean }) {
  return (
    <svg
      aria-hidden="true"
      data-kind={dashed ? 'your-track' : 'track'}
      width={KEY_GLYPH + 4}
      height={KEY_GLYPH}
      viewBox="0 0 16 12"
      className="block shrink-0"
    >
      <path
        d="M1 6 H15"
        strokeWidth={2}
        strokeDasharray={dashed ? '2.5 2' : undefined}
        className="stroke-acc"
      />
    </svg>
  );
}

/**
 * The community tracks' glyph, as the heat layer draws them (D486): a soft patch of the track's
 * color, clear at its edge. One patch, never a scale: the key says what the mark is, not how much.
 */
function HeatGlyph() {
  // A gradient is named by id; React's ids carry characters a `url(#…)` reference can trip on.
  const id = `heat-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  return (
    <svg
      aria-hidden="true"
      data-kind="track-heat"
      width={KEY_GLYPH + 4}
      height={KEY_GLYPH}
      viewBox="0 0 16 12"
      className="block shrink-0 text-acc"
    >
      <defs>
        <radialGradient id={id}>
          <stop offset="0" stopColor="currentColor" />
          <stop offset="1" stopColor="currentColor" stopOpacity={0} />
        </radialGradient>
      </defs>
      <ellipse cx="8" cy="6" rx="8" ry="6" fill={`url(#${id})`} />
    </svg>
  );
}

/** A place kind's entry: its one word and its plate. */
const place = (kind: PlaceMarkKind) => ({
  label: PLACE_KEY_LABELS[kind],
  glyph: () => <PlaceMark kind={kind} glyph />,
});

/** In the key's order: access first, then the places, then what is on the ice, then the lines. */
const ENTRIES: Record<MapKeyKind, { label: string; glyph: () => ReactNode }> = {
  putIn: { label: 'Put-in', glyph: () => <PutInMark glyph /> },
  lot: { label: 'Lot', glyph: () => <LotMark glyph /> },
  island: place('island'),
  beach: place('beach'),
  bridge: place('bridge'),
  dam: place('dam'),
  waterway: place('waterway'),
  settlement: place('settlement'),
  establishment: place('establishment'),
  point: place('point'),
  bay: place('bay'),
  narrows: place('narrows'),
  marina: place('marina'),
  lighthouse: place('lighthouse'),
  other: place('other'),
  proposal: place('proposal'),
  sample: place('sample'),
  hazard: { label: 'Hazard', glyph: () => <HazardMark glyph /> },
  healing: { label: 'Healing hazard', glyph: () => <HazardMark glyph tone="healing" /> },
  passage: { label: 'Ridge crossing', glyph: () => <HazardMark glyph tone="passage" /> },
  photo: { label: 'Photo', glyph: () => <PhotoMark glyph /> },
  trackHeat: { label: 'Recent tracks', glyph: () => <HeatGlyph /> },
  track: { label: 'Track', glyph: () => <LineGlyph dashed={false} /> },
  yourTrack: { label: 'Your track', glyph: () => <LineGlyph dashed /> },
};

/** The key's order, whatever order a map hands its kinds in. */
const MAP_KEY_ORDER = Object.keys(ENTRIES) as MapKeyKind[];

function MapKey({
  kinds,
  dim = false,
  className,
}: {
  kinds: readonly MapKeyKind[];
  /** A mode has the map: the key steps back with the rest of the pane. */
  dim?: boolean;
  className?: string;
}) {
  const shown = MAP_KEY_ORDER.filter((kind) => kinds.includes(kind));
  if (shown.length === 0) return null;
  return (
    <ul
      data-slot="map-key"
      // biome-ignore lint/a11y/noRedundantRoles: `list-none` strips the implied list role in Safari/VoiceOver; saying it back keeps the key a named list there.
      role="list"
      aria-label="Map key"
      className={cn(
        'absolute inset-x-0 bottom-0 z-(--z-map-control) m-0 flex h-7.5 list-none items-center gap-(--space-3) px-(--space-3)',
        'border-0 border-t border-solid border-line bg-map-plate',
        'text-kick leading-none font-medium tracking-rail whitespace-nowrap text-fg2 uppercase',
        // A phone's width scrolls the row rather than wrapping it.
        'overflow-x-auto [scrollbar-width:none]',
        'transition-opacity duration-(--duration-base) ease-standard',
        dim && 'opacity-30',
        className,
      )}
    >
      {shown.map((kind) => (
        <li
          key={kind}
          data-key={kind}
          className="inline-flex shrink-0 items-center gap-(--space-1_5)"
        >
          {ENTRIES[kind].glyph()}
          {ENTRIES[kind].label}
        </li>
      ))}
    </ul>
  );
}

export { MAP_FOOT_ROOM, MAP_KEY_ORDER, MapKey, type MapKeyKind };
