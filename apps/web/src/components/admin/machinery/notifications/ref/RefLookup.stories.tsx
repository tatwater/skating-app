import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { expect, fn, userEvent, within } from 'storybook/test';

import { must } from '@/components/kit/storyKit';
import { cn } from '@/lib/utils';
import { RefLookupView } from './RefLookupView';
import {
  CODE,
  FOUND_BOTH,
  FOUND_GONE,
  FOUND_PERSON,
  FOUND_STAFF,
  NOT_FOUND,
  ZONE,
} from './refFixtures';
import { type RefBoxView, type RefLookupRead, refBoxOf } from './refLookupModel';
import * as R from './refWords';

/**
 * Machinery › Notifications, the REF box: at the tabs' end on the 1440 board's content column, its
 * card floating over the list below — a person's email, one for an account gone (Resend turned it
 * down), a staff alert, a code on both logs, nobody's code, not a REF, and on its way; both modes,
 * and at a phone's 360. Kinds, times and counts only: no name, address, subject or body.
 */
type BoardProps = {
  /** What the read answered (`null`: on its way; absent: nothing asked yet). */
  answer?: RefLookupRead | null;
  typed?: string;
  className?: string;
  onLink?: () => void;
};

function RefBoard({ answer, typed = CODE, className, onLink = () => {} }: BoardProps) {
  const [text, setText] = useState(typed);
  const [open, setOpen] = useState(answer !== undefined);
  const box: RefBoxView = refBoxOf(open, answer ?? undefined, false, ZONE);
  return (
    <div
      data-slot="ref-board"
      className={cn('flex h-[42rem] w-[71.25rem] max-w-full flex-col bg-bg', className)}
    >
      <div className="flex shrink-0 flex-wrap items-center gap-x-(--space-4) gap-y-(--space-2_5) border-0 border-b border-solid border-line px-gutter py-(--space-2_5)">
        <span className="min-w-0 flex-1 text-kick leading-none font-medium tracking-kick text-fg3 uppercase">
          To skaters · To staff
        </span>
        <RefLookupView
          text={text}
          onText={(next) => {
            setText(next);
            setOpen(false);
          }}
          onFind={() => setOpen(true)}
          onClose={() => setOpen(false)}
          box={box}
          onLink={onLink}
        />
      </div>
      <div className="flex-1 px-gutter pt-(--space-4) text-row text-fg2">The ticks</div>
    </div>
  );
}

const meta = {
  title: 'Admin/Machinery/Notifications/REF box',
  component: RefBoard,
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
  args: { onLink: fn() },
} satisfies Meta<typeof RefBoard>;

export default meta;
type Story = StoryObj<typeof meta>;

const light = { globals: { surface: 'admin', mode: 'light' } } as const;
const phone = { className: 'w-[22.5rem]' } as const;
const slot = (root: ParentNode, name: string) =>
  must(root.querySelector<HTMLElement>(`[data-slot="${name}"]`));

/** Nothing on the card says anything about the ice, or names anyone. */
async function plain(root: HTMLElement) {
  await expect(root).not.toHaveTextContent(/\b(safe|skateable|good to go)\b/i);
  await expect(root).not.toHaveTextContent('@');
}

export const Empty: Story = {
  args: { typed: '' },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole('button', { name: R.FIND })).toBeDisabled();
    await expect(canvasElement.querySelector('[data-slot="ref-card"]')).toBeNull();
  },
};

export const Person: Story = {
  args: { answer: FOUND_PERSON },
  play: async ({ canvasElement, args }) => {
    const card = slot(canvasElement, 'ref-card');
    await expect(slot(card, 'ref-head')).toHaveTextContent(`REF ${CODE}`);
    await expect(slot(card, 'ref-match-title')).toHaveTextContent('Data export');
    await userEvent.click(within(card).getByRole('button', { name: R.OPEN_PERSON }));
    await expect(args.onLink).toHaveBeenCalled();
    await plain(card);
  },
};
export const PersonLight: Story = { ...light, args: Person.args, play: Person.play };

export const AccountGone: Story = {
  args: { answer: FOUND_GONE },
  play: async ({ canvasElement }) => {
    const card = slot(canvasElement, 'ref-card');
    await expect(slot(card, 'ref-fact-outcome')).toHaveTextContent('Resend turned it down');
    await expect(within(card).queryByRole('button', { name: R.OPEN_PERSON })).toBeNull();
  },
};

export const Staff: Story = {
  args: { answer: FOUND_STAFF },
  play: async ({ canvasElement }) => {
    const card = slot(canvasElement, 'ref-card');
    await expect(slot(card, 'ref-match')).toHaveAttribute('data-log', 'staff');
    await expect(within(card).getByRole('button', { name: R.OPEN_STAFF_MAIL })).toBeVisible();
    await plain(card);
  },
};

export const BothLogs: Story = {
  args: { answer: FOUND_BOTH },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'ref-clash')).toHaveTextContent(R.matchesNote(2));
  },
};
export const BothLogsLight: Story = { ...light, args: BothLogs.args, play: BothLogs.play };

export const NotFound: Story = {
  args: { answer: NOT_FOUND, typed: '0000-0000' },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'ref-none')).toHaveTextContent(R.NOT_FOUND);
  },
};

export const NotARef: Story = {
  args: { answer: { code: null, matches: [] }, typed: 'hello' },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'ref-not-a-ref')).toHaveTextContent(R.NOT_A_REF);
  },
};

export const Looking: Story = {
  args: { answer: null },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'ref-card').querySelector('[aria-busy="true"]')).not.toBe(
      null,
    );
  },
};

/** Esc puts the card away; Find brings it back. */
export const EscAndFind: Story = {
  args: { answer: FOUND_PERSON },
  play: async ({ canvasElement }) => {
    const field = slot(canvasElement, 'ref-input');
    await userEvent.click(field);
    await userEvent.keyboard('{Escape}');
    await expect(canvasElement.querySelector('[data-slot="ref-card"]')).toBeNull();
    await userEvent.keyboard('{Enter}');
    await expect(slot(canvasElement, 'ref-card')).toBeVisible();
  },
};

export const Phone: Story = {
  args: { answer: FOUND_BOTH, ...phone },
  play: async ({ canvasElement }) => {
    const board = slot(canvasElement, 'ref-board');
    const card = slot(canvasElement, 'ref-card');
    await expect(card.getBoundingClientRect().right).toBeLessThanOrEqual(
      board.getBoundingClientRect().right + 0.5,
    );
    await expect(board.scrollWidth).toBeLessThanOrEqual(board.clientWidth);
  },
};
