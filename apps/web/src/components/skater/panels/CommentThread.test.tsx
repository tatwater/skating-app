import { COMMENT_BODY_MAX_LENGTH } from '@skating/core';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConvexError } from 'convex/values';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { convexReact, fakes, resetFakes } from '../testMocks';
import { panelRouter, polyfillAnimate, resetPanelFakes } from './panelTestMocks';

vi.mock('convex/react', () => convexReact);
vi.mock('@tanstack/react-router', () => panelRouter);
vi.mock('@clerk/tanstack-react-start', () => ({ useAuth: () => fakes.auth }));
const m = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('@/components/kit/toast', async (original) => ({
  ...(await original<typeof import('@/components/kit/toast')>()),
  toast: m.toast,
}));
vi.mock('@/lib/analytics', async (load) => ({
  ...(await load<typeof import('@/lib/analytics')>()),
  useAnalytics: () => ({ capture: fakes.capture }),
}));

import { forgetAccountScoped } from '@/lib/accountScoped';
import { WAITING_FOR_SIGNAL } from '../StillWaiting';
import { Comments } from './Comments';
import { type CommentNodeData, CommentThreadView, DeleteComment } from './CommentThread';
import { InsetCard, PanelColumn } from './InsetCard';

// The armed action's dots ask jsdom for Web Animations.
polyfillAnimate();

/** The kit's destructive action: the first press arms it, the second deletes. */
async function confirmDelete() {
  const action = await screen.findByRole('button', { name: /Delete comment/ });
  await userEvent.click(action);
  const later = performance.now() + 1000;
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => later);
  await userEvent.click(screen.getByRole('button', { name: /Delete comment/ }));
  clock.mockRestore();
}

const now = new Date(2027, 0, 16, 12, 0).getTime();
const author = (name: string, username = name.toLowerCase().replace(' ', '')) => ({
  username,
  displayName: name,
});

const NODES: CommentNodeData[] = [
  {
    id: 'c1',
    hidden: false,
    comment: {
      body: 'Did the lead at the bridge look any smaller from the launch?',
      authorId: 'u2',
      author: author('Sarah Berman'),
      isOwn: false,
      createdAt: now - 60 * 60_000,
    },
    replies: [
      {
        id: 'c2',
        hidden: false,
        comment: {
          body: 'Same as Thursday from what I could see.',
          authorId: 'u1',
          author: author('Pat Lacasse'),
          isOwn: true,
          createdAt: now - 50 * 60_000,
          editedAt: now - 40 * 60_000,
        },
        replies: [],
      },
    ],
  },
  { id: 'c3', hidden: true, comment: null, replies: [] },
  { id: 'c5', hidden: true, deletedByAuthor: true, comment: null, replies: [] },
  {
    id: 'c4',
    hidden: false,
    comment: {
      body: '',
      redacted: true,
      authorId: 'u3',
      author: { username: '', displayName: 'Deleted user', deleted: true },
      isOwn: false,
      createdAt: now - 25 * 60_000,
    },
    replies: [],
  },
];

/** A send that lands, or doesn't, when told to. */
function pending() {
  let resolve = () => {};
  let reject = (_error: Error) => {};
  const promise = new Promise<void>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve: () => resolve(), reject: (error: Error) => reject(error) };
}

/** The compose box's own action — "Reply" is also the toggle on each comment. */
function submitOf(box: HTMLElement, name: string): HTMLElement {
  return within(box.closest('[data-slot="comment-compose"]') as HTMLElement).getByRole('button', {
    name,
  });
}

beforeEach(() => {
  resetFakes();
  forgetAccountScoped();
  resetPanelFakes();
});

function view(over: Partial<Parameters<typeof CommentThreadView>[0]> = {}) {
  const props = {
    nodes: NODES,
    now,
    viewer: { displayName: 'Kate Donovan' },
    onCreate: vi.fn().mockResolvedValue(undefined),
    onEdit: vi.fn().mockResolvedValue(undefined),
    onRemove: vi.fn().mockResolvedValue(undefined),
    ...over,
  };
  render(<CommentThreadView {...props} />);
  return props;
}

describe('CommentThreadView', () => {
  it('counts what can be read, indents replies, and says what’s hidden or gone', () => {
    view();
    expect(screen.getByRole('heading', { name: 'Comments' }).parentElement).toHaveTextContent('3');
    const reply = screen.getByText('Same as Thursday from what I could see.').closest('li');
    expect(reply).toHaveAttribute('data-reply');
    expect(within(reply as HTMLElement).getByText('50 min · edited')).toBeInTheDocument();
    expect(screen.getByText('This comment is hidden.')).toBeInTheDocument();
    expect(screen.getByText('Deleted by the person who wrote it.')).toBeInTheDocument();
    // A departed author: the standing-in line, and a name that links nowhere.
    expect(screen.getByText('Deleted user').closest('a')).toBeNull();
    expect(screen.getByRole('link', { name: 'Sarah Berman' })).toHaveAttribute(
      'href',
      '/u/$username'.replace('$username', 'sarahberman'),
    );
  });

  it('a thread not read yet has no count and never says "No comments yet" (B07-2)', () => {
    view({ nodes: undefined });
    expect(screen.queryByText('No comments yet.')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Comments' }).parentElement).not.toHaveTextContent(
      '0',
    );
  });

  it('replies under a top-level comment only', async () => {
    const props = view();
    const replyButtons = screen.getAllByRole('button', { name: 'Reply' });
    expect(replyButtons).toHaveLength(2); // c1 and c4, never the nested c2
    await userEvent.click(replyButtons[0] as HTMLElement);
    const box = screen.getByRole('textbox', { name: 'Write a reply' });
    expect(box).toHaveFocus();
    await userEvent.type(box, 'Thanks!');
    await userEvent.click(submitOf(box, 'Reply'));
    expect(props.onCreate).toHaveBeenCalledWith('Thanks!', 'c1');
  });

  it('lets the author edit and delete their own', async () => {
    const props = view();
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const box = screen.getByRole('textbox', { name: 'Edit your comment' });
    await userEvent.clear(box);
    await userEvent.type(box, 'Smaller today.');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(props.onEdit).toHaveBeenCalledWith('c2', 'Smaller today.');
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(props.onRemove).not.toHaveBeenCalled(); // asked first
    await confirmDelete();
    expect(props.onRemove).toHaveBeenCalledWith('c2');
  });

  it('says why the server wouldn’t post it in a toast, and keeps the words', async () => {
    const onCreate = vi.fn().mockRejectedValue(new ConvexError('That report is gone'));
    view({ onCreate });
    const box = screen.getByRole('textbox', { name: 'Add a comment' });
    await userEvent.type(box, 'Going to look.');
    await userEvent.click(screen.getByRole('button', { name: 'Post' }));
    await waitFor(() =>
      expect(m.toast).toHaveBeenLastCalledWith({ title: 'That report is gone', tone: 'bad' }),
    );
    expect(screen.queryByRole('alert')).toBeNull();
    expect(box).toHaveValue('Going to look.');
  });

  it('posts from the compose box, and keeps the words when it fails', async () => {
    const onCreate = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(undefined);
    view({ onCreate });
    const box = screen.getByRole('textbox', { name: 'Add a comment' });
    const post = screen.getByRole('button', { name: 'Post' });
    expect(post).toBeDisabled();
    await userEvent.type(box, 'Going to look this afternoon.');
    await userEvent.click(post);
    expect(await screen.findByRole('alert')).toHaveTextContent('Not posted.');
    expect(box).toHaveValue('Going to look this afternoon.');
    await userEvent.click(post);
    await waitFor(() => expect(box).toHaveValue(''));
  });

  it('puts the cursor back in the box once it’s posted, and not where that raises a keyboard', async () => {
    const coarse = vi.spyOn(window, 'matchMedia');
    const finger = (on: boolean) =>
      coarse.mockImplementation((query) => ({ matches: on, media: query }) as MediaQueryList);
    finger(false);
    view();
    const box = screen.getByRole('textbox', { name: 'Add a comment' });
    await userEvent.type(box, 'One.');
    await userEvent.click(screen.getByRole('button', { name: 'Post' }));
    await waitFor(() => expect(box).toHaveFocus());
    finger(true);
    await userEvent.keyboard('Two.');
    expect(box).toHaveValue('Two.');
    await userEvent.click(screen.getByRole('button', { name: 'Post' }));
    await waitFor(() => expect(screen.getByRole('group', { name: 'Add a comment' })).toHaveFocus());
    coarse.mockRestore();
  });

  describe('a comment being edited', () => {
    const OWN = 'Same as Thursday from what I could see.';
    /** Their own, at the top level: it has a Reply as well. */
    const own = [NODES[0]?.replies[0] as CommentNodeData];
    const box = () => screen.getByRole('textbox', { name: 'Edit your comment' });

    it('takes the cursor after its last word, and a space is a space', async () => {
      view();
      await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
      expect(box()).toHaveFocus();
      // What a keyboard sends now goes into the words: it used to press *Edit* again, and close it.
      await userEvent.keyboard(' too');
      expect(box()).toHaveValue(`${OWN} too`);
    });

    it('has nothing else to press under it, and hands the focus back to Edit', async () => {
      view({ nodes: own });
      const press = (name: string) => userEvent.click(screen.getByRole('button', { name }));
      await press('Edit');
      for (const name of ['Reply', 'Edit', 'Delete']) {
        expect(screen.queryByRole('button', { name })).toBeNull();
      }
      await press('Cancel');
      expect(screen.getByRole('button', { name: 'Edit' })).toHaveFocus();
      for (const name of ['Reply', 'Delete']) {
        expect(screen.getByRole('button', { name })).toBeInTheDocument();
      }
    });

    it('sends nothing when nothing changed', async () => {
      const props = view();
      await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
      await userEvent.click(screen.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(screen.getByRole('button', { name: 'Edit' })).toHaveFocus());
      expect(props.onEdit).not.toHaveBeenCalled();
    });

    it('doesn’t take the focus back from someone who has moved on', async () => {
      const landed = pending();
      view({ onEdit: vi.fn(() => landed.promise) });
      await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
      await userEvent.keyboard('!');
      await userEvent.click(screen.getByRole('button', { name: 'Save' }));
      const other = screen.getByRole('textbox', { name: 'Add a comment' });
      await userEvent.click(other);
      await act(async () => landed.resolve());
      expect(screen.queryByRole('textbox', { name: 'Edit your comment' })).toBeNull();
      expect(other).toHaveFocus();
    });
  });

  describe('the limit', () => {
    const MAX = COMMENT_BODY_MAX_LENGTH;
    const open = {
      'a comment': async () => {},
      'a reply': async () =>
        userEvent.click(screen.getAllByRole('button', { name: 'Reply' })[0] as HTMLElement),
      'an edit': async () => userEvent.click(screen.getByRole('button', { name: 'Edit' })),
    };
    const name = {
      'a comment': 'Add a comment',
      'a reply': 'Write a reply',
      'an edit': 'Edit your comment',
    };

    it.each(['a comment', 'a reply', 'an edit'] as const)(
      'counts down the last of %s, and says what a paste lost',
      async (what) => {
        view();
        await open[what]();
        const box = screen.getByRole<HTMLTextAreaElement>('textbox', { name: name[what] });
        fireEvent.change(box, { target: { value: 'n'.repeat(MAX - 201) } });
        expect(screen.queryByText(/characters left/)).toBeNull();
        fireEvent.change(box, { target: { value: 'n'.repeat(MAX - 20) } });
        expect(screen.getByText('20 characters left')).toBeInTheDocument();

        box.focus();
        box.setSelectionRange(box.value.length, box.value.length);
        await userEvent.paste('y'.repeat(520));
        // What was there is all there, with as much of the paste as fits after it.
        expect(box).toHaveValue(`${'n'.repeat(MAX - 20)}${'y'.repeat(20)}`);
        expect(screen.getByRole('alert')).toHaveTextContent('The last 500 characters didn’t fit');
        // Full, it takes none of the next one, and says that too.
        await userEvent.paste('z');
        expect(screen.getByRole('alert')).toHaveTextContent('The last character didn’t fit');
        // Anything typed since is about something else.
        await userEvent.keyboard('{Backspace}');
        expect(screen.queryByRole('alert')).toBeNull();
        expect(screen.getByText('1 character left')).toBeInTheDocument();
      },
    );

    it('counts only what a paste adds, where it replaces some of the words', async () => {
      view();
      const box = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Add a comment' });
      fireEvent.change(box, { target: { value: 'n'.repeat(MAX) } });
      box.focus();
      box.setSelectionRange(0, 30);
      await userEvent.paste('y'.repeat(30));
      expect(screen.queryByRole('alert')).toBeNull();
      // A line break is one character in the box, however it was copied.
      box.setSelectionRange(0, 30);
      const copied = `${'y'.repeat(28)}\r\nyy`;
      fireEvent.paste(box, { clipboardData: { getData: () => copied } });
      fireEvent.change(box, {
        target: { value: `${'y'.repeat(28)}\ny${'n'.repeat(MAX - 30)}` },
      });
      expect(screen.getByRole('alert')).toHaveTextContent('The last character didn’t fit');
    });

    it('takes a letter taken out after a paste that added nothing for what it is', async () => {
      view();
      const box = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Add a comment' });
      await userEvent.type(box, 'Open at the bridge');
      // A picture, which has no words; then the same words over themselves.
      fireEvent.paste(box, { clipboardData: { getData: () => '' } });
      await userEvent.keyboard('{Backspace}');
      expect(screen.queryByRole('alert')).toBeNull();
      box.setSelectionRange(0, box.value.length);
      fireEvent.paste(box, { clipboardData: { getData: () => box.value } });
      box.setSelectionRange(box.value.length, box.value.length);
      await userEvent.keyboard('{Backspace}');
      expect(box).toHaveValue('Open at the brid');
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it('says nothing over a box that’s been posted', async () => {
      view();
      const box = screen.getByRole('textbox', { name: 'Add a comment' });
      await userEvent.click(box);
      await userEvent.paste('y'.repeat(MAX + 1_200));
      expect(screen.getByRole('alert')).toHaveTextContent('The last 1,200 characters didn’t fit');
      await userEvent.click(screen.getByRole('button', { name: 'Post' }));
      await waitFor(() => expect(box).toHaveValue(''));
      expect(screen.queryByRole('alert')).toBeNull();
    });
  });

  it('Esc in a card is out of the words first, then out of an empty box, then out of the card', async () => {
    const onClose = vi.fn();
    render(
      <PanelColumn>
        <InsetCard backTo="Lac" onClose={onClose} returnKey="c" label="Report">
          <CommentThreadView
            nodes={NODES}
            now={now}
            viewer={{ displayName: 'Kate Donovan' }}
            onCreate={vi.fn().mockResolvedValue(undefined)}
            onEdit={vi.fn()}
            onRemove={vi.fn()}
          />
        </InsetCard>
      </PanelColumn>,
    );
    // The card takes the focus as it opens.
    await waitFor(() => expect(screen.getByRole('dialog')).toHaveFocus());
    const reply = screen.getAllByRole('button', { name: 'Reply' })[0] as HTMLElement;
    await userEvent.click(reply);
    await userEvent.keyboard('Still');
    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('textbox', { name: 'Write a reply' })).toHaveValue('Still');
    expect(screen.getByRole('group', { name: 'Write a reply' })).toHaveFocus();
    await userEvent.clear(screen.getByRole('textbox', { name: 'Write a reply' }));
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('textbox', { name: 'Write a reply' })).toBeNull();
    expect(reply).toHaveFocus();
    expect(onClose).not.toHaveBeenCalled();

    // Posting leaves the focus in the emptied box, not on the page.
    await userEvent.type(screen.getByRole('textbox', { name: 'Add a comment' }), 'Nice.');
    await userEvent.click(screen.getByRole('button', { name: 'Post' }));
    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: 'Add a comment' })).toHaveFocus(),
    );
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('Esc still closes the card after a turn of the phone took the focus from the words', async () => {
    const onClose = vi.fn();
    render(
      <PanelColumn>
        <InsetCard backTo="Lac" onClose={onClose} returnKey="c" label="Report">
          <CommentThreadView
            nodes={[]}
            now={now}
            viewer={{ displayName: 'Kate Donovan' }}
            onCreate={vi.fn()}
            onEdit={vi.fn()}
            onRemove={vi.fn()}
          />
        </InsetCard>
      </PanelColumn>,
    );
    await waitFor(() => expect(screen.getByRole('dialog')).toHaveFocus());
    const box = screen.getByRole('textbox', { name: 'Add a comment' });
    await userEvent.type(box, 'Still');
    // Out of sight as the frame it's in goes, and never given the focus back.
    box.checkVisibility = () => false;
    act(() => screen.getByRole('dialog').focus());
    await act(() => new Promise((done) => setTimeout(done)));
    await userEvent.keyboard('{Escape}');
    expect(onClose).not.toHaveBeenCalled();
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledOnce();
    expect(box).toHaveValue('Still');
  });

  it('a second press on Reply closes an empty box, and never one with words in it', async () => {
    view();
    const reply = screen.getAllByRole('button', { name: 'Reply' })[0] as HTMLElement;
    const box = () => screen.queryByRole('textbox', { name: 'Write a reply' });
    await userEvent.click(reply);
    await userEvent.click(reply);
    expect(box()).toBeNull();
    await userEvent.click(reply);
    await userEvent.type(box() as HTMLElement, 'Still');
    await userEvent.click(reply);
    expect(box()).toHaveValue('Still');
    expect(box()).toHaveFocus();
    // Taking every word out again isn't closing it.
    await userEvent.clear(box() as HTMLElement);
    expect(box()).toHaveFocus();
    await userEvent.click(submitOf(box() as HTMLElement, 'Cancel'));
    expect(box()).toBeNull();
    expect(reply).toHaveFocus();
  });

  it('cancels a reply', async () => {
    view();
    await userEvent.click(screen.getAllByRole('button', { name: 'Reply' })[0] as HTMLElement);
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('textbox', { name: 'Write a reply' })).toBeNull();
  });

  it('is read-only without a viewer, and says when it’s empty', () => {
    view({ nodes: [], viewer: null });
    expect(screen.getByText('No comments yet.')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reply' })).toBeNull();
  });
});

describe('Comments', () => {
  const adult = {
    _id: 'u9',
    status: 'active',
    displayName: 'Kate Donovan',
    dateOfBirth: '1990-01-01',
  };

  it('lets an active adult comment, and counts the reply shape only', async () => {
    fakes.queries.set('comments:listByReport', NODES);
    fakes.queries.set('profiles:current', adult);
    render(<Comments reportId="r1" now={now} />);
    await userEvent.type(screen.getByRole('textbox', { name: 'Add a comment' }), 'Nice.');
    await userEvent.click(screen.getByRole('button', { name: 'Post' }));
    expect(fakes.mutations.get('comments:create')).toHaveBeenCalledWith({
      reportId: 'r1',
      body: 'Nice.',
    });
    expect(fakes.capture).toHaveBeenCalledWith('comment_created', { is_reply: false });

    await userEvent.click(screen.getAllByRole('button', { name: 'Reply' })[0] as HTMLElement);
    const replyBox = screen.getByRole('textbox', { name: 'Write a reply' });
    await userEvent.type(replyBox, 'Same.');
    await userEvent.click(submitOf(replyBox, 'Reply'));
    expect(fakes.mutations.get('comments:create')).toHaveBeenCalledWith({
      reportId: 'r1',
      body: 'Same.',
      parentCommentId: 'c1',
    });
    expect(fakes.capture).toHaveBeenCalledWith('comment_created', { is_reply: true });

    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await confirmDelete();
    expect(fakes.mutations.get('comments:remove')).toHaveBeenCalledWith({ commentId: 'c2' });
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Edit your comment' }), '!');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(fakes.mutations.get('comments:update')).toHaveBeenCalledWith({
      commentId: 'c2',
      body: 'Same as Thursday from what I could see.!',
    });
    // Anyone else's comment can be flagged, whether or not what was sent before can be read.
    fakes.queries.set('contentFlags:mine', new Error('no such function'));
    await userEvent.click(screen.getAllByRole('button', { name: 'Flag' })[0] as HTMLElement);
    expect(screen.getByRole('dialog', { name: 'Flag this comment' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Spam' })).toBeInTheDocument();
  });

  describe('typed and not posted', () => {
    const box = () => screen.getByRole('textbox', { name: 'Add a comment' });
    const replyBox = () => screen.getByRole('textbox', { name: 'Write a reply' });
    const thread = (reportId = 'r1') => <Comments reportId={reportId} now={now} />;
    beforeEach(() => {
      fakes.queries.set('comments:listByReport', NODES);
      fakes.queries.set('profiles:current', adult);
    });

    it('is there when they come back to the report, and only to that one', async () => {
      const { unmount } = render(thread());
      await userEvent.type(box(), 'Was the lead');
      await userEvent.click(screen.getAllByRole('button', { name: 'Reply' })[0] as HTMLElement);
      await userEvent.type(replyBox(), 'Still ste');
      unmount();

      const other = render(thread('r2'));
      expect(box()).toHaveValue('');
      expect(screen.queryByRole('textbox', { name: 'Write a reply' })).toBeNull();
      other.unmount();

      render(thread());
      expect(box()).toHaveValue('Was the lead');
      // The reply's box is open again, or nobody would know; it doesn't take the page's focus.
      expect(replyBox()).toHaveValue('Still ste');
      expect(replyBox()).not.toHaveFocus();
      // Canceling a reply is done with it.
      await userEvent.click(submitOf(replyBox(), 'Cancel'));
      await userEvent.click(screen.getAllByRole('button', { name: 'Reply' })[0] as HTMLElement);
      expect(replyBox()).toHaveValue('');
      expect(replyBox()).toHaveFocus();
    });

    it('an edit is there too, and doesn’t pass for a reply to the same comment', async () => {
      const edit = () => screen.getByRole('textbox', { name: 'Edit your comment' });
      fakes.queries.set('comments:listByReport', [NODES[0]?.replies[0] as CommentNodeData]);
      const { unmount } = render(thread());
      await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
      await userEvent.type(edit(), ' Maybe wider.');
      unmount();

      const back = render(thread());
      expect(edit()).toHaveValue('Same as Thursday from what I could see. Maybe wider.');
      expect(edit()).not.toHaveFocus();
      expect(screen.queryByRole('textbox', { name: 'Write a reply' })).toBeNull();
      // Every word taken out is still an edit of theirs, and not the posted words again.
      await userEvent.clear(edit());
      back.unmount();
      render(thread());
      expect(edit()).toHaveValue('');
      await userEvent.click(submitOf(edit(), 'Cancel'));
      await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
      expect(edit()).toHaveValue('Same as Thursday from what I could see.');
    });

    it('goes on after its last word when they press Tab into it', async () => {
      const { unmount } = render(thread());
      await userEvent.type(box(), 'Was the lead');
      unmount();
      render(thread());
      const field = box() as HTMLTextAreaElement;
      field.setSelectionRange(0, 0); // where a browser starts a box it didn't type in
      act(() => field.focus());
      expect(field.selectionStart).toBe('Was the lead'.length);
      // Coming back to it later goes where they left it.
      act(() => field.blur());
      field.setSelectionRange(3, 3);
      act(() => field.focus());
      expect(field.selectionStart).toBe(3);
    });

    it('is never another person’s, and is gone at sign-out', async () => {
      const { unmount } = render(thread());
      await userEvent.type(box(), 'Was the lead');
      unmount();
      fakes.auth = { isLoaded: true, isSignedIn: true, userId: 'user_2' };
      const second = render(thread());
      expect(box()).toHaveValue('');
      second.unmount();
      forgetAccountScoped();
      fakes.auth = { isLoaded: true, isSignedIn: true, userId: 'user_1' };
      render(thread());
      expect(box()).toHaveValue('');
    });

    it('is cleared once posted, even from another page, and is never sent twice', async () => {
      const landed = pending();
      fakes.mutations.set(
        'comments:create',
        vi.fn(() => landed.promise),
      );
      const { unmount } = render(thread());
      await userEvent.type(box(), 'Nice.');
      await userEvent.click(submitOf(box(), 'Post'));
      unmount();
      // Back while it's still on its way: the words show, and there's nothing to press again.
      render(thread());
      expect(box()).toHaveValue('Nice.');
      expect(submitOf(box(), 'Post')).toHaveAttribute('aria-busy', 'true');
      landed.resolve();
      await waitFor(() => expect(box()).toHaveValue(''));
    });

    it('with no signal a comment, a reply and an edit each say what they’re waiting on', async () => {
      const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
      const landed = pending();
      for (const name of ['comments:create', 'comments:update'])
        fakes.mutations.set(
          name,
          vi.fn(() => landed.promise),
        );
      fakes.queries.set('comments:listByReport', NODES);
      render(thread());
      await userEvent.type(box(), 'Nice.');
      expect(screen.queryByText(WAITING_FOR_SIGNAL)).toBeNull();
      await userEvent.click(submitOf(box(), 'Post'));
      await userEvent.click(screen.getAllByRole('button', { name: 'Reply' })[0] as HTMLElement);
      const reply = screen.getByRole('textbox', { name: 'Write a reply' });
      await userEvent.type(reply, 'Same here.');
      await userEvent.click(submitOf(reply, 'Reply'));
      await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
      const edit = screen.getByRole('textbox', { name: 'Edit your comment' });
      await userEvent.type(edit, ' More.');
      await userEvent.click(submitOf(edit, 'Save'));
      for (const field of [box(), reply, edit])
        expect(field.closest('[data-slot="comment-compose"]')).toHaveTextContent(
          WAITING_FOR_SIGNAL,
        );
      await act(async () => landed.resolve());
      expect(screen.queryByText(WAITING_FOR_SIGNAL)).toBeNull();
      online.mockRestore();
    });

    it('leaves someone writing the next one where they are when it lands', async () => {
      const landed = pending();
      fakes.mutations.set(
        'comments:create',
        vi.fn(() => landed.promise),
      );
      render(thread());
      await userEvent.type(box(), 'Nice.');
      await userEvent.click(submitOf(box(), 'Post'));
      await userEvent.type(box(), ' And');
      await act(async () => landed.resolve());
      expect(box()).toHaveFocus();
      await userEvent.keyboard(' one more');
      expect(box()).toHaveValue('Nice. And one more');
    });

    it('a reply on its way can’t be canceled, and opened again to send twice', async () => {
      const landed = pending();
      const create = vi.fn(() => landed.promise);
      fakes.mutations.set('comments:create', create);
      fakes.queries.set('comments:listByReport', NODES);
      render(thread());
      await userEvent.click(screen.getAllByRole('button', { name: 'Reply' })[0] as HTMLElement);
      const field = () => screen.getByRole('textbox', { name: 'Write a reply' });
      await userEvent.type(field(), 'Same here.');
      await userEvent.click(submitOf(field(), 'Reply'));
      await userEvent.click(submitOf(field(), 'Cancel'));
      expect(field()).toHaveValue('Same here.');
      await act(async () => landed.resolve());
      expect(screen.queryByRole('textbox', { name: 'Write a reply' })).toBeNull();
      expect(create).toHaveBeenCalledOnce();
    });

    it('stays when it couldn’t be posted, and lands on nobody after a sign-out', async () => {
      const refused = pending();
      const late = pending();
      const create = vi.fn().mockReturnValueOnce(refused.promise).mockReturnValueOnce(late.promise);
      fakes.mutations.set('comments:create', create);
      const { unmount } = render(thread());
      await userEvent.type(box(), 'Nice.');
      await userEvent.click(submitOf(box(), 'Post'));
      refused.reject(new Error('offline'));
      expect(await screen.findByRole('alert')).toHaveTextContent('Not posted.');
      expect(box()).toHaveValue('Nice.');

      await userEvent.click(submitOf(box(), 'Post'));
      expect(create).toHaveBeenCalledTimes(2);
      unmount();
      forgetAccountScoped();
      late.reject(new Error('signed out'));
      render(thread());
      await waitFor(() => expect(box()).toHaveValue(''));
    });
  });

  it('moves its times on while the report stays open', () => {
    vi.useFakeTimers({ now });
    try {
      fakes.queries.set('comments:listByReport', NODES);
      render(<Comments reportId="r1" now={now} />);
      expect(screen.getByText('50 min · edited')).toBeInTheDocument();
      act(() => vi.advanceTimersByTime(3 * 60_000));
      expect(screen.getByText('53 min · edited')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps a minor read-only (D41)', () => {
    fakes.queries.set('comments:listByReport', NODES);
    fakes.queries.set('profiles:current', { ...adult, dateOfBirth: '2012-06-01' });
    render(<Comments reportId="r1" now={now} />);
    expect(screen.queryByRole('textbox', { name: 'Add a comment' })).toBeNull();
  });

  it('says nothing about comments while it loads: unknown is never "none" (B07-2)', () => {
    render(<Comments reportId="r1" now={now} />);
    expect(screen.getByRole('heading', { name: 'Comments' })).toBeInTheDocument();
    expect(screen.queryByText('No comments yet.')).toBeNull();
  });
});

describe('DeleteComment', () => {
  beforeEach(() => m.toast.mockReset());

  it('asks first, in the founder’s words, and Cancel keeps the comment', async () => {
    const onDelete = vi.fn(() => Promise.resolve());
    render(<DeleteComment commentId="c1" onDelete={onDelete} />);
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete this comment?' });
    expect(dialog).toHaveTextContent(
      'It comes off the report now, and you can’t bring it back. Replies to it stay.',
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(onDelete).not.toHaveBeenCalled();
  });

  it('takes a double tap on it for one press', async () => {
    const onDelete = vi.fn(() => Promise.resolve());
    render(<DeleteComment commentId="c1" onDelete={onDelete} />);
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    const action = await screen.findByRole('button', { name: /Delete comment/ });
    let at = 5000;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => at);
    await userEvent.click(action);
    for (let i = 0; i < 4; i++) {
      at += 200;
      await userEvent.click(action);
    }
    expect(onDelete).not.toHaveBeenCalled();
    expect(action).toHaveTextContent('again');
    at += 600;
    await userEvent.click(action);
    expect(onDelete).toHaveBeenCalledOnce();
    clock.mockRestore();
  });

  it('closes once the delete lands', async () => {
    const onDelete = vi.fn(() => Promise.resolve());
    render(<DeleteComment commentId="c1" onDelete={onDelete} />);
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await confirmDelete();
    expect(onDelete).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(m.toast).not.toHaveBeenCalled();
  });

  it('with no signal says what it’s waiting on, and offers no Cancel for what can’t be called back', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    let land = () => {};
    const onDelete = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          land = resolve;
        }),
    );
    render(<DeleteComment commentId="c1" onDelete={onDelete} />);
    const press = (name: string) => userEvent.click(screen.getByRole('button', { name }));
    await press('Delete');
    expect(screen.queryByText(WAITING_FOR_SIGNAL)).toBeNull();
    await confirmDelete();
    expect(screen.getByText(WAITING_FOR_SIGNAL)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
    await press('Close');
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    // Opened again it's still on its way, and isn't sent twice.
    await press('Delete');
    expect(screen.getByText(WAITING_FOR_SIGNAL)).toBeInTheDocument();
    await confirmDelete();
    expect(onDelete).toHaveBeenCalledOnce();
    await act(async () => land());
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    online.mockRestore();
  });

  it('hands focus to the thread’s compose box once the comment is gone', async () => {
    const own = NODES[0]?.replies[0] as CommentNodeData;
    const props = {
      now,
      viewer: { displayName: 'Pat Lacasse' },
      onCreate: vi.fn(() => Promise.resolve()),
      onEdit: vi.fn(() => Promise.resolve()),
    };
    let view: ReturnType<typeof render> | undefined;
    const onRemove = vi.fn(async () => {
      // The thread redraws without the comment as the delete lands.
      view?.rerender(
        <CommentThreadView
          {...props}
          nodes={[{ ...(NODES[0] as CommentNodeData), replies: [] }]}
          onRemove={onRemove}
        />,
      );
    });
    view = render(
      <CommentThreadView {...props} nodes={[NODES[0] as CommentNodeData]} onRemove={onRemove} />,
    );
    expect(own.comment?.isOwn).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await confirmDelete();
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: 'Add a comment' })).toHaveFocus(),
    );
  });

  it('hands focus back to Delete when the comment stays', async () => {
    render(<DeleteComment commentId="c1" onDelete={vi.fn(() => Promise.resolve())} />);
    const button = screen.getByRole('button', { name: 'Delete' });
    await userEvent.click(button);
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    await waitFor(() => expect(button).toHaveFocus());
  });

  it('toasts a refusal and stays open to try again', async () => {
    const onDelete = vi.fn(() => Promise.reject(new Error('offline')));
    render(<DeleteComment commentId="c1" onDelete={onDelete} />);
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await confirmDelete();
    await waitFor(() =>
      expect(m.toast).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Not deleted', tone: 'bad' }),
      ),
    );
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Delete comment/ })).toBeEnabled();
  });
});

describe('a note over the box (D503)', () => {
  const view = (viewer: { displayName: string; username: string } | null) => (
    <CommentThreadView
      nodes={NODES}
      viewer={viewer as never}
      note="Read this first."
      now={now}
      onCreate={vi.fn()}
      onEdit={vi.fn()}
      onRemove={vi.fn()}
    />
  );

  it('is read by someone about to write, once, and not by someone who can’t', () => {
    const { rerender } = render(view(author('Pat Lacasse')));
    const note = screen.getByText('Read this first.');
    expect(
      note.compareDocumentPosition(screen.getByPlaceholderText('Add a comment…')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    rerender(view(null));
    expect(screen.queryByText('Read this first.')).toBeNull();
  });
});
