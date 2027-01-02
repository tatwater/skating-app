import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import {
  ACCIDENT_COMMENT_NOTE,
  ACCIDENT_MARK,
  accidentHereLine,
  alsoMarkedLabel,
  can,
  conditionsSourceLine,
  describeSightings,
  describeSnow,
  endIsAccidentTime,
  formatConditions,
  formatLocationLine,
  formatSeason,
  GROUP_SHARE_TIME_ZONE,
  heldWords,
  isLeaving,
  type MarkedBy,
  OBSERVED_FROM_LABELS,
  otherHazardsLine,
  polygonBBox,
  reportStripState,
  SKATE_QUALITY_LABELS,
  SUITABILITY_LABELS,
  seasonOf,
  seenOffIce,
  shownAudience,
  shownQuality,
  shownThickness,
  shownThinIceContext,
  sightingsTakenBack,
  thicknessCountLine,
  thicknessReadingLine,
  thinIceContextLine,
  thinIceOf,
  timeOnIce,
  unreadHazardsLine,
  waterBodyDisplayName,
  wordChip,
} from '@skating/core';
import { useNavigate } from '@tanstack/react-router';
import { useMutation, useQuery } from 'convex/react';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { useUnits } from '@/lib/units';
import { ACCIDENT_WEB_WORDS } from '../../../lib/accidentWords';
import { toastServerRefusal } from '../../../lib/limitToast';
import { useSignedInArgs } from '../../../lib/signedInArgs';
import { useIsPhone } from '../../../lib/usePhoneLayout';
import { useRole } from '../../../lib/useRole';
import { AccidentStaffActions } from '../../admin/accident/AccidentStaffActions';
import { ACCIDENT_ADMIN_WORDS } from '../../admin/accident/accidentAdminWords';
import { SpotMoves } from '../../admin/accident/SpotMoves';
import { toast } from '../../kit/toast';
import { ModeratorActions } from '../../ModeratorActions';
import { RevisionHistory } from '../../RevisionHistory';
import { accessFound, gotOnLine, hiddenAccessLine, parkedLine } from '../accessFound';
import { accidentStory } from '../accident/accidentStoryModel';
import { useLakeSides } from '../lake/useLakeSides';
import { HIDDEN_MAP_SPEC, type MapFit, PANEL_LOADING_SPEC, panelMapSpec } from '../map/mapSpec';
import { readingsOf } from '../map/readingSpots';
import { useMapInstance, useMapSpec, usePanelLoadingSpec } from '../map/useMapSpec';
import { lotSpot } from '../sheet/spotWords';
import { useBayBehind } from './bayBehind';
import type { OpenCardPhoto } from './CardPhotos';
import { Comments } from './Comments';
import { FlagDialog, flagPhoto } from './FlagDialog';
import { GroupShare } from './GroupShare';
import { InsetCard, PanelLoading } from './InsetCard';
import { OwnActions } from './OwnActions';
import { PanelDrawer } from './PanelDrawer';
import {
  panelTriggerKey,
  useClosePanel,
  useLeaveForList,
  usePanelDoor,
  usePanelOver,
  usePanelViewed,
} from './panelNavigation';
import { cardFit, isWithin, overlaysBox, reachOf } from './panelPhoneFit';
import { clockLabel, dayLabel, sinceLabel } from './panelTime';
import {
  footLine,
  LOADING_MAP,
  noneInCard,
  noneLine,
  partOfLake,
  withListed,
} from './pictureModel';
import { RatingsRow } from './RatingsRow';
import { ReportGone } from './ReportGone';
import { type ReportPanelData, ReportPanelView } from './ReportPanelView';
import { type PictureDrawn, ReportPicture } from './ReportPicture';
import { accidentSpotOf, onTheMap, type ReportTold, reportPageHazards } from './reportHazards';
import {
  photoNumbers,
  photoPlace,
  photosOverlay,
  placedReadings,
  readingsOverlay,
  spotOverlay,
  trackKeyTitle,
  trackOverlay,
  trackTitle,
} from './reportMap';
import { answerOf, useSpareRead } from './useSpareRead';
import { WeatherSince } from './WeatherSince';

/**
 * A page that hosts the card somewhere other than over its lake — Latest, as a drawer from the right
 * (`PanelDrawer`, boards 4.5–4.7). The head goes back to the host, Esc and the head call the host's
 * close, and the card declares no map: the host owns whether the region map shows.
 */
export interface ReportPanelHost {
  /** What the head goes back to: "Latest". */
  backTo: string;
  /** Esc and the head. The host navigates (the card is still a URL: `?report=`). */
  onClose: () => void;
  /** The thickness the host's list is asked for, so a converted figure here is the one its card had. */
  askedCm?: number | undefined;
}

/**
 * The full map beside a column, near enough, px: which part of a lake a report is about is a matter of its shape,
 * and mustn't change as the window does.
 */
const MAP_SHAPE = { width: 800, height: 800 };

/** A lake's outline, or `null` for one that has none to draw. */
function waterOf(shape: GeoJSON.Geometry | undefined) {
  return shape?.type === 'Polygon' || shape?.type === 'MultiPolygon' ? shape : null;
}

/**
 * `/report/$id` (boards 2.4/2.5): the report as an inset card over its lake. Reads the report
 * (visibility-checked server-side), its post's words, its author, its photos and its path; frames
 * the lake on the map with the path and the photo pins (`panelMapSpec`); and wires the thumbs, the
 * flag, the comments, and the author's own edit and delete.
 */
export function ReportPanel({ reportId, host }: { reportId: string; host?: ReportPanelHost }) {
  const rid = reportId as Id<'reports'>;
  const now = useMemo(() => Date.now(), []);
  const report = useQuery(api.reports.get, useSignedInArgs({ reportId: rid }));
  // The link's id may be mistyped, and only `get` answers that with `null`: every other read keyed
  // on it waits for the report, or the server refuses the call and the page crashes.
  const found = report ? { reportId: rid } : 'skip';
  const post = useQuery(api.posts.getForReport, useSignedInArgs(found));
  const body = useQuery(api.waterBodies.get, report ? { waterBodyId: report.waterBodyId } : 'skip');
  const authors = useQuery(
    api.profiles.publicByIds,
    useSignedInArgs(report ? { profileIds: [report.authorId] } : 'skip'),
  );
  // An accident's time (D503) and the day a spot held them (D659) are told on the lake's clock, and only
  // a report with one asks for it.
  // What it may say of thickness: the list, its letters and both maps are all of this, and never of more (D728).
  const thickness = useMemo(() => (report ? shownThickness(report) : undefined), [report]);
  const saysHeld = !!thickness?.readings.some((r) => r.supportable !== undefined);
  const lakeZone = useQuery(
    api.waterBodies.timeZone,
    report && (report.accident !== undefined || saysHeld)
      ? { waterBodyId: report.waterBodyId }
      : 'skip',
  );
  const setRescue = useMutation(api.accidents.setRescue);
  const hasPhotos = !!report && report.photoIds.length > 0;
  const photos = useQuery(
    api.photos.getUrls,
    useSignedInArgs(hasPhotos ? { reportId: rid } : 'skip'),
  );
  const track = useQuery(api.gpsActivities.getForReport, useSignedInArgs(found));
  // What they found at the launch or the lot. Drawn when it arrives: until then it isn't known.
  const access = useQuery(api.accessAlerts.forReport, useSignedInArgs(found));
  const hazards = useQuery(api.hazards.listForReport, useSignedInArgs(found));
  // What it said of hazards that were already on the map.
  const answers = useQuery(api.hazardAnswers.inReport, useSignedInArgs(found));
  // And what its lake has besides: the author's other marks that day, everybody's now, an accident (D655).
  // Asked with the report and not after it, so a warning is there when the words are. It takes any id, and
  // the report shows in full without it.
  const aroundRead = useSpareRead(api.hazards.aroundReport, useSignedInArgs({ reportId }));
  const around = answerOf(aroundRead);
  const lotUnnamed = report !== undefined && report !== null && access?.parkedAt?.name === null;
  // Which lot, in words. Where that can't be read, they parked at one of the lake's.
  const lotsRead = useSpareRead(
    api.accessPoints.accessForBody,
    lotUnnamed ? { waterBodyId: report.waterBodyId } : 'skip',
  );
  const lots = answerOf(lotsRead);
  // For that lot, and for what an open photo was taken near: each hazard comes with its place already said.
  // The report is whole without them too.
  const [photoOpened, setPhotoOpened] = useState(false);
  const landmarksRead = useSpareRead(
    api.landmarks.listForBody,
    report && (lotUnnamed || (photoOpened && photos?.some(({ coord }) => coord !== undefined)))
      ? { waterBodyId: report.waterBodyId }
      : 'skip',
  );
  const landmarks = answerOf(landmarksRead);
  // Who the viewer blocked themselves (D719): a blocked author's report dims, never hides (D3).
  const me = useQuery(api.profiles.current, {});
  const units = useUnits();
  const blockedIds = useQuery(api.blocks.blockedUserIds, me ? {} : 'skip');
  const isOwn = !!me && !!report && me._id === report.authorId;
  // Only the author's own report has a number to show (D170); everyone else would hold a live
  // query that can only ever say 0.
  const answered = useQuery(api.bounties.answeredByMyReport, isOwn ? { reportId: rid } : 'skip');
  // What stays on the lake's page if they delete it, for the question that asks.
  const accessLeft = useQuery(
    api.accessAlerts.leftByReport,
    useSignedInArgs(isOwn ? { reportId: rid } : 'skip'),
  );

  // Which way a lot with no name lies, or a hazard near nothing with one.
  const sides = useLakeSides(body?.available ? body.body : null);
  const frame = lotUnnamed ? sides() : null;

  // The map follows the lake by its *survivor* id (what the map's features carry, D36).
  const bodyId = body?.available ? body.body._id : report?.waterBodyId;
  // Convex hands back the same object until the data changes, so these hold still between renders.
  const track$ = useMemo(() => trackOverlay(reportId, track), [reportId, track]);
  const photos$ = useMemo(() => photosOverlay(reportId, photos), [reportId, photos]);
  const askedCm = host?.askedCm;
  const readings = useMemo(
    () => placedReadings(thickness?.readings, units, askedCm),
    [thickness, units, askedCm],
  );
  const readings$ = useMemo(() => readingsOverlay(reportId, readings), [reportId, readings]);
  // Over Latest there's no map, and the report has a picture of it instead.
  const water =
    body === undefined ? undefined : body?.available ? waterOf(body.body.polygon) : null;
  // Numbered as their pins are, and only beside a map that has them: not where the map can't draw.
  const mapIsUp = useMapInstance().map !== null;
  const [pictureAlone, setPictureAlone] = useState(false);
  const mapUp = host === undefined ? mapIsUp : water != null && !pictureAlone;
  const hosted = host !== undefined;
  // The picture leaves out a photo taken far from the lake, and so its number.
  const reach = useMemo(
    () => (hosted && water ? reachOf(polygonBBox(water)) : null),
    [hosted, water],
  );
  const numbered = useMemo(() => {
    const numbers = photoNumbers(mapUp ? photos : undefined);
    return (photos ?? []).map((photo) => {
      const there = reach === null || (photo.coord !== undefined && isWithin(reach, photo.coord));
      const pin = there ? numbers.get(photo.photoId) : undefined;
      const place = photoPlace(photo.coord, landmarks);
      return {
        ...photo,
        ...(pin !== undefined ? { pin } : {}),
        ...(place !== undefined ? { place } : {}),
      };
    });
  }, [mapUp, photos, landmarks, reach]);
  const author = report ? (authors?.[report.authorId] ?? null) : null;
  // The map's key for the line: only once it knows whose track it is, so the author's own never reads
  // as someone else's first.
  const keyTitle =
    me === undefined || authors === undefined
      ? null
      : trackKeyTitle({
          own: isOwn,
          displayName: author?.displayName ?? null,
          ...(author?.deleted ? { deleted: true } : {}),
        });
  const credit = track?.credit;
  const trackClipped = track?.clipped === true;
  // The lake's, as the map under the card draws them, for what it frames and says with none of them on it. Over
  // another page, the picture reads them itself.
  const lakeRead = useSpareRead(
    api.hazards.listForBody,
    !hosted && body?.available ? { waterBodyId: body.body._id } : 'skip',
  );
  // And what it's known for every season, which both draw: with any, or not knowing, none isn't what's known (D3).
  const featuresRead = useSpareRead(
    api.bodyFeatures.listForBody,
    body?.available ? { waterBodyId: body.body._id } : 'skip',
  );
  const features = answerOf(featuresRead);
  const phone = useIsPhone();
  const bodyBbox = body?.available ? body.body.bbox : undefined;
  const spot = useMemo(
    () => (report?.accident === undefined ? null : accidentSpotOf(hazards, now, units)),
    [report?.accident, hazards, now, units],
  );
  const listed = useMemo(
    () => new Set<string>([...(hazards ?? []), ...(around?.also ?? [])].map(({ id }) => id)),
    [hazards, around],
  );
  const loading = usePanelLoadingSpec();
  // What the map goes to: what the report drew, and the hazards it lists. On a phone always, over its sheet.
  // Beside a column, only where that's the part of a big lake its picture goes in to (`undefined` otherwise: the
  // lake's own frame, and it's where it was, opened from the lake). Until all of that is read the map stays
  // where it is, or it would go to the lake and then again to the track.
  const fit = useMemo<MapFit | null | undefined>(() => {
    const known =
      body !== undefined &&
      track !== undefined &&
      (photos !== undefined || !hasPhotos) &&
      hazards !== undefined &&
      aroundRead !== undefined &&
      (lakeRead !== undefined || !body?.available);
    if (!known) return loading.fit;
    const onLake = answerOf(lakeRead) ?? [];
    const went = spotOverlay(reportId, spot?.coord);
    if (!phone) {
      if (!water) return undefined;
      const drew = { track: track$, photos: photos$, readings: readings$, spot: went };
      const part = partOfLake({ water, hazards: onLake, listed, ...drew, ...MAP_SHAPE });
      return cardFit(`report:${reportId}`, part);
    }
    // Where someone went through is in the frame too. Alone it isn't one: the lake says where it is.
    const skated =
      overlaysBox(bodyBbox, track$, photos$, readings$) &&
      overlaysBox(bodyBbox, track$, photos$, readings$, went);
    return cardFit(
      `report:${reportId}`,
      skated ? withListed(skated, onLake, listed, bodyBbox) : bodyBbox,
    );
  }, [
    phone,
    loading.fit,
    reportId,
    track,
    photos,
    hasPhotos,
    hazards,
    aroundRead,
    lakeRead,
    listed,
    body,
    bodyBbox,
    water,
    track$,
    photos$,
    readings$,
    spot,
  ]);
  // All at once, so it's drawn once: in the frame it will keep, and with whose track it is under it. What's
  // around the report only widens that frame, so a refusal is enough: then it says there may be more hazards.
  const pictureKnown =
    hosted &&
    track !== undefined &&
    (photos !== undefined || !hasPhotos) &&
    hazards !== undefined &&
    answers !== undefined &&
    aroundRead !== undefined &&
    featuresRead !== undefined &&
    (track === null || keyTitle !== null);
  // One with no name is *this lake* in a sentence, as the phone has it.
  const named = (body?.available && body.body.name) || 'this lake';
  const accidentHere = useMemo(
    () =>
      around?.accident === undefined
        ? null
        : {
            reportId: around.accident.reportId,
            line: accidentHereLine(around.accident, around.accident.timeZone, now, `on ${named}`),
          },
    [around, now, named],
  );
  // All that its *Hazards* lists, and what it and its page say of the ice: one answer, for both of its maps.
  const told = useMemo<ReportTold | null>(
    () =>
      report && hazards !== undefined && answers !== undefined && aroundRead !== undefined
        ? {
            report,
            listed: [
              ...hazards,
              ...answers,
              ...(around?.also ?? []),
              ...(isOwn ? sightingsTakenBack(report) : []),
            ],
            thinIceMarked: around?.thinIceMarked === true,
            accidentHere: accidentHere?.line ?? null,
          }
        : null,
    [report, hazards, answers, aroundRead, around, accidentHere, isOwn],
  );
  // Until it's read, as if it is.
  const lakeThere = body?.available !== false;
  // The same words with its full map as under its picture, which led here: in the map's key, or on a phone in
  // the card, whose map has nothing over it.
  const unsure = aroundRead instanceof Error || featuresRead instanceof Error;
  const hazardWords = useMemo(() => {
    if (!lakeThere) return null;
    if (lakeRead === undefined || featuresRead === undefined || told === null) return LOADING_MAP;
    const known = {
      shown: answerOf(lakeRead)?.length ?? 0,
      outside: 0,
      unsure: unsure || lakeRead instanceof Error,
      told,
      features: { types: (features ?? []).map(({ type }) => type) },
      readings: { dots: readingsOf(readings$) },
    };
    return known.shown > 0 ? null : (footLine(known) ?? noneLine(known));
  }, [lakeThere, lakeRead, featuresRead, features, told, unsure, readings$]);
  const pictured = useMemo<PictureDrawn | undefined>(
    () =>
      pictureKnown && told !== null
        ? {
            track: track$,
            photos: photos$,
            readings: readings$,
            spot: spotOverlay(reportId, spot?.coord),
            openHazardId: spot?.drawn ? spot.story.hazardId : null,
            listed,
            unsure,
            told,
            features: features ?? [],
            trackKey: keyTitle === null ? null : { title: keyTitle },
            trackClipped,
          }
        : undefined,
    [
      pictureKnown,
      told,
      track$,
      photos$,
      readings$,
      reportId,
      spot,
      listed,
      unsure,
      features,
      keyTitle,
      trackClipped,
    ],
  );
  const { behind, source } = usePanelDoor(loading.focus);
  const { subAreaId, name: bayName } = useBayBehind(behind, bodyId);
  const spec = useMemo(
    () =>
      hosted
        ? HIDDEN_MAP_SPEC
        : bodyId === undefined
          ? report === undefined
            ? loading
            : PANEL_LOADING_SPEC
          : panelMapSpec(bodyId, {
              ...(subAreaId !== undefined ? { subAreaId } : {}),
              // Picked out among the lake's hazards, as its own page does.
              ...(spot?.drawn ? { hazardId: spot.story.hazardId } : {}),
              track: track$,
              photos: photos$,
              readings: readings$,
              ...(fit !== undefined ? { fit } : {}),
              hazardWords,
              countsHazards: lakeThere,
              trackKey:
                keyTitle === null
                  ? null
                  : {
                      title: trackTitle(keyTitle, trackClipped),
                      ...(credit !== undefined ? { credit } : {}),
                    },
            }),
    [
      hosted,
      report,
      loading,
      bodyId,
      subAreaId,
      spot,
      track$,
      photos$,
      readings$,
      lakeThere,
      keyTitle,
      credit,
      trackClipped,
      fit,
      hazardWords,
    ],
  );
  // A photo's pin on the map opens it here, in the report's own viewer.
  const photoOpener = useRef<OpenCardPhoto>(null);
  useMapSpec(spec, { onOpenPhoto: (photoId, pin) => photoOpener.current?.(photoId, pin) });

  usePanelViewed('report_viewed', reportId);
  const loaded = report !== undefined;
  const lake = useMemo(
    () =>
      bodyId === undefined
        ? loaded
          ? null
          : undefined
        : { bodyId, ...(subAreaId !== undefined ? { subAreaId } : {}) },
    [loaded, bodyId, subAreaId],
  );
  // Opened from this report's picture over another page, it goes back to it there.
  const over = usePanelOver();
  const lakeClose = useClosePanel(lake, behind, host === undefined ? over : null);
  const close = host?.onClose ?? lakeClose;
  // Deleted here, it reads as gone before the page has been left. That's no news to its author.
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const deleting = deletingId === reportId;
  const navigate = useNavigate();
  const leaveForList = useLeaveForList();
  /** The report this card is showing, and none once it's closed. */
  const showing = useRef<string | null>(null);
  useEffect(() => {
    showing.current = reportId;
    return () => {
      showing.current = null;
    };
  }, [reportId]);
  // Back to their own list if that's where it was opened from, and else to where the card closes to.
  // Somewhere else by the time the answer's in, they stay there.
  const leaveDeleted = () => {
    if (showing.current !== reportId) return;
    if (source === 'profile' && host === undefined && me)
      void navigate({ to: '/u/$username', params: { username: me.username }, replace: true });
    else if (over !== null && host === undefined) leaveForList();
    else close();
  };
  // Thousands of ponds have no name (it's stored empty): the card says so, never a blank title.
  const lakeName = body?.available ? waterBodyDisplayName(body.body.name) : null;
  const page = host?.backTo ?? over;
  const backTo = page ?? (bayName === null ? lakeName : (bayName ?? null));

  // Hosted, it's the page's drawer; over its lake, the inset card. Same contract, same mechanics.
  const Card = hosted ? PanelDrawer : InsetCard;
  const common = {
    onClose: close,
    returnKey: panelTriggerKey('report', reportId),
    label: 'Report',
  };

  if (report === undefined || (report === null && deleting)) {
    return (
      <Card {...common} backTo={page}>
        <PanelLoading />
      </Card>
    );
  }
  if (report === null) {
    return (
      <Card {...common} backTo={page ?? 'Explore'}>
        <ReportGone reportId={reportId} />
      </Card>
    );
  }

  const authorBlocked = (blockedIds ?? []).includes(report.authorId);
  const leaving = isLeaving(me);
  const duration = timeOnIce(report);
  const pastSeason = seasonOf(report.skateEndTime) !== seasonOf(now);
  const snow = report.snow ? describeSnow(report.snow, units) : null;
  // Whose marks those are. Held until it's known, so no name comes or goes as it's read. Nobody the
  // reader blocked is named, or who has left: the hazard's own page doesn't name them either (D32). Staff are
  // told whoever they've blocked, as they are there (D37).
  const staff = can(me?.role, 'content.read', me ?? {});
  const nameable = author === null || author.deleted || (authorBlocked && !staff) ? null : author;
  const markedBy: MarkedBy | null =
    me === undefined || authors === undefined || (me && blockedIds === undefined)
      ? null
      : isOwn
        ? { own: true }
        : { name: nameable?.displayName ?? null };
  const timeZone = lakeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  // `undefined` until it's known whom and when: then the readings wait for it, as the hazards do.
  const held =
    markedBy === null || lakeZone === undefined
      ? undefined
      : heldWords(report, {
          own: isOwn,
          author: nameable,
          // A lake whose own isn't known yet is told by the server's, as in the group email: never by the
          // reader's, or one skate would be on two days.
          timeZone: lakeZone ?? GROUP_SHARE_TIME_ZONE,
          now,
        });
  const lines = reportPageHazards(
    hazards ?? [],
    answers ?? [],
    // After the ones above them, or the words over them would change as the rest is read.
    markedBy === null || hazards === undefined || answers === undefined ? undefined : around,
    now,
    { own: isOwn, units, place: { frame: sides } },
  );
  const takenBack = isOwn ? sightingsTakenBack(report) : [];
  const thin = thinIceOf(thickness);
  // Counted only once everything this report lists is in, or the number would drop as it's read.
  const others =
    hazards === undefined || answers === undefined
      ? null
      : aroundRead instanceof Error
        ? unreadHazardsLine(lines.length, named)
        : around === undefined
          ? null
          : otherHazardsLine({
              onLake: around.onLake,
              listed: [...hazards, ...answers, ...around.also].map((hazard) => hazard.id),
              atLeast: around.onLakeCapped === true,
              lakeName: named,
            });
  // Skated in several, it's about no one of them, and its links open the whole lake.
  const reportBay = (report.subAreaIds?.length ?? 0) > 1 ? undefined : report.subAreaId;
  const audience = shownAudience(report);
  const quality = shownQuality(report);
  const data: ReportPanelData = {
    reportId,
    title: formatLocationLine({
      ...(report.subAreaName !== undefined ? { subAreaName: report.subAreaName } : {}),
      ...(report.subAreaNames !== undefined ? { subAreaNames: report.subAreaNames } : {}),
      bodyName: lakeName ?? 'Report',
    }),
    when: [
      dayLabel(report.skateEndTime, now),
      // The only time given may be when someone went in, and *What happened* says that.
      endIsAccidentTime(report)
        ? null
        : `${seenOffIce(report.observedFrom) ? 'seen' : 'off the ice'} ${clockLabel(report.skateEndTime)}`,
      duration !== null ? `on the ice ${duration}` : null,
      // A past season still resolves by permalink (D63), and says which winter it's from.
      pastSeason ? `from the ${formatSeason(seasonOf(report.skateEndTime))} season` : null,
      report.editedAt !== undefined ? 'edited' : null,
    ]
      .filter((part): part is string => part !== null)
      .join(' · '),
    author:
      author === null
        ? null
        : {
            displayName: author.displayName,
            username: author.username,
            ...(author.profileImageUrl !== undefined
              ? { profileImageUrl: author.profileImageUrl }
              : {}),
            ...(author.deleted ? { deleted: true as const } : {}),
          },
    authorBlocked,
    claims: {
      accidentLabel: report.accident !== undefined ? ACCIDENT_MARK : null,
      suitabilityLabel: audience ? SUITABILITY_LABELS[audience] : null,
      isDontGo: audience === 'dont_go',
      qualityLabel: quality ? SKATE_QUALITY_LABELS[quality] : null,
      vantageLabel:
        report.observedFrom && report.observedFrom !== 'on_ice'
          ? OBSERVED_FROM_LABELS[report.observedFrom]
          : null,
      // Two sightings that read the same are said once.
      sightingLabels: describeSightings(report, report.bayNames),
      conflicting: report.conflicting === true,
    },
    // Held until the author and the lake's clock are both in, so no name or hour changes as it's read.
    accident:
      report.accident === undefined || authors === undefined || lakeZone === undefined
        ? null
        : accidentStory(report.accident, {
            skateEndTime: report.skateEndTime,
            authorName: author === null || author.deleted ? null : author.displayName,
            timeZone,
            now,
            gear: report.thinIceContext?.gear,
            spot: spot?.story ?? null,
          }),
    ...(post?.title !== undefined ? { postTitle: post.title } : {}),
    ...(post?.body !== undefined ? { postBody: post.body } : {}),
    hazards: lines,
    ...(markedBy !== null
      ? {
          alsoMarked: alsoMarkedLabel(markedBy, {
            first: takenBack.length === 0 && lines.every((line) => line.also === true),
          }),
        }
      : {}),
    lake:
      bodyId === undefined || body === undefined
        ? null
        : {
            bodyId,
            ...(reportBay !== undefined ? { subAreaId: reportBay } : {}),
            others,
            none: phone ? noneInCard(hazardWords, told) : null,
            accident: accidentHere,
          },
    takenBack,
    iceTypes: report.iceTypes.map((chip) => wordChip(chip, report.bayNames)),
    surfaceTags: report.surfaceTags.map((chip) => wordChip(chip, report.bayNames)),
    thinIce: thin ?? (around?.thinIceMarked && markedBy !== null ? { markedBy } : null),
    thickness: (saysHeld && held === undefined ? [] : (thickness?.readings ?? [])).flatMap(
      (reading, i) => {
        const words = thicknessReadingLine(
          reading,
          report.bayNames,
          units,
          undefined,
          held,
          askedCm,
        );
        return words ? [{ words, ...(mapUp ? { mark: readings[i] ?? null } : {}) }] : [];
      },
    ),
    thicknessTested: thicknessCountLine(thickness, report.bayNames),
    thinIceContext: thinIceContextLine(
      shownThinIceContext(report.thinIceContext, report.observedFrom),
      {
        gearSaid: report.accident !== undefined,
      },
    ),
    snow,
    conditions: report.conditions ? formatConditions(report.conditions, units) : [],
    conditionsSource: conditionsSourceLine(report.conditions?.source),
    access: access
      ? {
          found: accessFound(access),
          notes: access.notes,
          gotOn: gotOnLine(access),
          parked:
            access.parkedAt?.name !== null
              ? parkedLine(access)
              : // Said once it's known where that is, so the words don't change as they're read.
                lotsRead === undefined || landmarksRead === undefined || body === undefined
                ? null
                : parkedLine(
                    access,
                    lotSpot(access.parkedAt.id, lots?.parking ?? [], {
                      landmarks: landmarks ?? [],
                      frame,
                    }),
                  ),
          hidden: hiddenAccessLine(access, isOwn),
        }
      : null,
    ...(isOwn && report.showPutIn === false ? { accessKeptBack: true as const } : {}),
    ...(report.notes !== undefined ? { notes: report.notes } : {}),
    siblings: (post?.siblings ?? []).map((s) => ({
      ...s,
      bodyName: waterBodyDisplayName(s.bodyName),
    })),
    photos: numbered,
    trackClipped,
    ...(track?.credit !== undefined ? { credit: track.credit } : {}),
    bountiesAnswered: answered ?? 0,
  };

  // The weather since: once the report is some hours old, and gone again past a couple of weeks.
  const strip = reportStripState(report.skateEndTime, now);
  const weather =
    strip.kind === 'strip' ? (
      <WeatherSince
        // Its window starts when they came off the ice: an edit that moves that asks again.
        key={report.skateEndTime}
        reportId={reportId}
        label="Weather since this report"
        from={report.skateEndTime}
        since={`Since ${sinceLabel(report.skateEndTime, now)}`}
      />
    ) : undefined;

  const canChange = isOwn && report.moderationStatus === 'visible' && !leaving;
  const saveRescue = async (rescue: string | null): Promise<boolean> => {
    try {
      await setRescue({ reportId: rid, rescue });
      return true;
    } catch (error) {
      if (!toastServerRefusal(error))
        toast({ title: ACCIDENT_WEB_WORDS.rescueFailed, tone: 'bad' });
      return false;
    }
  };

  const foot =
    isOwn && me ? (
      canChange ? (
        <OwnActions
          reportId={reportId}
          onDeleting={(on) => setDeletingId(on ? reportId : null)}
          onDeleted={leaveDeleted}
          leaves={
            accessLeft === undefined || hazards === undefined || answers === undefined
              ? null
              : {
                  access: accessLeft ?? { count: 0, kept: 0 },
                  hazards: hazards.filter((hazard) => onTheMap(hazard, now)),
                  // Folded into one it put up itself, that's the one that's said to stay. One they've
                  // answered about again since isn't this report's to leave.
                  answers: answers.filter(
                    (hazard) =>
                      hazard.againAt === undefined &&
                      onTheMap(hazard, now) &&
                      !hazards.some((filed) => filed.id === hazard.id),
                  ),
                }
          }
        />
      ) : undefined
    ) : (
      <>
        <RatingsRow targetType="report" targetId={reportId} canRate={!!me && !leaving} />
        {me ? (
          <span className="ml-auto">
            <FlagDialog target="report" targetId={reportId} />
          </span>
        ) : null}
      </>
    );

  return (
    <Card {...common} backTo={backTo} foot={foot}>
      <ReportPanelView
        data={data}
        {...(host !== undefined
          ? {
              picture: (
                <ReportPicture
                  reportId={reportId}
                  waterBodyId={bodyId ?? report.waterBodyId}
                  lake={named}
                  over={host.backTo}
                  water={water}
                  drawn={pictured}
                  onAlone={setPictureAlone}
                />
              ),
            }
          : {})}
        photoOpener={photoOpener}
        onPhotoOpened={() => setPhotoOpened(true)}
        weather={weather}
        flagPhoto={me && !isOwn ? flagPhoto : undefined}
        share={canChange && report.postId ? <GroupShare postId={report.postId} /> : undefined}
        {...(canChange ? { onSaveRescue: saveRescue } : {})}
        comments={
          <Comments
            reportId={reportId}
            now={now}
            {...(report.accident !== undefined ? { note: ACCIDENT_COMMENT_NOTE } : {})}
          />
        }
      />
      {me && !isOwn ? (
        <ModeratorTools reportId={reportId} postId={report.postId ?? null}>
          {report.accident !== undefined ? <AccidentTools reportId={reportId} /> : null}
        </ModeratorTools>
      ) : null}
    </Card>
  );
}

/**
 * A moderator's levers on the report and its post (D32, D205): takedown and the edit history. Each
 * renders nothing for anyone else, so the section only appears for a moderator. They keep the old
 * console's skin until the console's report tools replace them.
 */
function ModeratorTools({
  reportId,
  postId,
  children,
}: {
  reportId: string;
  postId: string | null;
  children?: ReactNode;
}) {
  return (
    <div
      data-slot="report-moderator"
      className="flex flex-wrap items-center gap-(--space-1) empty:hidden"
    >
      <ModeratorActions targetType="report" targetId={reportId} />
      {postId !== null && (
        <ModeratorActions targetType="post" targetId={postId} label="Moderate post" />
      )}
      <RevisionHistory targetType="report" targetId={reportId} />
      {postId !== null && <RevisionHistory targetType="post" targetId={postId} />}
      {children}
    </div>
  );
}

/**
 * Staff's levers on an accident report (D503), here because this is where one is read when nobody has
 * flagged it. The buttons, and where the author has moved the spot: how everyone is stays on the console,
 * unless they show it to everyone.
 */
function AccidentTools({ reportId }: { reportId: string }) {
  const { canModerate } = useRole();
  const told = useQuery(
    api.accidents.forStaff,
    useSignedInArgs(canModerate ? { reportId: reportId as Id<'reports'> } : 'skip'),
  );
  if (!canModerate || !told) return null;
  return (
    <>
      {told.spotMoves.length > 0 && (
        <div className="flex flex-col gap-(--space-0_5) text-assist text-fg1">
          <span className="text-fg2">{ACCIDENT_ADMIN_WORDS.spotMoved}</span>
          <SpotMoves moves={told.spotMoves} />
        </div>
      )}
      <AccidentStaffActions reportId={reportId} accident={told.accident} canStrip={told.inStrip} />
    </>
  );
}
