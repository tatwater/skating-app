import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import {
  ALSO_A_KNOWN_FEATURE,
  accidentPinLine,
  consensusSummary,
  crossingOffMapBadge,
  crossingOffMapNote,
  DEFAULT_REMOVAL_THRESHOLD,
  disputedNote,
  evidenceClause,
  formatSeason,
  freshnessLabel,
  type HazardShape,
  type HazardVerdict,
  hazardDetailLine,
  hazardReportedBy,
  hazardReporter,
  hazardTypeLabel,
  hazardWordsNow,
  healingBadge,
  healingNote,
  isLeaving,
  isPassageMarker,
  movedLine,
  ownAnswerLine,
  seasonOf,
  stalenessCaveat,
  tellHazardsApart,
  waterBodyDisplayName,
} from '@skating/core';
import { useMutation, useQuery } from 'convex/react';
import { useMemo, useState } from 'react';

import { useAnalytics, type HazardVerdict as VerdictEvent } from '@/lib/analytics';
import { toastServerRefusal } from '../../../lib/limitToast';
import { sending, useSendingOneOf } from '../../../lib/sends';
import { useSignedInArgs } from '../../../lib/signedInArgs';
import { useUnits } from '../../../lib/units';
import { useIsPhone } from '../../../lib/usePhoneLayout';
import { HazardModeratorControls } from '../../admin/HazardModeratorControls';
import { RevisionHistory } from '../../RevisionHistory';
import { useLakeSides } from '../lake/useLakeSides';
import { PANEL_LOADING_SPEC, panelMapSpec, strayHazardFit } from '../map/mapSpec';
import { useMapSpec, usePanelLoadingSpec } from '../map/useMapSpec';
import { useBayBehind } from './bayBehind';
import { FlagDialog, flagPhoto } from './FlagDialog';
import { HazardGone } from './HazardGone';
import { type HazardPanelData, HazardPanelView } from './HazardPanelView';
import { InsetCard, PanelLoading } from './InsetCard';
import {
  panelTriggerKey,
  useClosePanel,
  usePanelDoor,
  usePanelViewed,
  useReportBehind,
} from './panelNavigation';
import { hazardCardFit } from './panelPhoneFit';
import { agoInSentence, dayInSentence, dayLabel, hazardSentence, hazardWhen } from './panelTime';
import { RatingsRow } from './RatingsRow';
import { ReshapeHazard } from './ReshapeHazard';
import { TakeBackHazard } from './TakeBackHazard';
import { WeatherSince } from './WeatherSince';

/**
 * The verdict as the analytics taxonomy names it (D240) — the author's own claim, as labeled:
 * "Healing — still unsafe" is `healing`, "Nothing here — never was" is `never_was`.
 */
export const VERDICT_EVENT: Readonly<Record<HazardVerdict, VerdictEvent>> = {
  still_there: 'still_there',
  healing_unsafe: 'healing',
  fully_healed: 'fully_healed',
  never_existed: 'never_was',
};

const VERDICTS = Object.keys(VERDICT_EVENT) as HazardVerdict[];

/**
 * `/hazard/$id` (boards 2.1–2.3): the hazard as an inset card over its lake. Reads the hazard, its
 * photos, its reporter and who confirmed it; brackets its mark on the map (`panelMapSpec` with the
 * hazard focused); and takes a verdict through `hazardConfirmations.confirm`.
 */
export function HazardPanel({ hazardId, action }: { hazardId: string; action?: 'confirm' }) {
  const hid = hazardId as Id<'hazards'>;
  const now = useMemo(() => Date.now(), []);
  const analytics = useAnalytics();
  const hazard = useQuery(api.hazards.get, { hazardId: hid });
  // The link's id may be mistyped, and only `get` answers that with `null`: every other read keyed
  // on it waits for the hazard, or the server refuses the call and the page crashes.
  const found = hazard ? { hazardId: hid } : 'skip';
  const photos = useQuery(api.photos.getHazardUrls, found);
  const body = useQuery(api.waterBodies.get, hazard ? { waterBodyId: hazard.waterBodyId } : 'skip');
  const reporters = useQuery(
    api.profiles.publicByIds,
    useSignedInArgs(hazard?.createdByUserId ? { profileIds: [hazard.createdByUserId] } : 'skip'),
  );
  // The other pins drawn as one outline with this one (D80); empty for nearly every hazard.
  const cluster = useQuery(api.hazards.listClusterMembers, found);
  const confirmations = useQuery(api.hazardConfirmations.listForHazard, found);
  const me = useQuery(api.profiles.current, {});
  // Someone went in here (D503), the day on the lake's clock. The server answers it only while the
  // report behind the pin is up and still says so, and names that report.
  const wentThroughAt = hazard?.wentThroughAt;
  const lakeZone = useQuery(
    api.waterBodies.timeZone,
    hazard && wentThroughAt !== undefined ? { waterBodyId: hazard.waterBodyId } : 'skip',
  );
  const units = useUnits();
  const confirm = useMutation(api.hazardConfirmations.confirm);
  // Not this panel's own: closed and opened again, the answer is still on its way.
  const answering = (verdict: HazardVerdict) => `hazard:${hazardId}:${verdict}`;
  const onItsWay = useSendingOneOf(VERDICTS.map(answering));
  const confirming = VERDICTS.find((verdict) => answering(verdict) === onItsWay) ?? null;
  const [confirmError, setConfirmError] = useState<string | null>(null);
  // Taken back here, it's off the map before the server's answer is in and this page has closed.
  const [takingBack, setTakingBack] = useState(false);

  const bodyId = body?.available ? body.body._id : hazard?.waterBodyId;
  // A pin that isn't on the lake it's filed under frames itself, not the lake (`strayHazardFit`) —
  // otherwise opening it flies the map to a body the skater never clicked and leaves the pin behind.
  const hazardBbox = hazard?.bbox;
  const bodyBbox = body?.available ? body.body.bbox : null;
  const strayFit = useMemo(
    () => strayHazardFit(hazardId, hazardBbox, bodyBbox),
    [hazardId, hazardBbox, bodyBbox],
  );
  // On a phone the mark is framed above the card's sheet (`panelPhoneFit`), its lake or not.
  const phone = useIsPhone();
  const loading = usePanelLoadingSpec();
  const { source, behind } = usePanelDoor(loading.focus);
  const fromMap = source === 'map' || source === 'water_body';
  // Opened from a report on this lake, whose map this is: it's left as it is. Beside a column, from here or from
  // the lake's own list, it goes only to a mark that can't be seen (`reveal`).
  const onThisLake = bodyId !== undefined && loading.focus?.bodyId === bodyId;
  const fromReport = source === undefined && onThisLake;
  // A report may have gone in to its part of the lake (`partOfLake`): that frame is kept, by a pin of its too.
  const heldFrame = onThisLake && loading.fit?.kind === 'bounds' ? loading.fit : undefined;
  const fit = useMemo(
    () =>
      strayFit ??
      (!phone
        ? heldFrame
        : fromReport
          ? null
          : hazardCardFit(`hazard:${hazardId}`, hazardBbox, bodyBbox, fromMap)),
    [strayFit, phone, heldFrame, hazardId, hazardBbox, bodyBbox, fromMap, fromReport],
  );
  // **The camera waits for both reads — the camera, and nothing else.** `bodyId` alone is not
  // enough to frame on: it arrives with the hazard, one round trip before the lake does, and
  // framing the lake in that gap is what sent a skater who clicked a pin on Mascoma to a body near
  // Albany — by the time the lake's box came back and said the two disagree, the map had already
  // flown. So until both boxes are in, the fit is the one the card opened over (`loading.fit`), and
  // the lake's focus and layers stay declared, so the pin the skater just clicked is still drawn
  // while its card loads. Holding the camera is free — it is already wherever they clicked from.
  const framed = hazard !== undefined && body !== undefined;
  const { subAreaId, name: bayName } = useBayBehind(behind, bodyId);
  const spec = useMemo(
    () =>
      bodyId === undefined
        ? hazard === undefined
          ? loading
          : PANEL_LOADING_SPEC
        : panelMapSpec(bodyId, {
            hazardId,
            ...(subAreaId !== undefined ? { subAreaId } : {}),
            ...(framed ? (fit !== undefined ? { fit } : {}) : { fit: loading.fit }),
            // The camera stays as they have it (board 2.1) unless the mark can't be seen there (D650). One pressed on
            // the map was, but a phone's card comes up over it, and may grow after it's framed.
            reveal: framed && (phone || source !== 'map'),
          }),
    [bodyId, subAreaId, framed, hazard, hazardId, fit, loading, source, phone],
  );
  useMapSpec(spec);
  usePanelViewed('hazard_viewed', hazardId);
  const loaded = hazard !== undefined;
  const lake = useMemo(
    () =>
      bodyId === undefined
        ? loaded
          ? null
          : undefined
        : { bodyId, ...(subAreaId !== undefined ? { subAreaId } : {}) },
    [loaded, bodyId, subAreaId],
  );
  const close = useClosePanel(lake, behind);
  const report = useReportBehind();
  const frame = useLakeSides(body?.available ? body.body : null);
  const lakeName = body?.available ? waterBodyDisplayName(body.body.name) : null;

  const common = {
    onClose: close,
    returnKey: panelTriggerKey('hazard', hazardId),
    label: 'Hazard',
  };

  if (hazard === undefined || (hazard === null && takingBack)) {
    return (
      <InsetCard {...common} backTo={report}>
        <PanelLoading />
      </InsetCard>
    );
  }
  if (hazard === null) {
    return (
      <InsetCard {...common} backTo={report ?? 'Explore'}>
        <HazardGone hazardId={hazardId} />
      </InsetCard>
    );
  }

  // None where nobody is named to this reader (D730), and then it's never their own.
  const authorId = hazard.createdByUserId;
  const reporter = hazardReporter(authorId, me, reporters) ?? null;
  const isOwn = authorId !== undefined && me?._id === authorId;
  const leaving = isLeaving(me);
  const archived = hazard.status !== 'active';
  const passage = isPassageMarker(hazard.type);
  // Named where the confirmer's profile is public, counted where it isn't (D65); the reporter's own
  // vote is never counted, so never named either (D54).
  const confirmerNames = (confirmations ?? [])
    .filter((c) => c.verdict === 'still_there' && !c.isAuthor && c.displayName !== undefined)
    .map((c) => c.displayName as string);
  const evidence = evidenceClause(
    confirmerNames,
    hazard,
    cluster?.map((member) => member.reporterName),
  );
  // What this reader said of it themselves, said back to nobody else.
  const own = me ? (confirmations ?? []).find((c) => c.userId === me._id) : undefined;
  const answered =
    own === undefined
      ? undefined
      : ownAnswerLine(own.verdict, hazard.type, {
          day: dayInSentence(own.createdAt, now),
          isAuthor: isOwn,
          more: Math.max(1, DEFAULT_REMOVAL_THRESHOLD - hazard.goneCount),
        });
  const healing = hazard.healingState === 'healing_unsafe';
  const disputed = hazard.healingState === 'disputed';

  const notes: string[] = [];
  if (seasonOf(hazard.firstReportedAt) !== seasonOf(now)) {
    notes.push(
      `From the ${formatSeason(seasonOf(hazard.firstReportedAt))} season. It isn’t on the map this winter.`,
    );
  }
  if (hazard.expired) notes.push(crossingOffMapNote(hazard));
  if (cluster && cluster.length > 1) {
    notes.push(consensusSummary(hazard.clusterReporterCount ?? cluster.length, cluster.length));
  }
  if (hazard.promotedFeatureType !== undefined) notes.push(ALSO_A_KNOWN_FEATURE);
  if (hazard.freshness !== 'fresh') notes.push(stalenessCaveat(hazard.type, hazard.healingState));
  // A disputed crossing outranks a healing note: it's the stronger claim (D64).
  if (disputed) notes.push(disputedNote());
  else if (healing) notes.push(healingNote(hazard.type));

  const badges = [
    hazard.provisional ? 'Unconfirmed' : null,
    disputed ? 'Disputed' : null,
    healing ? healingBadge(hazard.type) : null,
    passage ? 'Crossing point' : null,
    hazard.expired ? crossingOffMapBadge(hazard) : null,
    archived ? 'Retired' : null,
  ].filter((b): b is string => b !== null);

  // Where the pin is in the lake's own words: its bay and the nearest named landmark, as `hazards.get` has it.
  const told = tellHazardsApart(
    [
      {
        id: hazardId,
        type: hazard.type,
        placeLine: hazard.placeLine ?? hazard.subAreaName,
        fromLandmark: hazard.fromLandmark,
        bbox: hazard.bbox,
        ...(hazard.geometry ? { shape: hazard as unknown as HazardShape } : {}),
        clippedFootprint: hazard.clippedFootprint,
      },
    ],
    { frame },
    units,
  ).get(hazardId);
  const data: HazardPanelData = {
    hazardId,
    type: hazard.type,
    title: hazardTypeLabel(hazard.type),
    bodyId: bodyId ?? hazard.waterBodyId,
    bodyName: lakeName,
    ...(told?.where !== undefined ? { subAreaName: told.where } : {}),
    accident:
      wentThroughAt !== undefined && lakeZone !== undefined
        ? {
            line: accidentPinLine(
              wentThroughAt,
              lakeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
              now,
            ),
            reportId: hazard.wentThroughReportId ?? null,
          }
        : null,
    freshnessLabel: freshnessLabel(hazard.freshness),
    fresh: hazard.freshness === 'fresh',
    badges,
    reporter:
      reporter === null
        ? null
        : {
            displayName: reporter.displayName,
            username: reporter.username,
            ...(reporter.profileImageUrl !== undefined
              ? { profileImageUrl: reporter.profileImageUrl }
              : {}),
            ...(reporter.deleted ? { deleted: true as const } : {}),
          },
    byline: hazardSentence(hazard, now, {
      reporter: hazardReportedBy(authorId, me, reporters),
      evidence,
    }),
    notes,
    moved: movedLine(hazard, { own: isOwn, accident: wentThroughAt !== undefined }, (ms) =>
      agoInSentence(ms, now),
    ),
    ...(hazard.description !== undefined
      ? { description: hazardWordsNow(hazard.description) }
      : {}),
    photos: photos ?? [],
  };

  const onVerdict = async (verdict: HazardVerdict) => {
    setConfirmError(null);
    try {
      await sending(
        answering(verdict),
        confirm({ hazardId: hid, verdict, via: 'app_open_nearby' }),
      );
      analytics.capture('hazard_verdict_submitted', { verdict: VERDICT_EVENT[verdict] });
    } catch (err) {
      // Web has no offline queue: a vote that didn't land must say so, or the skater walks away
      // believing they warned the next person. A refusal says why in a toast (D268).
      if (!toastServerRefusal(err)) {
        setConfirmError('Not sent. Check your connection and try again.');
      }
    }
  };

  return (
    <InsetCard
      {...common}
      backTo={report ?? (bayName === null ? lakeName : (bayName ?? null))}
      foot={
        <>
          <RatingsRow
            targetType="hazard"
            targetId={hazardId}
            canRate={!!me && !isOwn && !leaving}
          />
          {me ? (
            <span className="ml-auto">
              <FlagDialog target="hazard" targetId={hazardId} />
            </span>
          ) : null}
        </>
      }
    >
      <HazardPanelView
        data={data}
        confirming={confirming}
        confirmError={confirmError}
        flagPhoto={me && !isOwn ? flagPhoto : undefined}
        {...(answered !== undefined ? { answered } : {})}
        {...(action !== undefined ? { action } : {})}
        // A retired marker takes no verdicts, and neither does a leaving account (D62): withholding
        // the handler removes the control rather than leaving it to be pressed and refused.
        // Nor a crossing whose ridge is off the map: an answer wouldn't bring it back.
        {...(archived || leaving || !me || hazard.ridgeGone
          ? {}
          : { onVerdict: (v: HazardVerdict) => void onVerdict(v) })}
        weather={
          // Only an active marker fetches the weather around it.
          archived ? undefined : (
            <WeatherSince
              hazardId={hazardId}
              label="Recent weather here"
              from={hazard.lastConfirmedAt}
              since={`Since ${dayLabel(hazard.lastConfirmedAt, now)}`}
              {...(hazard.snowHidden ? { caveat: 'Possibly snow-hidden.' } : {})}
            />
          )
        }
        {...(isOwn && !leaving
          ? {
              reshape: (
                <ReshapeHazard
                  key={hazard._id}
                  hazardId={hazard._id}
                  waterBodyId={bodyId ?? hazard.waterBodyId}
                  type={hazard.type}
                />
              ),
              takeBack: (
                <TakeBackHazard
                  hazardId={hazard._id}
                  type={hazard.type}
                  which={{
                    label: data.title,
                    detail: hazardDetailLine(told, hazardWhen(hazard, now)),
                    called: told?.called ?? data.title,
                  }}
                  onSending={setTakingBack}
                  onTakenBack={close}
                />
              ),
            }
          : {})}
        moderator={
          me ? (
            <>
              <RevisionHistory targetType="hazard" targetId={hazard._id} />
              <HazardModeratorControls hazardId={hazardId} />
            </>
          ) : undefined
        }
      />
    </InsetCard>
  );
}
