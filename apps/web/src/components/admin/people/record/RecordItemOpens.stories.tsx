import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, waitFor } from 'storybook/test';
import { RecordItem } from './RecordItem';
import {
  ITEM_ALERT,
  ITEM_DELETED,
  ITEM_ERASED,
  ITEM_FLAGGED,
  ITEM_FLAGS_HOLD,
  ITEM_HAZARD,
  ITEM_HAZARD_UP,
  ITEM_MERGED,
  ITEM_POST,
  NOW,
  SUBJECT,
} from './recordFixtures';

/**
 * The record sheet's *Opens* (board 8.10): under the decision, where the item opens, by its kind —
 * its lake in Body, its Report or hazard in the skater app (a new tab) while the app shows it, a
 * comment's Report and its author, an alert's put-in or lot on the Access tab, and one Inbox link
 * for its open flags. Every name and row is invented.
 */
const ALL = { body: true, people: true, inbox: true };
const meta = {
  title: 'Admin/People/Record sheet/Opens',
  component: RecordItem,
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
  args: {
    item: ITEM_FLAGGED,
    subject: SUBJECT,
    now: NOW,
    narrow: false,
    keys: true,
    busy: null,
    note: null,
    onLever: fn(),
    onUndoEnd: fn(),
    opensCan: ALL,
  },
  render: (args) => (
    <div className="flex h-[44rem] w-[34rem] max-w-full flex-col bg-bg text-fg">
      <RecordItem {...args} />
    </div>
  ),
} satisfies Meta<typeof RecordItem>;

export default meta;
type Story = StoryObj<typeof meta>;

const rowKeys = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLElement>('[data-slot="record-opens-row"]')].map(
    (r) => r.dataset.key,
  );
const opensText = (root: HTMLElement) =>
  root.querySelector('[data-slot="record-opens"]')?.textContent ?? '';

/** A Report up, with open flags: its lake, the report in the app, one Inbox link. */
export const ReportFlagged: Story = {
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(rowKeys(canvasElement)).toEqual(['lake', 'self', 'flags']));
    const app = canvasElement.querySelector('[data-slot="record-opens-app"]');
    expect(app?.getAttribute('target')).toBe('_blank');
    expect(canvasElement.querySelectorAll('[data-slot="record-opens-console"]')).toHaveLength(2);
    expect(opensText(canvasElement)).toContain('3 open on this report');
  },
};

/** In light mode. */
export const ReportFlaggedLight: Story = {
  ...ReportFlagged,
  globals: { surface: 'admin', mode: 'light' },
};

/** A Post: no page of its own — each of its Reports, none shown by the app. */
export const Post: Story = {
  args: { item: ITEM_POST },
  play: async ({ canvasElement }) => {
    await waitFor(() =>
      expect(rowKeys(canvasElement)).toEqual(['lake', 'report:m1', 'report:m2', 'report:m3']),
    );
    expect(canvasElement.querySelector('[data-slot="record-opens-app"]')).toBeNull();
  },
};

/** A comment: its lake, the Report it was written on, and that Report's author in People. */
export const Comment: Story = {
  args: { item: ITEM_DELETED },
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(rowKeys(canvasElement)).toEqual(['lake', 'report:rluc', 'author']));
    expect(
      canvasElement.querySelector('[data-key="author"] [data-slot="person-lockup"]'),
    ).not.toBeNull();
  },
};

/** A hidden hazard: its pin lit on the Hazards tab; the app shows none of it. */
export const Hazard: Story = {
  args: { item: ITEM_HAZARD },
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(opensText(canvasElement)).toContain('this pin selected'));
    expect(canvasElement.querySelector('[data-slot="record-opens-app"]')).toBeNull();
  },
};

/** The same hazard up: it opens in the app too. */
export const HazardUp: Story = {
  args: { item: ITEM_HAZARD_UP },
  play: async ({ canvasElement }) => {
    await waitFor(() =>
      expect(canvasElement.querySelector('[data-slot="record-opens-app"]')).not.toBeNull(),
    );
  },
};

/** An access alert: its lake's Access tab at its put-in, and nowhere else. */
export const AccessAlert: Story = {
  args: { item: ITEM_ALERT },
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(rowKeys(canvasElement)).toEqual(['lake']));
    expect(opensText(canvasElement)).toContain('Its Access tab · Town beach');
  },
};

/** On a body since merged: the survivor, and a line saying what it was on. */
export const Merged: Story = {
  args: { item: ITEM_MERGED },
  play: async ({ canvasElement }) => {
    await waitFor(() =>
      expect(opensText(canvasElement)).toContain(
        'Was on Mascoma Lake (east basin), since merged into it',
      ),
    );
  },
};

/** Erased: the lake still opens; the item's own row is dimmed with nothing to open. */
export const Erased: Story = {
  args: { item: ITEM_ERASED },
  play: async ({ canvasElement }) => {
    await waitFor(() =>
      expect(canvasElement.querySelector('[data-key="self"]')?.hasAttribute('data-off')).toBe(true),
    );
    expect(opensText(canvasElement)).toContain('Erased · nothing left to open');
  },
};

/** Something its author deleted, held back from erasure by its open flags. */
export const FlagsHold: Story = {
  args: { item: ITEM_FLAGS_HOLD },
  play: async ({ canvasElement }) => {
    await waitFor(() =>
      expect(opensText(canvasElement)).toContain('They hold its erasure until they’re decided'),
    );
  },
};

/** A viewer who can't open the Inbox (or Body): the count stands, no link is drawn. */
export const NoInbox: Story = {
  args: { opensCan: { body: false, people: false, inbox: false } },
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(opensText(canvasElement)).toContain('3 open on this report'));
    expect(canvasElement.querySelector('[data-slot="record-opens-console"]')).toBeNull();
  },
};

/** On a phone: each link under its words. */
export const Narrow: Story = {
  args: { narrow: true, keys: false },
  render: (args) => (
    <div className="flex h-[44rem] w-[24.375rem] max-w-full flex-col bg-bg text-fg">
      <RecordItem {...args} />
    </div>
  ),
  play: ReportFlagged.play,
};
