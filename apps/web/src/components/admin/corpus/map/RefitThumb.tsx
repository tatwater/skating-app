import { cn } from '@/lib/utils';

import { type ChordEnds, type RefitRing, THUMB, type ThumbChord, thumbDrawing } from './refitScene';

/**
 * **A re-fit's thumbnail** (board 4.6's row): the bay as drawn (solid, the bright ink) over its
 * re-fit (dashed, quieter), each mouth's chord with a square at each end — from the rings the row
 * serves, never the lake's shore (GR25). Square-edged, on the panel ground, as the board's `.gl`. A
 * row whose rings aren't recorded draws the empty box: the row's line says why.
 */
export function RefitThumb({
  drawn,
  refit,
  chords,
  label,
  className,
}: {
  drawn: readonly RefitRing[] | null;
  refit: readonly RefitRing[] | null;
  chords: { drawn: ChordEnds | null; refit: ChordEnds | null };
  /** What a reader hears: the bay's name and what is drawn. */
  label: string;
  className?: string;
}) {
  const drawing = thumbDrawing(drawn, refit, chords);
  return (
    <span
      data-slot="refit-thumb"
      className={cn(
        'block shrink-0 overflow-hidden border border-solid border-line bg-panel',
        'in-data-selected:border-line2',
        className,
      )}
      style={{ width: THUMB.width, height: THUMB.height }}
    >
      {drawing !== null && (
        <svg
          role="img"
          aria-label={label}
          viewBox={`0 0 ${THUMB.width} ${THUMB.height}`}
          width={THUMB.width}
          height={THUMB.height}
          className="block"
        >
          {drawing.refit !== '' && (
            <path
              data-outline="refit"
              d={drawing.refit}
              className="fill-lift-03 stroke-fg3"
              strokeWidth={0.8}
              strokeDasharray="3 2"
            />
          )}
          {drawing.drawn !== '' && (
            <path
              data-outline="drawn"
              d={drawing.drawn}
              className="fill-lift-05 stroke-fg"
              strokeWidth={0.9}
            />
          )}
          <Chord chord={drawing.chords.refit} className="stroke-fg3 fill-fg3" />
          <Chord chord={drawing.chords.drawn} className="stroke-fg fill-fg" />
        </svg>
      )}
    </span>
  );
}

/** A mouth: its chord, and a 3 px square at each end. */
function Chord({ chord, className }: { chord: ThumbChord | null; className: string }) {
  if (chord === null) return null;
  const end = (x: number, y: number) => (
    <rect x={x - 1.5} y={y - 1.5} width={3} height={3} stroke="none" />
  );
  return (
    <g data-slot="refit-thumb-chord" className={className}>
      <line x1={chord.x1} y1={chord.y1} x2={chord.x2} y2={chord.y2} strokeWidth={1.1} />
      {end(chord.x1, chord.y1)}
      {end(chord.x2, chord.y2)}
    </g>
  );
}
