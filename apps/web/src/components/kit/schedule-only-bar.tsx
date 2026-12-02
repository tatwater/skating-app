import { Toolbar, ToolbarGroup, ToolbarLabel, type ToolbarProps } from './toolbar';

/**
 * **A bar with nothing to press** (Weather's registry walk and season watch, every Retention cron):
 * where a cron's *Run now* would float at its pane's foot, the action bar's plate holding its kicker
 * and one plain line instead — *Runs on schedule only · <why>* — in the bar's assist voice, never a
 * disabled button whose tooltip a tap can't open. The line is words, not a control: it takes no key
 * and no Tab stop, and a reader meets it as the bar's group (`label`, the kicker: *This cron*, *This
 * sweep*).
 *
 * The kit's `Toolbar`, floated as `ActionBar` floats it (`space-2` clear of the pane's foot and sides,
 * centered, as wide as its words). It doesn't take `ActionBar`'s narrow switch: that measures buttons,
 * and a line that wraps changes its own width as the bar changes form, so the two would chase each
 * other. Here the line simply wraps on a narrow pane, under its kicker's line, never sideways.
 */

type ScheduleOnlyBarProps = Omit<ToolbarProps, 'children' | 'aria-label' | 'full'> & {
  /** The bar's kicker and its name for a reader (*This cron*). */
  label: string;
  /** The whole line: *Runs on schedule only · It runs on Sundays and after each corpus load.* */
  text: string;
  /** The line's `data-slot`, for a page's tests (`schedule-only` by default). */
  lineSlot?: string;
};

/** The line's look: the bar's assist voice, not a button's. */
const LINE = 'min-w-0 px-(--space-2) text-assist leading-snug text-fg2';

function ScheduleOnlyBar({
  label,
  text,
  lineSlot = 'schedule-only',
  floating = true,
  ...props
}: ScheduleOnlyBarProps) {
  return (
    <Toolbar aria-label={label} floating={floating} {...props}>
      <ToolbarGroup>
        <ToolbarLabel>{label}</ToolbarLabel>
        <span data-slot={lineSlot} className={LINE}>
          {text}
        </span>
      </ToolbarGroup>
    </Toolbar>
  );
}

export { ScheduleOnlyBar, type ScheduleOnlyBarProps };
