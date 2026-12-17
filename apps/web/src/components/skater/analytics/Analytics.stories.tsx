import { ANALYTICS_CONSENT_COPY, type AnalyticsAnswer } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import type { ReactNode } from 'react';
import { expect, fn, userEvent, within } from 'storybook/test';

import { must } from '../../kit/storyKit';
import { stageGlobals } from '../auth/storyFrame';
import { pairQuads, SkaterPair } from '../storySupport';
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

/** The card, at rest in the corner of a page (the connected card goes once an answer saves). */
function CardOnPage({ phone = false }: { phone?: boolean }) {
  return (
    <div className={phone ? 'relative h-[40rem] w-[24.375rem] bg-bg' : 'relative h-[36rem] bg-bg'}>
      <AnalyticsCard
        busy={null}
        onAnswer={onAnswer}
        className={
          phone
            ? 'absolute bottom-(--space-4) left-1/2 -translate-x-1/2'
            : 'absolute right-(--space-4) bottom-(--space-4)'
        }
      />
    </div>
  );
}

/** Let go of a pressed button, so a still of the story shows neither answer chosen. */
function letGo() {
  (document.activeElement as HTMLElement | null)?.blur();
}

/** For an account that was never asked: both themes. */
export const Card: Story = {
  render: () => <SkaterPair height="36rem">{() => <CardOnPage />}</SkaterPair>,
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
  render: () => <SkaterPair height="40rem">{() => <CardOnPage phone />}</SkaterPair>,
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) await equalWeight(quad);
  },
};
