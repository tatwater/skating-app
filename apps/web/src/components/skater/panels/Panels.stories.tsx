import { FLAG_NOTE_MAX_CHARS } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { ConvexError } from 'convex/values';
import type { ReactNode } from 'react';
import { expect, fireEvent, userEvent, waitFor, within } from 'storybook/test';

import { Button } from '../../kit/button';
import { computedColor, sameColor } from '../../kit/measure';
import { must } from '../../kit/storyKit';
import { Toaster } from '../../kit/toast';
import { pairQuads, SkaterPair } from '../storySupport';
import { INK_PRIMARY } from '../styles';
import { BountyPanelView } from './BountyPanelView';
import { CommentThreadView, DeleteComment } from './CommentThread';
import { DELETE_COMMENT_TITLE, DELETE_COMMENT_WORDS } from './deleteWords';
import { FlagDialogView } from './FlagDialogView';
import { HazardPanelView } from './HazardPanelView';
import { InsetCard, PanelColumn } from './InsetCard';
import {
  BOARD_NOW,
  BOUNTY_MINE,
  BOUNTY_NORTH,
  HAZARD_DICEY_CROSSING,
  HAZARD_LEAD,
  HAZARD_THIN,
  REPORT_PAT,
} from './panelFixtures';
import { RatingsRowView } from './RatingsRow';
import { ReportPanelView } from './ReportPanelView';
import { ReshapeHazardView } from './ReshapeHazard';
import { StoryRouter } from './storyRouter';
import { TakeBackHazardView } from './TakeBackHazard';
import { WeatherSinceView } from './WeatherSince';

/**
 * The panels row (boards 2.1–2.7), dark and light: each panel's view in its inset card, from the
 * boards' fixtures. The live containers wire these views to Convex; here they're props only.
 */
const meta = {
  title: 'Skater/Panels/Panels',
  component: InsetCard,
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof InsetCard>;

export default meta;
type Story = StoryObj<typeof meta>;

const quads = (root: HTMLElement) => pairQuads(root);
const cardOf = (root: ParentNode) => root.querySelector<HTMLElement>('[data-slot="inset-card"]');

/** The card once it's past its starting style: it mounts transparent, then fades in. */
const shownCard = (root: ParentNode) =>
  waitFor(() => {
    const card = must(cardOf(root));
    expect(card).toBeVisible();
    return card;
  });

function Frame({
  backTo,
  label,
  foot,
  children,
}: {
  backTo: string;
  label: string;
  foot?: ReactNode;
  children: ReactNode;
}) {
  return (
    <StoryRouter>
      <PanelColumn>
        <InsetCard backTo={backTo} onClose={() => {}} returnKey="story" label={label} foot={foot}>
          {children}
        </InsetCard>
      </PanelColumn>
    </StoryRouter>
  );
}

const thumbs = (helpful: number) => (
  <>
    <RatingsRowView helpful={helpful} mine={null} canRate onRate={() => {}} />
    <span className="ml-auto">
      <FlagDialogView target="report" onSubmit={async () => {}} />
    </span>
  </>
);

/** 2.1 / 2.2: the lead at the Narrows — fresh, confirmed twice, the verdicts under it. */
export const Hazard: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="92rem">
      {() => (
        <Frame backTo="Mascoma Lake" label="Hazard" foot={thumbs(9)}>
          <HazardPanelView
            data={HAZARD_LEAD}
            onVerdict={() => {}}
            weather={
              <WeatherSinceView
                label="Recent weather here"
                since="Since Thursday"
                line="3 to 22°F · no new snow · NW wind 3 to 9 mph"
              />
            }
          />
        </Frame>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of quads(canvasElement)) {
      const card = await shownCard(quad);
      await expect(getComputedStyle(card).borderRadius).toBe('0px');
      await expect(within(card).getByRole('heading', { name: 'Open water / lead' })).toBeVisible();
      const verdicts = within(card).getByRole('group', { name: 'Seen this recently?' });
      await expect(within(verdicts).getAllByRole('button')).toHaveLength(4);
      // What you press is rounded (2 px); the badge isn't.
      const verdict = must(verdicts.querySelector<HTMLElement>('button'));
      await expect(getComputedStyle(verdict).borderRadius).toBe(
        getComputedStyle(within(card).getByRole('button', { name: /Helpful/ })).borderRadius,
      );
      const badge = within(card).getByText('Recently seen');
      await expect(getComputedStyle(badge).borderRadius).toBe('0px');
    }
  },
};

/**
 * The author's own, written up two days after it was seen: its line says both days, and the way to
 * take it back stands where "Nothing here — never was" would be.
 */
export const HazardYours: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="80rem">
      {() => (
        <Frame backTo="Mascoma Lake" label="Hazard" foot={thumbs(0)}>
          <HazardPanelView
            data={{
              ...HAZARD_LEAD,
              byline:
                'Seen Thursday, posted today by Sarah Berman · nobody else has confirmed it yet',
            }}
            onVerdict={() => {}}
            reshape={<ReshapeHazardView why={null} type="open_water" onOpen={() => {}} />}
            takeBack={
              <TakeBackHazardView
                which={{
                  label: 'Open water / lead',
                  detail: 'By Shaker Bridge · Reported today · A line about 400 ft long',
                  called: 'Open water / lead · By Shaker Bridge',
                }}
                onTakeBack={async () => 'answered'}
              />
            }
          />
        </Frame>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of quads(canvasElement)) {
      const card = await shownCard(quad);
      const verdicts = within(card).getByRole('group', { name: 'Seen this recently?' });
      await expect(within(verdicts).getAllByRole('button')).toHaveLength(3);
      await expect(within(card).queryByRole('button', { name: /never was/ })).toBeNull();
      await expect(
        within(card).getByRole('button', { name: 'Take this hazard back' }),
      ).toBeVisible();
      await expect(within(card).getByRole('button', { name: 'Move or redraw it' })).toBeVisible();
    }
  },
};

/** A crossing somebody says has gotten worse: in a crossing's words, never a danger's "healing". */
export const CrossingLooksDicey: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="80rem">
      {() => (
        <Frame backTo="Mascoma Lake" label="Hazard" foot={thumbs(0)}>
          <HazardPanelView data={HAZARD_DICEY_CROSSING} onVerdict={() => {}} />
        </Frame>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of quads(canvasElement)) {
      const card = await shownCard(quad);
      await expect(within(card).getByText('Reported dicey')).toBeVisible();
      await expect(card.textContent).not.toMatch(/healing/i);
    }
  },
};

/** Moved since it was posted: said with how it's drawn, well below who saw it and when. */
export const HazardMoved: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="80rem">
      {() => (
        <Frame backTo="Mascoma Lake" label="Hazard" foot={thumbs(0)}>
          <HazardPanelView
            data={{ ...HAZARD_LEAD, moved: 'Moved by the person who reported it, 2 hours ago' }}
            onVerdict={() => {}}
          />
        </Frame>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of quads(canvasElement)) {
      const card = await shownCard(quad);
      const moved = within(card).getByText('Moved by the person who reported it, 2 hours ago');
      await expect(moved).toBeVisible();
      const byline = within(card).getByText(HAZARD_LEAD.byline);
      await expect(moved.getBoundingClientRect().top).toBeGreaterThan(
        byline.getBoundingClientRect().bottom,
      );
    }
  },
};

/** The same once somebody else has confirmed it: it stays up where it is, and both are said. */
export const HazardYoursAnswered: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="80rem">
      {() => (
        <Frame backTo="Mascoma Lake" label="Hazard" foot={thumbs(0)}>
          <HazardPanelView
            data={HAZARD_LEAD}
            onVerdict={() => {}}
            reshape={<ReshapeHazardView why="answered" type="open_water" onOpen={() => {}} />}
            takeBack={
              <TakeBackHazardView
                which={{
                  label: 'Open water / lead',
                  detail: 'By Shaker Bridge · Reported today · A line about 400 ft long',
                  called: 'Open water / lead · By Shaker Bridge',
                }}
                staysUp={{ why: 'confirmed', type: 'open_water', said: 'still_there' }}
                onTakeBack={async () => 'answered'}
              />
            }
          />
        </Frame>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of quads(canvasElement)) {
      const card = await shownCard(quad);
      await expect(within(card).getByText(/so its shape stays put/)).toBeVisible();
      await expect(within(card).getByText(/so it stays on the map/)).toBeVisible();
      await expect(
        within(card).queryByRole('button', { name: /Take this hazard back/ }),
      ).toBeNull();
    }
  },
};

/** A ridge whose own crossing another skater has answered on: neither moved nor taken back, and why for each. */
export const RidgeWithItsCrossingAnswered: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="24rem">
      {() => (
        <Frame backTo="Mascoma Lake" label="Hazard" foot={null}>
          <div className="flex flex-col gap-(--space-3) p-(--space-4)">
            <ReshapeHazardView why="answered" type="pressure_ridge" onCrossing onOpen={() => {}} />
            <TakeBackHazardView
              which={{
                label: 'Pressure ridge',
                detail: 'By Shaker Bridge · Reported today · A line about 400 ft long',
                called: 'Pressure ridge · By Shaker Bridge',
              }}
              staysUp={{
                why: 'crossing_answered',
                type: 'pressure_ridge',
                said: 'healing_unsafe',
              }}
              onTakeBack={async () => 'answered'}
            />
          </div>
        </Frame>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of quads(canvasElement)) {
      await expect(within(quad).getByText(/so neither can be moved now\.$/)).toBeVisible();
      await expect(
        within(quad).getByText(
          'Another skater answered “Crossing looks dicey now” on the crossing you marked on this one, so it stays on the map.',
        ),
      ).toBeVisible();
      await expect(within(quad).queryByRole('button', { name: /Take/ })).toBeNull();
    }
  },
};

/** 2.3: thin ice off Black Point, "Fully healed" pressed — the second confirmation, in ice, not red. */
export const FullyHealedConfirm: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="96rem">
      {() => (
        <Frame backTo="Mascoma Lake" label="Hazard" foot={thumbs(3)}>
          <HazardPanelView
            data={HAZARD_THIN}
            onVerdict={() => {}}
            weather={
              <WeatherSinceView
                label="Recent weather here"
                since="Since Jan 4"
                line="Above freezing with rain Jan 7 and 8, then below 10°F most nights · 3.1″ of snow Jan 13"
                caveat="Possibly snow-hidden."
              />
            }
          />
        </Frame>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of quads(canvasElement)) {
      const card = await shownCard(quad);
      await userEvent.click(within(card).getByRole('button', { name: /^Fully healed/ }));
      const confirm = await waitFor(() =>
        must(card.querySelector<HTMLElement>('[data-slot="healed-confirm"]')),
      );
      // Clearing a hazard is good news: the confirm is drawn in ice, never red (Review 4).
      const style = getComputedStyle(confirm);
      await expect(style.borderTopColor).toEqual(sameColor(computedColor(confirm, 'var(--acc)')));
      await expect(style.borderTopColor).not.toEqual(
        sameColor(computedColor(confirm, 'var(--bad)')),
      );
      const yes = within(confirm).getByRole('button', { name: 'Yes, I don’t see it anymore' });
      await expect(getComputedStyle(yes).backgroundColor).toEqual(
        sameColor(computedColor(confirm, 'var(--acc)')),
      );
      // The words are heard before the button.
      await waitFor(() => expect(confirm.contains(document.activeElement)).toBe(true));
    }
  },
};

/** 2.4 / 2.5: Pat's report, today — the readings, the weather since, the photos, the comments. */
export const Report: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="126rem">
      {() => (
        <Frame backTo="Mascoma Lake" label="Report" foot={thumbs(6)}>
          <ReportPanelView
            data={REPORT_PAT}
            weather={
              <WeatherSinceView
                label="Weather since this report"
                since="Since 11:40 AM"
                line="18°F · NW 9 mph · no new snow"
              />
            }
            comments={
              <CommentThreadView
                now={BOARD_NOW}
                viewer={{ displayName: 'Kate Donovan' }}
                onCreate={async () => {}}
                onEdit={async () => {}}
                onRemove={async () => {}}
                nodes={[
                  {
                    id: 'c1',
                    hidden: false,
                    comment: {
                      body: 'Did the lead at the bridge look any smaller from the launch?',
                      authorId: 'u2',
                      author: { username: 'sberman', displayName: 'Sarah Berman' },
                      isOwn: false,
                      createdAt: BOARD_NOW - 60 * 60_000,
                    },
                    replies: [
                      {
                        id: 'c2',
                        hidden: false,
                        comment: {
                          body: 'Same as Thursday from what I could see — still steaming. Gave it a wide berth.',
                          authorId: 'u1',
                          author: { username: 'placasse', displayName: 'Pat Lacasse' },
                          isOwn: false,
                          createdAt: BOARD_NOW - 50 * 60_000,
                        },
                        replies: [],
                      },
                    ],
                  },
                  {
                    id: 'c3',
                    hidden: false,
                    comment: {
                      body: 'Thanks. Going to look at it from Shakoma this afternoon.',
                      authorId: 'u3',
                      author: { username: 'mochs', displayName: 'Matt Ochs' },
                      isOwn: false,
                      createdAt: BOARD_NOW - 25 * 60_000,
                    },
                    replies: [],
                  },
                ]}
              />
            }
          />
        </Frame>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of quads(canvasElement)) {
      const card = await shownCard(quad);
      await expect(within(card).getByRole('heading', { name: 'Mascoma South' })).toBeVisible();
      await expect(
        within(card).getByText('3', { selector: '[data-slot="section-slug"] *' }),
      ).toBeVisible();
      await expect(within(card).getByRole('link', { name: 'Pressure ridge' })).toHaveAttribute(
        'href',
        '/hazard/h1',
      );
      // A list's last row has no rule under it.
      const readings = card.querySelectorAll('li.border-dotted');
      await expect(getComputedStyle(must(readings[readings.length - 1])).borderBottomWidth).toBe(
        '0px',
      );
      // People are circles.
      const face = must(card.querySelector<HTMLElement>('[data-slot="avatar"]'));
      await expect(getComputedStyle(face).borderRadius).not.toBe('0px');
    }
  },
};

/** To its author, a hazard an answer of theirs put up, moved and then taken off the map: no page to open. */
export const ReportOfOneTakenOff: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="72rem">
      {() => (
        <Frame backTo="Mascoma Lake" label="Report" foot={thumbs(3)}>
          <ReportPanelView
            data={{
              ...REPORT_PAT,
              takenBack: [{ key: 'open', label: 'Open water' }],
            }}
          />
        </Frame>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of quads(canvasElement)) {
      const card = await shownCard(quad);
      // The words its author left on the one that's still up sit under it, whole.
      const words = must(card.querySelector<HTMLElement>('[data-slot="hazard-words"]'));
      await expect(words).toBeVisible();
      await expect(words.scrollWidth).toBeLessThanOrEqual(words.clientWidth + 1);
      const row = must(card.querySelector<HTMLElement>('[data-slot="hazard-taken-back"]'));
      await expect(row).toHaveTextContent(
        /^Open water\s*You moved this one, and then took it off the map$/,
      );
      await expect(row.querySelector('a, button')).toBeNull();
      await expect(row.getBoundingClientRect().top).toBeGreaterThan(
        words.getBoundingClientRect().bottom,
      );
    }
  },
};

/**
 * 6b: a report filed from a watch's skate — the device after the author's name, *by Pat Lacasse via
 * Garmin fēnix 8*, in the panel's byline.
 */
export const ReportFromAWatch: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="72rem">
      {() => (
        <Frame backTo="Mascoma Lake" label="Report" foot={thumbs(3)}>
          <ReportPanelView data={{ ...REPORT_PAT, credit: 'Garmin fēnix 8' }} />
        </Frame>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of quads(canvasElement)) {
      const card = await shownCard(quad);
      const credit = must(card.querySelector<HTMLElement>('[data-slot="device-credit"]'));
      await expect(credit).toBeVisible();
      await expect(credit).toHaveTextContent('via Garmin fēnix 8');
      // On the byline's line, after the name: not wrapped under it, not clipped.
      const byline = must(credit.parentElement);
      await expect(byline).toHaveTextContent(/^by Pat Lacasse via Garmin fēnix 8$/);
      const name = within(byline).getByText('Pat Lacasse').getBoundingClientRect();
      const words = credit.getBoundingClientRect();
      await expect(Math.abs(words.top - name.top)).toBeLessThan(4);
      await expect(credit.scrollWidth).toBeLessThanOrEqual(credit.clientWidth + 1);
    }
  },
};

/** 2.6: the open ask on Mascoma North — "3 want a report", the one place it's said. */
export const Bounty: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="40rem">
      {() => (
        <Frame
          backTo="Mascoma North"
          label="Bounty"
          foot={
            <>
              <Button variant="primary" size="sm" className={INK_PRIMARY}>
                Add a report
              </Button>
              <Button size="sm">I want this too</Button>
            </>
          }
        >
          <BountyPanelView
            data={BOUNTY_NORTH}
            rateCandidate={() => (
              <RatingsRowView
                helpful={11}
                mine={null}
                canRate
                compact
                withUnhelpful={false}
                onRate={() => {}}
              />
            )}
          />
        </Frame>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of quads(canvasElement)) {
      const card = await shownCard(quad);
      await expect(within(card).getByText('3 want a report')).toBeVisible();
      await expect(within(card).queryByText(/points|pts/i)).toBeNull();
      await expect(
        within(card).getByRole('button', { name: /Back to Mascoma North/ }),
      ).toBeVisible();
      // The last candidate carries no rule.
      const rows = card.querySelectorAll<HTMLElement>('[data-slot="bounty-candidate"]');
      await expect(getComputedStyle(must(rows[rows.length - 1])).borderBottomWidth).toBe('0px');
    }
  },
};

/** 2.7: Kate's own — the fulfilling thumbs, and Cancel in red. */
export const BountyYours: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="34rem">
      {() => (
        <Frame
          backTo="Mascoma Lake"
          label="Bounty"
          foot={
            <Button size="sm" className="text-bad inset-ring-bad">
              Cancel bounty
            </Button>
          }
        >
          <BountyPanelView
            data={BOUNTY_MINE}
            rateCandidate={() => (
              <RatingsRowView helpful={6} mine={null} canRate compact onRate={() => {}} />
            )}
          />
        </Frame>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of quads(canvasElement)) {
      const card = await shownCard(quad);
      await expect(within(card).getByText('You want a report')).toBeVisible();
      await expect(
        within(card).getByText('A helpful thumb from you fulfills the bounty.'),
      ).toBeVisible();
      const cancel = within(card).getByRole('button', { name: 'Cancel bounty' });
      await expect(getComputedStyle(cancel).color).toEqual(
        sameColor(computedColor(cancel, 'var(--bad)')),
      );
    }
  },
};

/** A comment's *Delete*, asked first (Ma281), in its own words: it's on the report, and replies to it stay. */
const deleteCommentStory = (mode: 'light' | 'dark'): Story => ({
  args: {} as never,
  globals: { surface: 'skater', mode },
  render: () => (
    <div className="p-(--space-6)">
      <DeleteComment commentId="c1" onDelete={async () => {}} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Delete' }));
    const dialog = await within(document.body).findByRole('alertdialog', {
      name: DELETE_COMMENT_TITLE,
    });
    await expect(dialog).toHaveTextContent(DELETE_COMMENT_WORDS);
    // The dialog fades in.
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: /Delete comment/ })).toBeVisible(),
    );
  },
});

export const DeleteCommentLight = deleteCommentStory('light');
export const DeleteCommentDark = deleteCommentStory('dark');

/**
 * **A flag the server says no to** (D646): its reason is a toast over the dialog, where it can be read,
 * and what was picked and typed is still there. The note's last characters count down under its box.
 */
export const FlagRefused: Story = {
  args: {} as never,
  render: () => (
    <div className="p-(--space-5)">
      <FlagDialogView
        target="report"
        onSubmit={async () => {
          throw new ConvexError('Your flagging has been restricted');
        }}
      />
      <Toaster />
    </div>
  ),
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Flag' }));
    const dialog = await within(document.body).findByRole('dialog', { name: 'Flag this report' });
    const d = within(dialog);
    await userEvent.click(d.getByRole('radio', { name: 'Spam' }));
    const box = d.getByRole('textbox', { name: 'Note (optional)' });
    fireEvent.change(box, { target: { value: 'n'.repeat(FLAG_NOTE_MAX_CHARS - 2) } });
    // Typing past the end adds only what fits.
    await userEvent.type(box, 'abcd');
    await expect(box).toHaveValue(`${'n'.repeat(FLAG_NOTE_MAX_CHARS - 2)}ab`);
    const left = d.getByText('0 characters left');
    await waitFor(() =>
      expect(
        Math.abs(left.getBoundingClientRect().right - box.getBoundingClientRect().right),
      ).toBeLessThan(2),
    );

    await userEvent.click(d.getByRole('button', { name: 'Send' }));
    // What's on top at its middle is the toast, not the dialog or the scrim.
    await waitFor(() => {
      const said = must(document.querySelector<HTMLElement>('[data-slot="toast"]'));
      expect(said).toHaveTextContent('Your flagging has been restricted');
      const r = said.getBoundingClientRect();
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      expect(said.contains(top)).toBe(true);
    });
    await expect(d.queryByRole('alert')).toBeNull();
    await expect(d.getByRole('radio', { name: 'Spam' })).toBeChecked();
    await expect(d.getByRole('button', { name: 'Send' })).toBeEnabled();
  },
};
