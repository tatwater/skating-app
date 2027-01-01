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
import { WAITING_FOR_SIGNAL } from '../StillWaiting';
import { FlagDialog } from './FlagDialog';
import { CANT_TELL, FlagDialogView } from './FlagDialogView';
import { type FlagReason, type FlagTarget, flagReasons } from './flagReasons';

beforeEach(() => {
  resetFakes();
  forgetAccountScoped();
  fakes.queries.set('contentFlags:mine', []);
});

describe('FlagDialog', () => {
  it.each<[FlagTarget, FlagReason, RegExp]>([
    ['report', 'unsafe_false_report', /A dangerously false ice report is treated as/],
    ['comment', 'unsafe_false_report', /A dangerously false ice report is treated as/],
    ['hazard', 'unsafe_false_report', /A dangerously false ice report is treated as/],
    ['user', 'unsafe_false_report', /Dangerously false ice reports are treated as/],
    // A picture says nothing about the ice by itself: that's its report's to be flagged for.
    ['photo', 'not_their_photo', /A moderator reads every flag\.$/],
  ])('leads with what matters for a %s: %s', async (target, first, said) => {
    const reasons = flagReasons(target).map((r) => r.value);
    expect(reasons[0]).toBe(first);
    expect(reasons.includes('unsafe_false_report')).toBe(target !== 'photo');
    expect(reasons.includes('not_their_photo')).toBe(target === 'photo');
    render(<FlagDialog target={target} targetId="x1" />);
    await userEvent.click(screen.getByRole('button', { name: 'Flag' }));
    expect(await screen.findByRole('dialog')).toHaveAccessibleDescription(said);
  });

  it.each(['report', 'photo', 'comment', 'user', 'hazard'] as const)(
    'flags a %s though what was sent before can’t be read, and says only that',
    async (target) => {
      fakes.queries.set('contentFlags:mine', new Error('[CONVEX Q(contentFlags:mine)] no such'));
      render(<FlagDialog target={target} targetId="x1" />);
      await userEvent.click(screen.getByRole('button', { name: 'Flag' }));
      // At once, with no wait for an answer that isn't coming.
      await userEvent.click(screen.getByRole('radio', { name: 'Spam' }));
      expect(screen.getByText(CANT_TELL)).toBeInTheDocument();
      expect(screen.queryByText(/You’ve flagged|Nothing you’ve sent|See what you sent/)).toBeNull();
      await userEvent.click(screen.getByRole('button', { name: 'Send' }));
      expect(fakes.mutations.get('contentFlags:flag')).toHaveBeenCalledWith({
        targetType: target,
        targetId: 'x1',
        reason: 'spam',
      });
      expect(await screen.findByText('Thanks. A moderator will review it.')).toBeInTheDocument();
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
      await userEvent.click(screen.getByRole('button', { name: 'Close' }));
      await act(async () => send.land());
      await userEvent.click(screen.getByRole('button', { name: 'Flag' }));
      expect(await screen.findByRole('textbox')).toHaveValue('');
      expect(screen.queryByText(/Thanks/)).toBeNull();
    });

    it('says what it’s waiting on, and offers no Cancel for what can’t be called back', async () => {
      const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
      const send = held();
      await open();
      await write();
      expect(screen.queryByText(WAITING_FOR_SIGNAL)).toBeNull();
      await userEvent.click(screen.getByRole('button', { name: 'Send' }));
      expect(screen.getByText(WAITING_FOR_SIGNAL)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
      await userEvent.click(screen.getByRole('button', { name: 'Close' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      // Opened again it's still on its way, and says so.
      await userEvent.click(screen.getByRole('button', { name: 'Flag' }));
      expect(await screen.findByText(WAITING_FOR_SIGNAL)).toBeInTheDocument();
      await act(async () => send.land());
      expect(screen.queryByText(WAITING_FOR_SIGNAL)).toBeNull();
      expect(screen.getByText('Thanks. A moderator will review it.')).toBeInTheDocument();
      online.mockRestore();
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

  describe('on something they’ve flagged already', () => {
    const SPAM = {
      flagId: 'f1',
      reason: 'spam',
      note: 'Same post three times.',
      sentAt: Date.now() - 2 * 60 * 60_000,
      canTakeBack: true,
      emailedStaff: false,
    };
    const UNSAFE = {
      flagId: 'f2',
      reason: 'unsafe_false_report',
      sentAt: Date.now(),
      canTakeBack: true,
      emailedStaff: true,
    };
    const press = (name: string | RegExp) => userEvent.click(screen.getByRole('button', { name }));
    /** The server's list, and its answer to taking one back: the row goes, as a live read has it. */
    const serve = (...flags: Array<Record<string, unknown>>) => {
      let now = flags;
      fakes.queries.set('contentFlags:mine', () => now);
      fakes.mutations.set(
        'contentFlags:retract',
        vi.fn(async ({ flagId }: { flagId: string }) => {
          now = now.filter((f) => f.flagId !== flagId);
        }),
      );
      return {
        set: (...next: typeof flags) => {
          now = next;
        },
      };
    };

    it('asks only once it’s open, and says what they sent and when', async () => {
      serve(SPAM, UNSAFE);
      render(<FlagDialog target="report" targetId="r1" />);
      expect(fakes.calls.filter((c) => c.name === 'contentFlags:mine')).toEqual([]);
      await press('Flag');
      const rows = await screen.findAllByRole('listitem');
      expect(rows[0]).toHaveTextContent(/Spam.*Sent 2 hours ago.*Same post three times\./);
      expect(rows[1]).toHaveTextContent(/Dangerously false ice report.*Sent just now/);
      expect(screen.queryByRole('radio')).toBeNull();
      expect(fakes.calls).toContainEqual({
        name: 'contentFlags:mine',
        args: { targetType: 'report', targetId: 'r1' },
      });
    });

    it('has the form with no signal too, and what was sent over it once that comes', async () => {
      fakes.queries.set('contentFlags:mine', undefined);
      const view = render(<FlagDialog target="report" targetId="r1" />);
      await press('Flag');
      expect(screen.queryByRole('radio')).toBeNull();
      await screen.findByRole('radio', { name: 'Spam' }, { timeout: 3_000 });
      // A form with nothing over it would say that they've sent nothing.
      expect(screen.getByText(CANT_TELL)).toBeInTheDocument();
      serve(SPAM);
      view.rerender(<FlagDialog target="report" targetId="r1" />);
      expect(screen.queryByText(CANT_TELL)).toBeNull();
      await press('See what you sent');
      expect(screen.getByRole('listitem')).toHaveTextContent('Spam');
    });

    it('doesn’t say it can’t tell while it’s only asking, nor of a flag that’s on its way', async () => {
      fakes.queries.set('contentFlags:mine', undefined);
      let land = () => {};
      const send = vi.fn(
        () =>
          new Promise<void>((resolve) => {
            land = resolve;
          }),
      );
      fakes.mutations.set('contentFlags:flag', send);
      render(<FlagDialog target="report" targetId="r1" />);
      await press('Flag');
      await userEvent.click(await screen.findByRole('radio', { name: 'Spam' }, { timeout: 3_000 }));
      await userEvent.type(screen.getByRole('textbox'), 'Again.');
      await press('Cancel');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      // Words half written have the form at once.
      await press('Flag');
      expect(screen.getByRole('radio', { name: 'Spam' })).toBeInTheDocument();
      expect(screen.queryByText(CANT_TELL)).toBeNull();
      expect(await screen.findByText(CANT_TELL, {}, { timeout: 3_000 })).toBeInTheDocument();
      await press('Send');
      expect(send).toHaveBeenCalledOnce();
      expect(screen.queryByText(CANT_TELL)).toBeNull();
      await act(async () => land());
    });

    it('has the form if the list fails while it’s being read, and the list again once it comes', async () => {
      serve(SPAM);
      const view = render(<FlagDialog target="report" targetId="r1" />);
      await press('Flag');
      expect(screen.getByRole('listitem')).toHaveTextContent('Spam');
      fakes.queries.set('contentFlags:mine', new Error('down'));
      view.rerender(<FlagDialog target="report" targetId="r1" />);
      expect(screen.getByRole('radio', { name: 'Spam' })).toBeInTheDocument();
      expect(screen.getByText(CANT_TELL)).toBeInTheDocument();
      serve(SPAM);
      view.rerender(<FlagDialog target="report" targetId="r1" />);
      await press('See what you sent');
      expect(screen.getByRole('listitem')).toHaveTextContent('Spam');
    });

    it('takes each back by itself, and says an email to staff can’t be', async () => {
      serve(SPAM, UNSAFE);
      render(<FlagDialog target="report" targetId="r1" />);
      await press('Flag');
      await press('Take it back: Spam');
      expect(fakes.mutations.get('contentFlags:retract')).toHaveBeenCalledWith({ flagId: 'f1' });
      const said = await screen.findByText(/^Taken back: Spam\./);
      expect(said).toHaveTextContent('It’s off the moderators’ list.');
      expect(said).toHaveRole('status');
      expect(screen.getByRole('dialog')).toHaveFocus();
      expect(screen.getAllByRole('listitem')).toHaveLength(1);

      await press(/^Take it back: Dangerously/);
      expect(await screen.findByText(/^Taken back: Dangerously/)).toHaveTextContent(
        'Our staff got an email about it when you sent it, and that can’t be undone',
      );
      expect(screen.queryByRole('listitem')).toBeNull();
      // And from there, the form.
      await press('Flag it again');
      expect(screen.getByRole('radio', { name: 'Spam' })).not.toBeChecked();
    });

    it('says why it couldn’t be, and keeps it', async () => {
      serve(SPAM);
      fakes.mutations.set(
        'contentFlags:retract',
        vi
          .fn()
          .mockRejectedValueOnce(new ConvexError('Too late'))
          .mockRejectedValue(new Error('x')),
      );
      render(<FlagDialog target="report" targetId="r1" />);
      await press('Flag');
      for (const title of ['Too late', 'Not taken back. Check your connection and try again.']) {
        await press('Take it back: Spam');
        await waitFor(() =>
          expect(m.toast).toHaveBeenLastCalledWith(expect.objectContaining({ title, tone: 'bad' })),
        );
      }
      expect(screen.getByRole('listitem')).toHaveTextContent('Spam');
      expect(screen.queryByText(/^Taken back/)).toBeNull();
    });

    it('with no signal, says what taking one back is waiting on', async () => {
      const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
      serve(SPAM);
      let land = () => {};
      const landed = new Promise<void>((resolve) => {
        land = resolve;
      });
      fakes.mutations.set(
        'contentFlags:retract',
        vi.fn(() => landed),
      );
      const first = render(<FlagDialog target="report" targetId="r1" />);
      await press('Flag');
      expect(screen.queryByText(WAITING_FOR_SIGNAL)).toBeNull();
      await press('Take it back: Spam');
      expect(screen.getByText(WAITING_FOR_SIGNAL)).toBeInTheDocument();
      // The report closed and opened again, it's still on its way, and isn't there to press twice.
      first.unmount();
      render(<FlagDialog target="report" targetId="r1" />);
      await press('Flag');
      expect(screen.getByText(WAITING_FOR_SIGNAL)).toBeInTheDocument();
      await press('Take it back: Spam');
      expect(fakes.mutations.get('contentFlags:retract')).toHaveBeenCalledOnce();
      land();
      await waitFor(() => expect(screen.queryByText(WAITING_FOR_SIGNAL)).toBeNull());
      online.mockRestore();
    });

    it('offers no way back for one that can’t be, and says when nothing’s waiting any more', async () => {
      const server = serve({ ...SPAM, canTakeBack: false });
      const view = render(<FlagDialog target="report" targetId="r1" />);
      await press('Flag');
      expect(screen.getByRole('listitem')).toHaveTextContent('Spam');
      expect(screen.queryByRole('button', { name: /^Take it back/ })).toBeNull();
      server.set();
      view.rerender(<FlagDialog target="report" targetId="r1" />);
      // A moderator's decision or their own other tab: it says only what's true of both.
      expect(
        screen.getByText('Nothing you’ve sent about this is waiting for a moderator now.'),
      ).toBeInTheDocument();
    });

    it('can say more, and thanks them for adding to it rather than for a new one', async () => {
      serve(SPAM);
      render(<FlagDialog target="report" targetId="r1" />);
      await press('Flag');
      await press('Say more');
      await userEvent.click(screen.getByRole('radio', { name: 'Spam' }));
      await userEvent.type(screen.getByRole('textbox'), 'And again.');
      await press('Send');
      expect(await screen.findByText(/added to the flag you sent before/)).toBeInTheDocument();
    });

    it('counts what’s left in the note they add to, and wants words to add', async () => {
      serve({ ...SPAM, note: 'n'.repeat(FLAG_NOTE_MAX_CHARS - 32) });
      render(<FlagDialog target="report" targetId="r1" />);
      await press('Flag');
      await press('Say more');
      await userEvent.click(screen.getByRole('radio', { name: 'Spam' }));
      expect(screen.getByText(/What you write here is added to it/)).toBeInTheDocument();
      const box = screen.getByRole('textbox', { name: 'What to add' });
      expect(box).toHaveAttribute('maxlength', '30');
      expect(screen.getByText('30 characters left')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
      await userEvent.type(box, 'One more.');
      expect(screen.getByText('21 characters left')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
    });

    it('says how many too many when the words were written under a reason with more room', async () => {
      serve({ ...SPAM, note: 'n'.repeat(FLAG_NOTE_MAX_CHARS - 12) });
      render(<FlagDialog target="report" targetId="r1" />);
      await press('Flag');
      await press('Say more');
      await userEvent.click(screen.getByRole('radio', { name: 'Other' }));
      await userEvent.type(screen.getByRole('textbox'), 'eleven char');
      await userEvent.click(screen.getByRole('radio', { name: 'Spam' }));
      expect(screen.getByText('1 character too many')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
      expect(screen.getByRole('textbox')).toHaveValue('eleven char');
      await userEvent.click(screen.getByRole('radio', { name: 'Other' }));
      expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
    });

    it('says where the rest can go when a note is full, and takes no more there', async () => {
      const full = { ...SPAM, note: 'n'.repeat(FLAG_NOTE_MAX_CHARS) };
      const server = serve(full);
      const view = render(<FlagDialog target="report" targetId="r1" />);
      await press('Flag');
      await press('Say more');
      await userEvent.click(screen.getByRole('radio', { name: 'Spam' }));
      expect(screen.getByText(/no room left/)).toHaveTextContent(
        'You can say the rest under another reason, or take it back and write it again.',
      );
      expect(screen.queryByRole('textbox')).toBeNull();
      expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
      await userEvent.click(screen.getByRole('radio', { name: 'Other' }));
      expect(screen.getByRole('textbox')).toHaveAttribute('maxlength', String(FLAG_NOTE_MAX_CHARS));
      // One that can't be taken back isn't offered that.
      server.set({ ...full, canTakeBack: false });
      view.rerender(<FlagDialog target="report" targetId="r1" />);
      await userEvent.click(screen.getByRole('radio', { name: 'Spam' }));
      expect(screen.getByText(/no room left/)).toHaveTextContent(/under another reason\.$/);
    });

    it('opens on words half written, with what was sent a press away', async () => {
      serve(SPAM);
      render(<FlagDialog target="report" targetId="r1" />);
      await press('Flag');
      await press('Say more');
      await userEvent.type(screen.getByRole('textbox'), 'And');
      await press('Cancel');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await press('Flag');
      expect(await screen.findByRole('textbox')).toHaveValue('And');
      await press('See what you sent');
      expect(screen.getByRole('listitem')).toHaveTextContent('Spam');
    });

    it('thanks them for a first one, though the list has it by then', async () => {
      const server = serve();
      fakes.mutations.set(
        'contentFlags:flag',
        vi.fn(async () => server.set(SPAM)),
      );
      render(<FlagDialog target="report" targetId="r1" />);
      await press('Flag');
      await userEvent.click(await screen.findByRole('radio', { name: 'Spam' }));
      await press('Send');
      expect(await screen.findByText('Thanks. A moderator will review it.')).toBeInTheDocument();
      await press('Close');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await press('Flag');
      expect(await screen.findByRole('listitem')).toHaveTextContent('Spam');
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
