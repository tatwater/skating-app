import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { expect, waitFor } from 'storybook/test';
import { realKeyboard } from '@/components/kit/storyKit';
import { toTimeInput } from '@/lib/reportForm';
import { ClockInput } from './ClockInput';

const MIDNIGHT = Date.UTC(2027, 0, 16);
const HELD = MIDNIGHT + (12 * 60 + 44) * 60_000;

function Box() {
  const [ms, setMs] = useState(HELD);
  return (
    <>
      <ClockInput
        aria-label="The minute you got off the ice"
        ms={ms}
        timeZone="UTC"
        onMinute={(minute) => setMs(MIDNIGHT + minute * 60_000)}
      />
      <output>{toTimeInput(ms, 'UTC')}</output>
    </>
  );
}

const meta: Meta<typeof Box> = { title: 'Skater/Report sheet/Clock input', component: Box };
export default meta;

/** Real keys, over a time that's there: the browser empties the box on the way, and no digit is lost. */
export const TypedOver: StoryObj<typeof Box> = {
  tags: ['!dev'],
  play: async ({ canvasElement }) => {
    const box = canvasElement.querySelector('input') as HTMLInputElement;
    const held = canvasElement.querySelector('output') as HTMLOutputElement;
    const keys = realKeyboard();
    // Focus is on the hour, as from a tap on it.
    box.focus();
    await keys.press('0');
    await expect(held).toHaveTextContent('12:44');
    await keys.press('123PM');
    await expect(box).toHaveValue('13:23');
    await expect(held).toHaveTextContent('13:23');
    // Left half typed: the time it had is back.
    box.blur();
    box.focus();
    await keys.press('{Backspace}');
    await expect(box).toHaveValue('');
    box.blur();
    await waitFor(() => expect(box).toHaveValue('13:23'));
  },
};
