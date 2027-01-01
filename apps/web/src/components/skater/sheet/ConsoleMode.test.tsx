import { act, render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ConsoleModeProvider, useConsoleMode } from './ConsoleMode';

let ctx: ReturnType<typeof useConsoleMode>;
function Probe() {
  ctx = useConsoleMode();
  return null;
}
const at = (instrument: boolean) => (
  <ConsoleModeProvider instrument={instrument}>
    <Probe />
  </ConsoleModeProvider>
);

describe('ConsoleModeProvider', () => {
  // A phone turned on its side can cross the two layouts with a question still open.
  it.each([true, false])('a mode goes with the map it was armed for (beside: %s)', (beside) => {
    const { rerender } = render(at(beside));
    act(() => ctx.setMode({ kind: 'look', hazardId: 'h1', label: 'Pressure ridge' }));
    expect(ctx.mode?.kind).toBe('look');
    rerender(at(!beside));
    expect(ctx.mode).toBeNull();
    // Dropped, not hidden: turning back doesn't reopen it.
    rerender(at(beside));
    expect(ctx.mode).toBeNull();
  });

  it('showing a hazard closes the question the map was up for, whose own going leaves it be', () => {
    render(at(true));
    const onExit = vi.fn(() => ctx.disarm('where'));
    act(() =>
      ctx.setMode({
        kind: 'where',
        label: 'Open',
        question: 'Where was it?',
        where: undefined,
        onChange: () => {},
        onExit,
      }),
    );
    act(() => ctx.look('h1', 'Pressure ridge'));
    expect(onExit).toHaveBeenCalledOnce();
    expect(ctx.mode).toEqual({ kind: 'look', hazardId: 'h1', label: 'Pressure ridge' });
    // The question's block takes its mode down as it closes, by when the map is showing something else.
    act(() => ctx.disarm('where'));
    expect(ctx.mode?.kind).toBe('look');
    act(() => ctx.disarm('look'));
    expect(ctx.mode).toBeNull();
  });
});
