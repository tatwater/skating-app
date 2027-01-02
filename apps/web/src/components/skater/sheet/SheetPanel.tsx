import { Collapsible as CollapsiblePrimitive } from '@base-ui/react/collapsible';
import { createContext, type MouseEvent, type ReactNode, type Ref, use, useId } from 'react';
import { Collapsible, CollapsibleChevron, CollapsibleContent } from '@/components/kit/collapsible';
import { InfoTip } from '@/components/kit/info-tip';
import { cn } from '@/lib/utils';
import { useSheetContainer } from './sheetSlots';

/**
 * One question of the report sheet (B03 §5, boards 5.1–5.12): the folded line is the 44 px row —
 * the square (hollow, filled once answered, amber while a refused *Post* needs it or it's left
 * half done), the title in
 * caps, the answer's summary at the right in mono, the chevron — and the whole row opens it.
 *
 * **No helper lines under a head** (Review 3): what a control needs explaining says so in a tooltip
 * on that control (`SubLabel`'s `tip`). What a panel still prints (`SheetHint`) is state — a refusal,
 * an empty list — never instructions.
 *
 * The open/closed state is the sheet's own (`collapsed`, core's reducer), so a reload and a second
 * tab keep it; the kit `Collapsible` draws the reveal.
 */
export function SheetPanel({
  label,
  summary,
  collapsed,
  onToggle,
  gap = false,
  unfinished,
  children,
  id,
}: {
  label: string;
  summary: string;
  collapsed: boolean;
  onToggle: () => void;
  /** A refused *Post* needs this section (D189). */
  gap?: boolean;
  /** Something in it was begun and isn't done, in a few words: said on the folded line, in amber. */
  unfinished?: string | undefined;
  children: ReactNode;
  id?: string;
}) {
  const filled = summary.length > 0;
  const amber = gap || unfinished !== undefined;
  return (
    <Collapsible
      {...(id !== undefined ? { id } : {})}
      open={!collapsed}
      onOpenChange={(open) => {
        if (open === collapsed) onToggle();
      }}
      data-slot="sheet-section"
      data-gap={gap ? '' : undefined}
      className="border-0 border-b border-solid border-line"
    >
      <CollapsiblePrimitive.Trigger
        data-slot="sheet-section-trigger"
        data-attr={id}
        className={cn(
          'group/collapsible flex h-11 w-full cursor-pointer items-center gap-(--space-2_5) border-0 bg-transparent px-0 text-left outline-none',
          'focus-visible:shadow-focus',
        )}
      >
        <StatusSquare state={amber ? 'needed' : filled ? 'filled' : 'empty'} />
        <span className="text-kick leading-none font-semibold tracking-head text-fg uppercase">
          {label}
        </span>
        <span
          data-slot="sheet-section-value"
          className={cn(
            'ml-auto min-w-0 truncate font-(family-name:--family-mono) text-mono-sm leading-snug',
            amber ? 'text-warn' : 'text-fg2',
          )}
        >
          {gap ? 'Needed' : collapsed ? (unfinished ?? summary) : ''}
        </span>
        <CollapsibleChevron className="text-fg3 group-data-panel-open/collapsible:rotate-90" />
      </CollapsiblePrimitive.Trigger>
      {/* Kept mounted while folded: a panel's own effects (the pinned minute, the bundle prompt's
        candidates) are the sheet's, and must run whether or not the author has opened it. */}
      {/* Clipped and not hidden, which would make a scroller of it: an open question's head couldn't stay up. */}
      <CollapsibleContent keepMounted className="overflow-clip">
        <div className="flex flex-col gap-(--space-2_5) pt-0.5 pb-(--space-4_5)">
          <Folded value={collapsed}>{children}</Folded>
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

/**
 * One of the three at the top of the sheet (D784), which never fold: the same square and title as a section's
 * own line, and its answers under it. The three are one group, so there's no rule between them.
 *
 * Said to be needed before anybody presses *Post* (`wanted`), quietly; in amber once one was refused for it.
 */
export function SheetQuestion({
  id,
  label,
  filled,
  wanted = false,
  gap = false,
  children,
}: {
  id: string;
  label: string;
  filled: boolean;
  /** It has to be answered to post, and isn't yet. */
  wanted?: boolean;
  /** A refused *Post* needs it. */
  gap?: boolean;
  children: ReactNode;
}) {
  const labelId = useId();
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset's legend won't sit in the row with the square.
    <div
      id={id}
      role="group"
      aria-labelledby={labelId}
      data-slot="sheet-question"
      data-gap={gap ? '' : undefined}
      className="flex flex-col pb-(--space-2) last:pb-(--space-4_5)"
    >
      <div id={labelId} className="flex h-11 items-center gap-(--space-2_5)">
        <StatusSquare state={gap ? 'needed' : filled ? 'filled' : 'empty'} />
        <span className="text-kick leading-none font-semibold tracking-head text-fg uppercase">
          {label}
        </span>{' '}
        {gap || wanted ? (
          <span
            data-slot="sheet-question-needed"
            className={cn(
              'ml-auto font-(family-name:--family-mono) text-mono-sm leading-snug whitespace-nowrap',
              gap ? 'text-warn' : 'text-fg2',
            )}
          >
            {gap ? 'Needed' : 'Needed to post'}
          </span>
        ) : null}
      </div>
      <div className="flex flex-col gap-(--space-2_5) pt-0.5">{children}</div>
    </div>
  );
}

const Folded = createContext(false);
/** Is the section this is in folded? It stays mounted there, and nobody can see what it asks. */
export const useFolded = (): boolean => use(Folded);

/** A small caps label — a kicker over a value. */
export function Eyebrow({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        'text-kick leading-none font-medium tracking-head text-fg3 uppercase',
        className,
      )}
    >
      {children}
    </span>
  );
}

/** The section's square: hollow, answered, needed — or ice (saved, live). */
export function StatusSquare({ state }: { state: 'empty' | 'filled' | 'needed' | 'ice' }) {
  return (
    <span
      aria-hidden
      data-state={state}
      className={cn(
        'inline-block size-2 shrink-0',
        state === 'empty' && 'inset-ring inset-ring-fg2',
        state === 'filled' && 'bg-fg1',
        state === 'needed' && 'bg-warn shadow-[0_0_6px_var(--warn)]',
        state === 'ice' && 'bg-acc',
      )}
    />
  );
}

/** A state line inside a panel — a refusal, an empty list. Never instructions (those are tooltips). */
export function SheetHint({ children }: { children: ReactNode }) {
  return <p className="m-0 text-assist leading-body text-fg3 [text-wrap:pretty]">{children}</p>;
}

/**
 * A sub-question's label ("Did it hold you?"). `tip` is what it would have explained in a helper
 * line, as the one tooltip style, on the label itself — on a tap too, where there is no hover.
 */
export function SubLabel({ children, tip }: { children: ReactNode; tip?: string }) {
  const container = useSheetContainer();
  const label = (
    <span className="text-kick leading-none font-medium tracking-head text-fg3 uppercase">
      {children}
    </span>
  );
  return (
    <p className="m-0 mt-(--space-1_5)">
      {tip === undefined ? (
        label
      ) : (
        <InfoTip variant="text" content={tip} {...(container !== null ? { container } : {})}>
          {label}
        </InfoTip>
      )}
    </p>
  );
}

/**
 * A question asked in place (where, put-in): the open card with its Done. Ice: the map is the input.
 *
 * Its head stays up while any of it is on the screen: on a phone the answers are longer than the screen is, and
 * what's being asked, *Skip* and *Done* were off the top of it by the time one had been given.
 */
export function QuestionBlock({
  title,
  onDone,
  extra,
  top,
  children,
  ...box
}: {
  title: string;
  onDone: () => void;
  extra?: ReactNode;
  /** Where it starts, which its head isn't once the rest has gone by under it. */
  top?: Ref<HTMLSpanElement>;
  children: ReactNode;
  /** For one that comes into view as it opens (`useComesIntoView`). */
  ref?: Ref<HTMLDivElement>;
  onClickCapture?: (e: MouseEvent) => void;
}) {
  return (
    <div
      {...box}
      className="relative flex flex-col gap-(--space-2) border border-solid border-acc bg-bg bg-linear-to-r from-acc-wash to-acc-wash p-(--space-3_5) pt-0"
    >
      <span ref={top} aria-hidden className="absolute -top-px left-0 h-px w-px" />
      <div
        data-slot="question-head"
        className="sticky top-0 z-(--z-raised) -mx-(--space-3_5) flex items-center gap-(--space-2_5) bg-bg bg-linear-to-r from-acc-wash to-acc-wash px-(--space-3_5) pt-(--space-3) pb-(--space-2)"
      >
        <span className="min-w-0 flex-1 text-kick leading-snug font-semibold tracking-head text-fg uppercase [text-wrap:balance]">
          {title}
        </span>
        {extra}
        <button
          type="button"
          onClick={onDone}
          data-attr="sheet-question-done"
          className="h-btn-xs rounded-control border-0 bg-inv-bg px-(--space-2_5) text-kick font-semibold tracking-head text-inv-fg uppercase outline-none focus-visible:shadow-focus"
        >
          Done
        </button>
      </div>
      {children}
    </div>
  );
}
