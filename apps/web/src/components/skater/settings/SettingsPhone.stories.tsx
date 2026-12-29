import { NOTIFICATION_PREF_DEFAULTS } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { type ReactNode, useState } from 'react';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';

import {
  expectControlsInside,
  expectNoSidewaysScroll,
  must,
  phoneScreen,
  rootPx,
} from '../../kit/storyKit';
import { AccountSection } from './AccountSection';
import { AddressField } from './AddressField';
import { NotificationsSection } from './NotificationsSection';
import { ProfilePhoto } from './ProfilePhoto';
import { ReportingSection } from './ReportingSection';
import { SettingsFrame } from './SettingsFrame';
import type { SettingsSection } from './sections';
import { WatchExplainer } from './WatchExplainer';

/**
 * Settings on a phone: 320 px across, worked by a finger. The list is one page and a section is
 * another; each has the whole width, and nothing in either runs off it.
 */
const meta = {
  title: 'Skater/Settings on a phone',
  tags: ['!dev'],
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** The longest a name, a handle and an address run in practice. */
const LONG = {
  name: 'Christopher Montgomery-Vandenberg',
  username: 'christopher_mv_longhandle',
  email: 'christopher.montgomery-vandenberg@universityhospital.example.org',
};

const navigate = fn<(href: string) => void>();
const back = fn();
const signOut = fn();

function Page({ section, children }: { section: SettingsSection | null; children?: ReactNode }) {
  return (
    <main data-testid="page" className="h-dvh overflow-y-auto bg-bg">
      <SettingsFrame
        section={section}
        person={LONG}
        onNavigate={navigate}
        onBack={back}
        onSignOut={signOut}
      >
        {children ?? <p>Section</p>}
      </SettingsFrame>
    </main>
  );
}

const page = (root: HTMLElement) => within(root).getByTestId('page');

async function fits(root: HTMLElement) {
  await expectNoSidewaysScroll(page(root));
  await expectControlsInside(page(root), page(root));
}

/** The list alone: every section, About and Sign out, each a thumb's row. */
export const List: Story = {
  render: () => <Page section={null} />,
  play: async ({ canvasElement }) => {
    await phoneScreen(320, 568);
    await waitFor(() =>
      expect(within(canvasElement).getByRole('heading', { name: 'Settings' })).toBeVisible(),
    );
    await expect(within(canvasElement).getByText('Section')).not.toBeVisible();
    const nav = within(canvasElement).getByRole('navigation', { name: 'Settings' });
    const rows = within(nav).getAllByRole('link');
    await expect(rows).toHaveLength(9);
    for (const row of [...rows, within(nav).getByRole('button', { name: 'Sign out' })]) {
      const box = row.getBoundingClientRect();
      await expect(box.height).toBeGreaterThanOrEqual(2.75 * rootPx());
      await expect(box.width).toBeGreaterThan(280);
      // Nothing is open here, so no row is the current one.
      await expect(row).not.toHaveAttribute('aria-current');
    }
    await fits(canvasElement);
    await userEvent.click(within(nav).getByRole('link', { name: 'Notifications' }));
    await expect(navigate).toHaveBeenCalledWith('/settings/notifications');
    await userEvent.click(within(nav).getByRole('button', { name: 'Sign out' }));
    await expect(signOut).toHaveBeenCalled();
  },
};

/** What's drawn on each line of `el`'s text. */
function lines(el: Element): string[] {
  const out: string[] = [];
  let top = Number.NEGATIVE_INFINITY;
  const text = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  while (text.nextNode()) {
    const node = text.currentNode as Text;
    for (let i = 0; i < node.data.length; i++) {
      const range = document.createRange();
      range.setStart(node, i);
      range.setEnd(node, i + 1);
      const box = range.getBoundingClientRect();
      if (box.top > top + box.height / 2) {
        out.push('');
        top = box.top;
      }
      out.push((out.pop() ?? '') + node.data[i]);
    }
  }
  return out;
}

/** A section fills the screen, with the way back to the list over it. */
export const Section: Story = {
  render: () => (
    <Page section="account">
      <AccountSection
        name={LONG.name}
        username={LONG.username}
        email={LONG.email}
        strava="connected"
        changingEmail={false}
        onViewProfile={() => {}}
        onChangeEmail={() => {}}
        onManageConnections={() => {}}
      />
    </Page>
  ),
  play: async ({ canvasElement }) => {
    await phoneScreen(320, 568);
    const link = within(canvasElement).getByRole('link', { name: 'Back to Settings' });
    await waitFor(() => expect(link).toBeVisible());
    await expect(within(canvasElement).queryByRole('navigation', { name: 'Settings' })).toBeNull();
    await fits(canvasElement);
    // The label over its value, and the value inside the screen, however long it runs.
    for (const row of canvasElement.querySelectorAll('[data-slot="settings-row"]')) {
      const label = must(row.querySelector('dt')).getBoundingClientRect();
      const value = must(row.querySelector('dd'));
      await expect(value.getBoundingClientRect().top).toBeGreaterThanOrEqual(label.bottom);
      await expect(value.scrollWidth).toBeLessThanOrEqual(value.clientWidth + 1);
    }
    // An address too long for one line breaks where it can be read: after the @, at a dot.
    const address = lines(within(canvasElement).getByText(LONG.email));
    await expect(address.length).toBeGreaterThan(1);
    await expect(address.join('')).toBe(LONG.email);
    for (const [i, line] of address.slice(1).entries()) {
      await expect(line.startsWith('.') || /[@-]$/.test(must(address[i]))).toBe(true);
    }
    await userEvent.click(link);
    await expect(back).toHaveBeenCalled();
  },
};

/** A photo's two actions: *Remove photo* goes under *Change photo* where they can't share a row. */
export const PhotoActions: Story = {
  render: () => (
    <Page section="profile">
      <ProfilePhoto
        name={LONG.name}
        imageUrl="data:image/gif;base64,R0lGODlhAQABAAAAACw="
        busy={null}
        error={null}
        offline={false}
        onChange={() => {}}
        onRemove={async () => true}
      />
    </Page>
  ),
  play: async ({ canvasElement }) => {
    await phoneScreen(320, 568);
    await waitFor(() => expect(window.innerWidth).toBe(320));
    const remove = within(canvasElement).getByRole('button', { name: 'Remove photo' });
    await expect(remove.getBoundingClientRect().right).toBeLessThanOrEqual(320);
    await fits(canvasElement);
  },
};

/** What a connected account does has the width beside its tile; its badge stands by the name. */
export const ConnectedAccounts: Story = {
  render: () => (
    <Page section="reporting">
      <ReportingSection
        excludeTracks={false}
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
    </Page>
  ),
  play: async ({ canvasElement }) => {
    for (const [width, height] of [
      [390, 844],
      [320, 568],
    ] as const) {
      await phoneScreen(width, height);
      await waitFor(() => expect(window.innerWidth).toBe(width));
      await fits(canvasElement);
      for (const row of canvasElement.querySelectorAll('[data-slot="connected-account"]')) {
        const words = must(row.querySelector('small')).getBoundingClientRect();
        const tile = must(row.firstElementChild).getBoundingClientRect();
        await expect(words.left).toBeGreaterThan(tile.right);
        await expect(words.width).toBeGreaterThan(row.getBoundingClientRect().width * 0.7);
      }
      const badge = within(canvasElement).getByText('Coming soon').getBoundingClientRect();
      const name = within(canvasElement).getByText('Garmin Connect™').getBoundingClientRect();
      await expect(badge.left).toBeGreaterThan(name.left);
      await expect(badge.top).toBeLessThan(name.bottom);
    }
  },
};

/** The Garmin explainer's foot: the trademark line, then both buttons under it, whole. */
export const GarminExplainerFoot: Story = {
  render: () => (
    <WatchExplainer provider="garmin" open busy={false} onOpenChange={() => {}} onContinue={back} />
  ),
  play: async () => {
    const foot = await waitFor(() =>
      must(document.querySelector<HTMLElement>('[data-slot="watch-explainer-foot"]')),
    );
    const mark = must(foot.firstElementChild);
    const buttons = () =>
      within(foot)
        .getAllByRole('button')
        .map((b) => b.getBoundingClientRect());
    // On a laptop the three share a line.
    await expect(mark.getBoundingClientRect().right).toBeLessThan(must(buttons()[0]).left);
    for (const [width, height] of [
      [320, 568],
      [390, 844],
    ] as const) {
      await phoneScreen(width, height);
      await waitFor(() => expect(window.innerWidth).toBe(width));
      const edge = foot.getBoundingClientRect();
      const [notNow, onward] = buttons();
      for (const box of [must(notNow), must(onward)]) {
        await expect(box.left).toBeGreaterThan(edge.left);
        await expect(box.right).toBeLessThan(edge.right);
        await expect(box.top).toBeGreaterThanOrEqual(mark.getBoundingClientRect().bottom);
        await expect(box.top).toBe(must(notNow).top);
      }
    }
  },
};

/** On a laptop both halves stand side by side, and there's no way back to draw. */
export const SectionOnALaptop: Story = {
  render: () => <Page section="account" />,
  play: async ({ canvasElement }) => {
    const nav = within(canvasElement).getByRole('navigation', { name: 'Settings' });
    const section = within(canvasElement).getByRole('region', { name: 'Section' });
    await expect(nav.getBoundingClientRect().right).toBeLessThan(
      section.getBoundingClientRect().left,
    );
    await expect(nav.getBoundingClientRect().width).toBeCloseTo(15.5 * rootPx(), 0);
    await expect(
      within(canvasElement).queryByRole('link', { name: 'Back to Settings' }),
    ).toBeNull();
  },
};

/** The two channels, one over the other: side by side each was a word wide. */
export const Channels: Story = {
  render: () => (
    <Page section="notifications">
      <NotificationsSection
        prefs={{ ...NOTIFICATION_PREF_DEFAULTS, nearbyReportDigest: true, greatReportNearby: true }}
        channels={{ push: true, email: true }}
        allRadius={30}
        greatRadius={90}
        hasHome
        zones="ready"
        onPrefChange={() => {}}
        onRadiusChange={() => {}}
        onChannelChange={() => {}}
      />
    </Page>
  ),
  play: async ({ canvasElement }) => {
    await phoneScreen(320, 568);
    await waitFor(() => {
      const [push, email] = [
        ...must(canvasElement.querySelector('[data-slot="settings-channels"]')).children,
      ].map((el) => el.getBoundingClientRect());
      expect(must(email).top).toBeGreaterThanOrEqual(must(push).bottom);
      expect(must(email).width).toBeGreaterThan(280);
    });
    await fits(canvasElement);
  },
};

const SUGGESTIONS = [
  { label: '14 School Street, Hanover, NH 03755, United States of America', lat: 43.7, lng: -72.3 },
  {
    label: '14 School Street, South Royalton Township, VT 05068, United States of America',
    lat: 43.8,
    lng: -72.5,
  },
];

/** An address's street over its town, no keys to explain, and the list brought up from the keyboard. */
export const Address: Story = {
  render: function Address() {
    const [value, setValue] = useState('');
    return (
      <Page section="home">
        <div className="h-[26rem]" />
        <AddressField
          label="Home address"
          hint="Only you ever see it."
          value={value}
          onValueChange={setValue}
          onPick={(s) => setValue(s.label)}
          lookup={
            value.length >= 3
              ? { state: 'ok', attribution: 'Powered by Geoapify', suggestions: SUGGESTIONS }
              : { state: 'idle', attribution: 'Powered by Geoapify' }
          }
        />
        <div className="h-[40rem] flex-none" />
      </Page>
    );
  },
  play: async ({ canvasElement }) => {
    await phoneScreen(320, 568);
    const input = within(canvasElement).getByRole('combobox');
    await userEvent.type(input, '14 school');
    const options = await within(canvasElement).findAllByRole('option');
    // The field is at the top, so the list has the half of the screen the keyboard leaves.
    await waitFor(() => expect(input.getBoundingClientRect().top).toBeLessThan(80));
    for (const option of options) {
      const [street, town] = [...option.querySelectorAll('span > span')].map((el) =>
        el.getBoundingClientRect(),
      );
      await expect(must(town).top).toBeGreaterThanOrEqual(must(street).bottom);
      await expect(option.getBoundingClientRect().height).toBeGreaterThanOrEqual(2.75 * rootPx());
      await expect(option.scrollWidth).toBeLessThanOrEqual(option.clientWidth);
    }
    await expect(within(canvasElement).queryByText('Choose')).not.toBeVisible();
    await fits(canvasElement);
  },
};
