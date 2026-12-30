import { cloneElement, type ReactElement, type ReactNode } from 'react';
import logoBlack from '@/assets/gli-black-duotone.svg';
import logoWhite from '@/assets/gli-white-duotone.svg';
import { cn } from '@/lib/utils';
import { RegionBackdrop, RegionCredit } from '../RegionBackdrop';
import { type SystemCardHeadProps, type SystemCardProps, useAuthLook } from './authLook';

/**
 * A bare screen outside the skater shell (row 8): the region as the ground, the logo where the top
 * bar keeps it, the credit in the corner, and one column in the middle. The header and footer rows
 * are the same height so the column centers on the canvas, as the boards draw it.
 *
 * `data-surface` states the surface here because these routes sit outside `SkaterShell`. The corners
 * come after the column in the DOM, so the tab order runs through the form first.
 */
export function SystemStage({
  corner,
  home,
  children,
}: {
  corner?: ReactNode;
  /**
   * The logo's way home, as the element that navigates (`<Link to="/" />`): someone a shared link
   * brought here can find out what Gli is. Left out, the logo is only a logo.
   */
  home?: ReactElement<{ className?: string; children?: ReactNode }>;
  children: ReactNode;
}) {
  return (
    <div
      data-surface="skater"
      className="relative isolate grid min-h-(--app-h) grid-rows-[3.5rem_1fr_minmax(3.5rem,auto)] bg-bg font-(family-name:--family-sans) text-fg"
    >
      <RegionBackdrop className="fixed -z-10" />
      <main className="row-start-2 flex min-w-0 items-center justify-center px-4 py-2">
        {children}
      </main>
      <div className="row-start-1 flex items-center px-bar-x">
        {home ? (
          // As tall as the bar's row, so a thumb finds it.
          cloneElement(home, {
            className: 'flex h-full items-center outline-none focus-visible:shadow-focus',
            children: <StageLogo />,
          })
        ) : (
          <StageLogo />
        )}
      </div>
      <div className="row-start-3 flex flex-wrap items-end justify-between gap-2 px-bar-x pb-[1.375rem]">
        <div>{corner}</div>
        <RegionCredit />
      </div>
    </div>
  );
}

/**
 * The logo where the top bar keeps it, in the root's mode (D241: `data-mode` states an override,
 * its absence follows the OS). `className` sizes it; the system screens draw it 22 px tall.
 */
export function StageLogo({ className = 'h-[1.375rem]' }: { className?: string }) {
  return (
    <>
      <img
        src={logoWhite}
        alt="Gli"
        className={cn(
          'hidden [:root:not([data-mode])_&]:[@media(prefers-color-scheme:dark)]:block [:root[data-mode=dark]_&]:block',
          className,
        )}
      />
      <img
        src={logoBlack}
        alt="Gli"
        className={cn(
          'hidden [:root:not([data-mode])_&]:[@media(prefers-color-scheme:light)]:block [:root[data-mode=light]_&]:block',
          className,
        )}
      />
    </>
  );
}

/**
 * The form on the stage: one plain column on the panel ground, a hairline around it. Square — only
 * what you can press rounds. `ph-no-capture` because everything inside is someone's email, name, or
 * date of birth, and the flows report through typed events instead (D240).
 */
export function SystemCard(props: SystemCardProps) {
  const look = useAuthLook();
  if (look) return <look.Card {...props} />;
  const { wide = false, foot, children } = props;
  return (
    <section
      data-slot="system-card"
      className={cn(
        'ph-no-capture w-full max-w-[27.5rem] border border-line2 border-solid bg-bg shadow-[0_18px_48px_var(--shade)]',
        wide && 'max-w-[30rem]',
      )}
    >
      <div className="flex flex-col gap-[1.375rem] px-[2.25rem] max-[22rem]:px-[1.25rem] py-[2rem]">
        {children}
      </div>
      {foot != null && (
        // The row wraps by its own width. Words that run long (`data-slot="foot-words"`) keep a
        // readable measure (10rem) beside the way out, and when the row can't hold that they take the
        // line above it, whole; short words ("New to Gli?") keep their own width and stay beside it.
        <div className="flex flex-wrap items-center justify-between gap-3 border-line border-t border-solid px-[2.25rem] max-[22rem]:px-[1.25rem] py-[1rem] text-[0.8125rem] text-fg2 leading-[1.4] [&>[data-slot=foot-words]]:min-w-0 [&>[data-slot=foot-words]]:flex-[1_1_10rem]">
          {foot}
        </div>
      )}
    </section>
  );
}

/** The card's heading: kicker (and a step count), the display line, the lede. */
export function SystemCardHead(props: SystemCardHeadProps) {
  const look = useAuthLook();
  if (look) return <look.Head {...props} />;
  const { kicker, step, title, children } = props;
  return (
    <div className="flex flex-col gap-heading">
      <div className="flex items-center">
        <span className="font-medium text-fg3 text-kick uppercase leading-none tracking-kick">
          {kicker}
        </span>
        {step && (
          <span className="ml-auto font-(family-name:--family-mono) font-medium text-fg3 text-kick leading-none">
            {step}
          </span>
        )}
      </div>
      <h1 className="font-semibold text-disp text-fg uppercase leading-[1.1] tracking-disp">
        {title}
      </h1>
      <p className="text-fg2 text-pretty text-row leading-body">{children}</p>
    </div>
  );
}

/**
 * A line that isn't any one field's: amber square, then the words. `role="alert"`, because it only
 * ever appears after someone tried something.
 */
export function FormLine({ children }: { children: ReactNode }) {
  const look = useAuthLook();
  if (look) return <look.Line>{children}</look.Line>;
  return (
    <p
      role="alert"
      className="flex items-start gap-[0.625rem] text-[0.8125rem] text-fg1 leading-[1.45]"
    >
      <i aria-hidden="true" className="mt-[0.3125rem] size-2 flex-none bg-warn" />
      <span>{children}</span>
    </p>
  );
}
