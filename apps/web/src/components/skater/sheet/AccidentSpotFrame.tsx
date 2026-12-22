import {
  ACCIDENT_QUESTIONS,
  accidentPinType,
  HAZARD_DEFAULT_RADIUS_M,
  hazardDraftToFeatureCollection,
  isPassageMarker,
  type LatLng,
  type SheetReport,
} from '@skating/core';
import type * as maplibregl from 'maplibre-gl';
import { useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/kit/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/kit/dialog';
import { INK_PRIMARY } from '@/components/skater/styles';
import { spotOf } from '@/lib/accidentSpot';
import { ACCIDENT_WEB_WORDS } from '@/lib/accidentWords';
import { HazardSheetChrome } from './HazardSheetFrame';
import { InstrumentMap } from './InstrumentMap';
import { InstrumentOverlay } from './InstrumentOverlay';
import type { InstrumentInput } from './instrumentFeatures';
import { holdInstrument } from './instrumentLease';
import type { SheetBody } from './useSheetBody';

/**
 * *Where was it?* (D501): the lake alone, in the frame *Report a hazard* stacks inside the report,
 * and one thing to do — tap the spot. No type, no size, no photos and no note: the pin's type comes
 * from the story, and nobody should have to fill in a hazard form about a bad day. A second tap
 * moves it. The report is unchanged behind it, on a phone too, where the sheet has no map of its own.
 */
export function AccidentSpotFrame({
  report,
  body,
  container,
  onPlace,
  onClose,
}: {
  report: SheetReport;
  body: SheetBody | null;
  /** The report sheet's element: this opens inside it, over its header. */
  container: HTMLElement | null;
  onPlace: (coord: LatLng) => void;
  onClose: () => void;
}) {
  const [glMap, setGlMap] = useState<maplibregl.Map | null>(null);
  // This map replaces the report's while it's open: one GL context more at most.
  useEffect(() => holdInstrument(), []);
  const spot = spotOf(report);
  const type = accidentPinType(report.sheet.scalars.accident);
  const input: InstrumentInput = useMemo(
    () => ({
      polygon: body?.polygon ?? null,
      pins: [...(body?.putIns ?? []), ...(body?.parking ?? [])],
      hazards: (body?.hazards ?? []).map((h) => ({
        id: h.id,
        bbox: h.bbox,
        passage: isPassageMarker(h.type),
        ...(h.healing ? { healing: true } : {}),
      })),
      photos: [],
    }),
    [body],
  );
  const draft = useMemo(
    () =>
      spot === undefined
        ? null
        : hazardDraftToFeatureCollection(
            {
              geometryKind: 'point_radius',
              coord: spot.coord,
              radiusMeters: HAZARD_DEFAULT_RADIUS_M[type],
            },
            type,
          ),
    [spot, type],
  );
  const name = body?.name ?? report.bodyName ?? '';
  return (
    <Dialog
      open
      disablePointerDismissal
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        size="viewer"
        {...(container ? { container } : {})}
        data-slot="accident-spot"
        className="top-3.5 right-4.5 bottom-3.5 left-4.5 overflow-hidden bg-bg max-md:inset-0"
      >
        <DialogTitle className="sr-only">{ACCIDENT_QUESTIONS.where}</DialogTitle>
        <HazardSheetChrome
          name={name}
          title={ACCIDENT_QUESTIONS.where}
          asideLabel="The spot"
          placing
          onClose={onClose}
          map={
            <InstrumentMap
              input={input}
              onPick={onPlace}
              onMap={setGlMap}
              label={`${name}: where someone went through`}
              className="absolute inset-0 cursor-crosshair"
            >
              <InstrumentOverlay
                map={glMap}
                mode={null}
                silhouette={null}
                marks={input}
                draft={draft}
              />
            </InstrumentMap>
          }
        >
          <AccidentSpotAside placed={spot !== undefined} onDone={onClose} />
        </HazardSheetChrome>
      </DialogContent>
    </Dialog>
  );
}

/** The pane beside the map: what to do, whether it's done, and the way back to the report. */
export function AccidentSpotAside({ placed, onDone }: { placed: boolean; onDone: () => void }) {
  return (
    <div className="flex flex-col gap-(--space-4) pb-(--space-4)">
      <div className="flex flex-col gap-(--space-1_5)">
        <h3 className="m-0 text-row font-semibold text-fg">{ACCIDENT_QUESTIONS.where}</h3>
        <p className="m-0 text-row leading-body text-fg1">{ACCIDENT_QUESTIONS.whereHint}</p>
        <p role="status" className="m-0 min-h-[1lh] text-assist leading-body text-fg2">
          {placed ? ACCIDENT_WEB_WORDS.spotPicked : ''}
        </p>
      </div>
      <Button
        variant="primary"
        data-attr="accident-spot-done"
        className={`self-start ${INK_PRIMARY}`}
        disabled={!placed}
        onClick={onDone}
      >
        {ACCIDENT_WEB_WORDS.spotDone}
      </Button>
    </div>
  );
}
