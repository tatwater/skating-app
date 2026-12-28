import { type Capability, canUse } from '@skating/core';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { stubJsdomAnimations } from '../body/tabs/jsdomStubs';

/** The palette with its real kit list: what the keyboard may choose while the search catches up. */

const h = vi.hoisted(() => ({
  bodies: (_query: string): unknown => undefined,
  people: (_query: string): unknown => undefined,
}));
vi.mock('convex/react', () => ({
  useQuery: (_ref: unknown, args: 'skip' | { query: string; bodiesOnly?: boolean }) => {
    if (args === 'skip') return undefined;
    return args.bodiesOnly ? h.bodies(args.query) : h.people(args.query);
  },
}));

const { ConsolePalette, placeItems } = await import('./ConsolePalette');

const can = (c: Capability) => canUse('moderator', false, c, {});
const body = (id: string, name: string) => ({
  waterBodyId: id,
  name,
  type: 'lake',
  states: ['NH'],
});

const lit = () => document.querySelector('[role="option"][data-highlighted]');

function draw() {
  const onGo = vi.fn();
  const palette = () => <ConsolePalette open onOpenChange={vi.fn()} can={can} onGo={onGo} />;
  const { rerender } = render(palette());
  const box = screen.getByRole('combobox');
  return {
    onGo,
    type: (value: string) => fireEvent.input(box, { target: { value }, inputType: 'insertText' }),
    press: (key: string) => fireEvent.keyDown(box, { key }),
    answer: () => rerender(palette()),
  };
}

beforeAll(stubJsdomAnimations);
beforeEach(() => {
  h.people = () => [];
});

describe('the console palette’s keys while the search catches up', () => {
  it('Enter and the arrows choose nothing from the last search, then Enter opens the new first row', async () => {
    h.bodies = (q) =>
      q === 'masc'
        ? [body('b1', 'Mascoma Lake'), body('b2', 'Mascuppic Lake')]
        : [body('b3', 'Lake Sunapee'), body('b4', 'Little Sunapee Lake')];
    const { onGo, type, press } = draw();
    type('masc');
    await waitFor(() => expect(lit()).toHaveTextContent('Mascoma Lake'));
    type('sunap');
    expect(lit()).toHaveTextContent('Mascoma Lake');
    press('Enter');
    press('ArrowDown');
    press('Enter');
    expect(onGo).not.toHaveBeenCalled();
    await waitFor(() => expect(lit()).toHaveTextContent('Lake Sunapee'));
    press('Enter');
    expect(onGo).toHaveBeenCalledExactlyOnceWith({ to: '/admin/body/b3' });
  });

  it('holds the people until the bodies above them are in, so a row never moves under Enter', async () => {
    let answered = false;
    h.bodies = () => (answered ? [body('b1', 'Robin Pond')] : undefined);
    h.people = () => [{ userId: 'u1', username: 'rtremblay', displayName: 'Rob Tremblay' }];
    const { onGo, type, press, answer } = draw();
    type('rob');
    await waitFor(() => expect(lit()).toHaveTextContent('Rob Tremblay'));
    press('Enter');
    expect(onGo).not.toHaveBeenCalled();
    answered = true;
    answer();
    await waitFor(() => expect(lit()).toHaveTextContent('Robin Pond'));
    press('Enter');
    expect(onGo).toHaveBeenCalledExactlyOnceWith({ to: '/admin/body/b1' });
  });

  it('the mouse over the last results lights nothing in the new ones', async () => {
    let answered = false;
    h.bodies = (q) =>
      q === 'masc'
        ? [body('b1', 'Mascoma Lake'), body('b2', 'Mascuppic Lake')]
        : answered
          ? [body('b3', 'Mascot Pond'), body('b4', 'Mascot Lake')]
          : [body('b1', 'Mascoma Lake'), body('b2', 'Mascuppic Lake')];
    const { onGo, type, press, answer } = draw();
    const over = (name: RegExp) => {
      const row = screen.getByRole('option', { name });
      fireEvent.pointerEnter(row, { pointerType: 'mouse' });
      fireEvent.mouseMove(row);
    };
    type('masc');
    await waitFor(() => expect(lit()).toHaveTextContent('Mascoma Lake'));
    over(/Mascuppic/);
    await waitFor(() => expect(lit()).toHaveTextContent('Mascuppic Lake'));
    type('mascot');
    await waitFor(() => expect(lit()).toHaveTextContent('Mascoma Lake'));
    over(/Mascuppic/);
    answered = true;
    answer();
    await waitFor(() => expect(lit()).toHaveTextContent('Mascot Pond'));
    press('Enter');
    expect(onGo).toHaveBeenCalledExactlyOnceWith({ to: '/admin/body/b3' });
  });

  it('Enter opens a page of the console at once: those are matched as they’re typed', async () => {
    h.bodies = () => [body('b1', 'Standing Pond')];
    const { onGo, type, press } = draw();
    type('stan');
    await waitFor(() => expect(screen.getByText('Standing Pond')).toBeInTheDocument());
    // The bodies up are for 'stan' and the pages for 'standing'.
    type('standing');
    press('Enter');
    expect(onGo).toHaveBeenCalledExactlyOnceWith({
      to: expect.stringMatching(/standing/),
    });
  });

  it('the arrows still move among the pages, and stop short of a row that isn’t an answer yet', async () => {
    h.bodies = () => [body('b1', 'Standing Pond')];
    h.people = () => undefined;
    const { onGo, type, press } = draw();
    type('stan');
    await waitFor(() => expect(screen.getByText('Standing Pond')).toBeInTheDocument());
    // The pages are for 'in' at once; the body under them is still for 'stan'.
    type('in');
    const pages = placeItems('in', can);
    expect(pages.length).toBeGreaterThan(1);
    const last = pages.at(-1);
    for (const _ of pages) press('ArrowDown');
    expect(lit()).toHaveTextContent(last?.label ?? '');
    press('ArrowUp');
    expect(lit()).toHaveTextContent(pages.at(-2)?.label ?? '');
    press('ArrowDown');
    press('Enter');
    expect(onGo).toHaveBeenCalledExactlyOnceWith({ to: last?.id });
  });

  it('Enter opens a body once the bodies are in, whether or not the people below are', async () => {
    h.bodies = () => [body('b1', 'Mascoma Lake')];
    h.people = () => undefined;
    const { onGo, type, press } = draw();
    type('masc');
    await waitFor(() => expect(lit()).toHaveTextContent('Mascoma Lake'));
    press('Enter');
    expect(onGo).toHaveBeenCalledExactlyOnceWith({ to: '/admin/body/b1' });
  });

  it('a press on a row from the last search still opens it', async () => {
    h.bodies = () => [body('b1', 'Mascoma Lake')];
    const { onGo, type } = draw();
    type('masc');
    const row = await screen.findByRole('option', { name: /Mascoma Lake/ });
    type('masco');
    act(() => void fireEvent.click(row));
    expect(onGo).toHaveBeenCalledExactlyOnceWith({ to: '/admin/body/b1' });
  });
});
