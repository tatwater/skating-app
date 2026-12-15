import { fireEvent, render, within } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { KeysProvider } from '@/lib/keys';

import { stubJsdomAnimations } from '../../../body/tabs/jsdomStubs';
import { FAILED_READ } from '../../../reads/readFailureFixtures';
import * as W from '../staff/staffWords';
import {
  CODE,
  FOUND_BOTH,
  FOUND_GONE,
  FOUND_PERSON,
  FOUND_STAFF,
  NOT_A_REF,
  NOT_FOUND,
  PROFILE,
  staffMatch,
} from './refFixtures';
import * as R from './refWords';

/**
 * **The REF box, wired**: the real box and card, with only the router, the role, the read layer and
 * the toast stood in. Every read is recorded by name with its arguments and answered from
 * `h.answers`.
 */

type Asked = { name: string; args: Record<string, unknown> };
const h = {
  can: (_c: string) => true,
  asked: [] as Asked[],
  answer: (_args: Record<string, unknown>): unknown => FOUND_PERSON,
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
        reads[k] = name === 'machineryNotifications:lookupEmailRef' ? h.answer(spec.args) : null;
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

const { RefLookup, REF_LOOKUP_FAILED_KEY } = await import('./RefLookup');

const onOpenStaffMail = vi.fn();
const mount = () =>
  render(<RefLookup onOpenStaffMail={onOpenStaffMail} timeZone="America/New_York" />, {
    wrapper: KeysProvider,
  });
const lookups = () => h.asked.filter((a) => a.name === 'machineryNotifications:lookupEmailRef');
const slot = (name: string, root: ParentNode = document) =>
  root.querySelector<HTMLElement>(`[data-slot="${name}"]`);
const input = () => slot('ref-input') as HTMLInputElement;
const card = () => slot('ref-card');
const type = (text: string) => fireEvent.change(input(), { target: { value: text } });
const find = (text = CODE) => {
  type(text);
  fireEvent.click(slot('ref-find') as HTMLElement);
};

beforeAll(stubJsdomAnimations);
beforeEach(() => {
  toasts.mockReset();
  navigate.mockReset();
  onOpenStaffMail.mockReset();
  h.can = () => true;
  h.asked = [];
  h.answer = () => FOUND_PERSON;
});

describe('the REF box', () => {
  it('is not drawn, and reads nothing, for a viewer without machinery.read', () => {
    h.can = (c) => c !== 'machinery.read';
    const { container } = mount();
    expect(container).toBeEmptyDOMElement();
    expect(lookups()).toEqual([]);
  });

  it('asks nothing as it is typed, and asks what was typed (trimmed) on Find', () => {
    mount();
    expect(slot('ref-find')).toBeDisabled();
    type('  4c1d 90ae ');
    expect(lookups()).toEqual([]);
    expect(card()).toBeNull();
    fireEvent.click(slot('ref-find') as HTMLElement);
    expect(lookups().at(-1)?.args).toEqual({ code: '4c1d 90ae' });
  });

  it('⏎ in the field finds too; blank text asks nothing', () => {
    mount();
    type('   ');
    fireEvent.submit(input().closest('form') as HTMLFormElement);
    expect(lookups()).toEqual([]);
    type(CODE);
    fireEvent.submit(input().closest('form') as HTMLFormElement);
    expect(lookups().at(-1)?.args).toEqual({ code: CODE });
  });

  it('draws a person’s email: its kind, who, when, what Resend said, its id, their page', () => {
    mount();
    find();
    const c = card() as HTMLElement;
    expect(slot('ref-head', c)).toHaveTextContent(`REF ${CODE}`);
    const match = slot('ref-match', c) as HTMLElement;
    expect(match).toHaveAttribute('data-log', 'person');
    expect(slot('ref-match-title', match)).toHaveTextContent('Data export');
    expect(slot('ref-match-audience', match)).toHaveTextContent(R.TO_A_PERSON);
    expect(slot('ref-fact-sent', match)).toHaveTextContent('Wed 14 Oct · 12:12');
    expect(slot('ref-fact-outcome', match)).toHaveTextContent('Accepted by Resend');
    expect(slot('ref-fact-resend', match)).toHaveTextContent('4ef9a417');
    expect(c).not.toHaveTextContent('@');
    fireEvent.click(within(match).getByRole('button', { name: R.OPEN_PERSON }));
    expect(navigate).toHaveBeenCalledWith({ to: '/admin/people/$id', params: { id: PROFILE } });
    expect(toasts).not.toHaveBeenCalled();
  });

  it('an account gone: no link, the outcome amber', () => {
    h.answer = () => FOUND_GONE;
    mount();
    find();
    const match = slot('ref-match') as HTMLElement;
    expect(within(match).queryByRole('button', { name: R.OPEN_PERSON })).toBeNull();
    expect(slot('ref-fact-outcome', match)).toHaveClass('text-warn');
    expect(slot('ref-fact-resend', match)).toBeNull();
  });

  it('a staff email opens on To staff, closing the card, and follows where it points', () => {
    h.answer = () => FOUND_STAFF;
    mount();
    find();
    const match = slot('ref-match') as HTMLElement;
    expect(match).toHaveAttribute('data-log', 'staff');
    expect(slot('ref-match-title', match)).toHaveTextContent('Safety flag');
    expect(slot('ref-fact-people', match)).toHaveTextContent(W.FOUNDER_ADDRESS);
    fireEvent.click(within(match).getByRole('button', { name: W.INBOX_LINK }));
    expect(navigate).toHaveBeenCalledWith({
      to: '/admin/inbox',
      search: { item: 'flag:k57flag0001' },
    });
    fireEvent.click(within(match).getByRole('button', { name: R.OPEN_STAFF_MAIL }));
    expect(onOpenStaffMail).toHaveBeenCalledWith(staffMatch().id);
    expect(card()).toBeNull();
  });

  it('a staff link to a page navigates to it', () => {
    h.answer = () => ({
      code: CODE,
      matches: [staffMatch({ kind: 'imagery', ref: null, sentTo: 'admins' })],
    });
    mount();
    find();
    fireEvent.click(within(card() as HTMLElement).getByRole('button', { name: W.IMAGERY_LINK }));
    expect(navigate).toHaveBeenCalledWith({ to: '/admin/machinery/imagery' });
  });

  it('a code on both logs draws both, and says so', () => {
    h.answer = () => FOUND_BOTH;
    mount();
    find();
    expect(slot('ref-clash')).toHaveTextContent(R.matchesNote(2));
    expect(
      [...document.querySelectorAll('[data-slot="ref-match"]')].map((m) =>
        m.getAttribute('data-log'),
      ),
    ).toEqual(['person', 'staff']);
  });

  it('not a REF, and nobody’s REF: a calm line in the card, never a toast', () => {
    h.answer = () => NOT_A_REF;
    mount();
    find('hello');
    expect(slot('ref-not-a-ref')).toHaveTextContent(R.NOT_A_REF);
    expect(slot('ref-head')).toHaveTextContent(/^REF$/);
    h.answer = () => NOT_FOUND;
    find('0000-0000');
    expect(slot('ref-none')).toHaveTextContent(R.NOT_FOUND);
    expect(slot('ref-head')).toHaveTextContent('REF 0000-0000');
    expect(toasts).not.toHaveBeenCalled();
  });

  it('on its way: a skeleton, and a reader hears it', () => {
    h.answer = () => undefined;
    mount();
    find();
    expect(card()?.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(slot('ref-status')).toHaveTextContent(R.LOOKING);
  });

  it('a failed read is a toast with Try again, and no card', () => {
    h.answer = () => FAILED_READ;
    mount();
    find();
    expect(toasts).toHaveBeenCalledWith(
      expect.objectContaining({
        id: `cron-read:${REF_LOOKUP_FAILED_KEY}`,
        title: R.LOOKUP_FAILED,
        tone: 'bad',
        action: expect.objectContaining({ label: 'Try again' }),
      }),
    );
    expect(card()).toBeNull();
  });

  it('Esc and the close put the card away, keeping the text; typing again does too', () => {
    mount();
    find();
    fireEvent.keyDown(input(), { key: 'Escape' });
    expect(card()).toBeNull();
    expect(input().value).toBe(CODE);
    fireEvent.click(slot('ref-find') as HTMLElement);
    expect(card()).not.toBeNull();
    fireEvent.click(slot('ref-close') as HTMLElement);
    expect(card()).toBeNull();
    fireEvent.click(slot('ref-find') as HTMLElement);
    type('4C1D-90AF');
    expect(card()).toBeNull();
    // Esc with nothing open is left to the page.
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    input().dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });
});
