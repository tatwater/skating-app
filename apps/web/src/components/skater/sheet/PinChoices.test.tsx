import type { LatLng } from '@skating/core';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { ConsoleModeProvider } from './ConsoleMode';
import { PinChoices } from './PinChoices';

const pins = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    id: `p${i}`,
    coord: { lat: 43 + i / 100, lng: -72 },
    name: `Launch ${i}`,
    kind: 'putIn' as const,
  }));

const choices = (over: {
  n: number;
  chosenId?: string;
  near?: LatLng;
  resettle?: string;
  onChoose?: (id: string | undefined) => void;
}) => (
  <ConsoleModeProvider instrument={false}>
    <PinChoices
      what="launch"
      pins={pins(over.n)}
      body={null}
      near={over.near}
      {...(over.resettle !== undefined ? { resettle: over.resettle } : {})}
      chosenId={over.chosenId}
      onChoose={over.onChoose ?? (() => {})}
      pointable={false}
    />
  </ConsoleModeProvider>
);
const names = () => screen.getAllByRole('button', { name: /^Launch/ }).map((b) => b.textContent);

it('one that’s only there because it’s chosen isn’t counted among the rest', () => {
  const { rerender } = render(choices({ n: 7, chosenId: 'p6' }));
  expect(names()).toHaveLength(7);
  expect(screen.queryByRole('button', { name: /^More/ })).toBeNull();
  // What was there stays, and the one that's chosen comes in after it.
  rerender(choices({ n: 9, chosenId: 'p8' }));
  expect(names()).toHaveLength(8);
  expect(screen.getByRole('button', { name: 'More launches · 1' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /^More/ }));
  expect(names()).toHaveLength(9);
});

it('moves none of them when what’s near changes: a bay that comes in late brings its own in after', () => {
  const far = { lat: 43.2, lng: -72 };
  const { rerender } = render(choices({ n: 20 }));
  const before = names();
  rerender(choices({ n: 20, near: far }));
  expect(names()).toEqual(before);
  rerender(choices({ n: 20, near: far, resettle: 'bay' }));
  expect(names().slice(0, before.length)).toEqual(before);
  expect(names().slice(before.length)[0]).toBe('Launch 19');
});

it('keeps one from further down where it is when it’s taken back', () => {
  const { rerender } = render(choices({ n: 20, chosenId: 'p15' }));
  const before = names();
  fireEvent.click(screen.getByRole('button', { name: 'Launch 15' }));
  rerender(choices({ n: 20 }));
  expect(names()).toEqual(before);
});

it('one chosen from a search leaves the ones there were before it', () => {
  const { rerender } = render(choices({ n: 40 }));
  fireEvent.click(screen.getByRole('button', { name: /^More/ }));
  const before = names();
  const look = (value: string) =>
    fireEvent.change(screen.getByRole('searchbox'), { target: { value } });
  look('Launch 33');
  expect(names()).toEqual(['Launch 33']);
  fireEvent.click(screen.getByRole('button', { name: 'Launch 33' }));
  rerender(choices({ n: 40, chosenId: 'p33' }));
  expect(names()).toEqual(['Launch 33']);
  look('');
  expect(names()).toEqual([...before, 'Launch 33']);
  // And one that changes what's likely while there are words in the box.
  look('Launch 2');
  rerender(choices({ n: 40, chosenId: 'p33', resettle: 'bay' }));
  look('');
  expect(names().slice(0, before.length)).toEqual(before);
});

it('More in a search is more of what it found', () => {
  render(choices({ n: 40 }));
  fireEvent.click(screen.getByRole('button', { name: /^More/ }));
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Launch' } });
  expect(names()).toHaveLength(18);
  fireEvent.click(screen.getByRole('button', { name: /^More/ }));
  expect(names()).toHaveLength(30);
});

it('opens the search to be typed in, and a second press on More picks none of what’s there now', () => {
  const chosen: unknown[] = [];
  render(choices({ n: 40, onChoose: (id) => chosen.push(id) }));
  const at = { clientX: 40, clientY: 300, detail: 1 };
  fireEvent.click(screen.getByRole('button', { name: /^More/ }), at);
  expect(screen.getByRole('searchbox')).toHaveFocus();
  expect(names()).toHaveLength(18);
  fireEvent.click(screen.getByRole('button', { name: 'Launch 9' }), at);
  expect(chosen).toEqual([]);
  // Somewhere else on the screen is meant.
  fireEvent.click(screen.getByRole('button', { name: 'Launch 9' }), { ...at, clientY: 400 });
  expect(chosen).toEqual(['p9']);
});
