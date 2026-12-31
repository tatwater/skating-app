import type { ReactNode } from 'react';
import { DeviceCredit } from '@/components/skater/credit/DeviceCredit';
import { cn } from '@/lib/utils';
import { CLEAR_OF_THE_DOCK } from './InstrumentDock';

/** What the lake's name and its towns take of the map's top, px, and the question's bar in their place. */
export const HEAD_ROOM_PX = 60;

/** What the question's bar takes in a pane this wide, px: more in one it takes a second row in (40rem). */
export const questionRoomPx = (paneWidth: number) => (paneWidth < 640 ? 102 : HEAD_ROOM_PX);

/**
 * What lies along the map's top: the lake's name and where it is, or the question the map is asking, in a
 * bar with its *Done*. Over the map rather than above it, so the map keeps its size whichever is up. In a
 * narrow pane (a tablet held up) what to do takes the bar's width under the question. Over the compass ring,
 * as the buttons are.
 */
export function InstrumentHead({
  name,
  credit,
  place,
  question,
  onDone,
}: {
  name: string;
  credit: string | null;
  place: ReactNode;
  question: { t: string; s: string } | null;
  onDone: () => void;
}) {
  if (question === null) return <LakeOverMap name={name} credit={credit} place={place} />;
  return (
    <div
      data-slot="instrument-mode"
      className={cn(
        'absolute top-(--space-4) left-(--space-4) z-(--z-tip) flex min-h-btn items-center gap-(--space-3) border border-solid border-line2 bg-map-plate py-(--space-1) pr-(--space-1_5) pl-(--space-3)',
        '[@container_instrument_(width<40rem)]:flex-wrap [@container_instrument_(width<40rem)]:gap-y-(--space-1)',
        CLEAR_OF_THE_DOCK,
      )}
    >
      <i aria-hidden className="size-2 shrink-0 bg-acc" />
      <span className="shrink-0 text-kick leading-none font-semibold tracking-head text-fg uppercase [@container_instrument_(width<40rem)]:min-w-0 [@container_instrument_(width<40rem)]:flex-1 [@container_instrument_(width<40rem)]:leading-tight">
        {question.t}
      </span>
      <span className="min-w-0 text-assist leading-tight text-fg2 [@container_instrument_(width<40rem)]:order-last [@container_instrument_(width<40rem)]:w-full [@container_instrument_(width<40rem)]:pb-(--space-1)">
        {question.s}
      </span>
      <button
        type="button"
        data-attr="instrument-mode-done"
        onClick={onDone}
        className="ml-auto h-btn-xs shrink-0 cursor-pointer rounded-control border-0 bg-inv-bg px-(--space-3) text-kick font-semibold tracking-head text-inv-fg uppercase outline-none focus-visible:shadow-focus"
      >
        Done
      </button>
    </div>
  );
}

/**
 * The lake's name and where it is, over the top left of its map. The words are the map's to drag and to
 * wheel, as it is beside them, and are ringed in its ground wherever they're drawn.
 */
export function LakeOverMap({
  name,
  credit = null,
  place,
}: {
  name: string;
  credit?: string | null;
  place?: ReactNode;
}) {
  return (
    <div
      data-slot="instrument-head"
      className={cn(
        'map-halo pointer-events-none [--map-ground:var(--map-earth)] absolute top-(--space-4) left-(--space-4) z-(--z-map-control) flex flex-col gap-(--space-1_5)',
        CLEAR_OF_THE_DOCK,
      )}
    >
      <InstrumentTitle name={name} credit={credit} />
      {place}
    </div>
  );
}

/**
 * The instrument's title: the lake, and for a skate from a watch the watch beside it after a
 * hairline, by its own name in its own case (the lake is set in caps; the device never is).
 */
export function InstrumentTitle({ name, credit }: { name: string; credit: string | null }) {
  return (
    <div className="flex items-center gap-(--space-3_5)">
      <h2 className="m-0 text-disp leading-none font-semibold tracking-kick text-fg uppercase">
        {name}
      </h2>
      {credit !== null ? (
        <>
          <i aria-hidden className="block h-4 w-px bg-line2" />
          <DeviceCredit
            credit={credit}
            lead="none"
            className="text-assist leading-none font-medium tracking-[0.02em] text-fg1"
          />
        </>
      ) : null}
    </div>
  );
}
