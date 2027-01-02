import { useEffect, useLayoutEffect, useRef } from 'react';
import { Button } from '@/components/kit/button';
import { Skeleton } from '@/components/kit/skeleton';
import { useIsPhone } from '@/lib/usePhoneLayout';
import { LakeSidebar } from '../lake/LakeSidebar';
import type { PageNav } from '../lake/lakeNav';
import { LAKE_CAMS_KEY } from '../map/MapDockControls';
import { MapFloat } from '../map/MapFloat';
import { restoreFocus } from '../panels/panelNavigation';
import type { LakeOutline } from './CamDrawing';
import { CamList } from './CamList';
import { type CamsAsk, CamsHead, CamViewer } from './CamViewer';
import { camsEdit } from './camsNav';
import { SuggestCamButton } from './suggest/SuggestCamButton';
import type { DayBack } from './useDayBack';
import type { LakeCamView } from './useLakeCams';
import type { OpenCams } from './useOpenCams';

export interface CamsPaneProps {
  open: OpenCams & { back?: DayBack | undefined };
  lakeName: string;
  /** The lake's shape, for the drawing that stands in for a picture. */
  polygon: unknown;
  nav: PageNav;
  /** The open one fills the screen: kept by the page through a turned phone and the next camera. */
  large: boolean;
  onLarge: (large: boolean) => void;
  /** What was last asked about the open one. */
  asked?: CamsAsk | undefined;
  /** Opens the form for a camera we don't have. Absent for somebody who can't send one. */
  onSuggest?: (() => void) | undefined;
  onClose: () => void;
}

function outlineOf(geometry: unknown): LakeOutline | null {
  const type = (geometry as { type?: string } | null)?.type;
  return type === 'Polygon' || type === 'MultiPolygon' ? (geometry as LakeOutline) : null;
}

/**
 * A lake's cameras, opened as its imagery is: a plate floated over the map, or on a phone what the
 * lake's sheet holds, with the map above it.
 *
 * **Analytics hears nothing pressed in it** (`ph-no-capture`), nor on the map's marks and button that lead
 * here: a tap is sent with the lake's page and the account, and which row it was, or a lake's only camera,
 * would say who opened which. Opens are counted without anybody (`useCountOpen`).
 */
export function CamsPane(props: CamsPaneProps) {
  const phone = useIsPhone();
  const { open, asked } = props;
  const section = useRef<HTMLElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const active = document.activeElement;
    opener.current = active instanceof HTMLElement && active !== document.body ? active : null;
    return () => restoreFocus({ opener: opener.current, key: LAKE_CAMS_KEY });
  }, []);
  // In on open, and back to the plate when what was pressed has gone with what it opened.
  const entered = useRef(false);
  const showing = open.cam?._id ?? 'list';
  // biome-ignore lint/correctness/useExhaustiveDependencies: what's shown changing is the cue.
  useEffect(() => {
    // Come back from a question on a phone: the form puts the focus on the button that asked it.
    const returned = !entered.current && asked !== undefined;
    entered.current = entered.current || returned;
    if (returned) return;
    const lost = document.activeElement === null || document.activeElement === document.body;
    if (!entered.current || lost) section.current?.focus({ preventScroll: true });
    entered.current = true;
  }, [showing, phone]);

  if (phone) {
    return (
      <LakeSidebar
        label="Lake cams"
        body={
          <section
            ref={section}
            tabIndex={-1}
            aria-label="Lake cams"
            data-sheet-first=""
            className="ph-no-capture flex flex-col outline-none"
          >
            <Shown {...props} phone />
          </section>
        }
      />
    );
  }
  return (
    <MapFloat>
      <section
        ref={section}
        tabIndex={-1}
        aria-label="Lake cams"
        data-slot="cams-plate"
        // As tall as what it holds, and on a short window as tall as the map, less its margins.
        className="ph-no-capture flex max-h-[calc(100dvh-var(--overlay-top,3.5rem)-2*var(--space-4)-var(--map-foot-room,0px))] w-[33rem] max-w-full flex-col border border-solid border-line2 bg-plate-solid shadow-plate outline-none"
      >
        <Shown {...props} phone={false} />
      </section>
    </MapFloat>
  );
}

function Shown({
  open,
  lakeName,
  polygon,
  nav,
  large,
  onLarge,
  onSuggest,
  onClose,
  phone,
}: CamsPaneProps & { phone: boolean }) {
  const { lake, cam, spot, gone } = open;
  const outline = outlineOf(polygon);
  const toList = () => nav.push(nav.with(camsEdit()));
  if (lake === undefined) {
    return (
      <>
        <CamsHead phone={phone} onClose={onClose} />
        <div aria-busy="true" className="flex flex-col gap-(--space-3) pb-(--space-4)">
          <span className="sr-only">Loading the cameras</span>
          <Skeleton className="aspect-video w-full" />
          <Skeleton className="mx-(--space-4) h-5 w-1/2" />
          <Skeleton className="mx-(--space-4) h-4 w-1/3" />
        </div>
      </>
    );
  }
  const { cams, now } = lake;
  if (cam !== undefined) {
    const index = cams.indexOf(cam);
    const pick = ({ _id }: LakeCamView) => nav.replace(nav.with(camsEdit([_id])));
    const step = (by: -1 | 1) => {
      const next = cams[(index + by + cams.length) % cams.length];
      if (next) pick(next);
    };
    return (
      <CamViewer
        cam={cam}
        outline={outline}
        now={now}
        back={open.back}
        phone={phone}
        {...(cams.length > 1
          ? { place: { cams, index, onStep: step, onPick: pick, onList: toList } }
          : {})}
        large={large}
        onLarge={onLarge}
        onAsk={(ask) => nav.push(nav.with({ cam: cam._id, ask }))}
        onSuggest={onSuggest}
        onClose={onClose}
      />
    );
  }
  if (gone || cams.length === 0) {
    return (
      <>
        <CamsHead phone={phone} onClose={onClose} />
        <div className="flex flex-col items-start gap-(--space-3) border-0 border-t border-solid border-line px-(--space-4) py-(--space-5) max-md:px-(--space-5)">
          <p role="status" className="m-0 text-body leading-normal text-fg">
            {gone ? 'We don’t show this camera any more.' : `No cameras on ${lakeName} right now.`}
          </p>
          <div className="flex flex-wrap gap-(--space-2_5)">
            {cams.length > 0 && (
              <Button size="sm" data-attr="cams-all" onClick={toList}>
                {cams.length === 1 ? 'See the other one' : `See the other ${cams.length}`}
              </Button>
            )}
            {onSuggest !== undefined && (
              <SuggestCamButton another={cams.length > 0} onOpen={onSuggest} />
            )}
          </div>
        </div>
      </>
    );
  }
  return (
    <CamList
      cams={spot ?? cams}
      lakeName={lakeName}
      outline={outline}
      now={now}
      phone={phone}
      linkTo={(row) => nav.link(nav.with(camsEdit([row._id])))}
      {...(spot !== undefined && spot.length < cams.length
        ? { all: { total: cams.length, onAll: toList } }
        : {})}
      onSuggest={onSuggest}
      onClose={onClose}
    />
  );
}
