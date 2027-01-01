import type { LatLng, OfferedFrom } from '@skating/core';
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
  from?: OfferedFrom;
  resettle?: string;
  onChoose?: (id: string | undefined) => void;
}) => (
  <ConsoleModeProvider instrument={false}>
    <PinChoices
      what="launch"
      pins={pins(over.n)}
      body={null}
      by={over.near && { near: over.near, from: over.from ?? { is: 'bay', name: 'North Bay' } }}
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

it('says what they start with where there’s an order to them, and not over what a search finds', () => {
  const NORTH = 'Starts with the ones nearest North Bay';
  const near = { lat: 43.2, lng: -72 };
  const { rerender, unmount } = render(choices({ n: 20, near }));
  expect(names()[0]).toBe('Launch 19');
  expect(screen.getByText(NORTH)).toBeInTheDocument();
  // They stay where they are when a launch is chosen, so they still start with the bay's.
  const launch = { near: { lat: 43, lng: -72 }, from: { is: 'launch', name: 'Launch 0' } } as const;
  rerender(choices({ n: 20, ...launch, resettle: 'launch' }));
  expect(names()[0]).toBe('Launch 19');
  expect(screen.getByText(NORTH)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /^More/ }));
  expect(screen.getByText(NORTH)).toBeInTheDocument();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Launch 3' } });
  expect(screen.queryByText(NORTH)).toBeNull();
  unmount();
  // Settled with the launch already chosen, they're in order of it.
  render(choices({ n: 20, ...launch }));
  expect(screen.getByText('Starts with the ones nearest Launch 0')).toBeInTheDocument();
});

it('says nothing of an order that isn’t theirs', () => {
  const said = () => screen.queryByText(/^Starts with/);
  const near = { lat: 43.2, lng: -72 };
  // One is in no order, and neither are those with nowhere to go by.
  const one = render(choices({ n: 1, near }));
  expect(said()).toBeNull();
  one.unmount();
  render(choices({ n: 20 }));
  expect(said()).toBeNull();
});

it('says it was the spot they had before once that’s taken back', () => {
  const near = { lat: 43.2, lng: -72 };
  const { rerender } = render(choices({ n: 20, near, from: { is: 'spot' } }));
  expect(screen.getByText('Starts with the ones nearest the spot you marked')).toBeInTheDocument();
  rerender(choices({ n: 20, resettle: 'none' }));
  expect(
    screen.getByText('Starts with the ones nearest the spot you had before'),
  ).toBeInTheDocument();
});

it('a bay that comes in after them doesn’t say they start with its own', () => {
  const near = { lat: 43.2, lng: -72 };
  const { rerender, unmount } = render(choices({ n: 20 }));
  rerender(choices({ n: 20, near, resettle: 'bay' }));
  expect(screen.queryByText(/^Starts with/)).toBeNull();
  unmount();
  // With none of them there yet, it's first.
  const empty = render(choices({ n: 0 }));
  empty.rerender(choices({ n: 20, near, resettle: 'bay' }));
  expect(screen.getByText('Starts with the ones nearest North Bay')).toBeInTheDocument();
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
