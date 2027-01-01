import { Popover as PopoverPrimitive } from '@base-ui/react/popover';
import { isValidElement, type ReactElement, type ReactNode, useId, useRef, useState } from 'react';

import { cn } from '@/lib/utils';

import { Button } from './button';
import { useOverlayBack } from './overlay-back';
import {
  TIP_PLATE,
  TipWords,
  Tooltip,
  TooltipContent,
  type TooltipContentProps,
  TooltipTrigger,
} from './tooltip';

/**
 * Words with more to say, for a trigger whose **only job is to explain** (a term, a mark, a badge):
 * the kit's Tooltip on hover and on keyboard focus, and the same plate on a press, so a finger —
 * which can't hover — reads it too.
 *
 * - **Pressed, it's a Popover**: it stays until a press elsewhere, Esc or a second press, and a
 *   screen reader is taken to it. Hovered or focused, it's the Tooltip, and it goes when you do.
 * - **Never on an action.** A button that does something keeps `Tooltip`: here the press is taken.
 * - **The trigger is a real button.** Pass its words or its icon as `children`; a kit `Button` (or a
 *   `<button>`) passed whole is used as it is, never nested in another. An icon alone needs a
 *   `label`.
 * - `variant="text"` draws the dotted rule that says there's more here; a finger gets that hint
 *   too, so prefer it for words. The rules on where a tooltip may go (never in navigation) hold.
 */
type InfoTipProps = Pick<TooltipContentProps, 'align' | 'side' | 'container' | 'title'> & {
  /** What it says. */
  content: ReactNode;
  /** The trigger: its words or icon, or a whole kit `Button`. */
  children: ReactNode;
  /** The trigger's name, where what it shows doesn't say it (an icon alone). */
  label?: string;
  variant?: 'plain' | 'text';
  /** The trigger's own classes. */
  className?: string;
  'data-attr'?: string;
};

function InfoTip({
  content,
  title,
  children,
  label,
  variant = 'plain',
  side = 'top',
  align = 'center',
  container,
  className,
  'data-attr': dataAttr,
}: InfoTipProps) {
  const triggerId = useId();
  const [pressed, setPressed] = useState(false);
  const [hinted, setHinted] = useState(false);
  /** The plate has just handed focus back: that focus isn't someone asking to read it again. */
  const returning = useRef(false);
  const own = isButton(children) ? { render: children } : { children };
  const { root } = useOverlayBack<PopoverPrimitive.Root.Props>({
    open: pressed,
    onOpenChange: (open) => {
      returning.current = !open;
      setHinted(false);
      setPressed(open);
    },
  });
  return (
    <Tooltip
      open={hinted && !pressed}
      onOpenChange={(open, details) => {
        if (open && details.reason === 'trigger-focus' && returning.current) return;
        setHinted(open);
      }}
    >
      <PopoverPrimitive.Root {...root}>
        <PopoverPrimitive.Trigger
          id={triggerId}
          aria-label={label}
          data-attr={dataAttr}
          onBlur={() => {
            returning.current = false;
          }}
          render={
            <TooltipTrigger
              data-slot="info-tip"
              variant={variant}
              className={cn(
                'cursor-help rounded-control outline-none focus-visible:shadow-focus pointer-coarse:hit',
                className,
              )}
              {...own}
            />
          }
        />
        <PopoverPrimitive.Portal container={container}>
          <PopoverPrimitive.Positioner
            align={align}
            side={side}
            sideOffset={8}
            className="isolate z-[calc(var(--z-toast)+1)]"
          >
            <PopoverPrimitive.Popup
              data-slot="info-tip-content"
              aria-labelledby={triggerId}
              className={cn(
                TIP_PLATE,
                GROUND,
                'max-w-[min(20rem,var(--available-width))] outline-none data-open:pointer-events-auto',
              )}
            >
              <TipWords title={title}>{content}</TipWords>
              <PopoverPrimitive.Close tabIndex={-1} className="sr-only">
                Close
              </PopoverPrimitive.Close>
            </PopoverPrimitive.Popup>
          </PopoverPrimitive.Positioner>
        </PopoverPrimitive.Portal>
      </PopoverPrimitive.Root>
      <TooltipContent
        side={side}
        align={align}
        className={GROUND}
        {...(title !== undefined ? { title } : {})}
        {...(container !== undefined ? { container } : {})}
      >
        {content}
      </TooltipContent>
    </Tooltip>
  );
}

/** The plate's color with nothing showing through: this one is read, often over a page of text. */
const GROUND = 'bg-panel';

/** A trigger that is already a button: wrapped in another it would be invalid, and unpressable. */
function isButton(children: ReactNode): children is ReactElement<Record<string, unknown>> {
  return isValidElement(children) && (children.type === Button || children.type === 'button');
}

export { InfoTip, type InfoTipProps };
