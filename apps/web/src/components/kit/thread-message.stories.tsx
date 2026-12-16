import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faEnvelope } from '@fortawesome/sharp-regular-svg-icons';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, waitFor } from 'storybook/test';

import { must } from './storyKit';
import { ThreadEvent, ThreadMessage } from './thread-message';

/**
 * A thread (board 2.8): a person's message, a staff note in the dashed box, a line between messages,
 * a reply with its status line, someone gone drawn with a bare circle, and an email sender (not a
 * person) with the mail glyph in the circle's place.
 */
function Thread() {
  return (
    <div className="flex max-w-[32rem] flex-col gap-(--space-4)">
      <ThreadMessage name="Rob Tremblay" face="Rob Tremblay" at="13 Oct 09:12">
        The suspension says my reports are false. I measured where I drilled.
      </ThreadMessage>
      <ThreadMessage name="Matt" face="Matt" kicker="Note · staff only" at="13 Oct 10:20" staff>
        A second flag on his 10 Oct report is still open in Safety.
      </ThreadMessage>
      <ThreadEvent>A note was removed</ThreadEvent>
      <ThreadMessage
        name="Teagan"
        face="Teagan"
        kicker="Reply by email"
        at="13 Oct 11:02"
        status={<span>Sending in 42 s</span>}
      >
        Thanks for writing.
      </ThreadMessage>
      <ThreadMessage name="A former skater" face={null} at="12 Oct 18:40">
        {`A long word that must wrap: ${'a'.repeat(120)}`}
      </ThreadMessage>
      <ThreadMessage
        name={`sam.${'long'.repeat(12)}@example.test`}
        face={null}
        glyph={<FontAwesomeIcon icon={faEnvelope} />}
        kicker="Emailed in"
        at="12 Oct 19:02"
      >
        The map is blank after the update.
      </ThreadMessage>
    </div>
  );
}

/**
 * Someone's words in another direction: a right-to-left message under a right-to-left name, and a
 * left-to-right message that changes direction inside it. Each reads in its own direction and
 * never reorders the kicker or the time beside it.
 */
function Directions() {
  return (
    <div className="flex max-w-[32rem] flex-col gap-(--space-4)">
      <ThreadMessage
        data-story="rtl"
        name="سامي الحداد"
        face={null}
        glyph={<FontAwesomeIcon icon={faEnvelope} />}
        kicker="Emailed in"
        at="12 Oct 19:02"
      >
        الخريطة فارغة بعد التحديث. هل يمكنكم المساعدة؟
      </ThreadMessage>
      <ThreadMessage data-story="mixed" name="Rob Tremblay" face="Rob Tremblay" at="12 Oct 19:10">
        {'The lake is called \u202Eekal\u202C here, and the sign says بحيرة at the dock.'}
      </ThreadMessage>
    </div>
  );
}

const meta = {
  title: 'Kit/ThreadMessage',
  component: Thread,
  parameters: { fourUp: true },
} satisfies Meta<typeof Thread>;

export default meta;
type Story = StoryObj<typeof meta>;

export const FourUp: Story = {
  play: async ({ canvasElement }) => {
    const quads = [...canvasElement.querySelectorAll<HTMLElement>('[data-theme-scope]')];
    await expect(quads).toHaveLength(4);
    for (const q of quads) {
      await waitFor(() => {
        const messages = [...q.querySelectorAll<HTMLElement>('[data-thread-message]')];
        expect(messages).toHaveLength(5);
        // The staff note alone is boxed, dashed.
        const staff = must(
          q.querySelector<HTMLElement>('[data-staff] [data-slot="thread-message-body"]'),
        );
        expect(getComputedStyle(staff).borderTopStyle).toBe('dashed');
        const plain = must(
          messages[0]?.querySelector<HTMLElement>('[data-slot="thread-message-body"]'),
        );
        expect(getComputedStyle(plain).borderTopWidth).toBe('0px');
        // Someone gone: a bare circle, no initials to read.
        const gone = must(
          messages[3]?.querySelector<HTMLElement>('[data-slot="thread-message-face"]'),
        );
        expect(gone.textContent).toBe('');
        // A long run wraps inside its column, never past it.
        const body = must(
          messages[3]?.querySelector<HTMLElement>('[data-slot="thread-message-body"]'),
        );
        expect(body.scrollWidth).toBeLessThanOrEqual(body.clientWidth + 1);
        expect(q.querySelector('[data-slot="thread-event"]')).toHaveTextContent(
          'A note was removed',
        );
        // An email sender is not a person: the glyph, never a circle, and a long address wraps.
        const mail = must(messages[4]);
        expect(mail.querySelector('[data-slot="thread-message-face"]')).toBeNull();
        expect(mail.querySelector('[data-slot="thread-message-glyph"] svg')).not.toBeNull();
        expect(mail.scrollWidth).toBeLessThanOrEqual(mail.clientWidth + 1);
      });
    }
  },
};

export const RightToLeft: Story = {
  render: () => <Directions />,
  play: async ({ canvasElement }) => {
    const quads = [...canvasElement.querySelectorAll<HTMLElement>('[data-theme-scope]')];
    await expect(quads).toHaveLength(4);
    for (const q of quads) {
      await waitFor(() => {
        const rtl = must(q.querySelector<HTMLElement>('[data-story="rtl"]'));
        const rtlBody = must(rtl.querySelector<HTMLElement>('[data-slot="thread-message-body"]'));
        // Each body sets its own direction from its words, isolated from what is around it.
        expect(rtlBody.getAttribute('dir')).toBe('auto');
        expect(getComputedStyle(rtlBody).direction).toBe('rtl');
        expect(getComputedStyle(rtlBody).unicodeBidi).toBe('isolate');
        // The name is isolated too, so it never pulls the kicker and time into its direction.
        const name = must(rtl.querySelector('[data-slot="thread-message-name"] bdi'));
        expect(name).toHaveTextContent('سامي الحداد');
        const mixed = must(q.querySelector<HTMLElement>('[data-story="mixed"]'));
        const mixedBody = must(
          mixed.querySelector<HTMLElement>('[data-slot="thread-message-body"]'),
        );
        expect(getComputedStyle(mixedBody).direction).toBe('ltr');
        expect(getComputedStyle(mixedBody).unicodeBidi).toBe('isolate');
      });
    }
  },
};

/**
 * What came with an email (its images), between its words and its status line: outside the words'
 * box, so it keeps neither their line breaks nor their direction.
 */
export const WithAttachments: Story = {
  render: () => (
    <div className="flex max-w-[32rem] flex-col gap-(--space-4)">
      <ThreadMessage
        data-story="attached"
        name="sam@example.test"
        face={null}
        glyph={<FontAwesomeIcon icon={faEnvelope} />}
        kicker="Emailed in"
        at="12 Oct 19:02"
        attachments={<span data-story="files">Two photos</span>}
        status={<span data-story="status">1 attachment wasn’t kept:</span>}
      >
        {'Photos of the dock below.\n\nSam'}
      </ThreadMessage>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const quads = [...canvasElement.querySelectorAll<HTMLElement>('[data-theme-scope]')];
    await expect(quads).toHaveLength(4);
    for (const q of quads) {
      await waitFor(() => {
        const message = must(q.querySelector<HTMLElement>('[data-story="attached"]'));
        const body = must(message.querySelector('[data-slot="thread-message-body"]'));
        const slot = must(
          message.querySelector<HTMLElement>('[data-slot="thread-message-attachments"]'),
        );
        const status = must(message.querySelector('[data-slot="thread-message-status"]'));
        // Under the words, above the status, and never inside the words' box.
        expect(body.contains(slot)).toBe(false);
        expect(body.compareDocumentPosition(slot) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(
          slot.compareDocumentPosition(status) & Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy();
        expect(getComputedStyle(slot).whiteSpace).toBe('normal');
        expect(slot.getAttribute('dir')).toBeNull();
        // What came with the words (an email's images and their ids) stays out of analytics.
        expect(slot.classList.contains('ph-no-capture')).toBe(true);
      });
    }
  },
};
