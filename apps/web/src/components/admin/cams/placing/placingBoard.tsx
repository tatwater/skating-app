/** Story support: the placing queue in the console's frame, over stills. Nothing in the app imports it. */
import { useRef, useState } from 'react';

import { KeysProvider } from '@/lib/keys';
import { LANE_COUNTS } from '../../bodies/bodiesFixtures';
import { MASCOMA_POLYGON } from '../../body/frame/mascomaFixtures';
import { CorpusLanes } from '../../corpus/CorpusLanes';
import { CorpusBoardShell } from '../../corpus/corpusBoard';
import { BOARD_LANES } from '../../corpus/corpusBoardFixtures';
import { MeasuredWidth } from '../../corpus/handlers/CorpusInspectorStory';
import { sidebarLanes } from '../../corpus/useCorpusSidebar';
import { InspectorProvider } from '../../inspector/inspectorContext';
import { CAM_NOW } from '../camFixtures';
import type { StaffCam } from '../camTypes';
import { CamPlaceMapStill } from './CamPlaceMap';
import { PlacingPage, PlacingView } from './PlacingView';
import type { PlacementWrite } from './placing';
import { CAMERA_PLACES_LANE } from './placingSearch';

export function PlacingBoard({
  cams,
  onSave = async () => true,
  onLeave = () => {},
  queue = true,
  phone = false,
  mapHeight = 416,
}: {
  cams: readonly StaffCam[];
  onSave?: (write: PlacementWrite) => Promise<boolean>;
  onLeave?: () => void;
  queue?: boolean;
  /** The page alone at a phone's width, without the console's frame. */
  phone?: boolean;
  mapHeight?: number;
}) {
  const [at, setAt] = useState(0);
  const pane = useRef<HTMLElement | null>(null);
  const cam = cams[at] as StaffCam;
  const step = (to: number) => (cams[to] === undefined ? undefined : () => setAt(to));
  const page = (
    <PlacingPage
      pane={pane}
      onLeave={onLeave}
      leaveLabel={queue ? 'Back to Corpus' : 'Back to the lake'}
      sidebar={
        <CorpusLanes
          lanes={sidebarLanes(BOARD_LANES, LANE_COUNTS, true, true)}
          selected={CAMERA_PLACES_LANE}
          onSelect={() => {}}
        />
      }
    >
      <InspectorProvider value={{ pane, decidedOnOpen: false, now: CAM_NOW }}>
        <PlacingView
          key={cam._id}
          cam={cam}
          lake={MASCOMA_POLYGON}
          now={CAM_NOW}
          check={{ checking: false, startsAt: null, checkNow: () => {} }}
          checkAll={queue ? { count: 22, asking: false, press: () => {} } : undefined}
          left={queue ? cams.length - at : null}
          pane={pane}
          // biome-ignore lint/a11y/useAnchorContent: the link chip renders its label into it
          linkFor={(path) => <a href={path} />}
          may
          onSave={async (write) => {
            const landed = await onSave(write);
            if (landed) step(at + 1)?.();
            return landed;
          }}
          onNext={step(at + 1)}
          onBack={step(at - 1)}
          player={() => <div className="size-full bg-lift-12" />}
          renderMap={(props) => (
            <MeasuredWidth width={undefined}>
              {(w) => <CamPlaceMapStill {...props} width={w} height={mapHeight} />}
            </MeasuredWidth>
          )}
        />
      </InspectorProvider>
    </PlacingPage>
  );
  return (
    <KeysProvider>
      {phone ? (
        <div className="h-[52.75rem] w-[24.375rem] bg-bg">{page}</div>
      ) : (
        <CorpusBoardShell>{page}</CorpusBoardShell>
      )}
    </KeysProvider>
  );
}
