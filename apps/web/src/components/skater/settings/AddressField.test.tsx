import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { AddressField, linkifyAttribution, splitAddress } from './AddressField';
import type { AddressLookup } from './geocoder';

const ATTR = 'Powered by Geoapify | © OpenStreetMap contributors';
const LIST: AddressLookup = {
  state: 'ok',
  attribution: ATTR,
  suggestions: [
    { label: '14 School Street, Hanover, NH 03755, USA', lat: 43.7, lng: -72.29 },
    { label: '14 School Street, Lebanon, NH 03766, USA', lat: 43.64, lng: -72.25 },
    { label: '14 Schoolhouse Road, Canaan, NH 03741', lat: 43.66, lng: -72.01 },
  ],
};

function field(lookup: AddressLookup = LIST, value = '14 School') {
  const onPick = vi.fn();
  const onValueChange = vi.fn();
  const utils = render(
    <AddressField
      label="Home address"
      hint="We work out your drive-time zones from it."
      value={value}
      onValueChange={onValueChange}
      lookup={lookup}
      onPick={onPick}
    />,
  );
  return { ...utils, onPick, onValueChange, input: screen.getByRole('combobox') };
}

describe('splitAddress', () => {
  it('splits the street from the rest and drops the country', () => {
    expect(splitAddress('14 School Street, Hanover, NH 03755, USA')).toEqual({
      street: '14 School Street',
      rest: 'Hanover, NH 03755',
    });
    expect(splitAddress('Hanover')).toEqual({ street: 'Hanover', rest: null });
    expect(splitAddress('Main St, USA')).toEqual({ street: 'Main St', rest: null });
  });
});

describe('linkifyAttribution', () => {
  it('links only the known credits, never a URL from the string', () => {
    const parts = linkifyAttribution('See https://evil.example | Powered by Geoapify');
    expect(parts[0]).toBe('See https://evil.example | Powered by ');
    expect(parts).toHaveLength(2);
    render(<p>{parts}</p>);
    expect(screen.getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual([
      'https://www.geoapify.com/',
    ]);
  });

  it('leaves an attribution with no known credit as plain text', () => {
    expect(linkifyAttribution('© Someone Else')).toEqual(['© Someone Else']);
  });
});

describe('AddressField', () => {
  it('lists the suggestions with the typed part bold and the attribution under them', () => {
    const { input } = field();
    expect(input).toHaveAttribute('aria-expanded', 'true');
    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(3);
    expect(options[0]).toHaveAttribute('aria-selected', 'true');
    expect(options[0]?.querySelector('b')?.textContent).toBe('14 School');
    expect(document.querySelector('[data-slot="geocoder-attribution"]')).toHaveTextContent(ATTR);
    const links = screen.getAllByRole('link');
    expect(links.map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['Geoapify', 'https://www.geoapify.com/'],
      ['OpenStreetMap contributors', 'https://www.openstreetmap.org/copyright'],
    ]);
    for (const a of links) {
      expect(a).toHaveAttribute('target', '_blank');
      expect(a).toHaveAttribute('rel', 'noreferrer');
    }
    expect(input.closest('.ph-no-capture')).not.toBeNull();
  });

  it('↑↓ move the lit row (wrapping), Enter picks it, Esc closes the list', () => {
    const { input, onPick } = field();
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(screen.getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true');
    expect(input.getAttribute('aria-activedescendant')).toMatch(/-1$/);
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(screen.getAllByRole('option')[2]).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onPick).toHaveBeenCalledWith(LIST.state === 'ok' && LIST.suggestions[2]);
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('Esc closes the list once, and ↓ opens it again', () => {
    const outer = vi.fn();
    render(
      // biome-ignore lint/a11y/noStaticElementInteractions: a stand-in for the page under the field
      <div onKeyDown={outer}>
        <AddressField
          label="Home address"
          hint="h"
          value="14 School"
          onValueChange={() => {}}
          lookup={LIST}
          onPick={() => {}}
        />
      </div>,
    );
    const input = screen.getByRole('combobox');
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(outer).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Escape' }); // nothing open: not ours
    fireEvent.keyDown(input, { key: 'Enter' }); // nothing open: nothing picked
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(screen.getByRole('listbox')).toBeInTheDocument();
  });

  it('a press picks, a hover lights, and typing reopens', () => {
    const { input, onPick, onValueChange } = field();
    fireEvent.pointerMove(screen.getAllByRole('option')[1] as HTMLElement);
    expect(screen.getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true');
    fireEvent.pointerDown(screen.getAllByRole('option')[1] as HTMLElement);
    fireEvent.click(screen.getAllByRole('option')[1] as HTMLElement);
    expect(onPick).toHaveBeenCalledTimes(1);
    fireEvent.change(input, { target: { value: '14 School S' } });
    expect(onValueChange).toHaveBeenCalledWith('14 School S');
    expect(screen.getByRole('listbox')).toBeInTheDocument();
  });

  it('leaving the field closes the list, so a click elsewhere picks nothing; typing reopens it', () => {
    const { input, onPick } = field();
    fireEvent.blur(input);
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(onPick).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: '14 School S' } });
    expect(screen.getByRole('listbox')).toBeInTheDocument();
  });

  it('a press inside the list keeps it for its click; a press that kept the focus excuses no later blur', () => {
    const { input, onPick } = field();
    const option = screen.getAllByRole('option')[0] as HTMLElement;
    fireEvent.pointerDown(option);
    fireEvent.blur(input);
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    fireEvent.pointerUp(option);
    fireEvent.click(option);
    expect(onPick).toHaveBeenCalledTimes(1);
    // Typing reopens; a press inside that never moved the focus, then leaving, closes it.
    fireEvent.change(input, { target: { value: '14 School S' } });
    const again = screen.getAllByRole('option')[0] as HTMLElement;
    fireEvent.pointerDown(again);
    fireEvent.pointerUp(again);
    fireEvent.blur(input);
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('a new list starts lit at its top', () => {
    const { input, rerender, onPick } = field();
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    const next: AddressLookup = {
      state: 'loading',
      attribution: ATTR,
      suggestions: [{ label: 'Elm Street, Lebanon, NH', lat: 43.6, lng: -72.2 }],
    };
    rerender(
      <AddressField
        label="Home address"
        hint="h"
        value="Main"
        onValueChange={() => {}}
        lookup={next}
        onPick={onPick}
      />,
    );
    expect(screen.getAllByRole('option')[0]).toHaveAttribute('aria-selected', 'true');
    // No match on the street: nothing bolded.
    expect(screen.getAllByRole('option')[0]?.querySelector('b')).toBeNull();
    // A loading list carries no attribution of its own until it lands.
    expect(document.querySelector('[data-slot="geocoder-attribution"]')).toHaveTextContent(ATTR);
  });

  it('the keyboard picks nothing while the list is an earlier address’s; a press still does', () => {
    const earlier: AddressLookup = { ...LIST, state: 'loading' };
    const { input, onPick, rerender } = field(earlier, '9 Elm');
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(screen.getAllByRole('option')[0]).toHaveAttribute('aria-selected', 'true');
    // Held, not let through: the form around the field never takes this Enter for its own.
    expect(fireEvent.keyDown(input, { key: 'Enter' })).toBe(false);
    expect(onPick).not.toHaveBeenCalled();
    expect(screen.getByRole('listbox')).toBeInTheDocument();

    const elm = { label: '9 Elm Street, Lebanon, NH', lat: 43.6, lng: -72.2 };
    const draw = (lookup: AddressLookup) =>
      rerender(
        <AddressField
          label="Home address"
          hint="h"
          value="9 Elm"
          onValueChange={() => {}}
          lookup={lookup}
          onPick={onPick}
        />,
      );
    draw({ state: 'ok', attribution: ATTR, suggestions: [elm] });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onPick).toHaveBeenCalledExactlyOnceWith(elm);
  });

  it('keeps drawing after something outside React rewrote the list’s text (SKATING-WEB-2D)', () => {
    const typed = (value: string) => (
      <AddressField
        label="Home address"
        hint="h"
        value={value}
        onValueChange={() => {}}
        lookup={LIST}
        onPick={() => {}}
      />
    );
    const { container, rerender } = render(typed('14 School'));
    // Each row's bold part, and its street line whole (the first line, before the town's).
    const streets = () =>
      screen
        .getAllByRole('option')
        .map((row) => [
          row.querySelector('b')?.textContent ?? '',
          row.querySelector('span > span')?.textContent,
        ]);
    // Every step a skater types through: a match on a shorter part of every street (where the old
    // line didn't crash, and read "14 Scho Street"), on all of a street, on one row only, on none,
    // and on a part again.
    for (const value of ['14 Scho', '14 School Street', '14 Schoolh', '15', '14 School']) {
      // What a page translator does, and a phone's address detection: each run of text is taken out
      // and an element of its own put in its place.
      const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
      const texts: Text[] = [];
      while (walker.nextNode()) texts.push(walker.currentNode as Text);
      for (const text of texts) {
        const wrap = document.createElement('font');
        wrap.textContent = text.data;
        text.replaceWith(wrap);
      }
      rerender(typed(value));
      const lead = (street: string) =>
        street.toLowerCase().startsWith(value.toLowerCase()) ? street.slice(0, value.length) : '';
      expect(streets()).toEqual([
        [lead('14 School Street'), '14 School Street'],
        [lead('14 School Street'), '14 School Street'],
        [lead('14 Schoolhouse Road'), '14 Schoolhouse Road'],
      ]);
    }
  });

  it('a press on an earlier address’s suggestion takes it', () => {
    const { onPick } = field({ ...LIST, state: 'loading' }, '9 Elm');
    fireEvent.click(screen.getAllByRole('option')[1] as HTMLElement);
    expect(onPick).toHaveBeenCalledWith(LIST.state === 'ok' && LIST.suggestions[1]);
  });

  it('says so when suggestions fail, and draws no list', () => {
    field({ state: 'error', attribution: null }, 'Elm');
    expect(screen.getByText(/didn’t load/)).toBeInTheDocument();
    expect(screen.queryByRole('listbox')).toBeNull();
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'ArrowDown' });
    expect(screen.queryByRole('listbox')).toBeNull();
  });
});
