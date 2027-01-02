import { cameraLink, cameraShowsNow } from '@skating/core';
import { type ReactNode, useState } from 'react';

import { Button } from '@/components/kit/button';
import { ageInWords } from '@/lib/ages';
import { cn } from '@/lib/utils';
import { clockSeconds } from '../shell/timeWords';
import type { StaffCam } from './camTypes';
import type { CheckNow } from './checkNow';
import { useCameraClock } from './useCameraClock';

/** YouTube's own player, playing quietly as soon as it's drawn: pressing into it would take the page's keys. */
const playerUrl = (videoId: string) =>
  `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?autoplay=1&mute=1&playsinline=1`;

export function CamPlayer({ videoId, name }: { videoId: string; name: string }) {
  return (
    <iframe
      title={`${name}, live`}
      src={playerUrl(videoId)}
      allow="autoplay; encrypted-media; picture-in-picture"
      // YouTube won't play for a page that doesn't say who it is.
      referrerPolicy="strict-origin-when-cross-origin"
      className="size-full border-0"
    />
  );
}

/**
 * The player where nobody asked for the camera itself: an Inbox item that's about one, or the camera
 * Machinery opens on. It may be the next item along, so YouTube hears nothing until it's pressed.
 */
export function PressToPlay({ videoId, name }: { videoId: string; name: string }) {
  const [pressed, setPressed] = useState<string | null>(null);
  if (pressed === videoId) return <CamPlayer videoId={videoId} name={name} />;
  return (
    <div className="grid size-full place-items-center">
      <Button size="sm" onClick={() => setPressed(videoId)}>
        Watch live
      </Button>
    </div>
  );
}

/** Where else its view can be seen: what it's called, and the address. */
export function placesToSee(cam: Pick<StaffCam, 'camera'>): { label: string; href: string }[] {
  const { source } = cam.camera;
  const page = cameraLink(cam.camera);
  return [
    ...(page === null ? [] : [{ label: 'The owner’s page', href: page }]),
    ...(source.kind === 'youtube'
      ? [
          {
            label: 'Their YouTube channel',
            href: `https://www.youtube.com/channel/${encodeURIComponent(source.channelId)}/streams`,
          },
        ]
      : []),
    ...(source.kind === 'still' && source.from === 'address'
      ? [{ label: 'The picture itself', href: source.url }]
      : []),
  ];
}

/**
 * What a camera shows now, as staff see it: the picture, the live video, or why there's neither. *Check
 * now* sits under it wherever we check the camera at all, which on dev is the only way one gets a picture.
 */
export function CamPicture({
  cam,
  now,
  check: { checking, startsAt, checkNow },
  player = (videoId) => <CamPlayer videoId={videoId} name={cam.name} />,
  className,
}: {
  cam: StaffCam;
  now: number;
  check: CheckNow;
  /** What plays a video: a story's own, since it can't reach YouTube. */
  player?: (videoId: string) => ReactNode;
  className?: string;
}) {
  const at = useCameraClock(now, cam.servedAt);
  const shows = cameraShowsNow(cam.shows, at);
  const links = placesToSee(cam);
  // One skaters aren't shown, for its age, is still what staff place the camera by.
  const held = shows.as === 'picture' ? shows.url : (cam.storedPicture?.url ?? null);
  const line =
    startsAt !== null
      ? `In line, and starts at ${clockSeconds(startsAt)}`
      : checking
        ? null
        : shows.as === 'picture'
          ? `Picture changed ${ageInWords(shows.changedAt, at).toLowerCase()}`
          : held !== null && shows.as !== 'video'
            ? heldWords(cam, at)
            : cam.noAnswerAt !== null
              ? `YouTube didn’t answer when we last asked, ${ageInWords(cam.noAnswerAt, at).toLowerCase()}`
              : null;
  return (
    <div data-slot="cam-picture" className={cn('flex min-w-0 flex-col gap-(--space-3)', className)}>
      <div className="relative grid aspect-video w-full place-items-center overflow-hidden bg-lift-05">
        {shows.as !== 'video' && held !== null ? (
          <img
            src={held}
            alt={`What ${cam.name} shows`}
            className="absolute inset-0 size-full object-contain"
          />
        ) : shows.as === 'video' ? (
          <div className="absolute inset-0">{player(shows.videoId)}</div>
        ) : (
          <p className="m-0 max-w-[24rem] px-gutter text-center text-row leading-snug text-fg2">
            {checking ? 'Looking now' : noPictureWords(cam, shows.as, at)}
          </p>
        )}
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-(--space-2_5)">
        {cam.canCheck && (
          <Button size="sm" loading={checking} onClick={checkNow}>
            Check now
          </Button>
        )}
        {line !== null && <span className="text-assist leading-snug text-fg2">{line}</span>}
        {links.length > 0 && (
          <span className="ms-auto flex flex-wrap justify-end gap-(--space-2)">
            {links.map(({ label, href }) => (
              <Button
                key={label}
                variant="link"
                size="xs"
                external
                role="link"
                nativeButton={false}
                render={<a href={href} target="_blank" rel="noreferrer" />}
              >
                {label}
              </Button>
            ))}
          </span>
        )}
      </div>
      {cam.camera.noLink !== undefined && (
        <p className="m-0 text-assist leading-snug text-fg2">{cam.camera.noLink}</p>
      )}
    </div>
  );
}

/** A picture we hold and skaters don't see. */
function heldWords(cam: StaffCam, now: number): string {
  if (cam.storedPicture?.ageKnown !== true || cam.lastSeenAt === null) {
    return 'Age not known yet, so skaters don’t see it';
  }
  return `Too old for skaters. Last seen ${ageInWords(cam.lastSeenAt, now).toLowerCase()}`;
}

function noPictureWords(
  cam: StaffCam,
  as: 'picture' | 'link' | 'off' | 'hidden',
  now: number,
): string {
  if (cam.camera.ownerNo !== undefined) return 'Taken down, so we don’t show its picture';
  if (!cam.canCheck) return 'We don’t check this one, so look at it on their page';
  if (cam.visitedAt === null) return 'Nobody has checked it yet';
  if (as === 'off' && cam.lastSeenAt !== null) {
    return `Off right now. Last seen ${ageInWords(cam.lastSeenAt, now).toLowerCase()}`;
  }
  return 'Nothing came back when we last checked';
}
