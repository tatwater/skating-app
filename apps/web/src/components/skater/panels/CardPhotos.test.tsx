import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { convexReact } from '../testMocks';
import { panelRouter, polyfillAnimate } from './panelTestMocks';

vi.mock('convex/react', () => convexReact);
vi.mock('@tanstack/react-router', () => panelRouter);

import { type CardPhoto, CardPhotos, viewerPhotos } from './CardPhotos';

beforeAll(polyfillAnimate);

const PHOTOS = [
  { photoId: 'a', url: 'https://img/a.jpg', thumbUrl: 'https://img/a-t.jpg', caption: ' ' },
  { photoId: 'gone', url: 'https://img/gone.jpg', thumbUrl: null },
  { photoId: 'b', url: null, thumbUrl: 'https://img/b-t.jpg', caption: 'The islands' },
];

describe('a card’s photos', () => {
  it('counts only those with something to press, and falls back to the thumbnail', () => {
    expect(viewerPhotos(PHOTOS, 'Pat Lacasse')).toEqual([
      {
        id: 'a',
        thumb: 'https://img/a-t.jpg',
        src: 'https://img/a.jpg',
        caption: undefined,
        by: 'Pat Lacasse',
      },
      {
        id: 'b',
        thumb: 'https://img/b-t.jpg',
        src: 'https://img/b-t.jpg',
        caption: 'The islands',
        by: 'Pat Lacasse',
      },
    ]);
  });

  it('opens the one pressed, credited, and hands focus back to it', async () => {
    render(<CardPhotos photos={PHOTOS} by="Pat Lacasse" />);
    const thumb = screen.getByRole('button', { name: 'Open photo 2 of 2: The islands' });
    fireEvent.click(thumb);
    const dialog = await screen.findByRole('dialog', { name: 'Photo 2 of 2' });
    expect(dialog).toHaveTextContent('Photo by Pat Lacasse');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close photo' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(thumb).toHaveFocus();
  });

  it('numbers the ones on the map as their pins are, and says so in the viewer', async () => {
    const [a, gone, b] = PHOTOS as [CardPhoto, CardPhoto, CardPhoto];
    render(<CardPhotos photos={[a, gone, { ...b, pin: 1 }]} by="Pat Lacasse" />);
    const plain = screen.getByRole('button', { name: 'Open photo 1 of 2' });
    expect(plain).toHaveTextContent(/^$/);
    const thumb = screen.getByRole('button', {
      name: 'Open photo 2 of 2, number 1 on the map: The islands',
    });
    expect(thumb).toHaveTextContent(/^1$/);
    fireEvent.click(thumb);
    const dialog = await screen.findByRole('dialog', { name: 'Photo 2 of 2' });
    expect(dialog).toHaveTextContent('Photo by Pat Lacasse · Number 1 on the map');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Previous photo' }));
    await screen.findByRole('dialog', { name: 'Photo 1 of 2' });
    expect(dialog).not.toHaveTextContent('on the map');
  });

  it('draws nothing, heading and all, when there are none left to show', () => {
    render(<CardPhotos photos={[{ photoId: 'x', thumbUrl: null }]} label="Photos" />);
    expect(screen.queryByText('Photos')).toBeNull();
  });
});
