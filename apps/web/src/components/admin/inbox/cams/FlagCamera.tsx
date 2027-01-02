import type { Id } from '@skating/convex/dataModel';
import { useRouterState } from '@tanstack/react-router';
import type { ReactElement, ReactNode } from 'react';

import { Note } from '@/components/kit/note';
import { cn } from '@/lib/utils';
import { CamPicture, PressToPlay } from '../../cams/CamPicture';
import type { StaffCam } from '../../cams/camTypes';
import { type CheckNow, useCheckNow } from '../../cams/checkNow';
import { TakeDownCam } from '../../cams/TakeDownCam';
import { useInspectorContext } from '../../inspector/inspectorContext';
import { LinkChip } from '../blocks/LinkChip';
import type { FlagMember } from '../handlers/Flag/flagTypes';
import { CameraRead, useStaffCam } from './CameraRead';
import { lakeCamPath, placePath } from './ticketCams';

type Reason = FlagMember['reason'];

export const FLAG_CAM_WORDS = {
  home: 'Somebody says this shows a home',
  homeWhat:
    'Look at the picture. If you can see a house or a yard, hide it completely: skaters lose the picture, the mark and the link at once, and you can bring it back if that was wrong.',
  hidden: 'It’s hidden. Skaters see nothing of it, not even the link.',
  thenFixed: 'Once it’s right, press Fixed and everybody who flagged it hears.',
  back: 'Look at it on the owner’s site. If it’s on, open it here and press It’s on again, then come back and press Fixed. If it’s still off, dismiss this.',
  setUp:
    'Look at it on the owner’s site. If it’s on, edit it so we can check it, then press Fixed. If it’s still off, dismiss this.',
  byItself: 'We check this one ourselves now, so it comes back by itself. Press Fixed.',
  onAgain: 'It’s on again here. Press Fixed and everybody who told us hears.',
  fixes: {
    its_back: { said: 'A skater says it’s back', fix: 'Open it' },
    wrong_place: { said: 'It isn’t where the map says', fix: 'Move its pin' },
    points_another_way: { said: 'It looks another way', fix: 'Turn it' },
    not_this_lake: { said: 'It shows another lake', fix: 'Change its lake' },
  },
} as const;

type Fixable = keyof typeof FLAG_CAM_WORDS.fixes;
const FIXABLE = Object.keys(FLAG_CAM_WORDS.fixes) as Fixable[];

/** Where a flag's fix is made, or `null` where there's no page for it. */
export function fixPath(cam: StaffCam, reason: Fixable, here: string): string | null {
  if (reason === 'its_back' && cam.shows.as !== 'off') return null;
  if (reason !== 'not_this_lake' && reason !== 'its_back') return placePath(cam, here);
  return cam.waterBodyId === null ? null : lakeCamPath(cam._id, cam.waterBodyId, here);
}

/** What to do about one a skater says is back, as it stands by now. */
function backWords(cam: StaffCam): string {
  const W = FLAG_CAM_WORDS;
  if (cam.shows.as === 'hidden') return W.hidden;
  if (cam.shows.as !== 'off') return W.onAgain;
  if (cam.camera.saidOff !== undefined) return W.back;
  return cam.canCheck ? W.byItself : W.setUp;
}

/**
 * **A flagged camera** (B10): what it shows now, and under each thing skaters said, the way to put it
 * right. Somebody's home comes before all of it, in red, with the button that hides the camera.
 */
export function FlagCameraView({
  cam,
  reasons,
  now,
  check,
  here,
  linkFor,
  takeDown,
  mayFix,
  player = (videoId) => <PressToPlay key={cam._id} videoId={videoId} name={cam.name} />,
}: {
  cam: StaffCam;
  /** What its open flags say. */
  reasons: readonly Reason[];
  now: number;
  check: CheckNow;
  here: string;
  linkFor: (path: string) => ReactElement;
  takeDown: ReactNode;
  /** *Fixed* is theirs to press. */
  mayFix: boolean;
  player?: (videoId: string) => ReactNode;
}) {
  const W = FLAG_CAM_WORDS;
  const hidden = cam.camera.hidden !== undefined;
  const fixes = FIXABLE.filter((reason) => reasons.includes(reason));
  return (
    <div
      data-slot="flag-camera"
      className="flex min-w-0 flex-col gap-(--space-4) px-gutter pt-(--space-4)"
    >
      {reasons.includes('shows_a_home') && (
        <section
          data-slot="flag-camera-home"
          aria-label={W.home}
          className={cn(
            'flex min-w-0 flex-col gap-(--space-3) border-(length:--stroke-hair) border-solid p-(--space-4)',
            hidden ? 'border-line' : 'border-bad',
          )}
        >
          <h3
            className={cn(
              'm-0 text-title leading-snug font-semibold',
              hidden ? 'text-fg1' : 'text-bad',
            )}
          >
            {W.home}
          </h3>
          <p className="m-0 max-w-[38rem] text-row leading-body text-fg1">
            {hidden ? W.hidden : W.homeWhat}
          </p>
          {takeDown}
        </section>
      )}
      <CamPicture cam={cam} now={now} check={check} className="max-w-[38rem]" player={player} />
      {fixes.length > 0 && (
        <ul className="m-0 flex max-w-[38rem] list-none flex-col p-0">
          {fixes.map((reason) => {
            const path = fixPath(cam, reason, here);
            return (
              <li
                key={reason}
                data-fix={reason}
                className="flex min-w-0 flex-wrap items-center justify-between gap-(--space-2_5) border-0 border-b border-dotted border-line py-(--space-3) last:border-b-0"
              >
                <span className="text-row leading-snug text-fg1">{W.fixes[reason].said}</span>
                {path !== null && (
                  <LinkChip
                    link={linkFor(path)}
                    label={W.fixes[reason].fix}
                    slot={`flag-fix-${reason}`}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
      {mayFix && reasons.includes('its_back') && <Note>{backWords(cam)}</Note>}
      {mayFix && reasons.some((reason) => reason !== 'its_back') && <Note>{W.thenFixed}</Note>}
    </div>
  );
}

/** The flagged camera, live. */
export function FlagCamera({
  cameraId,
  ...rest
}: {
  cameraId: Id<'lakeCams'>;
  reasons: readonly Reason[];
  now: number;
  mayFix: boolean;
}) {
  return (
    <CameraRead cam={useStaffCam(cameraId)}>{(cam) => <Live cam={cam} {...rest} />}</CameraRead>
  );
}

function Live({
  cam,
  ...rest
}: {
  cam: StaffCam;
  reasons: readonly Reason[];
  now: number;
  mayFix: boolean;
}) {
  const { linkFor } = useInspectorContext();
  const here = useRouterState({ select: (s) => s.location.href });
  return (
    <FlagCameraView
      {...rest}
      cam={cam}
      check={useCheckNow(cam)}
      here={here}
      // biome-ignore lint/a11y/useAnchorContent: the view renders its label into it
      linkFor={(path) => linkFor?.(path) ?? <a href={path} />}
      takeDown={<TakeDownCam cameraId={cam._id} cameraName={cam.name} onDone={() => {}} />}
    />
  );
}
