import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { MiddleList } from './middle-list';

/**
 * The middle list's cursor isn't the focused element (focus stays on the list), so each keyboard
 * move scrolls the cursor's row into view — at its nearest edge, at once, never smoothly.
 */

const ITEMS = ['Alder cove', 'Birch point', 'Cedar bay', 'Dogwood inlet'].map((title, i) => ({
  id: `a${i}`,
  title,
}));

beforeAll(() => {
  // Base UI's scroll area asks for the viewport's animations on a timer; jsdom has none.
  if (!('getAnimations' in Element.prototype)) {
    Object.defineProperty(Element.prototype, 'getAnimations', {
      configurable: true,
      value: () => [],
    });
  }
  if (!('fonts' in document)) {
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { ready: Promise.resolve() },
    });
  }
});

afterEach(() => {
  delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
});

function setup() {
  const scrolled: { row: string | null; options: unknown }[] = [];
  Object.defineProperty(Element.prototype, 'scrollIntoView', {
    configurable: true,
    value(this: Element, options?: boolean | ScrollIntoViewOptions) {
      scrolled.push({ row: this.textContent, options });
    },
  });
  render(
    <MiddleList label="Open asks" emptyLabel="Nothing open" items={ITEMS} onOpen={() => {}} />,
  );
  const list = screen.getByRole('listbox', { name: 'Open asks' });
  fireEvent.focus(list);
  return { list, scrolled };
}

describe('MiddleList — the cursor in view', () => {
  it.each([
    ['ArrowDown', ['ArrowDown'], 'Birch point'],
    ['End', ['End'], 'Dogwood inlet'],
    ['Home', ['End', 'Home'], 'Alder cove'],
    ['type-ahead', ['c'], 'Cedar bay'],
  ])('%s reveals the cursor’s row at its nearest edge, never smoothly', (_n, keys, row) => {
    const { list, scrolled } = setup();
    for (const key of keys) fireEvent.keyDown(list, { key });
    expect(scrolled.at(-1)?.row).toContain(row);
    expect(scrolled.at(-1)?.options).toEqual({ block: 'nearest' });
  });
});

describe('MiddleList — sections', () => {
  const SECTIONS = [
    // Ids with a space: a row's description is one IDREF all the same.
    { id: 'north shore', label: 'North shore', items: ITEMS.slice(0, 2) },
    { id: 'empty', label: 'Nothing here', items: [] },
    { id: 'south shore', label: 'South shore', items: ITEMS.slice(2) },
  ];
  const mount = () => {
    render(
      <MiddleList label="Shores" emptyLabel="Nothing open" sections={SECTIONS} onOpen={() => {}} />,
    );
    return screen.getByRole('listbox', { name: 'Shores' });
  };
  const active = (list: HTMLElement) =>
    document.getElementById(list.getAttribute('aria-activedescendant') ?? '');

  it('is one listbox, its rows under their headings, an empty section drawn not at all', () => {
    Object.defineProperty(Element.prototype, 'scrollIntoView', {
      configurable: true,
      value() {},
    });
    const list = mount();
    expect(screen.getAllByRole('listbox')).toHaveLength(1);
    const heads = [...list.querySelectorAll('[data-slot="middle-list-section-label"]')];
    expect(heads.map((h) => h.textContent)).toEqual(['North shore', 'South shore']);
    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(4);
    expect(options.map((o) => o.getAttribute('aria-posinset'))).toEqual(['1', '2', '3', '4']);
    // Each row is described by its section's heading.
    const desc = (o: Element) =>
      document.getElementById(o.getAttribute('aria-describedby') ?? '')?.textContent;
    expect(options.map(desc)).toEqual(['North shore', 'North shore', 'South shore', 'South shore']);
    expect(options.every((o) => !/\s/.test(o.getAttribute('aria-describedby') ?? ' '))).toBe(true);
    // The descriptions sit outside the rows' scroller, so a virtualized list scrolling a heading
    // out of view never takes a row's description with it.
    for (const o of options) {
      const d = document.getElementById(o.getAttribute('aria-describedby') ?? '');
      expect(d?.closest('[data-slot="middle-list-section-names"]')).not.toBeNull();
    }
    // One end tab, after the last section.
    expect(list.querySelectorAll('[data-slot="list-end"]')).toHaveLength(1);
    expect(list).toHaveTextContent('All 4');
  });

  it('↓ crosses from one section into the next; type-ahead searches every section', () => {
    Object.defineProperty(Element.prototype, 'scrollIntoView', {
      configurable: true,
      value() {},
    });
    const list = mount();
    fireEvent.focus(list);
    expect(active(list)).toHaveTextContent('Alder cove');
    fireEvent.keyDown(list, { key: 'ArrowDown' });
    fireEvent.keyDown(list, { key: 'ArrowDown' });
    expect(active(list)).toHaveTextContent('Cedar bay');
    fireEvent.keyDown(list, { key: 'ArrowUp' });
    expect(active(list)).toHaveTextContent('Birch point');
    fireEvent.keyDown(list, { key: 'd' });
    expect(active(list)).toHaveTextContent('Dogwood inlet');
  });

  it('no section with a row: the empty label', () => {
    render(
      <MiddleList
        label="Shores"
        emptyLabel="Nothing open"
        sections={[{ id: 'a', label: 'A', items: [] }]}
        onOpen={() => {}}
      />,
    );
    const list = screen.getByRole('listbox', { name: 'Shores' });
    expect(list.querySelector('[data-slot="middle-list-section"]')).toBeNull();
    expect(list).toHaveTextContent('Nothing open');
  });
});
