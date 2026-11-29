import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCopy } from '@fortawesome/sharp-regular-svg-icons';
import { type ComponentProps, useEffect, useState } from 'react';

import { Button } from '@/components/kit/button';
import { cn } from '@/lib/utils';

import { copyFailedToast, writeClipboard } from './diagnosisPrompt';

/**
 * **Commands to copy** (board 6.2's *Your machine* block; *Afterwards*' two commands) — kit-shaped,
 * a promotion candidate: the board's `.cmd` block on the panel ground, each command's comment as a
 * quiet prose line above the command in the bright mono (never a `#` line: what is copied is only
 * ever commands), each command with its own copy at its right,
 * and {@link CopyButton} for the whole block at a section's end. The text is drawn and copied
 * exactly as given — wrapped where it must, never re-quoted. A refused clipboard is a toast (D268);
 * the button says *Copied* a moment, as the log's does.
 */

export type CopyLine = { comment: string; command: string };

type CopyProps = {
  /** Where a copy goes: the clipboard, else a story's own. Resolves whether it landed. */
  onCopy?: (text: string) => Promise<boolean> | boolean | undefined;
};

/** The clipboard, with a refusal toasted. */
async function toClipboard(text: string): Promise<boolean> {
  const ok = await writeClipboard(text);
  if (!ok) copyFailedToast();
  return ok;
}

/** A copy that says *Copied* for two seconds after it lands. */
function useCopied(onCopy: NonNullable<CopyProps['onCopy']>) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 2_000);
    return () => clearTimeout(t);
  }, [copied]);
  const copy = (text: string) => {
    void Promise.resolve(onCopy(text)).then((ok) => {
      if (ok !== false) setCopied(true);
    });
  };
  return { copied, copy };
}

/** *Copy* (the board's outline button at a section's end): the whole block's text. */
export function CopyButton({
  text,
  label = 'Copy',
  onCopy = toClipboard,
  className,
}: CopyProps & { text: string; label?: string; className?: string }) {
  const { copied, copy } = useCopied(onCopy);
  return (
    <Button size="sm" data-slot="copy-button" className={className} onClick={() => copy(text)}>
      {/* Both labels share one cell, so the button keeps the longer one's width. */}
      <span className="grid">
        <span className={cn('col-start-1 row-start-1', copied && 'invisible')}>{label}</span>
        <span
          aria-hidden={!copied}
          className={cn('col-start-1 row-start-1', !copied && 'invisible')}
        >
          Copied
        </span>
      </span>
      <span className="sr-only" aria-live="polite">
        {copied ? 'Copied' : ''}
      </span>
    </Button>
  );
}

/** The block of commands, each its own copy. */
export function CommandBlock({
  lines,
  onCopy = toClipboard,
  className,
  ...props
}: CopyProps & Omit<ComponentProps<'div'>, 'onCopy'> & { lines: readonly CopyLine[] }) {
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
        <CommandRow key={`${l.comment}\n${l.command}`} line={l} onCopy={onCopy} />
      ))}
    </div>
  );
}

function CommandRow({
  line,
  onCopy,
}: {
  line: CopyLine;
  onCopy: NonNullable<CopyProps['onCopy']>;
}) {
  return (
    <div data-slot="command" className="flex min-w-0 items-start gap-(--space-2)">
      <div className="min-w-0 flex-1">
        {line.comment !== '' && (
          // Prose beside the command, never part of what's copied: zsh runs a pasted `# …` line.
          <div
            data-slot="command-comment"
            className="mb-(--space-0_5) font-(family-name:--family-sans) text-assist leading-(--lead-list) text-fg3 [overflow-wrap:anywhere]"
          >
            {line.comment}
          </div>
        )}
        <code
          data-slot="command-line"
          className="block whitespace-pre-wrap text-fg [overflow-wrap:anywhere]"
        >
          {line.command}
        </code>
      </div>
      <CopyIconButton text={line.command} onCopy={onCopy} />
    </div>
  );
}

/** One command's own copy: the icon at its right, *Copied* to a screen reader for a moment. */
export function CopyIconButton({
  text,
  label = 'Copy this command',
  onCopy = toClipboard,
  className,
}: CopyProps & { text: string; label?: string; className?: string }) {
  const { copied, copy } = useCopied(onCopy);
  return (
    <Button
      size="icon-xs"
      variant="bare"
      data-slot="command-copy"
      aria-label={copied ? 'Copied' : label}
      className={cn('shrink-0', copied ? 'text-fg' : 'text-fg3', className)}
      onClick={() => copy(text)}
    >
      <FontAwesomeIcon icon={faCopy} aria-hidden="true" className="h-[1em]" />
    </Button>
  );
}
