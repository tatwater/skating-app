import { act, fireEvent, render, screen } from '@testing-library/react';
import { type ReactNode, Suspense } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { ReadBoundary } from '@/components/kit/read-boundary';
import { lazyAgain } from './lazyAgain';

afterEach(() => vi.restoreAllMocks());

const host = (Part: ReturnType<typeof lazyAgain<{ name: string }>>): ReactNode => (
  <ReadBoundary
    resetKey="part"
    onRetry={Part.refetch}
    fallback={(retry) => (
      <button type="button" onClick={retry}>
        Try again
      </button>
    )}
  >
    <Suspense fallback={null}>
      <Part name="the map" />
    </Suspense>
  </ReadBoundary>
);

it('asks again for a part whose fetch failed, each time it is tried', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const load = vi
    .fn()
    .mockRejectedValueOnce(new Error('Failed to fetch dynamically imported module'))
    .mockRejectedValueOnce(new Error('Failed to fetch dynamically imported module'))
    .mockResolvedValue({ default: ({ name }: { name: string }) => <p>{name}</p> });
  render(host(lazyAgain<{ name: string }>(load)));
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
  // Let the second fetch fail before looking for the button it brings back.
  await act(async () => {});
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('the map')).toBeInTheDocument();
  expect(load).toHaveBeenCalledTimes(3);
});

it('never fetches one that arrived again', async () => {
  const load = vi.fn().mockResolvedValue({ default: () => <p>here</p> });
  const Part = lazyAgain<{ name: string }>(load);
  render(host(Part));
  expect(await screen.findByText('here')).toBeInTheDocument();
  Part.refetch();
  render(host(Part));
  expect(await screen.findAllByText('here')).toHaveLength(2);
  expect(load).toHaveBeenCalledTimes(1);
});
