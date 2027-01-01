import type { PostCardData } from '@skating/core';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { panelRouter, polyfillAnimate, resetPanelFakes } from '../panels/panelTestMocks';
import { convexReact, fakes, resetFakes } from '../testMocks';

vi.mock('convex/react', () => convexReact);
vi.mock('@tanstack/react-router', () => panelRouter);
vi.mock('@clerk/tanstack-react-start', () => ({ useAuth: () => fakes.auth }));

import { flagPhoto } from '../panels/FlagDialog';
import { PostPhotoHost, PostThumbs } from './PostPhotos';

const thumb = (n: number) => `https://img/${n}-t.jpg`;
const full = (n: number, caption?: string) => ({
  photoId: `p${n}`,
  thumbUrl: thumb(n),
  url: `https://img/${n}.jpg`,
  ...(caption ? { caption } : {}),
});

function post(reports: Array<{ id: string; body: string; thumbs: number[] }>): PostCardData {
  return {
    postId: 'post1',
    author: { username: 'kdonovan', displayName: 'Kate Donovan' },
    reports: reports.map((r) => ({
      reportId: r.id,
      bodyName: r.body,
      photoThumbUrls: r.thumbs.map(thumb),
    })),
  } as never;
}
const ONE = post([{ id: 'r1', body: 'Mascoma Lake', thumbs: [1, 2, 3] }]);

const answers = (byReport: Record<string, unknown>) =>
  fakes.queries.set('photos:getUrls', (args: { reportId: string }) => byReport[args.reportId]);
const asked = () => fakes.calls.filter((c) => c.name === 'photos:getUrls').map((c) => c.args);
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const viewer = () => screen.findByRole('dialog');
const shown = async () =>
  [...(await viewer()).querySelectorAll('[data-current] img')].map((i) => i.getAttribute('src'));

beforeAll(polyfillAnimate);
beforeEach(() => {
  resetFakes();
  resetPanelFakes();
});

describe('a post’s photos', () => {
  it('asks for the full photos only once one is opened, and shows that one', async () => {
    answers({ r1: [full(1), full(2, 'The islands'), full(3)] });
    render(
      <PostPhotoHost flag={flagPhoto}>
        <PostThumbs post={ONE} />
      </PostPhotoHost>,
    );
    expect(asked()).toEqual([]);
    press('Open photo 2 of 3');
    expect(await viewer()).toHaveAccessibleName('Photo 2 of 3');
    expect(asked()).toContainEqual({ reportId: 'r1' });
    expect(await shown()).toContain('https://img/2.jpg');
    const dialog = within(await viewer());
    expect(dialog.getByText('The islands')).toBeInTheDocument();
    expect(dialog.getByText('Kate Donovan').parentElement).toHaveTextContent(
      'Photo by Kate Donovan',
    );
    // One post over one lake: the card says which, so the photo doesn't.
    expect(dialog.queryByText(/Mascoma Lake/)).toBeNull();

    fireEvent.click(dialog.getByRole('button', { name: 'Next photo' }));
    expect(await viewer()).toHaveAccessibleName('Photo 3 of 3');
    fireEvent.click(dialog.getByRole('button', { name: 'Close photo' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // Not left to the browser: Safari never focused the thumbnail that was pressed.
    expect(screen.getByRole('button', { name: 'Open photo 2 of 3' })).toHaveFocus();
    expect(fakes.unstableQueries).toBe(0);
  });

  it('can be flagged one at a time, unless it’s their own post', async () => {
    answers({ r1: [full(1), full(2), full(3)] });
    fakes.queries.set('profiles:current', { username: 'someone' });
    fakes.queries.set('contentFlags:mine', []);
    const open = () => {
      const view = render(
        <PostPhotoHost flag={flagPhoto}>
          <PostThumbs post={ONE} />
        </PostPhotoHost>,
      );
      press('Open photo 2 of 3');
      return view;
    };
    const theirs = open();
    fireEvent.click(within(await viewer()).getByRole('button', { name: 'Flag this photo' }));
    const box = within(await screen.findByRole('dialog', { name: 'Flag this photo' }));
    fireEvent.click(box.getByRole('radio', { name: 'Not their photo' }));
    fireEvent.click(box.getByRole('button', { name: 'Send' }));
    await waitFor(() =>
      expect(fakes.mutations.get('contentFlags:flag')).toHaveBeenCalledWith({
        targetType: 'photo',
        targetId: 'p2',
        reason: 'not_their_photo',
      }),
    );
    theirs.unmount();

    fakes.queries.set('profiles:current', { username: 'kdonovan' });
    open();
    expect(within(await viewer()).queryByRole('button', { name: /Flag/ })).toBeNull();
  });

  it('can’t be flagged by somebody leaving on a post with no name, which could be theirs', async () => {
    answers({ r1: [full(1), full(2), full(3)] });
    fakes.queries.set('profiles:current', { username: 'kdonovan', deletionRequestedAt: 1 });
    const nameless = { ...ONE, author: { ...ONE.author, username: '', deleted: true as const } };
    render(
      <PostPhotoHost flag={flagPhoto}>
        <PostThumbs post={nameless} />
      </PostPhotoHost>,
    );
    press('Open photo 2 of 3');
    expect(within(await viewer()).queryByRole('button', { name: /Flag/ })).toBeNull();
  });

  it('stays on the photo it closed on while it fades, though its post has been let go', async () => {
    answers({ r1: [full(1), full(2, 'The islands'), full(3)] });
    render(
      <PostPhotoHost flag={flagPhoto}>
        <PostThumbs post={ONE} />
      </PostPhotoHost>,
    );
    press('Open photo 2 of 3');
    const dialog = await viewer();
    // jsdom animates nothing: this fade goes on until it's told to finish.
    let finish = () => {};
    const finished = new Promise<void>((done) => {
      finish = done;
    });
    dialog.getAnimations = () => [{ finished, pending: false, playState: 'running' } as never];
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close photo' }));
    expect(dialog).toHaveAttribute('data-closed');
    expect(await shown()).toContain('https://img/2.jpg');
    expect(within(dialog).getByText('The islands')).toBeInTheDocument();
    finish();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('leaves out one taken down since, and still opens the one that was pressed', async () => {
    answers({ r1: [full(2), full(3)] });
    render(
      <PostPhotoHost flag={flagPhoto}>
        <PostThumbs post={ONE} />
      </PostPhotoHost>,
    );
    press('Open photo 2 of 3');
    expect(await viewer()).toHaveAccessibleName('Photo 1 of 2');
    expect(await shown()).toContain('https://img/2.jpg');
  });

  it('goes to the nearest when the one pressed is the one taken down', async () => {
    answers({ r1: [full(1), full(2)] });
    render(
      <PostPhotoHost flag={flagPhoto}>
        <PostThumbs post={ONE} />
      </PostPhotoHost>,
    );
    press('Open photo 3 of 3');
    expect(await viewer()).toHaveAccessibleName('Photo 2 of 2');
    expect(await shown()).not.toContain(thumb(3));
  });

  it('opens nothing when every one has been taken down', () => {
    answers({ r1: [] });
    render(
      <PostPhotoHost flag={flagPhoto}>
        <PostThumbs post={ONE} />
      </PostPhotoHost>,
    );
    press('Open photo 1 of 3');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps the thumbnail of a report whose read failed, and names the lake over several', async () => {
    answers({ r1: new Error('no'), r2: [full(2)] });
    render(
      <PostPhotoHost flag={flagPhoto}>
        <PostThumbs
          post={post([
            { id: 'r1', body: 'Mascoma Lake', thumbs: [1] },
            { id: 'r2', body: 'Crystal Lake', thumbs: [2] },
          ])}
        />
      </PostPhotoHost>,
    );
    press('Open photo 1 of 2');
    const dialog = within(await viewer());
    expect(await shown()).toContain(thumb(1));
    expect(dialog.getByText(/Mascoma Lake/)).toBeInTheDocument();
    fireEvent.click(dialog.getByRole('button', { name: 'Next photo' }));
    expect(dialog.getByText(/Crystal Lake/)).toBeInTheDocument();
  });

  it('only draws them where no page holds a viewer', () => {
    const { container } = render(<PostThumbs post={ONE} />);
    expect(container.querySelectorAll('img')).toHaveLength(3);
    expect(screen.queryByRole('button')).toBeNull();
  });
});
