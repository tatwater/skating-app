import {
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

import { Button } from '@/components/kit/button';
import { cn } from '@/lib/utils';
import { AERIAL_LOAD_WORDS } from '../consoleWords';
import { type AerialLoadView, aerialCreditLine, aerialStateWords } from './consoleAerial';
import { mapInkStyle } from './mapInks';
import { Spinner } from './spinner';
import {
  measureTextIn,
  type SummerAerialCreditShown,
  summerAerialCreditLine,
} from './summerAerial';

/**
 * **The summer aerial's credit, with its state** (`consoleAerial`'s {@link AerialLoadView}): the
 * program and the months it was flown under the view — *NAIP Aug 2023*, or a range, *NAIP Jun 2021 –
 * Aug 2023* — and what the state adds. The date is drawn on every map that draws the photograph,
 * and a photograph on screen never loses it (D318).
 *
 * - **Loading** (the dates not in yet): *NAIP* and a spinner to its right on one line, the line's
 *   height kept, so the dates replace it without a jump. The region is `aria-busy` and says *Loading
 *   the aerial’s dates* to a reader; the spinner is decorative and still under reduced motion. Once
 *   the dates are in the spinner goes, though the first view's tiles may still be landing.
 * - **Zoom in** below the archive's floor and **None in view** where no cell of the view is in the
 *   archive: *NAIP · Zoom in*, *NAIP · None in view* — never a date, never a dateless *NAIP*.
 * - **Didn’t load**: *NAIP · Didn’t load* with *Try again* when the dates or the archive failed;
 *   once the dates are in, a failed view keeps them (MapLibre may hold an older tile in its place).
 * - **Part didn’t load**: the dates, then *Part didn’t load*, then *Try again*.
 *
 * Two places (founder, 2026-11-27: the map's bottom-right corner back):
 *
 * - **`rack`** — the Body console's: under the rack's *Summer aerial* row, which names the layer.
 *   Every line starts at the switch's left edge and runs across the row's inner width (founder,
 *   2026-11-29), written capitalized at the assist size: the date line, the state on a line of its
 *   own, *Try again* under that. **The date line is always one line** (founder, 2026-11-29): a range
 *   that doesn't fit shows its short-year form (*NAIP Jun ’21 – Aug ’23*), and one that still
 *   doesn't is cut by CSS's ellipsis at its end (`summerAerialCreditLine`). The whole credit stays
 *   the line's text for a reader and the live region, and on hover, or keyboard focus (the line
 *   takes focus only while it shows less than the whole), the whole credit is laid over it on the
 *   same baseline and left edge, overflowing the rack onto the map, ringed in the page's map ground
 *   (`map-halo`, as the scale is) so it reads over the photograph. No scrolling, no motion.
 * - **`dock`** — an embed's (a head map or a pair map has no rack): the same words on one line in
 *   the dock before the scale, bare on the photograph in the dark map's ink with the kit's
 *   `map-halo`, as the scale is drawn beside it; *Try again* beside it on its own plate.
 *
 * The console's idioms for a read in place, at the size of a credit: the words are a polite live
 * region (mounted with the switch), redrawn whole on every change of state so a reader hears the
 * whole line once — *NAIP Aug 2023 · Part didn’t load* — and *Try again* is the kit's extra-small
 * button as `RetryNote` draws it, *Trying again…* (`aria-disabled`, still focusable) until the answer
 * lands. When the photograph recovers and the button goes, focus that was on it stays on the credit
 * rather than dropping to the page.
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
  /** The view's dates (*NAIP Aug 2023*); `null` while they aren't in, or none apply. */
  credit: string | null;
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

  // What the credit says: the dates when this view has them, else *NAIP* and the state's words.
  const dated = credit !== null && load !== 'zoomIn' && load !== 'none';
  const busy = !dated && load === 'loading';
  const line = aerialCreditLine(credit, load);

  // The rack's lines are drawn afresh whenever the line changes (below), and the date line takes
  // focus while it shows less than the whole: focus on it as it is redrawn is owed to the credit,
  // as the button's is — read as the old lines' ref is detached, while they are still on the page.
  const lineKey = busy ? '' : line;
  const drawnLines = useRef<HTMLSpanElement | null>(null);
  const lineOwed = useRef(false);
  const setDrawnLines = useCallback((node: HTMLSpanElement | null) => {
    if (node === null) {
      lineOwed.current = drawnLines.current?.contains(document.activeElement) === true;
    }
    drawnLines.current = node;
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `lineKey` is the redraw this answers.
  useEffect(() => {
    if (lineOwed.current) {
      lineOwed.current = false;
      words.current?.focus();
    }
  }, [lineKey]);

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
    'aria-busy': busy || undefined,
    tabIndex: -1,
    'data-slot': 'body-map-aerial-credit',
    'data-place': place,
    'data-state': load,
  } as const;

  // One line, *NAIP* and the spinner: the spinner is 1em on a line of `leading-none`, so the line
  // is as tall as a date's and the dates replace it without moving anything.
  const loading = (
    <span data-slot="body-map-aerial-date" className="flex items-center gap-[0.35em]">
      NAIP
      <span className="sr-only"> · {AERIAL_LOAD_WORDS.datesLoading}</span>
      <Spinner />
    </span>
  );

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
          {busy ? loading : line}
        </span>
        {retry}
      </span>
    );

  // The rack: the dates (or *NAIP* and the state's words, one line, where there are no dates), then
  // the state on a line of its own after dates.
  const head = dated ? credit : line;
  const stateLine = dated ? aerialStateWords(load) : null;
  return (
    // The row's own pad (0.75 kicker ems): every line starts where the switch does.
    <div
      data-slot="body-map-aerial-sub"
      className="flex flex-col items-start gap-(--space-1_5) ps-[0.75em] pe-[0.75em] pb-(--space-2) text-kick"
    >
      <span
        {...live}
        className="flex w-full flex-col gap-(--space-1) text-assist leading-none text-fg2 outline-none"
      >
        {/* Drawn afresh whenever the line changes, so the region says it whole: a state line
            that only went (the photograph in) is a removal, which a polite region doesn't say.
            The region itself stays, for the switch's description and for focus. */}
        <span key={lineKey} ref={setDrawnLines} className="contents">
          {busy ? loading : <CreditLine text={head} />}
          {stateLine !== null && (
            <>
              {/* One line to a reader: "NAIP Aug 2023 · Part didn’t load". The spaces are text
                  between the column's items, which a flex column doesn't draw. */}{' '}
              <span className="sr-only">·</span>{' '}
              <span data-slot="body-map-aerial-state" className="whitespace-nowrap">
                {stateLine}
              </span>
            </>
          )}
        </span>
      </span>
      {retry}
    </div>
  );
}

/**
 * The rack's date line: one line always (`summerAerialCreditLine`): the credit whole, a range's
 * short-year form, or that cut by CSS at its end (the text drawn is whole — `text-overflow` only
 * draws the ellipsis). Whenever it shows less than the whole credit it is focusable, so a keyboard
 * can show it as a pointer can: on hover or focus the whole credit is laid over the line on the same
 * baseline and left edge, free to run past the rack over the map, ringed in the page's map ground so
 * it reads over the photograph; the line beneath goes clear. A reader hears the whole credit only:
 * the short form and the overlay are hidden from it. The line keeps its box, so nothing moves.
 */
function CreditLine({ text }: { text: string }): ReactNode {
  const ref = useRef<HTMLSpanElement>(null);
  const { shown, cut } = useShown(ref, text);
  const partial = shown !== text || cut;
  return (
    <span
      data-slot="body-map-aerial-line"
      data-cut={cut ? '' : undefined}
      data-short={shown !== text ? '' : undefined}
      // Focusable only while it shows less than the whole: a keyboard reaches the whole credit as a
      // pointer does; a line that shows it all is no stop on the way.
      tabIndex={partial ? 0 : undefined}
      className="group/line relative block w-full outline-none"
    >
      <span
        ref={ref}
        data-slot="body-map-aerial-date"
        aria-hidden={shown !== text || undefined}
        className={cn(
          'block truncate',
          partial && 'group-hover/line:text-transparent group-focus-visible/line:text-transparent',
        )}
      >
        {shown}
      </span>
      {shown !== text && <span className="sr-only">{text}</span>}
      {partial && (
        <span
          aria-hidden="true"
          data-slot="body-map-aerial-whole"
          className={cn(
            'map-halo pointer-events-none absolute top-0 left-0 z-1 hidden whitespace-nowrap',
            'group-hover/line:block group-focus-visible/line:block',
            // The focus ring rides the whole credit while it shows.
            'group-focus-visible/line:rounded-xs group-focus-visible/line:outline-2 group-focus-visible/line:outline-offset-2 group-focus-visible/line:outline-ring',
          )}
        >
          {text}
        </span>
      )}
    </span>
  );
}

/**
 * How `text` shows on its line (`summerAerialCreditLine` on the line's own width and type),
 * measured once laid out and again whenever the line's box changes or the fonts come in. Where
 * nothing lays out (jsdom) every width is 0, so the credit shows whole.
 */
function useShown(ref: RefObject<HTMLSpanElement | null>, text: string): SummerAerialCreditShown {
  const [shown, setShown] = useState<SummerAerialCreditShown & { text: string }>({
    text,
    shown: text,
    cut: false,
  });
  useLayoutEffect(() => {
    const host = ref.current;
    if (!host) return;
    const measure = () => {
      const next = summerAerialCreditLine(
        text,
        host.getBoundingClientRect().width,
        measureTextIn(host),
      );
      setShown((was) =>
        was.text === text && was.shown === next.shown && was.cut === next.cut
          ? was
          : { text, ...next },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    let alive = true;
    void document.fonts?.ready.then(() => {
      if (alive) measure();
    });
    return () => {
      alive = false;
      observer.disconnect();
    };
  }, [ref, text]);
  return shown.text === text ? shown : { shown: text, cut: false };
}
