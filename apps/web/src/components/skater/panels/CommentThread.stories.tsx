import type { Meta, StoryObj } from '@storybook/react-vite';
import { type ReactNode, useState } from 'react';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';

import { must, phoneScreen, realFinger, realKeyboard, settled } from '../../kit/storyKit';
import { type CommentNodeData, CommentThreadView } from './CommentThread';
import { FlagDialogView } from './FlagDialogView';
import { CardHead, InsetCard, PanelColumn } from './InsetCard';
import { BOARD_NOW } from './panelFixtures';
import { StoryRouter } from './storyRouter';
import { commentsUnder, type UnsentByPlace } from './unsentComments';

/**
 * Writing under a report, in its card: where the cursor goes, what Esc closes, and what stays in view.
 * With the browser's own keys and finger, so these run as tests only.
 */
const meta = {
  title: 'Skater/Panels/Comments',
  tags: ['!dev'],
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const body = within(document.body);

const comment = (
  id: string,
  words: string,
  name = 'Sarah Berman',
  replies: CommentNodeData[] = [],
): CommentNodeData => ({
  id,
  hidden: false,
  comment: {
    body: words,
    authorId: name,
    author: { username: name.toLowerCase().replace(' ', ''), displayName: name },
    isOwn: name === ME,
    createdAt: BOARD_NOW - 60 * 60_000,
  },
  replies,
});

/** The report's sheet on a phone, pulled all the way up and still. */
async function sheetUp() {
  const sheet = await waitFor(() =>
    must(document.querySelector<HTMLElement>('[data-slot="phone-lake-drawer"]')),
  );
  await settled(sheet);
  await userEvent.click(must(sheet.querySelector('[data-attr="phone-lake-snap"]')));
  await waitFor(() => expect(sheet.dataset.snap).toBe('full'));
  await settled(sheet);
}

const ME = 'Kate Donovan';
const MINE = 'Thanks. Going to look at it from the launch this afternoon.';
const THREAD = [
  comment('c1', 'Did the lead at the bridge look any smaller?', undefined, [
    comment('c2', 'Same as Thursday from what I could see.', 'Pat Lacasse'),
  ]),
  comment('c3', MINE, ME),
];

function Report({
  onClose = () => {},
  held,
  foot,
}: {
  onClose?: () => void;
  held?: string;
  foot?: ReactNode;
}) {
  const [comments, setComments] = useState<UnsentByPlace>(
    held === undefined ? {} : { story: { body: held, sending: false } },
  );
  return (
    <StoryRouter>
      <div className="relative h-dvh w-full overflow-hidden bg-raise">
        <PanelColumn>
          <InsetCard
            backTo="Mascoma Lake"
            onClose={onClose}
            returnKey="story"
            label="Report"
            foot={foot}
          >
            <CardHead kind="Report" title="Mascoma South" where="Today" />
            <CommentThreadView
              nodes={THREAD}
              now={BOARD_NOW}
              viewer={{ displayName: ME }}
              unsent={commentsUnder('story', comments, setComments)}
              onCreate={async () => {}}
              onEdit={async () => {}}
              onRemove={async () => {}}
            />
          </InsetCard>
        </PanelColumn>
      </div>
    </StoryRouter>
  );
}

/** *Edit*, and the keyboard goes on after the last word. */
export const Edit: Story = {
  render: () => <Report />,
  play: async () => {
    const keys = realKeyboard();
    const open = async () => {
      await userEvent.click(await body.findByRole('button', { name: 'Edit' }));
      return body.getByRole('textbox', { name: 'Edit your comment' }) as HTMLTextAreaElement;
    };
    const box = await open();
    await waitFor(() => expect(box).toHaveFocus());
    await keys.press(' Early.');
    await expect(box).toHaveValue(`${MINE} Early.`);
    await userEvent.click(body.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(body.getByRole('button', { name: 'Edit' })).toHaveFocus());
  },
};

/** How far the focus ring stands out from a button. */
const RING_PX = 4;

/** *Cancel* is level with *Save* beside it, and the ring around it isn't cut by what it scrolls in. */
async function cancelFits() {
  await userEvent.click(await body.findByRole('button', { name: 'Edit' }));
  const beside = within(await body.findByRole('group', { name: 'Edit your comment' }));
  const cancel = beside.getByRole('button', { name: 'Cancel' });
  const at = cancel.getBoundingClientRect();
  const save = beside.getByRole('button', { name: 'Save' }).getBoundingClientRect();
  await expect(Math.abs(at.top - save.top)).toBeLessThan(1);
  await expect(Math.abs(at.bottom - save.bottom)).toBeLessThan(1);
  for (let el = cancel.parentElement; el !== null; el = el.parentElement) {
    if (getComputedStyle(el).overflowX === 'visible') continue;
    const { left, right } = el.getBoundingClientRect();
    await expect(at.right + RING_PX).toBeLessThanOrEqual(right);
    await expect(at.left - RING_PX).toBeGreaterThanOrEqual(left);
  }
}

export const CancelBesideSave: Story = {
  render: () => <Report />,
  play: cancelFits,
};

export const CancelBesideSaveOnAPhone: Story = {
  render: () => <Report />,
  play: async () => {
    await phoneScreen(390, 844);
    await sheetUp();
    await cancelFits();
  },
};

const HELD = 'Was the lead at the bridge any wider than it was on Thursday afternoon?';

/** Words left half written: a finger put down in the middle of them starts there, not at the end. */
export const TapInHeldWords: Story = {
  render: () => <Report held={HELD} />,
  play: async () => {
    await phoneScreen(390, 844);
    await sheetUp();
    const box = body.getByRole('textbox', { name: 'Add a comment' }) as HTMLTextAreaElement;
    box.scrollIntoView({ block: 'center' });
    const { left, top } = box.getBoundingClientRect();
    await realFinger()([{ x: left + 40, y: top + 18 }]);
    await waitFor(() => expect(box).toHaveFocus());
    await expect(box.selectionStart).toBeLessThan(HELD.length / 2);
  },
};

const closed = fn();

/** Esc while writing is out of the words; the report only closes with the one after. */
export const Escape: Story = {
  render: () => <Report onClose={closed} />,
  beforeEach: () => {
    closed.mockClear();
  },
  play: async () => {
    const keys = realKeyboard();
    const box = (name: string) => body.queryByRole('textbox', { name });
    const press = (name: string) => userEvent.click(must(body.getAllByRole('button', { name })[0]));
    await body.findByRole('textbox', { name: 'Add a comment' });

    // A reply with words in it: they stay, and the keyboard is beside them.
    await press('Reply');
    await waitFor(() => expect(box('Write a reply')).toHaveFocus());
    await keys.press('Still steaming{Escape}');
    await expect(box('Write a reply')).toHaveValue('Still steaming');
    const beside = body.getByRole('group', { name: 'Write a reply' });
    await expect(beside).toHaveFocus();
    await keys.press('{Tab}');
    await expect(box('Write a reply')).toHaveFocus();
    await userEvent.click(within(beside).getByRole('button', { name: 'Cancel' }));

    // With nothing in it, the box is what closes.
    await press('Reply');
    await keys.press('{Escape}');
    await waitFor(() => expect(box('Write a reply')).toBeNull());
    await press('Edit');
    await keys.press('{Escape}');
    await waitFor(() => expect(box('Edit your comment')).toBeNull());
    await waitFor(() => expect(body.getByRole('button', { name: 'Edit' })).toHaveFocus());
    await expect(closed).not.toHaveBeenCalled();

    // The thread's own box: out of the words, then out of the report.
    const own = must(box('Add a comment'));
    own.focus();
    await keys.press('Was the lead{Escape}');
    await expect(closed).not.toHaveBeenCalled();
    await expect(own).toHaveValue('Was the lead');
    await keys.press('{Escape}');
    await waitFor(() => expect(closed).toHaveBeenCalledOnce());
  },
};

/** With nothing typed there's nothing to stand in the way: Esc closes the report, as ever. */
export const EscapeFromAnEmptyBox: Story = {
  render: () => <Report onClose={closed} />,
  beforeEach: () => {
    closed.mockClear();
  },
  play: async () => {
    await userEvent.click(await body.findByRole('textbox', { name: 'Add a comment' }));
    await realKeyboard().press('{Escape}');
    await waitFor(() => expect(closed).toHaveBeenCalledOnce());
  },
};

/** Its whole box is in the window, and a finger put on its middle would land on it. */
const reachable = (el: Element) => {
  const { left, top, width, height, bottom } = el.getBoundingClientRect();
  expect(top).toBeGreaterThanOrEqual(0);
  expect(bottom).toBeLessThanOrEqual(window.innerHeight);
  expect(el.contains(document.elementFromPoint(left + width / 2, top + height / 2))).toBe(true);
};

/**
 * As much room as a phone leaves with its keyboard up. A paste too long for the box says what didn't
 * fit, and that line and the button that sends it are both in view, in a comment and a flag's note.
 */
export const LongPasteInAShortWindow: Story = {
  render: () => <Report foot={<FlagDialogView target="report" onSubmit={async () => {}} />} />,
  play: async () => {
    await phoneScreen(390, 480);
    await sheetUp();
    for (const [open, name, send] of [
      [null, 'Add a comment', 'Post'],
      ['Edit', 'Edit your comment', 'Save'],
      ['Reply', 'Write a reply', 'Reply'],
    ] as const) {
      if (open) await userEvent.click(must(body.getAllByRole('button', { name: open })[0]));
      const box = body.getByRole('textbox', { name });
      await userEvent.click(box);
      await userEvent.paste('Still steaming at the bridge. '.repeat(100));
      const compose = within(body.getByRole('group', { name }));
      await waitFor(() => {
        reachable(compose.getByText(/^The last [\d,]+ characters didn’t fit$/));
        reachable(compose.getByRole('button', { name: send }));
      });
      // And typing on, the count stands there.
      await userEvent.keyboard('{Backspace}');
      await waitFor(() => reachable(compose.getByText('1 character left')));
    }

    await userEvent.click(body.getByRole('button', { name: 'Flag' }));
    const dialog = await body.findByRole('dialog', { name: 'Flag this report' });
    await settled(dialog);
    const note = within(dialog).getByRole('textbox');
    await userEvent.click(note);
    await userEvent.paste('The same words on three lakes. '.repeat(200));
    await waitFor(() => {
      reachable(within(dialog).getByText(/^The last [\d,]+ characters didn’t fit$/));
      reachable(within(dialog).getByRole('button', { name: 'Send' }));
    });
  },
};

/** A window shorter than the box, as a phone on its side: a change to its first line stays in sight. */
export const FirstLineInATinyWindow: Story = {
  render: () => <Report held={'Still steaming at the bridge. '.repeat(40)} />,
  play: async () => {
    await phoneScreen(390, 480);
    await sheetUp();
    const box = body.getByRole<HTMLTextAreaElement>('textbox', { name: 'Add a comment' });
    await userEvent.click(box);
    // The keyboard comes up, and leaves less than the box takes.
    await phoneScreen(390, 250);
    box.style.minHeight = '240px';
    let pane = must(box.parentElement);
    while (!/auto|scroll/.test(getComputedStyle(pane).overflowY)) pane = must(pane.parentElement);
    box.setSelectionRange(0, 0);
    box.scrollTop = 0;
    pane.scrollTop += box.getBoundingClientRect().top - pane.getBoundingClientRect().top;
    await realKeyboard().press('Is it? ');
    await expect(box.value.startsWith('Is it? Still')).toBe(true);
    await expect(box.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      pane.getBoundingClientRect().top - 1,
    );
  },
};
