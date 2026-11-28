import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import type { DepthSource, LatLng } from '@skating/core';
import { useNavigate } from '@tanstack/react-router';
import { useMutation } from 'convex/react';
import { useMemo } from 'react';
import {
  isFailed,
  type Loadable,
  read,
  readState,
  useConsoleReadSet,
} from '@/components/admin/reads/consoleReads';
import { Button } from '@/components/kit/button';
import { useRole } from '@/lib/useRole';
import { PICK_WHAT, RECEIPTS } from '../../consoleWords';
import type { BodyTabProps, BodyTabRegistration } from '../../frame/tabRegistry';
import { LANDED, type PickOutcome, useLatestPick } from '../latestPick';
import { useTabAction } from '../useTabAction';
import { useSampleTask } from './useSampleTask';
import { WaterView } from './WaterView';
import {
  type DepthChoicesRead,
  sourceWords,
  type WaterData,
  waterFrom,
  waterMapScene,
} from './waterModel';

/**
 * The Water tab's reads and its data: the body's record (`waterBodies.get` — depth and its sources,
 * the interior point, any hand-set sample points, the box) and whether contours were drawn for it
 * (`bodyConsole.consoleExtras`), memoized on the reads so the map's `useData` keeps its identity
 * until one changes. The record failing is the tab's failure; the bathymetry state says so in place.
 */
export function useWaterRead(bodyId: string): {
  data: Loadable<WaterData>;
  /** The body's outline, once read: what a grid of sample points is suggested over. */
  outline: GeoJSON.Polygon | GeoJSON.MultiPolygon | null;
  retry: () => void;
  pending: boolean;
} {
  const waterBodyId = bodyId as Id<'waterBodies'>;
  const { reads, retry, pending } = useConsoleReadSet({
    body: read(api.waterBodies.get, { waterBodyId }),
    extras: read(api.bodyConsole.consoleExtras, { waterBodyId }),
    choices: read(api.bodyConsole.depthChoices, { waterBodyId }),
  });
  const { body: got, extras, choices } = reads;
  const body = isFailed(got) ? got : got?.available ? got.body : undefined;
  const data = useMemo<Loadable<WaterData>>(
    () =>
      body === undefined || isFailed(body)
        ? body
        : // Every source's offer, once the loader keeps them (`depthCandidates`); a body whose
          // candidates were never stored is not recorded — a read on its way or failed is said so.
          waterFrom(
            body,
            extras,
            readState(choices as Loadable<DepthChoicesRead>, (c) => !c.recorded),
          ),
    [body, extras, choices],
  );
  const outline =
    body === undefined || isFailed(body)
      ? null
      : ((body as { polygon?: GeoJSON.Polygon | GeoJSON.MultiPolygon }).polygon ?? null);
  return { data, outline, retry, pending };
}

/** The drawing's data: the tab's, once the record is read. */
export function useWaterData(bodyId: string): WaterData | undefined {
  const { data } = useWaterRead(bodyId);
  return isFailed(data) ? undefined : data;
}

/**
 * Body › Water, wired: the record and the bathymetry state. For a viewer with `body.water`, a
 * depth's source is chosen (`chooseDepthSource`), and the weather sample points are suggested as a
 * grid, previewed on the map, saved or cleared (`useSampleTask`, B01-6b). Filing a survey waits on
 * its server write, drawn where the board draws it and saying *Not available yet*. The other
 * sources' depths aren't stored (the loader keeps each measurement's winner) and what was searched
 * for contours isn't recorded: each says *Not recorded yet*. A viewer who reads Machinery gets
 * *Enrichment* beside Bathymetry, to the loaders' runs (Machinery › Enrichment).
 */
export function WaterTab({ bodyId, lit = null }: BodyTabProps) {
  const { data, outline, retry, pending } = useWaterRead(bodyId);
  const { can } = useRole();
  const navigate = useNavigate();
  const canEdit = can('body.water');
  const choose = useMutation(api.waterBodies.chooseDepthSource);
  const { attempt, words } = useTabAction(bodyId);
  const state = data !== undefined && !isFailed(data) ? data.state : null;
  const depth = data !== undefined && !isFailed(data) ? data.depth : null;
  // **The latest press wins** (`useLatestPick`): each measure's source shows the latest one chosen
  // at once, choices are sent one at a time in press order (one waiting behind the write out is
  // replaced by a newer one), and the server's answer is drawn again once every choice has been
  // answered — a second choice is never compared with a stale record and dropped.
  const choose1 = (measure: 'mean' | 'max') => ({
    send: async (source: DepthSource | null): Promise<PickOutcome> =>
      source === null
        ? LANDED
        : attempt(
            () => choose({ waterBodyId: bodyId as Id<'waterBodies'>, measure, source }),
            {
              title: RECEIPTS.depthFrom(measure, sourceWords(source, state).name),
              target: { targetType: 'waterbody', targetId: bodyId },
            },
            PICK_WHAT[measure],
          ),
    words: words(PICK_WHAT[measure]),
  });
  const mean = useLatestPick<DepthSource | null>(
    `water-depth-mean:${bodyId}`,
    depth?.meanFrom ?? null,
    choose1('mean'),
  );
  const max = useLatestPick<DepthSource | null>(
    `water-depth-max:${bodyId}`,
    depth?.maxFrom ?? null,
    choose1('max'),
  );
  const samples = useSampleTask({
    bodyId,
    outline,
    stored: data !== undefined && !isFailed(data) ? (data.sampling.points ?? NONE) : NONE,
    box: data !== undefined && !isFailed(data) ? data.box : null,
  });
  const shown =
    data === undefined || isFailed(data) || depth === null
      ? data
      : { ...data, depth: { ...depth, meanFrom: mean.shown, maxFrom: max.shown } };
  return (
    <WaterView
      data={shown}
      onRetry={retry}
      retryPending={pending}
      lit={lit}
      canChooseDepth={canEdit}
      canFileSurvey={canEdit}
      sampleTask={samples.task}
      {...(can('machinery.read') && {
        enrichmentLink: (
          <Button
            variant="link"
            size="xs"
            onClick={() => void navigate({ to: '/admin/machinery/enrichment' })}
          >
            Enrichment
          </Button>
        ),
      })}
      {...(canEdit
        ? {
            ...(samples.start !== undefined ? { onSuggestPoints: samples.start } : {}),
            onClearPoints: samples.clear,
            // `chooseDepthSource`: the measure follows this source (a depth is the basin's; it says
            // nothing about ice). The server refuses a source with no value or a mean deeper than
            // the max, said in a toast in its words.
            onChooseDepth: (measure: 'mean' | 'max', source: DepthSource) =>
              (measure === 'mean' ? mean : max).press(source),
          }
        : {})}
    />
  );
}

const NONE: readonly LatLng[] = [];

/** The Water tab's registration in the frame's registry. */
export const WATER_TAB: BodyTabRegistration<WaterData> = {
  Wiring: WaterTab,
  map: { useData: useWaterData, describe: waterMapScene },
};
