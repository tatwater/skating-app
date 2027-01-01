import { wordChip } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';

import { must, phoneScreen } from '../../kit/storyKit';
import { pairQuads, SkaterPair } from '../storySupport';
import { InsetCard, PanelColumn } from './InsetCard';
import { REPORT_PAT } from './panelFixtures';
import { type ReportPanelData, ReportPanelView } from './ReportPanelView';
import { StoryRouter } from './storyRouter';

/**
 * The words on an open report that say what they mean when pressed: by finger, mouse or keyboard, in one
 * plate that Esc or a press elsewhere puts away. A dotted rule marks them.
 */
const meta = {
  title: 'Skater/Panels/Words a report explains',
  component: ReportPanelView,
  args: { data: REPORT_PAT },
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof ReportPanelView>;

export default meta;
type Story = StoryObj<typeof meta>;

const PAT: ReportPanelData = {
  ...REPORT_PAT,
  claims: { ...REPORT_PAT.claims, conflicting: true },
};

function Card({ data }: { data: ReportPanelData }) {
  return (
    <StoryRouter>
      <PanelColumn>
        <InsetCard backTo="Mascoma Lake" onClose={() => {}} returnKey="story" label="Report">
          <ReportPanelView data={data} />
        </InsetCard>
      </PanelColumn>
    </StoryRouter>
  );
}

const plate = () => document.querySelector<HTMLElement>('[data-slot="info-tip-content"]');
/** Below its word, so off the head and *Back to* above it, and nothing of the report shows through. */
function clear(word: HTMLElement) {
  const box = must(plate());
  expect(box.getBoundingClientRect().top).toBeGreaterThanOrEqual(
    word.getBoundingClientRect().bottom,
  );
  expect(getComputedStyle(box).backgroundColor).not.toMatch(/rgba|\/ 0?\./);
}
const WHY = /Someone else rated this lake very differently.*has this mark too/;

/** *Conflicting reports*, pressed with a mouse: what conflicts, and never which to believe. */
export const Conflicting: Story = {
  render: () => <SkaterPair height="60rem">{() => <Card data={PAT} />}</SkaterPair>,
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const mark = await within(quad).findByRole('button', { name: 'Conflicting reports' });
      await userEvent.click(mark);
      await waitFor(() => expect(must(plate())).toHaveTextContent(WHY));
      await waitFor(() => clear(mark));
      await userEvent.click(mark);
      await waitFor(() => expect(plate()).toBeNull());
    }
  },
};

/** A tap on a small phone: the plate fits the screen, a tap elsewhere closes it, and the report stays. */
export const ConflictingOnAPhone: Story = {
  tags: ['!dev'],
  render: () => (
    <div className="relative h-dvh w-full overflow-hidden">
      <Card data={PAT} />
    </div>
  ),
  play: async () => {
    await phoneScreen(360, 640);
    await tap('Conflicting reports', WHY);
  },
};

/** Every kind of word a report can carry: with a place, one that explains itself, and one that needs more. */
const WORDS: ReportPanelData = {
  ...PAT,
  iceTypes: [
    wordChip({ type: 'black_ice', where: { sector: 'N' } }),
    wordChip({ type: 'candled_ice', where: { extent: 'patches' } }),
    wordChip({ type: 'shell_ice' }),
  ],
  surfaceTags: [
    wordChip({ type: 'glass' }),
    wordChip({ type: 'smooth' }),
    wordChip({ type: 'frozen_chop' }),
  ],
};

/** An ice or surface word, by mouse. One that explains itself is no button, and has no dotted rule. */
export const IceWords: Story = {
  render: () => <SkaterPair height="60rem">{() => <Card data={WORDS} />}</SkaterPair>,
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const q = within(quad);
      const black = await q.findByRole('button', { name: 'Black ice, north end' });
      await userEvent.click(black);
      await waitFor(() =>
        expect(must(plate())).toHaveTextContent(/^Black iceClear ice that looks dark/),
      );
      await waitFor(() => clear(black));
      // Another word takes the plate over: one at a time.
      await userEvent.click(q.getByRole('button', { name: 'Glass' }));
      await waitFor(() => {
        expect(document.querySelectorAll('[data-slot="info-tip-content"]')).toHaveLength(1);
        expect(must(plate())).toHaveTextContent(/^GlassVery smooth, clear ice/);
      });
      await userEvent.keyboard('{Escape}');
      await waitFor(() => expect(plate()).toBeNull());
      await expect(q.getByText('Smooth')).toBeVisible();
      await expect(q.queryByRole('button', { name: 'Smooth' })).toBeNull();
    }
  },
};

/** From the keyboard: Enter on a word opens it, and Esc closes it and nothing else. */
export const IceWordsByKeyboard: Story = {
  tags: ['!dev'],
  render: () => <Card data={WORDS} />,
  play: async ({ canvasElement }) => {
    const q = within(canvasElement);
    const word = await q.findByRole('button', { name: 'Shell ice' });
    (await q.findByRole('button', { name: 'Candled ice, in patches' })).focus();
    await userEvent.tab();
    await expect(word).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(must(plate())).toHaveTextContent(/A thin layer with air under it/));
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(plate()).toBeNull());
    await waitFor(() => expect(word).toHaveFocus());
    await expect(word).toBeVisible();
  },
};

/** Under a finger each word has room of its own: 44 px tall, and no press of one's goes to the next. */
export const IceWordsOnAPhone: Story = {
  ...ConflictingOnAPhone,
  render: () => (
    <div className="relative h-dvh w-full overflow-hidden">
      <Card data={WORDS} />
    </div>
  ),
  play: async () => {
    await phoneScreen(360, 800);
    await tap('Candled ice, in patches', /like a bundle of candles/);
    const words = [...document.querySelectorAll<HTMLElement>('[data-attr="ice-word"]')];
    await expect(words).toHaveLength(5);
    for (const word of words) {
      const { left, right, top, bottom, height } = word.getBoundingClientRect();
      const pad = Number.parseFloat(getComputedStyle(word, '::before').top);
      // Measured on a card still rising, 44 can read 43.99997.
      await expect(height - 2 * pad).toBeGreaterThanOrEqual(44 - 0.5);
      if (bottom > window.innerHeight) continue;
      for (const x of [left + 1, right - 1])
        for (const y of [top + 1, bottom - 1])
          await expect(word).toContainElement(document.elementFromPoint(x, y) as HTMLElement);
    }
  },
};

const ASKED = 'Where this weather came from';
/** The heading, its (i) and the rows, in what shows, with the plate open over them. */
async function asked(root: HTMLElement) {
  const info = await within(root).findByRole('button', { name: ASKED });
  info.scrollIntoView({ block: 'center' });
  await expect(root).not.toHaveTextContent('Open-Meteo');
  // No room of its own: the rows are as far under the heading as in any other section.
  const section = must(info.closest('section'));
  const gap =
    must(section.querySelector('dl')).getBoundingClientRect().top -
    must(section.querySelector('h3')).getBoundingClientRect().bottom;
  await expect(gap).toBeCloseTo(8, 0);
  await expect(section.lastElementChild?.tagName).toBe('DL');
  return info;
}

/** Whose weather that is, behind the (i) by its heading: on hover, on a press, or from the keyboard. */
export const WhereWeatherIsFrom: Story = {
  render: () => <SkaterPair height="48rem">{() => <Card data={REPORT_PAT} />}</SkaterPair>,
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const info = await asked(quad);
      info.focus();
      await userEvent.keyboard('{Enter}');
      await waitFor(() => expect(must(plate())).toHaveTextContent('Weather from Open-Meteo'));
      await userEvent.keyboard('{Escape}');
      await waitFor(() => expect(plate()).toBeNull());
    }
    const last = must(pairQuads(canvasElement).at(0));
    await userEvent.click(within(last).getByRole('button', { name: ASKED }));
    await waitFor(() => expect(must(plate())).toHaveTextContent('Weather from Open-Meteo'));
  },
};

/** A finger on a small phone gets the kit's 44 px to press. */
export const WhereWeatherIsFromOnAPhone: Story = {
  ...ConflictingOnAPhone,
  render: () => (
    <div className="relative h-dvh w-full overflow-hidden">
      <Card data={REPORT_PAT} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 800);
    const info = await asked(canvasElement.ownerDocument.body);
    const box = info.getBoundingClientRect();
    const before = getComputedStyle(info, '::before');
    await expect(box.height - 2 * Number.parseFloat(before.top)).toBeGreaterThanOrEqual(43.5);
    await expect(box.width - 2 * Number.parseFloat(before.left)).toBeGreaterThanOrEqual(43.5);
    await tap(ASKED, /^Weather from Open-Meteo/, false);
  },
};

/**
 * A finger on a report's word: what it says fits the screen, and a tap elsewhere puts it away. Tapped until
 * it answers: the page redraws as it becomes a phone's, and a card still rising takes no press
 * (`settled-presses`). `shut` is false to leave it open.
 */
async function tap(name: string, says: RegExp, shut = true) {
  const word = () => within(document.body).getByRole('button', { name });
  await waitFor(
    async () => {
      if (plate() === null) {
        await userEvent.pointer([
          { keys: '[TouchA>]', target: word() },
          { keys: '[/TouchA]', target: word() },
        ]);
      }
      expect(must(plate())).toHaveTextContent(says);
    },
    { timeout: 5000, interval: 250 },
  );
  await waitFor(() => {
    const box = must(plate()).getBoundingClientRect();
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(window.innerWidth);
    expect(box.top).toBeGreaterThanOrEqual(0);
  });
  if (!shut) return;
  await userEvent.click(must(document.querySelector<HTMLElement>('[data-slot="report-byline"]')));
  await waitFor(() => expect(plate()).toBeNull());
  await expect(word()).toBeVisible();
}
