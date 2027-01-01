import { act, render, screen, waitFor, within } from '@testing-library/react';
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
import { Comments } from './Comments';
import { type CommentNodeData, CommentThreadView, DeleteComment } from './CommentThread';

// The armed action's dots ask jsdom for Web Animations.
polyfillAnimate();

/** The kit's destructive action: the first press arms it, the second deletes. */
async function confirmDelete() {
  const action = await screen.findByRole('button', { name: /Delete comment/ });
  await userEvent.click(action);
  await userEvent.click(screen.getByRole('button', { name: /Delete comment/ }));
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
    // Anyone else's comment can be flagged.
    expect(screen.getAllByRole('button', { name: 'Flag' }).length).toBeGreaterThan(0);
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
    render(<DeleteComment onDelete={onDelete} />);
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete this comment?' });
    expect(dialog).toHaveTextContent(
      'It comes off the report now, and you can’t bring it back. Replies to it stay.',
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(onDelete).not.toHaveBeenCalled();
  });

  it('closes once the delete lands', async () => {
    const onDelete = vi.fn(() => Promise.resolve());
    render(<DeleteComment onDelete={onDelete} />);
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await confirmDelete();
    expect(onDelete).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(m.toast).not.toHaveBeenCalled();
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
    render(<DeleteComment onDelete={vi.fn(() => Promise.resolve())} />);
    const button = screen.getByRole('button', { name: 'Delete' });
    await userEvent.click(button);
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    await waitFor(() => expect(button).toHaveFocus());
  });

  it('toasts a refusal and stays open to try again', async () => {
    const onDelete = vi.fn(() => Promise.reject(new Error('offline')));
    render(<DeleteComment onDelete={onDelete} />);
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
