import { act, render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type ConsoleMode,
  ConsoleModeProvider,
  useConsoleMode,
  useMapQuestion,
} from './ConsoleMode';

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

  const where = (label: string, onExit = vi.fn()): ConsoleMode => ({
    kind: 'where',
    label,
    question: `Where was the ${label}?`,
    where: undefined,
    onChange: () => {},
    onExit,
  });
  /** What the map is asking, by the card's name. */
  const asks = () => (ctx.mode?.kind === 'where' ? ctx.mode.label : (ctx.mode?.kind ?? null));
  /** Two questions of the sheet, each open or not, as their sections draw them. */
  let take: Record<string, () => void> = {};
  let elsewhere: Record<string, boolean> = {};
  function Question({ mode }: { mode: ConsoleMode & { kind: 'where' } }) {
    const held = useMapQuestion(mode);
    take[mode.label] = held.take;
    elsewhere[mode.label] = held.elsewhere;
    return null;
  }
  const both = (...open: ConsoleMode[]) => (
    <ConsoleModeProvider>
      <Probe />
      {open.map((mode) =>
        mode.kind === 'where' ? <Question key={mode.label} mode={mode} /> : null,
      )}
    </ConsoleModeProvider>
  );
  beforeEach(() => {
    take = {};
    elsewhere = {};
  });

  it('showing a hazard closes the question the map was up for, whose own going leaves it be', () => {
    const onExit = vi.fn();
    const { rerender } = render(both(where('ice', onExit)));
    act(() => ctx.look('h1', 'Pressure ridge'));
    expect(onExit).toHaveBeenCalledOnce();
    expect(ctx.mode).toEqual({ kind: 'look', hazardId: 'h1', label: 'Pressure ridge' });
    rerender(both());
    expect(ctx.mode?.kind).toBe('look');
    act(() => ctx.exit());
    expect(ctx.mode).toBeNull();
  });

  it('has the map with the question opened last, and with the other again once that one closes', () => {
    const [ice, spot] = [where('ice'), where('spot')];
    const { rerender } = render(both(ice));
    expect(asks()).toBe('ice');
    rerender(both(ice, spot));
    expect(asks()).toBe('spot');
    expect(elsewhere).toEqual({ ice: true, spot: false });
    rerender(both(ice));
    expect(asks()).toBe('ice');
    rerender(both());
    expect(asks()).toBeNull();
  });

  it('comes to the one being answered, and stays there while the other is only asked another way', () => {
    const [ice, spot] = [where('ice'), where('spot')];
    const { rerender } = render(both(ice, spot));
    act(() => take.ice?.());
    expect(asks()).toBe('ice');
    rerender(both(ice, { ...spot }));
    expect(asks()).toBe('ice');
    rerender(both(ice));
    expect(asks()).toBe('ice');
  });

  it('closes the one it’s asking from the map, and goes on to the other', () => {
    const [ice, spot] = [where('ice'), where('spot')];
    render(both(ice, spot));
    act(() => ctx.exit());
    expect(spot.onExit).toHaveBeenCalledOnce();
    expect(ice.onExit).not.toHaveBeenCalled();
    expect(asks()).toBe('ice');
  });

  it('gives the map back to an open question once a photo has been placed on it', () => {
    render(both(where('ice')));
    act(() => ctx.setMode({ kind: 'place', photoId: 'p', reportId: 'r', onPlace: () => {} }));
    expect(asks()).toBe('place');
    expect(elsewhere.ice).toBe(true);
    act(() => ctx.setMode(null));
    expect(asks()).toBe('ice');
  });
});
