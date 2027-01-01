import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';

import { must, phoneScreen, rootPx, settled } from '../../kit/storyKit';
import { AvatarMenuView } from '../AvatarMenuView';
import { AnalyticsCard } from '../analytics/AnalyticsAsk';
import { LakeSidebar } from '../lake/LakeSidebar';
import { LatestFrame } from '../latest/LatestFrame';
import { NotificationsMenuView } from '../NotificationsMenuView';
import { StoryRouter } from '../panels/storyRouter';
import { SkaterFrame } from '../SkaterFrame';
import { KATE } from '../storySupport';
import { PhoneLakeSheet } from './PhoneLakeDrawer';
import { PhoneMenuSheetView } from './PhoneMenuSheetView';
import { PhoneSearchView } from './PhoneSearchView';
import { PhoneTabBarView } from './PhoneTabBarView';
import { PhoneTopBarView } from './PhoneTopBarView';

/** The phone's bars and what opens from them, on a phone's own screen (a small one, and by finger). */
const meta = {
  title: 'Skater/Phone shell on a phone',
  tags: ['!dev'],
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const nothing = () => {};
const theme = { theme: 'system' as const, onThemeChange: nothing };

function Bars() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <PhoneTopBarView
        onNavigate={nothing}
        search={
          <PhoneSearchView
            open={false}
            onOpenChange={nothing}
            query=""
            onQueryChange={nothing}
            groups={[]}
            onPick={nothing}
          />
        }
        notifications={
          <NotificationsMenuView
            open={false}
            onOpenChange={nothing}
            unreadCount={3}
            rows={[]}
            canLoadMore={false}
            loadingMore={false}
            onLoadMore={nothing}
            onOpenRow={nothing}
            onNavigate={nothing}
          />
        }
        avatar={
          <PhoneMenuSheetView
            open={open}
            onOpenChange={setOpen}
            person={KATE}
            isModerator={false}
            {...theme}
            onNavigate={nothing}
            onSignOut={nothing}
            onFeedback={nothing}
          />
        }
      />
      <PhoneTabBarView active="latest" onNavigate={nothing} onNewReport={nothing} />
    </>
  );
}

const controls = (root: HTMLElement) => [
  ...root.querySelectorAll<HTMLElement>(
    '[data-slot="phone-top-bar"] button, [data-slot="phone-logo"], [data-slot="phone-tab"]',
  ),
];

/** Your avatar is a thumb's press around its small disc, and a press anywhere in it opens the sheet. */
export const Avatar: Story = {
  render: () => <Bars />,
  play: async ({ canvasElement }) => {
    await phoneScreen(320, 568);
    const trigger = within(canvasElement).getByRole('button', { name: 'Your account' });
    await waitFor(() => expect(trigger.getBoundingClientRect().width).toBe(2.75 * rootPx()));
    const box = trigger.getBoundingClientRect();
    await expect(box.height).toBe(2.75 * rootPx());
    await expect(box.right).toBeLessThanOrEqual(320);
    const corner = document.elementFromPoint(box.left + 6, box.top + 22);
    await expect(trigger.contains(corner)).toBe(true);
    await userEvent.click(trigger);
    await waitFor(() =>
      expect(document.querySelector('[data-slot="phone-menu-sheet"]')).not.toBeNull(),
    );
    await userEvent.keyboard('{Escape}');
  },
};

/** The text doubled, on the narrowest phone: everything in the bars is still on the screen. */
export const DoubledText: Story = {
  render: () => <Bars />,
  play: async ({ canvasElement }) => {
    await phoneScreen(320, 568);
    const root = document.documentElement;
    root.style.fontSize = '200%';
    try {
      await waitFor(() => expect(rootPx()).toBe(32));
      await expect(controls(canvasElement)).toHaveLength(7);
      for (const el of controls(canvasElement)) {
        const box = el.getBoundingClientRect();
        const name = el.getAttribute('aria-label') ?? el.textContent ?? '';
        await expect(box.left, name).toBeGreaterThanOrEqual(0);
        await expect(box.right, name).toBeLessThanOrEqual(320);
        await expect(box.width, name).toBeGreaterThan(24);
      }
    } finally {
      root.style.fontSize = '';
    }
  },
};

/** A phone on its side wears the wide bar and its menu, which is taller than the window. */
export const MenuOnItsSide: Story = {
  render: () => (
    <div className="flex justify-end p-(--space-3)">
      <AvatarMenuView
        open
        onOpenChange={nothing}
        person={KATE}
        isModerator
        {...theme}
        onNavigate={nothing}
        onSignOut={nothing}
        onFeedback={nothing}
      />
    </div>
  ),
  play: async () => {
    await phoneScreen(844, 320);
    const menu = await waitFor(() =>
      must(document.querySelector<HTMLElement>('[data-slot="dropdown-menu-content"]')),
    );
    await settled(menu);
    await waitFor(() => expect(menu.scrollHeight).toBeGreaterThan(menu.clientHeight));
    const out = within(menu).getByRole('menuitem', { name: 'Sign out' });
    const box = out.getBoundingClientRect();
    await expect(box.bottom).toBeLessThanOrEqual(320);
    await expect(
      out.contains(document.elementFromPoint(box.left + 40, box.top + box.height / 2)),
    ).toBe(true);
  },
};

const later = fn();

/** The analytics ask at the narrowest: both answers whole, still equals, and Not now a thumb's press. */
export const Ask: Story = {
  render: () => <AnalyticsCard busy={null} onAnswer={nothing} onLater={later} />,
  play: async ({ canvasElement }) => {
    await phoneScreen(320, 568);
    const answers = must(
      canvasElement.querySelector<HTMLElement>('[data-slot="analytics-answers"]'),
    );
    await waitFor(() => {
      const [yes, no] = within(answers).getAllByRole('button');
      const [a, b] = [must(yes), must(no)];
      expect(a.scrollWidth).toBeLessThanOrEqual(a.clientWidth + 1);
      expect(b.getBoundingClientRect().width).toBe(a.getBoundingClientRect().width);
      expect(b.getBoundingClientRect().height).toBe(a.getBoundingClientRect().height);
      expect(b.getBoundingClientRect().top).toBeGreaterThan(a.getBoundingClientRect().bottom);
    });
    const notNow = within(canvasElement).getByRole('button', { name: 'Not now' });
    await expect(notNow.getBoundingClientRect().width).toBe(2.75 * rootPx());
    await userEvent.click(notNow);
    await expect(later).toHaveBeenCalled();
    // A phone with room for both keeps them side by side.
    await phoneScreen(390, 844);
    await waitFor(() => {
      const [yes, no] = within(answers).getAllByRole('button');
      expect(must(no).getBoundingClientRect().top).toBe(must(yes).getBoundingClientRect().top);
    });
  },
};

/** A lake read at full, partway down, is still there once the account menu over it has closed. */
export const LakeUnderAMenu: Story = {
  render: () => (
    <StoryRouter>
      <Bars />
      <div className="fixed inset-x-0 top-13 bottom-16 overflow-hidden">
        <PhoneLakeSheet label="Mascoma Lake" onClose={nothing}>
          <LakeSidebar
            label="Mascoma Lake"
            body={Array.from({ length: 40 }, (_, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: the same row, over and over.
              <p key={i}>A row of the lake</p>
            ))}
          />
        </PhoneLakeSheet>
      </div>
    </StoryRouter>
  ),
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    const body = within(document.body);
    const lake = () => must(document.querySelector<HTMLElement>('[data-slot="lake-sidebar"]'));
    const snap = () =>
      document.querySelector<HTMLElement>('[data-slot="phone-lake-drawer"]')?.dataset.snap;
    // The sheet's own button is a thumb's at half; at full it stops where the tabs stick.
    const more = await body.findByRole('button', { name: /Show more of Mascoma/ });
    // Within a pixel: the sheet's transform can leave a height a hair off its round number.
    await expect(more.getBoundingClientRect().height).toBeCloseTo(2.375 * rootPx(), 0);
    await userEvent.click(more);
    await waitFor(() => expect(snap()).toBe('full'));
    const less = body.getByRole('button', { name: /Show less of Mascoma/ });
    await expect(less.getBoundingClientRect().height).toBeCloseTo(1.625 * rootPx(), 0);
    lake().scrollTop = 200;
    await userEvent.click(
      must(
        canvasElement.querySelector<HTMLElement>(
          '[data-slot="phone-top-bar"] [data-attr="avatar"]',
        ),
      ),
    );
    await waitFor(() => must(document.querySelector('[data-slot="drawer-scrim"]')));
    await expect([snap(), lake().scrollTop]).toEqual(['full', 200]);
    await userEvent.click(must(document.querySelector('[data-slot="drawer-scrim"]')));
    await waitFor(() => expect(document.querySelector('[data-slot="drawer-scrim"]')).toBeNull());
    await expect([snap(), lake().scrollTop]).toEqual(['full', 200]);
  },
};

/**
 * The account menu on a phone's side: the theme's choices beside their label, whole and pressable,
 * where the pinned Sign out used to cover them.
 */
export const ThemeOnItsSide: Story = {
  render: () => (
    <div className="flex h-13 items-center justify-end px-(--space-5)">
      <AvatarMenuView
        open
        onOpenChange={nothing}
        person={KATE}
        isModerator={false}
        {...theme}
        onNavigate={nothing}
        onSignOut={nothing}
        onFeedback={nothing}
      />
    </div>
  ),
  play: async () => {
    const part = (slot: string) => must(document.querySelector(`[data-slot="${slot}"]`));
    await waitFor(() => part('theme-picker'));
    const under = () =>
      part('theme-picker').getBoundingClientRect().top -
      part('dropdown-menu-label').getBoundingClientRect().bottom;
    // On a laptop the choices stay under their label.
    await expect(under()).toBeGreaterThan(0);
    for (const height of [390, 340]) {
      await phoneScreen(844, height);
      await waitFor(() => expect(window.innerHeight).toBe(height));
      // The menu has followed the avatar into the smaller window.
      await waitFor(() => {
        const box = part('dropdown-menu-content').getBoundingClientRect();
        expect(box.right).toBeLessThan(844);
        expect(box.bottom).toBeLessThan(height);
      });
      await expect(under()).toBeLessThan(0);
      for (const choice of within(part('theme-picker') as HTMLElement).getAllByRole('button')) {
        const box = choice.getBoundingClientRect();
        await expect(
          choice.contains(
            document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2),
          ),
        ).toBe(true);
      }
    }
  },
};

/**
 * Latest on a phone's side: the page scrolls inside its frame, and the window behind it has nowhere to
 * go. The filters' words for a screen reader are placed, so without a box of their own to be placed in
 * they hung below the page, and a swipe took the whole of it off the screen.
 */
export const LatestOnItsSide: Story = {
  render: () => (
    <SkaterFrame topBar={<div className="h-(--size-top)" />}>
      <LatestFrame
        filters={Array.from({ length: 24 }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the same row, over and over.
          <div key={i} className="py-(--space-2)">
            Within a day<span className="sr-only">, off</span>
          </div>
        ))}
        feed={<p>Reports</p>}
        aside={null}
      />
    </SkaterFrame>
  ),
  play: async ({ canvasElement }) => {
    await phoneScreen(844, 390);
    const page = within(canvasElement).getByRole('main');
    await waitFor(() => expect(page.scrollHeight).toBeGreaterThan(page.clientHeight));
    // The page ends where its tallest column does, with no room hanging under it.
    const filters = within(canvasElement).getByLabelText('Filters');
    page.scrollTop = page.scrollHeight;
    await expect(
      Math.abs(filters.getBoundingClientRect().bottom - page.getBoundingClientRect().bottom),
    ).toBeLessThan(1);
    const behind = document.documentElement;
    await expect(behind.scrollHeight).toBe(behind.clientHeight);
  },
};
