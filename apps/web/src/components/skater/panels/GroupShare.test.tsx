import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConvexError } from 'convex/values';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fakes, resetFakes } from '../testMocks';
import { convexWithActions, panelRouter } from './panelTestMocks';

const m = vi.hoisted(() => ({ toast: vi.fn() }));

vi.mock('convex/react', () => convexWithActions);
vi.mock('@tanstack/react-router', () => panelRouter);
vi.mock('@/components/kit/toast', async (original) => ({
  ...(await original<typeof import('@/components/kit/toast')>()),
  toast: m.toast,
}));

import { THIN_ICE_EMAIL_NOTE } from '../thinIce/thinIceWords';
import { GroupShare, type GroupShareState, GroupShareView } from './GroupShare';

const NOW = new Date(2026, 11, 16, 11, 54, 19).getTime();
const MIN = 60_000;

const OFFER: NonNullable<GroupShareState['offer']> = {
  groups: [{ id: 'g1', name: 'NHNordicSkating' }],
  states: ['NH'],
  left: 3,
  replyTo: 'pat@example.test',
  allowed: true,
};

function view(state: Partial<GroupShareState>, handlers = { onShare: vi.fn(), onCancel: vi.fn() }) {
  render(
    <GroupShareView
      state={{ share: null, offer: OFFER, lakes: 2, ...state }}
      now={NOW}
      {...handlers}
    />,
  );
  return handlers;
}

beforeEach(() => {
  resetFakes();
  m.toast.mockReset();
});

describe('the share block on your own report', () => {
  it('offers the share: the lakes counted, never named; the group, where replies go, the change', async () => {
    const { onShare } = view({});
    expect(screen.getByText('Share to a skating group')).toBeInTheDocument();
    expect(screen.getByText('3 left today')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Sends your whole post, 2 lakes, to the NH skating group’s email list. Replies come to you, not to Gli.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('NHNordicSkating')).toBeInTheDocument();
    expect(screen.getByText('pat@example.test')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Change' })).toHaveAttribute(
      'href',
      '/settings/reporting',
    );
    expect(screen.getByText(/It waits 10 minutes before it goes/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Share to NHNordicSkating' }));
    expect(onShare).toHaveBeenCalledOnce();
  });

  it('one lake says no count; two groups say both lists; no address known says the sign-in one', () => {
    view({
      lakes: 1,
      offer: {
        ...OFFER,
        groups: [...OFFER.groups, { id: 'g2', name: 'VTNordicSkating' }],
        states: ['NH', 'VT'],
        replyTo: null,
      },
    });
    expect(
      screen.getByText(
        'Sends your whole post to the NH and VT skating groups’ email lists. Replies come to you, not to Gli.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('Groups')).toBeInTheDocument();
    expect(screen.getByText('NHNordicSkating, VTNordicSkating')).toBeInTheDocument();
    expect(screen.getByText('The address you sign in with')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Share to 2 groups' })).toBeEnabled();
  });

  it('tells the author the email will carry the thin-ice note, until it has gone', () => {
    const lede = () => document.querySelector('[data-slot="group-share-lede"]');
    const share = { sendAfter: NOW + MIN, cancelable: true };
    for (const state of [{ share: null }, { share: { ...share, status: 'waiting' as const } }]) {
      const { unmount } = render(
        <GroupShareView
          state={{ offer: OFFER, lakes: 1, thinIce: true, ...state }}
          now={NOW}
          onShare={vi.fn()}
          onCancel={vi.fn()}
        />,
      );
      expect(lede()).toHaveTextContent(new RegExp(`${THIN_ICE_EMAIL_NOTE}$`));
      unmount();
    }
    view({ thinIce: true, share: { ...share, status: 'sent' } });
    view({ thinIce: false });
    expect(screen.queryByText(new RegExp(THIN_ICE_EMAIL_NOTE))).toBeNull();
  });

  it('with three shared today, the button waits for tomorrow', () => {
    view({ offer: { ...OFFER, left: 0 } });
    expect(screen.getByRole('button', { name: 'Share to NHNordicSkating' })).toBeDisabled();
    expect(
      screen.getByText('You’ve shared three posts today. You can share again tomorrow.'),
    ).toBeInTheDocument();
  });

  it('shows nothing to someone not allowed, with no offer, or with no group', () => {
    view({ offer: { ...OFFER, allowed: false } });
    view({ offer: null });
    view({ offer: { ...OFFER, groups: [] } });
    expect(document.querySelector('[data-slot="group-share"]')).toBeNull();
  });

  it('waiting: when it goes, the time left, and a cancel while it can still land', async () => {
    const { onCancel } = view({
      share: { status: 'waiting', sendAfter: NOW + 9 * MIN + 41_000, cancelable: true },
      offer: { ...OFFER, left: 2 },
    });
    expect(screen.getByText('Sharing to a skating group')).toBeInTheDocument();
    expect(screen.getByText(/^Goes at 12:04/)).toBeInTheDocument();
    expect(
      screen.getByText(
        'Sends your whole post, 2 lakes, in 9:41. Until then you can cancel, and any edit goes out with it.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(/^2 shares left today\. Members who tap through/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Change' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel the share' }));
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it('waiting but claimed: no cancel, and it says so; the count reads one and none', () => {
    view({
      share: { status: 'waiting', sendAfter: NOW - 1_000, cancelable: false },
      offer: { ...OFFER, left: 1 },
    });
    expect(screen.queryByRole('button', { name: 'Cancel the share' })).toBeNull();
    expect(screen.getByText('It’s on its way now, so it can’t be canceled.')).toBeInTheDocument();
    expect(screen.getByText(/in 0:00\./)).toBeInTheDocument();
  });

  it('the count left reads one share and none', () => {
    view({
      share: { status: 'waiting', sendAfter: NOW + MIN, cancelable: true },
      offer: { ...OFFER, left: 1 },
    });
    expect(screen.getByText(/^1 share left today\./)).toBeInTheDocument();
    view({ share: { status: 'waiting', sendAfter: NOW + MIN, cancelable: true }, offer: null });
    expect(screen.getByText(/^No shares left today\./)).toBeInTheDocument();
  });

  it('shared: when, where it went, the address it carried, and that edits stay on Gli', () => {
    view({
      share: {
        status: 'sent',
        sendAfter: NOW - 5 * MIN,
        sentAt: NOW - 4 * MIN,
        cancelable: false,
        groupNames: ['NHNordicSkating'],
        replyTo: 'pat.groups@example.test',
      },
    });
    expect(screen.getByText('Shared to a skating group')).toBeInTheDocument();
    expect(screen.getByText(/^Today 11:50/)).toBeInTheDocument();
    expect(
      screen.getByText(
        'Sent your whole post, 2 lakes, to the NH skating group’s email list. Replies go to your inbox, not here.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('pat.groups@example.test')).toBeInTheDocument();
    expect(
      screen.getByText('Edits you make now stay on Gli. The email that went out doesn’t change.'),
    ).toBeInTheDocument();
  });

  it('shared with its offer gone: the lists unnamed, the sending time when no sent time', () => {
    view({
      share: { status: 'sent', sendAfter: NOW - 5 * MIN, cancelable: false },
      offer: null,
    });
    expect(screen.getByText(/to the skating group’s email list\./)).toBeInTheDocument();
    expect(screen.getByText(/^Today 11:49/)).toBeInTheDocument();
    expect(screen.getByText('The address you sign in with')).toBeInTheDocument();
  });

  it('couldn’t be shared: nothing sent, the slot back — or, with no answer, it may have gone', () => {
    view({ share: { status: 'failed', sendAfter: NOW, cancelable: false } });
    expect(screen.getByText('Couldn’t be shared')).toBeInTheDocument();
    expect(
      screen.getByText(
        'This post didn’t go to the group. Nothing was sent, and it doesn’t count toward today’s three.',
      ),
    ).toBeInTheDocument();
    view({ share: { status: 'failed', sendAfter: NOW, cancelable: false, unsure: true } });
    expect(screen.getByText(/so it may not have gone out/)).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('canceled: the offer again', () => {
    view({ share: { status: 'canceled', sendAfter: NOW, cancelable: false } });
    expect(screen.getByRole('button', { name: 'Share to NHNordicSkating' })).toBeInTheDocument();
  });
});

describe('the block, wired', () => {
  it('reads the post’s share, shares it, and toasts a refusal in the server’s words', async () => {
    fakes.queries.set('groupShares:forPost', { share: null, offer: OFFER, lakes: 1 });
    const share = vi
      .fn()
      .mockRejectedValueOnce(new ConvexError('You’ve shared three posts today.'))
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ shareId: 's1', sendAfter: NOW + 10 * MIN });
    fakes.mutations.set('groupShares:share', share);
    render(<GroupShare postId="post1" />);
    const button = screen.getByRole('button', { name: 'Share to NHNordicSkating' });
    await userEvent.click(button);
    await waitFor(() =>
      expect(m.toast).toHaveBeenCalledWith({
        title: 'You’ve shared three posts today.',
        tone: 'bad',
      }),
    );
    await userEvent.click(button);
    await waitFor(() =>
      expect(m.toast).toHaveBeenLastCalledWith({
        title: 'Couldn’t share that post. Try again.',
        tone: 'bad',
      }),
    );
    await userEvent.click(button);
    await waitFor(() => expect(share).toHaveBeenCalledTimes(3));
    expect(share).toHaveBeenLastCalledWith({ postId: 'post1' });
    expect(m.toast).toHaveBeenCalledTimes(2);
    expect(fakes.calls).toContainEqual({
      name: 'groupShares:forPost',
      args: { postId: 'post1', day: expect.any(Number) },
    });
  });

  it('cancels a waiting share, and toasts when it’s too late', async () => {
    fakes.queries.set('groupShares:forPost', {
      share: { status: 'waiting', sendAfter: NOW + 5 * MIN, cancelable: true },
      offer: OFFER,
      lakes: 1,
    });
    const cancel = vi
      .fn()
      .mockRejectedValueOnce(new ConvexError('It’s already on its way.'))
      .mockResolvedValue(null);
    fakes.mutations.set('groupShares:cancel', cancel);
    render(<GroupShare postId="post1" />);
    await userEvent.click(screen.getByRole('button', { name: 'Cancel the share' }));
    await waitFor(() =>
      expect(m.toast).toHaveBeenCalledWith({ title: 'It’s already on its way.', tone: 'bad' }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Cancel the share' }));
    await waitFor(() => expect(cancel).toHaveBeenCalledTimes(2));
  });

  it('draws nothing while it loads or for someone else’s post', () => {
    render(<GroupShare postId="post1" />);
    fakes.queries.set('groupShares:forPost', null);
    render(<GroupShare postId="post1" />);
    expect(document.querySelector('[data-slot="group-share"]')).toBeNull();
  });
});
