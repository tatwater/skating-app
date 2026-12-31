import {
  ACCIDENT_QUESTIONS,
  accidentPinType,
  HAZARD_DEFAULT_RADIUS_M,
  HAZARD_OFF_WATER_WORDS,
  hazardDraftToFeatureCollection,
  type LatLng,
  lakePlaceLine,
  type SheetReport,
  spotOnWater,
} from '@skating/core';
import type * as maplibregl from 'maplibre-gl';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/kit/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/kit/dialog';
import { forgetRefusedSpot, sayRefusedSpot } from '@/components/skater/refusedSpot';
import { INK_PRIMARY } from '@/components/skater/styles';
import { spotOf } from '@/lib/accidentSpot';
import { ACCIDENT_WEB_WORDS } from '@/lib/accidentWords';
import { cn } from '@/lib/utils';
import type { ConsoleMode } from './ConsoleMode';
import { HazardSheetChrome } from './HazardSheetFrame';
import { HEAD_ROOM_PX } from './InstrumentHead';
import { InstrumentMap } from './InstrumentMap';
import { InstrumentOverlay } from './InstrumentOverlay';
import { type InstrumentInput, instrumentHazards } from './instrumentFeatures';
import { holdInstrument } from './instrumentLease';
import { PlacingFrame } from './PlacingFrame';
import { SHEET_CLIP } from './sheetFrame';
import { useSheetLayer } from './sheetLayers';
import { useSheetPhone } from './sheetLayout';
import { useBayBehind } from './useBayBehind';
import type { SheetBody } from './useSheetBody';
import { accidentWithoutMap } from './withoutMap';

/**
 * *Where was it?* (D503): the lake alone, in the frame *Report a hazard* stacks inside the report,
 * and one thing to do — tap the spot. No type, no size, no photos and no note: the pin's type comes
 * from the story, and nobody should have to fill in a hazard form about a bad day. A second tap
 * moves it. The report is unchanged behind it.
 *
 * On a phone it is the placing frame every other spot goes through, so there a tap is taken back by
 * Cancel and kept by *Done*.
 */
export function AccidentSpotFrame(props: AccidentSpotProps) {
  const phone = useSheetPhone();
  return phone ? <AccidentSpotPhone {...props} /> : <AccidentSpotSheet {...props} />;
}

interface AccidentSpotProps {
  report: SheetReport;
  body: SheetBody | null;
  /** The report sheet's element: this opens inside it, over its header. */
  container: HTMLElement | null;
  onPlace: (coord: LatLng) => void;
  onClose: () => void;
}

/** The pin as it would file, drawn at a spot. */
function pinDraft(report: SheetReport, coord: LatLng, body: SheetBody | null) {
  const type = accidentPinType(report.sheet.scalars.accident);
  return hazardDraftToFeatureCollection(
    { geometryKind: 'point_radius', coord, radiusMeters: HAZARD_DEFAULT_RADIUS_M[type] },
    type,
    body?.polygon,
  );
}

/** The pin is a hazard, so it stands on the lake (D508): a tap off it says so and changes nothing. */
function useSpotOnLake(report: SheetReport, body: SheetBody | null) {
  const radius = HAZARD_DEFAULT_RADIUS_M[accidentPinType(report.sheet.scalars.accident)];
  const outline = body?.polygon ?? null;
  return useCallback(
    (coord: LatLng) => {
      const at = outline === null ? coord : spotOnWater(coord, radius, outline);
      if (at === null) sayRefusedSpot(HAZARD_OFF_WATER_WORDS);
      else forgetRefusedSpot();
      return at;
    },
    [radius, outline],
  );
}

const SPOT_WORDS = {
  question: ACCIDENT_QUESTIONS.where,
  hint: ACCIDENT_QUESTIONS.whereHint,
  picked: ACCIDENT_QUESTIONS.spotPicked,
};

function AccidentSpotPhone({ report, body, container, onPlace, onClose }: AccidentSpotProps) {
  // The spot as it was on opening: the frame holds the new one until Done.
  const [placed] = useState(() => spotOf(report));
  const spotFor = useSpotOnLake(report, body);
  const mode = useMemo<ConsoleMode>(
    () => ({
      kind: 'place',
      // Not a photo's: the frame draws the pin instead of a photo's mark.
      photoId: 'accident-spot',
      reportId: report.id,
      onPlace,
      ...(placed !== undefined ? { placed: { coord: placed.coord } } : {}),
    }),
    [report.id, onPlace, placed],
  );
  return (
    <PlacingFrame
      mode={mode}
      report={report}
      container={container}
      onClose={onClose}
      words={{ ...SPOT_WORDS, without: accidentWithoutMap(placed !== undefined) }}
      draftOf={(coord) => pinDraft(report, coord, body)}
      spotFor={spotFor}
    />
  );
}

function AccidentSpotSheet({ report, body, container, onPlace, onClose }: AccidentSpotProps) {
  const [glMap, setGlMap] = useState<maplibregl.Map | null>(null);
  // This map replaces the report's while it's open: one GL context more at most.
  useEffect(() => holdInstrument(), []);
  useSheetLayer(onClose);
  const spot = spotOf(report);
  const spotFor = useSpotOnLake(report, body);
  const bay = useBayBehind(body);
  const input: InstrumentInput = useMemo(
    () => ({
      polygon: body?.polygon ?? null,
      ...(bay !== undefined ? { frame: bay } : {}),
      chosen: spot === undefined ? [] : [spot.coord],
      pins: [...(body?.putIns ?? []), ...(body?.parking ?? [])],
      hazards: instrumentHazards(body?.hazards),
      photos: [],
      ...(body?.hazardShapes ? { hazardShapes: body.hazardShapes } : {}),
      ...(body?.places ? { places: body.places } : {}),
    }),
    [body, bay, spot],
  );
  const draft = useMemo(
    () => (spot === undefined ? null : pinDraft(report, spot.coord, body)),
    [spot, report, body],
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
        className={cn(SHEET_CLIP, 'top-3.5 right-4.5 bottom-3.5 left-4.5 bg-bg')}
      >
        <DialogTitle className="sr-only">{ACCIDENT_QUESTIONS.where}</DialogTitle>
        <HazardSheetChrome
          name={name}
          {...(body?.place !== undefined ? { place: lakePlaceLine(body.place) } : {})}
          title={ACCIDENT_QUESTIONS.where}
          asideLabel="The spot"
          placing
          onClose={onClose}
          map={
            <InstrumentMap
              input={input}
              onPick={(coord) => {
                const at = spotFor(coord);
                if (at !== null) onPlace(at);
              }}
              onMap={setGlMap}
              aim
              headRoom={HEAD_ROOM_PX}
              label={`${name}: where someone went through`}
              without={accidentWithoutMap(spot !== undefined)}
              className="absolute inset-0 cursor-crosshair"
            >
              <InstrumentOverlay
                map={glMap}
                mode={null}
                silhouette={null}
                marks={input}
                headRoom={HEAD_ROOM_PX}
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
          {placed ? ACCIDENT_QUESTIONS.spotPicked : ''}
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
