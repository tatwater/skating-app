import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const pointer = vi.hoisted(() => ({ coarse: false }));
vi.mock('@/lib/useCoarsePointer', () => ({ useCoarsePointer: () => pointer.coarse }));

import { MapStopped } from '@/lib/noGraphics';
import { MapBoundary } from './MapBoundary';

beforeEach(() => {
  pointer.coarse = false;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const noGraphics = () => Object.assign(new Error('no'), { name: 'GPUInitializationError' });
const onRetry = vi.fn();
const show = (error: Error) => {
  const Throws = (): never => {
    throw error;
  };
  render(
    <MapBoundary without="You can still post." onRetry={onRetry}>
      <Throws />
    </MapBoundary>,
  );
  return screen.getByRole('status');
};

describe('MapBoundary', () => {
  it('with no graphics to draw with, says how to get them back', () => {
    const note = show(noGraphics());
    expect(note).toHaveTextContent('You can still post.');
    expect(note).toHaveTextContent(/opening it again/);
    expect(note).toHaveTextContent(/hardware acceleration/);
  });

  it('names no setting on a phone, whose browser has none', () => {
    pointer.coarse = true;
    const note = show(noGraphics());
    expect(note).toHaveTextContent(/opening it again/);
    expect(note).not.toHaveTextContent(/acceleration/);
  });

  it('says a map that was up has stopped, and to try again first', () => {
    const note = show(new MapStopped('lost'));
    expect(note).toHaveTextContent('The map stopped. You can still post.');
    expect(note).toHaveTextContent(/If trying again doesn’t bring it back.*opening it again/);
    // The browser was drawing a moment ago, so there's no setting to turn on.
    expect(note).not.toHaveTextContent(/couldn’t start|acceleration/);
  });

  it('blames the graphics for nothing else', () => {
    const note = show(new Error('Failed to fetch dynamically imported module'));
    expect(note).toHaveTextContent('You can still post.');
    expect(note).not.toHaveTextContent(/opening it again/);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledOnce();
  });
});
