import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { FAILED_READ } from '@/components/admin/reads/readFailureFixtures';
import { stubJsdomAnimations } from '../jsdomStubs';
import { NamesView } from './NamesView';
import { MASCOMA_NAMES, MASCOMA_NEAR, MASCOMA_PINS } from './namesFixtures';
import {
  FOUND_CAPPED_WORDS,
  FULL_WORDS,
  milesWords,
  NEAR_CAPPED_WORDS,
  type PinsData,
  type PinsProps,
  pinCountWords,
  stateNote,
  unpinDropsState,
} from './TownPins';

/**
 * The pins on Names (boards *5.4.2 Names | Pin a Town*, *| Pins | States*): who pinned each town and
 * when, the × and its dialog — which says when the state goes too — the picker, and the cap.
 */

beforeAll(stubJsdomAnimations);

const NOW = Date.UTC(2026, 10, 12, 12);
const [HANOVER, HARTFORD] = MASCOMA_PINS.pins as [
  PinsData['pins'][number],
  PinsData['pins'][number],
];

const props = (over: Partial<PinsProps> = {}): PinsProps => ({
  data: MASCOMA_PINS,
  near: MASCOMA_NEAR,
  found: null,
  search: '',
  onSearch: vi.fn(),
  pickerOpen: false,
  onPickerOpen: vi.fn(),
  bodyName: 'Mascoma Lake',
  now: NOW,
  timeZone: 'America/New_York',
  onPin: vi.fn(async () => true),
  onUnpin: vi.fn(async () => true),
  ...over,
});

const location = () => screen.getByRole('region', { name: /Location/ });

describe('the pin words', () => {
  it('says miles from the water, one decimal under ten', () => {
    expect(milesWords(0)).toBe('at the water');
    expect(milesWords(480)).toBe('0.3 mi from the water');
    expect(milesWords(30_000)).toBe('19 mi from the water');
    expect(pinCountWords(1, 8)).toBe('1 of 8 pins');
  });

  it('drops a state only when no rule and no other pin keeps the lake there', () => {
    expect(unpinDropsState(HARTFORD, MASCOMA_PINS)).toBe(true);
    expect(unpinDropsState(HANOVER, MASCOMA_PINS)).toBe(false);
    const twoInVermont: PinsData = {
      ...MASCOMA_PINS,
      pins: [...MASCOMA_PINS.pins, { ...HARTFORD, key: 'other', name: 'Norwich' }],
    };
    expect(unpinDropsState(HARTFORD, twoInVermont)).toBe(false);
    expect(unpinDropsState({ ...HARTFORD, state: null }, MASCOMA_PINS)).toBe(false);
  });

  it('notes a state the pins add, or hold when the rule gives none', () => {
    expect(stateNote('NH', MASCOMA_PINS)).toBeNull();
    expect(stateNote('VT', MASCOMA_PINS)).toBe('Added by the pin in Hartford');
    expect(stateNote('ME', MASCOMA_PINS)).toBeNull();
    const held: PinsData = { ...MASCOMA_PINS, ruleStates: [], ruleTowns: [] };
    expect(stateNote('NH', held)).toBe('Held by the pin in Hanover');
  });
});

describe('Names › Location with pins', () => {
  it('lists the rule’s towns, then each pin with who pinned it and its ×', () => {
    render(<NamesView data={MASCOMA_NAMES} pins={props()} />);
    const rows = location().querySelectorAll('[data-slot="pin-row"]');
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toContain('Hanover');
    expect(rows[0]?.textContent).toContain('Sarah Whitcomb');
    expect(within(location()).getByRole('button', { name: 'Unpin Hartford' })).toBeTruthy();
    expect(within(location()).getByText('Enfield')).toBeTruthy();
    expect(within(location()).getByText('2 of 8 pins')).toBeTruthy();
    expect(within(location()).getByText('Added by the pin in Hartford')).toBeTruthy();
  });

  it('keeps a pin whose town isn’t loaded, shown by its key', () => {
    const lost: PinsData = {
      ...MASCOMA_PINS,
      pins: [{ ...HANOVER, name: null, state: null, pinnedBy: null, pinnedAt: null }],
      keys: [HANOVER.key],
      states: ['NH'],
    };
    render(<NamesView data={MASCOMA_NAMES} pins={props({ data: lost })} />);
    expect(within(location()).getByText(HANOVER.key)).toBeTruthy();
    expect(
      within(location()).getByText('This town isn’t loaded now · the pin is kept'),
    ).toBeTruthy();
  });

  it('says open water between towns, kept, for an undefined unit an undo put back', () => {
    const water: PinsData = {
      ...MASCOMA_PINS,
      pins: [{ ...HANOVER, openWater: true }],
    };
    render(<NamesView data={MASCOMA_NAMES} pins={props({ data: water })} />);
    expect(within(location()).getByText('Open water between towns · the pin is kept')).toBeTruthy();
  });

  it('says none by the rule beside a pin, and not computed before the rule ran', () => {
    const { unmount } = render(
      <NamesView data={MASCOMA_NAMES} pins={props({ data: { ...MASCOMA_PINS, ruleTowns: [] } })} />,
    );
    expect(within(location()).getByText('None by the shoreline rule')).toBeTruthy();
    unmount();
    render(
      <NamesView
        data={MASCOMA_NAMES}
        pins={props({ data: { ...MASCOMA_PINS, ruleTowns: null } })}
      />,
    );
    expect(within(location()).getByText('Not computed yet')).toBeTruthy();
  });

  it('draws no button and no × for a viewer who can’t edit', () => {
    render(
      <NamesView data={MASCOMA_NAMES} pins={props({ onPin: undefined, onUnpin: undefined })} />,
    );
    expect(within(location()).queryByRole('button', { name: 'Pin a town' })).toBeNull();
    expect(within(location()).queryByRole('button', { name: /Unpin/ })).toBeNull();
    expect(within(location()).getByText('Sarah Whitcomb')).toBeTruthy();
  });

  it('falls back to the boundaries’ towns when the pins couldn’t be read', () => {
    render(<NamesView data={MASCOMA_NAMES} pins={props({ data: FAILED_READ })} />);
    expect(within(location()).getByText('Lebanon')).toBeTruthy();
    expect(within(location()).queryByRole('button', { name: 'Pin a town' })).toBeNull();
  });

  it('draws a loading line while the pins load', () => {
    render(<NamesView data={MASCOMA_NAMES} pins={props({ data: undefined })} />);
    expect(location().querySelector('[data-slot="pin-row"]')).toBeNull();
    expect(within(location()).queryByRole('button', { name: 'Pin a town' })).toBeNull();
  });

  it('asks why before unpinning, and says the state goes with the lake’s only town there', async () => {
    const onUnpin = vi.fn(async () => true);
    render(<NamesView data={MASCOMA_NAMES} pins={props({ onUnpin })} />);
    await userEvent.click(within(location()).getByRole('button', { name: 'Unpin Hartford' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText('Unpin Hartford?')).toBeTruthy();
    expect(dialog.textContent).toContain(
      'Hartford is its only town in Vermont, so the body also leaves Vermont in skater search and in the Bodies state tabs.',
    );
    await userEvent.type(within(dialog).getByRole('textbox'), 'Wrong side of the river');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Unpin' }));
    expect(onUnpin).toHaveBeenCalledWith(HARTFORD, 'Wrong side of the river');
  });

  it('says only the town’s lists when the state stays', async () => {
    render(<NamesView data={MASCOMA_NAMES} pins={props()} />);
    await userEvent.click(within(location()).getByRole('button', { name: 'Unpin Hanover' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain('Mascoma Lake leaves Hanover’s lists.');
    expect(dialog.textContent).not.toContain('New Hampshire');
  });

  it('opens the picker: the towns near the water, nearest first, and the lake’s own', async () => {
    const onPin = vi.fn(async () => true);
    const onPickerOpen = vi.fn();
    render(
      <NamesView data={MASCOMA_NAMES} pins={props({ pickerOpen: true, onPin, onPickerOpen })} />,
    );
    const picker = await screen.findByRole('dialog', { name: 'Pin a town' });
    const offers = picker.querySelectorAll('[data-slot="town-offer"]');
    // Three near, then the rule's two and the two pins.
    expect(offers).toHaveLength(7);
    expect(offers[0]?.textContent).toContain('No shore · 0.3 mi from the water');
    // Hartford's pin already puts the lake in Vermont: Norwich adds nothing.
    expect(offers[2]?.textContent).not.toContain('adds Vermont');
    expect(
      within(picker).getByPlaceholderText('Find a town in New Hampshire or Vermont'),
    ).toBeTruthy();
    expect(picker.textContent).toContain('Adding one asks no reason.');
    await userEvent.click(within(offers[0] as HTMLElement).getByRole('button', { name: 'Pin' }));
    expect(onPin).toHaveBeenCalledWith(MASCOMA_NEAR.towns[0]);
    expect(onPickerOpen).toHaveBeenCalledWith(false);
  });

  it('says which state a near town would add to the lake', async () => {
    const nhOnly: PinsData = {
      ...MASCOMA_PINS,
      pins: [HANOVER],
      keys: [HANOVER.key],
      states: ['NH'],
    };
    render(<NamesView data={MASCOMA_NAMES} pins={props({ data: nhOnly, pickerOpen: true })} />);
    const picker = await screen.findByRole('dialog', { name: 'Pin a town' });
    const offers = picker.querySelectorAll('[data-slot="town-offer"]');
    expect(offers[2]?.textContent).toContain(
      'No shore · 4.6 mi from the water · adds Vermont to this body',
    );
    expect(offers[0]?.textContent).not.toContain('adds');
  });

  it('keeps the picker open when a pin didn’t land', async () => {
    const onPickerOpen = vi.fn();
    render(
      <NamesView
        data={MASCOMA_NAMES}
        pins={props({ pickerOpen: true, onPin: vi.fn(async () => false), onPickerOpen })}
      />,
    );
    const picker = await screen.findByRole('dialog', { name: 'Pin a town' });
    const first = picker.querySelector('[data-slot="town-offer"]') as HTMLElement;
    await userEvent.click(within(first).getByRole('button', { name: 'Pin' }));
    expect(onPickerOpen).not.toHaveBeenCalledWith(false);
  });

  it('shows a search’s matches in place of the near towns, and says when none is left', async () => {
    const onSearch = vi.fn();
    const { rerender } = render(
      <NamesView
        data={MASCOMA_NAMES}
        pins={props({
          pickerOpen: true,
          search: 'Han',
          onSearch,
          found: {
            towns: [{ key: '33009-99999', name: 'Hanover Center', state: 'NH', meters: null }],
            capped: false,
          },
        })}
      />,
    );
    const picker = await screen.findByRole('dialog', { name: 'Pin a town' });
    expect(within(picker).getByText('Matches')).toBeTruthy();
    expect(within(picker).getByText('A loaded town')).toBeTruthy();
    await userEvent.type(within(picker).getByRole('textbox', { name: 'Find a town' }), 'x');
    expect(onSearch).toHaveBeenCalled();
    rerender(
      <NamesView
        data={MASCOMA_NAMES}
        pins={props({
          pickerOpen: true,
          search: 'Han',
          found: {
            towns: [{ ...MASCOMA_NEAR.towns[0], key: HANOVER.key } as never],
            capped: false,
          },
        })}
      />,
    );
    expect(within(picker).getByText('No town to offer')).toBeTruthy();
    rerender(
      <NamesView
        data={MASCOMA_NAMES}
        pins={props({ pickerOpen: true, search: 'Han', found: undefined })}
      />,
    );
    expect(within(picker).queryByText('No town to offer')).toBeNull();
    rerender(
      <NamesView
        data={MASCOMA_NAMES}
        pins={props({
          pickerOpen: true,
          search: 'Han',
          found: FAILED_READ,
        })}
      />,
    );
    expect(within(picker).getByText('Couldn’t be read')).toBeTruthy();
  });

  it('says when a read stopped early, under the towns it found or in place of none to offer', async () => {
    const { rerender } = render(
      <NamesView
        data={MASCOMA_NAMES}
        pins={props({ pickerOpen: true, near: { ...MASCOMA_NEAR, capped: true } })}
      />,
    );
    const picker = await screen.findByRole('dialog', { name: 'Pin a town' });
    expect(within(picker).getByText(NEAR_CAPPED_WORDS)).toBeTruthy();
    expect(within(picker).getAllByRole('button', { name: 'Pin' }).length).toBeGreaterThan(0);
    // Every match found is already pinned, but more may exist: no *No town to offer*.
    rerender(
      <NamesView
        data={MASCOMA_NAMES}
        pins={props({
          pickerOpen: true,
          search: 'Han',
          found: { towns: [{ ...MASCOMA_NEAR.towns[0], key: HANOVER.key } as never], capped: true },
        })}
      />,
    );
    expect(within(picker).getByText(FOUND_CAPPED_WORDS)).toBeTruthy();
    expect(within(picker).queryByText('No town to offer')).toBeNull();
    expect(within(picker).queryByText(NEAR_CAPPED_WORDS)).toBeNull();
    // A read that found them all says nothing more.
    rerender(
      <NamesView
        data={MASCOMA_NAMES}
        pins={props({ pickerOpen: true, near: { ...MASCOMA_NEAR, capped: false } })}
      />,
    );
    expect(within(picker).queryByText(NEAR_CAPPED_WORDS)).toBeNull();
  });

  it('holds the button at eight pins, with why', () => {
    const keys = Array.from({ length: 8 }, (_, i) => `k${i}`);
    render(
      <NamesView
        data={MASCOMA_NAMES}
        pins={props({
          data: {
            ...MASCOMA_PINS,
            keys,
            pins: keys.map((key) => ({ ...HANOVER, key, name: key })),
          },
        })}
      />,
    );
    const button = within(location()).getByRole('button', { name: 'Pin a town' });
    expect(button.getAttribute('aria-disabled') ?? button.hasAttribute('disabled')).toBeTruthy();
    expect(within(location()).getByText('8 of 8 pins')).toBeTruthy();
    expect(FULL_WORDS).toBe('A body holds eight pins at most. Unpin one first.');
  });
});
