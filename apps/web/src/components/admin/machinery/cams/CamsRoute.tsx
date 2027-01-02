import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { SkeletonBlock } from '@/components/kit/skeleton';
import { routerTarget } from '@/lib/routerTarget';
import { useRole } from '@/lib/useRole';
import { useTickingNow } from '../../body/tabs/tabParts';
import { PressToPlay } from '../../cams/CamPicture';
import type { StaffCam, StaffCamRow } from '../../cams/camTypes';
import { useCheckNow } from '../../cams/checkNow';
import { TakeDownCam } from '../../cams/TakeDownCam';
import { useCameraClock } from '../../cams/useCameraClock';
import { lakeCamPath } from '../../inbox/cams/ticketCams';
import { InspectorProvider } from '../../inspector/inspectorContext';
import { isFailed, type Loadable, loaded, read, useConsoleReadSet } from '../../reads/consoleReads';
import { ReadNote } from '../../reads/ReadNote';
import { useHeldRead } from '../../shell/presence';
import { onUndoLanded } from '../../shell/undo';
import {
  CAMS_PATH,
  type CamsSearch,
  camsHref,
  LAKE_CAM_JOB_TABS,
  LAKE_CAM_JOBS,
  type LakeCamJob,
} from '../camsSearch';
import { CronRunsDrawer } from '../crons';
import { useMachinerySidebar } from '../MachineryRoute';
import { usePacedRead } from '../readClock';
import { CamDetail } from './CamDetail';
import { type CamsPageState, CamsView } from './CamsView';
import type { CamsList } from './camsPageModel';

/** How long the list rests after it moved: one round of checks moves it many times over. */
const LIST_PACE_MS = 60_000;
const TICK_MS = 10_000;

/** The same but for when it was asked. */
const sameList = (a: CamsList, b: CamsList) =>
  JSON.stringify({ ...a, servedAt: 0 }) === JSON.stringify({ ...b, servedAt: 0 });

/**
 * **Machinery › Lake cams, wired.** The list is paced, since every camera's checks and every open move
 * it; the chosen camera is read live. With none chosen it's the first, which is the one that most needs
 * somebody. `job` opens its two jobs' runs over the page, which is where Health's rows for them lead.
 */
export function CamsRoute() {
  const navigate = useNavigate();
  const { can } = useRole();
  const canRead = can('machinery.read') && can('body.read');
  const now = useTickingNow(TICK_MS);
  const search = useSearch({ strict: false }) as CamsSearch;
  const detailRef = useRef<HTMLElement | null>(null);
  const sidebar = useMachinerySidebar('lakeCams');
  const [ask, setAsk] = useState(true);
  const { reads, retry, pending } = useConsoleReadSet({
    list: canRead && ask ? read(api.lakeCamsStaff.list, { filter: 'all' }) : null,
  });
  const asked = reads.list as Loadable<CamsList>;
  const paced = usePacedRead(loaded(asked) ?? undefined, LIST_PACE_MS, sameList);
  if (paced.ask !== ask) setAsk(paced.ask);
  // An undo may be of a takedown made here.
  useEffect(() => onUndoLanded(paced.wake), [paced.wake]);
  const list = useHeldRead<CamsList>(paced.value, !canRead || isFailed(asked));
  const at = useCameraClock(now, list?.servedAt ?? now);
  const page: CamsPageState = isFailed(asked)
    ? { kind: 'failed', retry, retrying: pending }
    : list === undefined
      ? { kind: 'loading' }
      : { kind: 'view', list };
  // With none chosen, the one it opened on stays: the list is sorted again at each read, and a camera must
  // not turn into another under somebody's hands.
  const [first, setFirst] = useState<string | null>(null);
  const held = list?.cams.find((c) => c._id === first) ?? list?.cams[0];
  if (held !== undefined && held._id !== first) setFirst(held._id);
  const selected = search.cam ?? held?._id ?? null;
  const go = useCallback(
    (next: CamsSearch, replace: boolean) =>
      void navigate({ to: CAMS_PATH, search: next as never, replace }),
    [navigate],
  );
  const { job, ...here } = search;
  return (
    <>
      <CamsView
        sidebar={sidebar}
        page={page}
        selected={selected}
        chosen={search.cam !== undefined}
        onOpen={(cam) => go({ cam }, search.cam !== undefined)}
        onBack={() => go({}, true)}
        runsLink={<Link to={CAMS_PATH} search={{ ...here, job: LAKE_CAM_JOBS[0] } as never} />}
        at={at}
        detailRef={detailRef}
        detail={(narrow) => (
          <OpenCam
            key={selected}
            cameraId={selected as Id<'lakeCams'>}
            chosen={search.cam !== undefined}
            cams={list?.cams ?? []}
            now={now}
            narrow={narrow}
            pane={detailRef}
            onBack={() => go({}, true)}
            onChanged={paced.wake}
          />
        )}
      />
      <CronRunsDrawer
        job={job ?? LAKE_CAM_JOBS[0]}
        open={canRead && job !== undefined}
        onClose={() => go(here, true)}
        tabs={LAKE_CAM_JOBS}
        onJobChange={(next) => go({ ...here, job: next as LakeCamJob }, true)}
        pipeline="Lake cams"
        labelOf={(name) => LAKE_CAM_JOB_TABS[name as LakeCamJob]}
      />
    </>
  );
}

type OpenProps = {
  cams: readonly StaffCamRow[];
  /** Somebody opened it, rather than the page opening on it. */
  chosen: boolean;
  now: number;
  narrow: boolean;
  pane: RefObject<HTMLElement | null>;
  onBack: () => void;
  /** The viewer just changed it, so the list is asked again at once. */
  onChanged: () => void;
};

/** The chosen camera, read live. One deleted while it was open says so, rather than vanish. */
function OpenCam({ cameraId, ...rest }: OpenProps & { cameraId: Id<'lakeCams'> }) {
  const { cam } = useConsoleReadSet({ cam: read(api.lakeCamsStaff.get, { cameraId }) }).reads;
  if (isFailed(cam)) {
    return (
      <div className="p-gutter">
        <ReadNote reads={[cam]}>This camera couldn’t be read.</ReadNote>
      </div>
    );
  }
  if (cam === undefined) {
    return (
      <div className="p-gutter">
        <SkeletonBlock aria-label="Loading the camera" className="h-[14rem]" />
      </div>
    );
  }
  if (cam === null) {
    return (
      <p data-slot="cam-gone" className="m-0 px-gutter pt-(--space-7) text-row text-fg2">
        This camera isn’t here any more. Somebody may have removed it.
      </p>
    );
  }
  return <LoadedCam cam={cam} {...rest} />;
}

function LoadedCam({
  cam,
  cams,
  chosen,
  now,
  narrow,
  pane,
  onBack,
  onChanged,
}: OpenProps & { cam: StaffCam }) {
  const { can } = useRole();
  const navigate = useNavigate();
  const at = useCameraClock(now, cam.servedAt);
  const check = useCheckNow(cam);
  const may = can('body.cameras');
  const { flag } = useConsoleReadSet({
    flag:
      (cam.openFlags > 0 || cam.saysBack) && can('inbox.read')
        ? read(api.lakeCamsAsks.openFlag, { cameraId: cam._id })
        : null,
  }).reads;
  const flagId = loaded(flag);
  const lake =
    cam.waterBodyId === null ? null : lakeCamPath(cam._id, cam.waterBodyId, camsHref(cam._id));
  const inspector = useMemo(
    () => ({ pane, onBack, decidedOnOpen: false, now, narrow }),
    [pane, onBack, now, narrow],
  );
  return (
    <InspectorProvider value={inspector}>
      <CamDetail
        // A look that was cut off is over, though the camera's own row never says so.
        cam={{ ...cam, checking: check.checking }}
        cams={cams}
        at={at}
        narrow={narrow}
        check={check}
        pane={pane}
        {...(!chosen && {
          player: (videoId: string) => <PressToPlay videoId={videoId} name={cam.name} />,
        })}
        lakeLink={lake === null ? null : <Link {...routerTarget(lake)} />}
        flagsLink={
          flagId == null ? null : <Link {...routerTarget(`/admin/inbox?item=flag:${flagId}`)} />
        }
        onEdit={may && lake !== null ? () => void navigate(routerTarget(lake) as never) : undefined}
        {...(may && {
          takeDown: <TakeDownCam cameraId={cam._id} cameraName={cam.name} onDone={onChanged} />,
        })}
      />
    </InspectorProvider>
  );
}
