import { faVideo } from '@fortawesome/sharp-solid-svg-icons';
import type { LandmarkKind } from '@skating/core';
import type { ComponentProps, ReactNode } from 'react';

import { cn } from '@/lib/utils';

/**
 * The kit's map marks, on both surfaces: 14–16 px squares, each with a 2 px halo in the map's
 * ground color (`--map-ground`), so it lifts off the basemap and the depth fill alike. Drawn on a
 * box centered on the point, so a parent places the point, not a corner. Every map that draws a
 * point draws one of these, and the map key (`map-key`) draws the same faces small (`glyph`), so a
 * key entry is the mark itself. Pure SVG: no map library, no data.
 */

/**
 * A hazard's face: a warning, one healing over, a crossing somebody reported, or a crossing somebody has
 * since warned about (dicey, or closed).
 */
type HazardTone = 'danger' | 'healing' | 'passage' | 'dicey';

/** The box every mark draws in, centered on its point: room for the selection brackets. */
const MARK_BOX = 34;
const H = MARK_BOX / 2;

/** A key glyph's size, px — the admin key's 12 px. */
const KEY_GLYPH = 12;

const BRACKETS = 'M-16 -9 v-7 h7 M9 -16 h7 v7 M16 9 v7 h-7 M-9 16 h-7 v-7';

type MarkSvgProps = Omit<ComponentProps<'svg'>, 'children' | 'viewBox'>;

interface MarkState {
  /** Recede behind a mark that is chosen — never below half, so it still reads as one (D3). */
  dim?: boolean;
  /**
   * Step back while another mark is hovered (Review 13): `opacity-fade`. A hazard's face never
   * goes below half for it (D3) — it fades as far as `dim` and no further.
   */
  fade?: boolean;
  /** The mark being pointed at: corner brackets around it. */
  highlight?: boolean;
  /** The key's glyph: the face alone at key size — no halo, no state. */
  glyph?: boolean;
}

/** The frame every mark shares: the box, the ground halo, the dim and the brackets. */
function Mark({
  slot,
  kind,
  face,
  dim = false,
  fade = false,
  floor = false,
  halo = true,
  highlight = false,
  glyph = false,
  className,
  children,
  ...props
}: MarkSvgProps &
  MarkState & {
    slot: string;
    kind: string;
    /** Half the colored square's side. */
    face: number;
    /** Never below half, even for a hover's fade (a hazard, D3). */
    floor?: boolean;
    /** The ground halo under the face; a mark drawn as an outline goes without. */
    halo?: boolean;
    children: ReactNode;
  }) {
  if (glyph) {
    return (
      <svg
        aria-hidden="true"
        data-slot={slot}
        data-kind={kind}
        width={KEY_GLYPH}
        height={KEY_GLYPH}
        viewBox={`${-face} ${-face} ${2 * face} ${2 * face}`}
        className={cn('block shrink-0', className)}
        {...props}
      >
        {children}
      </svg>
    );
  }
  return (
    <svg
      aria-hidden="true"
      data-slot={slot}
      data-kind={kind}
      data-dim={dim ? '' : undefined}
      data-fade={fade ? '' : undefined}
      data-highlight={highlight ? '' : undefined}
      width={MARK_BOX}
      height={MARK_BOX}
      viewBox={`${-H} ${-H} ${MARK_BOX} ${MARK_BOX}`}
      className={cn(
        'block overflow-visible transition-opacity duration-(--duration-fast) ease-standard',
        (dim || (fade && floor)) && 'opacity-55',
        fade && !floor && !dim && 'opacity-(--opacity-fade)',
        className,
      )}
      {...props}
    >
      {halo && (
        <rect
          x={-face - 2}
          y={-face - 2}
          width={2 * face + 4}
          height={2 * face + 4}
          className="fill-(--map-ground)"
        />
      )}
      {children}
      {highlight && (
        <path
          data-slot={`${slot}-brackets`}
          d={BRACKETS}
          fill="none"
          strokeWidth={1.2}
          className="stroke-fg"
        />
      )}
    </svg>
  );
}

type SizedMarkProps = MarkSvgProps & MarkState & { big?: boolean };

/** A put-in: an ice square with a dot — 14 px, 16 px when it is the one being talked about. */
function PutInMark({ big = false, ...props }: SizedMarkProps) {
  const r = big ? 8 : 7;
  return (
    <Mark slot="put-in-mark" kind="put-in" face={r} {...props}>
      <rect x={-r} y={-r} width={2 * r} height={2 * r} className="fill-acc" />
      <circle r={r * 0.36} className="fill-bg" />
    </Mark>
  );
}

/**
 * A parking lot: a gray square with a P cut in the ground — the admin key's lot. Gray, not ice: the
 * map's color is rationed to the water you get on at, the hazards, and selection (Review 2).
 */
function LotMark({ big = false, ...props }: SizedMarkProps) {
  const r = big ? 8 : 7;
  return (
    <Mark slot="lot-mark" kind="lot" face={r} {...props}>
      <rect x={-r} y={-r} width={2 * r} height={2 * r} className="fill-fg2" />
      <path
        d="M-2.9 -4 H0.6 A2.3 2.3 0 0 1 0.6 0.6 H-1.3 V4 H-2.9 Z M-1.3 -2.5 H0.6 A0.8 0.8 0 0 1 0.6 -0.9 H-1.3 Z"
        fillRule="evenodd"
        transform={big ? `scale(${r / 7})` : undefined}
        className="fill-bg"
      />
    </Mark>
  );
}

const [CAM_W, CAM_H, , , CAM_PATH] = faVideo.icon;
/** How wide the camera is drawn in its 16 px plate. */
const CAM_GLYPH = 9.2;

/**
 * A lake's camera: a light plate with a camera cut in it, in ink, since a camera is no warning and not
 * the water. One that's `off` is hollow. `count`: how many stand on this spot, in place of the camera.
 */
function CamMark({
  off = false,
  count = 1,
  ...props
}: MarkSvgProps & MarkState & { off?: boolean; count?: number }) {
  const ink = off ? 'fill-fg2' : 'fill-bg';
  const scale = CAM_GLYPH / CAM_W;
  return (
    <Mark
      slot="cam-mark"
      kind="cam"
      face={8}
      {...(off ? { 'data-off': '' } : {})}
      {...(count > 1 ? { 'data-count': count } : {})}
      {...props}
    >
      {off ? (
        <rect
          x={-7.4}
          y={-7.4}
          width={14.8}
          height={14.8}
          strokeWidth={1.2}
          className="fill-bg stroke-fg2"
        />
      ) : (
        <rect x={-8} y={-8} width={16} height={16} className="fill-fg" />
      )}
      {count > 1 ? (
        <text
          y={count > 9 ? 3.4 : 4}
          textAnchor="middle"
          fontSize={count > 9 ? 9.5 : 11}
          fontWeight={700}
          className={cn(ink, 'font-(family-name:--family-sans)')}
        >
          {count}
        </text>
      ) : (
        <path
          d={CAM_PATH as string}
          transform={`scale(${scale}) translate(${-CAM_W / 2} ${-CAM_H / 2})`}
          className={ink}
        />
      )}
    </Mark>
  );
}

/** A photo placed on the water: a light square with a lens ring — the mock's photo square. */
function PhotoMark({ big = false, ...props }: SizedMarkProps) {
  const r = big ? 7 : 6;
  return (
    <Mark slot="photo-mark" kind="photo" face={r} {...props}>
      <rect x={-r} y={-r} width={2 * r} height={2 * r} className="fill-fg1" />
      <circle r={r * 0.42} fill="none" strokeWidth={1.4} className="stroke-bg" />
    </Mark>
  );
}

/** Photos' numbers on one pin, as few words as say them all: "2, 3", "1–3, 5". Of many, the rest are counted. */
function photoNumbers(numbers: readonly number[]): string {
  const runs: number[][] = [];
  for (const n of [...numbers].sort((a, b) => a - b)) {
    const run = runs.at(-1);
    if (run !== undefined && n === (run.at(-1) as number) + 1) run.push(n);
    else runs.push([n]);
  }
  // Two in a row are as short with a comma, and plainer.
  const parts = runs.flatMap((run) =>
    run.length > 2 ? [{ text: `${run[0]}–${run.at(-1)}`, of: run.length }] : run.map(one),
  );
  let said = '';
  let left = numbers.length;
  for (const { text, of } of parts) {
    const longer = said === '' ? text : `${said}, ${text}`;
    const counted = `${said} +${left}`;
    // The last is written where that's no longer than counting it.
    const fits = longer.length <= MOST_NUMBERS || (of === left && longer.length <= counted.length);
    if (said !== '' && !fits) return counted;
    said = longer;
    left -= of;
  }
  return said;
}
const one = (n: number) => ({ text: `${n}`, of: 1 });
/** The longest list of numbers on a pin, in letters. */
const MOST_NUMBERS = 9;

/** How wide a pin with this on it is, px: round for a number, longer for several. */
function photoPinWide(label: string): number {
  if (label.length <= 2) return 16;
  return [...label].reduce((wide, letter) => wide + (/[\d–+]/.test(letter) ? 6.6 : 3), 9);
}

/**
 * One of a report's photos on its map: a round pin with the photo's number, so it can be told from the square
 * marks and found in the report. `stacked`: others are on the same spot under it. Several that share a pin have
 * their numbers on a longer one (`photoNumbers`).
 */
function PhotoPin({
  n,
  stacked = false,
  ...props
}: MarkSvgProps & { n: number | string; stacked?: boolean }) {
  const label = String(n);
  const wide = photoPinWide(label);
  const small = label.length === 2;
  return (
    <Mark slot="photo-pin-mark" kind="photo-pin" face={8} halo={false} {...props}>
      {stacked && (
        <circle
          data-slot="photo-pin-behind"
          cx={3.5}
          cy={-3.5}
          r={8}
          strokeWidth={2}
          className="fill-acc stroke-(--map-ground)"
        />
      )}
      {wide === 16 ? (
        <>
          <circle r={10} className="fill-(--map-ground)" />
          <circle r={8} className="fill-acc" />
        </>
      ) : (
        <>
          <rect
            x={-wide / 2 - 2}
            y={-10}
            width={wide + 4}
            height={20}
            rx={10}
            className="fill-(--map-ground)"
          />
          <rect
            data-slot="photo-pin-long"
            x={-wide / 2}
            y={-8}
            width={wide}
            height={16}
            rx={8}
            className="fill-acc"
          />
        </>
      )}
      <text
        y={small ? 3.4 : 3.8}
        textAnchor="middle"
        fontSize={small ? 9.5 : 11}
        fontWeight={700}
        className="fill-bg font-(family-name:--family-sans)"
      >
        {label}
      </text>
    </Mark>
  );
}

/**
 * Where a photo was taken, for a pin that's a little way off because something is over the spot: a dot on the very
 * spot, and a stem to the pin's middle, which is drawn over it.
 */
function PhotoStem({ at, ...props }: MarkSvgProps & { at: { x: number; y: number } }) {
  return (
    <Mark slot="photo-stem" kind="photo-stem" face={3} halo={false} {...props}>
      <line x2={at.x} y2={at.y} strokeWidth={4} className="stroke-(--map-ground)" />
      <circle r={4.5} className="fill-(--map-ground)" />
      <line x2={at.x} y2={at.y} strokeWidth={2} className="stroke-acc" />
      <circle r={3} className="fill-acc" />
    </Mark>
  );
}

const TONE_FILL: Record<HazardTone, string> = {
  danger: 'fill-bad',
  healing: 'fill-warn',
  passage: 'fill-acc',
  dicey: 'fill-warn',
};

const TONE_STROKE: Record<HazardTone, string> = {
  danger: 'stroke-bad',
  healing: 'stroke-warn',
  passage: 'stroke-acc',
  dicey: 'stroke-warn',
};

/**
 * A hazard: a 16 px square with a triangle (a suggested crossing gets two bars instead — it is a
 * route somebody reported, not a warning — and one warned about since has them broken around an
 * exclamation point, in the warning's color). `selected` — the hazard an inset card is open on — adds
 * the brackets, as `highlight` does; `dim` recedes it behind a hazard that is chosen. `count` — more
 * than one hazard stands here — is the same square with how many in it, over the edge of another. `spread` —
 * they're around here and not at this spot — swaps that edge for a dashed ring.
 */
function HazardMark({
  tone = 'danger',
  selected = false,
  highlight = false,
  count = 1,
  spread = false,
  ...props
}: MarkSvgProps &
  MarkState & { tone?: HazardTone; selected?: boolean; count?: number; spread?: boolean }) {
  const many = count > 1;
  return (
    <Mark
      slot="hazard-mark"
      kind="hazard"
      face={8}
      floor
      data-tone={tone}
      highlight={selected || highlight}
      {...(many ? { 'data-count': count } : {})}
      {...(many && spread ? { 'data-spread': '' } : {})}
      {...props}
    >
      {many && spread ? (
        <circle
          data-slot="hazard-mark-around"
          r={14}
          fill="none"
          strokeWidth={1.8}
          strokeDasharray="4 2.6"
          className={TONE_STROKE[tone]}
        />
      ) : many ? (
        <path
          data-slot="hazard-mark-behind"
          d="M-6 -8 V-11.5 H11.5 V6 H8"
          fill="none"
          strokeWidth={2}
          className={TONE_STROKE[tone]}
        />
      ) : null}
      <rect x={-8} y={-8} width={16} height={16} className={TONE_FILL[tone]} />
      {many ? (
        <text
          y={count > 9 ? 3.4 : 4.2}
          textAnchor="middle"
          fontSize={count > 9 ? 9.5 : 12}
          fontWeight={700}
          className="fill-bg font-(family-name:--family-sans)"
        >
          {Math.min(count, 99)}
        </text>
      ) : tone === 'passage' ? (
        <path d="M-4.5 -2.5 H4.5 V-1 H-4.5 Z M-4.5 1 H4.5 V2.5 H-4.5 Z" className="fill-bg" />
      ) : tone === 'dicey' ? (
        <path
          d="M-6 -2.5 H-2.6 V-1 H-6 Z M-6 1 H-2.6 V2.5 H-6 Z M2.6 -2.5 H6 V-1 H2.6 Z M2.6 1 H6 V2.5 H2.6 Z M-1.1 -5 H1.1 L0.8 1.4 H-0.8 Z M-1 2.7 H1 V4.7 H-1 Z"
          className="fill-bg"
        />
      ) : (
        <path d="M0 -4.5 L4.5 3.5 H-4.5 Z" className="fill-bg" />
      )}
    </Mark>
  );
}

// ── Places ───────────────────────────────────────────────────────────────────────────────────

/**
 * A named place on a body (a landmark of each kind), a weather sample point, or a skater's
 * proposal, in the same frame as the marks above: the boards' `v4` plates (map.js `SYM.plates`),
 * grown to a put-in's 14 px face so a landmark sits beside a put-in at one weight. Color is
 * rationed as the other marks ration it: gray for land and things on it, the dim ice for water you
 * can name (a river, a bay, a narrows), amber for a beach as the boards draw it. Nothing here is
 * red: a landmark is never a hazard.
 *
 * - **One word per kind** (Review 13 #3): a settlement is a *Town*, a waterway a *River*, an
 *   establishment a *Camp* — {@link PLACE_KEY_LABELS}, which the map key reads.
 * - **A proposal is drawn as proposed**: a dashed frame and a question mark where a landmark has a
 *   filled plate, since a skater's proposal has no kind until a moderator gives it one.
 * - **A sample point** is an outline with a dot, and goes without the halo.
 */
type PlaceMarkKind = LandmarkKind | 'sample' | 'proposal';

/** The plates' half side (11 px squares), scaled up to the kit's face. */
const PLATE = 5.5;
/** A put-in's face, half side. */
const PLACE_FACE = 7;

function Plate({ className }: { className: string }) {
  return <rect x={-PLATE} y={-PLATE} width={2 * PLATE} height={2 * PLATE} className={className} />;
}

/** Each kind's face, drawn in the plates' 11 px box centered on 0. */
const PLACE_FACES: Record<PlaceMarkKind, () => ReactNode> = {
  island: () => (
    <>
      <Plate className="fill-line2" />
      <circle
        r={2.6}
        fill="none"
        strokeWidth={1}
        strokeDasharray="1.2 1.2"
        className="stroke-fg1"
      />
    </>
  ),
  beach: () => (
    <>
      <Plate className="fill-warn" />
      <path d="M-3 2 h6 M-2 -1 h4" strokeWidth={1.3} className="stroke-bg" />
    </>
  ),
  bridge: () => (
    <>
      <Plate className="fill-fg1" />
      <path d="M-3.5 -1.5 h7 M-3.5 1.5 h7" strokeWidth={1.3} className="stroke-bg" />
    </>
  ),
  dam: () => (
    <>
      <Plate className="fill-fg1" />
      <rect x={-3.5} y={-1.5} width={7} height={3} className="fill-bg" />
    </>
  ),
  waterway: () => (
    <>
      <Plate className="fill-acc-dim" />
      <path
        d="M-3.5 0 q1.75 -2.5 3.5 0 t3.5 0"
        fill="none"
        strokeWidth={1.3}
        className="stroke-bg"
      />
    </>
  ),
  settlement: () => (
    <>
      <Plate className="fill-fg3" />
      <rect x={-2} y={-2} width={4} height={4} className="fill-bg" />
    </>
  ),
  establishment: () => (
    <>
      <Plate className="fill-fg3" />
      <path d="M0 -3 l3 5 h-6 z" className="fill-bg" />
    </>
  ),
  point: () => (
    <>
      <Plate className="fill-fg2" />
      <path d="M-3 2 l3 -4.5 l3 4.5" fill="none" strokeWidth={1.3} className="stroke-bg" />
    </>
  ),
  bay: () => (
    <>
      <Plate className="fill-acc-dim" />
      <path d="M-3.5 -2 q3.5 6 7 0" fill="none" strokeWidth={1.3} className="stroke-bg" />
    </>
  ),
  narrows: () => (
    <>
      <Plate className="fill-acc-dim" />
      <path
        d="M-2.5 -3.5 q2 3.5 0 7 M2.5 -3.5 q-2 3.5 0 7"
        fill="none"
        strokeWidth={1.2}
        className="stroke-bg"
      />
    </>
  ),
  marina: () => (
    <>
      <Plate className="fill-fg2" />
      <path d="M0 -3.5 v6 M-3 0.5 q3 4 6 0" fill="none" strokeWidth={1.2} className="stroke-bg" />
    </>
  ),
  lighthouse: () => (
    <>
      <Plate className="fill-fg2" />
      <path d="M-1.5 3.5 l0.7 -6 h1.6 l0.7 6 z" className="fill-bg" />
    </>
  ),
  other: () => (
    <>
      <Plate className="fill-fg3" />
      <circle r={1.8} className="fill-bg" />
    </>
  ),
  sample: () => (
    <>
      <rect
        x={-3.5}
        y={-3.5}
        width={7}
        height={7}
        fill="none"
        strokeWidth={1.2}
        className="stroke-fg2"
      />
      <circle r={1.2} className="fill-fg2" />
    </>
  ),
  proposal: () => (
    <>
      <rect
        x={-5}
        y={-5}
        width={10}
        height={10}
        strokeDasharray="1.6 1.2"
        className="fill-map-plate stroke-fg"
      />
      {/* The question mark, drawn — a glyph would bring its text into the key's words. */}
      <path
        data-slot="proposal-query"
        d="M-1.6 -1.3 q0 -1.9 1.6 -1.9 t1.6 1.7 q0 1.1 -1.6 1.5 v0.9"
        fill="none"
        strokeWidth={1.2}
        className="stroke-fg"
      />
      <circle cy={2.6} r={0.65} className="fill-fg" />
    </>
  ),
};

/** The map key's word for each kind — one word, a noun for what the mark *is*. */
const PLACE_KEY_LABELS: Record<PlaceMarkKind, string> = {
  island: 'Island',
  point: 'Point',
  beach: 'Beach',
  bay: 'Bay',
  narrows: 'Narrows',
  waterway: 'River',
  bridge: 'Bridge',
  marina: 'Marina',
  lighthouse: 'Lighthouse',
  dam: 'Dam',
  settlement: 'Town',
  establishment: 'Camp',
  other: 'Place',
  sample: 'Sample point',
  proposal: 'Proposal',
};

type PlaceMarkProps = MarkSvgProps & MarkState & { kind: PlaceMarkKind };

function PlaceMark({ kind, ...props }: PlaceMarkProps) {
  return (
    <Mark slot="place-mark" kind={kind} face={PLACE_FACE} halo={kind !== 'sample'} {...props}>
      <g transform={`scale(${PLACE_FACE / PLATE})`}>{PLACE_FACES[kind]()}</g>
    </Mark>
  );
}

// ── Marks that point at a place ──────────────────────────────────────────────────────────────

/**
 * The marks that point *at* a place rather than stand for a thing on it — the Inbox's embeds draw
 * them (boards 2.1 and 2.4). Drawn in the marks' own frame (a {@link MARK_BOX} box centered on the
 * point, the same `dim`, `fade`, `highlight` and `glyph` states).
 *
 * - **`ReticleMark`** — a ring, four ticks reaching out to the box's edge, and a dot: *this exact
 *   point*. `tone="bad"` is the hazard red with the red glow on its dot (a safety item's report
 *   point, the one red on an embed); `tone="fg"` is the bright ink (an asked point).
 * - **`LookalikeMark`** — a dashed amber ring and a dot: a named place that may be the one asked
 *   about. Amber because it is a question somebody answers — never a hazard.
 *
 * Both are outlines, so neither wears the ground halo the filled marks do. Pure SVG, tokens only.
 */

/** The reticle's ring radius and its ticks' reach (the boards' r 11 ring, ticks 10 → 17 px). */
const RING = 11;
const TICKS = `M-${H} 0 h7 M${H - 7} 0 h7 M0 -${H} v7 M0 ${H - 7} v7`;

/** The kit frame, outline-only: the box, the fade, the brackets; the glyph at key size. */
function TargetFrame({
  slot,
  kind,
  face,
  dim = false,
  fade = false,
  highlight = false,
  glyph = false,
  className,
  children,
  ...props
}: MarkSvgProps & MarkState & { slot: string; kind: string; face: number; children: ReactNode }) {
  if (glyph) {
    return (
      <svg
        aria-hidden="true"
        data-slot={slot}
        data-kind={kind}
        width={KEY_GLYPH}
        height={KEY_GLYPH}
        viewBox={`${-face} ${-face} ${2 * face} ${2 * face}`}
        className={cn('block shrink-0 overflow-visible', className)}
        {...props}
      >
        {children}
      </svg>
    );
  }
  return (
    <svg
      aria-hidden="true"
      data-slot={slot}
      data-kind={kind}
      data-dim={dim ? '' : undefined}
      data-fade={fade ? '' : undefined}
      data-highlight={highlight ? '' : undefined}
      width={MARK_BOX}
      height={MARK_BOX}
      viewBox={`${-H} ${-H} ${MARK_BOX} ${MARK_BOX}`}
      className={cn(
        'block overflow-visible transition-opacity duration-(--duration-fast) ease-standard',
        dim && 'opacity-55',
        fade && !dim && 'opacity-(--opacity-fade)',
        className,
      )}
      {...props}
    >
      {children}
      {highlight && (
        <path
          data-slot={`${slot}-brackets`}
          d={BRACKETS}
          fill="none"
          strokeWidth={1.2}
          className="stroke-fg"
        />
      )}
    </svg>
  );
}

type ReticleTone = 'bad' | 'fg';

const RETICLE_STROKE: Record<ReticleTone, string> = { bad: 'stroke-bad', fg: 'stroke-fg' };
const RETICLE_FILL: Record<ReticleTone, string> = { bad: 'fill-bad', fg: 'fill-fg' };

/** A point, exactly: a ring, four ticks and a dot — red for a safety item, else the bright ink. */
function ReticleMark({ tone = 'fg', ...props }: MarkSvgProps & MarkState & { tone?: ReticleTone }) {
  return (
    <TargetFrame slot="reticle-mark" kind="reticle" face={H} data-tone={tone} {...props}>
      <circle r={RING} fill="none" strokeWidth={1} className={RETICLE_STROKE[tone]} />
      <path d={TICKS} fill="none" strokeWidth={1} className={RETICLE_STROKE[tone]} />
      <circle
        r={2.4}
        className={RETICLE_FILL[tone]}
        // The safety red's dot glows (the boards' 5 px red glow); the bright ink's doesn't.
        style={tone === 'bad' ? { filter: 'drop-shadow(0 0 5px var(--bad-glow))' } : undefined}
      />
    </TargetFrame>
  );
}

/** A place that may be the one asked about: a dashed amber ring and a dot. */
function LookalikeMark(props: MarkSvgProps & MarkState) {
  return (
    <TargetFrame slot="lookalike-mark" kind="lookalike" face={8} {...props}>
      <circle r={7} fill="none" strokeWidth={1} strokeDasharray="2 2" className="stroke-warn" />
      <circle r={1.8} className="fill-warn" />
    </TargetFrame>
  );
}

export {
  CamMark,
  HazardMark,
  type HazardTone,
  KEY_GLYPH,
  LookalikeMark,
  LotMark,
  MARK_BOX,
  type MarkState,
  PhotoMark,
  PhotoPin,
  PhotoStem,
  PLACE_KEY_LABELS,
  PlaceMark,
  type PlaceMarkKind,
  type PlaceMarkProps,
  PutInMark,
  photoNumbers,
  photoPinWide,
  ReticleMark,
  type ReticleTone,
};
