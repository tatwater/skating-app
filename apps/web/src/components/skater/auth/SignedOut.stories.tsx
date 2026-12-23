import type { Meta, StoryObj } from '@storybook/react-vite';
import { useEffect } from 'react';
import { expect, screen, userEvent, waitFor, within } from 'storybook/test';
import { dropSignedOut, SIGNED_OUT_WORDS, saySignedOut } from '../../../lib/signedOutHere';
import { SurfaceToaster } from '../../AppToaster';
import { ChipLink } from './ChipLink';
import { CodeFlow } from './CodeFlow';
import { SystemStage } from './SystemStage';
import { fakeAuthClient, stageGlobals } from './storyFrame';

function Ended() {
  // As the gate says it: in an effect, after the dock's own.
  useEffect(() => {
    saySignedOut();
    return dropSignedOut;
  }, []);
  return null;
}

/**
 * **Sign-in, for someone who didn't sign out here** (B08 §21): their session was ended from another
 * device, or ran out, and the page says so in one toast that stays until it's dismissed or they're
 * in. Drawn with the app's own dock, over the card a phone or a desktop shows.
 */
const meta = {
  title: 'Skater/Sign-in/Signed out elsewhere',
  parameters: { layout: 'fullscreen' },
  globals: stageGlobals('dark'),
  render: () => (
    <>
      <SurfaceToaster pathname="/sign-in" />
      <Ended />
      <SystemStage corner={<ChipLink link={<a href="#story" />}>About Gli</ChipLink>}>
        <CodeFlow
          mode="sign-in"
          client={fakeAuthClient()}
          otherLink={<ChipLink link={<a href="#story" />}>Create an account</ChipLink>}
        />
      </SystemStage>
    </>
  ),
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const toast = () => screen.queryByText(SIGNED_OUT_WORDS);

/** The toast is there and leaves the field its focus, so signing back in starts by typing. */
export const SignedOutElsewhere: Story = {
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(toast()).toBeVisible());
    // Asked for twice (the session ended, and the page then loaded again), it is still one.
    saySignedOut();
    await waitFor(() => expect(screen.getAllByText(SIGNED_OUT_WORDS)).toHaveLength(1));
    const email = () => within(canvasElement).getByRole('textbox', { name: 'Email address' });
    await waitFor(() => expect(email()).toHaveFocus());
    await userEvent.keyboard('sam@example.com');
    await expect(email()).toHaveValue('sam@example.com');
    await expect(toast()).toBeVisible();
  },
};

/** Dismissed, or signed in: gone. */
export const Dismissed: Story = {
  play: async () => {
    await waitFor(() => expect(toast()).toBeVisible());
    dropSignedOut();
    await waitFor(() => expect(toast()).toBeNull());
  },
};
