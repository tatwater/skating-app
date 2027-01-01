import {
  ACCIDENT_COMMENT_NOTE,
  ACCIDENT_MARK,
  ACCIDENT_OUTCOME_LABELS,
  ACCIDENT_OUTCOME_WORDS,
  ACCIDENT_QUESTIONS,
  ACCIDENT_READ,
  ACCIDENT_WAIT,
  type Accident,
  accidentLead,
  NOTIFICATION_PREF_DEFAULTS,
  NOTIFICATION_PREF_LABELS,
  SPOT_CLOSED_WORDS,
} from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { type ReactNode, useState } from 'react';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { withSpot } from '@/lib/accidentSpot';
import { ACCIDENT_WEB_WORDS } from '@/lib/accidentWords';
import { ReportCard } from '../cards/ReportCard';
import { AccidentHereView } from '../lake/AccidentHere';
import { LakeHeader } from '../lake/LakeHeader';
import { LakeSidebar, LakeTabs } from '../lake/LakeSidebar';
import { AccidentStrip } from '../latest/AccidentStrip';
import { FeedColumn } from '../latest/FeedColumn';
import { LatestFrame } from '../latest/LatestFrame';
import { latestSections } from '../latest/latestModel';
import { WantedColumn } from '../latest/WantedColumn';
import { CommentThreadView } from '../panels/CommentThread';
import { HazardPanelView } from '../panels/HazardPanelView';
import { InsetCard, PanelColumn } from '../panels/InsetCard';
import { BOARD_NOW, CARD_SARAH, POST_ANA } from '../panels/panelFixtures';
import { ReportPanelView } from '../panels/ReportPanelView';
import { ReshapeHazardView } from '../panels/ReshapeHazard';
import { StoryRouter } from '../panels/storyRouter';
import { SkaterFrame } from '../SkaterFrame';
import { NotificationsSection } from '../settings/NotificationsSection';
import { AccidentWaitDialog } from '../sheet/AccidentWaitDialog';
import { HazardSheetChrome } from '../sheet/HazardSheetFrame';
import { MoveSpotAside } from '../sheet/MoveSpotSheet';
import { pairQuads, SkaterPair } from '../storySupport';
import {
  ACCIDENT,
  ACCIDENT_GEAR,
  ACCIDENT_SPOT,
  accidentReport,
  CARD_ACCIDENT,
  HAZARD_ACCIDENT,
  OFF_ICE,
  REPORT_ACCIDENT,
  RESCUE,
  WENT_IN,
  ZONE,
} from './accidentFixtures';
import { accidentStory } from './accidentStoryModel';
import { AccidentSheetPart } from './accidentStoryParts';

/**
 * Someone went through the ice, everywhere the website says it: the report sheet's section, the
 * question asked before a hard one goes out, the mark on a card, the story on a report, the line on
 * a lake and on its pin, the strip on Latest, and the switch.
 */
const meta = {
  title: 'Skater/Went through the ice',
  component: AccidentStrip,
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof AccidentStrip>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The sheet's own column: its width beside the instrument, the whole screen on a phone. */
function Sheet({ children }: { children: ReactNode }) {
  return <div className="w-full max-w-[32rem]">{children}</div>;
}

/** Every report has the one quiet row; pressing Add opens the section in its place. */
export const SheetRow: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair>
      {(mode) => {
        const { sheet, ...rest } = accidentReport(`row-${mode}`);
        const { accident: _off, ...scalars } = sheet.scalars;
        return (
          <Sheet>
            <AccidentSheetPart start={{ ...rest, sheet: { ...sheet, scalars } }} />
          </Sheet>
        );
      }}
    </SkaterPair>
  ),
};

/** Just added: nothing answered yet. */
export const SheetEmpty: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair>
      {(mode) => (
        <Sheet>
          <AccidentSheetPart start={accidentReport(`empty-${mode}`)} />
        </Sheet>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const q = within(quad);
      await expect(q.getByText(ACCIDENT_QUESTIONS.emergency)).toBeVisible();
      const beginner = q.getByRole('button', { name: 'Beginner-friendly' });
      await expect(beginner).toHaveAttribute('aria-disabled', 'true');
      await expect(beginner).toHaveAccessibleDescription(ACCIDENT_QUESTIONS.audience);
    }
  },
};

/** Told in full, the spot picked and not yet up. */
export const SheetSection: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair>
      {(mode) => (
        <Sheet>
          <AccidentSheetPart
            start={accidentReport(
              `full-${mode}`,
              { ...ACCIDENT, at: WENT_IN, rescue: RESCUE.text },
              {},
            )}
          />
        </Sheet>
      )}
    </SkaterPair>
  ),
};

/** The spot is up: moved from right there, or in one line why it stays. */
const SpotUp = ({ why, mode }: { why: 'answered' | null; mode: string }) => (
  <Sheet>
    <AccidentSheetPart
      start={withSpot(
        accidentReport(`up-${why}-${mode}`, { ...ACCIDENT, at: WENT_IN, rescue: RESCUE.text }, {}),
        {
          coord: { lat: 43.65, lng: -72.15 },
          key: 'k',
          hazardId: 'h-accident',
        },
      )}
      movePin={() => <ReshapeHazardView why={why} type="thin_ice" spot onOpen={() => {}} />}
    />
  </Sheet>
);
export const SheetSpotUp: Story = {
  args: {} as never,
  render: () => <SkaterPair>{(mode) => <SpotUp why={null} mode={mode} />}</SkaterPair>,
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const where = within(within(quad).getByRole('group', { name: ACCIDENT_QUESTIONS.where }));
      await expect(where.getByText(ACCIDENT_QUESTIONS.pinned)).toBeVisible();
      await expect(where.getByRole('button', { name: ACCIDENT_WEB_WORDS.moveSpot })).toBeVisible();
    }
  },
};
export const SheetSpotStays: Story = {
  args: {} as never,
  render: () => <SkaterPair>{(mode) => <SpotUp why="answered" mode={mode} />}</SkaterPair>,
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      await expect(within(quad).getByText(SPOT_CLOSED_WORDS.answered)).toBeVisible();
      await expect(
        within(quad).queryByRole('button', { name: ACCIDENT_WEB_WORDS.moveSpot }),
      ).toBeNull();
    }
  },
};

/** Moving it, on its own map: one thing to do, and what it does and doesn't do. */
export const MoveTheSpot: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="34rem">
      {(mode) => (
        <HazardSheetChrome
          name="Example Pond"
          title={ACCIDENT_QUESTIONS.where}
          asideLabel="The spot"
          placing
          onClose={fn()}
          map={<div className="size-full bg-panel" />}
        >
          <MoveSpotAside moved={mode === 'dark'} onSave={fn()} onCancel={fn()} />
        </HazardSheetChrome>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      await expect(within(quad).getByText(ACCIDENT_WEB_WORDS.moveQuiet)).toBeVisible();
      await expect(within(quad).getByRole('button', { name: 'Save' })).toBeVisible();
    }
  },
};

/** The hardest answer: three reminders under it, and nothing taken away. */
export const SheetBadlyHurt: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair>
      {(mode) => (
        <Sheet>
          <AccidentSheetPart
            start={accidentReport(`serious-${mode}`, {
              who: ['companion'],
              at: WENT_IN,
              outcome: 'serious',
            })}
          />
        </Sheet>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const q = within(quad);
      await expect(
        q.getByRole('button', { name: ACCIDENT_OUTCOME_LABELS.serious }),
      ).toHaveAttribute('aria-pressed', 'true');
      for (const line of ACCIDENT_WAIT.reminders) await expect(q.getByText(line)).toBeVisible();
    }
  },
};

const spot = { pick: fn(), pinNow: async () => {}, pinning: false, checking: false };

/** *Post* asks once more, over the sheet. */
export const WaitDialog: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="46rem">
      {(mode, container) => (
        <AccidentWaitDialog
          open
          report={accidentReport(`wait-${mode}`, { who: ['companion'], outcome: 'serious' })}
          editing={false}
          canPin
          spot={spot}
          container={container}
          onSave={fn()}
          onPost={fn()}
          onKeep={fn()}
        />
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      // Both boards' dialogs are open at once, and each hides the other from the accessibility tree.
      const dialog = await waitFor(() => {
        const node = quad.querySelector<HTMLElement>('[role="alertdialog"]');
        if (node === null) throw new Error('the dialog hasn’t opened');
        return node;
      });
      await waitFor(() => expect(dialog).toBeVisible());
      const q = within(dialog);
      await expect(q.getByText(ACCIDENT_WAIT.save)).toBeVisible();
      await expect(q.getByText(ACCIDENT_WAIT.post)).toBeVisible();
      await expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth);
    }
  },
};

/** The first mark on a card, before *Don't go* and before thin ice. */
export const Card: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair>
      {() => (
        <StoryRouter>
          <div className="flex w-full max-w-[40rem] flex-col gap-(--space-6)">
            <ReportCard report={CARD_ACCIDENT} now={BOARD_NOW} href="/report/r" onOpen={fn()} />
            <ReportCard
              report={CARD_ACCIDENT}
              now={BOARD_NOW}
              href="/report/r"
              onOpen={fn()}
              variant="block"
              showAuthor
            />
          </div>
        </StoryRouter>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      for (const badges of quad.querySelectorAll('[data-slot="claim-badges"]')) {
        await expect(badges.textContent).toMatch(new RegExp(`^${ACCIDENT_MARK}`));
      }
    }
  },
};

const author = {
  onSaveRescue: async () => true,
};

function Report({ accident = ACCIDENT, own = false }: { accident?: Accident; own?: boolean }) {
  return (
    <StoryRouter>
      <PanelColumn>
        <InsetCard backTo="Example Pond" onClose={fn()} returnKey="story" label="Report">
          <ReportPanelView
            data={{
              ...REPORT_ACCIDENT,
              accident: accidentStory(accident, {
                skateEndTime: OFF_ICE,
                authorName: 'Pat Example',
                timeZone: ZONE,
                now: BOARD_NOW,
                gear: ACCIDENT_GEAR,
                spot: ACCIDENT_SPOT,
              }),
            }}
            {...(own ? author : {})}
            comments={
              <CommentThreadView
                nodes={[]}
                now={BOARD_NOW}
                viewer={{ displayName: 'Sam Example' }}
                note={ACCIDENT_COMMENT_NOTE}
                onCreate={async () => {}}
                onEdit={async () => {}}
                onRemove={async () => {}}
              />
            }
          />
        </InsetCard>
      </PanelColumn>
    </StoryRouter>
  );
}

/** The report as anyone reads it: what happened over the rest, and nothing of how anyone is. */
export const OpenReport: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="60rem">
      {() => <Report accident={{ ...ACCIDENT, rescue: RESCUE }} />}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const q = within(quad);
      await expect(q.getByText(accidentLead(['companion'], 'Pat'))).toBeVisible();
      await expect(q.getByText(ACCIDENT_COMMENT_NOTE)).toBeVisible();
      await expect(q.getByText(ACCIDENT_SPOT.place)).toBeVisible();
      await expect(q.getByRole('link', { name: ACCIDENT_WEB_WORDS.seeSpot })).toBeVisible();
      await expect(q.getByText('Ice claws, throw rope')).toBeVisible();
      for (const said of Object.values(ACCIDENT_OUTCOME_LABELS)) {
        await expect(q.queryByText(said)).toBeNull();
      }
    }
  },
};

/** The same report once a moderator lets readers see how everyone is: the first thing it says. */
export const OpenReportShown: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="60rem">
      {() => <Report accident={{ ...ACCIDENT, outcome: 'okay', outcomeShown: true }} />}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      await expect(within(quad).getByText(ACCIDENT_OUTCOME_WORDS.okay)).toBeVisible();
    }
  },
};

/** The author's own, before anyone knows who helped: their one small action. */
export const OwnReport: Story = {
  args: {} as never,
  render: () => <SkaterPair height="60rem">{() => <Report own />}</SkaterPair>,
};

/** The same, pressed: the box takes the keyboard. */
export const OwnReportEditing: Story = {
  ...OwnReport,
  play: async ({ canvasElement }) => {
    // Each card takes the keyboard as it opens, and once more a frame later: pressed before that, the
    // box would lose it again. Nobody is that quick, so the story waits for the cards.
    await waitFor(() => expect(document.activeElement).toHaveAttribute('role', 'dialog'));
    for (let frame = 0; frame < 3; frame++) {
      await new Promise((done) => requestAnimationFrame(done));
    }
    for (const quad of pairQuads(canvasElement)) {
      const q = within(quad);
      await userEvent.click(await q.findByRole('button', { name: ACCIDENT_QUESTIONS.rescueLater }));
      await waitFor(() =>
        expect(q.getByRole('textbox', { name: ACCIDENT_QUESTIONS.rescue })).toHaveFocus(),
      );
    }
  },
};

/** The pin: the day someone went in, over its usual lines, and the way to the story. Its spot was moved. */
export const Pin: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="40rem">
      {() => (
        <StoryRouter>
          <PanelColumn>
            <InsetCard backTo="Example Pond" onClose={fn()} returnKey="story" label="Hazard">
              <HazardPanelView
                data={{
                  ...HAZARD_ACCIDENT,
                  moved: 'Spot moved by the person who reported it, 2 hours ago',
                }}
                onVerdict={fn()}
              />
            </InsetCard>
          </PanelColumn>
        </StoryRouter>
      )}
    </SkaterPair>
  ),
};

const link = { href: '#', onClick: (e: { preventDefault: () => void }) => e.preventDefault() };

/** A lake's page while it's news: its line above the tabs. */
export const LakePage: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="26rem">
      {() => (
        <StoryRouter>
          <LakeSidebar
            label="Example Pond"
            header={
              <LakeHeader
                kicker="Lake · NH"
                name="Example Pond"
                facts={[]}
                favorite={{ on: true, pending: false, onToggle: fn() }}
                newReport={link}
                reportHazard={link}
                postBounty={link}
              />
            }
            body={
              <LakeTabs
                tab="reports"
                onTabChange={fn()}
                notices={
                  <AccidentHereView
                    accident={{
                      reportId: 'r-accident' as never,
                      at: WENT_IN,
                      skateEndTime: OFF_ICE,
                      timeZone: ZONE,
                    }}
                    now={BOARD_NOW}
                    link={link}
                  />
                }
              >
                {null}
              </LakeTabs>
            }
          />
        </StoryRouter>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      await expect(within(quad).getByRole('link', { name: ACCIDENT_READ })).toBeVisible();
    }
  },
};

/** Two lakes with one each: the second's bay is named, and each can be put away. */
function StripOnLatest() {
  const [hidden, setHidden] = useState<readonly string[]>([]);
  const cards = [
    CARD_ACCIDENT,
    {
      ...CARD_ACCIDENT,
      reportId: 'r-second',
      waterBodyId: 'wb-second',
      bodyName: 'Sample Lake',
      subAreaName: 'North Bay',
      skateEndTime: OFF_ICE - 86_400_000,
      isFavorite: true,
      author: { displayName: 'Sam Example', username: 'sexample' },
    },
  ].filter((c) => !hidden.includes(c.reportId));
  const POST = {
    ...POST_ANA,
    postId: 'post-pat',
    title: undefined,
    body: undefined,
    latestSkateEndTime: OFF_ICE,
    author: CARD_ACCIDENT.author,
    reports: [CARD_ACCIDENT],
    omittedCount: 0,
  } as typeof POST_ANA;
  const OTHER = { ...POST_ANA, postId: 'post-other', reports: [CARD_SARAH] } as typeof POST_ANA;
  return (
    <StoryRouter>
      <SkaterFrame className="h-full" topBar={null} page="/latest">
        <LatestFrame
          filters={null}
          accidents={
            cards.length > 0 ? (
              <AccidentStrip
                cards={cards}
                now={BOARD_NOW}
                reportHref={(id) => `/latest?report=${id}`}
                onOpenReport={fn()}
                onHide={(id) => setHidden((was) => [...was, id])}
              />
            ) : undefined
          }
          feed={
            <FeedColumn
              state="feed"
              sections={latestSections(
                [POST, OTHER],
                new Set(cards.map((c) => c.reportId)),
                [],
                true,
                BOARD_NOW,
                { lift: false },
              )}
              now={BOARD_NOW}
              canLoadMore={false}
              loadingMore={false}
              onLoadMore={fn()}
              exhausted
              bodiesShown={null}
              recentCold={undefined}
              firstPostEnd={null}
              reportHref={(id) => `/latest?report=${id}`}
              onOpenReport={fn()}
              onOpenLake={fn()}
              onClearFilters={fn()}
              onWeatherOff={fn()}
              onOpenMap={fn()}
              onClearSearch={fn()}
              onClearSkater={fn()}
            />
          }
          aside={<WantedColumn places={[]} now={BOARD_NOW} onOpenBounty={fn()} />}
        />
      </SkaterFrame>
    </StoryRouter>
  );
}

/** Latest with the strip leading. On a phone it heads the feed, never behind the bar. */
export const Strip: Story = {
  args: {} as never,
  render: () => <SkaterPair height="50rem">{() => <StripOnLatest />}</SkaterPair>,
};

/** The strip's own cards, at the width of the column they stand in. */
export const StripCards: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair>
      {() => (
        <StoryRouter>
          <div className="w-full max-w-[18.75rem]">
            <AccidentStrip
              cards={[CARD_ACCIDENT]}
              now={BOARD_NOW}
              reportHref={(id) => `/latest?report=${id}`}
              onOpenReport={fn()}
              onHide={fn()}
            />
          </div>
        </StoryRouter>
      )}
    </SkaterPair>
  ),
};

/** The switch, first under *Nearby*, with how far it reaches. */
export const Settings: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair>
      {() => (
        <div className="w-full max-w-[42rem]">
          <NotificationsSection
            prefs={{ ...NOTIFICATION_PREF_DEFAULTS, greatReportNearby: true }}
            channels={{ push: true, email: true }}
            allRadius={30}
            greatRadius={90}
            hasHome
            zones="ready"
            onPrefChange={fn()}
            onRadiusChange={fn()}
            onChannelChange={fn()}
          />
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      await expect(
        within(quad).getByRole('switch', { name: NOTIFICATION_PREF_LABELS.accidentReport }),
      ).toBeChecked();
    }
  },
};
