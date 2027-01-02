import type { ReactNode } from 'react';

import { personNameClass } from '@/components/PersonName';
import { cn } from '@/lib/utils';

import {
  CamMark,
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
  | 'cam'
  | PlaceMarkKind
  | 'hazard'
  | 'healing'
  | 'passage'
  | 'dicey'
  | 'photo'
  | 'trackMarks'
  | 'track'
  | 'yourTrack';

/**
 * The room a map's foot controls leave for the key, on the element over both: `--map-foot-room` is
 * the key's height while one is drawn, so the plates and the credits that sit on the bottom edge rise
 * above it instead of under it. Never `--map-foot`: that is a color token, set on the root, and a
 * `bottom` that reads a color is dropped, which sends all of them to the map's top.
 */
const MAP_FOOT_ROOM = 'has-[[data-slot=map-key]]:[--map-foot-room:1.875rem]';

/** The same height as a number (`h-7.5`), for what is drawn on the map and has to keep off its foot. */
const MAP_KEY_PX = 30;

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

/** A pointy-top hexagon's points, for an SVG polygon. */
const hexPoints = (cx: number, cy: number, r: number) =>
  Array.from({ length: 6 }, (_, k) => {
    const a = ((30 + 60 * k) * Math.PI) / 180;
    return `${(cx + r * Math.cos(a)).toFixed(2)},${(cy + r * Math.sin(a)).toFixed(2)}`;
  }).join(' ');

/**
 * The community tracks' glyph, as the layer draws them (D488): a few hexagons of the lattice, in
 * the track's color, all one size. Never a scale: the key says what the mark is, not how much.
 */
function TrackMarksGlyph() {
  return (
    <svg
      aria-hidden="true"
      data-kind="track-marks"
      width={KEY_GLYPH + 4}
      height={KEY_GLYPH}
      viewBox="0 0 16 12"
      className="block shrink-0 text-acc"
    >
      {[
        [3.5, 3.5],
        [8, 3.5],
        [12.5, 3.5],
        [5.75, 7.5],
        [10.25, 7.5],
      ].map(([cx, cy]) => (
        <polygon
          key={`${cx},${cy}`}
          points={hexPoints(cx as number, cy as number, 1.9)}
          fill="currentColor"
        />
      ))}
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
  cam: { label: 'Lake cam', glyph: () => <CamMark glyph /> },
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
  dicey: { label: 'Crossing in doubt', glyph: () => <HazardMark glyph tone="dicey" /> },
  photo: { label: 'Photo', glyph: () => <PhotoMark glyph /> },
  trackMarks: { label: 'Recent tracks', glyph: () => <TrackMarksGlyph /> },
  track: { label: 'Track', glyph: () => <LineGlyph dashed={false} /> },
  yourTrack: { label: 'Your track', glyph: () => <LineGlyph dashed /> },
};

/** The key's order, whatever order a map hands its kinds in. */
const MAP_KEY_ORDER = Object.keys(ENTRIES) as MapKeyKind[];

function MapKey({
  kinds,
  track,
  className,
  children,
}: {
  kinds: readonly MapKeyKind[];
  /** What to call the one report's track, in place of *Track*. */
  track?: string | undefined;
  className?: string;
  /** What a map explains beyond its marks, after them: a `MapKeyEntry` each. */
  children?: ReactNode;
}) {
  const shown = MAP_KEY_ORDER.filter((kind) => kinds.includes(kind));
  if (shown.length === 0 && !children) return null;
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
        className,
      )}
    >
      {shown.map((kind) => (
        <MapKeyEntry key={kind} name={kind}>
          {ENTRIES[kind].glyph()}
          {kind === 'track' && track !== undefined ? (
            // It names a person: kept out of analytics like every name.
            <span className={personNameClass}>{track}</span>
          ) : (
            ENTRIES[kind].label
          )}
        </MapKeyEntry>
      ))}
      {children}
    </ul>
  );
}

/** One entry of the key. */
function MapKeyEntry({ name, children }: { name: string; children: ReactNode }) {
  return (
    <li data-key={name} className="inline-flex shrink-0 items-center gap-(--space-1_5)">
      {children}
    </li>
  );
}

export { MAP_FOOT_ROOM, MAP_KEY_ORDER, MAP_KEY_PX, MapKey, MapKeyEntry, type MapKeyKind };
