/** Story support: Machinery's Lake cams page in the console's frame, on its fixtures. */
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faEngine,
  faInbox,
  faMapLocationDot,
  faTachographDigital,
  faUsers,
} from '@fortawesome/sharp-light-svg-icons';
import { cameraLink, cameraStanding } from '@skating/core';
import { useRef, useState } from 'react';

import { AppShell, ShellRailItem } from '@/components/kit/app-shell';
import { RailViewer } from '@/components/kit/rail-item';
import { CAM_VIEW } from '../../cams/camFixtures';
import type { StaffCam } from '../../cams/camTypes';
import { TakeDownView } from '../../cams/TakeDownView';
import { InspectorProvider } from '../../inspector/inspectorContext';
import { OverviewLamp } from '../../overview/overviewStatus';
import { MachineryLanes } from '../MachineryLanes';
import { CamDetail } from './CamDetail';
import { type CamsPageState, CamsView } from './CamsView';
import { CAMS, listOf, NOW, ZONE } from './camsPageFixtures';

const MODES = [
  { key: 'O', name: 'Overview', icon: faTachographDigital },
  { key: 'I', name: 'Inbox', icon: faInbox },
  { key: 'C', name: 'Corpus', icon: faMapLocationDot },
  { key: 'P', name: 'People', icon: faUsers },
  { key: 'M', name: 'Machinery', icon: faEngine },
] as const;

const storyAnchor = (href: string) => (
  // biome-ignore lint/a11y/useAnchorContent: the link takes its words from what renders it.
  <a href={href} onClick={(e) => e.preventDefault()} />
);

export type CamsBoardProps = {
  cams?: readonly StaffCam[];
  /** The camera chosen at the start; the first, unchosen, without one. */
  open?: string;
  state?: 'loading' | 'failed';
  /** A viewer who can only look. */
  looksOnly?: boolean;
  checking?: boolean;
  onCheck?: () => void;
  onEdit?: () => void;
  className?: string;
};

export function CamsBoard({
  cams = CAMS,
  open,
  state,
  looksOnly = false,
  checking = false,
  onCheck = () => {},
  onEdit = () => {},
  className = 'h-[61.25rem] w-[90rem]',
}: CamsBoardProps) {
  const [chosen, setChosen] = useState(open ?? null);
  const pane = useRef<HTMLElement | null>(null);
  const page: CamsPageState =
    state === 'loading'
      ? { kind: 'loading' }
      : state === 'failed'
        ? { kind: 'failed', retry: () => {}, retrying: false }
        : { kind: 'view', list: listOf(cams) };
  const cam = cams.find((c) => c._id === chosen) ?? cams[0];
  return (
    <AppShell
      className={className}
      railHead={
        <span className="mb-(--space-2_5) flex h-(--space-8) items-center justify-center text-logo font-extrabold tracking-logo text-fg italic">
          GLI
        </span>
      }
      rail={MODES.map((m) => (
        <ShellRailItem
          key={m.key}
          goKey={m.key}
          name={m.name}
          icon={<FontAwesomeIcon icon={m.icon} />}
          current={m.name === 'Machinery'}
          href={`#${m.name.toLowerCase()}`}
          onClick={(e) => e.preventDefault()}
        />
      ))}
      railFoot={<RailViewer name="Teagan Atwater" />}
      lamp={<OverviewLamp state="live" />}
    >
      <CamsView
        sidebar={
          <MachineryLanes
            tails={{
              corpus: { state: 'ok', at: NOW - 2 * 3_600_000 },
              lakeCams: { state: 'ok', at: NOW - 4 * 60_000 },
            }}
            selected="lakeCams"
            now={NOW}
          />
        }
        page={page}
        selected={cam?._id ?? null}
        chosen={chosen !== null}
        onOpen={setChosen}
        onBack={() => setChosen(null)}
        runsLink={storyAnchor('#runs')}
        at={NOW}
        timeZone={ZONE}
        detailRef={pane}
        detail={(narrow) =>
          cam && (
            <InspectorProvider
              key={cam._id}
              value={{ pane, decidedOnOpen: false, now: NOW, timeZone: ZONE, narrow }}
            >
              <CamDetail
                cam={cam}
                cams={cams}
                at={NOW}
                timeZone={ZONE}
                narrow={narrow}
                check={{ checking, startsAt: null, checkNow: onCheck }}
                pane={pane}
                lakeLink={cam.waterBodyId === null ? null : storyAnchor('#lake')}
                flagsLink={storyAnchor('#inbox')}
                onEdit={looksOnly || cam.waterBodyId === null ? undefined : onEdit}
                player={() => <img src={CAM_VIEW} alt="" className="size-full object-cover" />}
                {...(!looksOnly && {
                  takeDown: (
                    <TakeDownView
                      cameraName={cam.name}
                      pane={pane}
                      state={{
                        standing: cameraStanding({
                          ...cam.camera,
                          kind: cam.camera.source.kind,
                        }),
                        hasLink: cameraLink(cam.camera) !== null,
                        isDown: cam.camera.ownerNo !== undefined,
                        isHidden: cam.camera.hidden !== undefined,
                      }}
                      onTakeDown={async () => true}
                      onHide={async () => true}
                    />
                  ),
                })}
              />
            </InspectorProvider>
          )
        }
      />
    </AppShell>
  );
}
