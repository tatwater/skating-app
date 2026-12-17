import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { must } from '@/components/kit/storyKit';
import { InspectorFrame } from '../tabStoryFrame';
import { NamesView } from './NamesView';
import { MASCOMA_NAMES, MASCOMA_NEAR, MASCOMA_PINS } from './namesFixtures';
import { NEAR_CAPPED_WORDS, type PinsData, type PinsProps } from './TownPins';

/**
 * Boards *5.4.2 Names | Pin a Town* and *| Pins | States*: the Location block with Mascoma Lake's
 * pins (invented), the picker, the cap and the unpin dialog. The picker's open state and search are
 * held here as `NamesTab` holds them.
 */

const NOW = Date.UTC(2026, 10, 12, 12);

type Args = {
  data: PinsProps['data'];
  onPin?: PinsProps['onPin'];
  onUnpin?: PinsProps['onUnpin'];
  /** The near read stopped before every town (`bodyPins.townsNear`'s `capped`). */
  nearCapped?: boolean;
};

function Pins({ data, onPin, onUnpin, nearCapped }: Args) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [search, setSearch] = useState('');
  return (
    <InspectorFrame>
      <NamesView
        data={MASCOMA_NAMES}
        pins={{
          data,
          near: nearCapped ? { ...MASCOMA_NEAR, capped: true } : MASCOMA_NEAR,
          found:
            search.trim() === ''
              ? null
              : {
                  towns: MASCOMA_NEAR.towns
                    .filter((t) => t.name.toLowerCase().startsWith(search.trim().toLowerCase()))
                    .map((t) => ({ ...t, meters: null })),
                  capped: false,
                },
          search,
          onSearch: setSearch,
          pickerOpen,
          onPickerOpen: setPickerOpen,
          bodyName: 'Mascoma Lake',
          now: NOW,
          timeZone: 'America/New_York',
          ...(onPin ? { onPin } : {}),
          ...(onUnpin ? { onUnpin } : {}),
        }}
      />
    </InspectorFrame>
  );
}

const meta = {
  title: 'Admin/Body/Names/Pins',
  component: Pins,
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
  args: { data: MASCOMA_PINS, onPin: fn(async () => true), onUnpin: fn(async () => true) },
} satisfies Meta<typeof Pins>;

export default meta;
type Story = StoryObj<typeof meta>;

const location = (root: HTMLElement) =>
  must(root.querySelector<HTMLElement>('[data-slot="location"]'));

/** Two pins beside the rule's towns; Vermont comes from Hartford's. */
export const Board: Story = {
  play: async ({ canvasElement }) => {
    const loc = location(canvasElement);
    await expect(loc.querySelectorAll('[data-slot="pin-row"]')).toHaveLength(2);
    await expect(within(loc).getByText('2 of 8 pins')).toBeVisible();
    await expect(within(loc).getByText('Added by the pin in Hartford')).toBeVisible();
  },
};

/** *Pin a town*: the towns near the water, nearest first, and the search. */
export const Picker: Story = {
  play: async ({ canvasElement, args }) => {
    await userEvent.click(
      within(location(canvasElement)).getByRole('button', { name: 'Pin a town' }),
    );
    const body = within(canvasElement.ownerDocument.body);
    const picker = await body.findByRole('dialog', { name: 'Pin a town' });
    // The popover fades in: wait for it to land before reading what it shows.
    await waitFor(() => expect(within(picker).getByText('Near this body')).toBeVisible());
    await expect(within(picker).getByText('No shore · 0.3 mi from the water')).toBeVisible();
    await userEvent.type(within(picker).getByRole('textbox', { name: 'Find a town' }), 'Nor');
    await waitFor(() => expect(within(picker).getByText('Matches')).toBeVisible());
    await userEvent.click(within(picker).getByRole('button', { name: 'Pin' }));
    await expect(args.onPin).toHaveBeenCalledWith(expect.objectContaining({ name: 'Norwich' }));
  },
};

/** A near read that stopped early says so under the towns it found. */
export const PickerCapped: Story = {
  args: { nearCapped: true },
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(location(canvasElement)).getByRole('button', { name: 'Pin a town' }),
    );
    const body = within(canvasElement.ownerDocument.body);
    const picker = await body.findByRole('dialog', { name: 'Pin a town' });
    await waitFor(() => expect(within(picker).getByText(NEAR_CAPPED_WORDS)).toBeVisible());
    await expect(within(picker).getByText('No shore · 0.3 mi from the water')).toBeVisible();
  },
};

/** Unpinning the body's only Vermont town says Vermont goes too, and asks why. */
export const Unpin: Story = {
  play: async ({ canvasElement, args }) => {
    await userEvent.click(
      within(location(canvasElement)).getByRole('button', { name: 'Unpin Hartford' }),
    );
    const body = within(canvasElement.ownerDocument.body);
    const dialog = await body.findByRole('alertdialog');
    await expect(dialog).toHaveTextContent('the body also leaves Vermont');
    await userEvent.type(within(dialog).getByRole('textbox'), 'Across the river');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Unpin' }));
    await expect(args.onUnpin).toHaveBeenCalled();
  },
};

const EIGHT: PinsData = {
  ...MASCOMA_PINS,
  keys: MASCOMA_PINS.keys.concat(['a', 'b', 'c', 'd', 'e', 'f']),
  pins: [
    ...MASCOMA_PINS.pins,
    ...['Canaan', 'Grantham', 'Plainfield', 'Orange', 'Dorchester', 'Hanover Center'].map(
      (name, i) =>
        ({ ...MASCOMA_PINS.pins[0], key: 'abcdef'[i] as string, name }) as PinsData['pins'][number],
    ),
  ],
};

/** At eight pins the button holds, and its tooltip says why. */
export const Full: Story = {
  args: { data: EIGHT },
  play: async ({ canvasElement }) => {
    await expect(within(location(canvasElement)).getByText('8 of 8 pins')).toBeVisible();
  },
};

/** A viewer who can't edit names sees who pinned what, and no controls. */
export const ReadOnly: Story = {
  args: { onPin: undefined, onUnpin: undefined },
  play: async ({ canvasElement }) => {
    const loc = location(canvasElement);
    await expect(within(loc).queryByRole('button', { name: 'Pin a town' })).toBeNull();
    await expect(within(loc).queryByRole('button', { name: /Unpin/ })).toBeNull();
  },
};
