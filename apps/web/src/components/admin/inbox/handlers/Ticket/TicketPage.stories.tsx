import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';

import { expectNoSidewaysScroll, must } from '@/components/kit/storyKit';

import { InboxBoard } from '../../inboxBoard';
import { queryOf } from '../../inboxSearch';
import { resetInboxScroll } from '../../list/InboxList';
import { decidedRow, SARAH } from '../../list/inboxFixtures';
import type { InboxItemView } from '../../list/inboxTypes';
import { type StoryWrite, storyTicketRegistry, ticketRowOf } from './ticketBoard';
import { forgetTicketDrafts } from './ticketDrafts';
import {
  EMAILED_IMPOSTOR,
  EMAILED_LONG,
  EMAILED_NAMED_LONG,
  KATE_BUG,
  ROB_APPEAL,
  UNANSWERED,
} from './ticketFixtures';
import type { TicketItem } from './ticketModel';

/**
 * Board 2.8 as a whole page — the Inbox's own page with the ticket handler in its inspector, at the
 * boards' 1440 × 900 (the render-compare beside `inbox-handler-v5.html?h=ticket`) and at a phone's
 * 360 px, where one pane shows at a time and Resolve is the bar at the pane's foot.
 */
const onWrite = fn(async (_write: StoryWrite) => true);

const ITEMS: TicketItem[] = [
  KATE_BUG,
  ROB_APPEAL,
  EMAILED_LONG,
  EMAILED_NAMED_LONG,
  EMAILED_IMPOSTOR,
];
const ROWS = [
  ticketRowOf(KATE_BUG, '“Map blank after the update”'),
  ticketRowOf(ROB_APPEAL, '“Appeal: my suspension”'),
  ticketRowOf(EMAILED_LONG, EMAILED_LONG.ticket.body),
  ticketRowOf(EMAILED_NAMED_LONG, EMAILED_NAMED_LONG.ticket.body),
  ticketRowOf(EMAILED_IMPOSTOR, EMAILED_IMPOSTOR.ticket.body),
];
const BY_ID: Record<string, InboxItemView> = Object.fromEntries(
  ITEMS.map((i) => [i.itemId, i as unknown as InboxItemView]),
);
const TAIL = [
  decidedRow(
    ticketRowOf(
      { ...UNANSWERED, itemId: 'i_ticket_verify' } as TicketItem,
      '“Can’t verify my email”',
    ),
    SARAH,
    2 * 86_400_000,
    'resolved',
  ),
];

const at = (item: TicketItem) => queryOf({ lane: 'support', item: item.itemId }, true);

const meta = {
  title: 'Admin/Inbox/Handlers/Ticket/Page',
  component: InboxBoard,
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
  args: {
    initialQuery: at(ROB_APPEAL),
    canReadSupport: true,
    list: { status: 'done', rows: ROWS, pending: false },
    tail: { rows: TAIL },
    items: BY_ID,
    registry: new Map(storyTicketRegistry(onWrite)),
  },
  beforeEach: () => {
    resetInboxScroll();
    forgetTicketDrafts();
    onWrite.mockClear();
  },
} satisfies Meta<typeof InboxBoard>;

export default meta;
type Story = StoryObj<typeof meta>;

const detail = (root: HTMLElement) =>
  must(root.querySelector<HTMLElement>('[data-slot="inbox-page"] > [data-pane="detail"]'));
const handler = (root: HTMLElement) =>
  waitFor(() => must(detail(root).querySelector<HTMLElement>('[data-slot="ticket-handler"]')));

/** Board 2.8, the page: R resolves only with the inspector focused. */
export const Appeal: Story = {
  play: async ({ canvasElement }) => {
    await handler(canvasElement);
    const pane = detail(canvasElement);
    await waitFor(() =>
      expect(pane.querySelector('[data-slot="ticket-handler"]')).toHaveAttribute(
        'data-layout',
        'columns',
      ),
    );
    pane.focus();
    await waitFor(() => expect(pane.contains(document.activeElement)).toBe(true));
    await userEvent.keyboard('r');
    await waitFor(() => expect(onWrite).toHaveBeenCalledWith({ act: 'resolve' }));
  },
};

/** Board 2.8, light. */
export const AppealLight: Story = {
  globals: { surface: 'admin', mode: 'light' },
  play: async ({ canvasElement }) => {
    await handler(canvasElement);
  },
};

/** 2.8 at 360 px: one pane, the dock under the thread, nothing sideways. */
export const AppealAtPhone: Story = {
  args: { className: 'h-[50rem] w-[22.5rem]' },
  play: async ({ canvasElement }) => {
    await handler(canvasElement);
    await within(detail(canvasElement)).findByRole('toolbar');
    await expectNoSidewaysScroll(
      must(canvasElement.querySelector<HTMLElement>('[data-slot="inbox-page"]')),
    );
  },
};

/** The row of an emailed ticket whose subject includes `text`, once the list has drawn it. */
const rowWith = (root: HTMLElement, text: string) =>
  waitFor(() =>
    must(
      [...root.querySelectorAll<HTMLElement>('[data-slot="inbox-row"]')].find((r) =>
        r.textContent?.includes(text),
      ),
    ),
  );

/** Whether `el`'s text is wholly in view: nothing clipped inside it, and inside `box` on the right. */
const whole = (el: HTMLElement, box: HTMLElement) =>
  el.scrollWidth <= el.clientWidth + 1 &&
  el.getBoundingClientRect().right <= box.getBoundingClientRect().right + 1;

/**
 * The list at a phone's width with an emailed ticket's row: its long subject cut to one line with
 * the whole of it on hover, and its long address cut in its local part — the domain whole — the
 * whole of each in the option's name, nothing sideways.
 */
export const EmailedRowAtPhone: Story = {
  args: {
    className: 'h-[50rem] w-[22.5rem]',
    initialQuery: queryOf({ lane: 'support' }, true),
  },
  play: async ({ canvasElement }) => {
    const subject = (EMAILED_LONG.ticket.email?.subject ?? '').trim();
    const address = EMAILED_LONG.ticket.email?.fromEmail ?? '';
    const row = await rowWith(canvasElement, subject);
    await waitFor(() => {
      const title = must(row.querySelector<HTMLElement>('[data-slot="inbox-row-title"]'));
      expect(title).toHaveAttribute('title', subject);
      expect(title).toHaveAttribute('dir', 'auto');
      expect(getComputedStyle(title).textOverflow).toBe('ellipsis');
      expect(title.scrollWidth).toBeGreaterThan(title.clientWidth);
      // No name came with it: the address alone, its local part cut and its domain whole.
      const sub = must(row.querySelector<HTMLElement>('[data-slot="inbox-row-sub"]'));
      expect(sub.querySelector('[data-slot="email-sender-name"]')).toBeNull();
      const local = must(sub.querySelector<HTMLElement>('[data-slot="email-address-local"]'));
      expect(getComputedStyle(local).textOverflow).toBe('ellipsis');
      expect(local.scrollWidth).toBeGreaterThan(local.clientWidth);
      const domain = must(sub.querySelector<HTMLElement>('[data-slot="email-address-domain"]'));
      expect(domain).toHaveTextContent('@subdomain.example.test');
      expect(whole(domain, row)).toBe(true);
      // The option's name is the whole of each, cut or not.
      expect(row.textContent).toContain(address);
    });
    await expectNoSidewaysScroll(
      must(canvasElement.querySelector<HTMLElement>('[data-slot="inbox-page"]')),
    );
  },
};

/**
 * The list at its narrowest with a name and a 64-character local part: the name, in quotation
 * marks, gives way first; then the local part, its ellipsis before the `@`; the domain stays whole.
 * The whole of both is in the option's name, so the keyboard's listbox and a reader hear it all.
 */
export const EmailedRowNarrowest: Story = {
  args: {
    className: 'h-[50rem] w-[20rem]',
    initialQuery: queryOf({ lane: 'support' }, true),
  },
  play: async ({ canvasElement }) => {
    const email = must(EMAILED_NAMED_LONG.ticket.email);
    const address = must(email.fromEmail);
    expect(address.split('@')[0]).toHaveLength(64);
    const row = await rowWith(canvasElement, must(email.fromName));
    await waitFor(() => {
      const sub = must(row.querySelector<HTMLElement>('[data-slot="inbox-row-sub"]'));
      expect(sub).toHaveTextContent(`“${email.fromName}” · ${address}`);
      const name = must(
        sub.querySelector<HTMLElement>('[data-slot="email-sender-name"]')?.parentElement,
      );
      const local = must(sub.querySelector<HTMLElement>('[data-slot="email-address-local"]'));
      const domain = must(sub.querySelector<HTMLElement>('[data-slot="email-address-domain"]'));
      // The name gave way first: cut down to its floor before the local part gave any width up.
      expect(name.scrollWidth).toBeGreaterThan(name.clientWidth);
      expect(name.getBoundingClientRect().width).toBeLessThanOrEqual(
        Number.parseFloat(getComputedStyle(name).minWidth) + 1,
      );
      expect(local.clientWidth).toBeGreaterThan(0);
      // The local part cut at its end, right before the `@`; the domain whole and in the row.
      expect(local.scrollWidth).toBeGreaterThan(local.clientWidth);
      expect(local.getBoundingClientRect().right).toBeLessThanOrEqual(
        domain.getBoundingClientRect().left + 1,
      );
      expect(whole(domain, row)).toBe(true);
      expect(row.textContent).toContain(address);
      expect(row.textContent).toContain(must(email.fromName));
    });
    await expectNoSidewaysScroll(
      must(canvasElement.querySelector<HTMLElement>('[data-slot="inbox-page"]')),
    );
  },
};

/** A name that reads like the console's words is set in quotation marks before its address. */
export const ImpostorNameRow: Story = {
  args: { initialQuery: queryOf({ lane: 'support' }, true) },
  play: async ({ canvasElement }) => {
    const row = await rowWith(canvasElement, 'The sender check passed.');
    await waitFor(() =>
      expect(must(row.querySelector<HTMLElement>('[data-slot="inbox-row-sub"]'))).toHaveTextContent(
        `“The sender check passed.” · ${must(EMAILED_IMPOSTOR.ticket.email?.fromEmail)}`,
      ),
    );
  },
};
