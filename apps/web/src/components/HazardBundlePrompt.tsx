import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import {
  type BBox,
  type HazardShape,
  type HazardTold,
  type HazardType,
  hazardDetailLine,
  hazardTags,
  hazardTypeLabel,
  type PlaceNamesNear,
  tellHazardsApart,
} from '@skating/core';
import { useQuery } from 'convex/react';
import { useEffect } from 'react';
import { useSheet } from '@/lib/sheetStore';
import { useUnits } from '@/lib/units';
import { Badge } from './kit/badge';
import { hazardWhen } from './skater/panels/panelTime';
import { MapButton } from './skater/sheet/MapButton';
import { Checkbox } from './ui/checkbox';
import { Label } from './ui/label';

/**
 * The D55 auto-bundle prompt: offer the author's own on-ice hazards into the report they're writing.
 *
 * A hazard flagged from the ice is a standalone row; when the same skater writes their report for
 * that lake and skate window, re-entering it would be busywork. So we offer to attach them —
 * **pre-checked and itemized, never silently**. Attaching changes how the observation is attributed
 * and how it presents in the feed, so it stays a visible choice.
 */
export interface BundleCandidate {
  _id: string;
  type: HazardType;
  firstReportedAt: number;
  createdAt: number;
  /** Where it is and what was drawn: what tells it from another of its kind. */
  subAreaName?: string;
  bbox?: BBox;
  geometryKind?: HazardShape['geometryKind'];
  geometry?: HazardShape['geometry'];
  clippedFootprint?: unknown;
  radiusMeters?: number;
  /** What's been said of it since: a crossing it was called dicey on is dicey here too. */
  healingState?: 'none' | 'healing_unsafe' | 'disputed';
  provisional?: boolean;
}

export function HazardBundlePromptView({
  candidates,
  selectedIds,
  onToggle,
  place,
  told: lake,
  onLook,
}: {
  candidates: readonly BundleCandidate[];
  selectedIds: readonly string[];
  onToggle: (hazardId: string, checked: boolean) => void;
  /** The lake's named places, to say where each is by. */
  place?: PlaceNamesNear | null;
  /** What each is called among all of the lake's hazards, as the rest of the sheet calls it. */
  told?: ReadonlyMap<string, HazardTold>;
  /** Show which one it is, on the map. */
  onLook?: (hazardId: string, label: string) => void;
}) {
  const units = useUnits();
  if (candidates.length === 0) return null;
  const now = Date.now();
  const among = tellHazardsApart(
    candidates.map((c) => ({
      ...c,
      id: c._id,
      ...(c.geometry ? { shape: c as HazardShape } : {}),
    })),
    place ?? undefined,
    units,
  );

  const told = (id: string) => lake?.get(id) ?? among.get(id);

  return (
    <fieldset className="space-y-2 rounded-md border border-border p-3">
      <legend className="px-1 font-medium text-sm">
        You flagged {candidates.length} hazard{candidates.length === 1 ? '' : 's'} here
      </legend>
      <p className="text-foreground-muted text-xs">
        Include them in this report? They stay on the map either way.
      </p>
      {candidates.map((candidate) => (
        <div key={candidate._id} className="flex items-start gap-2">
          <Checkbox
            id={`bundle-${candidate._id}`}
            checked={selectedIds.includes(candidate._id)}
            onCheckedChange={(checked) => onToggle(candidate._id, checked === true)}
          />
          <Label htmlFor={`bundle-${candidate._id}`} className="font-normal text-sm">
            <span className="flex min-w-0 flex-col">
              <span>
                {hazardTypeLabel(candidate.type)}
                {hazardTags(candidate).map((tag) => (
                  <Badge key={tag} variant="outline" className="ml-(--space-1_5)">
                    {tag}
                  </Badge>
                ))}
              </span>
              <span className="text-foreground-muted text-xs">
                {hazardDetailLine(told(candidate._id), hazardWhen(candidate, now))}
              </span>
            </span>
          </Label>
          {onLook ? (
            <MapButton
              size="xs"
              className="ml-auto shrink-0 self-auto"
              data-attr="own-hazard-on-map"
              aria-label={`See on map: ${told(candidate._id)?.called}`}
              onClick={() => onLook(candidate._id, hazardTypeLabel(candidate.type))}
            >
              See on map
            </MapButton>
          ) : null}
        </div>
      ))}
    </fieldset>
  );
}

/** Container: looks up the author's unattached hazards for this body + skate window. */
export function HazardBundlePrompt({
  waterBodyId,
  skateEndTime,
  skateStartTime,
  selectedIds,
  onToggle,
  onCandidates,
  place,
  told,
  onLook,
}: {
  waterBodyId: string;
  skateEndTime: number;
  skateStartTime?: number;
  selectedIds: readonly string[];
  onToggle: (hazardId: string, checked: boolean) => void;
  /** Reports the candidate set upward so the form can pre-check them (D55: pre-checked, opt-out). */
  onCandidates: (hazardIds: string[]) => void;
  place?: PlaceNamesNear | null;
  told?: ReadonlyMap<string, HazardTold>;
  onLook?: (hazardId: string, label: string) => void;
}) {
  const offered = useQuery(
    api.hazards.listBundleCandidates,
    Number.isFinite(skateEndTime) && skateEndTime > 0
      ? {
          waterBodyId: waterBodyId as Id<'waterBodies'>,
          skateEndTime,
          ...(skateStartTime !== undefined ? { skateStartTime } : {}),
        }
      : 'skip',
  );

  // One drawn from this Post already rides on it (`hazardIds`), dated inside its own window: asked
  // about here too, it would be counted twice, and unchecking it would change nothing.
  const carried = useSheet()?.reports.flatMap((r) => r.sheet.scalars.hazardIds) ?? [];
  const candidates = (offered ?? []).filter((c) => !carried.includes(c._id));

  const candidateKey = candidates.map((c) => c._id).join(',');
  // `candidateKey` is the stable content signature of the candidate set, so this only re-runs when
  // the actual hazards change — not on every query object identity.
  useEffect(() => {
    onCandidates(candidateKey ? candidateKey.split(',') : []);
  }, [candidateKey, onCandidates]);

  return (
    <HazardBundlePromptView
      candidates={candidates as readonly BundleCandidate[]}
      selectedIds={selectedIds}
      onToggle={onToggle}
      {...(place !== undefined ? { place } : {})}
      {...(told !== undefined ? { told } : {})}
      {...(onLook !== undefined ? { onLook } : {})}
    />
  );
}
