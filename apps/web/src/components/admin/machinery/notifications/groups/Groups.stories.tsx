import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';

import { must } from '@/components/kit/storyKit';
import { GroupsView } from './GroupsView';
import { DAYS, DAYS_EMPTY, GROUPS } from './groupsFixtures';
import * as G from './groupsWords';

/**
 * Machinery › Notifications, *Groups* (B08-3a): the skating groups Gli's member address belongs to,
 * 14 UTC days of the archive's counts, and deleting one sender's mail — an admin's view, a read-only
 * one, loading, nothing counted yet, and a deletion running. Over fixtures, never the server. Both
 * modes.
 */
const meta = {
  title: 'Admin/Machinery/Notifications/Groups',
  component: GroupsView,
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
  args: {
    groups: GROUPS,
    groupsFailed: false,
    days: DAYS,
    daysFailed: false,
    canWrite: true,
    onSave: fn(async () => true),
    onDelete: fn(async () => true),
    deletion: null,
  },
  render: (args) => (
    <div className="flex h-[48rem] flex-col bg-bg">
      <GroupsView {...args} />
    </div>
  ),
} satisfies Meta<typeof GroupsView>;

export default meta;
type Story = StoryObj<typeof meta>;

const light = { globals: { surface: 'admin', mode: 'light' } } as const;
const tab = (root: HTMLElement) =>
  must(root.querySelector<HTMLElement>('[data-slot="groups-tab"]'));

export const Admin: Story = {
  play: async ({ canvasElement, args }) => {
    const t = tab(canvasElement);
    await expect(t.querySelectorAll('[data-slot="group-row"]')).toHaveLength(GROUPS.length);
    await expect(t).toHaveTextContent(G.DAYS_TITLE);
    await userEvent.click(must(t.querySelector<HTMLElement>('[data-slot="group-add"]')));
    const doc = canvasElement.ownerDocument.body;
    await waitFor(() =>
      expect(doc.querySelector('[data-slot="group-editor"]')).toHaveTextContent(
        G.EDITOR_DESCRIPTION,
      ),
    );
    const body = within(must(doc.querySelector<HTMLElement>('[data-slot="group-editor"]')));
    await userEvent.type(body.getByPlaceholderText(G.NAME_PLACEHOLDER), 'Gli test group 2');
    await userEvent.type(
      body.getByPlaceholderText(G.ADDRESS_PLACEHOLDER),
      'gli-test-group-2@googlegroups.com',
    );
    await userEvent.click(body.getByText('VT'));
    await userEvent.click(body.getByRole('button', { name: G.SAVE }));
    await waitFor(() => expect(args.onSave).toHaveBeenCalled());
  },
};

export const AdminLight: Story = { ...light, play: Admin.play };

export const ReadOnly: Story = {
  args: { canWrite: false },
  play: async ({ canvasElement }) => {
    const t = tab(canvasElement);
    await expect(t.querySelector('[data-slot="group-add"]')).toBeNull();
    await expect(t.querySelector('[data-slot="delete-address"]')).toBeNull();
  },
};

export const Loading: Story = { args: { groups: undefined, days: undefined } };

export const NothingCounted: Story = {
  args: { days: DAYS_EMPTY },
  play: async ({ canvasElement }) => {
    await expect(tab(canvasElement)).toHaveTextContent(G.NONE_YET);
  },
};

export const Deleting: Story = {
  args: { deletion: { startedAt: 0, deleted: 64, waiting: 0, done: false } },
  play: async ({ canvasElement }) => {
    await expect(tab(canvasElement)).toHaveTextContent('Deleting · 64 so far');
  },
};

export const DeletingLight: Story = { ...light, args: Deleting.args, play: Deleting.play };

export const Finishing: Story = {
  args: { deletion: { startedAt: 0, deleted: 2, waiting: 3, done: false } },
  play: async ({ canvasElement }) => {
    await expect(tab(canvasElement)).toHaveTextContent(
      'Deleted 2 so far · waiting for 3 messages still coming in',
    );
  },
};
