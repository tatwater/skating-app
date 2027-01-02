import type { Meta, StoryObj } from '@storybook/react-vite';
import { useRef } from 'react';
import { expect, screen, userEvent, waitFor } from 'storybook/test';

import { KeysProvider } from '@/lib/keys';
import { TakeDownView } from './TakeDownView';

const meta = {
  title: 'Admin/Cams/Take it down',
  component: TakeDownView,
  args: {
    cameraName: 'Lake Morey Resort',
    state: { standing: 'play', hasLink: true, isDown: false, isHidden: false },
    pane: { current: null },
    onTakeDown: async () => true,
    onHide: async () => true,
  },
  render: function Render(args) {
    const pane = useRef<HTMLDivElement>(null);
    return (
      <KeysProvider>
        <div ref={pane}>
          <TakeDownView {...args} pane={pane} />
        </div>
      </KeysProvider>
    );
  },
} satisfies Meta<typeof TakeDownView>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Buttons: Story = {};

export const TakingItDown: Story = {
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('button', { name: /Take it down/ }));
    await expect(await screen.findByRole('alertdialog')).toHaveTextContent('Picture stops');
  },
};

export const HidingIt: Story = {
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('button', { name: /Hide it completely/ }));
    const radio = await screen.findByRole('radio', { name: /want the link either/ });
    await userEvent.click(radio);
    await waitFor(() => expect(radio).toBeChecked());
  },
};
