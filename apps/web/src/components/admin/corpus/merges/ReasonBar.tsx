import { AUDIT_REASON_MAX } from '@skating/core';
import { type KeyboardEvent, type RefObject, useEffect, useId, useRef } from 'react';

import { keyCap } from '@/components/kit/app-shell';
import { Button } from '@/components/kit/button';
import { Input } from '@/components/kit/input';
import { Kbd } from '@/components/kit/kbd';
import { cn } from '@/lib/utils';

/**
 * **The action bar, opened into a reason** — a kit-shaped candidate (Co2's *Unmerge*, the founder's
 * ruling of 2026-12-16: two presses, no modal). The first press on the bar's one action opens the
 * same floating plate into an optional reason over the confirm and Cancel; the confirm sends.
 *
 * - **The kit's floating bar**, as `Toolbar floating full` draws it (the plate, its edge and shadow,
 *   `space-2` clear of the pane's foot and sides), so opening it moves nothing on the page.
 * - **The reason field takes focus on opening**; ⌘⏎ (Ctrl ⏎ off a Mac) sends from anywhere in the
 *   bar, Esc cancels — each said on its button. Esc never reaches the page's own (back to the list).
 * - **The words are the caller's** (`value`): a refused send keeps what was typed; the field is
 *   read-only while a send is out. The server's cap on an audit reason is the field's `maxLength`.
 *
 * The kit's toolbar says a reason is asked in a dialog; this is the board's exception, kept here
 * until the kit's writer promotes it.
 */
export type ReasonBarProps = {
  /** The kicker over the field: *Reason · optional · kept in the history*. */
  label: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
  /** The confirm's word (*Unmerge*) and what it does (its title). */
  confirm: string;
  confirmWhat: string;
  onConfirm: () => void;
  cancel: string;
  onCancel: () => void;
  /** The send is out: the confirm spins, the field holds. */
  pending?: boolean;
  /** The bar's name for a reader. */
  'aria-label': string;
  /** A focus target when it closes, for the caller. */
  fieldRef?: RefObject<HTMLInputElement | null>;
  className?: string;
};

export function ReasonBar({
  label,
  placeholder,
  value,
  onChange,
  confirm,
  confirmWhat,
  onConfirm,
  cancel,
  onCancel,
  pending = false,
  'aria-label': ariaLabel,
  fieldRef,
  className,
}: ReasonBarProps) {
  const id = useId();
  const own = useRef<HTMLInputElement | null>(null);
  const field = fieldRef ?? own;
  useEffect(() => {
    field.current?.focus();
  }, [field]);
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (!pending) onCancel();
      return;
    }
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      if (!pending && !event.repeat) onConfirm();
    }
  };
  return (
    <section
      data-slot="reason-bar"
      aria-label={ariaLabel}
      onKeyDown={onKeyDown}
      className={cn(
        'absolute inset-x-(--space-2) bottom-(--space-2) z-(--z-actbar)',
        'flex min-w-0 flex-col gap-(--space-3)',
        'rounded-container border border-solid border-line bg-plate-solid shadow-actbar',
        'px-(--space-3) pt-(--space-3) pb-(--space-2_5)',
        className,
      )}
    >
      <label htmlFor={id} className="flex min-w-0 flex-col gap-(--space-1_5) px-(--space-0_5)">
        <span className="text-kick leading-none font-semibold tracking-kick text-fg3 uppercase">
          {label}
        </span>
        <Input
          id={id}
          ref={field}
          data-slot="reason-bar-field"
          value={value}
          placeholder={placeholder}
          maxLength={AUDIT_REASON_MAX}
          readOnly={pending}
          onChange={(e) => onChange(e.target.value)}
        />
      </label>
      <div className="flex min-w-0 items-center gap-(--space-2)">
        <Button
          data-slot="reason-bar-confirm"
          variant="outline"
          className="flex-1"
          title={confirmWhat}
          aria-keyshortcuts="Meta+Enter Control+Enter"
          loading={pending}
          onClick={() => {
            if (!pending) onConfirm();
          }}
        >
          {confirm}
          <Kbd variant="dim" aria-hidden="true">
            {keyCap('Mod+Enter')}
          </Kbd>
        </Button>
        <Button
          data-slot="reason-bar-cancel"
          variant="outline"
          aria-keyshortcuts="Escape"
          disabled={pending}
          onClick={onCancel}
        >
          {cancel}
          <Kbd variant="dim" aria-hidden="true">
            {keyCap('Escape')}
          </Kbd>
        </Button>
      </div>
    </section>
  );
}
