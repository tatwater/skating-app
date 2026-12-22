import { FIXTURES } from '@skating/email/fixtures';
import type { Meta, StoryObj } from '@storybook/react-vite';

import { type EmailStoryArgs, emailStory, emailStoryMeta } from './emailStories';

/**
 * **Every email Gli sends**, with the Paper mocks' data (*Gli · Emails*), as an inbox shows it.
 * The toolbar's Mode picks light or dark; the controls pick a width (two phones and a desktop) and
 * the HTML or the plain-text part. Each story checks that its email fits its width with no sideways
 * scroll. Edit `spec` in the controls to try other words.
 */
const meta = {
  title: 'Email/Templates',
  ...emailStoryMeta,
} satisfies Meta<EmailStoryArgs>;

export default meta;
type Story = StoryObj<typeof meta>;

// ── Sign-in and account ──────────────────────────────────────────────────────────────────────
export const SignInCode: Story = emailStory(FIXTURES.signInCode, 'Sign-in code');
export const SignInCodeDev: Story = emailStory(FIXTURES.signInCodeDev, 'Sign-in code, on dev');
export const SignUpCode: Story = emailStory(FIXTURES.signUpCode, 'Sign-up code');
export const NewAddressCode: Story = emailStory(FIXTURES.newAddressCode, 'New-address code');
export const EmailChanged: Story = emailStory(FIXTURES.emailChanged, 'Email changed');
export const AccountLocked: Story = emailStory(FIXTURES.accountLocked, 'Account locked');
export const PasskeyAdded: Story = emailStory(FIXTURES.passkeyAdded, 'Passkey added');
export const PasskeyRemoved: Story = emailStory(FIXTURES.passkeyRemoved, 'Passkey removed');
export const SignInNoAccount: Story = emailStory(
  FIXTURES.signInNoAccount,
  'Sign-in, no account for the address',
);
export const SignUpExisting: Story = emailStory(
  FIXTURES.signUpExisting,
  'Sign-up, the address already has an account',
);
export const Invitation: Story = emailStory(FIXTURES.invitation, 'Invitation');
export const NewDeviceSignIn: Story = emailStory(
  FIXTURES.newDeviceSignIn,
  'Sign-in from a new device',
);

// ── Notifications ────────────────────────────────────────────────────────────────────────────
export const Digest: Story = emailStory(FIXTURES.digest, 'Daily digest');
export const SkateDetected: Story = emailStory(FIXTURES.skateDetected, 'Skate detected');
export const SkateInvited: Story = emailStory(
  FIXTURES.skateInvited,
  'Skate from a watch, with its map',
);
export const SkateReminder: Story = emailStory(FIXTURES.skateReminder, 'Skate reminder, evening');
export const BountyReported: Story = emailStory(
  FIXTURES.bountyReported,
  'Bounty, you reported there',
);
export const BountyNearby: Story = emailStory(FIXTURES.bountyNearby, 'Bounty, you live nearby');
export const BountyAnswered: Story = emailStory(FIXTURES.bountyAnswered, 'Bounty answered');
export const FlagReviewed: Story = emailStory(FIXTURES.flagReviewed, 'Flag reviewed');
export const LakeAdded: Story = emailStory(FIXTURES.lakeAdded, 'Lake added');

// ── From Gli Support ─────────────────────────────────────────────────────────────────────────
export const DataExport: Story = emailStory(FIXTURES.dataExport, 'Data export');
export const TermsCopy: Story = emailStory(FIXTURES.termsCopy, 'Terms copy');
export const SupportReply: Story = emailStory(FIXTURES.supportReply, 'Support reply');
export const SupportReplyApp: Story = emailStory(
  FIXTURES.supportReplyApp,
  'Support reply, to an app ticket',
);

// ── Staff ────────────────────────────────────────────────────────────────────────────────────
export const SafetyTicket: Story = emailStory(FIXTURES.safetyTicket, 'Safety ticket');
export const SafetyFlag: Story = emailStory(FIXTURES.safetyFlag, 'Safety flag');
export const ClerkFailed: Story = emailStory(FIXTURES.clerkFailed, 'Clerk failed');
export const SeasonWinter: Story = emailStory(FIXTURES.seasonWinter, 'Season, winter set in');
export const Imagery: Story = emailStory(FIXTURES.imagery, 'Imagery alert');
export const SupportLane: Story = emailStory(FIXTURES.supportLane, 'Support lane');
export const Test: Story = emailStory(FIXTURES.test, 'Console test');
