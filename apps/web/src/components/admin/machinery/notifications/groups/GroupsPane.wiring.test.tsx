import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import { ConvexError } from 'convex/values';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { KeysProvider } from '@/lib/keys';

import { stubJsdomAnimations } from '../../../body/tabs/jsdomStubs';
import { FAILED_READ } from '../../../reads/readFailureFixtures';
import type { Receipt } from '../../../shell/undo';
import { DAYS, DAYS_EMPTY, GROUPS, NOW, TODAY, VT } from './groupsFixtures';
import * as G from './groupsWords';
import type { GroupsServer } from './useGroupWrites';

/**
 * ***Groups*, wired**: the real pane, view and write paths, with only the role, the read layer, the
 * toast and the server stood in. Every read is recorded by name with its arguments and answered
 * from `h.answers`; the writes go to a fake server, never the mutations.
 */

type Asked = { name: string; args: Record<string, unknown> };
const h = {
  can: (_c: string) => true,
  asked: [] as Asked[],
  answers: {} as Record<string, (args: Record<string, unknown>) => unknown>,
};

vi.doMock('@/lib/useRole', () => ({
  useRole: () => ({ can: (c: string) => h.can(c), userId: 'k12me' }),
}));
vi.doMock('@/components/admin/reads/consoleReads', async (orig) => {
  const actual = await orig<typeof import('@/components/admin/reads/consoleReads')>();
  return {
    ...actual,
    useConsoleReadSet: (specs: Record<string, { query: never; args: never } | null>) => {
      const reads: Record<string, unknown> = {};
      for (const [k, spec] of Object.entries(specs)) {
        if (spec === null) continue;
        const name = getFunctionName(spec.query);
        h.asked.push({ name, args: spec.args });
        reads[k] = h.answers[name]?.(spec.args);
      }
      return { reads, retry: () => {}, live: true, failed: false, pending: false };
    },
  };
});
const toasts = vi.fn();
vi.doMock('@/components/kit/toast', async (orig) => ({
  ...(await orig<typeof import('@/components/kit/toast')>()),
  toast: (o: unknown) => toasts(o),
}));

const { GroupsPaneWith } = await import('./GroupsPane');
const { useGroupWrites } = await import('./useGroupWrites');

const announce = vi.fn<(r: Receipt) => Promise<void>>(async () => {});
const server = {
  saveGroup: vi.fn<GroupsServer['saveGroup']>(),
  deleteMailFrom: vi.fn<GroupsServer['deleteMailFrom']>(),
};

function Harness() {
  const writes = useGroupWrites({ server, announce, userId: 'k12me' });
  return <GroupsPaneWith writes={writes} />;
}
const mount = () => render(<Harness />, { wrapper: KeysProvider });
const asked = (name: string) => h.asked.filter((a) => a.name === name);
const must = <T,>(x: T | null | undefined, what: string): T => {
  if (x == null) throw new Error(`missing: ${what}`);
  return x;
};
const slot = (name: string, root: ParentNode = document) =>
  must(root.querySelector<HTMLElement>(`[data-slot="${name}"]`), name);
const all = (name: string, root: ParentNode = document) =>
  Array.from(root.querySelectorAll<HTMLElement>(`[data-slot="${name}"]`));
const flush = () => act(async () => {});
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });

beforeAll(stubJsdomAnimations);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  toasts.mockReset();
  announce.mockClear();
  server.saveGroup.mockReset();
  server.deleteMailFrom.mockReset();
  h.can = () => true;
  h.asked = [];
  h.answers = {
    'machineryGroups:groups': () => GROUPS,
    'machineryGroups:days': () => DAYS,
    'machineryGroups:deletion': () => ({ startedAt: NOW, deleted: 64, waiting: 0, done: false }),
  };
});
afterEach(() => vi.useRealTimers());

describe('the reads', () => {
  it('asks the groups, and the days for the UTC day of the viewer’s clock; no deletion yet', () => {
    mount();
    expect(asked('machineryGroups:groups')).not.toEqual([]);
    expect(asked('machineryGroups:days').at(-1)?.args).toEqual({ day: TODAY });
    expect(asked('machineryGroups:deletion')).toEqual([]);
  });

  it('reads nothing for a viewer without machinery.read, and offers no writes', () => {
    h.can = () => false;
    mount();
    expect(h.asked).toEqual([]);
    expect(document.querySelector('[data-slot="groups-list"]')).toBeNull();
    expect(document.querySelector('[data-slot="group-add"]')).toBeNull();
    expect(document.querySelector('[data-slot="delete-address"]')).toBeNull();
  });

  it('a failed read is a toast with Try again, never inline, and draws nothing for it', () => {
    h.answers['machineryGroups:groups'] = () => FAILED_READ;
    h.answers['machineryGroups:days'] = () => FAILED_READ;
    mount();
    expect(toasts).toHaveBeenCalledWith(
      expect.objectContaining({
        title: G.GROUPS_FAILED,
        tone: 'bad',
        action: expect.objectContaining({ label: 'Try again' }),
      }),
    );
    expect(toasts).toHaveBeenCalledWith(expect.objectContaining({ title: G.DAYS_FAILED }));
    expect(document.body).not.toHaveTextContent(G.GROUPS_FAILED);
    expect(document.body).not.toHaveTextContent(G.NO_GROUPS);
    expect(document.querySelector('[data-slot="groups-loading"]')).toBeNull();
    expect(document.querySelector('[data-slot="days-grid"]')).toBeNull();
  });

  it('loading is a skeleton, not empty', () => {
    h.answers['machineryGroups:groups'] = () => undefined;
    h.answers['machineryGroups:days'] = () => undefined;
    mount();
    expect(slot('groups-loading')).toHaveAttribute('aria-busy', 'true');
    expect(slot('days-loading')).toHaveAttribute('aria-busy', 'true');
    expect(document.body).not.toHaveTextContent(G.NO_GROUPS);
  });
});

describe('the groups list', () => {
  it('every group: name, address, states; Test and Off in its sub-line; the count on the rule', () => {
    mount();
    const rows = all('group-row');
    expect(rows).toHaveLength(GROUPS.length);
    expect(rows[1]).toHaveTextContent(/Gli test group 1\s*Test · Off/);
    expect(rows[1]).toHaveTextContent('gli-test-group-1@googlegroups.com');
    expect(rows[1]).toHaveTextContent('NH VT');
    expect(rows[4]).toHaveTextContent('VTNordicskating');
    expect(within(must(rows[4], 'vt')).queryByText(/Test|Off/)).toBeNull();
    expect(slot('groups-tab')).toHaveTextContent(`${G.LIST_TITLE}5`);
  });

  it('no groups says so', () => {
    h.answers['machineryGroups:groups'] = () => [];
    mount();
    expect(slot('groups-none')).toHaveTextContent(G.NO_GROUPS);
  });

  it('a moderator-like viewer with read only sees no Add, Edit or deletion', () => {
    h.can = (c) => c === 'machinery.read';
    mount();
    expect(all('group-row')).toHaveLength(GROUPS.length);
    expect(document.querySelector('[data-slot="group-add"]')).toBeNull();
    expect(document.querySelector('[data-slot="group-edit"]')).toBeNull();
    expect(document.querySelector('[data-slot="delete-address"]')).toBeNull();
  });
});

describe('the editor', () => {
  it('adds a group: Save waits for a name, an address and a state; a landing closes it', async () => {
    server.saveGroup.mockResolvedValue({ actionId: 'k97a', groupId: 'k1new' });
    mount();
    fireEvent.click(slot('group-add'));
    const editor = slot('group-editor');
    expect(editor).toHaveTextContent(G.ADD_TITLE);
    expect(slot('group-save', editor)).toBeDisabled();
    type(slot('group-name', editor), 'Gli test group 2');
    type(slot('group-address', editor), 'gli-test-group-2@googlegroups.com');
    expect(slot('group-save', editor)).toBeDisabled();
    fireEvent.click(within(editor).getByText('VT'));
    fireEvent.click(within(editor).getByText(G.TEST));
    expect(slot('group-save', editor)).not.toBeDisabled();
    fireEvent.click(slot('group-save', editor));
    await flush();
    expect(server.saveGroup).toHaveBeenCalledWith({
      name: 'Gli test group 2',
      address: 'gli-test-group-2@googlegroups.com',
      states: ['VT'],
      test: true,
      active: true,
    });
    expect(announce).toHaveBeenCalledWith(
      expect.objectContaining({
        title: G.added('Gli test group 2'),
        target: { targetType: 'skatingGroup', targetId: 'k1new' },
        actionId: 'k97a',
        undoable: false,
      }),
    );
    expect(document.querySelector('[data-slot="group-editor"]')).toBeNull();
  });

  it('edits a group from its own fields, with its id', async () => {
    server.saveGroup.mockResolvedValue({ actionId: 'k97a', groupId: VT.id });
    mount();
    fireEvent.click(must(all('group-edit')[4], 'vt edit'));
    const editor = slot('group-editor');
    expect(editor).toHaveTextContent(G.editTitle('VTNordicskating'));
    expect(slot('group-name', editor)).toHaveValue('VTNordicskating');
    fireEvent.click(within(editor).getByText('NY'));
    fireEvent.click(within(editor).getByText('VT'));
    fireEvent.click(within(editor).getByText('VT'));
    fireEvent.click(within(editor).getByText(G.ACTIVE));
    fireEvent.click(slot('group-save', editor));
    await flush();
    expect(server.saveGroup).toHaveBeenCalledWith({
      id: VT.id,
      name: 'VTNordicskating',
      address: 'vtnordicskating@googlegroups.com',
      states: ['NY', 'VT'],
      test: false,
      active: false,
    });
    expect(announce).toHaveBeenCalledWith(
      expect.objectContaining({ title: G.saved('VTNordicskating') }),
    );
  });

  it('a refusal is a toast in the server’s words, and the editor stays open over what was typed', async () => {
    server.saveGroup.mockRejectedValue(new ConvexError('Another group already uses that address.'));
    mount();
    fireEvent.click(must(all('group-edit')[4], 'vt edit'));
    type(slot('group-name'), 'Renamed');
    fireEvent.click(slot('group-save'));
    await flush();
    expect(toasts).toHaveBeenCalledWith(
      expect.objectContaining({
        title: G.NOT_SAVED,
        description: 'Another group already uses that address.',
      }),
    );
    expect(announce).not.toHaveBeenCalled();
    expect(slot('group-name')).toHaveValue('Renamed');
    expect(slot('group-editor')).not.toHaveTextContent('Another group');
  });
});

describe('the day counts', () => {
  it('each group and the unmatched across 14 UTC days, with totals, not fetched and capped', () => {
    mount();
    const rows = all('days-row');
    expect(rows.map((r) => r.dataset.group)).toEqual([...GROUPS.map((g) => g.id), 'unmatched']);
    const vt = must(rows[4], 'vt');
    expect(slot('days-total', vt)).toHaveTextContent('14');
    expect(slot('days-failed', vt)).toHaveTextContent('1');
    expect(within(vt).getByLabelText('VTNordicskating, 16 Dec UTC: 3 messages')).toHaveTextContent(
      '3',
    );
    expect(slot('days-capped', must(rows[0], 'adk'))).toHaveTextContent('5');
    expect(slot('days-total', must(rows[5], 'unmatched'))).toHaveTextContent('2');
    expect(slot('groups-tab')).toHaveTextContent(G.DAYS_TITLE);
    expect(document.querySelector('[data-slot="days-none"]')).toBeNull();
  });

  it('nothing counted says so', () => {
    h.answers['machineryGroups:days'] = () => DAYS_EMPTY;
    mount();
    expect(slot('days-none')).toHaveTextContent(G.NONE_YET);
  });
});

describe('delete by address', () => {
  it('asks first; a landing clears the address and reads the deletion’s progress', async () => {
    server.deleteMailFrom.mockResolvedValue({ actionId: 'k97d', deletionId: 'k1del' });
    mount();
    expect(slot('delete-press')).toBeDisabled();
    type(slot('delete-address'), ' pat@example.test ');
    fireEvent.click(slot('delete-press'));
    expect(server.deleteMailFrom).not.toHaveBeenCalled();
    expect(slot('delete-confirm')).toHaveTextContent(G.CONFIRM_TITLE);
    fireEvent.click(slot('delete-confirm-press'));
    await flush();
    expect(server.deleteMailFrom).toHaveBeenCalledWith({ address: 'pat@example.test' });
    expect(announce).toHaveBeenCalledWith(
      expect.objectContaining({
        title: G.DELETING_TOAST,
        target: { targetType: 'user', targetId: 'k12me' },
        actionId: 'k97d',
        undoable: false,
      }),
    );
    expect(slot('delete-address')).toHaveValue('');
    expect(asked('machineryGroups:deletion').at(-1)?.args).toEqual({ id: 'k1del' });
    expect(slot('deletion-progress')).toHaveTextContent('Deleting · 64 so far');
    expect(document.body).not.toHaveTextContent('pat@example.test');
  });

  it('a refusal is a toast, the address stays, and nothing is read', async () => {
    server.deleteMailFrom.mockRejectedValue(
      new ConvexError('That isn’t an email address. Write it as name@example.com.'),
    );
    mount();
    type(slot('delete-address'), 'nope');
    fireEvent.click(slot('delete-press'));
    fireEvent.click(slot('delete-confirm-press'));
    await flush();
    expect(toasts).toHaveBeenCalledWith(expect.objectContaining({ title: G.NOT_DELETED }));
    expect(slot('delete-address')).toHaveValue('nope');
    expect(asked('machineryGroups:deletion')).toEqual([]);
    expect(document.querySelector('[data-slot="deletion-progress"]')).toBeNull();
  });

  it('a finishing deletion says how many messages it is still waiting for, honestly not done', async () => {
    server.deleteMailFrom.mockResolvedValue({ actionId: 'k97d', deletionId: 'k1del' });
    h.answers['machineryGroups:deletion'] = () => ({
      startedAt: NOW,
      deleted: 2,
      waiting: 3,
      done: false,
    });
    mount();
    type(slot('delete-address'), 'pat@example.test');
    fireEvent.click(slot('delete-press'));
    fireEvent.click(slot('delete-confirm-press'));
    await flush();
    expect(slot('deletion-progress')).toHaveTextContent(
      'Deleted 2 so far · waiting for 3 messages still coming in',
    );
    expect(slot('deletion-progress')).not.toHaveTextContent('Done');
  });

  it('a finished deletion says how many went', async () => {
    server.deleteMailFrom.mockResolvedValue({ actionId: 'k97d', deletionId: 'k1del' });
    h.answers['machineryGroups:deletion'] = () => ({
      startedAt: NOW,
      deleted: 133,
      waiting: 0,
      done: true,
    });
    mount();
    type(slot('delete-address'), 'pat@example.test');
    fireEvent.click(slot('delete-press'));
    fireEvent.click(slot('delete-confirm-press'));
    await flush();
    expect(slot('deletion-progress')).toHaveTextContent('Done · deleted 133 messages');
    expect(screen.queryByText(G.DELETION_FAILED)).toBeNull();
  });
});
