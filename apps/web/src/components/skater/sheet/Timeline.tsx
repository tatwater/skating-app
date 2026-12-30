import {
  caretLabel,
  caretValueText,
  type TimelineModel,
  timelineCaretBounds,
  timelineFraction,
  timelineMsAt,
} from '@skating/core';
import {
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useRef,
  useState,
} from 'react';
import { cn } from '@/lib/utils';

const MINUTE_MS = 60_000;
const QUARTER_MS = 15 * MINUTE_MS;
/**
 * A caret's label: tabular figures in a box as wide as its longest form ("START 12:59"), so a drag
 * that changes its digits never moves the box (no layout shift as it follows the handle).
 */
const CARET_LABEL =
  'inline-block min-w-[11ch] whitespace-nowrap text-center font-semibold text-[10px] tabular-nums translate-x-(--lean) lg:translate-x-(--lean-wide)';

/**
 * START and END, centered on their carets, are set over one another where the skate is narrower on the
 * ruler than a label: any on a tablet's, a short one (24 minutes, say) on a desk's. There each leans
 * away from the other, both the same way where leaning apart would take one off the pane.
 */
function leans(start: number | undefined, end: number | undefined) {
  const tablet = leanApart(start, end, { within: 0.4, edge: 0.2 });
  const desk = leanApart(start, end, { within: 0.14, edge: 0.06 });
  const at = (i: 0 | 1) => ({ '--lean': tablet[i], '--lean-wide': desk[i] }) as CSSProperties;
  return { start: at(0), end: at(1) };
}

/** How far each label moves, start then end, on a ruler where `within` of it is a label's width. */
function leanApart(
  start: number | undefined,
  end: number | undefined,
  { within, edge }: { within: number; edge: number },
): [start: string, end: string] {
  if (start === undefined || end === undefined) return ['0', '0'];
  // A start past its end, kept while it's said to be wrong: the two have changed sides.
  if (start > end) {
    const [first, second] = leanApart(end, start, { within, edge });
    return [second, first];
  }
  if (end - start > within) return ['0', '0'];
  if (start < edge) return ['0', '100%'];
  if (end > 1 - edge) return ['-100%', '0'];
  return ['-50%', '50%'];
}

/**
 * The timeline (A10-6 / D206): core's `timelineModel` drawn as a ruler. Hour ticks with their
 * labels below the line; sunrise and sunset as amber ticks; the start and end of this Report as
 * ice carets with the skate as a filled span between them; *now* in ink; the Post's other Reports
 * as faded spans with their number; photos as small squares at their minute; D192's ladder as the
 * tappable half-hours.
 *
 * **The carets drag.** A pointer on START or END moves it along the ruler and hands the minute
 * back through `onSetStart` / `onSetEnd` on release — the WHEN section's fields are the keyboard's
 * way to the same values (founder call 2026-09-23: all three set from either). A click that does
 * not move commits nothing: the caret's own minute is where a drag starts from, so a press on the
 * label is not an edit. A tap on a ladder tick chooses that half-hour as the end. With an end but
 * no start yet, a dimmed START? caret waits an hour before the end — dragging it places the start,
 * the same gesture that moves it (founder, 2026-11-07). Nothing here is a safety claim (D3).
 *
 * **A dragged caret says its minute as it goes** (founder, 2026-11-15): the label follows the handle
 * with exactly what a release there would save — `caretLabel` on the dragged minute, in the lake's
 * zone, the one rule the settled caret uses — so the author drags to the time rather than until it
 * looks right. The label's box is a fixed width of tabular figures, so nothing shifts as the digits
 * change. Each caret is a slider: arrows step a minute (Page Up / Page Down a quarter hour, Home /
 * End to the bounds) and commit each step, and its `aria-valuetext` is the minute and its day.
 */
export function Timeline({
  model,
  onSetEnd,
  onSetStart,
  dim = false,
  endLocked = false,
}: {
  model: TimelineModel;
  onSetEnd?: (ms: number) => void;
  onSetStart?: (ms: number) => void;
  dim?: boolean;
  /** A track's end is exact (`gps`) and is not dragged off it. */
  endLocked?: boolean;
}) {
  const ref = useRef<HTMLFieldSetElement>(null);
  const [drag, setDrag] = useState<{ kind: 'start' | 'end'; ms: number; moved: boolean } | null>(
    null,
  );

  const fractionAt = (clientX: number): number => {
    const rect = ref.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return 0;
    return (clientX - rect.left) / rect.width;
  };
  const begin =
    (kind: 'start' | 'end', fromMs: number) => (e: ReactPointerEvent<HTMLButtonElement>) => {
      if (kind === 'end' && (endLocked || !onSetEnd)) return;
      if (kind === 'start' && !onSetStart) return;
      // jsdom has no pointer capture; a browser does, and it keeps the drag when it leaves the caret.
      if (typeof e.currentTarget.setPointerCapture === 'function') {
        e.currentTarget.setPointerCapture(e.pointerId);
      }
      setDrag({ kind, ms: fromMs, moved: false });
    };
  const move = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (!drag) return;
    const { min, max } = timelineCaretBounds(model, drag.kind);
    const ms = Math.min(max, Math.max(min, timelineMsAt(model, fractionAt(e.clientX))));
    setDrag({ ...drag, ms, moved: true });
  };
  const end = () => {
    if (!drag) return;
    if (drag.moved) {
      if (drag.kind === 'end') onSetEnd?.(drag.ms);
      else onSetStart?.(drag.ms);
    }
    setDrag(null);
  };
  // The waiting START? is its own element: once a key places the start, the real caret replaces it
  // on the render the commit brings, so the focus follows to the caret and the next key keeps
  // stepping it. One shot: a commit that brings no caret leaves nothing armed for a later render.
  const focusStart = useRef(false);
  useEffect(() => {
    if (!focusStart.current) return;
    focusStart.current = false;
    ref.current?.querySelector<HTMLElement>('[data-caret="start"]')?.focus();
  });
  /** The keyboard's drag: a step per key, committed at once, clamped as a drag is. */
  const key =
    (kind: 'start' | 'end', fromMs: number, placing = false) =>
    (e: ReactKeyboardEvent<HTMLButtonElement>) => {
      const commit = kind === 'end' ? (endLocked ? undefined : onSetEnd) : onSetStart;
      if (!commit) return;
      const { min, max } = timelineCaretBounds(model, kind);
      const by: Record<string, number> = {
        ArrowLeft: -MINUTE_MS,
        ArrowDown: -MINUTE_MS,
        ArrowRight: MINUTE_MS,
        ArrowUp: MINUTE_MS,
        PageDown: -QUARTER_MS,
        PageUp: QUARTER_MS,
      };
      const to =
        e.key === 'Home'
          ? min
          : e.key === 'End'
            ? max
            : by[e.key] !== undefined
              ? fromMs + (by[e.key] as number)
              : null;
      if (to === null) return;
      e.preventDefault();
      const next = Math.min(max, Math.max(min, to));
      if (next === fromMs) return;
      if (placing) focusStart.current = true;
      commit(next);
    };
  /** A draggable caret's slider semantics, at the minute it stands on now (dragged or not). */
  const slider = (kind: 'start' | 'end', ms: number) => {
    const { min, max } = timelineCaretBounds(model, kind);
    return {
      role: 'slider' as const,
      'aria-label': kind === 'end' ? 'End time' : 'Start time',
      'aria-valuemin': min,
      'aria-valuemax': max,
      'aria-valuenow': ms,
      'aria-valuetext': caretValueText(ms, model.timeZone),
      'aria-orientation': 'horizontal' as const,
    };
  };

  const pct = (fraction: number) => `${fraction * 100}%`;
  const marks = model.marks.map((m) =>
    drag && m.kind === drag.kind && (m.kind === 'start' || m.kind === 'end')
      ? {
          ...m,
          ms: drag.ms,
          fraction: timelineFraction(model, drag.ms),
          label: caretLabel(m.kind, drag.ms, model.timeZone),
        }
      : m,
  );
  const endBounds = timelineCaretBounds(model, 'end');
  const mine = model.spans.find((s) => s.mine);
  const startMark = marks.find((m) => m.kind === 'start');
  const endMark = marks.find((m) => m.kind === 'end');

  /** The start a skate with only an end waits at, for the author to drag. */
  const waitingStart = () => {
    if (startMark !== undefined || endMark === undefined || onSetStart === undefined) return null;
    const { min, max } = timelineCaretBounds(model, 'start');
    const restMs = Math.min(max, Math.max(min, endMark.ms - 3_600_000));
    const ms = drag?.kind === 'start' ? drag.ms : restMs;
    return { restMs, ms, fraction: timelineFraction(model, ms) };
  };
  const waiting = waitingStart();
  const lean = leans(startMark?.fraction ?? waiting?.fraction, endMark?.fraction);
  // Every third hour is named where a name is wider than an hour, NOON always one of them.
  const noon = model.ticks.findIndex((t) => t.label === 'NOON');
  const named = (i: number) => (i - Math.max(noon, 0)) % 3 === 0;

  return (
    <fieldset
      ref={ref}
      // Stepped back in a sub-mode: `sheet-dim` stops the pointer, `inert` the keyboard.
      inert={dim || undefined}
      className={cn(
        'relative mx-9 h-[72px] max-lg:h-[84px] select-none border-0 p-0 font-mono',
        dim && 'sheet-dim',
      )}
      aria-label="The day, as a timeline"
    >
      {/* The base line */}
      <div className="absolute top-10 right-0 left-0 h-px bg-border-strong/60" />
      {/* The other Reports' spans, then this skate's */}
      {model.spans
        .filter((s) => !s.mine)
        .map((s) => (
          <div
            key={s.id}
            className="absolute top-[38px] h-[5px] bg-foreground-muted/35"
            style={{ left: pct(s.from), width: pct(Math.max(s.to - s.from, 0.004)) }}
          >
            {s.label ? (
              <span className="-translate-x-1/2 absolute top-[-14px] left-1/2 whitespace-nowrap text-[9px] text-foreground-muted">
                {s.label}
              </span>
            ) : null}
          </div>
        ))}
      {mine && startMark && endMark ? (
        <div
          className="absolute top-[38px] h-[5px] bg-primary/80"
          style={{
            left: pct(Math.min(startMark.fraction, endMark.fraction)),
            width: pct(Math.max(Math.abs(endMark.fraction - startMark.fraction), 0.002)),
          }}
        />
      ) : null}
      {/* Hour ticks */}
      {model.ticks.map((t, i) => (
        <div
          key={t.ms}
          className="absolute top-9 h-[9px] w-px bg-border-strong"
          style={{ left: pct(t.fraction) }}
        >
          <span
            data-hour-label
            className={cn(
              '-translate-x-1/2 absolute top-[14px] left-0 whitespace-nowrap text-[10px] text-foreground-muted',
              !named(i) && 'max-lg:hidden',
            )}
          >
            {t.label}
          </span>
        </div>
      ))}
      {/* The ladder: tappable half-hours (D192) */}
      {model.ladder.map((l) => (
        <button
          key={l.ms}
          type="button"
          // A half-hour at or before the start (or past *now*) would invert the skate; it is drawn
          // but not offered.
          disabled={l.ms < endBounds.min || l.ms > endBounds.max}
          onClick={() => onSetEnd?.(l.ms)}
          aria-label={`End about ${l.label}`}
          className="-translate-x-1/2 absolute top-[30px] h-5 w-3 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-40"
          style={{ left: pct(l.fraction) }}
        >
          <span
            className={cn(
              'mx-auto block h-3 w-px',
              l.pinned ? 'bg-foreground' : 'bg-foreground-muted',
            )}
          />
        </button>
      ))}
      {/* Photos */}
      {model.photos.map((p) => (
        <span
          key={p.id}
          aria-hidden
          className={cn(
            'absolute top-7 size-[6px] border',
            p.placed
              ? 'border-primary bg-primary'
              : p.mine
                ? 'border-foreground bg-background'
                : 'border-foreground-muted bg-background',
          )}
          style={{ left: `calc(${pct(p.fraction)} - 3px)` }}
        />
      ))}
      {/* No start yet: a dimmed caret an hour before the end — dragging it places the start. */}
      {waiting !== null ? (
        <button
          type="button"
          {...slider('start', waiting.ms)}
          aria-label="Place the start, drag to set"
          // No start yet: the minute it waits at is not a value the author gave.
          {...(drag?.kind === 'start' ? {} : { 'aria-valuetext': 'Not set yet' })}
          onKeyDown={key('start', waiting.restMs, true)}
          onPointerDown={begin('start', waiting.restMs)}
          onPointerMove={move}
          onPointerUp={end}
          onPointerCancel={() => setDrag(null)}
          className="-translate-x-1/2 absolute top-3 flex h-10 w-6 cursor-ew-resize flex-col items-center focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          style={{ left: pct(waiting.fraction) }}
        >
          <span className={cn(CARET_LABEL, 'text-foreground-muted')} style={lean.start}>
            {drag?.kind === 'start' ? caretLabel('start', drag.ms, model.timeZone) : 'START?'}
          </span>
          <span
            aria-hidden
            className="mt-0.5 size-0 border-x-[5px] border-x-transparent border-t-[7px] border-t-primary/40"
          />
          <span className="h-4 w-px bg-primary/40" />
        </button>
      ) : null}
      {/* Marks */}
      {marks.map((m) => {
        if (m.kind === 'sunrise' || m.kind === 'sunset') {
          return (
            <div
              key={m.kind}
              className="absolute top-[34px] h-3 w-px bg-warning"
              style={{ left: pct(m.fraction) }}
            >
              <span className="-translate-x-1/2 absolute top-[-16px] left-0 whitespace-nowrap text-[10px] text-warning max-lg:top-[-34px]">
                {m.label}
              </span>
            </div>
          );
        }
        if (m.kind === 'now') {
          return (
            <div
              key={m.kind}
              className="absolute top-7 h-5 w-px bg-foreground"
              style={{ left: pct(m.fraction) }}
            >
              <span className="-translate-x-1/2 absolute top-[24px] left-0 whitespace-nowrap font-semibold max-lg:top-[38px] text-[10px] text-foreground">
                {m.label}
              </span>
            </div>
          );
        }
        const draggable =
          m.kind === 'end' ? !endLocked && onSetEnd !== undefined : onSetStart !== undefined;
        return (
          <button
            key={m.kind}
            type="button"
            data-caret={m.kind}
            {...(draggable ? slider(m.kind, m.ms) : { 'aria-label': m.label })}
            {...(draggable ? { onKeyDown: key(m.kind, m.ms) } : {})}
            onPointerDown={begin(m.kind, m.ms)}
            onPointerMove={move}
            onPointerUp={end}
            onPointerCancel={() => setDrag(null)}
            className={cn(
              '-translate-x-1/2 absolute top-3 flex h-10 w-6 flex-col items-center focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
              draggable ? 'cursor-ew-resize' : 'cursor-default',
            )}
            style={{ left: pct(m.fraction) }}
          >
            <span
              className={cn(CARET_LABEL, 'text-foreground')}
              style={m.kind === 'end' ? lean.end : lean.start}
            >
              {m.label}
            </span>
            <span
              className={cn(
                'mt-0.5 size-0 border-x-[5px] border-x-transparent border-t-[7px]',
                m.kind === 'end' ? 'border-t-primary' : 'border-t-primary/70',
              )}
              style={{ filter: 'drop-shadow(0 0 4px var(--ring))' }}
            />
            <span className="h-4 w-px bg-primary" />
          </button>
        );
      })}
    </fieldset>
  );
}
