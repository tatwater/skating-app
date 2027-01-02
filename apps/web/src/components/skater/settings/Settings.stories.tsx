import {
  NOTIFICATION_PREF_DEFAULTS,
  type Units as ReadUnits,
  UNITS_LABELS,
  UNITS_SETTING,
} from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { type ReactNode, useState } from 'react';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';

import { drawnLines, must, rootPx } from '../../kit/storyKit';
import { KATE, SkaterPair, undimmed } from '../storySupport';
import { AboutView } from './AboutView';
import { AccountSection } from './AccountSection';
import { AddressField } from './AddressField';
import { BlockedSection } from './BlockedSection';
import { ChangeEmailView } from './ChangeEmail';
import { DataSection } from './DataSection';
import type { AddressLookup, AddressSuggestion } from './geocoder';
import { HomeSection, type HomeSectionProps, travelDays } from './HomeSection';
import { NotificationsSection } from './NotificationsSection';
import { OtherSessionsSection } from './OtherSessionsSection';
import { expectOrRuleSpacing } from './orSplitSpacing';
import { PasskeysSection } from './PasskeysSection';
import { PHONE_CONSENT, PhoneSection, type PhoneSectionProps } from './PhoneSection';
import { ProfilePhoto, type ProfilePhotoProps } from './ProfilePhoto';
import { ProfileSection } from './ProfileSection';
import { ReportingSection, type WatchRowProps } from './ReportingSection';
import { SettingsFrame } from './SettingsFrame';
import { SignInWithSection } from './SignInWithSection';
import { SignOutDialog, type UnsentDraft } from './SignOutGuard';
import { SupportSection, type SupportTopic } from './SupportSection';
import type { SettingsSection } from './sections';
import { HIDDEN_APPLE_ADDRESS, type SignInLink } from './signInLinks';
import { UnitsSection } from './UnitsSection';

/** Row 7: Settings (7.1–7.15, 7.18, 7.19) and About (7.16, 7.17), props only. */
const meta = {
  title: 'Skater/Settings',
  component: SettingsFrame,
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof SettingsFrame>;

export default meta;
type Story = StoryObj<typeof meta>;

const NOW = new Date(2027, 0, 16, 12, 0).getTime();
const PERSON = { name: KATE.name, username: KATE.username };
const quads = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>('[data-theme-scope]')];

function Frame({
  section,
  leaving,
  children,
  height = '56rem',
}: {
  section: SettingsSection;
  leaving?: boolean;
  children: ReactNode;
  height?: string;
}) {
  return (
    <SkaterPair height={height}>
      {() => (
        <SettingsFrame
          section={section}
          person={PERSON}
          leaving={leaving ?? false}
          onNavigate={() => {}}
          onSignOut={() => {}}
        >
          {children}
        </SettingsFrame>
      )}
    </SkaterPair>
  );
}

const account = (changing = false) => (
  <AccountSection
    name="Kate Donovan"
    username="kdonovan"
    email="kate@donovan.net"
    strava="connected"
    changingEmail={changing}
    onViewProfile={() => {}}
    onChangeEmail={() => {}}
    onManageConnections={() => {}}
    {...(changing
      ? {
          changeEmail: (
            <ChangeEmailView
              step="code"
              pendingEmail="kdonovan@fastmail.com"
              busy={false}
              error={null}
              old={null}
              onSendCode={() => {}}
              onResend={() => {}}
              onVerify={() => {}}
              onRetryRemove={() => {}}
              onCancel={() => {}}
            />
          ),
        }
      : {})}
  />
);

/** 7.1, 7.2: Account. The list's rows are links; ↑↓ walk them, Home and End jump. */
export const Account: Story = {
  args: {} as never,
  render: () => <Frame section="account">{account()}</Frame>,
  play: async ({ canvasElement }) => {
    const q = must(quads(canvasElement)[0]);
    const nav = within(q).getByRole('navigation', { name: 'Settings' });
    const first = within(nav).getByRole('link', { name: 'Account' });
    await expect(first).toHaveAttribute('aria-current', 'page');
    first.focus();
    await userEvent.keyboard('{ArrowDown}');
    await expect(within(nav).getByRole('link', { name: 'Your profile' })).toHaveFocus();
    await userEvent.keyboard('{End}');
    await expect(within(nav).getByRole('button', { name: 'Sign out' })).toHaveFocus();
    await userEvent.keyboard('{ArrowDown}');
    await expect(first).toHaveFocus();
    await userEvent.keyboard('{ArrowUp}');
    await expect(within(nav).getByRole('button', { name: 'Sign out' })).toHaveFocus();
    // Tab leaves the list for the section.
    await userEvent.keyboard('{Home}');
    for (const qq of quads(canvasElement)) {
      // The last row keeps no rule under it.
      const rows = qq.querySelectorAll<HTMLElement>('[data-slot="settings-row"]');
      const last = must(rows[rows.length - 1]);
      await expect(getComputedStyle(last).borderBottomWidth).toBe('0px');
    }
  },
};

/** Units: one pick for everything read and typed, saved as it's made. */
export const Units: Story = {
  args: {} as never,
  render: () => <Frame section="account">{<PickUnits />}</Frame>,
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      const units = within(q).getByRole('radiogroup', { name: UNITS_SETTING.label });
      await expect(within(units).getByRole('radio', { name: UNITS_LABELS.us })).toBeChecked();
      const metric = within(units).getByRole('radio', { name: UNITS_LABELS.metric });
      await userEvent.click(metric);
      await expect(metric).toBeChecked();
    }
  },
};

function PickUnits() {
  const [units, setUnits] = useState<ReadUnits>('us');
  return <UnitsSection units={units} onChange={setUnits} />;
}

/** 7.3: changing the email, at the code. */
export const ChangeEmail: Story = {
  args: {} as never,
  render: () => <Frame section="account">{account(true)}</Frame>,
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      await expect(within(q).getByRole('button', { name: 'Verify' })).toHaveAttribute(
        'data-disabled',
      );
      await expect(within(q).queryByRole('button', { name: 'Change email' })).toBeNull();
    }
  },
};

const PASSKEYS = [
  {
    id: 'pk_1',
    name: 'Google Password Manager',
    createdAt: new Date(2026, 9, 14, 9, 0).getTime(),
    lastUsedAt: new Date(2027, 0, 15, 7, 40).getTime(),
  },
  {
    id: 'pk_2',
    name: 'iCloud Keychain',
    createdAt: new Date(2026, 11, 2).getTime(),
    lastUsedAt: null,
  },
];

/**
 * Account with a Google sign-in linked and two passkeys: the email's line names both ways, and the
 * Passkeys block follows the email's, with rename and remove on each and *Add a passkey* under.
 */
export const AccountPasskeys: Story = {
  args: {} as never,
  render: () => (
    <Frame section="account" height="64rem">
      <AccountSection
        name="Kate Donovan"
        username="kdonovan"
        email="kate@example.com"
        strava="connected"
        changingEmail={false}
        socialSignIns={['Google']}
        onViewProfile={() => {}}
        onChangeEmail={() => {}}
        onManageConnections={() => {}}
        signInMethods={
          <PasskeysSection
            passkeys={PASSKEYS}
            supported
            busy={null}
            onAdd={() => {}}
            onRename={async () => true}
            onRemove={async () => true}
            timeZone="America/New_York"
          />
        }
      />
    </Frame>
  ),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      const w = within(q);
      await expect(
        w.getByText('You sign in with Google, or with a code sent to this address'),
      ).toBeVisible();
      await expect(w.getByText('Google Password Manager')).toBeVisible();
      await expect(w.getByText('Not used yet')).toBeVisible();
      await expect(w.getByRole('button', { name: 'Add a passkey' })).toBeVisible();
    }
  },
};

/**
 * The Passkeys block at a phone's width: each row's *Rename* and *Remove* are the same outlined
 * button (Remove the kit's `danger`, red only in its confirm), apart by the row's action gap.
 */
export const AccountPasskeysPhone: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="30rem">
      {() => (
        // The pane column's own spacing (`SettingsFrame`'s section), at a phone's width.
        <div className="flex h-full w-[24.375rem] flex-col gap-(--space-8) overflow-hidden px-4 py-5">
          <PasskeysSection
            passkeys={PASSKEYS}
            supported
            busy={null}
            onAdd={() => {}}
            onRename={async () => true}
            onRemove={async () => true}
            timeZone="America/New_York"
          />
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      const renames = within(q).getAllByRole('button', { name: 'Rename passkey' });
      const removes = within(q).getAllByRole('button', { name: 'Remove passkey' });
      for (const [i, rename] of renames.entries()) {
        const remove = removes[i] as HTMLElement;
        await expect(remove.dataset.variant).toBe('danger');
        await expect(rename.dataset.variant).toBe('outline');
        const a = rename.getBoundingClientRect();
        const b = remove.getBoundingClientRect();
        // Side by side, apart by the row's gap, the same height, and both inside the column.
        await expect(b.left - a.right).toBeGreaterThanOrEqual(6);
        await expect(Math.round(a.height)).toBe(Math.round(b.height));
        await expect(b.right).toBeLessThanOrEqual(q.getBoundingClientRect().right);
      }
    }
  },
};

const PHONE_IDLE: PhoneSectionProps = {
  number: null,
  unconfirmed: null,
  step: 'idle',
  pending: null,
  busy: null,
  cooldown: 0,
  onStart: () => {},
  onConfirm: () => {},
  onCancel: () => {},
  onSend: () => {},
  onResend: () => {},
  onVerify: () => {},
  onRemove: async () => true,
};

/** The Phone number block, adding one: the number as typed, and the consent line under it. */
export const AccountPhoneAdding: Story = {
  args: {} as never,
  render: () => (
    <Frame section="account" height="24rem">
      <PhoneSection {...PHONE_IDLE} step="enter" />
    </Frame>
  ),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      const w = within(q);
      await expect(w.getByText(PHONE_CONSENT)).toBeVisible();
      await expect(w.getByRole('button', { name: 'Text me a code' })).toBeDisabled();
    }
  },
};

/** The code step: only the last four digits, and the resend waiting out its clock. */
export const AccountPhoneCode: Story = {
  args: {} as never,
  render: () => (
    <Frame section="account" height="24rem">
      <PhoneSection {...PHONE_IDLE} step="code" pending="+16125550123" cooldown={24} />
    </Frame>
  ),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      const w = within(q);
      await expect(w.getByText(/number ending in 0123/)).toBeVisible();
      await expect(w.getByRole('button', { name: 'Send a new code · 0:24' })).toBeDisabled();
    }
  },
};

/** A number added and never confirmed (the page closed mid-code): shown, with Confirm and Remove. */
export const AccountPhoneUnconfirmed: Story = {
  args: {} as never,
  render: () => (
    <Frame section="account" height="20rem">
      <PhoneSection {...PHONE_IDLE} unconfirmed="+16125550123" />
    </Frame>
  ),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      const w = within(q);
      await expect(w.getByText(/Not confirmed yet/)).toBeVisible();
      await expect(w.getByRole('button', { name: 'Confirm' })).toBeVisible();
    }
  },
};

/** A confirmed number, masked to its last four digits, with its remove. */
export const AccountPhoneAdded: Story = {
  args: {} as never,
  render: () => (
    <Frame section="account" height="20rem">
      <PhoneSection {...PHONE_IDLE} number="+16125550123" />
    </Frame>
  ),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      const w = within(q);
      await expect(w.getByText('(•••) •••-0123')).toBeVisible();
      await expect(w.getByRole('button', { name: 'Remove phone number' })).toBeVisible();
    }
  },
};

const signOutOthers = fn(async () => {});

/**
 * Other devices: two other places signed in, and *Sign out everywhere else* behind a confirm that
 * says the phone app goes too; with nothing else signed in, only the line, and no button.
 */
export const AccountOtherDevices: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="34rem">
      {(_mode, container) => (
        <SettingsFrame section="account" person={PERSON} onNavigate={() => {}} onSignOut={() => {}}>
          <OtherSessionsSection
            others={2}
            busy={false}
            onSignOutOthers={signOutOthers}
            container={container}
          />
          <OtherSessionsSection others={0} busy={false} onSignOutOthers={signOutOthers} />
        </SettingsFrame>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    signOutOthers.mockClear();
    for (const q of quads(canvasElement)) {
      const w = within(q);
      await expect(w.getByText('You’re also signed in on 2 other devices.')).toBeVisible();
      await expect(w.getByText('You’re only signed in here.')).toBeVisible();
      await expect(w.getAllByRole('button', { name: 'Sign out everywhere else' })).toHaveLength(1);
    }
    const quad = must(quads(canvasElement)[0]);
    await userEvent.click(within(quad).getByRole('button', { name: 'Sign out everywhere else' }));
    const dialog = await waitFor(() =>
      must(quad.querySelector<HTMLElement>('[role="alertdialog"]')),
    );
    await expect(dialog).toHaveTextContent('Sign out everywhere else?');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(quad.querySelector('[role="alertdialog"]')).toBeNull());
    await expect(signOutOthers).not.toHaveBeenCalled();
  },
};

const GOOGLE_ELSEWHERE: SignInLink = {
  provider: 'google',
  name: 'Google',
  connected: true,
  accountId: 'ea_1',
  address: 'kate.donovan@gmail.com',
  canDisconnect: true,
  keptForEmail: false,
};
const APPLE_OFF: SignInLink = {
  provider: 'apple',
  name: 'Apple',
  connected: false,
  accountId: null,
  address: null,
  canDisconnect: false,
  keptForEmail: false,
};
const disconnect = fn(async () => true);

/**
 * Sign in with: Google connected under another address, with Disconnect behind a confirm that Esc
 * backs out of; Apple not connected, with Connect.
 */
export const AccountSignInWith: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="30rem">
      {(_mode, container) => (
        <SettingsFrame section="account" person={PERSON} onNavigate={() => {}} onSignOut={() => {}}>
          <SignInWithSection
            links={[GOOGLE_ELSEWHERE, APPLE_OFF]}
            busy={null}
            onConnect={() => {}}
            onDisconnect={disconnect}
            container={container}
          />
        </SettingsFrame>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    disconnect.mockClear();
    for (const q of quads(canvasElement)) {
      const w = within(q);
      await expect(w.getByText('kate.donovan@gmail.com')).toBeVisible();
      await expect(w.getByText('Not connected')).toBeVisible();
      await expect(w.getByRole('button', { name: 'Connect Apple' })).toBeVisible();
    }
    const quad = must(quads(canvasElement)[0]);
    const button = within(quad).getByRole('button', { name: 'Disconnect Google' });
    await userEvent.click(button);
    const dialog = await waitFor(() =>
      must(quad.querySelector<HTMLElement>('[role="alertdialog"]')),
    );
    await expect(dialog).toHaveTextContent('Disconnect Google?');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(quad.querySelector('[role="alertdialog"]')).toBeNull());
    await expect(disconnect).not.toHaveBeenCalled();
  },
};

/**
 * An account that started with Apple's hidden address: the link stays, and the row says why. Google
 * is mid-trip, its Connect spinning.
 */
export const AccountSignInWithAppleOnly: Story = {
  args: {} as never,
  render: () => (
    <Frame section="account" height="26rem">
      <SignInWithSection
        links={[
          { ...APPLE_OFF, provider: 'google', name: 'Google' },
          {
            ...APPLE_OFF,
            connected: true,
            accountId: 'ea_2',
            address: HIDDEN_APPLE_ADDRESS,
            keptForEmail: true,
          },
        ]}
        busy={{ kind: 'connecting', provider: 'google' }}
        onConnect={() => {}}
        onDisconnect={async () => false}
      />
    </Frame>
  ),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      const w = within(q);
      await expect(w.getByText('a hidden Apple address')).toBeVisible();
      await expect(w.getByText(/so it stays connected/)).toBeVisible();
      await expect(w.queryByRole('button', { name: 'Disconnect Apple' })).toBeNull();
      await expect(w.getByRole('button', { name: 'Connect Google' })).toHaveAttribute(
        'aria-busy',
        'true',
      );
    }
  },
};

/**
 * An account the page reads with no email at all: Google connected, kept (it may be the last way
 * in), with no Disconnect and no line about the email, which would be untrue here.
 */
export const AccountSignInWithNoEmail: Story = {
  args: {} as never,
  render: () => (
    <Frame section="account" height="24rem">
      <SignInWithSection
        links={[{ ...GOOGLE_ELSEWHERE, canDisconnect: false }, APPLE_OFF]}
        busy={null}
        onConnect={() => {}}
        onDisconnect={async () => false}
      />
    </Frame>
  ),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      const w = within(q);
      await expect(w.getByText('kate.donovan@gmail.com')).toBeVisible();
      await expect(w.queryByText(/so it stays connected/)).toBeNull();
      await expect(w.queryByRole('button', { name: 'Disconnect Google' })).toBeNull();
      await expect(w.getByRole('button', { name: 'Connect Apple' })).toBeVisible();
    }
  },
};

const draft: UnsentDraft = {
  label: 'Mascoma Lake',
  openedAtMs: new Date(2027, 0, 16, 11, 52).getTime(),
  post: 'new',
};
const signedOut = fn();
const openedDraft = fn();

/**
 * 7.15: signing out over an unsent draft. Sign out asks first; Tab walks Open the draft → Cancel →
 * Sign out; Esc closes and focus returns to Sign out.
 */
export const SignOutUnsentDraft: Story = {
  args: {} as never,
  globals: { mode: 'dark' },
  render: function Render() {
    const [open, setOpen] = useState(false);
    return (
      <div className="h-[56rem]">
        <SettingsFrame
          section="account"
          person={PERSON}
          signOutOpen={open}
          onNavigate={() => {}}
          onSignOut={() => setOpen(true)}
        >
          {account()}
        </SettingsFrame>
        <SignOutDialog
          draft={open ? draft : null}
          busy={false}
          now={NOW}
          onOpenChange={setOpen}
          onSignOut={() => {
            signedOut();
            setOpen(false);
          }}
          onOpenDraft={(d) => {
            openedDraft(d);
            setOpen(false);
          }}
        />
      </div>
    );
  },
  play: async ({ canvasElement }) => {
    const out = within(canvasElement).getByRole('button', { name: 'Sign out' });
    out.focus();
    await userEvent.keyboard('{Enter}');
    const dialog = await waitFor(() =>
      must(document.querySelector<HTMLElement>('[role="dialog"]')),
    );
    await expect(within(dialog).getByText(/started today at 11:52 AM/)).toBeInTheDocument();
    await expect(out).toHaveAttribute('aria-pressed', 'true');
    await expect(signedOut).not.toHaveBeenCalled();
    // The dialog puts its opening focus inside a beat after it mounts; let it land, so it can't
    // take focus back from the draft below.
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    // The tab order: the draft, Cancel, then the red Sign out.
    const openDraft = within(dialog).getByRole('button', { name: 'Open the draft' });
    openDraft.focus();
    await userEvent.tab();
    await expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await userEvent.tab();
    const confirm = within(dialog).getByRole('button', { name: 'Sign out' });
    await expect(confirm).toHaveFocus();
    await expect(confirm).toHaveAttribute('data-armed');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
    await waitFor(() => expect(out).toHaveFocus());
    // Again, and this time out.
    await userEvent.keyboard('{Enter}');
    const again = await waitFor(() => must(document.querySelector<HTMLElement>('[role="dialog"]')));
    await userEvent.click(within(again).getByRole('button', { name: 'Sign out' }));
    await expect(signedOut).toHaveBeenCalledTimes(1);
  },
};

const BIO =
  'Lunchtime skater out of Hanover. Mostly Mascoma and Crystal, the odd pond when the wind has been kind.';

/** A stand-in photo (no real face): drawn inline, so the story never waits on the network. */
const PHOTO = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80"><rect width="80" height="80" fill="#7f97a8"/><circle cx="40" cy="31" r="14" fill="#d9e2e8"/><ellipse cx="40" cy="74" rx="26" ry="20" fill="#d9e2e8"/></svg>',
)}`;

function profileWithPhoto(photo: Partial<ProfilePhotoProps>, container: HTMLElement | null) {
  return (
    <ProfileSection
      town="Hanover, NH"
      bio={BIO}
      isPublic
      canGoPublic
      onSaveTown={async () => {}}
      onSaveBio={async () => {}}
      onPublicChange={() => {}}
      photo={
        <ProfilePhoto
          name={KATE.name}
          imageUrl={undefined}
          busy={null}
          error={null}
          offline={false}
          onChange={() => {}}
          onRemove={async () => true}
          container={container}
          {...photo}
        />
      }
    />
  );
}

/** 7.4: your profile — every field saves itself; no photo yet, so the initials and Change photo. */
export const YourProfile: Story = {
  args: {} as never,
  render: () => <Frame section="profile">{profileWithPhoto({}, null)}</Frame>,
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      await expect(within(q).queryByRole('button', { name: /Save/ })).toBeNull();
      await expect(within(q).getByRole('switch', { name: 'Public profile' })).toBeChecked();
      await expect(within(q).getByRole('img', { name: 'Your photo' })).toHaveTextContent('KD');
      await expect(within(q).queryByRole('button', { name: 'Remove photo' })).toBeNull();
    }
  },
};

const removePhoto = fn(async () => true);

/**
 * 7.4 with a photo: Change photo is the section's first stop after the list; Remove photo asks
 * first, and Esc backs out with the photo kept and focus back on Remove photo.
 */
export const YourProfilePhoto: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="56rem">
      {(_mode, container) => (
        <SettingsFrame
          section="profile"
          person={{ ...PERSON, imageUrl: PHOTO }}
          onNavigate={() => {}}
          onSignOut={() => {}}
        >
          {profileWithPhoto({ imageUrl: PHOTO, onRemove: removePhoto }, container)}
        </SettingsFrame>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    removePhoto.mockClear();
    const quad = must(quads(canvasElement)[0]);
    // The list's last row, then Tab: the first thing in the section is Change photo.
    within(quad).getByRole('button', { name: 'Sign out' }).focus();
    await userEvent.tab();
    await expect(within(quad).getByRole('button', { name: 'Change photo' })).toHaveFocus();
    await userEvent.tab();
    const remove = within(quad).getByRole('button', { name: 'Remove photo' });
    await expect(remove).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    const dialog = await waitFor(() =>
      must(quad.querySelector<HTMLElement>('[role="alertdialog"]')),
    );
    await expect(dialog).toHaveTextContent('Remove your photo?');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(quad.querySelector('[role="alertdialog"]')).toBeNull());
    await waitFor(() => expect(remove).toHaveFocus());
    await expect(removePhoto).not.toHaveBeenCalled();
  },
};

/** 7.4's photo states: going up (dark), refused (light), and offline under each. */
export const YourProfilePhotoStates: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="44rem">
      {(mode, container) => (
        <div className="flex flex-col gap-(--space-8) p-(--space-8)">
          {profileWithPhoto(
            mode === 'dark'
              ? { imageUrl: PHOTO, busy: 'uploading' }
              : { imageUrl: PHOTO, error: 'Your photo wasn’t saved. Try again in a moment.' },
            container,
          )}
          <ProfilePhoto
            name={KATE.name}
            imageUrl={PHOTO}
            busy={null}
            error={null}
            offline
            onChange={() => {}}
            onRemove={async () => true}
            container={container}
          />
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const [dark, light] = quads(canvasElement).map((q) => must(q));
    const changes = within(must(dark)).getAllByRole('button', { name: 'Change photo' });
    await expect(changes[0]).toHaveAttribute('aria-busy', 'true');
    await expect(changes[1]).toBeDisabled();
    await expect(within(must(light)).getByRole('alert')).toHaveTextContent('wasn’t saved');
    await expect(within(must(light)).getByText(/You’re offline/)).toBeInTheDocument();
  },
};

const ATTR = 'Powered by Geoapify | © OpenStreetMap contributors';
const SUGGESTIONS: AddressSuggestion[] = [
  { label: '14 School Street, Hanover, NH 03755, USA', lat: 43.7, lng: -72.29 },
  { label: '14 School Street, Lebanon, NH 03766, USA', lat: 43.64, lng: -72.25 },
  { label: '14 School Street, Enfield, NH 03748, USA', lat: 43.64, lng: -72.14 },
  { label: '14 Schoolhouse Road, Canaan, NH 03741, USA', lat: 43.66, lng: -72.01 },
];

function home(over: Partial<HomeSectionProps> = {}): HomeSectionProps {
  return {
    view: 'summary',
    hasHome: true,
    bands: [30, 60, 90],
    zones: 'ready',
    address: '',
    onAddressChange: () => {},
    lookup: { state: 'idle', attribution: ATTR },
    chosen: null,
    onPick: () => {},
    locate: 'idle',
    saving: false,
    onUseLocation: () => {},
    onSave: () => {},
    onClear: () => {},
    onEdit: () => {},
    onCancel: () => {},
    ...over,
  };
}

const travel = {
  days: travelDays(NOW),
  until: travelDays(NOW)[7]?.value ?? '',
  onUntilChange: () => {},
  onOpen: () => {},
  onStart: () => {},
};

/** 7.5: home set, with traveling (when the server holds a temporary base). */
export const Home: Story = {
  args: {} as never,
  render: () => (
    <Frame section="home">
      <HomeSection {...home({ travel })} />
    </Frame>
  ),
};

/** Home set, and its 30 and 60 minute zones couldn't be worked out: which alerts that costs. */
export const HomeZonesMissing: Story = {
  args: {} as never,
  render: () => (
    <Frame section="home">
      <HomeSection {...home({ zones: 'missing' })} />
    </Frame>
  ),
};

/** 7.6: no home yet, and no address provider on — current location is the way. */
export const HomeNotSet: Story = {
  args: {} as never,
  render: () => (
    <Frame section="home">
      <HomeSection {...home({ hasHome: false, lookup: { state: 'off' } })} />
    </Frame>
  ),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      await expect(within(q).queryByRole('combobox')).toBeNull();
      await expect(
        within(q).getByRole('button', { name: 'Use my current location' }),
      ).toBeInTheDocument();
    }
  },
};

const picked = fn();

/**
 * 7.18: changing home by typed address. ↓↑ move through the suggestions, Enter takes the lit one,
 * Esc closes the list; the provider's attribution sits under them.
 */
export const ChangeHome: Story = {
  args: {} as never,
  globals: { mode: 'dark' },
  render: function Render() {
    const [address, setAddress] = useState('14 School');
    const [chosen, setChosen] = useState<AddressSuggestion | null>(null);
    const lookup: AddressLookup =
      chosen === null && address.trim().length >= 3
        ? { state: 'ok', attribution: ATTR, suggestions: SUGGESTIONS }
        : { state: 'idle', attribution: ATTR };
    return (
      <div className="h-[56rem]">
        <SettingsFrame section="home" person={PERSON} onNavigate={() => {}} onSignOut={() => {}}>
          <HomeSection
            {...home({
              view: 'edit',
              address,
              lookup,
              chosen,
              onAddressChange: (v) => {
                setChosen(null);
                setAddress(v);
              },
              onPick: (s) => {
                picked(s);
                setChosen(s);
                setAddress(s.label);
              },
            })}
          />
        </SettingsFrame>
      </div>
    );
  },
  play: async ({ canvasElement }) => {
    const input = within(canvasElement).getByRole('combobox');
    await waitFor(() => expect(input).toHaveFocus());
    const list = within(canvasElement).getByRole('listbox');
    await expect(
      canvasElement.querySelector('[data-slot="geocoder-attribution"]'),
    ).toHaveTextContent(ATTR);
    await expect(within(canvasElement).getByRole('link', { name: 'Geoapify' })).toHaveAttribute(
      'href',
      'https://www.geoapify.com/',
    );
    await expect(within(list).getAllByRole('option')[0]).toHaveAttribute('aria-selected', 'true');
    await userEvent.keyboard('{ArrowDown}{ArrowDown}');
    await expect(within(list).getAllByRole('option')[2]).toHaveAttribute('aria-selected', 'true');
    await userEvent.keyboard('{ArrowUp}');
    await expect(within(list).getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true');
    await userEvent.keyboard('{Escape}');
    await expect(within(canvasElement).queryByRole('listbox')).toBeNull();
    await userEvent.keyboard('{ArrowDown}');
    await expect(within(canvasElement).getByRole('listbox')).toBeInTheDocument();
    await userEvent.keyboard('{Enter}');
    await expect(picked).toHaveBeenCalledWith(SUGGESTIONS[0]);
    await expect(input).toHaveValue(SUGGESTIONS[0]?.label);
    await expect(
      within(canvasElement).getByRole('button', { name: 'Save home' }),
    ).not.toHaveAttribute('data-disabled');
    await expectOrRuleSpacing(canvasElement);
  },
};

/** 7.19: a temporary base until a date. */
export const Traveling: Story = {
  args: {} as never,
  render: () => (
    <Frame section="home">
      <HomeSection
        {...home({
          view: 'travel',
          travel,
          address: 'Mountain Road, Stowe, VT 05672',
          chosen: { label: 'Mountain Road, Stowe, VT 05672', lat: 44.47, lng: -72.7 },
        })}
      />
    </Frame>
  ),
};

/** 7.7, 7.8: notifications, in the board's four groups, then the channels. */
export const Notifications: Story = {
  args: {} as never,
  render: () => (
    <Frame section="notifications" height="94rem">
      <NotificationsSection
        prefs={{
          ...NOTIFICATION_PREF_DEFAULTS,
          nearbyReportDigest: true,
          greatReportNearby: true,
          thinIceReport: true,
          reportRated: false,
        }}
        channels={{ push: true, email: true }}
        allRadius={30}
        greatRadius={90}
        hasHome
        zones="ready"
        onPrefChange={() => {}}
        onRadiusChange={() => {}}
        onChannelChange={() => {}}
      />
    </Frame>
  ),
};

/** 7.9: reports and tracks — Strava connected (its own lockup), no word on Garmin yet. */
export const ReportsAndTracks: Story = {
  args: {} as never,
  render: () => (
    <Frame section="reporting" height="60rem">
      <ReportingSection
        showPutIn
        excludeTracks={false}
        strava="connected"
        stravaSince={new Date(2026, 11, 3).getTime()}
        stravaUrl="https://www.strava.com/dashboard"
        canConnect
        stravaBusy={false}
        stravaFailed={false}
        onShowPutInChange={() => {}}
        onExcludeTracksChange={() => {}}
        onConnectStrava={() => {}}
        onDisconnectStrava={() => {}}
      />
    </Frame>
  ),
};

/**
 * 7.9, unconnected: our Connect button around Strava's wordmark (D489), at the small button's
 * height and the controls' corners, in Strava's orange.
 */
export const ConnectStrava: Story = {
  args: {} as never,
  render: () => (
    <Frame section="reporting" height="60rem">
      <ReportingSection
        showPutIn
        excludeTracks
        strava="not-connected"
        stravaSince={null}
        canConnect
        stravaBusy={false}
        stravaFailed={false}
        onShowPutInChange={() => {}}
        onExcludeTracksChange={() => {}}
        onConnectStrava={() => {}}
        onDisconnectStrava={() => {}}
      />
    </Frame>
  ),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      const button = within(q).getByRole('button', { name: 'Connect with Strava' });
      await waitFor(() => expect(button.getBoundingClientRect().height).toBeGreaterThan(0));
      const style = getComputedStyle(button);
      // Our small button's height, not Strava's 48 px file scaled to 36: the same token Disconnect uses.
      const small = parseFloat(style.getPropertyValue('--size-btn-sm')) * rootPx();
      await expect(Math.abs(button.getBoundingClientRect().height - small)).toBeLessThan(0.5);
      // Our controls' corners, never Strava's rounded ones.
      await expect(style.borderTopLeftRadius).toBe(
        style.getPropertyValue('--corner-control').trim(),
      );
      await expect(style.backgroundColor).toBe('rgb(252, 82, 0)');
      await expect(style.color).toBe('rgb(255, 255, 255)');
      // Strava's wordmark whole: its own proportions, inside the button.
      const mark = must(button.querySelector<SVGSVGElement>('[data-slot="strava-wordmark"]'));
      const box = mark.getBoundingClientRect();
      await expect(Math.abs(box.width / box.height - 87.16 / 16.919)).toBeLessThan(0.05);
      await expect(box.height).toBeLessThan(button.getBoundingClientRect().height);
      await expect(within(q).queryByRole('img', { name: 'Connect with Strava' })).toBeNull();
      await tilesMatch(q);
    }
  },
};

/**
 * 7.9, invited to neither: both read coming soon with no button, each under the tile it has in every
 * other state.
 */
export const StravaComingSoon: Story = {
  args: {} as never,
  render: () => (
    <Frame section="reporting" height="60rem">
      <ReportingSection
        showPutIn
        excludeTracks={false}
        strava="soon"
        stravaSince={null}
        canConnect
        stravaBusy={false}
        stravaFailed={false}
        onShowPutInChange={() => {}}
        onExcludeTracksChange={() => {}}
        onConnectStrava={() => {}}
        onDisconnectStrava={() => {}}
      />
    </Frame>
  ),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      const w = within(q);
      await expect(w.getAllByText('Coming soon')).toHaveLength(2);
      await expect(w.queryByRole('button', { name: 'Connect with Strava' })).toBeNull();
      // The words are dim; the tiles aren't.
      await expect(getComputedStyle(w.getByText('Strava')).color).toBe(
        getComputedStyle(w.getByText('Garmin Connect™')).color,
      );
      await tilesMatch(q);
    }
  },
};

const watchContinue = fn();
const watchDisconnect = fn(async () => true);
const garminRow = (view: WatchRowProps['view']): WatchRowProps => ({
  provider: 'garmin',
  view,
  canConnect: true,
  connecting: false,
  disconnecting: false,
  onContinue: watchContinue,
  onCancel: fn(),
  onDisconnect: watchDisconnect,
});

function GarminFrame({ view }: { view: WatchRowProps['view'] }) {
  return (
    <SkaterPair height="64rem">
      {(_mode, container) => (
        <SettingsFrame
          section="reporting"
          person={PERSON}
          onNavigate={() => {}}
          onSignOut={() => {}}
        >
          <ReportingSection
            showPutIn
            excludeTracks={false}
            strava="connected"
            stravaSince={new Date(2026, 11, 3).getTime()}
            stravaUrl="https://www.strava.com/dashboard"
            canConnect
            stravaBusy={false}
            stravaFailed={false}
            onShowPutInChange={() => {}}
            onExcludeTracksChange={() => {}}
            onConnectStrava={() => {}}
            onDisconnectStrava={() => {}}
            watch={garminRow(view)}
            container={container}
          />
        </SettingsFrame>
      )}
    </SkaterPair>
  );
}

/**
 * The two tiles, Strava's and the maker's: the same square, one above the other, and neither dimmed or
 * recolored by its row, whatever its state.
 */
async function tilesMatch(q: HTMLElement) {
  const strava = must(q.querySelector<HTMLElement>('[data-slot="strava-tile"]'));
  const garmin = must(q.querySelector<HTMLElement>('[data-slot="watch-tile"]'));
  await waitFor(() => expect(garmin.getBoundingClientRect().width).toBeGreaterThan(0));
  const a = strava.getBoundingClientRect();
  const b = garmin.getBoundingClientRect();
  await expect(Math.abs(a.width - a.height)).toBeLessThan(0.5);
  await expect(Math.abs(b.width - b.height)).toBeLessThan(0.5);
  await expect(Math.abs(a.width - b.width)).toBeLessThan(0.5);
  await expect(Math.abs(a.left - b.left)).toBeLessThan(0.5);
  await expect(b.width).toBe(44);
  await expect(undimmed(garmin)).toBe(true);
  // Strava's is a filled tile too: its white mark whole on its orange, no outline, in every state.
  const mark = must(strava.querySelector<SVGSVGElement>('[data-slot="strava-mark"]'));
  await expect(undimmed(mark)).toBe(true);
  await expect(getComputedStyle(must(mark.querySelector('path'))).fill).toBe('rgb(255, 255, 255)');
  const drawn = getComputedStyle(strava);
  await expect(drawn.backgroundColor).toBe('rgb(252, 82, 0)');
  await expect(drawn.borderTopWidth).toBe('0px');
  await expect(drawn.borderTopLeftRadius).toBe('15.625%');
  const m = mark.getBoundingClientRect();
  await expect(Math.abs(m.width / m.height - 17.08 / 24)).toBeLessThan(0.01);
  await expect(m.top > a.top && m.bottom < a.bottom).toBe(true);
  // Each tile starts level with its row's name.
  for (const tile of [strava, garmin]) {
    const name = must(tile.nextElementSibling?.firstElementChild);
    await expect(
      Math.abs(name.getBoundingClientRect().top - tile.getBoundingClientRect().top),
    ).toBeLessThan(1);
  }
}

/**
 * 7.9, invited to connect Garmin (board 1, ready): Strava and Garmin Connect as matching filled
 * tiles, and *Connect*.
 */
export const GarminReady: Story = {
  args: {} as never,
  render: () => <GarminFrame view={{ kind: 'ready', available: true }} />,
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      const w = within(q);
      await expect(w.getByText('Garmin Connect™')).toBeVisible();
      await expect(w.getByText('Not connected')).toBeVisible();
      await expect(w.getByRole('button', { name: 'Connect' })).toBeVisible();
      await expect(w.queryByText('Coming soon')).toBeNull();
      // The maker's name in its own case: never uppercased by a style.
      await expect(getComputedStyle(w.getByText('Garmin Connect™')).textTransform).toBe('none');
      await tilesMatch(q);
    }
  },
};

/** 7.9, connected (board 1, connected): when, what comes in, and *Disconnect*. */
export const GarminConnected: Story = {
  args: {} as never,
  render: () => (
    <GarminFrame
      view={{ kind: 'connected', since: new Date(2027, 0, 9).getTime(), accountName: null }}
    />
  ),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      const w = within(q);
      await expect(w.getByText('Connected · Since January 9, 2027')).toBeVisible();
      await expect(
        w.getByText(/A skate only goes public if you post a report from it/),
      ).toBeVisible();
      await expect(w.getAllByRole('button', { name: 'Disconnect' })).toHaveLength(2);
      await tilesMatch(q);
    }
  },
};

/** 7.9, before and after connecting: the paragraph wraps the same, and Connect keeps to the right. */
export const GarminRowsAlike: Story = {
  args: {} as never,
  globals: { mode: 'dark' },
  render: () => (
    <>
      <GarminFrame view={{ kind: 'ready', available: true }} />
      <GarminFrame
        view={{ kind: 'connected', since: new Date(2027, 0, 9).getTime(), accountName: null }}
      />
    </>
  ),
  play: async ({ canvasElement }) => {
    const rows = [
      ...canvasElement.querySelectorAll<HTMLElement>('[data-attr="settings-watch-garmin"]'),
    ];
    const [ready, connected] = [must(rows[0]), must(rows.at(-1))];
    const words = (row: HTMLElement) =>
      within(row)
        .getByText(/A skate only goes public if you post a report from it/)
        .getBoundingClientRect();
    await expect(Math.abs(words(ready).width - words(connected).width)).toBeLessThan(0.5);
    await expect(words(ready).height).toBe(words(connected).height);
    const right = (row: HTMLElement, name: string) =>
      within(row).getByRole('button', { name }).getBoundingClientRect().right;
    await expect(Math.abs(right(ready, 'Connect') - right(connected, 'Disconnect'))).toBeLessThan(
      0.5,
    );
  },
};

/** 7.9, Connect pressed (board 2): the explainer before Garmin's own sign-in. */
export const GarminExplainer: Story = {
  args: {} as never,
  globals: { mode: 'dark' },
  render: () => <GarminFrame view={{ kind: 'ready', available: true }} />,
  play: async ({ canvasElement }) => {
    watchContinue.mockClear();
    const quad = must(quads(canvasElement)[0]);
    await userEvent.click(within(quad).getByRole('button', { name: 'Connect' }));
    const dialog = await waitFor(() => must(quad.querySelector<HTMLElement>('[role="dialog"]')));
    const w = within(dialog);
    const title = w.getByRole('heading', { name: 'Bring your watch’s skates into Gli' });
    await waitFor(() => expect(title).toBeVisible());
    await expect(getComputedStyle(title).textTransform).toBe('none');
    // The explainer's pair keeps its own, larger size.
    for (const tile of dialog.querySelectorAll(
      '[data-slot="gli-tile"], [data-slot="watch-tile"]',
    )) {
      await expect(tile.getBoundingClientRect().width).toBe(88);
    }
    for (const head of [
      'What we get',
      'What we throw away',
      'What other skaters see',
      'How to stop',
    ]) {
      await expect(w.getByText(head)).toBeVisible();
    }
    await expect(w.getByText(/is deleted the moment it arrives/)).toBeVisible();
    await expect(w.getByText(/New activities stop coming in right away/)).toBeVisible();
    // The last point has no rule, and the space under it that the first has over it.
    const points = must(w.getByText('How to stop').parentElement?.parentElement);
    await expect(getComputedStyle(points).borderBottomWidth).toBe('0px');
    await expect(getComputedStyle(points).paddingBottom).toBe(
      getComputedStyle(must(points.parentElement)).marginTop,
    );
    await expect(w.getByText(/trademarks of Garmin Ltd\. or its subsidiaries/)).toBeVisible();
    await expect(w.getByRole('button', { name: 'Not now' })).toBeVisible();
    await userEvent.click(w.getByRole('button', { name: /Continue/ }));
    await expect(watchContinue).toHaveBeenCalledTimes(1);
  },
};

/** 7.9, Disconnect pressed: the question first. */
export const GarminDisconnect: Story = {
  args: {} as never,
  globals: { mode: 'dark' },
  render: () => <GarminFrame view={{ kind: 'connected', since: null, accountName: null }} />,
  play: async ({ canvasElement }) => {
    watchDisconnect.mockClear();
    const quad = must(quads(canvasElement)[0]);
    const row = must(quad.querySelector<HTMLElement>('[data-attr="settings-watch-garmin"]'));
    await userEvent.click(within(row).getByRole('button', { name: 'Disconnect' }));
    const ask = await waitFor(() => must(quad.querySelector<HTMLElement>('[role="alertdialog"]')));
    await expect(ask).toHaveTextContent('Disconnect Garmin Connect?');
    await expect(ask).toHaveTextContent('Reports you’ve already posted keep their tracks.');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(quad.querySelector('[role="alertdialog"]')).toBeNull());
    await expect(watchDisconnect).not.toHaveBeenCalled();
  },
};

/** 7.9, not invited to Garmin: the row waits, under the tile and the name it keeps once it's open. */
export const GarminComingSoon: Story = {
  args: {} as never,
  render: () => <GarminFrame view={{ kind: 'soon' }} />,
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      const w = within(q);
      await expect(w.getByText('Not available yet')).toBeVisible();
      await expect(w.getByText('Coming soon')).toBeVisible();
      await expect(getComputedStyle(w.getByText('Garmin Connect™')).textTransform).toBe('none');
      await tilesMatch(q);
    }
  },
};

/** 7.10: blocked people. */
export const BlockedPeople: Story = {
  args: {} as never,
  render: () => (
    <Frame section="blocked">
      <BlockedSection
        people={[
          { userId: 'u1', username: 'dfortin', displayName: 'Dale Fortin' },
          { userId: 'u2', username: 'jwhitcomb', displayName: 'Jess Whitcomb' },
        ]}
        pending={new Set()}
        onUnblock={() => {}}
      />
    </Frame>
  ),
};

const supportSent = fn();

/** The form over the words its page would hold. */
function SupportForm() {
  const [topic, setTopic] = useState<SupportTopic | null>(null);
  const [body, setBody] = useState('');
  return (
    <SupportSection
      replyTo="kate@donovan.net"
      state="idle"
      topic={topic}
      body={body}
      onTopicChange={setTopic}
      onBodyChange={setBody}
      onSend={(about, message) => supportSent(about, message)}
      onAnother={() => {}}
    />
  );
}

/**
 * 7.11: contact support. Four topics — Feedback is its own door, in the avatar menu — and a failed
 * send is a toast the page says, never a line on the form, so the form holds only what was written.
 */
export const ContactSupport: Story = {
  args: {} as never,
  render: () => (
    <Frame section="support">
      <SupportForm />
    </Frame>
  ),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      const form = must(q.querySelector<HTMLFormElement>('form'));
      await expect(form).toHaveClass('ph-no-capture');
      const topics = must(form.querySelector('fieldset')).querySelectorAll('button');
      await expect([...topics].map((b) => b.textContent)).toEqual([
        'Bug report',
        'Safety concern',
        'Account / appeal',
        'Something else',
      ]);
      await expect(within(q).queryByRole('alert')).toBeNull();
    }
    const first = must(quads(canvasElement)[0]);
    await userEvent.type(within(first).getByLabelText('Message'), 'The map is off.');
    await userEvent.click(within(first).getByRole('button', { name: 'Send' }));
    await expect(supportSent).toHaveBeenCalledWith('other', 'The map is off.');
  },
};

const exportsList = [
  {
    exportId: 'x1',
    status: 'ready' as const,
    requestedAt: new Date(2027, 0, 4).getTime(),
    expiresAt: new Date(2027, 1, 3).getTime(),
    sizeBytes: 48 * 1024 * 1024,
    url: '#',
  },
  {
    exportId: 'x0',
    status: 'ready' as const,
    requestedAt: new Date(2026, 10, 20).getTime(),
    expiresAt: new Date(2026, 11, 20).getTime(),
    expired: true,
    url: null,
  },
];

/** The pane with its usage-analytics switch live (B07-4): off until a yes. */
function DataLive({ pending, initialOn = false }: { pending: boolean; initialOn?: boolean }) {
  const [on, setOn] = useState(initialOn);
  return (
    <DataSection
      analytics={pending ? undefined : { on, busy: false, onChange: setOn }}
      exports={exportsList}
      deletionRequestedAt={pending ? new Date(2027, 0, 13).getTime() : undefined}
      exportBusy={false}
      deleteBusy={false}
      onExport={() => {}}
      onDelete={() => {}}
      onCancelDeletion={() => {}}
    />
  );
}

const data = (pending: boolean) => <DataLive pending={pending} />;

/** 7.12, 7.13: data and account; Delete arms a red second step. */
export const DataAndAccount: Story = {
  args: {} as never,
  render: () => (
    <Frame section="data" height="64rem">
      {data(false)}
    </Frame>
  ),
  play: async ({ canvasElement }) => {
    const q = must(quads(canvasElement)[0]);
    // Usage analytics: off until the skater says yes, and the switch says so either way.
    const analytics = within(q).getByRole('switch', { name: 'Share usage analytics' });
    await expect(analytics).not.toBeChecked();
    await userEvent.click(analytics);
    await expect(analytics).toBeChecked();
    await userEvent.click(analytics);
    await expect(analytics).not.toBeChecked();
    const del = within(q).getByRole('button', { name: 'Delete my account' });
    // Never red at rest.
    await expect(del).not.toHaveAttribute('data-armed');
    await userEvent.click(del);
    await expect(within(q).getByRole('button', { name: 'Yes, delete my account' })).toHaveAttribute(
      'data-armed',
    );
    await userEvent.click(within(q).getByRole('button', { name: 'Never mind' }));
  },
};

/**
 * The usage-analytics switch at a phone's width, on (a yes) — the pane alone, as the phone's
 * Settings shows it. No play: a still for review.
 */
export const UsageAnalyticsPhone: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="52.75rem">
      {() => (
        // The pane column's own spacing (`SettingsFrame`'s section), at a phone's width.
        <div className="flex h-full w-[24.375rem] flex-col gap-(--space-8) overflow-hidden px-4 py-5">
          <DataLive pending={false} initialOn />
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      await expect(within(q).getByRole('switch', { name: 'Share usage analytics' })).toBeChecked();
    }
  },
};

/** 7.14: deletion pending. */
export const DeletionPending: Story = {
  args: {} as never,
  render: () => (
    <Frame section="data" leaving height="60rem">
      {data(true)}
    </Frame>
  ),
};

/** 7.16: About, signed in (the shell's top bar is the shell's). */
export const About: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="50rem">
      {() => (
        <AboutView
          counts={[
            { state: 'ME', stateName: 'Maine', known: 5902, active: 341 },
            { state: 'NH', stateName: 'New Hampshire', known: 2614, active: 412 },
            { state: 'MA', stateName: 'Massachusetts', known: 2240, active: 96 },
            { state: 'VT', stateName: 'Vermont', known: 1873, active: 287 },
          ]}
          onNavigate={() => {}}
        />
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      for (const link of within(q).getAllByRole('link', { name: /opens in a new tab/ })) {
        await expect(link).toHaveAttribute('target', '_blank');
      }
      // What "active" means is what Gli does with a lake, never that it recommends one (D3).
      await expect(within(q).getByText(/^Every lake we know about/)).toHaveTextContent(
        /are the ones we show first and notify about\.$/,
      );
      await expect(within(q).queryByText(/recommend/i)).toBeNull();
      // And where its reports are no guarantee, the "never" is on the line with the "safe", on phones too.
      const never = within(q).getByText(/^never a guarantee that ice is safe\.$/);
      const words = must(never.closest('p'));
      for (const width of [328, 358, words.offsetWidth]) {
        words.style.width = `${width}px`;
        await expect(drawnLines(never)).toEqual(['never a guarantee that ice is safe.']);
      }
      words.style.width = '';
      await expectEmailLine(q);
    }
  },
};

/** Everyone's line, after the links: the address as a mail link, in the row step like the help. */
async function expectEmailLine(q: HTMLElement) {
  const line = must(q.querySelector<HTMLElement>('[data-slot="about-email"]'));
  await expect(line.textContent).toBe('Questions or ideas? Email support@skate.report');
  await expect(within(line).getByRole('link', { name: 'support@skate.report' })).toHaveAttribute(
    'href',
    'mailto:support@skate.report',
  );
  // Right after the links list.
  await expect(line.previousElementSibling?.tagName).toBe('UL');
}

/** The address field alone: what a failed lookup says. */
export const AddressFailed: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="12rem">
      {() => (
        <div className="p-(--space-5)">
          <AddressField
            label="Home address"
            hint="We work out your drive-time zones from it."
            value="14 School"
            onValueChange={() => {}}
            lookup={{ state: 'error', attribution: null }}
            onPick={() => {}}
          />
        </div>
      )}
    </SkaterPair>
  ),
};
