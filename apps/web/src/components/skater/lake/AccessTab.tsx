import { api } from '@skating/convex/api';
import type { Doc, Id } from '@skating/convex/dataModel';
import { type AccessAlertReason, type LatLng, MAX_ACCESS_PHOTOS, sectorFrame } from '@skating/core';
import { useMutation, useQuery } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import type { MultiPolygon, Polygon } from 'geojson';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/kit/button';
import { Section } from '@/components/kit/section-slug';
import { Skeleton } from '@/components/kit/skeleton';
import { toast } from '@/components/kit/toast';
import { useAnalytics } from '@/lib/analytics';
import { useUnits } from '@/lib/units';
import { toastLimitRefusal, toastServerRefusal } from '../../../lib/limitToast';
import { useSignedInArgs } from '../../../lib/signedInArgs';
import { usePhotoDrafts } from '../../usePhotoDrafts';
import { flagPhoto } from '../panels/FlagDialog';
import { pinNames } from '../sheet/pinList';
import {
  AccessAlertBox,
  AccessFindings,
  AccessPhotoStrip,
  AccessProblemPopover,
  DerivedPutInCard,
  ParkingRow,
  PutInCard,
  TakeBackAccess,
} from './access/AccessViews';
import {
  type AccessAlertModel,
  derivedPutIns,
  detectPlatform,
  LOT,
  lotAlerts,
  lotDirections,
  lotRowLine,
  otherParking,
  PUT_INS_PAGE,
  type PutInCardModel,
  putInCards,
} from './access/accessModel';
import { holdInView, putInAt, usePutInAsked } from './access/putInAsked';
import { TabStack } from './ReportsTab';

/**
 * **The Getting there tab (board 1.8).** One card per put-in — core's recommended way in first —
 * with the walk kept apart from any drive, the signs, the lot, the live access alerts and their
 * votes, photos, and directions to the lot (or the put-in). Each card's corner button opens the
 * access-problem popover (the quick path); with no stored launch to report against, "Report an
 * access problem" opens the action pane through `onReportProblem` (`?act=access-problem`).
 *
 * Renders an honest absence when nothing is on file — never a centroid to route into the lake.
 */
export interface AccessTabProps {
  /** The lake (the merge survivor's id). */
  waterBodyId: string;
  /** The bay in view (`?sub=`), when there is one. */
  subAreaId?: string;
  /** The lake's shape, to say which of two launches of one name is which. */
  outline?: Pick<Doc<'waterBodies'>, 'polygon' | 'interiorPoint'>;
  /** Opens the access-problem action over the sidebar (`?act=access-problem`). */
  onReportProblem: () => void;
}

export function AccessTab({ waterBodyId, subAreaId, outline, onReportProblem }: AccessTabProps) {
  const { capture } = useAnalytics();
  const lakeId = waterBodyId as Id<'waterBodies'>;
  const access = useQuery(api.accessPoints.accessForBody, {
    waterBodyId: lakeId,
    ...(subAreaId !== undefined ? { subAreaId: subAreaId as Id<'waterBodySubAreas'> } : {}),
  });
  // The report-derived spots, only asked for when the lake has no stored launch.
  const markers = useQuery(
    api.putIns.listForBody,
    access !== undefined && access.putIns.length === 0 ? { waterBodyId: lakeId } : 'skip',
  );
  const profile = useQuery(api.profiles.current, {});
  // Which of these alerts are the viewer's own: asked apart, so the shared read stays one copy, and
  // only once there is an alert to ask about.
  const mine = useQuery(
    api.accessAlerts.myAlertIdsForBody,
    (access?.alerts ?? []).length > 0 ? { waterBodyId: lakeId } : 'skip',
  );
  const createAlert = useMutation(api.accessAlerts.create);
  const [shown, setShown] = useState(PUT_INS_PAGE);

  const platform = detectPlatform();
  const units = useUnits();
  const named = useNames(lakeId, access, outline);
  const cards = useMemo(
    () =>
      (access ? putInCards(access, platform, Date.now(), new Set(mine ?? []), units) : []).map(
        (card) => ({ ...card, name: named.get(card.id) ?? card.name }),
      ),
    [access, platform, mine, units, named],
  );
  const derived = useMemo(
    () => (markers ? derivedPutIns(markers, platform, Date.now()) : []),
    [markers, platform],
  );
  // A put-in tapped on the map: its card, brought into view, its page of them drawn first.
  const asked = usePutInAsked((s) => s.at);
  const askedId = asked && access ? putInAt(access.putIns, asked)?.id : undefined;
  const askedAt = askedId === undefined ? -1 : cards.findIndex((card) => card.id === askedId);
  const askedSpot = asked && cards.length === 0 ? putInAt(derived, asked)?.key : undefined;
  const askedCard = useRef<HTMLDivElement | null>(null);
  const letGo = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (askedAt < 0 && askedSpot === undefined) return;
    if (askedAt >= shown) return setShown(askedAt + 1);
    letGo.current?.();
    letGo.current = holdInView(askedCard.current);
    usePutInAsked.setState({ at: null });
  }, [askedAt, askedSpot, shown]);
  // One that came and went before its card was drawn isn't kept for another lake's tab.
  useEffect(
    () => () => {
      letGo.current?.();
      usePutInAsked.setState({ at: null });
    },
    [],
  );
  const lots = access ? otherParking(access) : [];
  const moderator = profile?.role === 'moderator' || profile?.role === 'admin';
  const opened = (target: 'parking' | 'put_in') => () => capture('directions_opened', { target });

  if (access === undefined) {
    return (
      <TabStack>
        <Section title="Put-ins" level={2} aria-busy="true">
          <Skeleton className="h-[10rem] w-full" />
          <Skeleton className="h-[6rem] w-full" />
        </Section>
      </TabStack>
    );
  }

  const report = (card: PutInCardModel) => (reason: AccessAlertReason, note: string | undefined) =>
    createAlert({
      targetType: 'put_in',
      putInId: card.id as Id<'putIns'>,
      reason,
      ...(note ? { note } : {}),
    });

  const findings = (alerts: readonly AccessAlertModel[]) =>
    alerts.length === 0 ? null : (
      <AccessFindings alerts={alerts}>
        {(alert, noteBelow) => (
          <ConnectedAlert
            key={alert.id}
            alert={alert}
            moderator={moderator}
            noteBelow={noteBelow}
          />
        )}
      </AccessFindings>
    );

  const nothing = cards.length === 0 && derived.length === 0 && lots.length === 0;
  const pending = cards.length === 0 && markers === undefined;

  return (
    <TabStack>
      {cards.length > 0 && (
        <Section title="Put-ins" level={2} count={cards.length} data-slot="put-ins">
          {cards.slice(0, shown).map((card, i) => (
            <div
              key={card.id}
              ref={(node) => {
                if (node && i === askedAt) askedCard.current = node;
              }}
              data-put-in={card.id}
              // Clear of the tab row, which sticks over what's scrolled to.
              className="scroll-mt-24"
            >
              <PutInCard
                card={card}
                problem={<AccessProblemPopover putInName={card.name} onPost={report(card)} />}
                alerts={findings(card.alerts)}
                photos={
                  <ConnectedPhotos putInId={card.id} name={card.name} always={card.recommended} />
                }
                onDirections={opened(card.directions.target)}
              />
            </div>
          ))}
          {shown < cards.length && (
            <MoreOnScroll onReach={() => setShown((n) => n + PUT_INS_PAGE)} />
          )}
        </Section>
      )}
      {cards.length === 0 && derived.length > 0 && (
        <Section title="Put-ins" level={2} count={derived.length} data-slot="put-ins">
          {derived.map((d) => (
            <div
              key={d.key}
              ref={(node) => {
                if (node && d.key === askedSpot) askedCard.current = node;
              }}
              className="scroll-mt-24"
            >
              <DerivedPutInCard model={d} onDirections={opened('put_in')} />
            </div>
          ))}
        </Section>
      )}
      {lots.length > 0 && (
        <Section title="Parking" level={2} count={lots.length} data-slot="parking">
          <ul className="m-0 list-none p-0">
            {lots.map((lot) => (
              <ParkingRow
                key={lot.id}
                name={named.get(lot.id) ?? lot.name ?? LOT}
                line={lotRowLine(lot)}
                alerts={findings(lotAlerts(access, lot, Date.now(), new Set(mine ?? [])))}
                directions={lotDirections(lot, platform)}
                onDirections={opened('parking')}
              />
            ))}
          </ul>
        </Section>
      )}
      {nothing && !pending && (
        <Section title="Put-ins" level={2} count={0} data-slot="put-ins">
          <p className="m-0 text-row text-fg2 [text-wrap:pretty]">
            No put-ins or parking are on file for this lake yet.
          </p>
        </Section>
      )}
      {cards.length === 0 && !pending && (
        <Button
          size="sm"
          className="self-start"
          data-attr="access-problem-act"
          onClick={onReportProblem}
        >
          Report an access problem
        </Button>
      )}
    </TabStack>
  );
}

/**
 * What each launch and lot is called: its own name, and where it is when another here has the same. The
 * sheet's chips have the same words (`pinNames`). The places are asked for only where two are alike.
 */
function useNames(
  waterBodyId: Id<'waterBodies'>,
  access: FunctionReturnType<typeof api.accessPoints.accessForBody> | undefined,
  outline: AccessTabProps['outline'],
): ReadonlyMap<string, string> {
  const [launches, lots] = useMemo(
    () => [
      (access?.putIns ?? []).map((p) => ({ id: p.id, coord: p.coord, name: p.name ?? 'Put-in' })),
      (access?.parking ?? []).map((p) => ({
        id: p.id,
        coord: p.coord,
        name: p.name ?? LOT,
      })),
    ],
    [access],
  );
  const alike = [launches, lots].some(
    (pins) => new Set(pins.map((p) => p.name)).size < pins.length,
  );
  const landmarks = useQuery(api.landmarks.listForBody, alike ? { waterBodyId } : 'skip');
  return useMemo(() => {
    // Until its places are in, a name alone: words that changed under a reader would name another launch.
    const place =
      landmarks === undefined
        ? null
        : {
            landmarks,
            frame: outline?.polygon
              ? sectorFrame(
                  outline.polygon as Polygon | MultiPolygon,
                  (outline.interiorPoint ?? undefined) as LatLng | undefined,
                )
              : null,
          };
    return new Map<string, string>([...pinNames(launches, place), ...pinNames(lots, place)]);
  }, [launches, lots, landmarks, outline]);
}

/** Reveals the next page of cards when the list's foot scrolls into view (no button, per the board). */
function MoreOnScroll({ onReach }: { onReach: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const latest = useRef(onReach);
  latest.current = onReach;
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      latest.current();
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) latest.current();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return <div ref={ref} aria-hidden="true" data-slot="put-ins-more" className="h-px" />;
}

/** One live alert with its votes, its author's *Take it back*, and a moderator's retract of anyone else's. */
function ConnectedAlert({
  alert,
  moderator,
  noteBelow,
}: {
  alert: AccessAlertModel;
  moderator: boolean;
  noteBelow: boolean;
}) {
  const vote = useMutation(api.accessAlerts.vote);
  const retract = useMutation(api.accessAlerts.retract);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    action()
      .catch(() => setError('Could not send that. Try again.'))
      .finally(() => setBusy(false));
  };
  const id = alert.id as Id<'accessAlerts'>;
  // One a moderator ever stood behind isn't its author's to take back any more (D248).
  const mayTakeBack = useQuery(
    api.accessAlerts.mayTakeBack,
    useSignedInArgs(alert.isOwn && !alert.official ? { accessAlertId: id } : 'skip'),
  );
  return (
    <AccessAlertBox
      alert={alert}
      noteBelow={noteBelow}
      busy={busy}
      error={error}
      onVote={(verdict) => run(() => vote({ accessAlertId: id, verdict }))}
      onRetract={moderator && !alert.isOwn ? () => run(() => retract({ accessAlertId: id })) : null}
      takeBack={
        mayTakeBack === true ? (
          <TakeBackAccess
            reason={alert.reason}
            over={alert.answers.over}
            onTakeBack={async () => {
              try {
                await retract({ accessAlertId: id });
              } catch (err) {
                if (!toastServerRefusal(err))
                  toast({
                    title: 'We couldn’t take that back. Check your connection and try again.',
                    tone: 'bad',
                  });
                return false;
              }
              toast({ title: 'That’s off the lake’s page.' });
              return true;
            }}
          />
        ) : null
      }
    />
  );
}

/**
 * A launch's photos. The strip shows when there are photos, and always on the recommended way in
 * (where the board draws it), so there is a place to add the first one.
 */
function ConnectedPhotos({
  putInId,
  name,
  always,
}: {
  putInId: string;
  name: string;
  always: boolean;
}) {
  const id = putInId as Id<'putIns'>;
  const photos = useQuery(api.accessPoints.listPhotos, { targetType: 'put_in', putInId: id });
  const me = useQuery(api.profiles.current, {});
  const attach = useMutation(api.accessPoints.attachPhoto);
  const detach = useMutation(api.accessPoints.detachPhoto);
  const drafts = usePhotoDrafts();
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Two steps, because the drafts hook reads its list from the last render: the picked files are
  // processed first, and the upload runs once they are on the list.
  const [armed, setArmed] = useState(false);
  const draftCount = drafts.photos.length;
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when picked files land on the list.
  useEffect(() => {
    if (!armed) return;
    setArmed(false);
    // Nothing made it onto the list (every file failed to process): the hook's error says why.
    if (draftCount === 0) {
      setUploading(false);
      return;
    }
    // Reuses the shipped upload pipeline unchanged (checkpointed upload, EXIF stripping, the
    // teardown sweep): commit before the attach, so an unmount mid-attach can't reclaim the rows.
    drafts.setCommitted(true);
    drafts
      .uploadAll()
      .then(async (ids) => {
        // Each photo the launch now holds is handed over as its attach lands — never removed, which
        // would delete the row and blobs the attachment points at. A failure part-way leaves only
        // the unattached ones as drafts, reclaimable once `setCommitted(false)` runs below.
        for (const photoId of ids) {
          await attach({ targetType: 'put_in', putInId: id, photoId });
          drafts.release([photoId]);
        }
        drafts.setCommitted(false);
      })
      .catch((err: unknown) => {
        drafts.setCommitted(false);
        // The hour's photos spent (B07-2): a toast that says when; the picked photos stay.
        if (toastLimitRefusal(err)) return;
        setError(err instanceof Error ? err.message : 'Could not attach those photos');
      })
      .finally(() => setUploading(false));
  }, [armed, draftCount]);

  if (photos === undefined || (photos.length === 0 && !always)) return null;

  const add = (files: FileList) => {
    setUploading(true);
    setError(null);
    const room = MAX_ACCESS_PHOTOS - photos.length;
    drafts
      .addFiles(Array.from(files).slice(0, room))
      .then(() => setArmed(true))
      .catch(() => setUploading(false));
  };

  return (
    <AccessPhotoStrip
      name={name}
      photos={photos.map((p) => ({
        id: String(p.accessPhotoId),
        ...(p.canFlag ? { flagId: p.photoId } : {}),
        thumbUrl: p.thumbUrl ?? null,
        url: p.url,
        canRemove: p.canRemove,
      }))}
      uploading={uploading}
      error={error ?? drafts.error}
      onAdd={add}
      flag={me ? flagPhoto : undefined}
      onRemove={(accessPhotoId) =>
        // The server says who may (`canRemove`), and can still say no: a photo flagged meanwhile.
        void detach({ accessPhotoId: accessPhotoId as Id<'accessPhotos'> }).catch(
          (err: unknown) => {
            if (toastServerRefusal(err)) return;
            toast({ title: 'We couldn’t remove that photo. Try again.', tone: 'bad' });
          },
        )
      }
    />
  );
}
