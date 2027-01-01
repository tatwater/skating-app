import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { Link, useNavigate, useRouterState } from '@tanstack/react-router';
import { useMutation } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { useEffect, useMemo, useRef, useState } from 'react';

import { SkeletonBlock } from '@/components/kit/skeleton';
import { useTheme } from '@/components/theme-provider';
import { routerTarget } from '@/lib/routerTarget';
import { useRole } from '@/lib/useRole';
import { laneCountsFrom } from '../../bodies/bodiesReads';
import { BODY_LANES } from '../../bodies/bodyLanes';
import { taskLinkTarget, useLibraryCounts } from '../../corpus/CorpusTaskRoute';
import { embedOutline } from '../../corpus/map/headMapScene';
import { useCorpusSidebar } from '../../corpus/useCorpusSidebar';
import { InspectorProvider } from '../../inspector/inspectorContext';
import { isFailed, type Loadable, loaded, read, useConsoleReadSet } from '../../reads/consoleReads';
import { ReadNote } from '../../reads/ReadNote';
import { said } from '../../said';
import { useMinuteNow } from '../../shell/presence';
import { useUndo } from '../../shell/undo';
import type { StaffCam } from '../camTypes';
import { useCheckNow } from '../checkNow';
import { CamPlaceMap } from './CamPlaceMap';
import { PlacingPage, PlacingView, type PlacingViewProps } from './PlacingView';
import type { LakeOutline } from './placeFrame';
import { nextWaiting, type PlacementWrite, placementOf, previousOf, withNew } from './placing';
import { CAMERA_PLACES_LANE, type PlacingQuery, placingSearchFor } from './placingSearch';

/**
 * The camera places lane, wired: the queue of guesses still to check, least certain first, and the camera
 * on screen. Opened from a lake's page (`from`), it's that one camera, whatever the queue holds.
 */
export function PlacingRoute({ query: { item, from } }: { query: PlacingQuery }) {
  const navigate = useNavigate();
  const { can } = useRole();
  const now = useMinuteNow();
  const here = useRouterState({ select: (s) => s.location.href });
  const mayRead = can('body.read');
  const pane = useRef<HTMLElement | null>(null);

  const library = useLibraryCounts(now, mayRead);
  const { sidebar } = useCorpusSidebar({
    selected: CAMERA_PLACES_LANE,
    now,
    library: laneCountsFrom(library.counts, BODY_LANES),
    libraryReads: library.state === null ? [] : [library.state],
  });

  const { list } = useConsoleReadSet({
    list:
      mayRead && from === null
        ? read(api.lakeCamsStaff.list, { filter: 'not_checked_yet' as const })
        : null,
  }).reads;
  const rows = loaded(list)?.cams;
  const waiting = useMemo(() => (rows ?? []).map((c): string => c._id), [rows]);

  const go = (next: string | null) =>
    void navigate({
      to: '/admin/corpus',
      search: placingSearchFor({ item: next, from: null }) as never,
      // A queue is one stop, not forty: the browser's own back leaves it.
      replace: true,
    });

  // ── The order, and which camera is up ──
  const [order, setOrder] = useState<readonly string[]>([]);
  // A camera opened by its own address joins at the front once the queue is known, so *Next* goes on.
  const at =
    item !== null && !order.includes(item) && rows !== undefined ? [item, ...order] : order;
  const grown = withNew(at, waiting);
  if (grown !== order) setOrder(grown);
  // The one just saved, which the list may still hold for a moment.
  const saved = useRef<string | null>(null);
  if (saved.current !== null && !waiting.includes(saved.current)) saved.current = null;
  const first = waiting.find((id) => id !== saved.current) ?? null;
  const pick = from === null && item === null ? first : null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: moves once per camera picked.
  useEffect(() => {
    if (pick !== null) go(pick);
  }, [pick]);
  const onScreen = useRef(item);
  onScreen.current = item;
  const next = item === null ? null : nextWaiting(grown, item, waiting);
  const back = item === null ? null : previousOf(grown, item);

  // ── The camera and its lake, and the next one's, so it's there when it's asked for ──
  const cam = useCam(mayRead ? item : null);
  const nextRow = rows?.find((c) => c._id === next);
  useConsoleReadSet({
    cam: nextRow === undefined ? null : read(api.lakeCamsStaff.get, { cameraId: nextRow._id }),
    lake: nextRow?.waterBodyId
      ? read(api.waterBodies.get, { waterBodyId: nextRow.waterBodyId })
      : null,
  });

  const save = useSavePlacement();
  const { resolvedTheme } = useTheme();
  const linkFor = useMemo(() => (path: string) => <Link {...taskLinkTarget(path, here)} />, [here]);
  const leave = () => void navigate(routerTarget(from ?? '/admin/corpus') as never);

  const shown = cam.cam;
  return (
    <PlacingPage
      sidebar={sidebar}
      pane={pane}
      onLeave={leave}
      leaveLabel={from === null ? 'Back to Corpus' : 'Back to the lake'}
    >
      <InspectorProvider value={{ pane, decidedOnOpen: false, now, linkFor }}>
        {isFailed(list) || isFailed(shown) || isFailed(cam.lake) ? (
          <ReadNote reads={[list, shown, cam.lake]} className="px-gutter pt-(--space-4)">
            This camera couldn’t be read.
          </ReadNote>
        ) : item === null && rows !== undefined && first === null ? (
          <Said>Every guess is checked</Said>
        ) : shown === null ? (
          <Said>That camera isn’t here any more</Said>
        ) : shown === undefined ||
          cam.lake === undefined ||
          (from === null && rows === undefined) ? (
          <SkeletonBlock aria-label="Loading the camera" className="m-gutter h-[26rem]" />
        ) : (
          <Camera
            key={`${shown._id}:${JSON.stringify(placementOf(shown.camera))}`}
            cam={shown}
            lake={cam.lake}
            now={now}
            left={from === null ? waiting.length : null}
            pane={pane}
            linkFor={linkFor}
            may={can('body.cameras')}
            onSave={async (write) => {
              saved.current = shown._id;
              const landed = await save(shown, write);
              if (!landed) saved.current = null;
              else if (from !== null) leave();
              // Somebody who has gone on to another camera stays there.
              else if (onScreen.current === shown._id) go(next);
              return landed;
            }}
            onNext={next === null ? undefined : () => go(next)}
            onBack={back === null ? undefined : () => go(back)}
            renderMap={(props) => (
              <CamPlaceMap {...props} mode={resolvedTheme === 'light' ? 'light' : 'dark'} />
            )}
          />
        )}
      </InspectorProvider>
    </PlacingPage>
  );
}

/** The view, with its *Check now*. */
function Camera(props: Omit<PlacingViewProps, 'check'>) {
  return <PlacingView {...props} check={useCheckNow(props.cam)} />;
}

function Said({ children }: { children: string }) {
  return (
    <p className="m-0 px-gutter pt-(--space-14) text-body leading-snug text-fg1">{children}</p>
  );
}

type LakeAnswer = FunctionReturnType<typeof api.waterBodies.get>;
const shoreOf = (lake: LakeAnswer): LakeOutline | null =>
  lake?.available ? embedOutline(lake.body.polygon) : null;

/** One camera and its lake's shore. `undefined` is on its way; a `null` lake is none we can draw. */
function useCam(id: string | null): {
  cam: Loadable<StaffCam | null>;
  lake: Loadable<LakeOutline | null>;
} {
  const { cam } = useConsoleReadSet({
    cam: id === null ? null : read(api.lakeCamsStaff.get, { cameraId: id as Id<'lakeCams'> }),
  }).reads;
  const lakeId = loaded(cam)?.waterBodyId ?? null;
  const { lake } = useConsoleReadSet({
    lake: lakeId === null ? null : read(api.waterBodies.get, { waterBodyId: lakeId }),
  }).reads;
  // The same answer keeps the same shore, so the map isn't made again for it.
  const shore = useMemo(
    () => (lake === undefined || isFailed(lake) ? null : shoreOf(lake)),
    [lake],
  );
  if (isFailed(lake)) return { cam, lake };
  return { cam, lake: lakeId !== null && lake === undefined ? undefined : shore };
}

/** Send a placement, and say how it went. */
export function useSavePlacement(): (
  cam: Pick<StaffCam, '_id' | 'name'>,
  write: PlacementWrite,
) => Promise<boolean> {
  const confirm = useMutation(api.lakeCamsStaff.confirmPlacement);
  const place = useMutation(api.lakeCamsStaff.place);
  const { announce } = useUndo();
  return async ({ _id: cameraId, name }, write) => {
    const sent = await said(
      () =>
        write.do === 'confirm'
          ? confirm({ cameraId, saw: write.saw })
          : place({ cameraId, ...write.to }),
      (description) => ({ title: `Not saved · ${name}`, description }),
    );
    if (!sent.landed) return false;
    void announce({
      title: `${write.do === 'confirm' ? 'Checked' : 'Placed'} · ${name}`,
      target: { targetType: 'lakeCam', targetId: cameraId },
    });
    return true;
  };
}
