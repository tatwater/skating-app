import { ANALYTICS_CONSENT_COPY, type AnalyticsAnswer } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import type { ReactNode } from 'react';
import { expect, fn, userEvent, within } from 'storybook/test';

import { cn } from '@/lib/utils';

import { must } from '../../kit/storyKit';
import { stageGlobals } from '../auth/storyFrame';
import { HazardRow } from '../lake/HazardRow';
import type { HazardRowModel } from '../lake/lakeModel';
import { MapDockControls } from '../map/MapDockControls';
import { MapMarksLayer } from '../map/MapMarksLayer';
import { DOCK_CONTROLS, type DockControls } from '../map/mapSpec';
import { MapStill, type StillView } from '../map/mapStill';
import { MASCOMA_RINGS } from '../map/mapStoryData';
import { MASCOMA_HAZARDS } from '../map/mapStoryDepth';
import { NotificationsMenuView } from '../NotificationsMenuView';
import { PhoneSearchView } from '../phone/PhoneSearchView';
import { PhoneTabBarView } from '../phone/PhoneTabBarView';
import { PhoneTopBarView } from '../phone/PhoneTopBarView';
import { SkaterFrame } from '../SkaterFrame';
import { type Mode, pairQuads, SkaterPair } from '../storySupport';
import { AnalyticsCard, AnalyticsStep, type AnswerBusy } from './AnalyticsAsk';

/**
 * The usage-analytics ask (B07-4): the welcome's step for a new account, and the corner card for
 * an account that was never asked. The plays hold the rule the brief set: Yes and No are the same
 * button at the same size, neither chosen, and either one answers.
 */
const meta = {
  title: 'Skater/Analytics ask',
  parameters: { layout: 'fullscreen' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const EMAIL = 'kate.donovan@gmail.com';
const onAnswer = fn<(answer: AnalyticsAnswer) => void>();
const onLater = fn();

/** A board's frame: a containing block at the board's size. */
function Board({ phone = false, children }: { phone?: boolean; children: ReactNode }) {
  return (
    <div
      className={
        phone
          ? 'relative h-[52.75rem] w-[24.375rem] overflow-hidden [transform:translateZ(0)]'
          : 'relative h-[56.25rem] w-[90rem] overflow-hidden [transform:translateZ(0)]'
      }
    >
      {children}
    </div>
  );
}

function Step({ phone = false, busy = null }: { phone?: boolean; busy?: AnswerBusy }) {
  return (
    <Board phone={phone}>
      <AnalyticsStep
        className="h-full min-h-0"
        busy={busy}
        onAnswer={onAnswer}
        email={EMAIL}
        onSignOut={() => {}}
      />
    </Board>
  );
}

/** Yes and No: the same button, the same size, nothing pressed, and either one answers. */
async function equalWeight(root: HTMLElement) {
  const c = within(root);
  const yes = c.getByRole('button', { name: ANALYTICS_CONSENT_COPY.yes });
  const no = c.getByRole('button', { name: ANALYTICS_CONSENT_COPY.no });
  await expect(yes.className).toBe(no.className);
  const a = yes.getBoundingClientRect();
  const b = no.getBoundingClientRect();
  await expect(Math.round(a.width)).toBe(Math.round(b.width));
  await expect(Math.round(a.height)).toBe(Math.round(b.height));
  await expect(a.top).toBe(b.top);
  for (const button of [yes, no]) {
    await expect(button).not.toHaveAttribute('aria-pressed');
    await expect(button).toBeEnabled();
  }
  return { yes, no };
}

/** The welcome's ask, on a desk, dark. */
export const StepDesk: Story = {
  globals: stageGlobals('dark'),
  render: () => <Step />,
  play: async ({ canvasElement }) => {
    onAnswer.mockClear();
    const { no } = await equalWeight(canvasElement);
    await expect(within(canvasElement).queryByText(/of 5/)).toBeNull();
    await userEvent.click(no);
    await expect(onAnswer).toHaveBeenCalledWith('no');
    letGo();
  },
};

export const StepDeskLight: Story = {
  globals: stageGlobals('light'),
  render: () => <Step />,
  play: async ({ canvasElement }) => {
    onAnswer.mockClear();
    const { yes } = await equalWeight(canvasElement);
    await userEvent.click(yes);
    await expect(onAnswer).toHaveBeenCalledWith('yes');
    letGo();
  },
};

/** On a phone: the two answers share the foot, still side by side and the same size. */
export const StepPhone: Story = {
  globals: stageGlobals('dark'),
  render: () => <Step phone />,
  play: async ({ canvasElement }) => {
    await equalWeight(canvasElement);
  },
};

export const StepPhoneLight: Story = { ...StepPhone, globals: stageGlobals('light') };

/** A yes saving: it shows it is busy, and No waits. */
export const StepSaving: Story = {
  globals: stageGlobals('dark'),
  render: () => <Step busy="yes" />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(c.getByRole('button', { name: ANALYTICS_CONSENT_COPY.yes })).toHaveAttribute(
      'aria-busy',
      'true',
    );
    await expect(c.getByRole('button', { name: ANALYTICS_CONSENT_COPY.no })).toHaveAttribute(
      'data-disabled',
    );
  },
};

/** The strip on its own, at a page's foot (the shell docks it there; see the phone stories below). */
function CardOnPage({ phone = false }: { phone?: boolean }) {
  return (
    <div
      className={cn(
        'flex flex-col justify-end bg-bg',
        phone ? 'h-[16rem] w-[24.375rem]' : 'h-[12rem]',
      )}
    >
      <AnalyticsCard busy={null} onAnswer={onAnswer} onLater={onLater} />
    </div>
  );
}

/** Let go of a pressed button, so a still of the story shows neither answer chosen. */
function letGo() {
  (document.activeElement as HTMLElement | null)?.blur();
}

/** For an account that was never asked: both themes. */
export const Card: Story = {
  render: () => <SkaterPair height="12rem">{() => <CardOnPage />}</SkaterPair>,
  play: async ({ canvasElement }) => {
    onAnswer.mockClear();
    const [dark, light] = pairQuads(canvasElement).map((q) => must(q));
    for (const quad of [dark, light]) {
      await equalWeight(must(quad));
      await expect(
        within(must(quad)).getByRole('link', { name: ANALYTICS_CONSENT_COPY.privacyLink }),
      ).toHaveAttribute('target', '_blank');
    }
    await userEvent.click(
      within(must(dark)).getByRole('button', { name: ANALYTICS_CONSENT_COPY.yes }),
    );
    await expect(onAnswer).toHaveBeenCalledWith('yes');
    letGo();
  },
};

/** The card at phone width, both themes. */
export const CardPhone: Story = {
  render: () => <SkaterPair height="16rem">{() => <CardOnPage phone />}</SkaterPair>,
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) await equalWeight(quad);
  },
};

/** *Not now*: a quiet close, named for screen readers, that answers nothing. */
export const CardNotNow: Story = {
  globals: stageGlobals('dark'),
  render: () => <CardOnPage />,
  play: async ({ canvasElement }) => {
    onAnswer.mockClear();
    onLater.mockClear();
    const c = within(canvasElement);
    const later = c.getByRole('button', { name: ANALYTICS_CONSENT_COPY.later });
    await expect(later.textContent).toBe('');
    // Quieter than either answer: smaller, and not one of the pair.
    const yes = c.getByRole('button', { name: ANALYTICS_CONSENT_COPY.yes });
    await expect(later.getBoundingClientRect().height).toBeLessThan(
      yes.getBoundingClientRect().height,
    );
    await expect(later.closest('[data-slot="analytics-answers"]')).toBeNull();
    await userEvent.click(later);
    await expect(onLater).toHaveBeenCalledTimes(1);
    await expect(onAnswer).not.toHaveBeenCalled();
    letGo();
  },
};

// ── At a phone's width, in the real frame ──────────────────────────────────────────────────

const noop = () => {};

/**
 * The skater frame as a phone draws it — the real `SkaterFrame`, its phone bars, and the ask in
 * its dock. Rendered at the window's own size, so the screenshots of these are taken in a 390 px
 * window, where the frame's phone breakpoint applies.
 */
function PhoneApp({ active, children }: { active: 'explore' | 'latest'; children: ReactNode }) {
  return (
    <SkaterFrame
      topBar={null}
      phoneChrome={
        <>
          <PhoneTopBarView
            onNavigate={noop}
            search={
              <PhoneSearchView
                open={false}
                onOpenChange={noop}
                query=""
                onQueryChange={noop}
                groups={[]}
                onPick={noop}
              />
            }
            notifications={
              <NotificationsMenuView
                open={false}
                onOpenChange={noop}
                unreadCount={0}
                rows={[]}
                onOpenRow={noop}
                onNavigate={noop}
              />
            }
            avatar={null}
          />
          <PhoneTabBarView active={active} onNavigate={noop} onNewReport={noop} />
        </>
      }
      dock={<AnalyticsCard busy={null} onAnswer={onAnswer} onLater={onLater} />}
    >
      {children}
    </SkaterFrame>
  );
}

const HAZARDS: HazardRowModel[] = Array.from({ length: 9 }, (_, i) => ({
  id: `h${i}`,
  title: ['Open water / lead', 'Pressure ridge', 'Thin ice', 'Crack'][i % 4] as string,
  line: `Mascoma ${['North', 'South', 'Narrows'][i % 3]} · reported ${i + 1} days ago`,
  confidence: 'Recent',
  caveat: null,
  tags: [],
  older: false,
}));

/** A page of hazards, long enough to scroll. */
function HazardList() {
  return (
    <div className="flex flex-col gap-(--space-2) p-(--space-4)">
      {HAZARDS.map((row) => (
        <HazardRow key={row.id} row={row} href="#" onOpen={(e) => e.preventDefault()} />
      ))}
    </div>
  );
}

const MAP_VIEW: StillView = {
  bounds: [-72.19, 43.585, -72.115, 43.66],
  width: 390,
  height: 560,
};

/** The map page: the still water, a hazard mark and the dock's controls on their own corners. */
function MapPage({ mode }: { mode: Mode }) {
  return (
    <div className="relative h-full overflow-hidden">
      <MapStill
        mode={mode}
        view={MAP_VIEW}
        water={[{ rings: MASCOMA_RINGS, selected: true }]}
        overlays={{ hazards: MASCOMA_HAZARDS.slice(0, 1) }}
      >
        {(map) => (
          <>
            <MapMarksLayer
              map={map}
              labels={[]}
              putIns={[]}
              hazards={MASCOMA_HAZARDS.slice(0, 1).map((h) => ({
                id: h.id,
                hazardType: h.hazardType,
                lng: h.at.lng,
                lat: h.at.lat,
                tone: h.tone,
                provisional: h.provisional,
              }))}
              onOpenHazard={noop}
              onChooseHazard={fn()}
            />
            <MapDockControls
              controls={
                Object.fromEntries(
                  DOCK_CONTROLS.map((c) => [c, ['zoom', 'layers', 'locate', 'legend'].includes(c)]),
                ) as DockControls
              }
              depthShown
              lakeName="Mascoma Lake"
              contourCredit="NH GRANIT"
              onZoomIn={noop}
              onZoomOut={noop}
              onLocate={noop}
              onReturnToRegion={noop}
            />
          </>
        )}
      </MapStill>
    </div>
  );
}

/** Nothing on the page reaches under the strip: the page area stops at the strip's top edge. */
async function coversNothing(root: HTMLElement) {
  const strip = must(root.querySelector<HTMLElement>('[data-slot="analytics-card"]'));
  const page = must(root.querySelector<HTMLElement>('[data-slot="skater-page"]'));
  const top = strip.getBoundingClientRect().top;
  await expect(Math.round(page.getBoundingClientRect().bottom)).toBeLessThanOrEqual(
    Math.round(top),
  );
  // At a phone's width the tab bar sits under the strip, never over it.
  const tabs = root.querySelector<HTMLElement>('[data-slot="phone-tab-bar"]');
  if (tabs && getComputedStyle(tabs.parentElement as Element).display !== 'none') {
    await expect(Math.round(strip.getBoundingClientRect().bottom)).toBeLessThanOrEqual(
      Math.round(tabs.getBoundingClientRect().top),
    );
  }
  return { strip, page };
}

/** Over a list scrolled to its end: the last hazard reads in full above the strip. */
export const PhoneOverList: Story = {
  globals: stageGlobals('dark'),
  render: () => (
    <PhoneApp active="latest">
      <HazardList />
    </PhoneApp>
  ),
  play: async ({ canvasElement }) => {
    const { strip, page } = await coversNothing(canvasElement);
    page.scrollTop = page.scrollHeight;
    const rows = canvasElement.querySelectorAll<HTMLElement>('[data-slot="hazard-row"]');
    const last = must(rows[rows.length - 1]);
    await expect(Math.round(last.getBoundingClientRect().bottom)).toBeLessThanOrEqual(
      Math.round(strip.getBoundingClientRect().top),
    );
    await equalWeight(strip);
  },
};

export const PhoneOverListLight: Story = { ...PhoneOverList, globals: stageGlobals('light') };

/** Over the map: the strip takes its own room, so the map's controls and the hazard stay whole. */
export const PhoneOverMap: Story = {
  globals: stageGlobals('dark'),
  render: (_args, { globals }) => (
    <PhoneApp active="explore">
      <MapPage mode={globals.mode === 'light' ? 'light' : 'dark'} />
    </PhoneApp>
  ),
  play: async ({ canvasElement }) => {
    const { strip } = await coversNothing(canvasElement);
    const top = strip.getBoundingClientRect().top;
    const c = within(canvasElement);
    for (const control of [
      ...c.getAllByRole('button', { name: /zoom|layers|location/i }),
      await c.findByRole('button', { name: /^Hazard/ }),
    ]) {
      const box = control.getBoundingClientRect();
      // Either drawn above the strip, or clipped away with the map past the page's edge.
      await expect(box.bottom <= top + 0.5 || box.top >= top - 0.5).toBe(true);
    }
  },
};

export const PhoneOverMapLight: Story = { ...PhoneOverMap, globals: stageGlobals('light') };
