import { FLAG_NOTE_MAX_CHARS, limitRefusal, SERVER_TROUBLE_WORDS } from '@skating/core';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConvexError } from 'convex/values';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { convexReact, fakes, resetFakes } from '../testMocks';

vi.mock('convex/react', () => convexReact);
vi.mock('@clerk/tanstack-react-start', () => ({ useAuth: () => fakes.auth }));
const m = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('@/components/kit/toast', async (load) => ({
  ...(await load<typeof import('@/components/kit/toast')>()),
  toast: m.toast,
}));

import { forgetAccountScoped } from '@/lib/accountScoped';
import { FlagDialog } from './FlagDialog';
import { FlagDialogView, type FlagTarget, flagReasons } from './FlagDialogView';

beforeEach(() => {
  resetFakes();
  forgetAccountScoped();
});

describe('FlagDialog', () => {
  it.each(['report', 'comment', 'hazard', 'photo'] as const)(
    'leads with the safety reason for a %s, and has “Not their photo” only for a photo',
    (target: FlagTarget) => {
      const reasons = flagReasons(target).map((r) => r.value);
      expect(reasons[0]).toBe('unsafe_false_report');
      expect(reasons.includes('not_their_photo')).toBe(target === 'photo');
    },
  );

  it('asks for a reason, sends it with the note, then thanks', async () => {
    render(<FlagDialog target="report" targetId="r1" />);
    await userEvent.click(screen.getByRole('button', { name: 'Flag' }));
    expect(await screen.findByText('Flag this report')).toBeInTheDocument();
    const send = screen.getByRole('button', { name: 'Send' });
    expect(send).toBeDisabled();
    await userEvent.click(screen.getByRole('radio', { name: 'Spam' }));
    await userEvent.type(
      screen.getByRole('textbox', { name: 'Note (optional)' }),
      ' same post three times ',
    );
    await userEvent.click(send);
    expect(fakes.mutations.get('contentFlags:flag')).toHaveBeenCalledWith({
      targetType: 'report',
      targetId: 'r1',
      reason: 'spam',
      note: 'same post three times',
    });
    expect(await screen.findByText('Thanks. A moderator will review it.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
  });

  it('sends no note when there is none, and says when it didn’t send', async () => {
    const onSubmit = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(undefined);
    render(<FlagDialogView target="comment" label="Flag" size="xs" onSubmit={onSubmit} />);
    await userEvent.click(screen.getByRole('button', { name: 'Flag' }));
    await userEvent.click(
      await screen.findByRole('radio', { name: 'Dangerously false ice report' }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(onSubmit).toHaveBeenCalledWith('unsafe_false_report', undefined);
    expect(await screen.findByRole('alert')).toHaveTextContent('Not sent.');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    // Reopened, it starts over.
    await userEvent.click(screen.getByRole('button', { name: 'Flag' }));
    expect(await screen.findByRole('button', { name: 'Send' })).toBeDisabled();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each([
    [
      'a refusal',
      new ConvexError('Your flagging has been restricted'),
      'Your flagging has been restricted',
    ],
    [
      'a limit',
      new ConvexError(limitRefusal('flag', 10_000, 0)),
      limitRefusal('flag', 10_000, 0).message,
    ],
    ['a failure inside it', new Error('[Request ID: abc] Server Error'), SERVER_TROUBLE_WORDS],
  ])(
    'says what the server said in a toast (%s), and keeps what was picked and typed',
    async (_, error, words) => {
      m.toast.mockClear();
      render(<FlagDialogView target="report" onSubmit={vi.fn().mockRejectedValue(error)} />);
      await userEvent.click(screen.getByRole('button', { name: 'Flag' }));
      await userEvent.click(await screen.findByRole('radio', { name: 'Spam' }));
      const note = screen.getByRole('textbox', { name: 'Note (optional)' });
      await userEvent.type(note, 'Same post');
      await userEvent.click(screen.getByRole('button', { name: 'Send' }));
      await waitFor(() =>
        expect(m.toast).toHaveBeenLastCalledWith(
          expect.objectContaining({ title: words, tone: 'bad' }),
        ),
      );
      expect(screen.queryByText(/connection/)).toBeNull();
      expect(note).toHaveValue('Same post');
      expect(screen.getByRole('radio', { name: 'Spam' })).toBeChecked();
      expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
    },
  );

  describe('written and not sent', () => {
    const open = async (target = 'r1') => {
      const view = render(<FlagDialog target="report" targetId={target} />);
      await userEvent.click(screen.getByRole('button', { name: 'Flag' }));
      await screen.findByRole('dialog');
      return view;
    };
    const note = () => screen.getByRole('textbox', { name: 'Note (optional)' });
    const write = async () => {
      await userEvent.click(screen.getByRole('radio', { name: 'Harassment' }));
      await userEvent.type(note(), 'They keep');
    };
    /** A send that ends when told to. */
    const held = () => {
      let land = () => {};
      const promise = new Promise<void>((resolve) => {
        land = resolve;
      });
      fakes.mutations.set(
        'contentFlags:flag',
        vi.fn(() => promise),
      );
      return { land: () => land() };
    };

    it.each(['Esc', 'Cancel'])('is there when the box opens again after %s', async (how) => {
      const first = await open();
      await write();
      if (how === 'Esc') await userEvent.keyboard('{Escape}');
      else await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      first.unmount();

      // Another report's flag is another note.
      const other = await open('r2');
      expect(note()).toHaveValue('');
      other.unmount();

      await open();
      expect(note()).toHaveValue('They keep');
      expect(screen.getByRole('radio', { name: 'Harassment' })).toBeChecked();
      await act(async () => note().focus());
      expect((note() as HTMLTextAreaElement).selectionStart).toBe('They keep'.length);
    });

    it('is never another person’s, and is gone at sign-out', async () => {
      const first = await open();
      await write();
      first.unmount();
      fakes.auth = { isLoaded: true, isSignedIn: true, userId: 'user_2' };
      const second = await open();
      expect(note()).toHaveValue('');
      second.unmount();
      forgetAccountScoped();
      fakes.auth = { isLoaded: true, isSignedIn: true, userId: 'user_1' };
      await open();
      expect(note()).toHaveValue('');
    });

    it('is cleared once sent, even with the report closed, and can’t go twice meanwhile', async () => {
      const send = held();
      const first = await open();
      await write();
      await userEvent.click(screen.getByRole('button', { name: 'Send' }));
      first.unmount();
      await open();
      expect(note()).toHaveValue('They keep');
      expect(screen.getByRole('button', { name: 'Send' })).toHaveAttribute('aria-busy', 'true');
      await act(async () => send.land());
      expect(note()).toHaveValue('');
      expect(screen.getByRole('radio', { name: 'Harassment' })).not.toBeChecked();
    });

    it('thanks nobody who closed the box for it: the next flag there hasn’t been sent', async () => {
      const send = held();
      await open();
      await write();
      await userEvent.click(screen.getByRole('button', { name: 'Send' }));
      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      await act(async () => send.land());
      await userEvent.click(screen.getByRole('button', { name: 'Flag' }));
      expect(await screen.findByRole('textbox')).toHaveValue('');
      expect(screen.queryByText(/Thanks/)).toBeNull();
    });

    it('stays when it couldn’t be sent, and keeps words written while it was going out', async () => {
      const send = held();
      fakes.mutations.get('contentFlags:flag')?.mockRejectedValueOnce(new Error('offline'));
      await open();
      await write();
      await userEvent.click(screen.getByRole('button', { name: 'Send' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('Not sent.');
      expect(note()).toHaveValue('They keep');

      await userEvent.click(screen.getByRole('button', { name: 'Send' }));
      await userEvent.type(note(), ' at it');
      await act(async () => send.land());
      expect(screen.getByText('Thanks. A moderator will review it.')).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Close' }));
      await userEvent.click(screen.getByRole('button', { name: 'Flag' }));
      expect(await screen.findByRole('textbox')).toHaveValue('They keep at it');
    });
  });

  it('stops the note at its limit, and counts down the last of it', async () => {
    render(<FlagDialogView target="report" onSubmit={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Flag' }));
    const note = await screen.findByRole('textbox', { name: 'Note (optional)' });
    expect(note).toHaveAttribute('maxlength', String(FLAG_NOTE_MAX_CHARS));
    expect(screen.queryByText(/characters left/)).toBeNull();
    fireEvent.change(note, { target: { value: 'n'.repeat(FLAG_NOTE_MAX_CHARS - 20) } });
    expect(screen.getByText('20 characters left')).toBeInTheDocument();
    await userEvent.click(note);
    await userEvent.paste('y'.repeat(520));
    expect(screen.getByRole('alert')).toHaveTextContent('The last 500 characters didn’t fit');
    expect(note).toHaveValue(`${'n'.repeat(FLAG_NOTE_MAX_CHARS - 20)}${'y'.repeat(20)}`);
  });
});
