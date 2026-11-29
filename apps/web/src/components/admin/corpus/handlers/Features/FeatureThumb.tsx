import { cn } from '@/lib/utils';

import { thumbPaths } from './featuresModel';

/**
 * **A feature's shape, square** (board 4.10's card thumbnail; GR44): the shape alone on the console's
 * grid, at its own scale — a filled outline for an area (a polygon, a point's circle), a line for a
 * line — in the hazard ink, over a quarter-grid in the rule gray. Never the lake's shore: that would
 * read each lake whole per card. A kit candidate, with Promotion candidates' pin thumbnails.
 */
export function FeatureThumb({
  rings,
  size,
  label,
  className,
}: {
  rings: readonly (readonly (readonly [number, number])[])[];
  size: number;
  label: string;
  className?: string;
}) {
  const paths = thumbPaths(rings, size);
  const quarter = size / 4;
  return (
    <span
      data-slot="feature-thumb"
      className={cn('block shrink-0 overflow-hidden bg-lift-03', className)}
      style={{ width: size, height: size }}
    >
      <svg
        role="img"
        aria-label={label}
        viewBox={`0 0 ${size} ${size}`}
        width={size}
        height={size}
        className="block"
      >
        <g className="stroke-line" strokeWidth={1}>
          {[1, 2, 3].map((i) => (
            <path key={i} d={`M${i * quarter} 0V${size}M0 ${i * quarter}H${size}`} />
          ))}
        </g>
        {paths.map((p, i) =>
          p.closed ? (
            <path
              // biome-ignore lint/suspicious/noArrayIndexKey: a shape's rings are fixed, by position
              key={i}
              d={p.d}
              data-shape="area"
              className="fill-bad/25 stroke-bad"
              strokeWidth={1.4}
              strokeLinejoin="round"
              fillRule="evenodd"
            />
          ) : (
            <path
              // biome-ignore lint/suspicious/noArrayIndexKey: a shape's rings are fixed, by position
              key={i}
              d={p.d}
              data-shape="line"
              className="fill-none stroke-bad"
              strokeWidth={3}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ),
        )}
      </svg>
    </span>
  );
}
