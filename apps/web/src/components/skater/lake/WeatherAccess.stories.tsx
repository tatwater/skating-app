import type { AccessAlertVerdict } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { type ReactNode, useState } from 'react';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { Section } from '../../kit/section-slug';
import { must, phoneScreen } from '../../kit/storyKit';
import { StoryRouter } from '../panels/storyRouter';
import { type Mode, SkaterPair } from '../storySupport';
import {
  AccessAlertBox,
  AccessPhotoStrip,
  AccessProblemPopover,
  DerivedPutInCard,
  ParkingRow,
  PutInCard,
  TakeBackAccess,
} from './access/AccessViews';
import { ACCESS_NOW, ICY_CHURCH_LOT, MASCOMA_ACCESS } from './access/accessFixtures';
import {
  derivedPutIns,
  lotAlerts,
  lotDirections,
  lotRowLine,
  otherParking,
  putInCards,
} from './access/accessModel';
import { LakeSidebar, LakeTabs } from './LakeSidebar';
import type { LakeTab } from './lakeSearch';
import { TabStack } from './ReportsTab';
import { deriveForecast } from './weather/useWeatherData';
import {
  AcrossTheLakeView,
  ForecastView,
  PastWeatherView,
  WeatherAtSelect,
} from './weather/WeatherViews';
import {
  forecastPayload,
  NOW_MS,
  pastHeadline,
  SPREAD,
  timelineDays,
} from './weather/weatherFixtures';
import { type WeatherPlace, WHOLE_LAKE } from './weather/weatherModel';

/**
 * The lake's Weather (boards 1.6, 1.7) and Getting there (1.8) tabs, on the skater surface in both
 * modes. Real composition from the same views the tabs connect; the weather runs through core
 * (`buildPastWeatherPanel`, `weatherTimelineModel`, `buildForecastPlan`), so every sentence is
 * core's. "Today" is Saturday 16 January 2027; the weather, people and alerts are invented.
 */
const meta = {
  title: 'Skater/Lake Weather and Getting there',
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const darkQuad = (root: HTMLElement) =>
  must(root.querySelector<HTMLElement>('section[data-mode="dark"]'));

function Frame({ tab, children }: { tab: LakeTab; children: ReactNode }) {
  return (
    <div className="grid h-full grid-cols-[var(--size-sidebar)_minmax(0,1fr)]">
      <LakeSidebar
        label="Mascoma Lake"
        body={
          <LakeTabs tab={tab} onTabChange={() => {}}>
            {children}
          </LakeTabs>
        }
      />
      <div aria-hidden="true" className="bg-raise" />
    </div>
  );
}

// ── Weather ───────────────────────────────────────────────────────────────────────────────────

const PLACES: WeatherPlace[] = [
  WHOLE_LAKE,
  { id: 'north', name: 'Mascoma North' },
  { id: 'south', name: 'Mascoma South' },
];
const pick = fn();
const forecast = deriveForecast(forecastPayload(), NOW_MS);

function WeatherBody({
  container,
  places,
}: {
  container: HTMLElement | null;
  places: WeatherPlace[];
}) {
  return (
    <TabStack>
      {places.length >= 2 && (
        <WeatherAtSelect
          places={places}
          selected={WHOLE_LAKE}
          onSelect={pick}
          container={container}
        />
      )}
      <PastWeatherView
        loading={false}
        refreshing={false}
        headline={pastHeadline()}
        timeline={timelineDays()}
        largeBody={false}
        coarse={false}
        container={container}
      />
      {places.length >= 3 && (
        <AcrossTheLakeView
          spread={SPREAD}
          bayHref={(id) => ({
            href: `/water/mascoma?sub=${id}`,
            onClick: (e) => e.preventDefault(),
          })}
        />
      )}
      <ForecastView
        loading={false}
        refreshing={false}
        line={forecast.line}
        plan={forecast.plan}
        container={container}
      />
    </TabStack>
  );
}

/** 1.6 / 1.7 — Mascoma, whole lake: two bays, so "Weather at" and "Across the lake" show. */
export const Weather: Story = {
  render: () => (
    <SkaterPair height="100rem">
      {(_, c) => (
        <Frame tab="weather">
          <WeatherBody container={c} places={PLACES} />
        </Frame>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    pick.mockClear();
    const quad = darkQuad(canvasElement);
    const q = within(quad);
    await expect(q.getByRole('tab', { name: 'Weather' })).toHaveAttribute('aria-selected', 'true');
    // Observation above forecast: the order is an authority claim.
    const titles = q.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    await expect(titles).toEqual(['What it’s been through', 'Across the lake', 'What’s coming']);
    // The keyboard path: "Weather at", then the window's tooltip, then into the chart's slider.
    const select = q.getByRole('combobox', { name: 'Which part of the lake the weather is for' });
    select.focus();
    // No pause between the keys: arrows right behind the Enter that opens the list all count.
    await userEvent.setup({ delay: null }).keyboard('{Enter}{ArrowDown}{ArrowDown}');
    const south = await within(document.body).findByRole('option', { name: 'Mascoma South' });
    await waitFor(() => expect(south).toHaveAttribute('data-highlighted'));
    await userEvent.keyboard('{Enter}');
    await expect(pick).toHaveBeenCalledWith('south');
    // The list closes and hands focus back to the select before the next stop.
    await waitFor(() => expect(within(document.body).queryByRole('listbox')).toBeNull());
    await waitFor(() => expect(select).toHaveFocus());
    await userEvent.tab();
    await expect(q.getByRole('button', { name: 'Last 10 days' })).toHaveFocus();
    // The tip mounts at its starting style (transparent), then fades in: wait for it to arrive.
    const tip = await within(document.body).findByText(
      'The 10 full days before today. Today is still in progress and is not counted.',
    );
    await waitFor(() => expect(tip).toBeVisible());
    const slider = q.getByRole('slider', { name: 'Scroll the weather chart through time' });
    slider.focus();
    await userEvent.keyboard('{ArrowLeft}');
    await expect(slider).toHaveAttribute('aria-valuetext', '1.0 days back');
    await userEvent.keyboard('{End}');
    await expect(slider).toHaveAttribute('aria-valuetext', 'Showing the most recent days');
    // A day card is a pressable: 2 px, pressed when chosen; Enter chooses it.
    const days = within(q.getByRole('group', { name: 'Daily forecast' })).getAllByRole('button');
    const sun = must(days[1]);
    sun.focus();
    await userEvent.keyboard('{Enter}');
    await expect(sun).toHaveAttribute('aria-pressed', 'true');
    await expect(getComputedStyle(sun).borderTopLeftRadius).toBe('2px');
    // Units with the values, US units; no verdict about the ice.
    await expect(quad.textContent).toMatch(/°F/);
    await expect(quad.textContent).not.toMatch(/\bsafe\b|skateable|good to go/i);
  },
};

/** Crystal Lake: one sample point, so no "Weather at" — the tab starts at what it's been through. */
export const WeatherOnePoint: Story = {
  render: () => (
    <SkaterPair height="82rem">
      {(_, c) => (
        <Frame tab="weather">
          <WeatherBody container={c} places={[WHOLE_LAKE]} />
        </Frame>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const q = within(darkQuad(canvasElement));
    await expect(q.queryByText('Weather at')).toBeNull();
    await expect(q.queryByRole('heading', { name: 'Across the lake' })).toBeNull();
  },
};

/** The tab while its reads are out: the two frames C's mount point drew, kept. */
export const WeatherLoading: Story = {
  render: () => (
    <SkaterPair height="30rem">
      {() => (
        <Frame tab="weather">
          <TabStack>
            <PastWeatherView
              loading
              refreshing={false}
              headline={[]}
              timeline={[]}
              largeBody={false}
              coarse={false}
            />
            <ForecastView loading refreshing={false} line={null} plan={null} />
          </TabStack>
        </Frame>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const quad = darkQuad(canvasElement);
    await expect(quad.querySelectorAll('section[aria-busy="true"]')).toHaveLength(2);
  },
};

// ── Getting there ─────────────────────────────────────────────────────────────────────────────

const post = fn(() => Promise.resolve(null));
const vote = fn();
const opened = fn();

function AccessBody({ container, mode }: { container: HTMLElement | null; mode: Mode }) {
  const cards = putInCards(MASCOMA_ACCESS, 'web', ACCESS_NOW);
  const lots = otherParking(MASCOMA_ACCESS);
  return (
    <TabStack>
      <Section title="Put-ins" level={2} count={cards.length}>
        {cards.map((card, i) => (
          <PutInCard
            key={card.id}
            card={card}
            nowMs={ACCESS_NOW}
            container={container}
            problem={
              <AccessProblemPopover
                putInName={card.name}
                onPost={post}
                // The board draws the first card's popover open (on the dark quad only).
                defaultOpen={i === 0 && mode === 'dark'}
                container={container}
              />
            }
            alerts={card.alerts.map((alert) => (
              <AccessAlertBox
                key={alert.id}
                alert={alert}
                busy={false}
                error={null}
                onVote={vote}
                onRetract={null}
              />
            ))}
            photos={
              card.recommended ? (
                <AccessPhotoStrip
                  name={card.name}
                  photos={[
                    { id: 'a', thumbUrl: null, url: null, canRemove: false },
                    { id: 'b', thumbUrl: null, url: null, canRemove: false },
                  ]}
                  uploading={false}
                  error={null}
                  onAdd={() => {}}
                  onRemove={null}
                />
              ) : null
            }
            onDirections={opened}
          />
        ))}
      </Section>
      <Section title="Parking" level={2} count={lots.length}>
        <ul className="m-0 list-none p-0">
          {lots.map((lot) => (
            <ParkingRow
              key={lot.id}
              name={lot.name ?? 'Parking lot'}
              line={lotRowLine(lot)}
              // What a skater reported at a lot with no launch has its row and nowhere else.
              alerts={lotAlerts(
                { ...MASCOMA_ACCESS, alerts: [ICY_CHURCH_LOT] },
                lot,
                ACCESS_NOW,
              ).map((alert) => (
                <AccessAlertBox
                  key={alert.id}
                  alert={alert}
                  busy={false}
                  error={null}
                  onVote={() => {}}
                  onRetract={null}
                />
              ))}
              directions={lotDirections(lot, 'web')}
              onDirections={opened}
              container={container}
            />
          ))}
        </ul>
      </Section>
    </TabStack>
  );
}

/** 1.8 — Getting there, with "Report an access problem" open beside the first card. */
export const GettingThere: Story = {
  render: () => (
    <SkaterPair height="118rem">
      {(mode, c) => (
        <StoryRouter>
          <Frame tab="access">
            <AccessBody container={c} mode={mode} />
          </Frame>
        </StoryRouter>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    post.mockClear();
    const quad = darkQuad(canvasElement);
    const q = within(quad);
    // The board's open popover: a square panel, with no problem picked for them (D620).
    const dialog = await within(quad).findByRole('dialog');
    await expect(getComputedStyle(dialog).borderTopLeftRadius).toBe('0px');
    await expect(within(dialog).getByRole('button', { name: 'Post' })).toBeDisabled();
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'What’s the problem?' }));
    await userEvent.click(await within(quad).findByRole('option', { name: 'Something else' }));
    await expect(within(dialog).getByRole('button', { name: 'Post' })).toBeDisabled();
    await userEvent.type(within(dialog).getByRole('textbox'), 'A tree is down across the ramp.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Post' }));
    await expect(post).toHaveBeenCalledWith('other', 'A tree is down across the ramp.');
    await waitFor(() => expect(within(quad).queryByRole('dialog')).toBeNull());
    await expect(q.getByRole('tab', { name: 'Getting there' })).toHaveAttribute(
      'aria-selected',
      'true',
    );

    // The keyboard path: the corner button opens it, focus moves in, Esc closes it and returns.
    const corner = q.getByRole('button', {
      name: 'Report an access problem at Shakoma Beach',
    });
    corner.focus();
    await userEvent.keyboard('{Enter}');
    const reopened = await within(quad).findByRole('dialog');
    await waitFor(() => expect(reopened.contains(document.activeElement)).toBe(true));
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(within(quad).queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(corner).toHaveFocus());

    // The hike-in stays its own line; cards are square, pressables 2 px.
    const ramp = q.getByRole('article', { name: 'Mascoma Lakeside Park Boat Ramp' });
    await expect(within(ramp).getByText('Hike-in')).toBeVisible();
    await expect(getComputedStyle(ramp).borderTopLeftRadius).toBe('0px');
    const directions = within(ramp).getByRole('link', { name: /Directions to parking/ });
    await expect(directions).toHaveAttribute('target', '_blank');
    await expect(getComputedStyle(directions).borderTopLeftRadius).toBe('2px');
    // The alert's two answers.
    const beach = q.getByRole('article', { name: 'Shakoma Beach' });
    await userEvent.click(within(beach).getByRole('button', { name: 'Still blocked' }));
    await expect(vote).toHaveBeenCalledWith('still_blocked');
    // The last parking row has no rule under it.
    const rows = quad.querySelectorAll<HTMLElement>('[data-slot="parking-row"]');
    await expect(getComputedStyle(must(rows[rows.length - 1])).borderBottomWidth).toBe('0px');
  },
};

/**
 * What keeps nobody out is a plain note: "Walk in" and "Plowed trail" beside a launch that's snowed in.
 * Each has the two answers that fit it, for the next skater there: mud, an unplowed lot and a full one are
 * warnings that aren't shut, so they're asked whether they're still true (D757). One has been answered.
 */
export const FindingsThatBlockNobody: Story = {
  render: () => (
    <SkaterPair height="42rem">
      {() => (
        <Frame tab="access">
          <TabStack>
            {(
              [
                'snowed_in',
                'mud_at_launch',
                'not_plowed',
                'lot_full',
                'icy_lot',
                'walk_in',
                'plowed_trail',
                'lot_plowed',
                'other_condition',
              ] as const
            ).map((reason) => (
              <AccessAlertBox
                key={reason}
                alert={must(
                  putInCards(
                    {
                      ...MASCOMA_ACCESS,
                      alerts: MASCOMA_ACCESS.alerts.map((found) => ({ ...found, reason })),
                    },
                    'web',
                    ACCESS_NOW,
                  ).flatMap((card) => card.alerts)[0],
                )}
                busy={false}
                error={null}
                {...(reason === 'mud_at_launch' ? { said: 'still_blocked' as const } : {})}
                onVote={vote}
                onRetract={null}
              />
            ))}
          </TabStack>
        </Frame>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const quad = darkQuad(canvasElement);
    const box = (words: string) =>
      must(within(quad).getByText(words).closest<HTMLElement>('[data-slot="access-alert"]'));
    const edge = (words: string) => getComputedStyle(box(words)).borderLeftColor;
    await expect(within(box('Snowed in')).getByRole('button', { name: 'It’s open' })).toBeVisible();
    await expect(edge('Icy lot')).toBe(edge('Snowed in'));
    await expect(edge('Walk in')).not.toBe(edge('Snowed in'));
    await expect(edge('Plowed trail')).toBe(edge('Walk in'));
    await expect(edge('Lot plowed')).toBe(edge('Walk in'));
    for (const words of ['Mud at the launch', 'Not plowed', 'Lot full'])
      await expect(edge(words)).toBe(edge('Snowed in'));
    for (const words of [
      'Mud at the launch',
      'Not plowed',
      'Lot full',
      'Icy lot',
      'Walk in',
      'Plowed trail',
      'Lot plowed',
      'Worth knowing',
    ]) {
      await expect(within(box(words)).getByRole('button', { name: 'Still true' })).toBeVisible();
      await expect(within(box(words)).getByRole('button', { name: 'Not any more' })).toBeVisible();
    }
    // What they said is the one that's lit.
    const pressed = within(quad).getAllByRole('button', { pressed: true });
    await expect(pressed).toHaveLength(1);
    await expect(box('Mud at the launch').contains(must(pressed[0]))).toBe(true);
    const ring = (el: HTMLElement) => getComputedStyle(el).boxShadow;
    await expect(ring(must(pressed[0]))).not.toBe(
      ring(within(box('Not plowed')).getByRole('button', { name: 'Still true' })),
    );
  },
};

/** Its author has a third answer, and on a phone all three are on one line, whichever pair it has. */
export const YourOwnFindingOnAPhone: Story = {
  tags: ['!dev'],
  render: () => (
    <div className="bg-bg p-(--space-4)">
      <TabStack>
        {(['snowed_in', 'mud_at_launch'] as const).map((reason) => {
          const [card] = putInCards(
            {
              ...MASCOMA_ACCESS,
              alerts: MASCOMA_ACCESS.alerts.map((found) => ({ ...found, reason })),
            },
            'web',
            ACCESS_NOW,
            new Set(['alert-snow']),
          ).filter(({ alerts }) => alerts.length > 0);
          return (
            <PutInCard
              key={reason}
              card={must(card)}
              nowMs={ACCESS_NOW}
              problem={null}
              photos={null}
              alerts={must(card).alerts.map((alert) => (
                <AccessAlertBox
                  key={alert.id}
                  alert={alert}
                  busy={false}
                  error={null}
                  onVote={vote}
                  onRetract={null}
                  takeBack={
                    <TakeBackAccess
                      reason={alert.reason}
                      over={alert.answers.over}
                      note={alert.note === null ? undefined : 'shared'}
                      onTakeBack={() => Promise.resolve(true)}
                    />
                  }
                />
              ))}
              onDirections={opened}
            />
          );
        })}
      </TabStack>
    </div>
  ),
  play: async ({ canvasElement }) => {
    for (const width of [390, 360]) {
      await phoneScreen(width, 844);
      for (const box of canvasElement.querySelectorAll('[data-slot="access-alert"]')) {
        const buttons = within(box as HTMLElement).getAllByRole('button');
        await expect(buttons).toHaveLength(3);
        for (const button of buttons) await expect(button).toBeVisible();
        await waitFor(() =>
          expect(new Set(buttons.map((b) => b.getBoundingClientRect().top)).size).toBe(1),
        );
      }
    }
  },
};

/** A finding of one's own, in the lake's panel at a desk's width, and the answer that was pressed. */
function YourOwnFinding({ container }: { container: HTMLElement | null }) {
  const [said, setSaid] = useState<AccessAlertVerdict>();
  const alert = must(
    putInCards(MASCOMA_ACCESS, 'web', ACCESS_NOW, new Set(['alert-snow'])).flatMap(
      (card) => card.alerts,
    )[0],
  );
  return (
    <Frame tab="access">
      <TabStack>
        <AccessAlertBox
          alert={alert}
          busy={false}
          error={null}
          said={said}
          onVote={setSaid}
          onRetract={null}
          takeBack={
            <TakeBackAccess
              reason="Snowed in"
              over="It’s open"
              onTakeBack={() => Promise.resolve(true)}
              container={container}
            />
          }
        />
      </TabStack>
    </Frame>
  );
}

/** On what they said themselves, its author can take it back without saying it's open. */
export const TakeBackWhatYouSaid: Story = {
  render: () => (
    <SkaterPair height="24rem">{(_, c) => <YourOwnFinding container={c} />}</SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const q = within(darkQuad(canvasElement));
    await expect(q.getByRole('button', { name: 'It’s open' })).toBeVisible();
    const box = must(q.getByText('Snowed in').closest<HTMLElement>('[data-slot="access-alert"]'));
    const answers = within(box).getAllByRole('button');
    await expect(answers).toHaveLength(3);
    await expect(new Set(answers.map((b) => b.getBoundingClientRect().top)).size).toBe(1);
    // The one that was pressed reads as pressed with the mouse still on it.
    const holds = q.getByRole('button', { name: 'Still blocked' });
    await userEvent.click(holds);
    await expect(holds).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(holds.getAnimations()).toHaveLength(0));
    const outline = getComputedStyle(holds).boxShadow;
    await userEvent.unhover(holds);
    await waitFor(() => expect(holds.getAnimations()).toHaveLength(0));
    await expect(getComputedStyle(holds).boxShadow).toBe(outline);
    await userEvent.click(q.getByRole('button', { name: 'Take it back: Snowed in' }));
    const dialog = await q.findByRole('alertdialog');
    await waitFor(() => expect(getComputedStyle(dialog).opacity).toBe('1'));
    await expect(within(dialog).getByText(/tells people more/)).toBeVisible();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(q.queryByRole('alertdialog')).toBeNull());
  },
};

/** A lake with no stored launch: the spots reports put in at, and the act pane as the way to report. */
export const GettingThereFromReports: Story = {
  render: () => (
    <SkaterPair height="24rem">
      {(_, c) => (
        <Frame tab="access">
          <TabStack>
            {derivedPutIns(
              [
                {
                  coord: { lat: 43.61, lng: -72.12 },
                  source: 'derived',
                  cluster: true,
                  called: 'Cummings Beach launch',
                  reportCount: 3,
                  lastUsedAt: ACCESS_NOW - 3 * 86_400_000,
                },
              ],
              'web',
              ACCESS_NOW,
            ).map((d) => (
              <DerivedPutInCard key={d.key} model={d} onDirections={opened} container={c} />
            ))}
          </TabStack>
        </Frame>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const q = within(darkQuad(canvasElement));
    await expect(q.getByRole('article', { name: 'Cummings Beach launch' })).toBeVisible();
    await expect(q.getByText(/3 reports · last used/)).toBeVisible();
  },
};
