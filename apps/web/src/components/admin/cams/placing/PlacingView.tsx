import { type Placed, windDirToCompass } from '@skating/core';
import {
  type ReactElement,
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from 'react';

import { ActionBar, type ActionBarButton } from '@/components/kit/action-bar';
import { Button } from '@/components/kit/button';
import { FactList } from '@/components/kit/fact-list';
import { NumberField } from '@/components/kit/number-field';
import { cn } from '@/lib/utils';
import { BodyLink } from '../../corpus/inspector/BodyLink';
import {
  InspectorFrame,
  InspectorHeadEnd,
  InspectorHeadTitle,
} from '../../inspector/InspectorFrame';
import { useColumnsFit } from '../../shell/columnsFit';
import { CamPicture } from '../CamPicture';
import type { StaffCam } from '../camTypes';
import { placedWords } from '../camWords';
import type { CheckNow } from '../checkNow';
import type { CamPlaceMapProps } from './CamPlaceMap';
import { type LakeOutline, placeFrame } from './placeFrame';
import {
  keepDraft,
  keptDraft,
  openingPlacement,
  type Placement,
  type PlacementWrite,
  placementOf,
  samePlacement,
  turnedTo,
  whatToSave,
  widenedTo,
  withoutDirection,
} from './placing';

/**
 * **Placing lake cams**: one camera at a time, its picture beside our guess on the aerial map and the
 * reason we gave. *That's right* and on to the next; or move it, and *Save and next*.
 *
 * Two kinds of camera are never pushed for a pin. One at somebody's home takes none at all, and one we
 * found no place for says why and can be passed over.
 */

/** The page's frame: the lanes beside the work, or the work alone where they don't fit. */
export function PlacingPage({
  sidebar,
  pane,
  onLeave,
  leaveLabel,
  children,
}: {
  sidebar: ReactNode;
  pane: RefObject<HTMLElement | null>;
  onLeave: () => void;
  leaveLabel: string;
  children: ReactNode;
}) {
  const page = useRef<HTMLDivElement>(null);
  const narrow = !useColumnsFit(page, ['--size-lanes', '--size-inspector']);
  return (
    <div
      ref={page}
      data-slot="placing-page"
      data-narrow={narrow ? '' : undefined}
      className={cn(
        'h-full min-h-0',
        narrow
          ? 'flex flex-col overflow-x-hidden'
          : 'grid grid-cols-[var(--size-lanes)_minmax(0,1fr)]',
      )}
    >
      {narrow ? (
        <div className="flex shrink-0 items-center border-0 border-b border-solid border-line px-gutter py-(--space-2)">
          <Button size="xs" onClick={onLeave}>
            {leaveLabel}
          </Button>
        </div>
      ) : (
        <section
          data-pane="lanes"
          aria-label="Lanes"
          className="flex min-h-0 min-w-0 flex-col border-0 border-r border-solid border-line"
        >
          {sidebar}
        </section>
      )}
      <section
        ref={pane as RefObject<HTMLElement>}
        data-pane="detail"
        aria-label="Camera"
        tabIndex={-1}
        className="@container relative flex min-h-0 min-w-0 flex-1 flex-col outline-none focus-visible:shadow-[inset_0_0_0_var(--stroke-hair)_var(--fg)]"
      >
        {children}
      </section>
    </div>
  );
}

export interface PlacingViewProps {
  cam: StaffCam;
  /** Its lake's shore, or `null` when it's on no lake we hold. */
  lake: LakeOutline | null;
  now: number;
  check: CheckNow;
  /** How many are still to check; `null` when it was opened from its lake and there's no queue. */
  left: number | null;
  pane: RefObject<HTMLElement | null>;
  linkFor: (path: string) => ReactElement;
  /** Send it. Answers whether it landed. */
  onSave: (write: PlacementWrite) => Promise<boolean>;
  /** Absent: there's nowhere to go. */
  onNext?: (() => void) | undefined;
  onBack?: (() => void) | undefined;
  /** May this person place cameras. */
  may: boolean;
  /** One press for every camera in the queue we hold nothing of yet. Absent: there are none. */
  checkAll?: { count: number; asking: boolean; press: () => void } | undefined;
  renderMap: (props: CamPlaceMapProps) => ReactNode;
  player?: ((videoId: string) => ReactNode) | undefined;
}

/** One camera. Give it a `key` of the camera and its placement, so a change under it starts afresh. */
export function PlacingView({
  cam,
  lake,
  now,
  check,
  left,
  pane,
  linkFor,
  onSave,
  onNext,
  onBack,
  may,
  checkAll,
  renderMap,
  player,
}: PlacingViewProps) {
  const { camera } = cam;
  const held = placementOf(camera);
  const atHome = camera.privateHome === true;
  const opening = openingPlacement(camera);
  const [shown, setShown] = useState<Placement>(
    // One moved before it was known to be at a home stays unmoved.
    () => (atHome ? null : keptDraft(cam._id, held)) ?? opening,
  );
  const [sending, setSending] = useState(false);
  // The view opens on the camera and then holds still, whatever's moved.
  const [frame] = useState(() => placeFrame(shown, lake));
  const moved = !samePlacement(shown, opening);
  const change = (next: Placement) => {
    if (sending) return;
    setShown(next);
    keepDraft(cam._id, held, samePlacement(next, opening) ? null : next);
  };
  const mayMove = may && !atHome;
  const write = may ? whatToSave(camera, shown) : null;
  const queue = left !== null;

  // The keys act where focus is, so it stays with the camera as each one comes up.
  useEffect(() => {
    const at = document.activeElement;
    if (at === null || at === document.body) pane.current?.focus({ preventScroll: true });
  }, [pane]);

  const save = async () => {
    if (write === null || sending) return;
    setSending(true);
    const landed = await onSave(write);
    setSending(false);
    if (landed) keepDraft(cam._id, held, null);
  };
  const items: ActionBarButton[] = [
    ...(write === null
      ? []
      : [
          moved
            ? {
                id: 'save',
                label: queue ? 'Save and next' : 'Save',
                what: 'Puts the camera where you’ve moved it, and skaters see it there',
                onPress: save,
                loading: sending,
              }
            : {
                id: 'right',
                label: 'That’s right',
                what: atHome
                  ? 'Checks our guess. Skaters never see where it stands'
                  : shown.point === null
                    ? 'Checks our guess, and leaves it with no pin'
                    : 'Checks our guess, and skaters see the camera there',
                onPress: save,
                loading: sending,
              },
        ]),
    ...(moved
      ? [
          {
            id: 'reset',
            label: 'Put it back',
            what: 'Forgets what you’ve moved',
            onPress: () => change(opening),
            disabled: sending,
          },
        ]
      : []),
    ...(queue
      ? [
          {
            id: 'back',
            label: 'Back',
            what: 'The camera before this one',
            onPress: () => onBack?.(),
            disabled: onBack === undefined || sending,
          },
          {
            id: 'next',
            label: 'Next',
            what: moved
              ? 'Leaves this one for later, and keeps what you’ve moved'
              : 'Leaves this one for later',
            onPress: () => onNext?.(),
            disabled: onNext === undefined || sending,
          },
        ]
      : []),
  ];

  return (
    <InspectorFrame
      head={
        <>
          <InspectorHeadTitle>Where it stands</InspectorHeadTitle>
          {queue && (
            <span className="text-kick leading-none font-medium tracking-kick text-fg2 uppercase">
              {left === 0 ? 'All checked' : `${left} to check`}
            </span>
          )}
          <InspectorHeadEnd>
            {checkAll !== undefined && (
              <Button size="xs" loading={checkAll.asking} onClick={checkAll.press}>
                {checkAll.count === 1
                  ? 'Check the one with no picture'
                  : `Check the ${checkAll.count} with no picture`}
              </Button>
            )}
            {cam.waterBodyId !== null && <BodyLink bodyId={cam.waterBodyId} linkFor={linkFor} />}
          </InspectorHeadEnd>
        </>
      }
      actions={
        items.length === 0 ? undefined : (
          <ActionBar aria-label="Camera actions" pane={pane} groups={[{ id: 'place', items }]} />
        )
      }
    >
      <div className="flex min-w-0 flex-col gap-(--space-5) px-gutter pt-(--space-5)">
        <div className="flex min-w-0 flex-col gap-(--space-1_5)">
          <h1 className="m-0 text-title leading-tight font-semibold text-fg">{cam.name}</h1>
          <p className="m-0 text-row leading-snug text-fg2">
            {[cam.waterBodyName ?? 'On no lake we know', camera.place, camera.ownerName]
              .filter((part) => part !== undefined && part !== '')
              .join(' · ')}
          </p>
        </div>
        <div className="grid min-w-0 grid-cols-1 gap-(--space-6) @min-[60rem]:grid-cols-2 @min-[60rem]:grid-rows-[auto_1fr]">
          <CamPicture
            cam={cam}
            now={now}
            check={check}
            {...(player !== undefined && { player })}
            className="@min-[60rem]:col-start-2"
          />
          <div className="flex min-w-0 flex-col gap-(--space-4) @min-[60rem]:col-start-1 @min-[60rem]:row-span-2 @min-[60rem]:row-start-1">
            {frame !== null &&
              renderMap({
                frame,
                lake,
                shown,
                ...(mayMove && { onChange: change }),
                className: 'h-[22rem] @min-[60rem]:h-[26rem]',
              })}
            {mayMove && <Turning shown={shown} onChange={change} disabled={sending} />}
          </div>
          <Why cam={cam} shown={shown} />
        </div>
      </div>
    </InspectorFrame>
  );
}

/** The wedge's two numbers, for when a hand isn't exact enough. */
export function Turning({
  shown,
  onChange,
  disabled,
}: {
  shown: Placement;
  onChange: (next: Placement) => void;
  disabled: boolean;
}) {
  if (shown.bearingDeg === null) {
    return (
      <div>
        <Button size="sm" disabled={disabled} onClick={() => onChange(turnedTo(shown, 0))}>
          Add which way it looks
        </Button>
      </div>
    );
  }
  return (
    <div className="flex min-w-0 flex-wrap items-end gap-(--space-5)">
      <NumberField
        className="w-36"
        label="Looks toward"
        unit={`° ${windDirToCompass(shown.bearingDeg)}`}
        steppers
        // Past north either way, it carries on round, by ten degrees at a time too.
        min={-10}
        max={369}
        value={shown.bearingDeg}
        disabled={disabled}
        onValueChange={(deg) => deg !== null && onChange(turnedTo(shown, deg))}
      />
      <NumberField
        className="w-36"
        label="How wide"
        unit="°"
        steppers
        min={10}
        max={360}
        step={5}
        value={shown.widthDeg}
        disabled={disabled}
        onValueChange={(deg) => deg !== null && onChange(widenedTo(shown, deg))}
      />
      <Button size="sm" disabled={disabled} onClick={() => onChange(withoutDirection(shown))}>
        Leave out the direction
      </Button>
    </div>
  );
}

/** Why we put it there: who says so for each part, and what the guess rests on. */
function Why({ cam, shown }: { cam: StaffCam; shown: Placement }) {
  const { pin, direction, width, privateHome, noPin, noDirection, toConfirm } = cam.camera;
  const nameOf = (id: string) => cam.people.find((p) => p.userId === id)?.displayName ?? null;
  const said = (placed: Placed) => (
    <>
      <span>{placedWords(placed, nameOf)}</span>
      {placed.from !== 'person' && placed.note !== undefined && (
        <span className="text-fg2">{placed.note}</span>
      )}
    </>
  );
  const rows = [
    privateHome === true
      ? { label: 'Spot', value: 'It looks like it’s at somebody’s home, so it gets no pin' }
      : pin !== undefined
        ? { label: 'Spot', value: said(pin.placed) }
        : noPin !== undefined
          ? { label: 'Spot', value: noPin }
          : null,
    direction !== undefined
      ? {
          label: 'Looks',
          value: (
            <>
              <span>{`Toward ${windDirToCompass(direction.bearingDeg)}, ${Math.round(direction.bearingDeg)}°`}</span>
              {said(direction.placed)}
            </>
          ),
        }
      : noDirection !== undefined && shown.bearingDeg === null
        ? { label: 'Looks', value: noDirection }
        : null,
    width !== undefined
      ? {
          label: 'Width',
          value: (
            <>
              <span>{`${Math.round(width.widthDeg)}°`}</span>
              {said(width.placed)}
            </>
          ),
        }
      : null,
    toConfirm !== undefined ? { label: 'To settle', value: toConfirm } : null,
  ].filter((row) => row !== null);
  return rows.length === 0 ? null : (
    <FactList aria-label="Why it’s there" rows={rows} className="content-start" />
  );
}
