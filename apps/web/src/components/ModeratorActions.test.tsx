import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  refuse: (() => {}) as (e: Error) => void,
  land: () => {},
  /** What the takedown answers. */
  answer: { targetId: 'c1', actionId: 'a1', undoable: true, undoNeedsReason: false } as object,
  reports: undefined as number | undefined,
  undone: [] as unknown[],
  convex: { mutation: async (_ref: unknown, args: unknown) => void mocks.undone.push(args) },
  canModerate: true,
  toasts: [] as { title: string; description?: string; action?: { onAction: () => void } }[],
}));
vi.mock('convex/react', () => ({
  // What the console's Undo calls, which the control brings with it.
  useConvex: () => mocks.convex,
  useQuery: (_ref: unknown, args: unknown) => (args === 'skip' ? undefined : mocks.reports),
  useQueries: (asked: object) => ('read' in asked ? { read: mocks.reports } : {}),
  useMutation: () => () =>
    new Promise((resolve, reject) => {
      mocks.refuse = reject;
      mocks.land = () => resolve(mocks.answer);
    }),
}));
vi.mock('@/lib/useRole', () => ({ useRole: () => ({ canModerate: mocks.canModerate }) }));
vi.mock('@/components/kit/toast', async (original) => ({
  ...(await original<typeof import('@/components/kit/toast')>()),
  toast: (t: { title: string; description?: string }) => mocks.toasts.push(t),
}));

import { ConvexError } from 'convex/values';
import { HazardModeratorControls } from './admin/HazardModeratorControls';
import { ModeratorActions } from './ModeratorActions';

beforeEach(() => {
  mocks.reports = undefined;
  mocks.answer = { targetId: 'c1', actionId: 'a1', undoable: true, undoNeedsReason: false };
  mocks.undone.length = 0;
  mocks.canModerate = true;
  mocks.toasts.length = 0;
});

/**
 * **A takedown's refusal is a toast, always** (D268): the dialog holds open while the write is out —
 * Esc and Cancel alike — and, refused, stays open over its reason with nothing printed in it.
 */
describe('ModeratorActions', () => {
  it('holds open while its takedown is out; refused, one toast and the reason kept', async () => {
    render(<ModeratorActions targetType="comment" targetId="c1" />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Moderate' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(screen.getByRole('textbox', { name: 'Reason' }), 'Spam');
    await user.click(screen.getByRole('button', { name: 'Hide' }));
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    await user.keyboard('{Escape}');
    expect(dialog).toBeInTheDocument();
    await act(async () => mocks.refuse(new ConvexError('Already hidden')));
    await waitFor(() =>
      expect(mocks.toasts).toEqual([
        expect.objectContaining({ title: 'Not saved', description: 'Already hidden', tone: 'bad' }),
      ]),
    );
    expect(dialog).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Reason' })).toHaveValue('Spam');
    expect(screen.queryByText('Already hidden')).toBeNull();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('landed, it closes, its reason with it — never left armed for a second takedown', async () => {
    render(<ModeratorActions targetType="comment" targetId="c1" />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Moderate' }));
    await user.type(await screen.findByRole('textbox', { name: 'Reason' }), 'Spam');
    await user.click(screen.getByRole('button', { name: 'Hide' }));
    await act(async () => mocks.land());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await user.click(screen.getByRole('button', { name: 'Moderate' }));
    expect(await screen.findByRole('textbox', { name: 'Reason' })).toHaveValue('');
  });

  it('the permission lost while its takedown is out: no dialog is drawn, so the refusal is a toast, once', async () => {
    const view = render(<ModeratorActions targetType="comment" targetId="c1" />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Moderate' }));
    await user.type(await screen.findByRole('textbox', { name: 'Reason' }), 'Spam');
    await user.click(screen.getByRole('button', { name: 'Hide' }));
    // The viewer's role reloads without the permission: the control draws nothing, still mounted.
    mocks.canModerate = false;
    view.rerender(<ModeratorActions targetType="comment" targetId="c1" />);
    await act(async () => mocks.refuse(new ConvexError('Not allowed')));
    await waitFor(() =>
      expect(mocks.toasts).toEqual([expect.objectContaining({ description: 'Not allowed' })]),
    );
  });
});

describe('what a takedown says', () => {
  const press = async (ui: ReactNode, verb: 'Hide' | 'Remove', open = 'Moderate') => {
    const view = render(ui);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: open }));
    const words = (await screen.findByRole('dialog')).textContent;
    await user.type(screen.getByRole('textbox', { name: 'Reason' }), 'Spam');
    await user.click(screen.getByRole('button', { name: verb }));
    return { view, words };
  };

  it('says it worked, with an Undo that still works once the thing and its control are gone', async () => {
    const { view } = await press(<ModeratorActions targetType="comment" targetId="c1" />, 'Hide');
    view.rerender(<p>The thread without it</p>);
    await act(async () => mocks.land());
    expect(mocks.toasts).toEqual([
      expect.objectContaining({
        title: 'Comment hidden',
        description: 'Skaters no longer see it',
        action: expect.objectContaining({ label: 'Undo' }),
      }),
    ]);
    await act(async () => mocks.toasts[0]?.action?.onAction());
    expect(mocks.undone).toEqual([{ actionId: 'a1' }]);
  });

  it('offers no Undo where the server says there is none', async () => {
    mocks.answer = { targetId: 'r1', actionId: 'a1', undoable: false };
    await press(<ModeratorActions targetType="report" targetId="r1" />, 'Remove');
    await act(async () => mocks.land());
    expect(mocks.toasts[0]).toMatchObject({ title: 'Report removed' });
    expect(mocks.toasts[0]?.action).toBeUndefined();
  });

  it.each([
    [10, 'with all 10 reports in it', 'Its 10 reports went with it'],
    [1, 'with the 1 report in it', 'Its 1 report went with it'],
    [0, 'None of its reports are up now', 'Skaters no longer see it'],
    [undefined, 'with every report in it', 'Skaters no longer see it'],
  ])('a post says how many reports go: %s', async (reports, before, after) => {
    mocks.reports = reports;
    const { words } = await press(
      <ModeratorActions targetType="post" targetId="p1" label="Moderate post" />,
      'Hide',
      'Moderate post',
    );
    expect(words).toContain(before);
    expect(words).toContain('You can undo either one');
    // With none of its reports up, nothing of it moves for its author to hear of.
    expect((words ?? '').includes('Its author is told')).toBe(reports !== 0);
    await act(async () => mocks.land());
    expect(mocks.toasts[0]).toMatchObject({ title: 'Post hidden', description: after });
  });

  it.each([
    ['report', 'Its link will say it isn’t available. Any hazards it marked stay on the map.'],
    ['comment', 'Replies to it stay.'],
    ['hazard', 'Any report it came from stays up.'],
  ] as const)('a %s says what goes and what stays', async (targetType, stays) => {
    render(<ModeratorActions targetType={targetType} targetId="x1" />);
    await userEvent.click(screen.getByRole('button', { name: 'Moderate' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent(stays);
    expect(dialog).toHaveTextContent(
      'Any flags open on it are closed, and whoever sent them is told.',
    );
    // A hazard's author gets no notice, so the box doesn't say one goes.
    const told = 'Its author is told too, but not who did it or why.';
    if (targetType === 'hazard') expect(dialog).not.toHaveTextContent(told);
    else expect(dialog).toHaveTextContent(told);
  });

  it.each([
    [0, 'Skaters no longer see it'],
    [1, 'Skaters no longer see it, and 1 flag on it is closed'],
    [3, 'Skaters no longer see it, and 3 flags on it are closed'],
  ])('says how many flags it closed: %i', async (flagsClosed, after) => {
    mocks.answer = { ...mocks.answer, flagsClosed };
    await press(<ModeratorActions targetType="report" targetId="r1" />, 'Hide');
    await act(async () => mocks.land());
    expect(mocks.toasts[0]).toMatchObject({ title: 'Report hidden', description: after });
  });

  it('says they are closing when there were too many to close with it, and counts none', async () => {
    mocks.answer = { ...mocks.answer, flagsClosed: 0, flagsClosing: true } as never;
    await press(<ModeratorActions targetType="report" targetId="r1" />, 'Hide');
    await act(async () => mocks.land());
    expect(mocks.toasts[0]).toMatchObject({
      title: 'Report hidden',
      description: 'Skaters no longer see it, and the flags on it are closing now',
    });
  });
});

it('a post’s receipt counts the reports the server took down, whatever the box had loaded', async () => {
  mocks.answer = { ...mocks.answer, flagsClosed: 0, reportsMoved: 3 } as never;
  render(<ModeratorActions targetType="post" targetId="p1" />);
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Moderate' }));
  await user.type(await screen.findByRole('textbox', { name: 'Reason' }), 'Spam');
  await user.click(screen.getByRole('button', { name: 'Hide' }));
  await act(async () => mocks.land());
  expect(mocks.toasts[0]).toMatchObject({ description: 'Its 3 reports went with it' });
});

it('a post’s count that can’t be read leaves the box standing, over every report in it', async () => {
  mocks.reports = new Error('no such function') as never;
  render(<ModeratorActions targetType="post" targetId="p1" />);
  await userEvent.setup().click(screen.getByRole('button', { name: 'Moderate' }));
  expect(await screen.findByRole('dialog')).toHaveTextContent('out of the app for every skater');
});

describe('HazardModeratorControls', () => {
  it('the permission lost while a promotion is out: its dialog isn’t drawn, so the refusal is a toast, once', async () => {
    const view = render(<HazardModeratorControls hazardId={'h1' as never} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Promote to known feature' }));
    await user.type(await screen.findByRole('textbox', { name: 'Reason' }), 'A standing ridge');
    await user.click(screen.getByRole('button', { name: 'Promote' }));
    mocks.canModerate = false;
    view.rerender(<HazardModeratorControls hazardId={'h1' as never} />);
    await act(async () => mocks.refuse(new ConvexError('Not allowed')));
    await waitFor(() =>
      expect(mocks.toasts).toEqual([expect.objectContaining({ description: 'Not allowed' })]),
    );
  });
});
