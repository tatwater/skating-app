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

const choices = (over: { n: number; chosenId?: string; near?: LatLng; resettle?: string }) => (
  <ConsoleModeProvider instrument={false}>
    <PinChoices
      what="launch"
      pins={pins(over.n)}
      body={null}
      near={over.near}
      {...(over.resettle !== undefined ? { resettle: over.resettle } : {})}
      chosenId={over.chosenId}
      onChoose={() => {}}
      pointable={false}
    />
  </ConsoleModeProvider>
);
const names = () => screen.getAllByRole('button', { name: /^Launch/ }).map((b) => b.textContent);

it('one that’s only there because it’s chosen isn’t counted among the rest', () => {
  const { rerender } = render(choices({ n: 7, chosenId: 'p6' }));
  expect(names()).toHaveLength(7);
  expect(screen.queryByRole('button', { name: /^More/ })).toBeNull();
  rerender(choices({ n: 9, chosenId: 'p8' }));
  expect(screen.getByRole('button', { name: 'More launches · 2' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /^More/ }));
  expect(names()).toHaveLength(9);
});

it('keeps its order when only what’s near changes, and takes a bay that comes in late', () => {
  const far = { lat: 43.2, lng: -72 };
  const { rerender } = render(choices({ n: 20 }));
  const before = names();
  rerender(choices({ n: 20, near: far }));
  expect(names()).toEqual(before);
  rerender(choices({ n: 20, near: far, resettle: 'bay' }));
  expect(names()[0]).toBe('Launch 19');
});
