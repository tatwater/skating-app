import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { ThemePair } from '../../../.storybook/theme';
import { CommandBlock, type CommandLine, CopyButton } from './command-block';
import { must } from './storyKit';

/**
 * Commands to copy — dark and light, at a section's width and a phone's: a block of commands with
 * their comments, each its own copy, and *Copy all* at the section's end. Copies here go to the
 * story, not the clipboard.
 */

const LINES: CommandLine[] = [
  { comment: 'From the repo root, on your laptop', command: 'pnpm install' },
  {
    comment: 'Then rebuild the tiles for the region you changed',
    command:
      "pnpm --filter @skating/etl run tiles --region 'great-lakes' --since 2026-11-01 --out ./out/tiles",
  },
  { comment: '', command: 'pnpm --filter @skating/etl run verify' },
];

const meta = {
  title: 'Kit/CommandBlock',
  component: CommandBlock,
  tags: ['autodocs'],
  parameters: { layout: 'fullscreen' },
  globals: { surface: 'admin' },
  args: { lines: LINES, onCopy: fn(() => true) },
} satisfies Meta<typeof CommandBlock>;

export default meta;
type Story = StoryObj<typeof meta>;

const WIDTHS = [
  { key: 'wide', px: 560 },
  { key: 'narrow', px: 328 },
] as const;

const quads = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>('[data-theme-scope]')];

const pair = (args: Parameters<typeof CommandBlock>[0]) => (
  <ThemePair surface="admin" columns="lg" heading>
    {() => (
      <div className="flex flex-col gap-(--space-8)">
        {WIDTHS.map((w) => (
          <div
            key={w.key}
            data-width={w.key}
            className="flex flex-col gap-(--space-3)"
            style={{ width: w.px, maxWidth: '100%' }}
          >
            <CommandBlock {...args} />
            <CopyButton
              className="self-start"
              text={args.lines.map((l) => l.command).join('\n')}
              label="Copy all"
              onCopy={args.onCopy}
            />
          </div>
        ))}
      </div>
    )}
  </ThemePair>
);

/** Every command wraps inside its box (never sideways), its copy pinned at its right. */
export const Block: Story = {
  render: (args) => pair(args),
  play: async ({ canvasElement }) => {
    await expect(quads(canvasElement)).toHaveLength(2);
    for (const q of quads(canvasElement)) {
      for (const w of WIDTHS) {
        const box = must(q.querySelector<HTMLElement>(`[data-width="${w.key}"]`));
        await waitFor(() => expect(box.scrollWidth).toBeLessThanOrEqual(box.clientWidth));
        await expect(
          within(box).getAllByRole('button', { name: 'Copy this command' }),
        ).toHaveLength(3);
        await expect(box.querySelectorAll('[data-slot="command-comment"]')).toHaveLength(2);
      }
    }
  },
};

/** A press copies the command alone; the icon says *Copied* until two seconds pass. */
export const Copied: Story = {
  render: (args) => pair(args),
  play: async ({ canvasElement, args }) => {
    const box = must(canvasElement.querySelector<HTMLElement>('[data-width="wide"]'));
    const [first] = within(box).getAllByRole('button', { name: 'Copy this command' });
    await userEvent.click(must(first));
    await expect(args.onCopy).toHaveBeenCalledWith('pnpm install');
    await waitFor(() =>
      expect(within(box).getByRole('button', { name: 'Copied' })).toBeInTheDocument(),
    );
    await userEvent.click(within(box).getByRole('button', { name: 'Copy all' }));
    await expect(args.onCopy).toHaveBeenLastCalledWith(LINES.map((l) => l.command).join('\n'));
    await waitFor(() =>
      expect(must(box.querySelector('[data-slot="copy-button"] [aria-live]')).textContent).toBe(
        'Copied',
      ),
    );
  },
};

/** The page refused the copy (a toast said so): nothing claims it was copied. */
export const Refused: Story = {
  args: { onCopy: fn(() => false) },
  render: (args) => pair(args),
  play: async ({ canvasElement, args }) => {
    const box = must(canvasElement.querySelector<HTMLElement>('[data-width="wide"]'));
    const [first] = within(box).getAllByRole('button', { name: 'Copy this command' });
    await userEvent.click(must(first));
    await expect(args.onCopy).toHaveBeenCalledTimes(1);
    await expect(within(box).queryByRole('button', { name: 'Copied' })).toBeNull();
  },
};
