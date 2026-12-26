import { act, render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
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
});
