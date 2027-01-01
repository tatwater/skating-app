import {
  type FeedCardData,
  formatConditions,
  inchesToCm,
  promiseNudge,
  type SheetAction,
  SUITABILITIES,
  SUITABILITY_LABELS,
  sheetThinIce,
  THICKNESS_BAND_LABELS,
  THIN_ICE_MORE,
  THIN_ICE_NOT_ALL_CLEAR,
  THIN_ICE_QUESTIONS,
  THIN_ICE_TITLE,
  type ThicknessReading,
  type ThinIce,
  thicknessCountLine,
  thicknessReadingLine,
  thinFigureNudge,
  thinIceOf,
  type Units,
} from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { type ReactNode, useState } from 'react';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';

import { UnitsProvider } from '@/lib/units';
import { must } from '../../kit/storyKit';
import { FeedCard } from '../cards/FeedCard';
import { ReportCard } from '../cards/ReportCard';
import { GroupShareView } from '../panels/GroupShare';
import { InsetCard, PanelColumn } from '../panels/InsetCard';
import { BOARD_NOW, CARD_PAT, CARD_THIN, POST_ANA, REPORT_THIN } from '../panels/panelFixtures';
import { type ReportPanelData, ReportPanelView } from '../panels/ReportPanelView';
import { StoryRouter } from '../panels/storyRouter';
import { SheetShare } from '../sheet/SheetShare';
import { ADD_SPOT } from '../sheet/ThicknessPanel';
import { pairQuads, SkaterPair } from '../storySupport';
import { ThinIceBanner } from './ThinIceBanner';
import { ThinIceSheet } from './thinIceStoryParts';
import { THIN_ICE_EMAIL_NOTE } from './thinIceWords';

/**
 * Thin ice, everywhere the website says it: the warning on an open report and its long text, the mark
 * on a card, and what the report sheet asks under 2″.
 */
const meta = {
  title: 'Skater/Thin ice',
  component: ThinIceBanner,
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof ThinIceBanner>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A great skate on 1.25″: the warning between its title and its author's words, and the readings with what they stand on. */
export const OpenReport: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="58rem">
      {() => (
        <StoryRouter>
          <PanelColumn>
            <InsetCard backTo="Crystal Lake" onClose={fn()} returnKey="story" label="Report">
              <ReportPanelView data={REPORT_THIN} />
            </InsetCard>
          </PanelColumn>
        </StoryRouter>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const banner = await within(quad).findByRole('note');
      await expect(banner).toHaveTextContent(/^Thin ice reported: 1\.25″\./);
      // Under who and their title, above their words, and never running past the card.
      const title = within(quad).getByText('First black ice of the year');
      const words = within(quad).getByText(/^Smooth, clear and singing/);
      await expect(banner.compareDocumentPosition(title)).toBe(Node.DOCUMENT_POSITION_PRECEDING);
      await expect(banner.compareDocumentPosition(words)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      await expect(banner.scrollWidth).toBeLessThanOrEqual(banner.clientWidth);
    }
  },
};

/** One typed in centimeters, one in inches, and a range. */
const TYPED: ThicknessReading[] = [
  { method: 'measured', valueCm: 4, asTyped: { unit: 'cm', low: '4' } },
  { method: 'measured', valueCm: inchesToCm(3.25), asTyped: { unit: 'in', low: '3 1/4' } },
  { method: 'estimated', minCm: 8, maxCm: 10, asTyped: { unit: 'cm', low: '8', high: '10' } },
];

function ReadIn({ units }: { units: Units }) {
  const data: ReportPanelData = {
    ...REPORT_THIN,
    thinIce: thinIceOf({ readings: TYPED }),
    thickness: TYPED.map((r) => ({ words: thicknessReadingLine(r, undefined, units) ?? '' })),
    thicknessTested: thicknessCountLine({ readings: TYPED }),
    conditions: formatConditions(
      { airTempC: -9, windSpeedKph: 14, windDir: 'NW', source: 'user' },
      units,
    ),
  };
  return (
    <UnitsProvider units={units}>
      <StoryRouter>
        <PanelColumn>
          <InsetCard backTo="Crystal Lake" onClose={fn()} returnKey="story" label="Report">
            <ReportPanelView data={data} />
          </InsetCard>
        </PanelColumn>
      </StoryRouter>
    </UnitsProvider>
  );
}

/**
 * One report read in inches and in centimeters. Each figure is said as it was typed to somebody who
 * reads in that unit, and as a round one to everybody else; the warning is the same warning.
 */
export const ReadInInches: Story = {
  args: {} as never,
  render: () => <SkaterPair height="58rem">{() => <ReadIn units="us" />}</SkaterPair>,
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const banner = await within(quad).findByRole('note');
      await expect(banner).toHaveTextContent(/^Thin ice reported: 1\.5″\./);
      for (const line of ['1.5″ (measured)', '3 1/4″ (measured)', 'about 3–4″ (estimated)'])
        await expect(within(quad).getByText(line)).toBeInTheDocument();
      await expect(within(quad).getByText('16°F')).toBeInTheDocument();
    }
  },
};
export const ReadInCentimeters: Story = {
  args: {} as never,
  render: () => <SkaterPair height="58rem">{() => <ReadIn units="metric" />}</SkaterPair>,
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const banner = await within(quad).findByRole('note');
      await expect(banner).toHaveTextContent(/^Thin ice reported: 4 cm\./);
      for (const line of ['4 cm (measured)', '8 cm (measured)', 'about 8–10 cm (estimated)'])
        await expect(within(quad).getByText(line)).toBeInTheDocument();
      await expect(within(quad).getByText('-9°C')).toBeInTheDocument();
    }
  },
};

const reading = (key: number, value: ThicknessReading): SheetAction => ({
  type: 'select',
  field: 'thickness',
  key: `reading:${key}`,
  value,
});
const IN_CENTIMETERS: SheetAction[] = [
  { type: 'selectThicknessBand', band: 'under_2' },
  reading(1, { method: 'measured', valueCm: 4, asTyped: { unit: 'cm', low: '4' } }),
  reading(2, {
    method: 'measured',
    minCm: 3.5,
    maxCm: 4.5,
    asTyped: { unit: 'cm', low: '3.5', high: '4.5' },
  }),
];

/**
 * The report sheet in centimeters: the quick ranges, the boxes with their unit still beside the number
 * in them, and what it says of thin ice.
 */
export const SheetInCentimeters: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair>
      {(mode) => (
        <UnitsProvider units="metric">
          <Sheet>
            <ThinIceSheet id={`metric-${mode}`} start={IN_CENTIMETERS} />
          </Sheet>
        </UnitsProvider>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      await expect(
        within(quad).getByRole('button', { name: THICKNESS_BAND_LABELS.metric.under_2 }),
      ).toBeVisible();
      await expect(
        within(quad).getByText(/^The thinnest you found was 5 cm or less/),
      ).toBeVisible();
      for (const label of ['Thickness', 'At least,', 'At most,']) {
        const box = within(quad).getByLabelText(`${label} in centimeters`);
        const unit = within(must(box.parentElement)).getByText('cm');
        await expect(unit).toBeVisible();
        // Inside the box, at its end, past anything the number can reach.
        const [field, beside] = [box.getBoundingClientRect(), unit.getBoundingClientRect()];
        await expect(beside.right).toBeLessThan(field.right);
        await expect(beside.left).toBeGreaterThanOrEqual(
          field.right - Number.parseFloat(getComputedStyle(box).paddingRight),
        );
      }
    }
  },
};

/** The longest thing it says, at the width of a small phone. */
export const BannerNarrow: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair>
      {() => (
        <div className="w-[18rem]">
          <ThinIceBanner
            thin={{ underTwo: false, throughout: false, found: 'a spot that didn’t hold' }}
          />
        </div>
      )}
    </SkaterPair>
  ),
};

/** The long text: the points, what to do if someone goes in, what no warning means, other people's guides. */
export const WhyItMatters: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="44rem">
      {(_mode, container) => (
        <div className="p-(--space-4)">
          <ThinIceBanner
            thin={{ underTwo: true, throughout: true, found: '1.5″' }}
            container={container}
          />
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const more = within(quad).getByRole('button', { name: THIN_ICE_MORE });
      await userEvent.click(more);
      const dialog = await waitFor(() =>
        within(quad).getByRole('dialog', { name: THIN_ICE_TITLE }),
      );
      await waitFor(() => expect(dialog).toBeVisible());
      // It opens at the top, focus in the text, and scrolls inside when it runs long.
      const body = must(dialog.querySelector<HTMLElement>('[data-slot="dialog-body"]'));
      await waitFor(() => expect(body).toHaveFocus());
      await expect(body.scrollTop).toBe(0);
      await expect(dialog.getBoundingClientRect().height).toBeLessThanOrEqual(
        quad.getBoundingClientRect().height,
      );
      await expect(within(dialog).getByText(THIN_ICE_NOT_ALL_CLEAR)).toBeInTheDocument();
      for (const link of within(dialog).getAllByRole('link')) {
        await expect(link).toHaveAttribute('target', '_blank');
        await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
      }
      // Closing hands focus back to the button, for the keyboard.
      await userEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
      await waitFor(() => expect(more).toHaveFocus());
      await waitFor(() => expect(within(quad).queryByRole('dialog')).toBeNull());
    }
  },
};

/** The same, left open. */
export const WhyItMattersOpen: Story = {
  ...WhyItMatters,
  play: async ({ canvasElement }) => {
    const last = must(pairQuads(canvasElement).at(-1));
    await userEvent.click(within(last).getByRole('button', { name: THIN_ICE_MORE }));
    await waitFor(() => expect(within(last).getByRole('dialog')).toBeVisible());
  },
};

const HELD_THIN: FeedCardData = {
  ...CARD_PAT,
  reportId: 'r8',
  thinIce: { underTwo: false, throughout: false, found: 'a spot that didn’t hold' },
};

/** The mark on a lake's rows and in a post, beside a report that carries none. */
export const Cards: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair>
      {() => (
        <div className="flex w-full max-w-[27.5rem] flex-col gap-(--space-6)">
          <div>
            {[CARD_THIN, HELD_THIN, CARD_PAT].map((card) => (
              <ReportCard
                key={card.reportId}
                report={card}
                now={BOARD_NOW}
                href={`/report/${card.reportId}`}
                onOpen={fn()}
                hideBody
              />
            ))}
          </div>
          <FeedCard
            post={{
              ...POST_ANA,
              reports: [
                {
                  ...must(POST_ANA.reports[0]),
                  suitability: 'experienced_only',
                  thinIce: { underTwo: true, throughout: true, found: '1.25″' },
                },
                {
                  ...must(POST_ANA.reports[1]),
                  thinIce: { underTwo: false, throughout: false, found: 'a spot that didn’t hold' },
                },
              ],
            }}
            now={BOARD_NOW}
            reportHref={(id) => `/latest?report=${id}`}
            onOpenReport={fn()}
            last
          />
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const [thin, , plain] = within(quad).getAllByRole('link');
      await expect(thin).toHaveAccessibleName(/Thin ice: 1\.25″$/);
      await expect(plain).toHaveAccessibleName(
        /^Report on Mascoma South, [^.]+\. Experienced only$/,
      );
      for (const card of within(quad).getAllByRole('link')) {
        await expect(card.scrollWidth).toBeLessThanOrEqual(card.clientWidth);
      }
    }
  },
};

function Sheet({ children }: { children: ReactNode }) {
  return <div className="w-full max-w-[34rem]">{children}</div>;
}

const UNDER_TWO: SheetAction[] = [
  { type: 'select', field: 'quality', key: 'great', value: 'great' },
  {
    type: 'select',
    field: 'suitability',
    key: 'beginner_friendly',
    value: 'beginner_friendly',
  },
  { type: 'select', field: 'observedFrom', key: 'on_ice', value: 'on_ice' },
  { type: 'selectThicknessBand', band: 'under_2' },
  { type: 'setHeld', key: 'band:under_2', held: true },
  {
    type: 'setScalar',
    key: 'thinIceContext',
    value: { reach: 'near_shore', gear: ['ice_claws', 'throw_rope'] },
  },
];

/** Nothing over 2″: *Great* stays, the audience is held with its reason, and the optional questions follow. */
export const SheetUnderTwo: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair>
      {(mode) => (
        <Sheet>
          <ThinIceSheet id={`under-two-${mode}`} start={UNDER_TWO} />
        </Sheet>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const q = within(must(pairQuads(canvasElement)[0]));
    const beginner = q.getByRole('button', { name: 'Beginner-friendly' });
    await expect(beginner).toHaveAttribute('aria-disabled', 'true');
    await expect(beginner).toHaveAccessibleDescription(
      'The thinnest you found was under 2″, so we’ve set this to Experienced only. You can make it Don’t go.',
    );
    await expect(q.getByRole('button', { name: 'Experienced only' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(q.getByRole('button', { name: 'Great' })).toHaveAttribute('aria-pressed', 'true');
    await expect(q.getByRole('region', { name: THIN_ICE_QUESTIONS.title })).toBeVisible();
  },
};

/** Looked at from shore: *Poor* and *Don't go* are the ones offered, with what was taken off said under it. */
export const SheetFromShore: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair>
      {(mode) => (
        <Sheet>
          <ThinIceSheet
            id={`from-shore-${mode}`}
            start={[
              ...UNDER_TWO,
              { type: 'select', field: 'observedFrom', key: 'shore', value: 'shore' },
            ]}
          />
        </Sheet>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const q = within(must(pairQuads(canvasElement)[0]));
    await expect(q.getByRole('button', { name: "Don't go" })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    for (const name of ['Experienced only', 'Not for beginners', 'Beginner-friendly'])
      await expect(q.queryByRole('button', { name })).toBeNull();
    // Nor is there a good word to give ice nobody was on.
    for (const name of ['Great', 'Good', 'Fair'])
      await expect(q.queryByRole('button', { name })).toBeNull();
    await expect(q.getByRole('button', { name: 'Poor' })).toBeVisible();
    await expect(
      q.getByText(
        'You looked from shore, so we’ve taken off Beginner-friendly. You can pick Don’t go, or leave it blank.',
      ),
    ).toBeVisible();
  },
};

/** The report the sheet would send, as its reader gets the warning: over the sheet that made it. */
function MixedSheet({ id }: { id: string }) {
  const [thin, setThin] = useState<ThinIce | null>(null);
  return (
    <Sheet>
      {thin !== null && <ThinIceBanner thin={thin} className="mb-(--space-4)" />}
      <ThinIceSheet
        id={id}
        start={MIXED}
        onReport={(r) => {
          const next = sheetThinIce(r.sheet);
          queueMicrotask(() => setThin((was) => (was?.found === next?.found ? was : next)));
        }}
      />
    </Sheet>
  );
}

const MIXED = [5, 1].map(
  (inches, i): SheetAction => ({
    type: 'select',
    field: 'thickness',
    key: `reading:${i + 1}`,
    value: { method: 'measured', valueCm: inchesToCm(inches) },
  }),
);

/** 5″ and 1″ on one lake: the audience stays the author's, all four of it, and the warning still shows. */
export const SheetOneThinSpot: Story = {
  args: {} as never,
  render: () => <SkaterPair>{(mode) => <MixedSheet id={`mixed-${mode}`} />}</SkaterPair>,
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const q = within(quad);
      await expect(await q.findByRole('note')).toHaveTextContent(/^Thin ice reported: 1″\./);
      for (const s of SUITABILITIES) {
        await expect(q.getByRole('button', { name: SUITABILITY_LABELS[s] })).not.toHaveAttribute(
          'aria-disabled',
        );
      }
    }
  },
};

const SHARE_OFFER = {
  groups: [{ id: 'g1', name: 'Upper Valley Skaters' }],
  states: ['NH'],
  left: 3,
  replyTo: 'ana@example.test',
  allowed: true,
};

/** The two places an author shares to a group, each saying the email will carry a note about thin ice. */
export const Sharing: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair>
      {() => (
        <StoryRouter>
          <div className="flex w-full max-w-[27.5rem] flex-col gap-(--space-6)">
            <SheetShare
              offer={SHARE_OFFER}
              checked={false}
              disabled={false}
              thinIce
              onCheckedChange={fn()}
            />
            <GroupShareView
              state={{ share: null, offer: SHARE_OFFER, lakes: 1, thinIce: true }}
              now={BOARD_NOW}
              onShare={fn()}
              onCancel={fn()}
            />
          </div>
        </StoryRouter>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const notes = await within(quad).findAllByText(new RegExp(THIN_ICE_EMAIL_NOTE));
      await expect(notes).toHaveLength(2);
    }
  },
};

/** A spot that didn't hold, marked with no figure, and a note with a promise and a figure in it. */
export const SheetSpotAndNudges: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair>
      {(mode) => (
        <Sheet>
          <ThinIceSheet
            id={`nudges-${mode}`}
            start={[
              {
                type: 'setScalar',
                key: 'notes',
                value: 'About 1.5" by the ramp this morning. Should be good to go tomorrow!',
              },
            ]}
          />
        </Sheet>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const q = within(quad);
      await expect(q.getByText(thinFigureNudge({ valueCm: inchesToCm(1.5) }))).toBeVisible();
      await expect(q.getByText(promiseNudge('good to go tomorrow'))).toBeVisible();
      await userEvent.click(q.getByRole('button', { name: ADD_SPOT }));
      await expect(q.getByText('Where was that?')).toBeVisible();
    }
  },
};
