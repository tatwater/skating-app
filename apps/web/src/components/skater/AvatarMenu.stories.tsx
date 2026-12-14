import type { ThemePreference } from '@skating/design';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';

import { must } from '../kit/storyKit';
import { ThemePicker } from '../kit/theme-picker';
import { AvatarMenuView } from './AvatarMenuView';
import { FeedbackDialog } from './feedback/FeedbackDialog';
import { KATE, SkaterPair } from './storySupport';

/** The avatar's menu (3.24) and its theme row. */
const meta = {
  title: 'Skater/Avatar menu',
  component: AvatarMenuView,
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof AvatarMenuView>;

export default meta;
type Story = StoryObj<typeof meta>;

const menu = (root: ParentNode) =>
  root.querySelector<HTMLElement>('[data-slot="dropdown-menu-content"]');

/** 3.24: a moderator's menu — Moderation opens the console in a new tab. */
export const Moderator: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="30rem">
      {(mode, c) => (
        <div className="flex justify-end p-(--space-3) pr-(--space-5)">
          <AvatarMenuView
            open
            onOpenChange={() => {}}
            person={KATE}
            isModerator
            theme={mode}
            onThemeChange={() => {}}
            onNavigate={() => {}}
            onSignOut={() => {}}
            onFeedback={() => {}}
            container={c}
          />
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const q of canvasElement.querySelectorAll<HTMLElement>('[data-theme-scope]')) {
      const m = await waitFor(() => must(menu(q)));
      await expect(getComputedStyle(m).borderRadius).toBe('0px');
      // Send feedback sits after About, a row like its neighbors: the same height, the same ink.
      const about = within(m).getByRole('menuitem', { name: 'About Gli' });
      const feedback = within(m).getByRole('menuitem', { name: 'Send feedback' });
      await expect(about.nextElementSibling).toBe(feedback);
      await expect(feedback.getBoundingClientRect().height).toBe(
        about.getBoundingClientRect().height,
      );
      await expect(getComputedStyle(feedback).color).toBe(getComputedStyle(about).color);
      const mod = within(m).getByRole('menuitem', { name: /Moderation/ });
      await expect(mod).toHaveAttribute('target', '_blank');
      await expect(
        within(m).getByRole('button', { name: q.dataset.mode === 'dark' ? 'Dark' : 'Light' }),
      ).toHaveAttribute('aria-pressed', 'true');
      // People are circles.
      const face = must(m.querySelector<HTMLElement>('[data-slot="avatar"]'));
      await expect(getComputedStyle(face).borderRadius).not.toBe('0px');
    }
  },
};

const navigate = fn();
const signOut = fn();

/**
 * The keyboard: ↓ walks the rows (your profile, Settings, About, Send feedback), Tab reaches the
 * theme, ←→ choose, Esc returns to the avatar.
 */
export const Keyboard: Story = {
  args: {} as never,
  globals: { mode: 'dark' },
  render: function Render() {
    const [open, setOpen] = useState(false);
    const [theme, setTheme] = useState<ThemePreference>('system');
    return (
      <div className="flex h-[30rem] justify-end p-(--space-3) pr-(--space-5)">
        <AvatarMenuView
          open={open}
          onOpenChange={setOpen}
          person={KATE}
          isModerator={false}
          theme={theme}
          onThemeChange={setTheme}
          onNavigate={(href) => {
            navigate(href);
            setOpen(false);
          }}
          onSignOut={signOut}
          onFeedback={() => {}}
        />
      </div>
    );
  },
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole('button', { name: 'Your account' });
    await userEvent.tab();
    await expect(trigger).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    const m = await waitFor(() => must(menu(document)));
    // Opened from the keyboard, the first row is already lit.
    await waitFor(() =>
      expect(within(m).getByRole('menuitem', { name: 'Your profile' })).toHaveFocus(),
    );
    // ↓ walks the rows in order: Settings, About, Send feedback.
    for (const name of ['Settings', 'About Gli', 'Send feedback']) {
      await userEvent.keyboard('{ArrowDown}');
      await waitFor(() => expect(within(m).getByRole('menuitem', { name })).toHaveFocus());
    }
    await userEvent.tab();
    const system = within(m).getByRole('button', { name: 'System' });
    await waitFor(() => expect(system).toHaveFocus());
    await userEvent.keyboard('{ArrowRight}');
    const light = within(m).getByRole('button', { name: 'Light' });
    await waitFor(() => expect(light).toHaveFocus());
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(light).toHaveAttribute('aria-pressed', 'true'));
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(menu(document)).toBeNull());
    await waitFor(() => expect(trigger).toHaveFocus());
    // Enter on a row navigates.
    await userEvent.keyboard('{Enter}');
    await waitFor(() => must(menu(document)));
    await waitFor(() => expect(document.activeElement?.getAttribute('role')).toBe('menuitem'));
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(navigate).toHaveBeenLastCalledWith('/u/kdonovan'));
  },
};

const feedbackSent = fn();

/**
 * Send feedback from the menu: Enter on the row closes the menu and opens the dialog, with focus in
 * the words — never left on the avatar the menu hands focus back to.
 */
export const SendFeedback: Story = {
  args: {} as never,
  globals: { mode: 'dark' },
  render: function Render() {
    const [open, setOpen] = useState(false);
    const [dialog, setDialog] = useState(false);
    const [text, setText] = useState('');
    return (
      <div className="flex h-[34rem] justify-end p-(--space-3) pr-(--space-5)">
        <AvatarMenuView
          open={open}
          onOpenChange={setOpen}
          person={KATE}
          isModerator={false}
          theme="dark"
          onThemeChange={() => {}}
          onNavigate={() => {}}
          onSignOut={() => {}}
          onFeedback={() => setDialog(true)}
        />
        <FeedbackDialog
          open={dialog}
          onOpenChange={setDialog}
          text={text}
          onTextChange={setText}
          sending={false}
          onSend={() => {
            feedbackSent(text);
            setDialog(false);
          }}
          hazardHref={null}
          onHazard={() => {}}
        />
      </div>
    );
  },
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole('button', { name: 'Your account' });
    trigger.focus();
    await userEvent.keyboard('{Enter}');
    const m = await waitFor(() => must(menu(document)));
    await waitFor(() =>
      expect(within(m).getByRole('menuitem', { name: 'Your profile' })).toHaveFocus(),
    );
    for (let i = 0; i < 3; i++) await userEvent.keyboard('{ArrowDown}');
    await waitFor(() =>
      expect(within(m).getByRole('menuitem', { name: 'Send feedback' })).toHaveFocus(),
    );
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(menu(document)).toBeNull());
    const dialog = await waitFor(() =>
      must(document.querySelector<HTMLElement>('[data-attr="feedback-dialog"]')),
    );
    const field = within(dialog).getByRole('textbox', { name: 'Your feedback' });
    await waitFor(() => expect(field).toHaveFocus());
    // Once the menu's close has finished, focus is still in the words.
    await Promise.all(dialog.getAnimations().map((a) => a.finished));
    await expect(field).toHaveFocus();
    await userEvent.keyboard('Love the depth bands');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send' }));
    await expect(feedbackSent).toHaveBeenCalledWith('Love the depth bands');
    await waitFor(() => expect(document.querySelector('[data-attr="feedback-dialog"]')).toBeNull());
    // The row that opened it is gone with the menu: focus comes back to the avatar, never the page.
    await waitFor(() => expect(trigger).toHaveFocus());
  },
};

/** The theme row alone: System · Light · Dark, one always chosen. */
export const Theme: Story = {
  args: {} as never,
  render: function Render() {
    return <SkaterPair height="6rem">{(mode) => <ThemeRow initial={mode} />}</SkaterPair>;
  },
  play: async ({ canvasElement }) => {
    const q = must(canvasElement.querySelector<HTMLElement>('[data-theme-scope]'));
    const dark = within(q).getByRole('button', { name: 'Dark' });
    await expect(dark).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(dark);
    await expect(dark).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(within(q).getByRole('button', { name: 'System' }));
    await expect(within(q).getByRole('button', { name: 'System' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  },
};

function ThemeRow({ initial }: { initial: ThemePreference }) {
  const [value, setValue] = useState(initial);
  return (
    <div className="w-[13.5rem] p-(--space-4)">
      <ThemePicker value={value} onValueChange={setValue} />
    </div>
  );
}
