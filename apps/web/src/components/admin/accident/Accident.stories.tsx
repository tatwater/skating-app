import { ACCIDENT_OUTCOME_LABELS, type Accident } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, waitFor, within } from 'storybook/test';

import { AccidentForStaffView } from './AccidentForStaff';
import { AccidentStaffActionsView } from './AccidentStaffActions';
import { ACCIDENT_ADMIN_WORDS as W } from './accidentAdminWords';

const HOUR = 3_600_000;
/** An invented Saturday, off the ice at 2 PM in the lake's zone. */
const OFF_ICE = Date.UTC(2027, 0, 16, 19, 0);

const HURT: Accident = {
  who: ['me', 'companion'],
  at: OFF_ICE - HOUR,
  outcome: 'hurt',
  whyWeak: ['current'],
  whyNote: 'The brook comes in right there.',
  gotOut: ['bystander', 'crew'],
  rescue: { text: 'Robin Example pulled us out with a ladder.', updatedAt: OFF_ICE + 20 * HOUR },
};

/**
 * What happened on an accident report, as staff read it in a flag's report: every answer, how
 * everyone is among them, and what staff can do short of hiding it.
 */
const meta = {
  title: 'Admin/Inbox/Went through the ice',
  component: AccidentForStaffView,
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
  args: {
    accident: HURT,
    skateEndTime: OFF_ICE,
    timeZone: 'America/New_York',
    now: OFF_ICE + 24 * HOUR,
  },
  render: (args) => (
    <div className="w-[34rem] max-w-full bg-bg p-gutter text-fg">
      <AccidentForStaffView {...args}>
        <AccidentStaffActionsView accident={args.accident} canStrip onAct={fn(async () => true)} />
      </AccidentForStaffView>
    </div>
  ),
} satisfies Meta<typeof AccidentForStaffView>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Everything told, every action offered. */
export const Told: Story = {
  play: async ({ canvasElement }) => {
    const q = within(canvasElement);
    await expect(q.getByText(ACCIDENT_OUTCOME_LABELS.hurt)).toBeVisible();
    await expect(q.getByText(W.outcomeStaffOnly)).toBeVisible();
  },
};

export const ToldLight: Story = { ...Told, globals: { surface: 'admin', mode: 'light' } };

/** The author has moved the spot since: when, how far, and from where to where. */
export const SpotMoved: Story = {
  args: {
    spotMoves: [
      {
        at: OFF_ICE + 4 * HOUR,
        from: { lat: 43.65, lng: -72.15 },
        to: { lat: 43.6509, lng: -72.1494 },
        meters: 111,
      },
    ],
  },
  play: async ({ canvasElement }) => {
    const q = within(canvasElement);
    await expect(q.getByText(W.spotMoved)).toBeVisible();
    await expect(q.getByText('From 43.65000, -72.15000 to 43.65090, -72.14940')).toBeVisible();
  },
};

/** Only who went in: what wasn't said says so, and there are no rescue words to clear. */
export const JustWho: Story = {
  args: { accident: { who: ['companion'] } },
  play: async ({ canvasElement }) => {
    const q = within(canvasElement);
    await expect(q.getByText(W.notSaid)).toBeVisible();
    await expect(q.queryByRole('button', { name: W.clear })).toBeNull();
  },
};

/** A moderator has let readers see how everyone is, and can take it off again. */
export const Shown: Story = {
  args: { accident: { ...HURT, outcomeShown: true } },
  play: async ({ canvasElement }) => {
    const q = within(canvasElement);
    await expect(q.getByText(W.outcomeShown)).toBeVisible();
    await expect(q.getByRole('button', { name: W.hide })).toBeVisible();
  },
};

/** The question asked before readers see it, at its most serious. */
export const ShowAsk: Story = {
  args: { accident: { ...HURT, outcome: 'serious' } },
  play: async ({ canvasElement, userEvent }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: W.show }));
    const page = within(document.body);
    await waitFor(() => expect(page.getByRole('alertdialog', { name: W.show })).toBeVisible());
    await expect(page.getByText(W.showGrave)).toBeVisible();
  },
};

export const ShowAskLight: Story = { ...ShowAsk, globals: { surface: 'admin', mode: 'light' } };

/** The question asked before the rescue words go. */
export const ClearAsk: Story = {
  play: async ({ canvasElement, userEvent }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: W.clear }));
    const page = within(document.body);
    await waitFor(() => expect(page.getByRole('alertdialog', { name: W.clear })).toBeVisible());
  },
};

export const ClearAskLight: Story = { ...ClearAsk, globals: { surface: 'admin', mode: 'light' } };
