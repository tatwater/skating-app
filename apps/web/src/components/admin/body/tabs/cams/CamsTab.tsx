import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { searchQueryArg } from '@skating/core';
import { Link, useNavigate } from '@tanstack/react-router';
import { useMutation } from 'convex/react';
import { type RefObject, useEffect, useMemo, useRef, useState } from 'react';

import {
  isFailed,
  type Loadable,
  mapLoadable,
  read,
  useConsoleReadSet,
} from '@/components/admin/reads/consoleReads';
import { ReadNote } from '@/components/admin/reads/ReadNote';
import { InsetCard } from '@/components/kit/inset-card';
import { SkeletonBlock } from '@/components/kit/skeleton';
import { useResting } from '@/lib/useResting';
import { useRole } from '@/lib/useRole';
import type { StaffCam } from '../../../cams/camTypes';
import { useCheckNow } from '../../../cams/checkNow';
import { placingSearchFor } from '../../../cams/placing/placingSearch';
import { TakeDownCam } from '../../../cams/TakeDownCam';
import {
  AnotherLake,
  type FoundLake,
} from '../../../corpus/handlers/PlaceNames/PlaceNamesInspector';
import { InspectorProvider } from '../../../inspector/inspectorContext';
import { useMinuteNow } from '../../../shell/presence';
import { useTabPane } from '../../frame/tabKeys';
import type { BodyTabProps, BodyTabRegistration } from '../../frame/tabRegistry';
import { TabBody } from '../tabParts';
import { type TabReceipt, useTabAction } from '../useTabAction';
import { CamCard } from './CamCard';
import { CamForm, OVER_TAB } from './CamForm';
import { CamsView } from './CamsView';
import { type CamDraft, draftOf, editsOf, emptyDraft, fieldsOf } from './camDraft';
import { type CamsData, camLit, camsMapScene, litCam } from './camsModel';

function useCamsData(bodyId: string): CamsData {
  const { list } = useConsoleReadSet({
    list: read(api.lakeCamsStaff.listForBody, { waterBodyId: bodyId as Id<'waterBodies'> }),
  }).reads;
  return useMemo(
    () => ({
      cams: mapLoadable(list, (l) => l.cams),
      servedAt: list === undefined || isFailed(list) ? 0 : list.servedAt,
    }),
    [list],
  );
}

/** Sends one change to a camera. A refusal's toast names the camera, never what would have been done. */
function useCamWrite(bodyId: string) {
  const { attempt } = useTabAction(bodyId);
  return async <T,>(write: () => Promise<T>, receipt: TabReceipt<T>, name: string) =>
    (await attempt(write, receipt, name)).landed;
}

/** The camera's place, opened from this lake's page, so saving it comes back here. */
const placeSearch = (bodyId: string, cameraId: string) =>
  placingSearchFor({
    item: cameraId,
    from: `/admin/body/${encodeURIComponent(bodyId)}?tab=cams&lit=${encodeURIComponent(camLit(cameraId))}`,
  });

/**
 * A lake's cameras: add one by pasting its address, edit it, take it down or bring it back. Where one
 * stands is a screen of its own (`cams/placing`), which adding one leads straight to.
 */
export function CamsTab({ bodyId, lit = null, onLitChange }: BodyTabProps) {
  const data = useCamsData(bodyId);
  const now = useMinuteNow();
  const may = useRole().can('body.cameras');
  const navigate = useNavigate();
  const write = useCamWrite(bodyId);
  const add = useMutation(api.lakeCamsStaff.add);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const root = useRef<HTMLDivElement | null>(null);
  // Somebody who has gone back, or gone elsewhere, while it was being added stays where they are.
  const waiting = useRef(false);
  useEffect(() => {
    waiting.current = adding;
    return () => {
      waiting.current = false;
    };
  }, [adding]);
  const open = adding ? null : litCam(data, lit);

  const addIt = async (draft: CamDraft) => {
    setBusy(true);
    const { source = { kind: 'link' as const }, ...fields } = fieldsOf(draft, Date.now());
    let cameraId: Id<'lakeCams'> | null = null;
    const landed = await write(
      () => add({ ...fields, source, waterBodyId: bodyId as Id<'waterBodies'> }),
      (answer) => {
        cameraId = answer.cameraId;
        return {
          title: `Added · ${fields.name}`,
          target: { targetType: 'lakeCam', targetId: answer.cameraId },
        };
      },
      fields.name,
    );
    setBusy(false);
    if (!landed || cameraId === null || !waiting.current) return;
    setAdding(false);
    if (draft.privateHome) onLitChange?.(camLit(cameraId));
    else {
      void navigate({
        to: '/admin/corpus',
        search: placeSearch(bodyId, cameraId) as never,
      });
    }
  };

  return (
    <CamsView
      data={data}
      now={now}
      lit={adding ? null : lit}
      onLit={(next) => onLitChange?.(next)}
      onAdd={may ? () => setAdding(true) : undefined}
      root={root}
      over={
        adding ? (
          <CamForm
            adding
            opensOn={emptyDraft(now)}
            busy={busy}
            onSave={addIt}
            onBack={() => setAdding(false)}
          />
        ) : open !== null ? (
          <OpenCam
            key={open._id}
            bodyId={bodyId}
            cameraId={open._id}
            may={may}
            now={now}
            root={root}
            onBack={() => onLitChange?.(null)}
          />
        ) : null
      }
    />
  );
}

/** One camera's card, with its reads and its writes. */
function OpenCam({
  bodyId,
  cameraId,
  may,
  now,
  root,
  onBack,
}: {
  bodyId: string;
  cameraId: Id<'lakeCams'>;
  may: boolean;
  now: number;
  root: RefObject<HTMLElement | null>;
  onBack: () => void;
}) {
  const { cam } = useConsoleReadSet({ cam: read(api.lakeCamsStaff.get, { cameraId }) }).reads;
  const pane = useTabPane(root);
  if (isFailed(cam) || cam === undefined || cam === null) {
    return (
      <InsetCard back="Back to lake cams" onBack={onBack} className={OVER_TAB}>
        <TabBody>
          {isFailed(cam) ? (
            <ReadNote reads={[cam]}>This camera couldn’t be read.</ReadNote>
          ) : (
            <SkeletonBlock aria-label="Loading the camera" className="h-[14rem]" />
          )}
        </TabBody>
      </InsetCard>
    );
  }
  return (
    <InspectorProvider value={{ pane, decidedOnOpen: false, now }}>
      <LoadedCam {...{ bodyId, cam, may, now, pane, onBack }} />
    </InspectorProvider>
  );
}

function LoadedCam({
  bodyId,
  cam,
  may,
  now,
  pane,
  onBack,
}: {
  bodyId: string;
  cam: StaffCam;
  may: boolean;
  now: number;
  pane: RefObject<HTMLElement | null>;
  onBack: () => void;
}) {
  const { _id: cameraId, name, camera } = cam;
  const write = useCamWrite(bodyId);
  const check = useCheckNow(cam);
  const edit = useMutation(api.lakeCamsStaff.edit);
  const restore = useMutation(api.lakeCamsStaff.restore);
  const unhide = useMutation(api.lakeCamsStaff.unhide);
  const sayOff = useMutation(api.lakeCamsStaff.sayOff);
  const sayOn = useMutation(api.lakeCamsStaff.sayOn);
  const remove = useMutation(api.lakeCamsStaff.remove);
  // The camera as it was when editing began: a colleague's edit since is theirs, not one of these.
  const [was, setWas] = useState<StaffCam['camera'] | null>(null);
  const [lake, setLake] = useState<FoundLake | null>(null);
  const openForm = (on: StaffCam['camera'] | null) => {
    setWas(on);
    setLake(null);
  };
  const [busy, setBusy] = useState(false);
  const target = { targetType: 'lakeCam', targetId: cameraId } as const;
  const receipt = (did: string) => ({ title: `${did} · ${name}`, target });

  const save = async (sends: () => Promise<unknown>, did: string) => {
    setBusy(true);
    const landed = await write(sends, receipt(did), name);
    setBusy(false);
    if (landed) openForm(null);
  };
  if (was !== null) {
    return (
      <CamForm
        adding={false}
        opensOn={draftOf(was, now)}
        busy={busy}
        lake={
          <MoveLake
            not={bodyId}
            picked={lake?.id ?? null}
            onPick={(found) => setLake(found.id === lake?.id ? null : found)}
          />
        }
        also={lake === null ? undefined : `It moves to ${lake.name}`}
        onSave={(draft) => {
          const edits = {
            ...editsOf(was, draft, Date.now()),
            ...(lake !== null && { waterBodyId: lake.id as Id<'waterBodies'> }),
          };
          if (Object.keys(edits).length === 0) openForm(null);
          else {
            void save(
              () => edit({ cameraId, ...edits }),
              lake === null ? 'Saved' : `Moved to ${lake.name}`,
            );
          }
        }}
        onBack={() => openForm(null)}
      />
    );
  }
  return (
    <CamCard
      cam={cam}
      now={now}
      check={check}
      pane={pane}
      placeLink={<Link to="/admin/corpus" search={placeSearch(bodyId, cameraId) as never} />}
      takeDown={<TakeDownCam cameraId={cameraId} cameraName={name} onDone={() => {}} />}
      onBack={onBack}
      actions={
        may
          ? {
              edit: () => openForm(camera),
              ownersYes: (note, at) =>
                write(
                  () => restore({ cameraId, ownersYes: { note, at } }),
                  receipt('Back up'),
                  name,
                ),
              unhide: () => write(() => unhide({ cameraId }), receipt('Not hidden now'), name),
              sayOff: () => write(() => sayOff({ cameraId }), receipt('Said off'), name),
              sayOn: () => write(() => sayOn({ cameraId }), receipt('Said on'), name),
              remove: () => write(() => remove({ cameraId }), receipt('Removed'), name),
            }
          : undefined
      }
    />
  );
}

const SEARCH_REST_MS = 250;
const SEARCH_HITS = 8;

/** *Another lake*, for a camera put on the wrong one. *Save* moves it. */
function MoveLake({
  not,
  picked,
  onPick,
}: {
  not: string;
  picked: string | null;
  onPick: (lake: FoundLake) => void;
}) {
  const [query, setQuery] = useState('');
  const asked = searchQueryArg(useResting(query, SEARCH_REST_MS), SEARCH_HITS);
  const { reads, retry } = useConsoleReadSet({
    hits:
      asked === 'skip' ? null : read(api.waterBodies.searchByName, { ...asked, bodiesOnly: true }),
  });
  const hits: Loadable<FoundLake[]> | null =
    asked === 'skip'
      ? null
      : mapLoadable(reads.hits, (found) =>
          found
            .filter((h) => h.waterBodyId !== not)
            .map((h) => ({ id: h.waterBodyId, name: h.name, states: h.states })),
        );
  return (
    <AnotherLake
      search={{ query, onQueryChange: setQuery, hits, onRetry: retry }}
      picked={picked}
      onPick={onPick}
    />
  );
}

/** The Lake cams tab's registration in the frame's registry. */
export const CAMS_TAB: BodyTabRegistration<CamsData> = {
  Wiring: CamsTab,
  map: { useData: useCamsData, describe: camsMapScene },
};
