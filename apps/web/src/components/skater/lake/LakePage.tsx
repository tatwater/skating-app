import { api } from '@skating/convex/api';
import type { Doc, Id } from '@skating/convex/dataModel';
import {
  chooseAccessTarget,
  type DirectionsPlatform,
  directionsUrl,
  isActive,
  isLeaving,
  launchesToList,
  standingOf,
  waterBodyDisplayName,
} from '@skating/core';
import { useMutation, useQuery } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import {
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { type FavoriteTargetType, useAnalytics } from '@/lib/analytics';
import { useUnits } from '@/lib/units';
import { useIsPhone } from '@/lib/usePhoneLayout';
import { useSkaterMapStore } from '@/stores/skaterMapStore';

import { RequestButtons } from '../../RequestLake';
import { LakeAction } from '../actions/LakeAction';
import { CamAsk } from '../cams/CamAsk';
import { CamsMap } from '../cams/CamsMap';
import { CamsPane } from '../cams/CamsPane';
import type { CamsAsk } from '../cams/CamViewer';
import { CAMS_CLOSED, camsEdit, camsHref } from '../cams/camsNav';
import { SuggestCam } from '../cams/suggest/SuggestCam';
import { useOpenCams } from '../cams/useOpenCams';
import { withNewReport } from '../chrome';
import { lakeMapSpec } from '../map/mapSpec';
import { useMapSpec } from '../map/useMapSpec';
import { toastSaveRefusal } from '../onboarding/consentRefusal';
import { useOpeningName } from '../panels/openingName';
import { panelLinkState } from '../panels/panelNavigation';
import { PhoneLakeDrawer } from '../phone/PhoneLakeDrawer';
import { useOpenNewReport } from '../sheet/newReportHere';
import { AboutTab } from './AboutTab';
import { AccessTab } from './AccessTab';
import { AccidentHere } from './AccidentHere';
import { AlertStrip } from './AlertStrip';
import { type FavoriteState, LakeHeader, type LakeHeaderProps } from './LakeHeader';
import { LakeSidebar, LakeTabs } from './LakeSidebar';
import { LakeSidebarSkeleton, LakeUnavailable, StandingNoticeView } from './LakeStates';
import { areaFact, depthFact, elevationFact, lakeFacts, lakeKicker } from './lakeModel';
import { type PageNav, useEscapeToClose, useLakeChosen, usePageNav } from './lakeNav';
import type { LakeSearch, LakeTab } from './lakeSearch';
import { takeWaterBodyOpenSource } from './openSource';
import { ReportsTab } from './ReportsTab';
import { WeatherTab } from './WeatherTab';
import { weatherSamplesOverlay } from './weather/weatherModel';

/**
 * The survivors of the merged lakes whose old links were opened this session. Coming back to such a
 * page (from a card), its read starts over, and the map mustn't be sent back to the old id for it.
 */
const survivors = new Map<string, string>();

/**
 * `/water/$id` — a lake chosen (boards 1.2–1.14). The sidebar beside the region map (the layout's): the header,
 * the NWS alerts above the tabs, the four tabs, and the attribution at the foot; `?sub=` reframes it
 * as a bay (1.10), `?act=` opens an action over it (row 3). It declares the lake's map spec, so the
 * map frames the lake and draws its depth, hazards, put-ins and places.
 */
export function LakePage({ id, search }: { id: string; search: LakeSearch }) {
  const nav = usePageNav();
  const { capture } = useAnalytics();
  const { tab, sub, act } = search;
  const phone = useIsPhone();
  const leaving = isLeaving(useQuery(api.profiles.current, {}));

  const result = useQuery(api.waterBodies.get, { waterBodyId: id as Id<'waterBodies'> });
  const body = result?.available ? result.body : null;
  const subAreas = useQuery(api.subAreas.listForBody, body ? { waterBodyId: body._id } : 'skip');
  // A `?sub=` that names no live bay on this lake falls back to the lake, rather than framing nothing.
  const bay = sub ? (subAreas?.find((s) => s._id === sub && !s.removed) ?? null) : null;
  const liveSub = bay?._id;
  // The map takes the lake by its survivor's id, as its own features and every card do (D36): under
  // the link's old one, opening a card would look like going to another lake.
  const mapId = body?._id ?? survivors.get(id) ?? id;
  useEffect(() => {
    if (body && body._id !== id) survivors.set(id, body._id);
  }, [body, id]);
  // On the way out of a card, the bay the map still has shaded stays so until the bays answer.
  const [shaded] = useState(() => useSkaterMapStore.getState().specs.view?.focus?.subAreaId);
  const baysPending = result === undefined || (body !== null && subAreas === undefined);
  const mapSub = liveSub ?? (baysPending && sub === shaded ? sub : undefined);
  const askedSub = liveSub ?? (baysPending ? sub : undefined);

  const samples = useMemo(
    () => (tab === 'weather' && body ? weatherSamplesOverlay(body, subAreas, liveSub) : null),
    [tab, body, subAreas, liveSub],
  );
  const camsOn = act === 'cams';
  // Imagery floats over the map it paints (boards 3.14/3.15), and so do the cameras that stand on it;
  // every other action covers the tabs.
  const floated = act === 'imagery' || camsOn;
  // On a phone there's no map left to float over, so either is what the drawer holds until
  // it's closed, with the lake framed above. Putting it away goes back to the lake.
  const inDrawer = floated && phone;
  // One drawer whatever the lake's state, or a phone's sheet would close and rise again as it loads. Another lake
  // is somewhere new in it, as its imagery is, and opens at half with its map showing, however tall the last was
  // left. Come back to, from a report or a camera, each is as tall as it was left itself.
  const opening = useOpeningName('lake', inDrawer ? `${id}:${act}` : id);
  const [camLarge, setCamLarge] = useState(false);
  // Nobody can send one to a lake that's off the map, so its address is only the cameras'.
  const suggesting =
    camsOn && search.ask === 'suggest' && !leaving && !(body !== null && offTheMap(body));
  const cams = useOpenCams(body?._id ?? null, camsOn, search, suggesting);
  // Asked of the camera that's open, so it goes when that one does. Sending in another needs none.
  const ask: CamsAsk | undefined = suggesting
    ? 'suggest'
    : camsOn && cams.cam !== undefined && search.ask !== 'suggest'
      ? search.ask
      : undefined;
  // A camera opened from the form isn't a form closed: the focus goes into it, until something's asked again.
  const opened = useRef(false);
  const asking = useRef(false);
  if (ask !== undefined && !asking.current) opened.current = false;
  asking.current = ask !== undefined;
  if (camLarge && cams.cam === undefined) setCamLarge(false);
  // A form that opens takes the full screen's place. The camera beside it can still be made large again.
  const [askOpen, setAskOpen] = useState(ask);
  if (ask !== askOpen) {
    setAskOpen(ask);
    if (ask !== undefined) setCamLarge(false);
  }
  // Its button is a new one where a phone's sheet came back after the form: it's told it was the one.
  const lastAsked = useRef(ask);
  if (ask !== undefined || !camsOn) lastAsked.current = ask;
  const onOpenCams = (ids?: readonly string[]) => {
    // Its own mark, pressed again, isn't another page to go back through.
    if (!suggesting && ids?.length === 1 && ids[0] === cams.cam?._id) return;
    opened.current = suggesting;
    nav.push(nav.with(camsEdit(ids)));
  };
  const chosen = useLakeChosen();
  useMapSpec(
    useMemo(
      () => lakeMapSpec(mapId, mapSub, samples, askedSub, chosen),
      [mapId, mapSub, samples, askedSub, chosen],
    ),
    { onOpenImagery: () => nav.push(nav.with({ act: 'imagery' })), onOpenCams },
  );

  // Arrival: which surface opened this lake (D240). Once per lake, taken on arrival.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the id is the arrival; the path is read at that moment.
  useEffect(() => {
    capture('water_body_opened', { source: takeWaterBodyOpenSource(nav.pathname) });
  }, [id]);
  // A tab brought up — including the first one on each lake opened.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new lake brings its tab up again.
  useEffect(() => {
    capture('water_body_tab_viewed', { tab });
  }, [id, tab, capture]);

  const closeAct = () =>
    nav.replace(nav.with({ ...CAMS_CLOSED, act: null, band: null, frame: null, hazard: null }));
  // A question about a camera is a card, which takes its own Esc.
  useEscapeToClose(act !== undefined && ask === undefined, closeAct);
  const hasCams = (cams.lake?.cams.length ?? 0) > 0;
  // Back to the cameras it was asked from, or to the lake where there are none.
  const closeAsk = () =>
    suggesting && cams.lake?.cams.length === 0 ? closeAct() : nav.replace(nav.with({ ask: null }));
  // Taken down with its form open: the form goes, and doesn't come back by itself if the camera does.
  const orphaned = camsOn && !suggesting && cams.gone && search.ask !== undefined;
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, as it goes.
  useEffect(() => {
    if (orphaned) closeAsk();
  }, [orphaned]);

  if (result === undefined) {
    return inPage(
      <PhoneLakeDrawer opening={opening} label="Loading the lake">
        <LakeSidebarSkeleton key="loading" />
      </PhoneLakeDrawer>,
    );
  }
  if (result === null || !result.available) {
    return inPage(
      <PhoneLakeDrawer opening={opening} label="Lake unavailable">
        <LakeUnavailable
          key="unavailable"
          kind={result === null ? 'not-found' : 'unavailable'}
          explore={nav.link('/')}
        />
      </PhoneLakeDrawer>,
    );
  }
  const lake = result.body;
  const lakeName = waterBodyDisplayName(lake.name);

  // The form has the map, for its pin, so the cameras stand aside until it's closed.
  const action = suggesting ? null : camsOn ? (
    <CamsPane
      open={cams}
      lakeName={lakeName}
      polygon={lake.polygon}
      nav={nav}
      large={camLarge}
      onLarge={setCamLarge}
      asked={opened.current ? undefined : lastAsked.current}
      onSuggest={
        leaving || offTheMap(lake) ? undefined : () => nav.push(nav.with({ ask: 'suggest' }))
      }
      onClose={closeAct}
    />
  ) : act !== undefined ? (
    <LakeAction
      act={act}
      waterBodyId={lake._id}
      lakeName={lakeName}
      {...(liveSub !== undefined ? { subAreaId: liveSub } : {})}
      {...(search.band !== undefined ? { band: search.band } : {})}
      {...(search.frame !== undefined ? { frame: search.frame } : {})}
      backTo={bay ? bay.name : lakeName}
      nav={nav}
      onBack={closeAct}
    />
  ) : null;
  const drawerLabel = camsOn ? 'Lake cams' : 'Latest imagery';
  const camsMap = camsOn && !suggesting && (
    <CamsMap
      waterBodyId={lake._id}
      subAreaId={mapSub}
      askedSubAreaId={askedSub}
      cam={cams.cam}
      onOpenCams={onOpenCams}
    />
  );
  const question = suggesting ? (
    <SuggestCam
      waterBodyId={lake._id}
      another={hasCams}
      near={bay?.centroid}
      onShow={({ waterBodyId, cameraId, otherLake }) => {
        opened.current = true;
        nav.push(
          otherLake === null
            ? nav.with(camsEdit([cameraId]))
            : camsHref(`/water/${waterBodyId}`, '', [cameraId]),
        );
      }}
      onClose={closeAsk}
    />
  ) : ask !== undefined && ask !== 'suggest' && cams.cam !== undefined ? (
    <CamAsk kind={ask} cam={cams.cam} onClose={closeAsk} />
  ) : null;
  // On a phone the question is a sheet, in the cameras' place: nothing lies over a player.
  if (question && phone) return inPage(camsMap, question);

  return inPage(
    <PhoneLakeDrawer
      opening={opening}
      label={inDrawer ? drawerLabel : bay ? bay.name : lakeName}
      escapes={act === undefined}
      {...(inDrawer ? { onClose: closeAct } : {})}
    >
      {camsMap}
      {inDrawer ? (
        action
      ) : (
        <>
          <LakeSidebarView
            lake={lake}
            bay={bay}
            tab={tab}
            nav={nav}
            overlay={floated ? null : action}
          />
          {floated && action}
        </>
      )}
    </PhoneLakeDrawer>,
    question,
  );
}

/**
 * The page's two parts, each always in its own place: what somebody is typing about a camera is kept as
 * a phone is turned, and the drawer is one drawer from loading to the lake.
 */
const inPage = (drawer: ReactNode, question: ReactNode = null) => (
  <>
    {drawer}
    {question}
  </>
);

/**
 * The lake's sidebar as drawn — header, alerts, tabs, the tab's body — with none of the page's side
 * effects: no map spec, no analytics, no Esc. `LakePage` wraps it with those; `LakeBehind` draws it
 * dimmed and inert under an inset card.
 */
export function LakeSidebarView({
  lake,
  bay,
  tab,
  nav,
  overlay = null,
}: {
  lake: Doc<'waterBodies'>;
  bay: Bay | null;
  tab: LakeTab;
  nav: PageNav;
  overlay?: ReactNode;
}) {
  const lakeName = waterBodyDisplayName(lake.name);
  return (
    <LakeSidebar
      label={bay ? bay.name : lakeName}
      header={<ConnectedHeader lake={lake} bay={bay} nav={nav} />}
      body={
        <LakeTabs
          page={bay?._id ?? lake._id}
          tab={tab}
          onTabChange={(next) => nav.replace(nav.with({ tab: next === 'reports' ? null : next }))}
          notices={
            <>
              <AlertStrip waterBodyId={lake._id} />
              <AccidentHere
                waterBodyId={lake._id}
                linkTo={(reportId) =>
                  nav.link(
                    `/report/${encodeURIComponent(reportId)}`,
                    undefined,
                    fromLake(lake, bay),
                  )
                }
              />
            </>
          }
          overlay={overlay}
        >
          <TabBody tab={tab} lake={lake} bay={bay} nav={nav} />
        </LakeTabs>
      }
    />
  );
}

/** A bay row, as `subAreas.listForBody` returns it. */
export type Bay = FunctionReturnType<typeof api.subAreas.listForBody>[number];

/** Taken off the map: its page still opens, and its cameras aren't shown or taken. */
const offTheMap = (lake: Doc<'waterBodies'>) => standingOf(lake).standing === 'removed';

/** What the sidebar's doors tell the card they open: closing it is a step back to this page. */
function fromLake(lake: Doc<'waterBodies'>, bay: Bay | null) {
  return panelLinkState('water_body', {
    bodyId: lake._id,
    ...(bay !== null ? { subAreaId: bay._id } : {}),
  });
}

function TabBody({
  tab,
  lake,
  bay,
  nav,
}: {
  tab: LakeTab;
  lake: Doc<'waterBodies'>;
  bay: Bay | null;
  nav: PageNav;
}) {
  const leaving = isLeaving(useQuery(api.profiles.current, {}));
  const subAreaId = bay?._id;
  const open =
    (path: 'hazard' | 'report' | 'bounty') =>
    (id: string, event: ReactMouseEvent<HTMLAnchorElement>) =>
      nav.link(`/${path}/${id}`, undefined, fromLake(lake, bay)).onClick(event);
  switch (tab) {
    case 'reports':
      return (
        <ReportsTab
          waterBodyId={lake._id}
          {...(subAreaId !== undefined ? { subAreaId } : {})}
          onOpen={{
            hazard: open('hazard'),
            report: (id) => nav.push(`/report/${id}`, fromLake(lake, bay)),
          }}
          onOpenBounties={open('bounty')}
        />
      );
    case 'weather':
      return (
        <WeatherTab waterBodyId={lake._id} {...(subAreaId !== undefined ? { subAreaId } : {})} />
      );
    case 'access':
      return (
        <AccessTab
          waterBodyId={lake._id}
          {...(subAreaId !== undefined ? { subAreaId } : {})}
          onReportProblem={() => nav.push(nav.with({ act: 'access-problem' }))}
        />
      );
    case 'about':
      return (
        <AboutTab
          body={lake}
          bay={bay ? { ...(bay.fetchProfileM ? { fetchProfileM: bay.fetchProfileM } : {}) } : null}
          leaving={leaving}
          onSuggestCam={
            leaving || offTheMap(lake)
              ? null
              : () => nav.push(nav.with({ ...camsEdit(), ask: 'suggest' }))
          }
        />
      );
  }
}

/** Apple Maps on iOS, Google Maps elsewhere — the directions link's platform. */
function detectPlatform(): DirectionsPlatform {
  if (typeof navigator === 'undefined') return 'web';
  return /iPhone|iPad|iPod/.test(navigator.userAgent) ? 'ios' : 'web';
}

/** The header, connected: the favorites (lake and bay), directions, the actions, the standing. */
function ConnectedHeader({
  lake,
  bay,
  nav,
}: {
  lake: Doc<'waterBodies'>;
  bay: Bay | null;
  nav: PageNav;
}) {
  const { capture } = useAnalytics();
  const units = useUnits();
  const lakeId = lake._id;
  const profile = useQuery(api.profiles.current, {});
  const leaving = isLeaving(profile);
  const lakeFav = useQuery(api.waterBodyFavorites.isFavorite, { waterBodyId: lakeId });
  const bayFav = useQuery(
    api.waterBodyFavorites.isFavorite,
    bay ? { waterBodyId: lakeId, subAreaId: bay._id } : 'skip',
  );
  const toggle = useMutation(api.waterBodyFavorites.toggle);
  const access = useQuery(api.accessPoints.accessForBody, { waterBodyId: lakeId });
  const legacy = useQuery(api.putIns.listForBody, { waterBodyId: lakeId });

  const favoriteOf = (on: boolean | undefined, target: FavoriteTargetType): FavoriteState => ({
    on: on === true,
    pending: on === undefined,
    onToggle: () => {
      const args = {
        waterBodyId: lakeId,
        ...(bay && target === 'sub_area' ? { subAreaId: bay._id } : {}),
      };
      // The reactive read is the truth, so a refused toggle leaves the star where it was; the toast
      // says so, or it would look like a missed tap.
      void toggle(args)
        .then(({ favorited }) =>
          capture(favorited ? 'water_body_favorited' : 'water_body_unfavorited', {
            target_type: target,
          }),
        )
        .catch((error: unknown) => {
          const place = args.subAreaId !== undefined ? 'bay' : 'lake';
          toastSaveRefusal(
            error,
            on === true
              ? `That didn’t save, so this ${place} is still in your favorites. Try again in a moment.`
              : `This ${place} wasn’t added to your favorites. Try again in a moment.`,
          );
        });
    },
  });

  const target = access
    ? chooseAccessTarget(launchesToList(access.putIns), access.parking, new Set(access.blockedIds))
    : null;
  const fallback = !target && legacy && legacy.length > 0 ? legacy[0] : null;
  const coord = target?.coord ?? fallback?.coord;
  const toParking = target?.via === 'parking';

  const active = isActive(lake);
  const lakeName = waterBodyDisplayName(lake.name);
  const newReportHref = withNewReport(nav.pathname, nav.search, lakeId);
  const openNewReport = useOpenNewReport();

  const props: LakeHeaderProps = {
    kicker: lakeKicker(bay ? 'bay' : lake.type, lake.states),
    name: bay ? bay.name : lakeName,
    partOf: bay
      ? {
          name: lakeName,
          link: nav.link(nav.with({ sub: null })),
          favorite: lakeFav === true,
        }
      : null,
    facts: bay
      ? [
          areaFact(bay.surfaceAreaSqM, units),
          depthFact(
            {
              ...(bay.maxDepthM !== undefined ? { maxDepthM: bay.maxDepthM } : {}),
              ...(bay.maxDepthSource !== undefined ? { maxDepthSource: bay.maxDepthSource } : {}),
            },
            units,
          ),
          elevationFact(lake.elevationM, units),
        ].filter((f) => f !== null)
      : lakeFacts(lake, units),
    favorite: bay ? favoriteOf(bayFav, 'sub_area') : favoriteOf(lakeFav, 'water_body'),
    inactive: !active,
    standing: active ? null : (
      <StandingNoticeView
        standing={standingOf(lake)}
        asks={
          leaving ? null : (
            <div className="contents pointer-coarse:[&_button]:min-h-11">
              <RequestButtons body={lake} />
            </div>
          )
        }
      />
    ),
    newReport: leaving
      ? null
      : nav.link(newReportHref, undefined, undefined, (href) => {
          if (openNewReport(href)) capture('report_sheet_opened', { entry: 'water_body' });
        }),
    reportHazard: leaving ? null : nav.link(nav.with({ act: 'hazard' })),
    postBounty: leaving || !active ? null : nav.link(nav.with({ act: 'bounty' })),
    directions: coord
      ? {
          href: directionsUrl(coord, detectPlatform()),
          label: toParking ? 'Directions to parking' : 'Directions',
          onOpen: () => capture('directions_opened', { target: toParking ? 'parking' : 'put_in' }),
        }
      : null,
    imagery: nav.link(nav.with({ act: 'imagery' }), () =>
      capture('imagery_opened', { band: 'tc' }),
    ),
  };
  return <LakeHeader {...props} />;
}
