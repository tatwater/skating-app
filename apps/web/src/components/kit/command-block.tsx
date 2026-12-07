import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCopy } from '@fortawesome/sharp-regular-svg-icons';
import { type ComponentProps, useEffect, useState } from 'react';

import { cn } from '@/lib/utils';

import { Button } from './button';

/**
 * **Commands to copy** (promoted from Machinery's runs pages): a block of shell commands on the
 * panel ground, each with its own copy at its right, and the buttons that copy them.
 *
 * - **`CommandBlock`** — each line's `comment` is a quiet prose line above its command (never a
 *   `#` line: what is copied is only ever the command, and zsh runs a pasted `# …` line), the
 *   command in the bright mono, wrapped where it must, drawn and copied exactly as given — never
 *   re-quoted. An empty comment draws no line.
 * - **`CopyIconButton`** — one command's copy: the copy icon, named by `label`, which says
 *   *Copied* (`copiedLabel`) for two seconds once the copy landed.
 * - **`CopyButton`** — the outline button for a section's end that copies a whole block's text;
 *   *Copied* replaces its label in the same cell, so the button never changes width, and a polite
 *   live region says it to a reader (and is the button's name meanwhile, said once).
 *
 * **Where a copy goes is the caller's** (`onCopy`, required): the clipboard and what to say when
 * the browser refuses it (a toast) belong to the page, so nothing here can fail silently. It
 * resolves whether the copy landed; *Copied* shows only when it didn't resolve `false` (or throw),
 * and a second copy restarts its two seconds.
 */

export type CommandLine = { comment: string; command: string };

export type OnCopy = (text: string) => Promise<boolean> | boolean | undefined;

/** How long *Copied* stays after a copy lands. */
export const COPIED_MS = 2_000;

/** A copy that says *Copied* for {@link COPIED_MS} after it lands. */
function useCopied(onCopy: OnCopy) {
  // Each landed copy counts, so a second copy restarts the two seconds; 0 is never copied.
  const [landed, setLanded] = useState(0);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (landed === 0) return;
    setCopied(true);
    const t = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(t);
  }, [landed]);
  const copy = (text: string) => {
    // A copy that throws or rejects didn't land: the caller's own toast is its business.
    void new Promise<boolean | undefined>((resolve) => resolve(onCopy(text))).then(
      (ok) => {
        if (ok !== false) setLanded((n) => n + 1);
      },
      () => undefined,
    );
  };
  return { copied, copy };
}

type CopyButtonProps = {
  /** What the press copies. */
  text: string;
  onCopy: OnCopy;
  label?: string;
  copiedLabel?: string;
  className?: string;
};

function CopyButton({
  text,
  onCopy,
  label = 'Copy',
  copiedLabel = 'Copied',
  className,
}: CopyButtonProps) {
  const { copied, copy } = useCopied(onCopy);
  return (
    <Button size="sm" data-slot="copy-button" className={className} onClick={() => copy(text)}>
      {/* Both labels share one cell, so the button keeps the longer one's width. */}
      <span className="grid">
        <span aria-hidden={copied} className={cn('col-start-1 row-start-1', copied && 'invisible')}>
          {label}
        </span>
        {/* Hidden from a reader: the live region below says it once, and names the button. */}
        <span aria-hidden="true" className={cn('col-start-1 row-start-1', !copied && 'invisible')}>
          {copiedLabel}
        </span>
      </span>
      <span className="sr-only" aria-live="polite">
        {copied ? copiedLabel : ''}
      </span>
    </Button>
  );
}

function CopyIconButton({
  text,
  onCopy,
  label = 'Copy this command',
  copiedLabel = 'Copied',
  className,
}: CopyButtonProps) {
  const { copied, copy } = useCopied(onCopy);
  return (
    <Button
      size="icon-xs"
      variant="bare"
      data-slot="command-copy"
      aria-label={copied ? copiedLabel : label}
      className={cn('shrink-0', copied ? 'text-fg' : 'text-fg3', className)}
      onClick={() => copy(text)}
    >
      <FontAwesomeIcon icon={faCopy} aria-hidden="true" className="h-[1em]" />
    </Button>
  );
}

type CommandBlockProps = Omit<ComponentProps<'div'>, 'onCopy' | 'children'> & {
  lines: readonly CommandLine[];
  onCopy: OnCopy;
  /** Each command's copy button's name. */
  copyLabel?: string;
};

function CommandBlock({ lines, onCopy, copyLabel, className, ...props }: CommandBlockProps) {
  return (
    <div
      data-slot="command-block"
      className={cn(
        'flex flex-col gap-(--space-3) bg-panel px-(--space-3) py-(--space-3)',
        'font-(family-name:--family-mono) text-mono-sm leading-(--lead-loose)',
        className,
      )}
      {...props}
    >
      {lines.map((l) => (
        // Each command runs once in a block: its comment and text name it.
        <div
          key={`${l.comment}\n${l.command}`}
          data-slot="command"
          className="flex min-w-0 items-start gap-(--space-2)"
        >
          <div className="min-w-0 flex-1">
            {l.comment !== '' && (
              <div
                data-slot="command-comment"
                className="mb-(--space-0_5) font-(family-name:--family-sans) text-assist leading-(--lead-list) text-fg3 [overflow-wrap:anywhere]"
              >
                {l.comment}
              </div>
            )}
            <code
              data-slot="command-line"
              className="block whitespace-pre-wrap text-fg [overflow-wrap:anywhere]"
            >
              {l.command}
            </code>
          </div>
          <CopyIconButton
            text={l.command}
            onCopy={onCopy}
            {...(copyLabel !== undefined && { label: copyLabel })}
          />
        </div>
      ))}
    </div>
  );
}

export { CommandBlock, type CommandBlockProps, CopyButton, type CopyButtonProps, CopyIconButton };
