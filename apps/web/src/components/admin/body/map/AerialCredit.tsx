import { useCallback, useEffect, useId, useRef } from 'react';

import { Button } from '@/components/kit/button';
import { cn } from '@/lib/utils';
import { AERIAL_LOAD_WORDS } from '../consoleWords';
import { type AerialLoadView, aerialCreditLine } from './consoleAerial';
import { mapInkStyle } from './mapInks';

/**
 * **The summer aerial's credit, with its state** (`consoleAerial`'s {@link AerialLoadView}): the
 * program and the month it was flown ("NAIP Jun 2023", or "NAIP" when the service didn't say),
 * then "Loading…" while the photograph isn't all in, "Didn’t load" (or "Part didn’t load") with
 * *Try again* when cells didn't come. The date is drawn on every map that draws the photograph.
 *
 * Two places (founder, 2026-11-27: the map's bottom-right corner back):
 *
 * - **`rack`** — the Body console's: a sub-line under the rack's *Summer aerial* row, which
 *   already names the layer, so no "Aerial ·" before it. Written capitalized at the assist size,
 *   hung under the row's name as the kit's sub-lines hang; the state on a line of its own under
 *   the date, *Try again* under that. Each line holds to one line in the rack's 9rem; *Trying
 *   again…* is the one too wide to hang under the name, so it steps left as far as it must (its
 *   lead-in shrinks) rather than run off the plate.
 * - **`dock`** — an embed's (Class conflicts' head map has no rack): one line in the dock before
 *   the scale, bare on the photograph in the dark map's ink with the kit's `map-halo`, as the scale
 *   is drawn beside it; *Try again* beside it on its own plate.
 *
 * The console's idioms for a read in place, at the size of a credit: the words are a polite live
 * region (mounted with the switch, so a change of state is announced), still — no shimmer, no
 * spinner, so reduced motion has nothing to stop — and *Try again* is the kit's extra-small button
 * as `RetryNote` draws it, *Trying again…* (`aria-disabled`, still focusable) until the answer
 * lands. When the photograph recovers and the button goes, focus that was on it stays on the
 * credit rather than dropping to the page. A reader hears the rack's two lines as one: "NAIP Jun
 * 2023 · Loading…".
 *
 * ⚠ Whether the button held focus is read **as its ref is detached** — while it is still on the
 * page — never from its `blur`. Chromium blurs a focused node as it is removed and jsdom doesn't,
 * so a flag a blur clears reads "not focused" by the time the effect asks: focus fell to the page
 * in the browser while the jsdom test passed. `AerialCredit.stories` holds it in a real one, in
 * both places.
 */
export function AerialCredit({
  credit,
  state,
  place,
  id: givenId,
}: {
  credit: string;
  state: AerialLoadView;
  place: 'rack' | 'dock';
  /** The words' id, when something else is described by them (the rack's switch). */
  id?: string;
}) {
  const { load, onRetry, pending = false } = state;
  const ownId = useId();
  const id = givenId ?? ownId;
  const words = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement | null>(null);
  /** The button went with focus on it: owed to the credit, paid by the effect below. */
  const owed = useRef(false);
  const setButton = useCallback((node: HTMLButtonElement | null) => {
    // React detaches a ref before it takes the node off the page: focus is still readable here.
    if (node === null) {
      owed.current = button.current !== null && document.activeElement === button.current;
    }
    button.current = node;
  }, []);
  const offered = onRetry !== undefined;
  useEffect(() => {
    if (!offered && owed.current) {
      owed.current = false;
      words.current?.focus();
    }
  }, [offered]);
  const retry = offered && (
    <Button
      ref={setButton}
      size="xs"
      data-slot="body-map-aerial-retry"
      className={cn('shrink-0', place === 'dock' && 'bg-map-plate')}
      aria-describedby={id}
      aria-disabled={pending || undefined}
      onClick={() => {
        if (!pending) onRetry();
      }}
    >
      {pending ? AERIAL_LOAD_WORDS.retrying : AERIAL_LOAD_WORDS.retry}
    </Button>
  );
  const live = {
    ref: words,
    id,
    role: 'status',
    'aria-live': 'polite',
    tabIndex: -1,
    'data-slot': 'body-map-aerial-credit',
    'data-place': place,
    'data-state': load,
  } as const;

  if (place === 'dock')
    return (
      // Its own inset from the map's left edge, once a narrow embed's dock runs that far.
      <span className="flex min-w-0 items-center gap-(--space-2) ps-(--space-2_5)">
        <span
          {...live}
          // Words on the map, not chrome on a plate: the dark map's ink over the photograph,
          // ringed in its ground.
          style={mapInkStyle(true)}
          className="map-halo text-kick leading-none font-medium tracking-kick text-balance text-fg2 uppercase outline-none"
        >
          {aerialCreditLine(credit, load)}
        </span>
        {retry}
      </span>
    );

  return (
    // The row's own measures, in its kicker ems: its pad (0.75), the switch (2) and the gap after
    // it (0.9) — so the words hang under the row's name, 2.9 kickers in from the pad.
    <div
      data-slot="body-map-aerial-sub"
      className="flex flex-col items-start gap-(--space-1_5) ps-[0.75em] pe-[0.75em] pb-(--space-2) text-kick"
    >
      <span
        {...live}
        className="ms-[calc(var(--type-kick)*2.9)] flex flex-col gap-(--space-1) text-assist leading-none text-fg2 outline-none"
      >
        {/* Drawn afresh whenever the line changes, so the region says it whole, as the dock's
            one text says it: a state line that only went (the photograph in) is a removal,
            which a polite region doesn't say. The region itself stays, for the switch's
            description and for focus. */}
        <span key={aerialCreditLine(credit, load)} className="contents">
          <span data-slot="body-map-aerial-date">{credit}</span>
          {load !== 'loaded' && (
            <>
              {/* One line to a reader, as the dock's: "NAIP Jun 2023 · Loading…". The spaces are
                  text between the column's items, which a flex column doesn't draw. */}{' '}
              <span className="sr-only">·</span>{' '}
              <span data-slot="body-map-aerial-state">{AERIAL_LOAD_WORDS[load]}</span>
            </>
          )}
        </span>
      </span>
      {retry && (
        <span className="flex w-full">
          {/* The lead-in under the switch: it gives way only as far as a wider button needs. */}
          <span aria-hidden="true" className="w-[calc(var(--type-kick)*2.9)] min-w-0" />
          {retry}
        </span>
      )}
    </div>
  );
}
