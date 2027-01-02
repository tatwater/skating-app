import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { cameraLink, cameraShowsNow } from '@skating/core';
import { useRouterState } from '@tanstack/react-router';
import { useMutation } from 'convex/react';
import { type ReactElement, type ReactNode, useEffect, useState } from 'react';

import { Button } from '@/components/kit/button';
import { CommandPalette } from '@/components/kit/command-palette';
import { FactList } from '@/components/kit/fact-list';
import { Note } from '@/components/kit/note';
import { Section } from '@/components/kit/section-slug';
import { PressToPlay } from '../../cams/CamPicture';
import type { StaffCam, StaffCamRow } from '../../cams/camTypes';
import { TakeDownCam } from '../../cams/TakeDownCam';
import { useCameraClock } from '../../cams/useCameraClock';
import { useInspectorContext } from '../../inspector/inspectorContext';
import { isFailed, type Loadable, loaded, read, useConsoleReadSet } from '../../reads/consoleReads';
import { said } from '../../said';
import { LinkChip } from '../blocks/LinkChip';
import type { TicketItem } from '../handlers/Ticket/ticketModel';
import { CameraRead, useStaffCam } from './CameraRead';
import {
  askDone,
  askFacts,
  askLine,
  type CamWants,
  camGroups,
  lakeCamPath,
  replyOnceDown,
  senderDomain,
  showingWords,
  siteOf,
  CAM_WORDS as W,
} from './ticketCams';

/**
 * **The camera a ticket is about** (board 6.3): its picture, whose site it's on beside who wrote in,
 * what they asked for, and the two ways to take it down. Once it's down, the answer is started for them.
 */
export function TicketCameraView({
  cam,
  wants,
  sender,
  now,
  lakeLink,
  pick,
  takeDown,
  onStartReply,
  player = (videoId) => <PressToPlay key={cam._id} videoId={videoId} name={cam.name} />,
}: {
  cam: StaffCam;
  wants: CamWants;
  /** The domain we'd answer, or `null` when it's their account's own address. */
  sender: string | null;
  now: number;
  /** Its lake's link, where the head has no room for one. */
  lakeLink?: ReactNode;
  /** *Pick another*, for one staff picked. */
  pick?: ReactNode;
  takeDown: ReactNode;
  /** Absent once they've been answered, or where no reply may be sent. */
  onStartReply?: (() => void) | undefined;
  player?: (videoId: string) => ReactNode;
}) {
  const at = useCameraClock(now, cam.servedAt);
  const shows = cameraShowsNow(cam.shows, at);
  const site = siteOf(cameraLink(cam.camera));
  const done = askDone(cam, wants);
  const facts = askFacts(cam, wants);
  return (
    <div data-slot="ticket-camera" className="flex min-w-0 flex-col gap-(--space-5_5)">
      <Section level={3} title={W.camera}>
        <div className="flex min-w-0 flex-col gap-(--space-3)">
          {shows.as === 'picture' && (
            <img
              src={shows.url}
              alt={`What ${cam.name} shows`}
              className="aspect-video w-full bg-lift-05 object-contain"
            />
          )}
          {shows.as === 'video' && (
            <div className="aspect-video w-full bg-lift-05">{player(shows.videoId)}</div>
          )}
          <FactList
            rows={[
              { label: W.name, value: cam.name },
              { label: W.lake, value: cam.waterBodyName ?? W.noLake },
              { label: W.site, value: <Domain>{site ?? W.noSite}</Domain> },
              ...(sender === null ? [] : [{ label: W.sender, value: <Domain>{sender}</Domain> }]),
              { label: W.showing, value: showingWords(cam, at) },
            ]}
          />
          {lakeLink !== undefined && <div className="flex">{lakeLink}</div>}
          {pick}
        </div>
      </Section>
      <Section level={3} title={W.takingDown}>
        <div className="flex min-w-0 flex-col gap-(--space-3_5)">
          <Note data-slot="ticket-camera-ask" tone={done ? 'default' : 'warn'}>
            {askLine(cam, wants)}
          </Note>
          {facts.length > 0 && <FactList rows={facts} />}
          {done && onStartReply !== undefined && (
            <Button className="self-start" onClick={onStartReply}>
              {W.startReply}
            </Button>
          )}
          {takeDown}
        </div>
      </Section>
    </div>
  );
}

function Domain({ children }: { children: string }) {
  return <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>;
}

/** Its lake, in the pane's head. Nothing until it's read. */
export function CameraLakeLink({ cameraId }: { cameraId: Id<'lakeCams'> }): ReactElement | null {
  const cam = loaded(useStaffCam(cameraId));
  return cam == null ? null : <LakeChip cam={cam} />;
}

function LakeChip({ cam }: { cam: StaffCam }) {
  const { linkFor } = useInspectorContext();
  const here = useRouterState({ select: (s) => s.location.href });
  if (cam.waterBodyId === null || cam.waterBodyName === null || linkFor === undefined) return null;
  return (
    <LinkChip
      link={linkFor(lakeCamPath(cam._id, cam.waterBodyId, here))}
      label={W.toLake(cam.waterBodyName)}
      slot="ticket-camera-lake"
    />
  );
}

/** The ticket's camera, live. */
export function TicketCamera({
  ticket,
  camera: { cameraId, wants },
  now,
  lakeInHead,
  mayPick,
  answersByEmail,
  onReply,
}: {
  ticket: TicketItem['ticket'];
  camera: NonNullable<TicketItem['ticket']['camera']>;
  now: number;
  /** The head has its lake's link already. */
  lakeInHead: boolean;
  mayPick: boolean;
  /** An answer to our email comes back here. */
  answersByEmail: boolean;
  /** Put a started answer in the dock. Absent where there's one already, or none may be sent. */
  onReply?: ((text: string) => void) | undefined;
}) {
  const cam = useStaffCam(cameraId);
  const shown = loaded(cam);
  // Taken down from here: the answer is started as soon as the camera reads as down.
  const [landed, setLanded] = useState(false);
  const ready = landed && shown != null && askDone(shown, wants);
  useEffect(() => {
    if (!ready) return;
    setLanded(false);
    onReply?.(replyOnceDown(shown, answersByEmail));
  }, [ready, shown, onReply, answersByEmail]);
  const pick = mayPick ? <PickCamera ticketId={ticket.ticketId} picked /> : undefined;
  // Deleted or unread, it can still be the wrong one.
  if (pick !== undefined && (cam === null || isFailed(cam))) {
    return (
      <div className="flex min-w-0 flex-col gap-(--space-3)">
        <CameraRead cam={cam}>{() => null}</CameraRead>
        {pick}
      </div>
    );
  }
  return (
    <CameraRead cam={cam}>
      {(c) => (
        <TicketCameraView
          cam={c}
          wants={wants}
          sender={senderDomain(ticket)}
          now={now}
          {...(!lakeInHead && c.waterBodyId !== null && { lakeLink: <LakeChip cam={c} /> })}
          pick={pick}
          takeDown={
            <TakeDownCam cameraId={cameraId} cameraName={c.name} onDone={() => setLanded(true)} />
          }
          onStartReply={
            onReply === undefined ? undefined : () => onReply(replyOnceDown(c, answersByEmail))
          }
        />
      )}
    </CameraRead>
  );
}

// ── Picking one ─────────────────────────────────────────────────────────────────────────────────

export function PickCameraView({
  picked,
  cams,
  open,
  onOpenChange,
  onPick,
  busy,
}: {
  /** One is picked already: the buttons change it. */
  picked: boolean;
  /** Read only while it's open. */
  cams: Loadable<readonly StaffCamRow[]>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPick: (cameraId: Id<'lakeCams'> | null) => void;
  busy: boolean;
}) {
  const [query, setQuery] = useState('');
  return (
    <div data-slot="pick-camera" className="flex min-w-0 flex-col items-start gap-(--space-2_5)">
      {!picked && <p className="m-0 text-assist leading-list text-fg3">{W.pickWhy}</p>}
      <div className="flex flex-wrap gap-(--space-2)">
        <Button size="sm" variant="outline" disabled={busy} onClick={() => onOpenChange(true)}>
          {picked ? W.pickAnother : W.pick}
        </Button>
        {picked && (
          <Button size="sm" variant="bare" disabled={busy} onClick={() => onPick(null)}>
            {W.unpick}
          </Button>
        )}
      </div>
      <CommandPalette
        open={open}
        onOpenChange={(next) => {
          if (!next) setQuery('');
          onOpenChange(next);
        }}
        hotkey={false}
        title={W.pickTitle}
        placeholder={W.pickPlaceholder}
        empty={isFailed(cams) ? W.pickFailed : W.pickEmpty}
        loading={cams === undefined}
        query={query}
        onQueryChange={setQuery}
        groups={camGroups(loaded(cams) ?? [], query)}
        onSelect={({ id }) => onPick(id as Id<'lakeCams'>)}
      />
    </div>
  );
}

/** Say which camera a conversation is about, or that it's about none. */
export function PickCamera({
  ticketId,
  picked = false,
}: {
  ticketId: Id<'supportTickets'>;
  picked?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const { list } = useConsoleReadSet({
    list: open ? read(api.lakeCamsStaff.list, { filter: 'all' as const }) : null,
  }).reads;
  const setCamera = useMutation(api.support.setCamera);
  return (
    <PickCameraView
      picked={picked}
      cams={list === undefined || isFailed(list) ? list : list.cams}
      open={open}
      onOpenChange={setOpen}
      busy={busy}
      onPick={async (cameraId) => {
        setBusy(true);
        await said(
          () => setCamera({ ticketId, cameraId }),
          (description) => ({ title: W.notPicked, description }),
        );
        setBusy(false);
      }}
    />
  );
}
