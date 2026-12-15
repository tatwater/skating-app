import { act, fireEvent, render, within } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { KeysProvider } from '@/lib/keys';

import { stubJsdomAnimations } from '../../../body/tabs/jsdomStubs';
import { FAILED_READ } from '../../../reads/readFailureFixtures';
import {
  DIGEST,
  IMAGERY,
  NOW,
  SAFETY,
  SEASON_OPENED,
  SMUGGLED_ADDRESS,
  SMUGGLED_NAME,
  STAFF_MAIL,
  STAFF_MAIL_EMPTY,
  STAFF_MAIL_MORE,
  STAFF_MAIL_PENDING,
  STAFF_MAIL_SMUGGLED,
  SUPPORT,
  staffEmail,
  TEST_DONE,
} from './staffFixtures';
import { whenOf } from './staffMailModel';
import * as W from './staffWords';

/**
 * ***To staff*, wired**: the real pane and view, with only the router, the role, the read layer and
 * the toast stood in. Every read is recorded by name with its arguments and answered from
 * `h.answers`.
 */

type Asked = { name: string; args: Record<string, unknown> };
const h = {
  can: (_c: string) => true,
  asked: [] as Asked[],
  answers: {} as Record<string, (args: Record<string, unknown>) => unknown>,
};

const navigate = vi.fn();
vi.doMock('@tanstack/react-router', () => ({ useNavigate: () => navigate }));
vi.doMock('@/lib/useRole', () => ({ useRole: () => ({ can: (c: string) => h.can(c) }) }));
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

const { StaffMailPane } = await import('./StaffMailPane');

const onSelect = vi.fn();
const mount = (selected?: string) =>
  render(<StaffMailPane selected={selected} onSelect={onSelect} />, { wrapper: KeysProvider });
const asked = (name: string) => h.asked.filter((a) => a.name === name);
const must = <T,>(x: T | null | undefined, what: string): T => {
  if (x == null) throw new Error(`missing: ${what}`);
  return x;
};
const slot = (name: string, root: ParentNode = document) =>
  must(root.querySelector<HTMLElement>(`[data-slot="${name}"]`), name);
const list = () => must(document.querySelector<HTMLElement>('[role="listbox"]'), 'list');
const options = () => within(list()).queryAllByRole('option');
const DAY = 86_400_000;

beforeAll(stubJsdomAnimations);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  toasts.mockReset();
  navigate.mockReset();
  onSelect.mockReset();
  h.can = () => true;
  h.asked = [];
  h.answers = { 'machineryNotifications:staffMail': () => STAFF_MAIL };
});
afterEach(() => vi.useRealTimers());

describe('the read', () => {
  it('asks staffMail for the UTC day of the viewer’s clock', () => {
    mount();
    expect(asked('machineryNotifications:staffMail').at(-1)?.args).toEqual({
      day: Math.floor(NOW / DAY) * DAY,
    });
  });

  it('reads nothing for a viewer without machinery.read, and draws no rows', () => {
    h.can = () => false;
    mount();
    expect(asked('machineryNotifications:staffMail')).toEqual([]);
    expect(document.querySelector('[role="listbox"]')).toBeNull();
  });

  it('a failed read is a toast with Try again, never inline, and no list claims nothing went out', () => {
    h.answers['machineryNotifications:staffMail'] = () => FAILED_READ;
    mount();
    expect(toasts).toHaveBeenCalledWith(
      expect.objectContaining({
        title: W.READ_FAILED,
        tone: 'bad',
        action: expect.objectContaining({ label: 'Try again' }),
      }),
    );
    expect(document.body).not.toHaveTextContent(W.READ_FAILED);
    expect(document.body).not.toHaveTextContent(W.EMPTY);
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    expect(slot('staff-list-title')).toHaveTextContent('Last 30 days');
  });

  it('loading is the list’s skeleton, not empty', () => {
    h.answers['machineryNotifications:staffMail'] = () => undefined;
    mount();
    expect(list()).toHaveAttribute('aria-busy', 'true');
    expect(document.body).not.toHaveTextContent(W.EMPTY);
  });
});

describe('the list', () => {
  it('every record, newest first, each its tag, its kind in words, who and when', () => {
    mount();
    const rows = options();
    expect(rows).toHaveLength(STAFF_MAIL.mail.length);
    // Each row's time is the viewer's clock (the runner's zone here): read through the model's rule.
    const when = (at: number) => whenOf(at, NOW);
    expect(rows[0]).toHaveTextContent(/Test.*Test send.*2 phones · 2 ok · Email accepted/);
    expect(rows[0]).toHaveTextContent(when(TEST_DONE.sentAt));
    expect(rows[1]).toHaveTextContent(/Imagery.*Imagery needs a look.*Admins · 2 of 2/);
    expect(rows[1]).toHaveTextContent(when(IMAGERY.sentAt));
    expect(rows[2]).toHaveTextContent(/Alert.*Safety ticket.*Every active staff member · 3 of 3/);
    expect(rows[2]).toHaveTextContent(when(SUPPORT.sentAt));
    expect(rows[3]).toHaveTextContent(/Alert.*New in Support.*Every active staff member · 3 of 3/);
    const watch = rows.find((r) => r.textContent?.includes('Ice watch started'));
    expect(watch).toHaveTextContent(
      /Ice watch.*Season watch · Ice watch started.*Every active staff member · 3 of 3/,
    );
    expect(document.body).toHaveTextContent(W.NOBODY);
    expect(slot('staff-list-title').parentElement).toHaveTextContent('Newest first');
    expect(list()).toHaveTextContent(`All ${STAFF_MAIL.mail.length}`);
  });

  it('more past the cap says so in words', () => {
    h.answers['machineryNotifications:staffMail'] = () => STAFF_MAIL_MORE;
    mount();
    expect(list()).toHaveTextContent(W.moreThanListed(STAFF_MAIL.mail.length));
  });

  it('an empty month says so, and the detail has nothing to show', () => {
    h.answers['machineryNotifications:staffMail'] = () => STAFF_MAIL_EMPTY;
    mount();
    expect(list()).toHaveTextContent(W.EMPTY);
    expect(slot('staff-none')).toHaveTextContent(W.NOTHING_OPEN);
  });

  it('a press on a row selects it', () => {
    mount();
    fireEvent.click(within(list()).getByRole('option', { name: /Imagery needs a look/ }));
    expect(onSelect).toHaveBeenCalledWith(IMAGERY.id);
  });
});

describe('the detail', () => {
  it('the newest when none is selected', () => {
    mount();
    expect(slot('staff-detail')).toHaveAttribute('data-kind', 'test');
    expect(slot('staff-detail-title')).toHaveTextContent('Test send');
  });

  it('an alert: sent, people N of M, sent by Resend; its Inbox item a link', () => {
    mount(SUPPORT.id);
    const d = slot('staff-detail');
    expect(slot('staff-detail-title', d)).toHaveTextContent('Safety ticket');
    // A safety ticket's email goes to every active moderator and admin.
    expect(slot('staff-detail-audience', d)).toHaveTextContent('Every active staff member');
    expect(slot('staff-detail-badge', d)).toHaveTextContent('Sent · 3 of 3');
    expect(slot('stat-people', d)).toHaveTextContent(/People\s*3\s*of 3/);
    expect(slot('stat-by', d)).toHaveTextContent('Resend');
    fireEvent.click(slot('staff-link', d));
    expect(navigate).toHaveBeenCalledWith({
      to: '/admin/inbox',
      search: { item: 'ticket:k17abcdef0123456789' },
    });
  });

  it('the Support lane’s hourly email opens the Support lane', () => {
    mount(DIGEST.id);
    fireEvent.click(slot('staff-link'));
    expect(navigate).toHaveBeenLastCalledWith({ to: '/admin/inbox', search: { lane: 'support' } });
  });

  it('a flag opens its item; the watch’s Start imagery email Imagery; imagery Imagery', () => {
    const { unmount } = mount(SAFETY.id);
    fireEvent.click(slot('staff-link'));
    expect(navigate).toHaveBeenLastCalledWith({
      to: '/admin/inbox',
      search: { item: 'flag:k27abcdef0123456789' },
    });
    unmount();
    const watch = mount(SEASON_OPENED.id);
    fireEvent.click(slot('staff-link'));
    // *Ice watch started* asks for Start imagery: it points where its own button does.
    expect(navigate).toHaveBeenLastCalledWith({ to: '/admin/machinery/imagery' });
    watch.unmount();
    mount(IMAGERY.id);
    fireEvent.click(slot('staff-link'));
    expect(navigate).toHaveBeenLastCalledWith({ to: '/admin/machinery/imagery' });
  });

  it('a test: its pushes, its email, no link; still sending says so', () => {
    const done = mount(TEST_DONE.id);
    expect(slot('stat-push')).toHaveTextContent(/2\s*phones\s*2 ok/);
    expect(document.querySelector('[data-slot="staff-link"]')).toBeNull();
    done.unmount();
    h.answers['machineryNotifications:staffMail'] = () => STAFF_MAIL_PENDING;
    mount();
    expect(slot('staff-detail-badge')).toHaveTextContent('Sending');
    expect(slot('staff-test-note')).toHaveTextContent(W.SENDING_NOTE);
  });

  it('a record the list doesn’t hold, and its own read finds none, says so, never another’s detail', () => {
    h.answers['machineryNotifications:staffMailRecord'] = () => null;
    mount('k57notinthelist');
    expect(asked('machineryNotifications:staffMailRecord').at(-1)?.args).toEqual({
      id: 'k57notinthelist',
    });
    expect(slot('staff-none')).toHaveTextContent(W.NOT_IN_LIST);
    expect(document.querySelector('[data-slot="staff-detail"]')).toBeNull();
  });

  it('a kept record past the list’s 30 days (as the REF box opens it) is read on its own and opens in place', () => {
    const older = staffEmail(90, { kind: 'seasonWatch', sentAt: NOW - 33 * DAY, ref: 'opened' });
    h.answers['machineryNotifications:staffMailRecord'] = () => older;
    mount(older.id);
    expect(options()).toHaveLength(STAFF_MAIL.mail.length + 1);
    expect(options().at(-1)).toHaveAttribute('aria-selected', 'true');
    expect(slot('staff-detail')).toBeInTheDocument();
    expect(document.querySelector('[data-slot="staff-none"]')).toBeNull();
  });

  it('a listed record is not drawn twice; a record read that fails is a toast and the list stands', () => {
    h.answers['machineryNotifications:staffMailRecord'] = () => SEASON_OPENED;
    const listed = mount(SEASON_OPENED.id);
    expect(options()).toHaveLength(STAFF_MAIL.mail.length);
    listed.unmount();
    h.answers['machineryNotifications:staffMailRecord'] = () => FAILED_READ;
    mount('k57notinthelist');
    expect(toasts).toHaveBeenCalledWith(
      expect.objectContaining({ title: W.READ_FAILED, tone: 'bad' }),
    );
    expect(options()).toHaveLength(STAFF_MAIL.mail.length);
    // A read that couldn't answer is never drawn as a record that isn't there.
    expect(document.body).not.toHaveTextContent(W.NOT_IN_LIST);
    expect(document.querySelector('[data-slot="staff-detail"]')).toBeNull();
  });

  it('a record the list doesn’t hold is not called missing while its own read is still loading', () => {
    h.answers['machineryNotifications:staffMailRecord'] = () => undefined;
    mount('k57notinthelist');
    expect(options()).toHaveLength(STAFF_MAIL.mail.length);
    expect(document.body).not.toHaveTextContent(W.NOT_IN_LIST);
    expect(document.querySelector('[data-slot="staff-detail"]')).toBeNull();
  });

  it('Esc in the detail goes back to the list', () => {
    vi.useFakeTimers({ toFake: ['Date', 'requestAnimationFrame'] });
    vi.setSystemTime(NOW);
    Element.prototype.scrollIntoView ??= () => {};
    mount();
    const pane = must(document.querySelector<HTMLElement>('[data-pane="detail"]'), 'detail');
    pane.focus();
    fireEvent.keyDown(pane, { key: 'Escape' });
    act(() => {
      vi.advanceTimersToNextFrame();
    });
    expect(document.activeElement).toBe(list());
  });
});

describe('counts and kinds only', () => {
  it('no row and no detail draws a name or an address, even one smuggled into a reference', () => {
    h.answers['machineryNotifications:staffMail'] = () => STAFF_MAIL_SMUGGLED;
    const shown: string[] = [];
    for (const row of STAFF_MAIL_SMUGGLED.mail) {
      const { unmount, container } = mount(row.id);
      shown.push(container.textContent ?? '');
      expect(container).not.toHaveTextContent(SMUGGLED_NAME);
      expect(container).not.toHaveTextContent(SMUGGLED_ADDRESS);
      expect(container).not.toHaveTextContent('@');
      // A reference of no known shape is no link either.
      expect(
        container.querySelector('[data-slot="staff-link"][data-to="/admin/inbox"]'),
      ).toBeNull();
      unmount();
    }
    expect(shown).toHaveLength(STAFF_MAIL_SMUGGLED.mail.length);
  });
});
