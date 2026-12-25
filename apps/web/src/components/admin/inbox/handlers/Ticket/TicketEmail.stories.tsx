import type { Meta, StoryObj } from '@storybook/react-vite';
import type { ReactNode } from 'react';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';

import { expectNoSidewaysScroll, must } from '@/components/kit/storyKit';
import { ThemePair } from '../../../../../../.storybook/theme';
import { StoryTicketInspector, type StoryWrite } from './ticketBoard';
import { forgetTicketDrafts } from './ticketDrafts';
import {
  APP_WITH_EMAIL,
  EMAILED_ANSWERS,
  EMAILED_AUTOMATED,
  EMAILED_BANNED,
  EMAILED_EXCERPT,
  EMAILED_FAILED,
  EMAILED_FAILED_BANNED,
  EMAILED_FAILED_HINT,
  EMAILED_FAILED_SUSPENDED,
  EMAILED_GLI_NAME,
  EMAILED_IMPOSTOR,
  EMAILED_LONG,
  EMAILED_NO_HINT,
  EMAILED_NO_INBOUND,
  EMAILED_OWN_ADDRESS,
  EMAILED_OWN_DOMAIN,
  EMAILED_RTL,
  EMAILED_STRAY,
  EMAILED_SUSPENDED,
  EMAILED_TEN_FILES,
  EMAILED_TWO_ACCOUNTS,
  LONG_DOUBLE_EXTENSION,
  SAM_ADDRESS,
  SAM_EMAILED,
} from './ticketFixtures';
import type { TicketItem } from './ticketModel';

/**
 * A ticket that came by email, and an app ticket holding answers emailed back: the subject as the
 * title, the sender (never a person's circle), the check, the hint, the folds, every mark an answer
 * can carry, and the dock's lines — in both modes at the board's inspector size, and at a phone's.
 *
 * Every read sits inside one retry (`waitFor`), and each fold is read after it settles: a fold's
 * panel grows on the motion tokens, so nothing is read from it mid-transition.
 */
const onWrite = fn(async (_write: StoryWrite) => true);

const meta = {
  title: 'Admin/Inbox/Handlers/Ticket/Email',
  parameters: { layout: 'fullscreen' },
  globals: { surface: 'admin' },
  beforeEach: () => {
    forgetTicketDrafts();
    onWrite.mockReset();
    onWrite.mockImplementation(async () => true);
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const pair = (ui: () => ReactNode) => (
  <ThemePair surface="admin" columns="one">
    {ui}
  </ThemePair>
);
const quads = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>('[data-theme-scope]')];
const inspector = (item: TicketItem) =>
  pair(() => <StoryTicketInspector item={item} onWrite={onWrite} />);
const slot = (q: ParentNode, name: string) => q.querySelector<HTMLElement>(`[data-slot="${name}"]`);
const slots = (q: ParentNode, name: string) => [
  ...q.querySelectorAll<HTMLElement>(`[data-slot="${name}"]`),
];

const HINT_WARNING =
  'Anyone can fake a sender, so don’t change anything on the account from an email alone.';
const CHECK_FAILED = 'The sender check failed — treat this as unverified.';
const MATCHED = 'Matched by email address. They weren’t signed in.';
const NO_ACCOUNT = 'They wrote in by email, so no account is attached to this ticket.';

/**
 * Sam's email: the subject as the title, the name beside the address under the mail glyph, the
 * hint with its link into People and the check passed; the opening email once, its quoted history
 * folded; Sam's answer marked as from this address; the dock's foot and its standing line.
 */
export const Emailed: Story = {
  render: () => inspector(SAM_EMAILED),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      const s = within(q);
      await waitFor(() => {
        expect(
          s.getByRole('heading', { name: 'Can’t sign in after changing phones' }),
        ).toBeVisible();
        const sender = must(slot(q, 'ticket-sender'));
        // A visible label, and the name in quotation marks before the address.
        expect(sender).toHaveTextContent(`From “Sam Ortiz” ${SAM_ADDRESS}`);
        expect(must(slot(q, 'ticket-sender-label'))).toBeVisible();
        // Not a person record: the glyph, never a circle.
        expect(sender.querySelector('svg')).not.toBeNull();
        expect(
          must(slot(q, 'ticket-email-head')).querySelector('[role="img"][aria-label]'),
        ).toBeNull();
        const hint = must(slot(q, 'ticket-hint'));
        expect(hint).toHaveTextContent(
          `This address is on @sam’s account. ${HINT_WARNING} The sender check passed.`,
        );
        const link = within(hint).getByRole('link', { name: '@sam' });
        expect(link).toHaveAttribute('href', '#/admin/people/p_sam');
        // Inside the console: never a new tab.
        expect(link).not.toHaveAttribute('target');
        expect(slot(q, 'ticket-check-failed')).toBeNull();
        // The opening email once, in the excerpt's place, labeled as emailed in.
        expect(slot(q, 'ticket-body')).toBeNull();
        const opening = must(q.querySelector<HTMLElement>('[data-opening]'));
        expect(opening).toHaveTextContent('Emailed in');
        expect(opening.querySelector('[data-slot="thread-message-glyph"]')).not.toBeNull();
        expect(opening.querySelector('[data-slot="thread-message-face"]')).toBeNull();
        // No account is attached to an emailed ticket: nothing to open in People, no Related. The
        // check passed and the address is on one account, so the side shows it, under its label.
        expect(s.queryByRole('link', { name: /Open in People/ })).toBeNull();
        const user = must(slot(q, 'ticket-user'));
        expect(must(slot(q, 'ticket-user-matched'))).toHaveTextContent(MATCHED);
        expect(user).toHaveTextContent('Sam Ortiz');
        expect(user).toHaveTextContent('Active');
        expect(user).not.toHaveTextContent('Tickets');
        expect(within(user).queryByRole('button')).toBeNull();
        expect(within(user).queryByRole('link')).toBeNull();
        expect(slot(q, 'ticket-related')).toBeNull();
        // Sam's answer, through its reply link from the ticket's own address.
        expect(slot(q, 'ticket-answered-here')).toHaveTextContent('Answered from this address');
        // The dock: to the address, the foot, the standing line under the field.
        expect(slot(q, 'reply-dock-to')).toHaveTextContent(`To ${SAM_ADDRESS}`);
        // The label in its capitals; the address as it is stored, isolated.
        const to = must(slot(q, 'ticket-dock-address'));
        expect(getComputedStyle(to).textTransform).toBe('none');
        expect(getComputedStyle(to).unicodeBidi).toBe('isolate');
        expect(slot(q, 'reply-dock-foot')).toHaveTextContent(
          'They can answer by replying to the email.',
        );
        expect(slot(q, 'ticket-email-cant-prove')).toHaveTextContent(
          'Email can’t prove who’s writing.',
        );
        expect(slot(q, 'ticket-automated-sender')).toBeNull();
      });
      // The opening's quoted history: folded, its toggle drawn and saying so.
      const opening = must(q.querySelector<HTMLElement>('[data-opening]'));
      const toggle = within(opening).getByRole('button', { name: 'Show quoted text' });
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await expect(opening).not.toHaveTextContent('It sent a code');
      await userEvent.click(toggle);
      await waitFor(() => {
        const open = within(opening).getByRole('button', { name: 'Hide quoted text' });
        expect(open).toHaveAttribute('aria-expanded', 'true');
        expect(must(slot(opening, 'ticket-quoted-text'))).toHaveTextContent('It sent a code');
      });
    }
  },
};

/** The check failed and no account holds the address: the caution on its own, no hint line. */
export const CheckFailed: Story = {
  render: () => inspector(EMAILED_FAILED),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      await waitFor(() => {
        expect(slot(q, 'ticket-check-failed')).toHaveTextContent(CHECK_FAILED);
        expect(slot(q, 'ticket-hint')).toBeNull();
      });
    }
  },
};

/**
 * The check failed and the address is on an account: the caution in the hint, said once, the line
 * drawn as a warning, and no word on the screen saying anything passed.
 */
const failedHint =
  (standing: string): Story['play'] =>
  async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      await waitFor(() => {
        const hint = must(slot(q, 'ticket-hint'));
        expect(hint).toHaveTextContent(
          `This address is on @sam’s account${standing}. ${HINT_WARNING} ${CHECK_FAILED}`,
        );
        expect(hint).toHaveAttribute('data-tone', 'warn');
        expect(slot(q, 'ticket-check-failed')).toBeNull();
        expect(q.textContent?.split(CHECK_FAILED)).toHaveLength(2);
        expect(q).not.toHaveTextContent(/passed/i);
        // A failed check shows no account at the side, whichever the address is on.
        expect(slot(q, 'ticket-user')).toHaveTextContent(NO_ACCOUNT);
        expect(slot(q, 'ticket-user-matched')).toBeNull();
      });
    }
  };

export const CheckFailedWithHint: Story = {
  render: () => inspector(EMAILED_FAILED_HINT),
  play: failedHint(''),
};

/** A failed check, and the address on a suspended account. */
export const CheckFailedOnSuspended: Story = {
  render: () => inspector(EMAILED_FAILED_SUSPENDED),
  play: failedHint(', which is suspended'),
};

/** A failed check, and the address on a banned account. */
export const CheckFailedOnBanned: Story = {
  render: () => inspector(EMAILED_FAILED_BANNED),
  play: failedHint(', which is banned'),
};

/**
 * A name that reads like the console's own words: set in quotation marks after *From*, before the
 * address, so it can't pass for the console saying so — and no check is said, as none was read.
 */
export const ImpostorName: Story = {
  render: () => inspector(EMAILED_IMPOSTOR),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      await waitFor(() => {
        expect(must(slot(q, 'ticket-sender'))).toHaveTextContent(
          `From “The sender check passed.” ${SAM_ADDRESS}`,
        );
        expect(slot(q, 'ticket-hint')).toBeNull();
        // The only "passed" on the screen is inside the name's quotation marks.
        expect(q.textContent?.split('passed')).toHaveLength(2);
      });
    }
  },
};

/** A name that claims to be us, on a failed check: quoted, beside the address, under the caution. */
export const NameClaimsToBeUs: Story = {
  render: () => inspector(EMAILED_GLI_NAME),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      await waitFor(() => {
        expect(must(slot(q, 'ticket-sender'))).toHaveTextContent(
          `From “Gli Support” ${SAM_ADDRESS}`,
        );
        expect(slot(q, 'ticket-check-failed')).toHaveTextContent(CHECK_FAILED);
      });
    }
  },
};

/** The address is on a suspended account: the hint says so, and the side shows it until when. */
export const HintSuspended: Story = {
  render: () => inspector(EMAILED_SUSPENDED),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      await waitFor(() => {
        expect(slot(q, 'ticket-hint')).toHaveTextContent(
          `This address is on @sam’s account, which is suspended. ${HINT_WARNING}`,
        );
        expect(must(slot(q, 'ticket-user-matched'))).toHaveTextContent(MATCHED);
        expect(must(slot(q, 'ticket-user-standing'))).toHaveTextContent('Suspended');
        expect(slot(q, 'ticket-user')).toHaveTextContent('Until20 Oct');
      });
    }
  },
};

/** The address is on a banned account: the hint and the side both say so. */
export const HintBanned: Story = {
  render: () => inspector(EMAILED_BANNED),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      await waitFor(() => {
        expect(slot(q, 'ticket-hint')).toHaveTextContent(
          `This address is on @sam’s account, which is banned. ${HINT_WARNING}`,
        );
        expect(must(slot(q, 'ticket-user-matched'))).toHaveTextContent(MATCHED);
        expect(must(slot(q, 'ticket-user-standing'))).toHaveTextContent('Banned');
      });
    }
  },
};

/** A passed check, and the address on two accounts: no hint, and no account at the side. */
export const TwoAccounts: Story = {
  render: () => inspector(EMAILED_TWO_ACCOUNTS),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      await waitFor(() => {
        expect(slot(q, 'ticket-hint')).toBeNull();
        expect(slot(q, 'ticket-user')).toHaveTextContent(NO_ACCOUNT);
        expect(slot(q, 'ticket-user-matched')).toBeNull();
      });
    }
  },
};

/** No account holds the address: no line at all — never "no account found". */
export const NoHint: Story = {
  render: () => inspector(EMAILED_NO_HINT),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      await waitFor(() => {
        expect(slot(q, 'ticket-sender')).toBeVisible();
        expect(slot(q, 'ticket-hint')).toBeNull();
        expect(slot(q, 'ticket-check-failed')).toBeNull();
        expect(q).not.toHaveTextContent(/no account found/i);
      });
    }
  },
};

/** A reply link for a conversation that's gone; no subject and no name: the address alone. */
export const Stray: Story = {
  render: () => inspector(EMAILED_STRAY),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      await waitFor(() => {
        expect(slot(q, 'ticket-stray')).toHaveTextContent(
          'Sent to a conversation we no longer have.',
        );
        expect(slot(q, 'ticket-subject')).toBeNull();
        // No name: the label and the address alone, nothing in quotation marks.
        expect(slot(q, 'ticket-sender')).toHaveTextContent(`From ${SAM_ADDRESS}`);
        expect(slot(q, 'ticket-sender')).not.toHaveTextContent('“');
        expect(slot(q, 'ticket-sender-name')).toBeNull();
      });
    }
  },
};

/**
 * Every way an answer comes back: from a different address (and where replies still go), its own
 * check failed, cut to fit with what wasn't kept, a bounce and an auto-reply each folded under its
 * line, and a chain match with no mark.
 */
export const Answers: Story = {
  render: () => inspector(EMAILED_ANSWERS),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      await waitFor(() => {
        const different = must(slot(q, 'ticket-different'));
        expect(different).toHaveTextContent('From a different address');
        expect(different).toHaveTextContent(`Replies still go to ${SAM_ADDRESS}.`);
        const from = must(different.closest<HTMLElement>('[data-slot="ticket-inbound"]'));
        expect(from).toHaveTextContent('alex@example.test');
        expect(slot(q, 'ticket-message-check-failed')).toHaveTextContent(CHECK_FAILED);
        expect(slot(q, 'ticket-email-cut')).toHaveTextContent('This email was cut to fit.');
        expect(slot(q, 'ticket-attachments-lead')).toHaveTextContent('3 attachments weren’t kept:');
        expect(slots(q, 'ticket-attachment').map((f) => f.textContent)).toEqual([
          'photo.heic · 2.1 MB',
          'notes.pdf · 85.9 KB',
          'log.bin · 12 B',
        ]);
        const [bounce, auto] = slots(q, 'ticket-automated');
        expect(bounce).toHaveAttribute('data-automated', 'bounce');
        expect(bounce).toHaveTextContent('The reply to this address bounced.');
        expect(auto).toHaveAttribute('data-automated', 'autoReply');
        expect(auto).toHaveTextContent('An automatic reply came back.');
        // Folded: the line, and the toggle; never the email's words until asked.
        expect(bounce).not.toHaveTextContent('Delivery to the following recipient failed');
        // Only an answer through its reply link from here whose own check didn't fail is marked
        // (the cut one); the failed check's carries its caution and no mark, and the opening, the
        // chain match and the automated ones carry none.
        expect(slots(q, 'ticket-answered-here')).toHaveLength(1);
        const failed = must(
          must(slot(q, 'ticket-message-check-failed')).closest<HTMLElement>(
            '[data-slot="ticket-inbound"]',
          ),
        );
        expect(slot(failed, 'ticket-answered-here')).toBeNull();
      });
      const bounce = must(slots(q, 'ticket-automated')[0]);
      const toggle = within(bounce).getByRole('button', { name: 'Show the email' });
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await userEvent.click(toggle);
      await waitFor(() => {
        expect(within(bounce).getByRole('button', { name: 'Hide the email' })).toHaveAttribute(
          'aria-expanded',
          'true',
        );
        expect(bounce).toHaveTextContent('Delivery to the following recipient failed');
      });
      await expectNoSidewaysScroll(must(q.querySelector<HTMLElement>('[data-pane="inspector"]')));
    }
  },
};

/** An app ticket holding emailed answers: drawn the same way; replies go to the account's address. */
export const AppTicketAnswers: Story = {
  render: () => inspector(APP_WITH_EMAIL),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      await waitFor(() => {
        expect(slots(q, 'ticket-inbound')).toHaveLength(2);
        expect(slot(q, 'ticket-answered-here')).toHaveTextContent('Answered from this address');
        expect(slot(q, 'ticket-different')).toHaveTextContent(
          'Replies still go to the account’s address.',
        );
        // An app ticket: no email head, no standing line, and the person as ever.
        expect(slot(q, 'ticket-email-head')).toBeNull();
        expect(slot(q, 'ticket-email-cant-prove')).toBeNull();
        expect(slot(q, 'reply-dock-to')).toHaveTextContent('To Rob Tremblay');
        expect(slot(q, 'reply-dock-foot')).toHaveTextContent(
          'They can answer by replying to the email.',
        );
      });
    }
  },
};

/** No inbound address on the deployment: the foot says their answer isn't read, as before. */
export const AnswersNotRead: Story = {
  render: () => inspector(EMAILED_NO_INBOUND),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      await waitFor(() =>
        expect(slot(q, 'reply-dock-foot')).toHaveTextContent('Their answer by email isn’t read.'),
      );
    }
  },
};

/** The sender looks automated: said right above Send, which still sends. */
export const AutomatedSender: Story = {
  render: () => inspector(EMAILED_AUTOMATED),
  play: async ({ canvasElement }) => {
    const q = must(quads(canvasElement)[0]);
    const s = within(q);
    await waitFor(() => {
      const notices = must(slot(q, 'reply-dock-notices'));
      expect(notices.lastElementChild).toHaveTextContent('This looks like an automated sender');
    });
    await userEvent.type(s.getByRole('textbox', { name: 'Your reply' }), 'Thanks.');
    await userEvent.click(s.getByRole('button', { name: /Send reply/ }));
    await waitFor(() =>
      expect(onWrite).toHaveBeenCalledWith({ act: 'reply', text: 'Thanks.\n\nTeagan' }),
    );
  },
};

/** It came from the viewing admin's own address: answered like any other, with no Erase drawn. */
export const OwnAddress: Story = {
  render: () => inspector(EMAILED_OWN_ADDRESS),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      await waitFor(() => {
        expect(slots(q, 'ticket-refusal')).toHaveLength(0);
        expect(within(q).getByRole('textbox', { name: /^Your (reply|note)$/ })).toBeVisible();
        expect(within(q).getByRole('button', { name: /Resolve/ })).toBeVisible();
        expect(within(q).queryByRole('button', { name: /Erase this conversation/ })).toBeNull();
        expect(within(q).queryByRole('button', { name: /Keep for a legal reason/ })).toBeNull();
      });
    }
  },
};

/** Its address is one of ours: Reply refused in place, the note and Resolve still there. */
export const OwnDomain: Story = {
  render: () => inspector(EMAILED_OWN_DOMAIN),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      await waitFor(() => {
        expect(slot(q, 'ticket-refusal')).toHaveTextContent(
          'This address is one of ours, so a reply would only land back in the Inbox.',
        );
        // Nothing was tried, so nothing says a send was refused.
        expect(q).not.toHaveTextContent('Nothing was sent');
        expect(slot(q, 'reply-dock')).toHaveAttribute('data-mode', 'note');
        expect(within(q).queryByRole('button', { name: 'Reply by email' })).toBeNull();
        expect(within(q).getByRole('textbox', { name: 'Your note' })).toBeVisible();
      });
    }
  },
};

/**
 * Right-to-left: the subject, the name and the opening email read right to left, isolated from
 * what is around them; an answer that changes direction inside it stays left to right.
 */
export const RightToLeft: Story = {
  render: () => inspector(EMAILED_RTL),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      await waitFor(() => {
        const subject = must(slot(q, 'ticket-subject'));
        expect(subject).toHaveAttribute('dir', 'auto');
        expect(getComputedStyle(subject).direction).toBe('rtl');
        expect(getComputedStyle(subject).unicodeBidi).toBe('isolate');
        expect(must(slot(q, 'ticket-sender-name')).tagName).toBe('BDI');
        const [opening, mixed] = slots(q, 'ticket-inbound').map((m) =>
          must(m.querySelector<HTMLElement>('[data-slot="thread-message-body"]')),
        );
        expect(getComputedStyle(must(opening)).direction).toBe('rtl');
        expect(getComputedStyle(must(mixed)).direction).toBe('ltr');
        expect(getComputedStyle(must(mixed)).unicodeBidi).toBe('isolate');
      });
    }
  },
};

/**
 * A busy thread cut before the first email: the ticket's stored excerpt stands in, saying it is only
 * the start of that email and that the rest is further back, under the cut line's count.
 */
export const ExcerptOfFirstEmail: Story = {
  render: () => inspector(EMAILED_EXCERPT),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      await waitFor(() => {
        const body = must(slot(q, 'ticket-body'));
        expect(must(slot(body, 'ticket-excerpt'))).toHaveTextContent(
          'This is the start of their first email. The full email is further back than this view shows.',
        );
        expect(slot(q, 'ticket-cut')).toHaveTextContent('Showing the newest 2 of 100+ messages');
        expect(q.querySelector('[data-opening]')).toBeNull();
      });
    }
  },
};

/**
 * Ten files not kept, at a phone's width: the count a floor, each name whole and isolated — a long
 * one wraps, so its second extension is always in view — and nothing goes sideways.
 */
export const TenFilesAtPhone: Story = {
  render: () =>
    pair(() => (
      <StoryTicketInspector
        item={EMAILED_TEN_FILES}
        onWrite={onWrite}
        width={360}
        height={800}
        narrow
      />
    )),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      await waitFor(() => {
        const line = must(slot(q, 'ticket-attachments'));
        expect(must(slot(line, 'ticket-attachments-lead'))).toHaveTextContent(
          '10 or more attachments weren’t kept:',
        );
        // Each file on its own line; a size the email didn't give, unsaid.
        const files = slots(line, 'ticket-attachment');
        expect(files.map((f) => f.textContent).slice(0, 2)).toEqual([
          `${LONG_DOUBLE_EXTENSION} · 46.9 KB`,
          'unknown-size.txt',
        ]);
        expect(must(files[1]).getBoundingClientRect().top).toBeGreaterThan(
          must(files[0]).getBoundingClientRect().top,
        );
        const [long] = slots(line, 'ticket-attachment-name');
        expect(must(long).tagName).toBe('BDI');
        // Never cut: every character of it laid out, `.pdf.exe` at its end.
        expect(must(long).textContent).toBe(LONG_DOUBLE_EXTENSION);
        expect(getComputedStyle(must(long)).textOverflow).not.toBe('ellipsis');
        expect(must(long).getClientRects().length).toBeGreaterThan(1);
      });
      await expectNoSidewaysScroll(must(q.querySelector<HTMLElement>('[data-pane="inspector"]')));
    }
  },
};

/** A long subject and a long address at a phone's width: they wrap, nothing goes sideways. */
export const LongAtPhone: Story = {
  render: () =>
    pair(() => (
      <StoryTicketInspector item={EMAILED_LONG} onWrite={onWrite} width={360} height={800} narrow />
    )),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      await waitFor(() => expect(slot(q, 'ticket-subject')).toBeVisible());
      await expectNoSidewaysScroll(must(q.querySelector<HTMLElement>('[data-pane="inspector"]')));
    }
  },
};
