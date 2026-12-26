import { Fragment, type ReactNode, useId } from 'react';

import { cn } from '@/lib/utils';

import { Switch } from '../../kit/switch';

/**
 * The pieces every settings section is drawn from (row 7), props only. Tokens for every color and
 * type step; the classes here are layout.
 */

/** The display title every settings page opens with. */
export const PANE_TITLE =
  'm-0 font-semibold text-disp-lg text-fg uppercase leading-[1.05] tracking-disp';

/** The section's head: the display title, then what the section is for. */
export function PaneHead({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col gap-(--space-2)">
      <h1 className={PANE_TITLE}>{title}</h1>
      {children != null && (
        <p className="m-0 max-w-[37.5rem] text-pretty text-fg2 text-row leading-body">{children}</p>
      )}
    </div>
  );
}

/** A group of rows or fields inside a section. */
export function Block({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn('flex min-w-0 flex-col gap-(--space-3_5)', className)}>{children}</div>;
}

/** A paragraph inside a block: the body ink, or `muted` for the smaller second voice. */
export function BlockText({ muted = false, children }: { muted?: boolean; children: ReactNode }) {
  return (
    <p
      className={cn(
        'm-0 text-pretty leading-body',
        muted ? 'text-assist text-fg2' : 'text-fg1 text-row',
      )}
    >
      {children}
    </p>
  );
}

/**
 * Ruled rows, label left (150 px), value, then the row's own action. The list ends on its spacing:
 * the last row has no rule (Review 3). On a phone the label is a line of its own over the value,
 * which then has the whole width: an address or a long name wraps where it must instead of running
 * off. A row too narrow for the value and the action puts the action under it, at the right.
 */
export function Rows({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <dl
      aria-label={label}
      className="m-0 flex flex-col border-0 border-line border-t border-solid [&>div:last-child]:border-b-0"
    >
      {children}
    </dl>
  );
}

export function Row({
  label,
  sub,
  action,
  mono = false,
  muted = false,
  labelId,
  children,
}: {
  label: string;
  /** An id for the label, for a row action to name its row by (`aria-describedby`). */
  labelId?: string;
  /** The small line under the value. */
  sub?: ReactNode;
  action?: ReactNode;
  mono?: boolean;
  /** A value that is the absence of one ("Not set"). */
  muted?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      data-slot="settings-row"
      className="flex min-h-[3.25rem] flex-wrap items-center gap-x-(--space-4) gap-y-(--space-2) border-0 border-line border-b border-solid py-(--space-2_5) max-md:gap-y-(--space-1) max-md:py-(--space-3)"
    >
      <dt
        id={labelId}
        className="w-[9.375rem] flex-none text-assist text-fg2 leading-snug max-md:w-full"
      >
        {label}
      </dt>
      <dd className="m-0 min-w-[7.5rem] flex-1 wrap-anywhere max-md:min-w-[min(11rem,100%)]">
        <span
          className={cn(
            'block text-body leading-snug',
            muted ? 'text-fg2' : 'text-fg',
            mono && 'font-(family-name:--family-mono) text-row',
          )}
        >
          {children}
        </span>
        {sub != null && (
          <span className="mt-[0.1875rem] block text-assist text-fg3 leading-snug">{sub}</span>
        )}
      </dd>
      {action != null && (
        <div className="ms-auto flex flex-none items-center gap-(--space-2)">{action}</div>
      )}
    </div>
  );
}

/** An address where it's read: a long one breaks after its @ or at a dot, never inside a word. */
export function EmailText({ address }: { address: string }) {
  let at = 0;
  const parts = address.match(/\.?[^.@]*@?/g) ?? [];
  return parts.filter(Boolean).map((part) => {
    const key = at;
    at += part.length;
    return (
      <Fragment key={key}>
        {key > 0 && <wbr />}
        {part}
      </Fragment>
    );
  });
}

/** A stack of switch rows, ruled above; the last row keeps no rule under it. */
export function ToggleGroupRows({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col border-0 border-line border-t border-solid [&>*:last-child]:border-b-0">
      {children}
    </div>
  );
}

/**
 * One setting that flips: its words left, the switch right (the map-layers switch). The whole
 * label names the switch; the explainer describes it. Saves on flip — no second step.
 */
export function ToggleRow({
  label,
  explainer,
  checked,
  onCheckedChange,
  disabled = false,
  badge,
  extra,
  dataAttr,
}: {
  label: ReactNode;
  explainer?: ReactNode;
  checked: boolean;
  onCheckedChange: (next: boolean) => void;
  disabled?: boolean;
  /** A mark after the label (the envelope that says "also by email"). */
  badge?: ReactNode;
  /** What sits under the words (a "Within" picker). */
  extra?: ReactNode;
  dataAttr?: string;
}) {
  const id = useId();
  return (
    <div
      data-slot="toggle-row"
      className="flex items-start gap-(--space-4) border-0 border-line border-b border-solid py-(--space-3_5)"
    >
      <div className="flex min-w-0 flex-1 flex-col gap-(--space-1)">
        <span className="flex items-center gap-(--space-2) text-body text-fg leading-snug">
          <label htmlFor={id}>{label}</label>
          {badge}
        </span>
        {explainer != null && (
          <span id={`${id}-x`} className="text-assist text-fg3 leading-[1.45]">
            {explainer}
          </span>
        )}
        {extra}
      </div>
      <Switch
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(next) => onCheckedChange(next)}
        aria-describedby={explainer != null ? `${id}-x` : undefined}
        data-attr={dataAttr}
        className="mt-[0.125rem]"
      />
    </div>
  );
}

/**
 * Two ways of doing one thing, with a thin "or" ruled between them. The one place its spacing is set
 * (the founder, 2026-12-22): 10 px each side, the gap between the sign-in card's method buttons (the
 * dialog's sit 8 px apart), so the ways read as one stack. With one side missing there is nothing to
 * divide, and the other is drawn alone. Each side keeps its own inner spacing, and its place, as the
 * other comes and goes.
 */
export function OrSplit({ above, below }: { above: ReactNode; below: ReactNode }) {
  if (!above && !below) return null;
  return (
    <div data-slot="or-split" className="flex min-w-0 flex-col gap-[0.625rem]">
      {above}
      {above && below ? (
        <div
          data-slot="or-rule"
          className="flex items-center gap-(--space-3) text-assist text-fg3 before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line"
        >
          or
        </div>
      ) : null}
      {below}
    </div>
  );
}

/** A row of actions under a block. */
export function Actions({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div className={cn('flex flex-wrap items-center gap-(--space-2)', className)}>{children}</div>
  );
}
