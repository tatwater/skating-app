import {
  COMPASS_SECTORS,
  describeWhere,
  landmarksForSheet,
  MAX_LANDMARK_NAME_LENGTH,
  offeredSectors,
  pressLandmarkChip,
  type Sector,
  searchLandmarks,
  WHERE_EXTENTS,
  type Where,
  type WhereExtent,
} from '@skating/core';
import { useMemo, useState } from 'react';
import { Input } from '@/components/kit/input';
import { SheetChip } from './SheetChip';
import { SheetHint, SubLabel } from './SheetPanel';
import type { SheetBody } from './useSheetBody';

/** The whole lake is spelled by absence (D193); the row offers the qualifiers, most to least. */
const EXTENTS = WHERE_EXTENTS.filter((e): e is Exclude<WhereExtent, 'whole'> => e !== 'whole');
const EXTENT_LABELS: Record<Exclude<WhereExtent, 'whole'>, string> = {
  mostly: 'Mostly',
  large_areas: 'Large areas',
  patches: 'In patches',
};

export const SECTOR_LABELS: Record<Sector, string> = {
  N: 'North end',
  NE: 'Northeast',
  E: 'East side',
  SE: 'Southeast',
  S: 'South end',
  SW: 'Southwest',
  W: 'West side',
  NW: 'Northwest',
  middle: 'Middle',
  near_shore: 'Near shore',
  head: 'Back of the bay',
  mouth: 'Mouth of the bay',
};

const LAKE_SECTORS: readonly Sector[] = [...COMPASS_SECTORS, 'middle', 'near_shore'];

/** The parts of a lake its shape gives a meaning to; all of them until the outline is known. */
export function partsToOffer(body: Pick<SheetBody, 'silhouette'> | null): readonly Sector[] {
  return body?.silhouette ? offeredSectors(body.silhouette) : LAKE_SECTORS;
}

/** A coarse click's radius (D193 / A05b): "about here", not a survey. */
export const POINT_RADIUS_M = 75;

/** Compose a patch onto a `where`, dropping the keys it clears; `undefined` when nothing is left. */
export function patchWhere(where: Where | undefined, patch: Partial<Where>): Where | undefined {
  const next: Where = { ...where, ...patch };
  for (const key of Object.keys(next) as (keyof Where)[]) {
    if (next[key] === undefined) delete next[key];
  }
  return Object.keys(next).length === 0 ? undefined : next;
}

/**
 * A part of the lake asked for by name. It takes the place of a tapped spot, one that took a nearby
 * landmark's name among them; only a landmark asked for by name itself stays beside it.
 */
export function patchPart(where: Where | undefined, sector: Sector | undefined): Where | undefined {
  const spot = where?.point !== undefined && where.point.byName !== true;
  return patchWhere(where, {
    sector,
    ...(spot && sector !== undefined ? { point: undefined } : {}),
  });
}

/**
 * The *where* affordance (A10 / D193) under a selected chip: how much of the lake, which bay,
 * which end, a named landmark (D202), or a point clicked on the silhouette — named for the landmark
 * it lands near, or by the skater, which proposes the name. Composes — "patches, north end of Malletts
 * Bay" is an extent, a bay and a sector at once. The chips choose; the lake shows.
 *
 * The lake that shows is never drawn here: beside the sheet it is the instrument, put into where-mode
 * by the question block around this picker (`WhereCards`), and on a phone it opens over the sheet when
 * asked for (`onOpenMap`).
 * Nothing here is required: a chip with no `where` is the whole lake, spelled by absence (D193).
 */
export function WherePicker({
  where,
  body,
  onChange,
  placing = false,
  onPlacing,
  onOpenMap,
}: {
  /** Absent is the whole lake, spelled by absence (D193) — never a required prop. */
  where?: Where;
  body: SheetBody | null;
  onChange: (where: Where | undefined) => void;
  /** *A point* was asked for: the instrument beside the sheet takes the next click. */
  placing?: boolean;
  onPlacing?: (placing: boolean) => void;
  /** A phone: open the lake to put a point on it, or to see and move the one there. */
  onOpenMap?: () => void;
}) {
  /** The search over the landmarks past the chips — open once asked for. */
  const [finding, setFinding] = useState<string | null>(null);
  const set = (patch: Partial<Where>) => onChange(patchWhere(where, patch));
  const bayNames = Object.fromEntries((body?.bays ?? []).map((b) => [b.id, b.name]));
  const inBay = where?.subAreaId !== undefined;
  const offered = useMemo(() => partsToOffer(body), [body]);
  const sectors: readonly Sector[] = inBay
    ? [...COMPASS_SECTORS, 'middle', 'near_shore', 'head', 'mouth']
    : // One this lake wouldn't be offered stays while it's the answer: a draft may say it.
      LAKE_SECTORS.filter((s) => offered.includes(s) || s === where?.sector);
  const words = where ? describeWhere(where, bayNames) : '';
  // The body's landmarks (D202): the most prominent as chips, scoped to the chosen bay; the rest
  // behind a search. A landmark is a point with its name — choosing one is choosing that point.
  const landmarks = body?.landmarks ?? [];
  const { chips: landmarkChips, more } = landmarksForSheet(landmarks, {
    ...(where?.subAreaId !== undefined ? { subAreaId: where.subAreaId } : {}),
  });
  const found = finding ? searchLandmarks(landmarks, finding) : [];
  const chosenLandmark = where?.point?.landmarkId;
  const pickLandmark = (l: (typeof landmarks)[number]) =>
    set({ point: pressLandmarkChip(where?.point, l, POINT_RADIUS_M) });
  // A tapped point no landmark answers to may be named — and the name goes to the moderators as a
  // proposal when the report posts (`name_landmark`).
  const unnamedTap = where?.point !== undefined && where.point.landmarkId === undefined;

  return (
    <fieldset
      aria-label="Where on the lake"
      className="m-0 flex min-w-0 flex-col gap-(--space-2) border-0 p-0"
    >
      <SubLabel>How much of it</SubLabel>
      <div className="flex flex-wrap gap-(--space-1_5)">
        {EXTENTS.map((extent) => (
          <SheetChip
            key={extent}
            compact
            label={EXTENT_LABELS[extent]}
            {...(where?.extent === extent ? { tier: 'solid' as const } : {})}
            onClick={() => set({ extent: where?.extent === extent ? undefined : extent })}
          />
        ))}
      </div>
      {(body?.bays ?? []).length > 0 ? (
        <>
          <SubLabel>Which bay</SubLabel>
          <div className="flex flex-wrap gap-(--space-1_5)">
            {(body?.bays ?? []).map((bay) => (
              <SheetChip
                key={bay.id}
                compact
                label={bay.name}
                {...(where?.subAreaId === bay.id ? { tier: 'solid' as const } : {})}
                onClick={() =>
                  set({
                    subAreaId: where?.subAreaId === bay.id ? undefined : bay.id,
                    // Head and mouth are the bay's words; they go when the bay does.
                    sector:
                      where?.subAreaId === bay.id &&
                      (where.sector === 'head' || where.sector === 'mouth')
                        ? undefined
                        : where?.sector,
                  })
                }
              />
            ))}
          </div>
        </>
      ) : null}
      <SubLabel>Which part</SubLabel>
      <div className="flex flex-wrap gap-(--space-1_5)">
        {sectors.map((sector) => (
          <SheetChip
            key={sector}
            compact
            label={SECTOR_LABELS[sector]}
            {...(where?.sector === sector ? { tier: 'solid' as const } : {})}
            onClick={() =>
              onChange(patchPart(where, where?.sector === sector ? undefined : sector))
            }
          />
        ))}
      </div>
      <SubLabel>Landmarks</SubLabel>
      <div className="flex flex-wrap gap-(--space-1_5)">
        {[
          ...landmarkChips,
          ...found.filter((f) => !landmarkChips.some((c) => c._id === f._id)),
        ].map((l) => (
          <SheetChip
            key={l._id}
            compact
            label={l.name}
            {...(chosenLandmark === l._id ? { tier: 'solid' as const } : {})}
            onClick={() => pickLandmark(l)}
          />
        ))}
        {more > 0 && finding === null ? (
          <SheetChip compact label={`${more} more places…`} onClick={() => setFinding('')} />
        ) : null}
        <SheetChip
          compact
          label={
            where?.point && !chosenLandmark
              ? 'Point placed'
              : placing
                ? 'Click the water…'
                : 'A point on the lake'
          }
          {...((where?.point && !chosenLandmark) || placing ? { tier: 'solid' as const } : {})}
          onClick={() => {
            // The map has its own Clear, so there this chip never drops a point by itself.
            if (onOpenMap !== undefined) onOpenMap();
            else if (where?.point && !chosenLandmark) set({ point: undefined });
            else onPlacing?.(!placing);
          }}
        />
      </div>
      {finding !== null ? (
        <Input
          autoFocus
          aria-label="Find a place on the lake"
          placeholder="Find a landmark — an island, a point, a beach"
          value={finding}
          onChange={(e) => setFinding(e.target.value)}
        />
      ) : null}
      {where?.point?.landmarkId !== undefined ? (
        <div className="flex flex-wrap gap-(--space-1_5)">
          {/* A tap near a landmark takes its name; the skater may mean some other spot by it. */}
          <SheetChip
            compact
            label={`Not ${where.point.name ?? 'that place'} — name this spot`}
            onClick={() => {
              const point = where?.point;
              if (point) set({ point: { coord: point.coord, radiusMeters: point.radiusMeters } });
            }}
          />
        </div>
      ) : null}
      {unnamedTap ? (
        <div className="flex flex-col gap-(--space-1)">
          <Input
            aria-label="Name this spot"
            placeholder="Name this spot (optional) — e.g. Bird Poop Rock"
            maxLength={MAX_LANDMARK_NAME_LENGTH}
            value={where?.point?.name ?? ''}
            onChange={(e) => {
              const point = where?.point;
              if (!point) return;
              const name = e.target.value;
              set({
                point: {
                  coord: point.coord,
                  radiusMeters: point.radiusMeters,
                  ...(name ? { name } : {}),
                },
              });
            }}
          />
          {where?.point?.name?.trim() ? (
            <SheetHint>
              We’ll suggest “{where.point.name.trim()}” to the moderators as a place on this lake.
            </SheetHint>
          ) : null}
        </div>
      ) : null}
      {words ? (
        <p className="m-0 text-assist leading-body text-fg1">
          {words[0]?.toUpperCase()}
          {words.slice(1)}
        </p>
      ) : null}
    </fieldset>
  );
}
