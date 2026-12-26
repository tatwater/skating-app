import { Tooltip as TooltipPrimitive } from '@base-ui/react/tooltip';
import { cva, type VariantProps } from 'class-variance-authority';
import { type ReactNode, type Ref, useCallback, useEffect } from 'react';

import { cn } from '@/lib/utils';

/**
 * The kit's Tooltip: shadcn's Base UI tooltip, re-skinned to the console's button tip (the plate
 * that replaced the action bar's explaining lines).
 *
 * - **Not inverted.** A plate in the panel ground with a `line2` edge and the plate shadow —
 *   never shadcn's ink-on-paper; **square** (a container) and **no arrow**.
 * - **Kicker title, then the words**: an optional caps title, ~6 px, then the body in the assist
 *   step. A title-less tip is just the words; a words-less one (*Coming soon*) is just its title.
 * - **Never in navigation.** Rails, lane sidebars and tab rows carry no tooltips — a name that
 *   needs explaining is renamed. In development the trigger reports one placed in a `nav`,
 *   `[role=navigation]`, `[role=tablist]` or `[role=menubar]`.
 * - **A text trigger** (`variant="text"`) draws the dotted rule that hugs its text: an inline-block
 *   a line tall, so the rule sits just under the baseline, clear of descenders.
 * - **A finger can't hover.** On a phone a tooltip never opens. It's right for naming an action (the
 *   press does the thing); where the trigger's whole job is to explain, use `InfoTip`. Nor does it
 *   open on focus the page moved itself (a sheet landing on its first button): on a touch screen only
 *   focus that Tab or an arrow key moved opens one.
 * - It fades on the motion tokens (instant when the pointer moves between tips, and under reduced
 *   motion).
 */

/** Tips under one provider share their delay: once one is open, the next opens at once. */
const TooltipProvider = TooltipPrimitive.Provider;

/** The keys that move focus. A touch screen's own keyboard has none of them. */
const MOVES_FOCUS = new Set(['Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
/** Whether the last thing done on this page moved focus by key. */
let movedByKey = false;
let hearing = false;

/** Hears keys and presses from the first tooltip on: one pair of listeners, for the page's life. */
function hearHands() {
  if (hearing) return;
  hearing = true;
  const heard = (byKey: boolean) => {
    movedByKey = byKey;
  };
  window.addEventListener('keydown', (e) => heard(MOVES_FOCUS.has(e.key)), true);
  window.addEventListener('pointerdown', () => heard(false), true);
}

const focusUnasked = () => !movedByKey && window.matchMedia('(pointer: coarse)').matches;

function Tooltip({ onOpenChange, ...props }: TooltipPrimitive.Root.Props) {
  useEffect(hearHands, []);
  return (
    <TooltipPrimitive.Root
      data-slot="tooltip"
      onOpenChange={(open, details) => {
        if (open && details.reason === 'trigger-focus' && focusUnasked()) {
          details.cancel();
          return;
        }
        onOpenChange?.(open, details);
      }}
      {...props}
    />
  );
}

const triggerVariants = cva('', {
  variants: {
    variant: {
      /** The trigger brings its own look (a Button through `render`, an icon). */
      plain: '',
      /** Text with more on hover: the dotted rule that hugs its text. */
      text: [
        'inline-block cursor-help border-b border-dotted border-fg3 pb-px leading-[1.1] outline-none',
        'focus-visible:shadow-focus',
      ],
    },
  },
  defaultVariants: { variant: 'plain' },
});

/** Where a tooltip may not go: navigation of any kind. */
const NAVIGATION = 'nav, [role="navigation"], [role="tablist"], [role="menubar"]';

/** Reports (in development) a trigger placed inside navigation. Exported for its test. */
function reportTooltipInNavigation(el: Element | null): boolean {
  if (el?.closest(NAVIGATION) == null) return false;
  console.error(
    'Kit Tooltip: tooltips never appear in navigation (rails, lane sidebars, tab rows). Rename the item, or let the page it opens say what it is.',
    el,
  );
  return true;
}

type TooltipTriggerProps = TooltipPrimitive.Trigger.Props & VariantProps<typeof triggerVariants>;

function TooltipTrigger({ className, variant = 'plain', ref, ...props }: TooltipTriggerProps) {
  const guard = useCallback(
    (el: HTMLElement | null) => {
      // A production build drops the check; that branch is the build's, not a behavior to test.
      /* v8 ignore next */
      if (import.meta.env.DEV) reportTooltipInNavigation(el);
      assignRef(ref, el);
    },
    [ref],
  );
  return (
    <TooltipPrimitive.Trigger
      data-slot="tooltip-trigger"
      ref={guard}
      className={cn(triggerVariants({ variant }), className)}
      {...props}
    />
  );
}

/** The tip's plate and its fade. Shared with `InfoTip`'s tapped one, so the two can't drift apart. */
const TIP_PLATE = [
  'flex w-max max-w-[20rem] flex-col gap-(--space-1_5) px-(--space-3) py-(--space-2_5) text-left',
  'rounded-container border border-solid border-line2 bg-plate-solid shadow-plate',
  // The plate names its face, as every kit popup does: portaled to `body`, it would otherwise take
  // whatever face the page's `body` carries, not the kit's.
  'font-(family-name:--family-sans)',
  'transition-opacity duration-(--duration-fast) ease-standard data-instant:duration-0',
  'data-starting-style:opacity-0 data-ending-style:opacity-0',
];

/** What a tip says: its caps title, then its words. */
function TipWords({ title, children }: { title?: ReactNode; children?: ReactNode }) {
  return (
    <>
      {title != null && (
        <span
          data-slot="tooltip-title"
          className="text-kick leading-none font-medium tracking-head text-fg uppercase"
        >
          {title}
        </span>
      )}
      {/* A tip that is only its title (*Coming soon*) draws no empty body under it. */}
      {children != null && (
        <span
          data-slot="tooltip-body"
          className="text-assist leading-(--lead-list) font-regular tracking-normal text-fg2 normal-case"
        >
          {children}
        </span>
      )}
    </>
  );
}

type TooltipContentProps = Omit<TooltipPrimitive.Popup.Props, 'title'> &
  Pick<TooltipPrimitive.Positioner.Props, 'align' | 'alignOffset' | 'side' | 'sideOffset'> &
  Pick<TooltipPrimitive.Portal.Props, 'container'> & {
    /** A caps title over the words ("Promote"). */
    title?: ReactNode;
  };

function TooltipContent({
  className,
  title,
  side = 'top',
  sideOffset = 8,
  align = 'center',
  alignOffset = 0,
  container,
  children,
  ...props
}: TooltipContentProps) {
  return (
    <TooltipPrimitive.Portal container={container}>
      <TooltipPrimitive.Positioner
        align={align}
        alignOffset={alignOffset}
        side={side}
        sideOffset={sideOffset}
        // Above every layer, sheets, viewers and toasts included: a tip belongs to whatever it points at.
        className="isolate z-[calc(var(--z-toast)+1)]"
      >
        <TooltipPrimitive.Popup
          data-slot="tooltip-content"
          className={cn(TIP_PLATE, className)}
          {...props}
        >
          <TipWords title={title}>{children}</TipWords>
        </TooltipPrimitive.Popup>
      </TooltipPrimitive.Positioner>
    </TooltipPrimitive.Portal>
  );
}

function assignRef<T>(ref: Ref<T> | undefined, value: T): void {
  if (typeof ref === 'function') ref(value);
  else if (ref != null) ref.current = value;
}

export {
  reportTooltipInNavigation,
  TIP_PLATE,
  TipWords,
  Tooltip,
  TooltipContent,
  type TooltipContentProps,
  TooltipProvider,
  TooltipTrigger,
  type TooltipTriggerProps,
};
