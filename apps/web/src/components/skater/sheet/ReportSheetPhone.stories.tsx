import {
  openPostSheet,
  POST_MAX_REPORTS,
  type PostSheet,
  postRefusals,
  type SheetReport,
  sheetReducer,
  timelineModel,
  updateReport,
} from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { ConvexProviderWithAuth, ConvexReactClient } from 'convex/react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { Dialog, DialogContent, DialogTitle } from '@/components/kit/dialog';
import { MapModeBar } from '@/components/kit/map-controls';
import { laptopScreen, must, phoneScreen, settled } from '@/components/kit/storyKit';
import { setSheet, useSheet } from '@/lib/sheetStore';
import { cn } from '@/lib/utils';
import { HazardFlowView } from '../actions/HazardFlowView';
import { applyMapClick, chooseDrawKind, chooseType, startDraft } from '../actions/hazardFlowModel';
import { AnotherReport } from './AnotherReport';
import type { ConsoleMode } from './ConsoleMode';
import { DayCalendar } from './DayCalendar';
import { DraftQuestion } from './DraftQuestion';
import { goToFirstGap } from './firstGap';
import { HazardSheetChrome, PHONE_MODE_BAR } from './HazardSheetFrame';
import { KeepDraftDialog } from './KeepDraftDialog';
import { PlacingFrameView } from './PlacingFrame';
import { limitNote } from './postLimit';
import { RemoveLakeDialog } from './RemoveLakeDialog';
import { LeaveDialog, SheetFoot, SheetTop } from './ReportSheet';
import { SectionMeter } from './SectionMeter';
import { SheetPanel } from './SheetPanel';
import { PhotoTile, SheetWords, type Tile } from './SheetWords';
import { SHEET_CLIP, SHEET_COLUMN, SHEET_FRAME } from './sheetFrame';
import { refusalMessage } from './sheetModel';
import { SheetSlotsProvider } from './sheetSlots';
import { Timeline } from './Timeline';
import { UnfinishedHazardDialog } from './UnfinishedHazardDialog';
import type { SheetBody } from './useSheetBody';
import { WhereCards } from './WhereCards';
import { WhichLakeCards } from './WhichLakeCards';

/**
 * The New report sheet's own frame on a phone's screen, worked by a finger: its top, its foot, its
 * questions and the lake it opens to answer one on. Measured at 320 px across, the narrowest in use,
 * and on a phone on its side; `ReportSheet.test.tsx` has what they do.
 */
const meta = {
  title: 'Skater/New report on a phone',
  tags: ['!dev'],
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** Saturday 16 January 2027, 11:52 AM in New Hampshire: the boards' "today". */
const NOW = Date.UTC(2027, 0, 16, 16, 52);
const FINGER = 36;
const inside = (root: ParentNode, selector: string) =>
  must(root.querySelector<HTMLElement>(selector));
const slot = (name: string) => inside(document, `[data-slot="${name}"]`);
const attr = (name: string) => inside(document, `[data-attr="${name}"]`);

/** Wholly on the screen, and nothing over its middle. */
async function reachable(el: HTMLElement) {
  const box = el.getBoundingClientRect();
  await expect(box.left).toBeGreaterThanOrEqual(0);
  await expect(box.right).toBeLessThanOrEqual(window.innerWidth);
  await expect(box.top).toBeGreaterThanOrEqual(0);
  await expect(box.bottom).toBeLessThanOrEqual(window.innerHeight);
  const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
  await expect(top !== null && el.contains(top)).toBe(true);
}
const noSideways = () =>
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);

/** Nobody signed in, so the strip's one read (an edit's kept photos) never runs. */
const NO_BACKEND = new ConvexReactClient('https://no-backend.convex.cloud');
const signedOut = () => ({
  isLoading: true,
  isAuthenticated: false,
  fetchAccessToken: async () => null,
});

const LAKES = [
  'Mascoma Lake',
  'Upper Kezar and Massabesic Reservoir',
  'Goose Pond',
  'Crystal Lake',
  'Grafton Pond',
  'Little Sunapee',
  'Mirror Lake',
  'Canaan Street Lake',
  'Post Pond',
  'Lake Tarleton',
  'Eastman Pond',
  'Halfmoon Pond',
  'Lake Morey',
  'Lake Fairlee',
  'Mink Brook Pond',
  'Stinson Lake',
  'Spectacle Pond',
  'Lake Armington',
  'Long Pond',
  'Cummins Pond',
  'Reservoir Pond',
  'Clark Pond',
];
function post(lakes: number): PostSheet {
  const first = openPostSheet('body', { waterBodyId: 'b0', bodyName: LAKES[0] }, NOW, () => 'r0');
  const reports = LAKES.slice(0, lakes).map((bodyName, i) => ({
    ...(first.reports[0] as SheetReport),
    id: `r${i}`,
    bodyName,
  }));
  return reports.reduce<PostSheet>(
    (p, r) =>
      updateReport(p, r.id, (x) => ({
        ...x,
        sheet: sheetReducer(x.sheet, {
          type: 'select',
          field: 'endTime',
          key: 'chosen',
          value: { ms: NOW, precision: 'minute' },
        }),
      })),
    { ...first, reports },
  );
}

/** The top and the foot as the sheet stacks them on a phone, over a column of its questions. */
function Frame({
  lakes = 1,
  foot,
  phone = true,
  open = 'r0',
  refused = false,
}: {
  lakes?: number;
  foot?: Partial<FootProps>;
  phone?: boolean;
  open?: string;
  refused?: boolean;
}) {
  const [active, setActive] = useState(open);
  const [asked, setAsked] = useState<PostSheet['reports'][number] | null>(null);
  const [gone, setGone] = useState<string[]>([]);
  const standing = postRefusals(post(lakes), NOW);
  return (
    <SheetSlotsProvider value={{ anotherReport: (p) => <AnotherReport {...p} /> }}>
      <div data-phone={phone ? '' : undefined} className="flex h-svh flex-col bg-bg">
        <SheetTop
          phone={phone}
          ordered={post(lakes).reports.filter((r) => !gone.includes(r.id))}
          activeId={active}
          refusals={refused ? standing : []}
          standing={standing}
          editing={false}
          inert={false}
          saved={{ tone: 'solid', text: 'Saved on this device · just now', short: 'Saved' }}
          onSelect={setActive}
          onRemove={setAsked}
          onClose={fn()}
        />
        <RemoveLakeDialog
          open={asked !== null}
          lake={asked?.bodyName ?? ''}
          changing={lakes === 1}
          says="You haven’t added anything for this lake yet. The rest of your post stays."
          pinsStay={null}
          container={undefined}
          onKeep={() => setAsked(null)}
          onRemove={() => {
            if (asked !== null) setGone([...gone, asked.id]);
            setAsked(null);
          }}
        />
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          <div className="min-h-svh shrink-0" />
          <SheetFoot
            meter={<SectionMeter answered={3} needed={0} />}
            editing={false}
            sharing={false}
            sent={false}
            posting={false}
            offline={false}
            message={null}
            onCancel={fn()}
            onPost={fn()}
            {...foot}
          />
        </div>
      </div>
    </SheetSlotsProvider>
  );
}
type FootProps = Parameters<typeof SheetFoot>[0];

/** Post and Cancel are on the screen from the start, whatever the foot has to say (D1). */
const footStory = (foot: Partial<FootProps>, size: [number, number]): Story => ({
  render: () => <Frame foot={foot} />,
  play: async () => {
    await phoneScreen(...size);
    for (const name of ['sheet-cancel', 'sheet-post', 'sheet-close']) await reachable(attr(name));
    await expect(attr('sheet-post').getBoundingClientRect().height).toBeGreaterThanOrEqual(FINGER);
    await noSideways();
  },
});
export const Foot = footStory({}, [320, 568]);
export const FootOffline = footStory({ offline: true }, [320, 568]);
export const FootRefused = footStory(
  { sharing: true, message: 'Say when you got off the ice, and one thing about the ice.' },
  [320, 568],
);
export const FootEditing = footStory({ editing: true }, [320, 568]);

/** On its side a phone is short: the foot takes one row, and the questions keep most of the height. */
export const FootOnItsSide: Story = {
  render: () => <Frame />,
  play: async () => {
    await phoneScreen(844, 390);
    await reachable(attr('sheet-post'));
    const [cancel, words] = [attr('sheet-cancel'), slot('sheet-foot-meter')];
    await expect(words.getBoundingClientRect().bottom).toBeGreaterThan(
      cancel.getBoundingClientRect().top,
    );
    await expect(slot('sheet-foot').getBoundingClientRect().height).toBeLessThan(80);
  },
};

/**
 * One lake: the title, whether it's kept and Close share one row, uncut (D4, D6). Several: the tabs take their
 * own row, which scrolls to the open one and keeps the plus at its end (D5).
 */
export const Top: Story = {
  render: () => <Frame />,
  play: async () => {
    await phoneScreen(320, 568);
    const saved = inside(slot('sheet-saved'), '[aria-hidden="true"].truncate');
    await expect(saved.textContent).toBe('Saved');
    await expect(saved.scrollWidth).toBeLessThanOrEqual(saved.clientWidth);
    await expect(document.querySelector('[data-slot="sheet-tabs"]')).toBeNull();
  },
};
export const TopWithThreeLakes: Story = {
  render: () => <Frame lakes={3} />,
  play: async ({ canvasElement }) => {
    await phoneScreen(320, 568);
    const c = within(canvasElement);
    const plus = c.getByRole('button', { name: 'Another report' });
    await reachable(plus);
    // The row holds one of them and a corner of the next, so the top says how many.
    await expect(c.getByText('3 reports')).toBeVisible();
    const row = inside(slot('sheet-tabs'), '[role="tablist"]');
    await expect(row.scrollWidth).toBeGreaterThan(row.clientWidth);
    const last = c.getByRole('tab', { name: /Goose Pond/ });
    last.click();
    const remove = await c.findByRole('button', { name: 'Remove Goose Pond from the report' });
    await waitFor(() =>
      expect(remove.getBoundingClientRect().right).toBeLessThanOrEqual(
        plus.getBoundingClientRect().left,
      ),
    );
    await reachable(remove);
    await expect(remove.getBoundingClientRect().width).toBeGreaterThanOrEqual(FINGER);
    await noSideways();
    // The menu under the plus fits the screen too.
    await userEvent.click(plus);
    const menu = await waitFor(() => slot('dropdown-menu-content'));
    await settled(menu);
    await expect(menu.getBoundingClientRect().left).toBeGreaterThanOrEqual(0);
    await expect(menu.getBoundingClientRect().right).toBeLessThanOrEqual(window.innerWidth);
  },
};

/** A tablet held up keeps the two panes, and Close with them: the lakes' tabs give way first. */
export const TopOnATablet: Story = {
  render: () => <Frame lakes={2} phone={false} />,
  play: async () => {
    await phoneScreen(768, 1024);
    await reachable(attr('sheet-close'));
    await reachable(attr('sheet-another-report'));
    const saved = inside(slot('sheet-saved'), '[aria-hidden="true"].whitespace-nowrap');
    await expect(saved).toBeVisible();
    await expect(saved.textContent).toBe('Saved');
    await noSideways();
  },
};

/**
 * Two and three lakes at a desk: each tab on one line, a very long name cut short, and *Saved* clear of
 * the line beside it, down to a small laptop.
 */
const topAtADesk = (lakes: number, size: [number, number]): Story => ({
  render: () => <Frame lakes={lakes} phone={false} />,
  play: async () => {
    await phoneScreen(...size);
    await reachable(attr('sheet-close'));
    await reachable(attr('sheet-another-report'));
    const top = slot('sheet-top');
    const said = [...top.querySelectorAll<HTMLElement>('[role="tab"] > span:not(.sr-only)')];
    await expect(said.length).toBeGreaterThan(lakes);
    for (const words of said) await expect(words.getBoundingClientRect().height).toBeLessThan(30);
    const [name] = within(top).getAllByText('Mascoma Lake');
    await expect(must(name).scrollWidth).toBeLessThanOrEqual(must(name).clientWidth);
    const saved = slot('sheet-saved').getBoundingClientRect();
    const another = attr('sheet-another-report').getBoundingClientRect();
    await expect(saved.left - another.right).toBeGreaterThanOrEqual(8);
    await expect(saved.height).toBeLessThan(30);
    await noSideways();
  },
});
export const TwoLakesAtADesk = topAtADesk(2, [1440, 900]);
export const TwoLakesOnALaptop = topAtADesk(2, [1024, 768]);
export const ThreeLakesAtADesk = topAtADesk(3, [1280, 800]);

/** The lakes' row, with more of them than it holds. */
const lakesRow = () => inside(document, '[role="tablist"]');
const edge = (side: 'before' | 'after') =>
  document.querySelector<HTMLElement>(`[data-slot="sheet-tabs-edge"][data-side="${side}"]`);
const openTab = () => inside(document, '[role="tab"][aria-selected="true"]');
/** Whether a tab, × and all, is inside the row and clear of the arrows at its ends. */
async function clearOfTheEdges(tab: HTMLElement) {
  const box = must(tab.closest('[data-report]')).getBoundingClientRect();
  const row = lakesRow().getBoundingClientRect();
  const [before, after] = [edge('before'), edge('after')];
  await expect(box.left).toBeGreaterThanOrEqual(
    (before?.getBoundingClientRect().right ?? row.left) - 1,
  );
  await expect(box.right).toBeLessThanOrEqual(
    (after?.getBoundingClientRect().left ?? row.right) + 1,
  );
}
/** An edge is marked exactly where tabs are past it. */
async function edgesTellTheTruth() {
  const row = lakesRow();
  await waitFor(async () => {
    await expect(edge('before') !== null).toBe(row.scrollLeft > 1);
    await expect(edge('after') !== null).toBe(
      row.scrollLeft + row.clientWidth < row.scrollWidth - 1,
    );
  });
}

/**
 * Which report is open, at the bar's left: two lines in the note's own type, one left edge, close to the
 * tabs. `noted`: the note has the count, and the tabs start at the edge.
 */
async function openOfIsTight(lakes: number, noted: boolean) {
  const count = slot('sheet-open-of');
  await expect(count).toHaveTextContent(`Report 1 of ${lakes}`);
  const row = lakesRow().getBoundingClientRect();
  const top = slot('sheet-top').getBoundingClientRect();
  if (noted) {
    await expect(count.getBoundingClientRect().width).toBeLessThanOrEqual(1);
    await expect(row.left - top.left).toBeLessThanOrEqual(1);
    return;
  }
  const [first, second] = [...count.children].map((line) => line.getBoundingClientRect());
  await expect(must(second).top).toBeGreaterThanOrEqual(must(first).bottom);
  await expect(must(second).left).toBe(must(first).left);
  await expect(must(first).left - top.left).toBeLessThanOrEqual(16);
  await expect(row.left - count.getBoundingClientRect().right).toBeLessThanOrEqual(16);
  const note = document.querySelector('[data-slot="limit-note"]');
  if (note !== null)
    await expect(getComputedStyle(count).fontSize).toBe(getComputedStyle(note).fontSize);
}

/**
 * Many lakes: the row says how many there are and which one is open, marks an end with tabs past it,
 * and lists them all. Nothing moves when a mark comes or goes, and wherever the row is scrolled to, an
 * end with more past it says so.
 */
const manyLakes = (lakes: number, phone: boolean, size: [number, number]): Story => ({
  render: () => <Frame lakes={lakes} phone={phone} />,
  play: async ({ canvasElement }) => {
    await phoneScreen(...size);
    const c = within(canvasElement);
    const row = lakesRow();
    const noted = limitNote({ reports: post(lakes).reports });
    if (phone)
      await expect(
        c.getByText(noted?.[0] ?? `${lakes} reports`, { selector: 'button, span' }),
      ).toBeVisible();
    else await openOfIsTight(lakes, noted !== null && size[0] < 1280);
    await reachable(attr('sheet-close'));
    await reachable(attr('sheet-all-lakes'));
    await edgesTellTheTruth();

    const width = row.getBoundingClientRect().width;
    for (const at of [0, 0.31, 0.5, 0.77, 1]) {
      row.scrollLeft = at * (row.scrollWidth - row.clientWidth);
      await edgesTellTheTruth();
      await expect(row.getBoundingClientRect().width).toBe(width);
    }

    // The list, from the first to the last: each with its number, its time and what it needs.
    await userEvent.click(attr('sheet-all-lakes'));
    const menu = await waitFor(() => slot('dropdown-menu-content'));
    await settled(menu);
    const all = within(menu).getAllByRole('menuitem');
    await expect(all).toHaveLength(lakes);
    for (const [i, one] of all.entries()) {
      await expect(one).toHaveTextContent(`${i + 1}${LAKES[i]}`);
      await expect(one).toHaveTextContent(/still needed/);
    }
    await expect(must(all[0])).toHaveAttribute('aria-current', 'true');
    await expect(menu.getBoundingClientRect().right).toBeLessThanOrEqual(window.innerWidth);
    await expect(menu.getBoundingClientRect().left).toBeGreaterThanOrEqual(0);
    await userEvent.click(must(all[lakes - 1]));
    await waitFor(() => expect(openTab()).toHaveTextContent(LAKES[lakes - 1] as string));
    await waitFor(() => clearOfTheEdges(openTab()));
    await edgesTellTheTruth();
    await noSideways();
  },
});
export const ThreeLakesListed = manyLakes(3, false, [1440, 900]);
export const SixLakesAtADesk = manyLakes(6, false, [1440, 900]);
export const TwentyLakesAtADesk = manyLakes(20, false, [1440, 900]);
export const TwentyLakesOnALaptop = manyLakes(20, false, [1280, 800]);
export const TwentyLakesOnASmallLaptop = manyLakes(20, false, [1024, 768]);
export const TwentyLakesOnATablet = manyLakes(20, false, [768, 1024]);
export const ThreeLakesListedOnAPhone = manyLakes(3, true, [390, 844]);
export const SixLakesOnAPhone = manyLakes(6, true, [390, 844]);
export const TwentyLakesOnAPhone = manyLakes(20, true, [390, 844]);
export const TwentyLakesOnASmallPhone = manyLakes(20, true, [320, 568]);

/** The one that's open, chosen from the list after the row was scrolled away from it, is brought back. */
export const TheOpenLakeIsBroughtBack: Story = {
  render: () => <Frame lakes={10} phone={false} open="r5" />,
  play: async () => {
    await phoneScreen(1440, 900);
    const row = lakesRow();
    await waitFor(() => clearOfTheEdges(openTab()));
    row.scrollLeft = 0;
    await userEvent.click(attr('sheet-all-lakes'));
    const menu = await waitFor(() => slot('dropdown-menu-content'));
    await userEvent.click(within(menu).getByRole('menuitem', { current: true }));
    await waitFor(() => expect(row.scrollLeft).toBeGreaterThan(1));
    await waitFor(() => clearOfTheEdges(openTab()));
    // An arrow moves the row a screen along, and opens nothing.
    await edgesTellTheTruth();
    const [was, name] = [row.scrollLeft, openTab().textContent];
    must(edge('before')).click();
    await waitFor(() => expect(row.scrollLeft).toBeLessThan(was));
    await expect(openTab().textContent).toBe(name);
  },
};

/** The list opens with the open lake in sight, however far down it is, by a press or by a key. */
const openLakeInTheList = (phone: boolean, size: [number, number], open: number): Story => ({
  render: () => <Frame lakes={20} phone={phone} open={`r${open}`} />,
  play: async () => {
    await phoneScreen(...size);
    for (const key of [false, true]) {
      await (key ? userEvent.keyboard('{Enter}') : userEvent.click(attr('sheet-all-lakes')));
      const menu = await waitFor(() => slot('dropdown-menu-content'));
      await settled(menu);
      const row = within(menu).getByRole('menuitem', { current: true });
      await expect(row).toHaveTextContent(LAKES[open] as string);
      const inView = () => {
        const [box, at] = [menu.getBoundingClientRect(), row.getBoundingClientRect()];
        expect(at.top).toBeGreaterThanOrEqual(box.top - 1);
        expect(at.bottom).toBeLessThanOrEqual(box.bottom + 1);
      };
      await waitFor(inView);
      // It stays so, whatever the key that opened it puts the focus on, and it's theirs from there.
      const still = () => new Promise((done) => setTimeout(done, 200));
      await still();
      inView();
      // Opened by a key, the next one goes on from there.
      if (key) {
        await expect(row).toHaveFocus();
        await userEvent.keyboard('{ArrowUp}');
        await expect(document.activeElement).toHaveTextContent(LAKES[open - 1] as string);
        inView();
      }
      menu.scrollTop = 0;
      await still();
      await expect(menu.scrollTop).toBe(0);
      await userEvent.keyboard('{Escape}');
      await waitFor(() => expect(attr('sheet-all-lakes')).toHaveFocus());
    }
  },
});
export const TheListOpensAtTheOpenLake = openLakeInTheList(false, [1024, 600], 19);
export const TheListOpensAtTheOpenLakeOnAPhone = openLakeInTheList(true, [390, 664], 11);

/**
 * The keys: an arrow opens the lake before or after and stops at the ends, Home and End go to them,
 * and the row is one stop for Tab.
 */
export const TheRowByKeyboard: Story = {
  render: () => <Frame lakes={10} phone={false} open="r3" />,
  play: async () => {
    await phoneScreen(1440, 900);
    const open = async (lake: number) => {
      await waitFor(() => expect(openTab()).toHaveTextContent(LAKES[lake] as string));
      await expect(openTab()).toHaveFocus();
      await waitFor(() => clearOfTheEdges(openTab()));
    };
    await userEvent.tab();
    await open(3);
    // Inside the tab, where the row that scrolls can't cut it off.
    await waitFor(() =>
      expect(getComputedStyle(openTab()).boxShadow.match(/inset/g)).toHaveLength(2),
    );
    await userEvent.keyboard('{ArrowRight}');
    await open(4);
    await userEvent.keyboard('{ArrowLeft}{ArrowLeft}');
    await open(2);
    await userEvent.keyboard('{End}');
    await open(9);
    await userEvent.keyboard('{ArrowRight}');
    await open(9);
    await userEvent.keyboard('{Home}');
    await open(0);
    await userEvent.keyboard('{ArrowLeft}');
    await open(0);
    await userEvent.tab();
    await expect(attr('sheet-all-lakes')).toHaveFocus();
    await userEvent.tab({ shift: true });
    await open(0);
  },
};

/** Delete on a lake and then Enter, with nothing read, takes no report away: the question starts on *Keep it*. */
export const DeleteThenEnterKeepsTheLake: Story = {
  render: () => <Frame lakes={3} phone={false} open="r1" />,
  play: async () => {
    await phoneScreen(1440, 900);
    const tabs = () => document.querySelectorAll('[role="tab"]').length;
    openTab().focus();
    await userEvent.keyboard('{Delete}');
    const question = await waitFor(() => slot('alert-dialog-content'));
    await expect(question).toHaveTextContent(`Remove ${LAKES[1]}?`);
    await waitFor(() =>
      expect(within(question).getByRole('button', { name: 'Keep it' })).toHaveFocus(),
    );
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(document.querySelector('[role="alertdialog"]')).toBeNull());
    await expect(tabs()).toBe(3);
    // Remove is still a Tab away for somebody who means it.
    openTab().focus();
    await userEvent.keyboard('{Delete}');
    await waitFor(() =>
      expect(
        within(slot('alert-dialog-content')).getByRole('button', { name: 'Keep it' }),
      ).toHaveFocus(),
    );
    await userEvent.tab({ shift: true });
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(tabs()).toBe(2));
  },
};

/** The post's only lake is changed, not removed: asked the same way, and Enter changes nothing. */
export const ChangeTheLakeStartsOnKeepIt: Story = {
  render: () => <Frame phone={false} />,
  play: async () => {
    await phoneScreen(1440, 900);
    await userEvent.click(attr('sheet-tab-remove'));
    const question = await waitFor(() => slot('alert-dialog-content'));
    await expect(question).toHaveTextContent('Change the lake?');
    await waitFor(() =>
      expect(within(question).getByRole('button', { name: 'Keep it' })).toHaveFocus(),
    );
  },
};

/** After a refused Post, what each lake needs is in amber, and the line beside Post is one to press. */
export const RefusedWithTenLakes: Story = {
  render: () => (
    <Frame
      lakes={10}
      phone={false}
      refused
      foot={{ message: refusalMessage(postRefusals(post(10), NOW), 10), onMessage: goThere }}
    />
  ),
  play: async () => {
    await phoneScreen(1440, 900);
    goThere.mockClear();
    const line = attr('sheet-foot-go');
    await expect(line).toHaveTextContent(/^10 reports still need something. Mascoma Lake: /);
    await userEvent.click(line);
    await expect(goThere).toHaveBeenCalledOnce();
    await expect(document.querySelectorAll('[data-slot="answers-needed"]')).toHaveLength(10);
  },
};
const goThere = fn();

/**
 * As a post fills: how many it has of how many it can, in two short lines, all of it on the screen, and
 * the open lake, its × and Close with it. At the limit it's where *Another report* was; on a phone it's
 * the count that opens the list.
 */
const filling = (lakes: number, phone: boolean, size: [number, number], open = 'r3'): Story => ({
  render: () => <Frame lakes={lakes} phone={phone} open={open} />,
  play: async () => {
    await phoneScreen(...size);
    const another = document.querySelector<HTMLElement>('[data-attr="sheet-another-report"]');
    await expect(another === null).toBe(lakes >= POST_MAX_REPORTS);
    if (another !== null) await reachable(another);
    const [count, of] = must(limitNote({ reports: post(lakes).reports }));
    const note = slot('limit-note');
    await expect(note).toHaveTextContent(`${count} ${of}`);
    await reachable(note);
    await expect(note.scrollWidth).toBeLessThanOrEqual(note.clientWidth);
    await expect(note.getBoundingClientRect().height).toBeLessThan(40);
    const [saved, close] = [slot('sheet-saved'), attr('sheet-close')];
    await expect(note.getBoundingClientRect().right).toBeLessThan(
      saved.getBoundingClientRect().left,
    );
    await reachable(close);
    await waitFor(() => clearOfTheEdges(openTab()));
    await noSideways();
  },
});
export const AlmostFullAtADesk = filling(POST_MAX_REPORTS - 2, false, [1440, 900]);
export const AlmostFullOnALaptop = filling(POST_MAX_REPORTS - 1, false, [1280, 800]);
export const AlmostFullOnASmallLaptop = filling(POST_MAX_REPORTS - 1, false, [1024, 768]);
export const AlmostFullOnATablet = filling(POST_MAX_REPORTS - 1, false, [768, 1024]);
/** The longest name there, on the narrowest row two panes have. */
export const AlmostFullOnATabletOnALongName = filling(
  POST_MAX_REPORTS - 1,
  false,
  [768, 1024],
  'r1',
);
export const FullPostOnASmallLaptop = filling(POST_MAX_REPORTS, false, [1024, 768], 'r19');
export const AlmostFullOnAPhone = filling(POST_MAX_REPORTS - 1, true, [390, 844]);
export const FullPostAtADesk = filling(POST_MAX_REPORTS, false, [1440, 900]);
export const FullPostOnATablet = filling(POST_MAX_REPORTS, false, [768, 1024]);
export const FullPostOnAPhone = filling(POST_MAX_REPORTS, true, [390, 844]);
export const FullPostOnASmallPhone = filling(POST_MAX_REPORTS, true, [320, 568]);

/** A draft from before the sheet stopped there has the count alone: the notice says what to take off. */
export const TooManyOnAPhone: Story = {
  render: () => <Frame lakes={POST_MAX_REPORTS + 2} />,
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    await expect(document.querySelector('[data-slot="limit-note"]')).toBeNull();
    await expect(document.querySelector('[data-attr="sheet-another-report"]')).toBeNull();
    await expect(
      within(canvasElement).getByText(`${POST_MAX_REPORTS + 2} reports`, { selector: 'button' }),
    ).toBeVisible();
    await reachable(attr('sheet-close'));
    await noSideways();
  },
};

const at = (h: number, m = 0) => Date.UTC(2027, 0, 16, h + 5, m);
/** Skates at each end of the day and across it, and one with no start yet. */
const SKATES: readonly (readonly [number | undefined, number | undefined])[] = [
  [undefined, undefined],
  [at(14), at(16, 6)],
  [at(7, 30), at(9)],
  [at(18, 30), at(20)],
  [at(7), at(19, 30)],
  [undefined, at(16)],
];

/** A ruler to a skate, `rem` wide on a screen of that size: every word on each is still its own. */
const rulers = (
  skates: readonly (readonly [number | undefined, number | undefined])[],
  rem: number,
  screen: readonly [number, number],
  now = at(20, 22),
): Story => ({
  render: () => (
    <div style={{ width: `${rem}rem` }}>
      {skates.map(([startMs, endMs]) => (
        <Timeline
          key={`${startMs}-${endMs}`}
          model={timelineModel({
            timeZone: 'America/New_York',
            nowMs: now,
            ...(startMs !== undefined ? { startMs } : {}),
            ...(endMs !== undefined ? { endMs } : {}),
            sun: { sunriseMs: at(7, 20), sunsetMs: at(16, 16) },
          })}
          onSetStart={fn()}
          onSetEnd={fn()}
        />
      ))}
    </div>
  ),
  play: async () => {
    await phoneScreen(...screen);
    const drawn = [...document.querySelectorAll('fieldset')];
    await expect(drawn).toHaveLength(skates.length);
    for (const ruler of drawn) {
      const words = [...ruler.querySelectorAll('span')]
        .filter((el) => el.childElementCount === 0 && el.textContent !== '' && el.checkVisibility())
        .map((el) => {
          const text = document.createRange();
          text.selectNodeContents(el);
          return { text: el.textContent, box: text.getBoundingClientRect() };
        });
      await expect(words.length).toBeGreaterThan(5);
      const over = words.flatMap((a, i) =>
        words
          .slice(i + 1)
          .filter(
            (b) =>
              a.box.left < b.box.right &&
              b.box.left < a.box.right &&
              // Lines of type sit a pixel or two into each other's box, never into its letters.
              a.box.top + 3 < b.box.bottom &&
              b.box.top + 3 < a.box.bottom,
          )
          .map((b) => `${a.text} over ${b.text}`),
      );
      await expect(over).toEqual([]);
      for (const { box } of words) {
        await expect(box.left).toBeGreaterThanOrEqual(0);
        await expect(box.right).toBeLessThanOrEqual(rem * 16);
      }
    }
  },
});

/** An hour is narrower than its name on a tablet. */
export const TheRulerOnATablet: Story = rulers(SKATES, 22, [768, 1024]);

/** A short skate is narrower than START and END on a desk too. */
export const TheRulerOnADesk: Story = rulers(
  [
    [at(13, 5), at(13, 29)],
    [at(14), at(14)],
    [at(13), at(13, 50)],
    [at(10, 45), at(12)],
    [at(10), at(15)],
  ],
  40,
  [1100, 700],
  // Looked back on the next day.
  at(34),
);

/** That evening: off the ice as the sun set, on as it rose, and out for most of a day, with *Now* over an hour. */
const EVENING: readonly (readonly [number | undefined, number | undefined])[] = [
  [at(14), at(16)],
  [undefined, at(9)],
  [at(7, 30), at(16, 10)],
  [at(-7), at(14, 35)],
  [at(-9), at(16)],
];
export const TheRulerThatEvening: Story = rulers(EVENING, 56.75, [1440, 900], at(19, 24));
export const TheRulerThatEveningOnASmallDesk: Story = rulers(EVENING, 40, [1100, 700], at(19, 38));
export const TheRulerAsNarrowAsAPhone: Story = rulers(
  [...SKATES, ...EVENING],
  20,
  [320, 568],
  at(19, 24),
);

/** *When*'s day is as tall as the chips beside it, and so is each day it opens (an edit always has one). */
export const TheDay: Story = {
  render: () => (
    <DayCalendar dayStartMs={Date.UTC(2027, 0, 14)} nowMs={NOW} timeZone="UTC" onPick={fn()} />
  ),
  play: async () => {
    await phoneScreen(320, 568);
    await expect(attr('sheet-day').getBoundingClientRect().height).toBeGreaterThanOrEqual(FINGER);
    await userEvent.click(attr('sheet-day'));
    await waitFor(() =>
      expect(attr('sheet-day-cell').getBoundingClientRect().height).toBeGreaterThanOrEqual(40),
    );
    await expect(attr('sheet-day-cell').getBoundingClientRect().left).toBeGreaterThanOrEqual(0);
    await noSideways();
  },
};

/** Two answers with long names, both whole and both within the question (D2). */
const leaveStory = (editing: boolean, hazardsChanged = false): Story => ({
  render: () => (
    <LeaveDialog
      open
      editing={editing}
      hazardsChanged={hazardsChanged}
      sent={false}
      onKeep={fn()}
      onLeave={fn()}
    />
  ),
  play: async () => {
    await phoneScreen(320, 568);
    const dialog = await waitFor(() => slot('leave-dialog'));
    await settled(dialog);
    // The keyboard starts on the answer that keeps the work.
    await waitFor(() => expect(attr('leave-keep')).toHaveFocus());
    const box = dialog.getBoundingClientRect();
    for (const name of ['leave-confirm', 'leave-keep']) {
      const button = attr(name);
      await reachable(button);
      const b = button.getBoundingClientRect();
      await expect(b.left).toBeGreaterThanOrEqual(box.left);
      await expect(b.right).toBeLessThanOrEqual(box.right);
      // A pixel for the rounding of its borders.
      await expect(button.scrollWidth).toBeLessThanOrEqual(button.clientWidth + 1);
    }
  },
});
export const Leave = leaveStory(false);
export const LeaveAnEdit = leaveStory(true);
export const LeaveAnEditWithAHazardAdded = leaveStory(true, true);

/** Every answer of a question is inside it, whole, and tall enough for a finger where there is one. */
async function answersFit(size: [number, number], dialog: string, answers: readonly string[]) {
  await phoneScreen(...size);
  await settled(await waitFor(() => slot(dialog)));
  const box = slot(dialog).getBoundingClientRect();
  for (const name of answers) {
    const button = attr(name);
    await reachable(button);
    const b = button.getBoundingClientRect();
    await expect(b.left).toBeGreaterThanOrEqual(box.left);
    await expect(b.right).toBeLessThanOrEqual(box.right);
    await expect(button.scrollWidth).toBeLessThanOrEqual(button.clientWidth + 1);
    if (size[0] < 768) await expect(b.height).toBeGreaterThanOrEqual(FINGER);
  }
  await noSideways();
}

/** Closing a new report with something in it, everything there is to say said. */
const keepDraftStory = (size: [number, number], more = true): Story => ({
  render: () => (
    <KeepDraftDialog
      open
      sent={more}
      pinsOut={more}
      photosNotKept={more}
      container={null}
      onWrite={fn()}
      onKeep={fn()}
      onDiscard={fn()}
    />
  ),
  play: () =>
    answersFit(size, 'keep-draft-dialog', [
      'keep-draft-write',
      'keep-draft-discard',
      'keep-draft-keep',
    ]),
});
export const KeepDraft = keepDraftStory([320, 568], false);
export const KeepDraftWithMoreToSay = keepDraftStory([320, 568]);
export const KeepDraftOnItsSide = keepDraftStory([844, 390]);
export const KeepDraftOnALaptop = keepDraftStory([1440, 900]);

/** *New report* on another lake with one begun: long names wrap, and every answer is on the screen. */
function draftStory(lakes: number, lake: string | null, size: [number, number]): Story {
  return {
    render: () => {
      const started = post(lakes);
      const reports = started.reports.map((r, i) => ({
        ...r,
        sheet: { ...r.sheet, waterBodyId: `b${i}` },
      }));
      return <DraftQuestion post={{ ...started, reports }} lake={lake} onAnswer={fn()} />;
    },
    play: () =>
      answersFit(size, 'draft-question', [
        'draft-question-close',
        'draft-question-keep',
        ...(lake !== null && lakes < POST_MAX_REPORTS ? ['draft-question-add'] : []),
      ]),
  };
}
export const DraftOnAnotherLake = draftStory(1, 'Lake Morey', [320, 568]);
/** The lake asked for couldn't be read, so there's nothing to add. */
export const DraftOnAnotherLakeOffline = draftStory(1, null, [320, 568]);
export const DraftOnTwoLakes = draftStory(2, LAKES[1] as string, [320, 568]);
export const DraftOnAnotherLakeOnItsSide = draftStory(2, 'Lake Morey', [844, 390]);
export const DraftOnAnotherLakeOnALaptop = draftStory(1, LAKES[1] as string, [1440, 900]);

/** A full one has no room for it, so there's nothing to add. */
export const DraftIsFull = draftStory(POST_MAX_REPORTS, 'Lake Morey', [320, 568]);

/** *Post* with a hazard on the lake begun and never posted. */
const unfinishedStory = (size: [number, number]): Story => ({
  render: () => (
    <UnfinishedHazardDialog
      hazard={{ key: 'd1', label: 'Pressure ridge' }}
      lake={LAKES[1]}
      onFinish={fn()}
      onPost={fn()}
      onKeep={fn()}
    />
  ),
  play: () =>
    answersFit(size, 'unfinished-hazard-dialog', [
      'unfinished-hazard-post',
      'unfinished-hazard-finish',
    ]),
});
export const HazardLeftUnposted = unfinishedStory([320, 568]);
export const HazardLeftUnpostedOnItsSide = unfinishedStory([844, 390]);
export const HazardLeftUnpostedOnALaptop = unfinishedStory([1440, 900]);

const LAKE = {
  waterBodyId: 'b0',
  name: 'Mascoma Lake',
  // No outline: the map is WebGL's, and what's measured here is the frame around it.
  polygon: null,
  silhouette: null,
  frame: null,
  bays: [],
  landmarks: [],
  putIns: [
    {
      id: 'p',
      coord: { lat: 43.65, lng: -72.3 },
      name: 'Shaker Village State Boat Launch and Beach',
      kind: 'putIn',
    },
  ],
  parking: [],
  hazards: [],
  recentCards: [],
  sunAt: () => null,
  timeZone: 'America/New_York',
} as unknown as SheetBody;
const PUT_IN: ConsoleMode = {
  kind: 'putIn',
  placed: { pinId: 'p' },
  onPickPin: fn(),
  onPickShore: fn(),
  onClear: fn(),
};
function Placing({ children }: { children?: ReactNode }) {
  return (
    <>
      {children}
      <PlacingFrameView
        mode={PUT_IN}
        report={post(1).reports[0] as SheetReport}
        body={LAKE}
        container={null}
        onClose={fn()}
      />
    </>
  );
}

/** The lake a question opens: all of the screen, with every way to answer and to leave on it (D3). */
const placingStory = (size: [number, number], leastMap: number, press: number): Story => ({
  render: () => <Placing />,
  play: async () => {
    await phoneScreen(...size);
    const frame = await waitFor(() => slot('placing-frame'));
    await settled(frame);
    const box = frame.getBoundingClientRect();
    await expect([box.left, box.top, box.width, box.height]).toEqual([0, 0, ...size]);
    for (const name of ['placing-cancel', 'placing-clear', 'placing-done']) {
      await reachable(attr(name));
      await expect(attr(name).getBoundingClientRect().height).toBeGreaterThanOrEqual(press);
    }
    // What is left between the question and the foot is the lake's.
    const foot = slot('placing-foot').getBoundingClientRect();
    const head = inside(frame, 'h2').parentElement?.parentElement as HTMLElement;
    await expect(foot.top - head.getBoundingClientRect().bottom).toBeGreaterThanOrEqual(leastMap);
  },
});
export const PlacingOnTheLake = placingStory([320, 568], 300, FINGER);
/** A phone on its side is wide enough to have the kit's ordinary buttons. */
export const PlacingOnItsSide = placingStory([844, 390], 200, 30);

/**
 * The sheet's frame never scrolls, whatever is brought into view inside it: its title and Close would
 * go off the top, with nothing a finger could drag to bring them back. A question's words for a screen
 * reader, far down the column, were enough to make it try.
 */
export const TheFrameStaysPut: Story = {
  render: () => (
    <Dialog open>
      <DialogContent
        size="viewer"
        data-slot="report-sheet-frame"
        data-phone=""
        className={cn(SHEET_FRAME, SHEET_CLIP, 'bg-bg')}
      >
        <DialogTitle className="m-0 shrink-0">New report</DialogTitle>
        <div data-slot="sheet-column" className={SHEET_COLUMN}>
          <div className="min-h-[200svh] shrink-0" />
          <WhereCards
            cards={['Black ice', 'Snow'].map((label) => ({
              id: label,
              label,
              where: undefined,
              onChange: fn(),
            }))}
            body={LAKE}
            open
            onClose={fn()}
            activeId={null}
            onActivate={fn()}
          />
          <div data-slot="the-end" className="min-h-[50svh] shrink-0" />
        </div>
      </DialogContent>
    </Dialog>
  ),
  play: async () => {
    await phoneScreen(390, 844);
    const frame = await waitFor(() => slot('report-sheet-frame'));
    await settled(frame);
    // Nothing in it is laid out past its foot, so there is nowhere for it to go.
    await expect(frame.scrollHeight).toBeLessThanOrEqual(frame.clientHeight);
    slot('the-end').scrollIntoView({ block: 'end' });
    await expect(slot('sheet-column').scrollTop).toBeGreaterThan(0);
    await expect(frame.scrollTop).toBe(0);
    // And it wouldn't, were something to be.
    const stray = document.createElement('div');
    stray.style.cssText = 'position: absolute; top: 300vh; height: 1px; width: 1px';
    frame.append(stray);
    stray.scrollIntoView();
    await expect(frame.scrollTop).toBe(0);
    stray.remove();
  },
};

/** *Where was the open water?* opened from a chip at the foot of what can be seen: all of it comes up. */
function OpensAWhere() {
  const [open, setOpen] = useState(false);
  return (
    <div className="h-svh overflow-y-auto">
      <div className="h-[85svh]" />
      <button type="button" data-slot="the-chip" className="h-10" onClick={() => setOpen(true)}>
        Open water
      </button>
      <WhereCards
        cards={[
          {
            id: 'open',
            label: 'Open water',
            question: 'Where was the open water?',
            where: undefined,
            onChange: fn(),
          },
        ]}
        body={LAKE}
        open={open}
        onClose={() => setOpen(false)}
        activeId={null}
        onActivate={fn()}
      />
      <div className="h-[50svh]" />
    </div>
  );
}
export const AWhereOpensInView: Story = {
  render: () => <OpensAWhere />,
  play: async () => {
    await phoneScreen(390, 844);
    await userEvent.click(slot('the-chip'));
    const done = await waitFor(() => attr('sheet-question-done'));
    const box = done.closest<HTMLElement>('.border-acc') as HTMLElement;
    await expect(box.getBoundingClientRect().height).toBeLessThan(window.innerHeight / 2);
    await waitFor(() =>
      expect(box.getBoundingClientRect().bottom).toBeLessThanOrEqual(window.innerHeight + 1),
    );
    await expect(slot('the-chip').getBoundingClientRect().top).toBeGreaterThanOrEqual(0);
  },
};

const KEPT: Tile = {
  photo: { id: 'ph', fullUri: '', thumbUri: '', placeOnMap: false },
  reportId: 'r0',
  n: 1,
  preview: null,
  kept: true,
  withheld: false,
};
const removed = fn();
const tile = () => <PhotoTile tile={KEPT} many={false} editing onRemove={removed} menu={null} />;

/** Editing a post: a photo's Remove shows without a hover, which a finger hasn't got (D16). */
export const RemovingAPhoto: Story = {
  render: tile,
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    const remove = within(canvasElement).getByRole('button', { name: 'Remove this photo' });
    await waitFor(() => expect(getComputedStyle(remove).opacity).toBe('1'));
    await reachable(remove);
    await expect(remove.getBoundingClientRect().width).toBeGreaterThanOrEqual(28);
  },
};
/** With a mouse it waits for one, as before. */
export const RemovingAPhotoWithAMouse: Story = {
  render: tile,
  play: async ({ canvasElement }) => {
    const remove = within(canvasElement).getByRole('button', { name: 'Remove this photo' });
    await expect(getComputedStyle(remove).opacity).toBe('0');
    await expect(remove.getBoundingClientRect().width).toBe(16);
  },
};

/** Six photos, each with its line: one still empty, one with more to say than a line holds. */
const SIX = [
  'The seam, looking north',
  '',
  'Where the snow starts, past the second point and all the way along to the inlet',
  'Our tracks',
  '',
  'Launch',
].map((caption, i) => ({
  id: `ph${i}`,
  fullUri: '',
  thumbUri: '',
  placeOnMap: i % 2 === 0,
  caption,
}));

function SixPhotos() {
  const post = useSheet();
  const report = post?.reports[0];
  if (post === null || report === undefined) return null;
  return (
    <div className="max-w-[29.25rem] p-(--space-4)">
      <SheetWords
        post={post}
        ordered={post.reports}
        editing={false}
        activeReport={report}
        timeZone="UTC"
      />
    </div>
  );
}

/**
 * The line under every photo, at the widths in use: the boxes line up under their photos, none is wider
 * than its own, and one with more to say grows without moving the photos beside it.
 */
const sixPhotos = (size: readonly [number, number], perRow: number): Story => ({
  beforeEach: () => {
    const post = openPostSheet(
      'body',
      { waterBodyId: 'b1', bodyName: 'Mascoma Lake' },
      NOW,
      () => 'r0',
    );
    setSheet({ ...post, reports: post.reports.map((r) => ({ ...r, photos: SIX })) });
    return () => setSheet(null);
  },
  render: () => (
    <ConvexProviderWithAuth client={NO_BACKEND} useAuth={signedOut}>
      <SixPhotos />
    </ConvexProviderWithAuth>
  ),
  play: async ({ canvasElement }) => {
    if (size[0] < 768) await phoneScreen(...size);
    else await laptopScreen(...size);
    await document.fonts.ready;
    const tiles = [...canvasElement.querySelectorAll('[data-slot="photo-tile"]')];
    const boxes = within(canvasElement).getAllByRole('textbox', { name: /^A line about photo/ });
    await expect(tiles).toHaveLength(6);
    await expect(boxes).toHaveLength(6);
    await waitFor(() => {
      const tops = tiles.map((t) => Math.round(t.getBoundingClientRect().top));
      expect(tops.filter((top) => top === tops[0])).toHaveLength(perRow);
    });
    for (const [i, box] of boxes.entries()) {
      const [line, tile] = [box.getBoundingClientRect(), must(tiles[i]).getBoundingClientRect()];
      await expect(line.top).toBeGreaterThanOrEqual(tile.bottom - 1);
      await expect(line.left).toBeGreaterThanOrEqual(tile.left - 1);
      await expect(line.right).toBeLessThanOrEqual(tile.right + 1);
    }
    // One line high while empty; the long one shows all it says.
    const height = (i: number) => must(boxes[i]).getBoundingClientRect().height;
    await expect(height(1)).toBeLessThan(40);
    await expect(height(1)).toBeCloseTo(height(3), 0);
    await expect(height(2)).toBeGreaterThan(height(1));
    await expect(must(boxes[2]).scrollHeight).toBeLessThanOrEqual(must(boxes[2]).clientHeight + 1);
    await noSideways();
    // Typed in, it is that photo's.
    await userEvent.type(must(boxes[1]), 'Ridge');
    await expect(boxes[1]).toHaveValue('Ridge');
  },
});
export const SixPhotosOnAPhone = sixPhotos([390, 844], 3);
export const SixPhotosOnAnAndroid = sixPhotos([360, 740], 3);
export const SixPhotosOnASmallPhone = sixPhotos([320, 568], 3);
export const SixPhotosOnADesk = sixPhotos([1440, 900], 4);

/** *Quick start*: the search is up where it can be used at once, and Tab meets the cards as they're seen. */
export const QuickStart: Story = {
  render: () => (
    <div data-phone className="flex h-screen flex-col overflow-y-auto">
      <WhichLakeCards
        ordinal={1}
        gpxEnabled={false}
        photosBusy={false}
        onPhotos={fn()}
        search={<input type="search" aria-label="Find a lake by name" />}
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    await phoneScreen(320, 568);
    const cards = () => within(canvasElement).getAllByRole('region');
    await waitFor(() => expect(cards()[0]).toHaveAccessibleName('From a search'));
    await expect(cards().map((c) => c.getAttribute('aria-label'))).toEqual([
      'From a search',
      'From your devices',
      'From your photos',
    ]);
    const boxes = cards().map((c) => c.getBoundingClientRect());
    for (const [i, box] of boxes.entries()) {
      if (i > 0) await expect(box.top).toBeGreaterThan(must(boxes[i - 1]).bottom);
    }
    await reachable(within(canvasElement).getByRole('searchbox', { name: 'Find a lake by name' }));
    await noSideways();
  },
};

const TWO = [
  { id: 'a', preview: null },
  { id: 'b', preview: null },
];
/** Photos that named no lake: the card they were added from says they're in, and leads to the search. */
export const QuickStartWithPhotos: Story = {
  render: () => (
    <div data-phone className="flex h-screen flex-col overflow-y-auto">
      <WhichLakeCards
        ordinal={1}
        gpxEnabled={false}
        photosBusy={false}
        photosAdded={[...TWO, ...TWO.map((p) => ({ ...p, id: `${p.id}2` }))]}
        onPhotos={fn()}
        search={
          <input type="search" aria-label="Find a lake by name" data-attr="which-lake-search" />
        }
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    await phoneScreen(320, 568);
    const next = await waitFor(() => attr('which-lake-photos-next'));
    const card = must(next.closest<HTMLElement>('section'));
    await expect(within(card).getByRole('status')).toHaveTextContent('4 photos added');
    await expect(slot('photos-added').getBoundingClientRect().right).toBeLessThanOrEqual(
      card.getBoundingClientRect().right,
    );
    next.scrollIntoView({ block: 'center' });
    await reachable(next);
    await expect(next.getBoundingClientRect().height).toBeGreaterThanOrEqual(FINGER);
    await noSideways();
    await userEvent.click(next);
    const field = within(canvasElement).getByRole('searchbox', { name: 'Find a lake by name' });
    await expect(field).toHaveFocus();
    await reachable(field);
  },
};

const SOMEWHERE = { lat: 43.62, lng: -72.15 };
/** Two corners down, on a phone on its side: what to do is all there, and so are the ways to do it. */
export const DrawingAHazardOnItsSide: Story = {
  render: () => (
    <div className="h-svh">
      <HazardSheetChrome
        name="Mascoma Lake"
        placing
        onClose={fn()}
        map={
          <MapModeBar mode="Drawing an area" step="3 corners" className={PHONE_MODE_BAR}>
            Tap the next corner, or the first one to close it
          </MapModeBar>
        }
      >
        <HazardFlowView
          draft={[SOMEWHERE, { ...SOMEWHERE, lat: 43.63 }].reduce(
            (d, corner) => applyMapClick(d, corner, null),
            chooseDrawKind(chooseType(startDraft('b0', true), 'thin_ice'), 'area'),
          )}
          undoable
          redoable={false}
          onRedo={fn()}
          photos={[]}
          lostPhotos={0}
          nudge={null}
          error={null}
          submitting={false}
          onChooseType={fn()}
          onClearType={fn()}
          onChooseDrawKind={fn()}
          onStopPlacing={fn()}
          onUndo={fn()}
          onFlipShore={fn()}
          onResize={fn()}
          onNoteChange={fn()}
          onAddPhotos={fn()}
          onRemovePhoto={fn()}
          onConfirmNearby={fn()}
          onFileDistinct={fn()}
          onPost={fn()}
          onCancel={fn()}
        />
      </HazardSheetChrome>
    </div>
  ),
  play: async () => {
    await phoneScreen(844, 390);
    const line = slot('map-mode-bar-line');
    await waitFor(() => expect(line.getBoundingClientRect().height).toBeLessThan(30));
    await expect(line.scrollWidth).toBeLessThanOrEqual(line.clientWidth);
    // The sheet is still turning on its side when its bar already fits.
    await waitFor(() => reachable(line));
    for (const name of ['hazard-undo', 'hazard-done']) await waitFor(() => reachable(attr(name)));
  },
};

/** The questions between the sheet's top and its foot, `gapAt` of them asked and folded away. */
function Refused({ phone, gapAt }: { phone: boolean; gapAt: number }) {
  const [refused, setRefused] = useState(false);
  const column = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (refused && column.current !== null) return goToFirstGap(column.current);
  }, [refused]);
  const questions = (
    <div className="px-(--space-4)">
      <div className="h-60" />
      {Array.from({ length: 10 }, (_, i) => `Question ${i + 1}`).map((label, i) => (
        <SheetPanel
          key={label}
          label={label}
          summary=""
          collapsed={!(refused && i === gapAt)}
          gap={refused && i === gapAt}
          onToggle={fn()}
        >
          <div className="h-30" />
        </SheetPanel>
      ))}
    </div>
  );
  const foot = (
    <SheetFoot
      meter={null}
      editing={false}
      sharing={false}
      sent={false}
      posting={false}
      offline={false}
      message={refused ? 'Before this can post, add when you got off the ice.' : null}
      onCancel={fn()}
      onPost={() => setRefused(true)}
    />
  );
  return (
    <div data-phone={phone ? '' : undefined} className="flex h-svh flex-col bg-bg">
      <div className="h-13 shrink-0" />
      <div ref={column} data-slot="sheet-column" className={SHEET_COLUMN}>
        <div className="flex min-h-0 flex-1 flex-col in-data-phone:min-h-fit">
          <div
            data-scrolls={phone ? undefined : ''}
            className="min-h-0 flex-1 overflow-y-auto in-data-phone:overflow-visible"
          >
            {questions}
          </div>
          {foot}
        </div>
      </div>
    </div>
  );
}

/**
 * *Post* with an answer missing, pressed from the end of the sheet: the question is up, open, and
 * clear of the top and the foot — the last one too, which has nothing under it until it's open.
 */
function refusedStory(phone: boolean, size: [number, number], gapAt: number): Story {
  return {
    render: () => <Refused phone={phone} gapAt={gapAt} />,
    play: async ({ canvasElement }) => {
      await phoneScreen(...size);
      const scroller = () => (phone ? slot('sheet-column') : inside(document, '[data-scrolls]'));
      await waitFor(() => expect(scroller().scrollHeight).toBeGreaterThan(scroller().clientHeight));
      scroller().scrollTop = scroller().scrollHeight;
      await userEvent.click(within(canvasElement).getByRole('button', { name: 'Post' }));
      const row = () =>
        within(canvasElement).getByRole('button', { name: `Question ${gapAt + 1} Needed` });
      const answers = () =>
        inside(must(row().closest('[data-gap]')), '[data-slot="collapsible-content"]');
      await expect(row()).toHaveFocus();
      await waitFor(() => expect(answers().getBoundingClientRect().height).toBeGreaterThan(130));
      await waitFor(async () => {
        const top = scroller().getBoundingClientRect().top;
        await expect(row().getBoundingClientRect().top).toBeGreaterThanOrEqual(top);
        await expect(answers().getBoundingClientRect().bottom).toBeLessThanOrEqual(
          slot('sheet-foot').getBoundingClientRect().top,
        );
      });
      await reachable(row());
    },
  };
}
export const PostNeedsAnAnswer = refusedStory(true, [320, 568], 3);
export const PostNeedsTheLastAnswer = refusedStory(true, [320, 568], 9);
export const PostNeedsAnAnswerOnALaptop = refusedStory(false, [1024, 500], 3);
export const PostNeedsTheLastAnswerOnALaptop = refusedStory(false, [1024, 500], 9);
