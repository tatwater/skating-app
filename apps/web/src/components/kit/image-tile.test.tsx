import { fireEvent, render, screen } from '@testing-library/react';
import { expect, test, vi } from 'vitest';

import { ImageTile } from './image-tile';

const base = {
  frame: { width: 128, height: 96 },
  box: { width: 72, height: 96 },
  name: <bdi>IMG_2041.jpg</bdi>,
  facts: 'JPEG · 3.0 MB',
};

test('at rest: the shape alone, hidden from a reader, in its own box; no image', () => {
  const { container } = render(<ImageTile {...base} state="rest" />);
  const shape = container.querySelector<HTMLElement>('[data-slot="image-tile-shape"]');
  expect(shape).toHaveAttribute('aria-hidden', 'true');
  expect(shape?.style.width).toBe('72px');
  expect(shape?.style.height).toBe('96px');
  expect(container.querySelector('img')).toBeNull();
  expect(container.querySelector('[data-slot="image-tile"]')).toHaveAttribute('data-state', 'rest');
  // No note at rest, even if one is given; no actions row when none are.
  expect(container.querySelector('[data-slot="image-tile-note"]')).toBeNull();
  expect(container.querySelector('[data-slot="image-tile-actions"]')).toBeNull();
});

test('loading: busy, and named for a reader when the caller names it', () => {
  const { container, rerender } = render(
    <ImageTile {...base} state="loading" loadingLabel="Loading the image" />,
  );
  expect(screen.getByRole('img', { name: 'Loading the image' })).toHaveAttribute(
    'aria-busy',
    'true',
  );
  rerender(<ImageTile {...base} state="loading" />);
  expect(container.querySelector('[data-slot="image-tile-frame"]')).not.toHaveAttribute('role');
});

test('shown: the image in the box, a button that opens it; shown without an address, the shape', () => {
  const onOpen = vi.fn();
  const { container, rerender } = render(
    <ImageTile
      {...base}
      state="shown"
      src="blob:x"
      alt="Emailed image 1 of 2"
      openLabel="Open image 1 larger"
      onOpen={onOpen}
    />,
  );
  const open = screen.getByRole('button', { name: 'Open image 1 larger' });
  expect(open.style.width).toBe('72px');
  expect(open).toHaveClass('ph-no-capture');
  expect(screen.getByRole('img', { name: 'Emailed image 1 of 2' })).toHaveAttribute(
    'src',
    'blob:x',
  );
  fireEvent.click(open);
  expect(onOpen).toHaveBeenCalledTimes(1);
  rerender(<ImageTile {...base} state="shown" />);
  expect(container.querySelector('img')).toBeNull();
  expect(container.querySelector('[data-slot="image-tile-shape"]')).not.toBeNull();
});

test('can’t be shown: its note; the name out of analytics, never capitals', () => {
  const { container } = render(
    <ImageTile
      {...base}
      state="cant"
      note="Download it to open it."
      actions={<button type="button">Download</button>}
    />,
  );
  expect(container.querySelector('[data-slot="image-tile-note"]')).toHaveTextContent(
    'Download it to open it.',
  );
  const name = container.querySelector('[data-slot="image-tile-name"]');
  expect(name).toHaveClass('ph-no-capture');
  expect(name).toHaveClass('normal-case');
  expect(screen.getByRole('button', { name: 'Download' })).toBeInTheDocument();
});
